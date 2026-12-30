#include "channel.h"

#include "entry.h"

#include <lent.h>

#include <chrono>
#include <filesystem>
#include <thread>
#include <vector>

#ifdef _WIN32
#include <windows.h>
// After windows.h
#include <sddl.h>
#else
#include <cerrno>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>
#endif

namespace fs = std::filesystem;

namespace bineye::running {

using Clock = std::chrono::steady_clock;

namespace {

// What is left until a time, in milliseconds; -1 for one without an end
int leftUntil(std::optional<Clock::time_point> end) {
    if (!end) return -1;
    const auto left = std::chrono::ceil<std::chrono::milliseconds>(*end - Clock::now()).count();
    return left > 0 ? static_cast<int>(left) : 0;
}

} // namespace

bool Channel::send(std::string_view message, int milliseconds) {
    if (message.size() > kMostMessage) return false;
    const auto size = static_cast<uint32_t>(message.size());
    std::string framed;
    framed.reserve(message.size() + 4);
    for (int shift = 0; shift < 32; shift += 8)
        framed.push_back(static_cast<char>((size >> shift) & 0xFF));
    framed.append(message);
    std::lock_guard<std::mutex> lock(sending_);
    return transfer(true, framed.data(), framed.size(), milliseconds);
}

std::optional<std::string> Channel::receive() {
    unsigned char length[4];
    if (!transfer(false, reinterpret_cast<char*>(length), 4, -1)) return std::nullopt;
    const uint32_t size = length[0] | (uint32_t{length[1]} << 8) | (uint32_t{length[2]} << 16) |
                          (uint32_t{length[3]} << 24);
    if (size > kMostMessage) {
        close();
        return std::nullopt;
    }
    std::string message(size, '\0');
    if (size && !transfer(false, message.data(), size, -1)) return std::nullopt;
    return message;
}

#ifdef _WIN32

namespace {

HANDLE handleOf(intptr_t handle) {
    return reinterpret_cast<HANDLE>(handle);
}

// An access list with this user's own SID and nothing else
PSECURITY_DESCRIPTOR onlyThisUser() {
    HANDLE token = nullptr;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return nullptr;
    DWORD size = 0;
    GetTokenInformation(token, TokenUser, nullptr, 0, &size);
    std::vector<unsigned char> user(size);
    LPWSTR sid = nullptr;
    const bool told =
        size && GetTokenInformation(token, TokenUser, user.data(), size, &size) &&
        ConvertSidToStringSidW(reinterpret_cast<TOKEN_USER*>(user.data())->User.Sid, &sid);
    CloseHandle(token);
    if (!told) return nullptr;
    const std::wstring list = L"D:P(A;;GA;;;" + std::wstring(sid) + L")";
    LocalFree(sid);
    PSECURITY_DESCRIPTOR descriptor = nullptr;
    ConvertStringSecurityDescriptorToSecurityDescriptorW(list.c_str(), SDDL_REVISION_1, &descriptor,
                                                         nullptr);
    return descriptor;
}

} // namespace

Channel::Channel(intptr_t handle)
    : handle_(handle), closed_(CreateEventW(nullptr, TRUE, FALSE, nullptr)) {}

Channel::~Channel() {
    close();
    CloseHandle(handleOf(handle_));
    if (closed_) CloseHandle(closed_);
}

void Channel::close() {
    over_ = true;
    if (closed_) SetEvent(closed_);
}

uint32_t Channel::listener() const {
    ULONG process = 0;
    return GetNamedPipeServerProcessId(handleOf(handle_), &process) ? process : 0;
}

bool Channel::transfer(bool write, char* bytes, size_t count, int milliseconds) {
    std::optional<Clock::time_point> end;
    if (milliseconds >= 0) end = Clock::now() + std::chrono::milliseconds(milliseconds);
    HANDLE file = handleOf(handle_);
    HANDLE done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (!done || !closed_) {
        if (done) CloseHandle(done);
        close();
        return false;
    }
    size_t at = 0;
    while (at < count && !over_) {
        OVERLAPPED overlapped{};
        overlapped.hEvent = done;
        ResetEvent(done);
        const auto wanted = static_cast<DWORD>(count - at);
        const BOOL started = write ? WriteFile(file, bytes + at, wanted, nullptr, &overlapped)
                                   : ReadFile(file, bytes + at, wanted, nullptr, &overlapped);
        if (!started && GetLastError() != ERROR_IO_PENDING) break;
        HANDLE waits[] = {done, closed_};
        const int left = leftUntil(end);
        if (WaitForMultipleObjects(2, waits, FALSE,
                                   left < 0 ? INFINITE : static_cast<DWORD>(left)) != WAIT_OBJECT_0)
            CancelIoEx(file, &overlapped);
        DWORD moved = 0;
        // A cancelled one too is waited for: the system has the buffer until it ends
        if (!GetOverlappedResult(file, &overlapped, &moved, TRUE) || moved == 0) break;
        at += moved;
    }
    CloseHandle(done);
    if (at < count) close();
    return at == count;
}

std::unique_ptr<Channel> Channel::connect(const std::string& address, int milliseconds) {
    const std::wstring name(address.begin(), address.end());
    // An entry's file names it: nothing else is ever opened from there
    if (name.rfind(LR"(\\.\pipe\bineye-)", 0) != 0) return nullptr;
    const auto end = Clock::now() + std::chrono::milliseconds(milliseconds);
    for (;;) {
        // The other side may learn who this is, and never act as it
        HANDLE pipe = CreateFileW(
            name.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING,
            FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, nullptr);
        if (pipe != INVALID_HANDLE_VALUE)
            return std::make_unique<Channel>(reinterpret_cast<intptr_t>(pipe));
        const int left = leftUntil(end);
        // Busy: between one client and the pipe's next instance
        if (GetLastError() != ERROR_PIPE_BUSY || left <= 0) return nullptr;
        WaitNamedPipeW(name.c_str(), static_cast<DWORD>(left));
    }
}

struct Listener::State {
    HANDLE over = nullptr;
    PSECURITY_DESCRIPTOR access = nullptr;
    std::wstring name;
    std::thread thread;

    ~State() {
        if (over) CloseHandle(over);
        if (access) LocalFree(access);
    }
    HANDLE instance(bool first) const {
        SECURITY_ATTRIBUTES attributes{sizeof attributes, access, FALSE};
        DWORD mode = PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED;
        if (first) mode |= FILE_FLAG_FIRST_PIPE_INSTANCE;
        return CreateNamedPipeW(
            name.c_str(), mode,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
            PIPE_UNLIMITED_INSTANCES, 64 * 1024, 64 * 1024, 0, &attributes);
    }
};

std::unique_ptr<Listener> Listener::make(std::function<void(std::unique_ptr<Channel>)> accepted) {
    std::unique_ptr<Listener> made(new Listener());
    made->address_ = R"(\\.\pipe\bineye-)" + randomName();
    State& state = *made->state_;
    state.name.assign(made->address_.begin(), made->address_.end());
    state.over = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    state.access = onlyThisUser();
    if (!state.over || !state.access) return nullptr;
    HANDLE first = state.instance(true);
    if (first == INVALID_HANDLE_VALUE) return nullptr;
    state.thread = std::thread([&state, first, accepted = std::move(accepted)] {
        HANDLE connected = CreateEventW(nullptr, TRUE, FALSE, nullptr);
        HANDLE pipe = first;
        while (connected && pipe != INVALID_HANDLE_VALUE) {
            OVERLAPPED overlapped{};
            overlapped.hEvent = connected;
            ResetEvent(connected);
            bool here = ConnectNamedPipe(pipe, &overlapped) != 0;
            if (!here && GetLastError() == ERROR_PIPE_CONNECTED) {
                here = true;
            } else if (!here && GetLastError() == ERROR_IO_PENDING) {
                HANDLE waits[] = {state.over, connected};
                if (WaitForMultipleObjects(2, waits, FALSE, INFINITE) != WAIT_OBJECT_0 + 1)
                    CancelIoEx(pipe, &overlapped);
                DWORD none = 0;
                here = GetOverlappedResult(pipe, &overlapped, &none, TRUE) != 0;
            }
            if (WaitForSingleObject(state.over, 0) == WAIT_OBJECT_0) break;
            // Made before this one is handed over: another client may be waiting
            HANDLE next = state.instance(false);
            if (here)
                accepted(std::make_unique<Channel>(reinterpret_cast<intptr_t>(pipe)));
            else
                CloseHandle(pipe);
            pipe = next;
        }
        if (pipe != INVALID_HANDLE_VALUE) CloseHandle(pipe);
        if (connected) CloseHandle(connected);
    });
    return made;
}

Listener::~Listener() {
    if (!state_->thread.joinable()) return;
    SetEvent(state_->over);
    state_->thread.join();
}

#else

namespace {

// Whether the process at the other end is this user's
bool sameUser(int socket) {
#ifdef __APPLE__
    uid_t user = 0;
    gid_t group = 0;
    return ::getpeereid(socket, &user, &group) == 0 && user == ::geteuid();
#else
    struct ucred peer{};
    socklen_t size = sizeof peer;
    return ::getsockopt(socket, SOL_SOCKET, SO_PEERCRED, &peer, &size) == 0 &&
           peer.uid == ::geteuid();
#endif
}

bool addressOf(const std::string& path, sockaddr_un& address) {
    address = {};
    address.sun_family = AF_UNIX;
    if (path.empty() || path.size() >= sizeof address.sun_path) return false;
    std::memcpy(address.sun_path, path.c_str(), path.size() + 1);
    return true;
}

void neverInherited(int descriptor) {
    ::fcntl(descriptor, F_SETFD, FD_CLOEXEC);
}

// The sockets' own folder, which only this user can enter
std::optional<fs::path> socketFolder(const fs::path& in) {
    const fs::path folder = in / ("bineye-" + std::to_string(::geteuid()));
    if (::mkdir(folder.c_str(), 0700) != 0 && errno != EEXIST) return std::nullopt;
    struct stat info{};
    // Another user may have made one of that name in a folder everyone can write in
    if (::lstat(folder.c_str(), &info) != 0 || !S_ISDIR(info.st_mode) ||
        info.st_uid != ::geteuid() || (info.st_mode & 077) != 0)
        return std::nullopt;
    return folder;
}

// The sockets BinEyes that were killed left: nobody listens there. A young one may be about to
void sweepSockets(const fs::path& folder) {
    std::error_code error;
    fs::directory_iterator it(folder, error);
    for (const fs::directory_iterator end; !error && it != end; it.increment(error)) {
        std::error_code ignored;
        const auto made = fs::last_write_time(it->path(), ignored);
        if (ignored || fs::file_time_type::clock::now() - made < std::chrono::minutes(1)) continue;
        sockaddr_un at{};
        if (!addressOf(it->path().string(), at)) continue;
        const int probe = ::socket(AF_UNIX, SOCK_STREAM, 0);
        if (probe < 0) return;
        neverInherited(probe);
        ::fcntl(probe, F_SETFL, O_NONBLOCK);
        if (::connect(probe, reinterpret_cast<sockaddr*>(&at), sizeof at) != 0 &&
            errno == ECONNREFUSED)
            fs::remove(it->path(), ignored);
        ::close(probe);
    }
}

} // namespace

Channel::Channel(intptr_t handle) : handle_(handle) {
    const int socket = static_cast<int>(handle);
    neverInherited(socket);
    ::fcntl(socket, F_SETFL, O_NONBLOCK);
#ifdef SO_NOSIGPIPE
    const int on = 1;
    ::setsockopt(socket, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof on);
#endif
}

Channel::~Channel() {
    close();
    ::close(static_cast<int>(handle_));
}

void Channel::close() {
    // Wakes a poll on it
    if (!over_.exchange(true)) ::shutdown(static_cast<int>(handle_), SHUT_RDWR);
}

uint32_t Channel::listener() const {
    return 0;
}

bool Channel::transfer(bool write, char* bytes, size_t count, int milliseconds) {
    std::optional<Clock::time_point> end;
    if (milliseconds >= 0) end = Clock::now() + std::chrono::milliseconds(milliseconds);
    const int socket = static_cast<int>(handle_);
#ifdef MSG_NOSIGNAL
    const int flags = MSG_NOSIGNAL;
#else
    const int flags = 0;
#endif
    size_t at = 0;
    while (at < count && !over_) {
        const ssize_t n = write ? ::send(socket, bytes + at, count - at, flags)
                                : ::recv(socket, bytes + at, count - at, 0);
        if (n > 0) {
            at += static_cast<size_t>(n);
            continue;
        }
        if (n < 0 && errno == EINTR) continue;
        if (n == 0 || (errno != EAGAIN && errno != EWOULDBLOCK)) break;
        pollfd wait{socket, static_cast<short>(write ? POLLOUT : POLLIN), 0};
        const int ready = ::poll(&wait, 1, leftUntil(end));
        if (ready == 0 || (ready < 0 && errno != EINTR)) break;
    }
    if (at < count) close();
    return at == count;
}

std::unique_ptr<Channel> Channel::connect(const std::string& address, int milliseconds) {
    sockaddr_un at{};
    if (!addressOf(address, at)) return nullptr;
    const int made = ::socket(AF_UNIX, SOCK_STREAM, 0);
    if (made < 0) return nullptr;
    auto channel = std::make_unique<Channel>(made);
    const auto end = Clock::now() + std::chrono::milliseconds(milliseconds);
    while (::connect(made, reinterpret_cast<sockaddr*>(&at), sizeof at) != 0 && errno != EISCONN) {
        // A full queue answers EAGAIN on Linux
        if (errno != EAGAIN && errno != EINPROGRESS && errno != EALREADY && errno != EINTR)
            return nullptr;
        if (leftUntil(end) <= 0) return nullptr;
        std::this_thread::sleep_for(std::chrono::milliseconds(10));
    }
    if (!sameUser(made)) return nullptr;
    return channel;
}

struct Listener::State {
    int socket = -1;
    // Closing the second one ends the thread
    int wake[2] = {-1, -1};
    std::string path;
    std::thread thread;

    ~State() {
        if (socket >= 0) ::close(socket);
        for (const int end : wake) {
            if (end >= 0) ::close(end);
        }
        if (!path.empty()) ::unlink(path.c_str());
    }
};

std::unique_ptr<Listener> Listener::make(std::function<void(std::unique_ptr<Channel>)> accepted) {
    // The session's own folder first. One that can't be had, or whose path is past a socket's
    // limit, leaves the next
    std::vector<fs::path> places;
    // Each of an app's sandboxes has a runtime folder of its own. This one they share, also when an
    // agent's client starts the server without the session's variables
    if (lent::inSandbox()) places.emplace_back("/var/tmp");
    for (const char* variable : {"XDG_RUNTIME_DIR", "TMPDIR"}) {
        if (const char* value = std::getenv(variable); value && *value == '/')
            places.emplace_back(value);
    }
    places.emplace_back("/tmp");
    for (const fs::path& place : places) {
        const std::optional<fs::path> folder = socketFolder(place);
        if (!folder) continue;
        sweepSockets(*folder);
        const std::string path = (*folder / randomName(8)).string();
        sockaddr_un at{};
        if (!addressOf(path, at)) continue;
        std::unique_ptr<Listener> made(new Listener());
        State& state = *made->state_;
        state.socket = ::socket(AF_UNIX, SOCK_STREAM, 0);
        if (state.socket < 0 || ::pipe(state.wake) != 0) return nullptr;
        neverInherited(state.socket);
        for (const int end : state.wake) neverInherited(end);
        ::fcntl(state.socket, F_SETFL, O_NONBLOCK);
        if (::bind(state.socket, reinterpret_cast<sockaddr*>(&at), sizeof at) != 0) continue;
        state.path = path;
        if (::listen(state.socket, 16) != 0) continue;
        made->address_ = path;
        state.thread = std::thread([&state, accepted = std::move(accepted)] {
            for (;;) {
                pollfd waits[] = {{state.socket, POLLIN, 0}, {state.wake[0], POLLIN, 0}};
                if (::poll(waits, 2, -1) < 0) {
                    if (errno == EINTR) continue;
                    return;
                }
                if (waits[1].revents) return;
                if (!waits[0].revents) continue;
                const int client = ::accept(state.socket, nullptr, nullptr);
                if (client < 0) continue;
                auto channel = std::make_unique<Channel>(client);
                if (sameUser(client)) accepted(std::move(channel));
            }
        });
        return made;
    }
    return nullptr;
}

Listener::~Listener() {
    if (!state_->thread.joinable()) return;
    ::close(state_->wake[1]);
    state_->wake[1] = -1;
    state_->thread.join();
}

#endif

Listener::Listener() : state_(std::make_unique<State>()) {}

} // namespace bineye::running

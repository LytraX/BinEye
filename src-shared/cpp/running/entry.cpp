#include "entry.h"

#include "core/data_folder.h"
#include "identity.h"

#include <nlohmann/json.hpp>
#include <openssl/evp.h>

#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <optional>
#include <random>
#include <stdexcept>
#include <thread>

#ifdef _WIN32
#include <windows.h>
#else
#include <cerrno>
#include <fcntl.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace bineye::running {

namespace {

constexpr const char* kFolder = "running";
constexpr const char* kExtension = ".json";
// An entry's file until it's locked and whole
constexpr const char* kPart = ".part";
// An entry has a few marks for each open file. Past this it isn't one
constexpr size_t kMostText = 1u << 20;

std::string hex(const unsigned char* bytes, size_t count) {
    static const char* const digits = "0123456789abcdef";
    std::string text;
    for (size_t i = 0; i < count; ++i) {
        text += digits[bytes[i] >> 4];
        text += digits[bytes[i] & 15];
    }
    return text;
}

// The first 128 bits of a SHA-256
std::string digest(const std::string& text) {
    unsigned char bytes[EVP_MAX_MD_SIZE];
    unsigned int size = 0;
    if (!EVP_Digest(text.data(), text.size(), bytes, &size, EVP_sha256(), nullptr) || size < 16)
        throw std::runtime_error("SHA-256 failed");
    return hex(bytes, 16);
}

std::string markOf(const std::string& salt, const std::string& tell) {
    return digest(salt + ":" + tell);
}

// A line of JSON, and a line with its digest: the file is rewritten in place, under its lock, and a
// reader that meets a half-written one sees that the two don't agree
std::string sealed(const std::string& text) {
    return text + "\n" + digest(text) + "\n";
}

std::optional<std::string> unsealed(const std::string& contents) {
    const size_t end = contents.find('\n');
    if (end == std::string::npos) return std::nullopt;
    std::string text = contents.substr(0, end);
    // What follows may be the end of longer contents, yet to be cut off
    const std::string seal = digest(text) + "\n";
    if (contents.compare(end + 1, seal.size(), seal) != 0) return std::nullopt;
    return text;
}

#ifdef _WIN32
OVERLAPPED farByte() {
    OVERLAPPED at{};
    at.OffsetHigh = 0x7FFFFFFF;
    return at;
}

HANDLE handleOf(intptr_t handle) {
    return reinterpret_cast<HANDLE>(handle);
}
#endif

enum class State { Running, Gone, Unknown };

// Whether the entry's BinEye runs, and what its file holds. The lock is tried shared, so that two
// that look at once don't take each other for BinEye
State look(const fs::path& path, std::string& contents) {
    char block[16 * 1024];
#ifdef _WIN32
    HANDLE file = CreateFileW(path.c_str(), GENERIC_READ,
                              FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                              OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return State::Unknown;
    OVERLAPPED at = farByte();
    State state = State::Running;
    if (LockFileEx(file, LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &at)) {
        UnlockFileEx(file, 0, 1, 0, &at);
        state = State::Gone;
    } else if (GetLastError() != ERROR_LOCK_VIOLATION && GetLastError() != ERROR_IO_PENDING) {
        state = State::Unknown;
    }
    DWORD n = 0;
    while (state == State::Running && contents.size() < kMostText &&
           ReadFile(file, block, sizeof block, &n, nullptr) && n > 0)
        contents.append(block, n);
    CloseHandle(file);
#else
    const int file = ::open(path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
    if (file < 0) return State::Unknown;
    State state = State::Running;
    if (::flock(file, LOCK_SH | LOCK_NB) == 0) {
        state = State::Gone;
    } else if (errno != EWOULDBLOCK) {
        state = State::Unknown;
    }
    ssize_t n = 0;
    while (state == State::Running && contents.size() < kMostText &&
           (n = ::read(file, block, sizeof block)) > 0)
        contents.append(block, static_cast<size_t>(n));
    ::close(file);
#endif
    return state;
}

std::string textAt(const json& object, const char* name) {
    const auto found = object.find(name);
    return found != object.end() && found->is_string() ? found->get<std::string>() : std::string();
}

// What is understood of an entry, whatever its format
Running parsed(const std::string& id, const std::string& text) {
    Running entry;
    entry.id = id;
    const json object = json::parse(text, nullptr, false);
    if (!object.is_object()) return entry;
    if (const auto format = object.find("format");
        format != object.end() && format->is_number_integer())
        entry.format = format->get<int>();
    entry.app = textAt(object, "app");
    entry.address = textAt(object, "address");
    entry.salt = textAt(object, "salt");
    if (const auto marks = object.find("files"); marks != object.end() && marks->is_array()) {
        for (const json& mark : *marks) {
            if (mark.is_string()) entry.marks.push_back(mark.get<std::string>());
        }
    }
    return entry;
}

} // namespace

std::string randomName(size_t bytes) {
    std::random_device random;
    std::vector<unsigned char> drawn(bytes);
    for (auto& byte : drawn) byte = static_cast<unsigned char>(random() & 0xFF);
    return hex(drawn.data(), drawn.size());
}

LockedFile::~LockedFile() {
    if (handle_ == -1) return;
#ifdef _WIN32
    CloseHandle(handleOf(handle_));
#else
    ::close(static_cast<int>(handle_));
#endif
}

std::unique_ptr<LockedFile> LockedFile::make(const fs::path& path) {
    std::unique_ptr<LockedFile> made(new LockedFile());
#ifdef _WIN32
    HANDLE file = CreateFileW(path.c_str(), GENERIC_READ | GENERIC_WRITE,
                              FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                              CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return nullptr;
    made->handle_ = reinterpret_cast<intptr_t>(file);
    OVERLAPPED at = farByte();
    if (!LockFileEx(file, LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &at))
        return nullptr;
#else
    const int file = ::open(path.c_str(), O_RDWR | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0600);
    if (file < 0) return nullptr;
    made->handle_ = file;
    if (::flock(file, LOCK_EX | LOCK_NB) != 0) return nullptr;
#endif
    return made;
}

bool LockedFile::write(const std::string& text) {
#ifdef _WIN32
    HANDLE file = handleOf(handle_);
    const LARGE_INTEGER start{};
    DWORD written = 0;
    return SetFilePointerEx(file, start, nullptr, FILE_BEGIN) &&
           WriteFile(file, text.data(), static_cast<DWORD>(text.size()), &written, nullptr) &&
           written == text.size() && SetEndOfFile(file);
#else
    const int file = static_cast<int>(handle_);
    for (size_t at = 0; at < text.size();) {
        const ssize_t n =
            ::pwrite(file, text.data() + at, text.size() - at, static_cast<off_t>(at));
        if (n <= 0) return false;
        at += static_cast<size_t>(n);
    }
    return ::ftruncate(file, static_cast<off_t>(text.size())) == 0;
#endif
}

std::unique_ptr<Entry> Entry::make(const fs::path& dataFolder, const std::string& app) {
    std::unique_ptr<Entry> made(new Entry());
    made->id_ = randomName();
    made->salt_ = randomName();
    made->app_ = app;
    const fs::path folder = dataFolder / kFolder;
    std::error_code error;
    fs::create_directories(folder, error);
    made->path_ = folder / (made->id_ + kExtension);
    const fs::path part = folder / (made->id_ + kPart);
    made->file_ = LockedFile::make(part);
    if (!made->file_) return nullptr;
    made->write();
    // Seen by others only now that it's locked and whole
    fs::rename(part, made->path_, error);
    if (error) {
        made->file_.reset();
        fs::remove(part, error);
        return nullptr;
    }
    return made;
}

Entry::~Entry() {
    if (!file_) return;
    std::error_code error;
    fs::remove(path_, error);
}

void Entry::abandon() {
    std::lock_guard<std::mutex> lock(mutex_);
    file_.reset();
}

void Entry::write() {
    if (!file_) return;
    json object{{"format", kEntryFormat}, {"app", app_}, {"salt", salt_}, {"files", marks_}};
    if (!address_.empty()) object["address"] = address_;
    file_->write(sealed(object.dump(-1, ' ', false, json::error_handler_t::replace)));
}

void Entry::listensAt(const std::string& address) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (address == address_) return;
    address_ = address;
    write();
}

void Entry::holds(const std::vector<fs::path>& files) {
    std::vector<std::string> marks;
    for (const fs::path& file : files) {
        for (std::string& mark : marksOf(tellsOf(file))) marks.push_back(std::move(mark));
    }
    marked(std::move(marks));
}

std::vector<std::string> Entry::marksOf(const std::vector<std::string>& tells) const {
    std::vector<std::string> marks;
    for (const std::string& tell : tells) marks.push_back(markOf(salt_, tell));
    return marks;
}

void Entry::marked(std::vector<std::string> marks) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (marks == marks_) return;
    marks_ = std::move(marks);
    write();
}

bool Running::holds(const std::vector<std::string>& tells) const {
    if (marks.empty() || salt.empty()) return false;
    return std::any_of(tells.begin(), tells.end(), [this](const std::string& tell) {
        return std::find(marks.begin(), marks.end(), markOf(salt, tell)) != marks.end();
    });
}

std::vector<Running> runningIn(const fs::path& dataFolder, bool tidy) {
    std::vector<Running> all;
    std::error_code error;
    fs::directory_iterator it(dataFolder / kFolder, error);
    for (const fs::directory_iterator end; !error && it != end; it.increment(error)) {
        const fs::path path = it->path();
        std::error_code ignored;
        if (path.extension() == kPart) {
            // Left by a BinEye killed before it gave the file its name. A young one may be a
            // BinEye's that starts now, between making the file and locking it
            std::string contents;
            const auto written = fs::last_write_time(path, ignored);
            if (tidy && !ignored &&
                fs::file_time_type::clock::now() - written > std::chrono::minutes(1) &&
                look(path, contents) == State::Gone)
                fs::remove(path, ignored);
            continue;
        }
        if (path.extension() != kExtension) continue;
        std::optional<std::string> text;
        State state = State::Running;
        // Half-written for well under a millisecond
        for (int tries = 0; tries < 40 && state == State::Running && !text; ++tries) {
            if (tries) std::this_thread::sleep_for(std::chrono::milliseconds(5));
            std::string contents;
            state = look(path, contents);
            if (state == State::Running) text = unsealed(contents);
        }
        if (state == State::Gone && tidy) fs::remove(path, ignored);
        if (state == State::Running && text) all.push_back(parsed(utf8Of(path.stem()), *text));
    }
    return all;
}

std::vector<fs::path> dataFolders() {
    std::vector<fs::path> folders{bineye::dataFolder()};
#ifdef _WIN32
    // What a Store app writes to %APPDATA% lands in its package's own folder, named after the
    // manifest's Identity (assets/AppxManifest.xml.in) and a hash of its publisher
    if (const wchar_t* local = _wgetenv(L"LOCALAPPDATA"); local && *local) {
        std::error_code error;
        fs::directory_iterator it(fs::path(local) / "Packages", error);
        for (const fs::directory_iterator end; !error && it != end; it.increment(error)) {
            if (it->path().filename().native().rfind(L"LytraX.BinEye_", 0) == 0)
                folders.push_back(it->path() / "LocalCache" / "Roaming" / "BinEye");
        }
    }
#elif defined(__linux__)
    // The snap's XDG_DATA_HOME lies in a home of its own, by revision; `current` is the one that
    // is installed
    if (const char* home = std::getenv("HOME"); home && *home)
        folders.push_back(fs::path(home) / "snap" / "bineye" / "current" / ".local" / "share" /
                          "BinEye");
#endif
    return folders;
}

bool openInBinEye(const fs::path& file) {
    const std::vector<std::string> tells = tellsOf(file);
    if (tells.empty()) return false;
    bool own = true;
    for (const fs::path& folder : dataFolders()) {
        for (const Running& entry : runningIn(folder, own)) {
            if (entry.holds(tells)) return true;
        }
        own = false;
    }
    return false;
}

} // namespace bineye::running

#include "Process.h"

#include <lent.h>

#include <algorithm>
#include <cstring>

#ifdef _WIN32
#include <windows.h>
#else
#include <cerrno>
#include <csignal>
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/resource.h>
#include <sys/file.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <mutex>
#include <random>
#include <thread>
#endif
#ifdef __linux__
#include <sys/prctl.h>
#include <sys/syscall.h>
#endif
#ifdef __APPLE__
#include <libproc.h>
#include <mach-o/dyld.h>
#include <spawn.h>
#include <sys/proc_info.h>
extern char** environ;
#endif

namespace bineye::bitsmixer::host {

#ifdef _WIN32

void setLockFolder(const std::string&) {}

namespace {

std::wstring wide(const std::string& s) {
    if (s.empty()) return {};
    int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    std::wstring w(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), &w[0], n);
    return w;
}

std::string utf8(const std::wstring& w) {
    if (w.empty()) return {};
    int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), nullptr, 0,
                                nullptr, nullptr);
    std::string s(static_cast<size_t>(n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), &s[0], n, nullptr,
                        nullptr);
    return s;
}

std::string lastError(const char* what) {
    return std::string(what) + " failed (" + std::to_string(GetLastError()) + ")";
}

} // namespace

bool spawnEngine(const SpawnOptions& o, EngineProcess& p, std::string& error,
                 std::string& limitNote) {
    SECURITY_ATTRIBUTES sa{sizeof sa, nullptr, TRUE};
    HANDLE inR = nullptr, inW = nullptr, outR = nullptr, outW = nullptr;
    if (!CreatePipe(&inR, &inW, &sa, 1 << 20)) {
        error = lastError("CreatePipe");
        return false;
    }
    if (!CreatePipe(&outR, &outW, &sa, 1 << 20)) {
        error = lastError("CreatePipe");
        CloseHandle(inR);
        CloseHandle(inW);
        return false;
    }
    // The host's ends aren't inherited
    SetHandleInformation(inW, HANDLE_FLAG_INHERIT, 0);
    SetHandleInformation(outR, HANDLE_FLAG_INHERIT, 0);
    HANDLE nul =
        CreateFileW(L"NUL", GENERIC_WRITE, FILE_SHARE_WRITE, &sa, OPEN_EXISTING, 0, nullptr);

    std::wstring cmd = L"\"" + wide(o.exe) + L"\"";
    for (auto& a : o.args) cmd += L" \"" + wide(a) + L"\"";

    // Only these three handles are inherited, whatever else of the app's is inheritable
    HANDLE inherit[3] = {inR, outW, nul};
    SIZE_T attrSize = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &attrSize);
    std::vector<char> attrBuf(attrSize);
    auto* attrs = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(attrBuf.data());
    InitializeProcThreadAttributeList(attrs, 1, 0, &attrSize);
    UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherit, sizeof inherit,
                              nullptr, nullptr);
    STARTUPINFOEXW si{};
    si.StartupInfo.cb = sizeof si;
    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    si.StartupInfo.hStdInput = inR;
    si.StartupInfo.hStdOutput = outW;
    si.StartupInfo.hStdError = nul;
    si.lpAttributeList = attrs;
    PROCESS_INFORMATION pi{};
    // Suspended, so it's in the job before it runs a single instruction
    BOOL ok = CreateProcessW(nullptr, &cmd[0], nullptr, nullptr, TRUE,
                             CREATE_SUSPENDED | CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT,
                             nullptr, nullptr, &si.StartupInfo, &pi);
    DeleteProcThreadAttributeList(attrs);
    CloseHandle(inR);
    CloseHandle(outW);
    CloseHandle(nul);
    if (!ok) {
        error = lastError("CreateProcess");
        CloseHandle(inW);
        CloseHandle(outR);
        return false;
    }
    HANDLE job = CreateJobObjectW(nullptr, nullptr);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION info{};
    // The engine dies with the host, whatever ends the host; a crash shows no dialog
    info.BasicLimitInformation.LimitFlags =
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
    if (o.memoryLimit) {
        info.BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_PROCESS_MEMORY;
        info.ProcessMemoryLimit = static_cast<SIZE_T>(o.memoryLimit);
    }
    SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info, sizeof info);
    // The completion port says when the memory limit was hit
    HANDLE port = CreateIoCompletionPort(INVALID_HANDLE_VALUE, nullptr, 0, 1);
    JOBOBJECT_ASSOCIATE_COMPLETION_PORT acp{};
    acp.CompletionKey = job;
    acp.CompletionPort = port;
    SetInformationJobObject(job, JobObjectAssociateCompletionPortInformation, &acp, sizeof acp);
    if (!AssignProcessToJobObject(job, pi.hProcess)) {
        error = lastError("AssignProcessToJobObject");
        TerminateProcess(pi.hProcess, bineye::bitsmixer::proto::kExitKilled);
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
        CloseHandle(job);
        CloseHandle(port);
        CloseHandle(inW);
        CloseHandle(outR);
        return false;
    }
    limitNote = o.memoryLimit ? "job object: ProcessMemoryLimit, kill on close"
                              : "job object: kill on close";
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);
    p.process = pi.hProcess;
    p.job = job;
    p.port = port;
    p.pid = static_cast<long>(pi.dwProcessId);
    p.channel.reset(outR, inW);
    return true;
}

void killEngine(EngineProcess& p) {
    if (p.process)
        TerminateProcess(static_cast<HANDLE>(p.process), bineye::bitsmixer::proto::kExitKilled);
}

void killPid(long pid) {
    HANDLE h = OpenProcess(PROCESS_TERMINATE, FALSE, static_cast<DWORD>(pid));
    if (!h) return;
    TerminateProcess(h, bineye::bitsmixer::proto::kExitKilled);
    CloseHandle(h);
}

bool waitEngine(EngineProcess& p, uint32_t ms, int& exitCode) {
    if (!p.process) return false;
    if (WaitForSingleObject(static_cast<HANDLE>(p.process), ms) != WAIT_OBJECT_0) return false;
    DWORD code = 0;
    GetExitCodeProcess(static_cast<HANDLE>(p.process), &code);
    exitCode = static_cast<int>(code);
    return true;
}

bool memoryLimitHit(EngineProcess& p) {
    if (!p.port) return false;
    DWORD msg = 0;
    ULONG_PTR key = 0;
    LPOVERLAPPED ov = nullptr;
    bool hit = false;
    while (GetQueuedCompletionStatus(static_cast<HANDLE>(p.port), &msg, &key, &ov, 0)) {
        if (msg == JOB_OBJECT_MSG_PROCESS_MEMORY_LIMIT || msg == JOB_OBJECT_MSG_JOB_MEMORY_LIMIT)
            hit = true;
    }
    return hit;
}

void closeEngine(EngineProcess& p) {
    p.channel.close();
    if (p.process) CloseHandle(static_cast<HANDLE>(p.process));
    if (p.job) CloseHandle(static_cast<HANDLE>(p.job)); // kills it if it still runs
    if (p.port) CloseHandle(static_cast<HANDLE>(p.port));
    p.process = p.job = p.port = nullptr;
    p.pid = 0;
}

uint64_t footprint(long) {
    return 0;
}

bool watchdogIsTheLimit() {
    return false;
}

uint64_t stackHeadroom() {
    return 0;
}

std::string selfExePath() {
    std::vector<wchar_t> buf(32 * 1024);
    DWORD n = GetModuleFileNameW(nullptr, buf.data(), static_cast<DWORD>(buf.size()));
    return utf8(std::wstring(buf.data(), n));
}

long selfPid() {
    return static_cast<long>(GetCurrentProcessId());
}

intptr_t handleForEngine(EngineProcess& p, intptr_t hostHandle, std::string& error) {
    HANDLE dup = nullptr;
    if (!DuplicateHandle(GetCurrentProcess(), reinterpret_cast<HANDLE>(hostHandle),
                         static_cast<HANDLE>(p.process), &dup, 0, FALSE, DUPLICATE_SAME_ACCESS)) {
        error = lastError("DuplicateHandle");
        return -1;
    }
    return reinterpret_cast<intptr_t>(dup);
}

bool createRegion(uint64_t size, SharedRegion& r, std::string& error) {
    HANDLE h =
        CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE,
                           static_cast<DWORD>(size >> 32), static_cast<DWORD>(size), nullptr);
    if (!h) {
        error = lastError("CreateFileMapping");
        return false;
    }
    void* ptr = MapViewOfFile(h, FILE_MAP_ALL_ACCESS, 0, 0, static_cast<SIZE_T>(size));
    if (!ptr) {
        error = lastError("MapViewOfFile");
        CloseHandle(h);
        return false;
    }
    r.ptr = static_cast<uint8_t*>(ptr);
    r.size = size;
    r.handle = reinterpret_cast<intptr_t>(h);
    return true;
}

void destroyRegion(SharedRegion& r) {
    if (r.ptr) UnmapViewOfFile(r.ptr);
    if (r.handle != -1) CloseHandle(reinterpret_cast<HANDLE>(r.handle));
    r = SharedRegion{};
}

static std::string stampOf(const BY_HANDLE_FILE_INFORMATION& info) {
    const uint64_t size = (static_cast<uint64_t>(info.nFileSizeHigh) << 32) | info.nFileSizeLow;
    const uint64_t mtime = (static_cast<uint64_t>(info.ftLastWriteTime.dwHighDateTime) << 32) |
                           info.ftLastWriteTime.dwLowDateTime;
    const uint64_t index = (static_cast<uint64_t>(info.nFileIndexHigh) << 32) | info.nFileIndexLow;
    return "w:" + std::to_string(size) + ":" + std::to_string(mtime) + ":" +
           std::to_string(info.dwVolumeSerialNumber) + ":" + std::to_string(index);
}

bool openForEngine(const std::string& utf8Path, OpenedFile& f, std::string& error) {
    HANDLE h =
        CreateFileW(wide(utf8Path).c_str(), GENERIC_READ,
                    FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
                    FILE_ATTRIBUTE_NORMAL | FILE_FLAG_SEQUENTIAL_SCAN, nullptr);
    if (h == INVALID_HANDLE_VALUE) {
        f.code = static_cast<long>(GetLastError());
        error = lastError("CreateFile");
        return false;
    }
    BY_HANDLE_FILE_INFORMATION info{};
    if (GetFileType(h) != FILE_TYPE_DISK || !GetFileInformationByHandle(h, &info) ||
        (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) {
        error = "not a regular file";
        CloseHandle(h);
        return false;
    }
    f.handle = reinterpret_cast<intptr_t>(h);
    f.size = (static_cast<uint64_t>(info.nFileSizeHigh) << 32) | info.nFileSizeLow;
    f.stamp = stampOf(info);
    return true;
}

bool fileIdOfHandle(intptr_t handle, FileId& id) {
    BY_HANDLE_FILE_INFORMATION info{};
    if (!GetFileInformationByHandle(reinterpret_cast<HANDLE>(handle), &info)) return false;
    id.volume = info.dwVolumeSerialNumber;
    id.index = (static_cast<uint64_t>(info.nFileIndexHigh) << 32) | info.nFileIndexLow;
    return true;
}

// Attributes only, shared every way: a file another program holds open still answers
static HANDLE openToLook(const std::string& utf8Path) {
    return CreateFileW(wide(utf8Path).c_str(), FILE_READ_ATTRIBUTES,
                       FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                       OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
}

bool fileIdOfPath(const std::string& utf8Path, FileId& id) {
    HANDLE h = openToLook(utf8Path);
    if (h == INVALID_HANDLE_VALUE) return false;
    const bool ok = fileIdOfHandle(reinterpret_cast<intptr_t>(h), id);
    CloseHandle(h);
    return ok;
}

std::string stampOfPath(const std::string& utf8Path) {
    HANDLE h = openToLook(utf8Path);
    if (h == INVALID_HANDLE_VALUE) return {};
    BY_HANDLE_FILE_INFORMATION info{};
    const bool ok = GetFileInformationByHandle(h, &info);
    CloseHandle(h);
    return ok ? stampOf(info) : std::string();
}

bool openDocForEngine(const std::string& utf8Path, bool create, OpenedFile& f, bool& writable,
                      std::string& error) {
    writable = true;
    HANDLE h = CreateFileW(wide(utf8Path).c_str(), GENERIC_READ | GENERIC_WRITE,
                           FILE_SHARE_READ | FILE_SHARE_DELETE, nullptr,
                           create ? CREATE_ALWAYS : OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE && !create && GetLastError() == ERROR_ACCESS_DENIED) {
        // A read-only file (or folder): the document opens, and Save becomes Save As
        writable = false;
        h = CreateFileW(wide(utf8Path).c_str(), GENERIC_READ,
                        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                        OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    }
    if (h == INVALID_HANDLE_VALUE) {
        f.code = static_cast<long>(GetLastError());
        error = lastError("CreateFile");
        return false;
    }
    BY_HANDLE_FILE_INFORMATION info{};
    if (GetFileType(h) != FILE_TYPE_DISK || !GetFileInformationByHandle(h, &info) ||
        (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) {
        error = "not a regular file";
        CloseHandle(h);
        return false;
    }
    uint64_t size = (static_cast<uint64_t>(info.nFileSizeHigh) << 32) | info.nFileSizeLow;
    uint64_t index = (static_cast<uint64_t>(info.nFileIndexHigh) << 32) | info.nFileIndexLow;
    f.handle = reinterpret_cast<intptr_t>(h);
    f.size = size;
    // A document's file changes as it's saved: its stamp is its identity only
    f.stamp = "d:" + std::to_string(info.dwVolumeSerialNumber) + ":" + std::to_string(index);
    return true;
}

void closeOpened(OpenedFile& f) {
    if (f.handle != -1) CloseHandle(reinterpret_cast<HANDLE>(f.handle));
    f.handle = -1;
}

bool readOpened(const OpenedFile& f, std::string& out, std::string& error) {
    out.resize(static_cast<size_t>(f.size));
    size_t at = 0;
    while (at < out.size()) {
        const DWORD part = static_cast<DWORD>(std::min<size_t>(out.size() - at, 1u << 20));
        DWORD got = 0;
        if (!ReadFile(reinterpret_cast<HANDLE>(f.handle), out.data() + at, part, &got, nullptr)) {
            error = lastError("ReadFile");
            return false;
        }
        if (got == 0) break; // shorter by now
        at += got;
    }
    out.resize(at);
    return true;
}

#else // POSIX

namespace {

std::string errnoText(const char* what) {
    return std::string(what) + ": " + std::strerror(errno);
}

} // namespace

bool spawnEngine(const SpawnOptions& o, EngineProcess& p, std::string& error,
                 std::string& limitNote) {
    int sv[2];
    if (socketpair(AF_UNIX, SOCK_STREAM, 0, sv) != 0) {
        error = errnoText("socketpair");
        return false;
    }
    fcntl(sv[0], F_SETFD, FD_CLOEXEC);
#ifdef SO_NOSIGPIPE
    int one = 1;
    setsockopt(sv[0], SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one);
#endif
    signal(SIGPIPE, SIG_IGN);
    // Everything the child needs is built before fork: after it, only async-signal-safe calls
    std::vector<std::string> all{o.exe};
    all.insert(all.end(), o.args.begin(), o.args.end());
    all.push_back("--channel");
    all.push_back("3");
    all.push_back("--host-pid");
    all.push_back(std::to_string(static_cast<long>(getpid())));
    std::vector<char*> argv;
    for (auto& a : all) argv.push_back(const_cast<char*>(a.c_str()));
    argv.push_back(nullptr);

#ifdef __APPLE__
    posix_spawn_file_actions_t fa;
    posix_spawn_file_actions_init(&fa);
    posix_spawn_file_actions_adddup2(&fa, sv[1], 3);
    posix_spawnattr_t attr;
    posix_spawnattr_init(&attr);
    // Every descriptor not named in the file actions is closed in the child
    posix_spawnattr_setflags(&attr, POSIX_SPAWN_CLOEXEC_DEFAULT);
    pid_t pid = 0;
    int rc = posix_spawn(&pid, o.exe.c_str(), &fa, &attr, argv.data(), environ);
    posix_spawn_file_actions_destroy(&fa);
    posix_spawnattr_destroy(&attr);
    ::close(sv[1]);
    if (rc != 0) {
        errno = rc;
        error = errnoText("posix_spawn");
        ::close(sv[0]);
        return false;
    }
    limitNote = "no OS limit on macOS: the host's watchdog on the footprint";
#else
    const rlim_t limit = static_cast<rlim_t>(o.memoryLimit);
    pid_t parent = getpid();
    pid_t pid = fork();
    if (pid < 0) {
        error = errnoText("fork");
        ::close(sv[0]);
        ::close(sv[1]);
        return false;
    }
    if (pid == 0) {
        prctl(PR_SET_PDEATHSIG, SIGKILL); // the engine dies with the host
        if (getppid() != parent) _exit(bineye::bitsmixer::proto::kExitHostGone);
        if (limit) {
            struct rlimit r{limit, limit};
            // RLIMIT_AS breaks a threaded engine; RLIMIT_DATA doesn't
            setrlimit(RLIMIT_DATA, &r);
        }
        if (sv[1] != 3) {
            dup2(sv[1], 3);
            ::close(sv[1]);
        } else {
            fcntl(3, F_SETFD, 0);
        }
#ifdef SYS_close_range
        syscall(SYS_close_range, 4u, ~0u, 0u);
#else
        for (int fd = 4; fd < 4096; ++fd) ::close(fd);
#endif
        execv(argv[0], argv.data());
        _exit(127);
    }
    ::close(sv[1]);
    limitNote = limit ? "RLIMIT_DATA, PR_SET_PDEATHSIG" : "PR_SET_PDEATHSIG";
#endif
    p.pid = pid;
    p.channel.reset(sv[0], sv[0]);
    return true;
}

void killEngine(EngineProcess& p) {
    if (p.pid > 0) kill(static_cast<pid_t>(p.pid), SIGKILL);
}

void killPid(long pid) {
    if (pid > 0) kill(static_cast<pid_t>(pid), SIGKILL);
}

bool waitEngine(EngineProcess& p, uint32_t ms, int& exitCode) {
    if (p.pid <= 0) return false;
    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(ms);
    for (;;) {
        int st = 0;
        pid_t r = waitpid(static_cast<pid_t>(p.pid), &st, WNOHANG);
        if (r == static_cast<pid_t>(p.pid)) {
            exitCode = WIFEXITED(st) ? WEXITSTATUS(st) : WIFSIGNALED(st) ? 128 + WTERMSIG(st) : -1;
            p.pid = -p.pid; // reaped
            return true;
        }
        if (r < 0) return false;
        if (std::chrono::steady_clock::now() >= deadline) return false;
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
}

bool memoryLimitHit(EngineProcess&) {
    return false;
}

void closeEngine(EngineProcess& p) {
    p.channel.close();
    p.pid = 0;
}

#ifdef __APPLE__
uint64_t footprint(long pid) {
    // The physical footprint (Activity Monitor's Memory), not the resident size: macOS compresses
    // idle pages, so resident size understates what a process holds
    rusage_info_v2 ri{};
    if (proc_pid_rusage(static_cast<int>(pid), RUSAGE_INFO_V2,
                        reinterpret_cast<rusage_info_t*>(&ri)) != 0) {
        return 0;
    }
    return ri.ri_phys_footprint;
}

bool watchdogIsTheLimit() {
    return true;
}

uint64_t stackHeadroom() {
    return 0;
}

std::string selfExePath() {
    uint32_t n = 0;
    _NSGetExecutablePath(nullptr, &n);
    std::string s(n, '\0');
    if (_NSGetExecutablePath(&s[0], &n) != 0) return {};
    s.resize(std::strlen(s.c_str()));
    char real[PATH_MAX];
    return realpath(s.c_str(), real) ? std::string(real) : s;
}
#else
uint64_t footprint(long) {
    return 0;
}

bool watchdogIsTheLimit() {
    return false;
}

uint64_t stackHeadroom() {
    return 12ull * (8ull << 20);
}

std::string selfExePath() {
    char buf[4096];
    ssize_t n = readlink("/proc/self/exe", buf, sizeof buf - 1);
    if (n <= 0) return {};
    return std::string(buf, static_cast<size_t>(n));
}
#endif

long selfPid() {
    return static_cast<long>(getpid());
}

intptr_t handleForEngine(EngineProcess&, intptr_t hostHandle, std::string&) {
    return hostHandle; // sent with the frame (SCM_RIGHTS), which duplicates it into the engine
}

bool createRegion(uint64_t size, SharedRegion& r, std::string& error) {
    int fd = -1;
#ifdef __linux__
    // Anonymous, no name under /dev/shm (which a strict snap confines to snap.<name>.*)
    fd = static_cast<int>(syscall(SYS_memfd_create, "bineye-bm", 1u /* MFD_CLOEXEC */));
    if (fd < 0) {
        error = errnoText("memfd_create");
        return false;
    }
#else
    // A random name, unlinked at once: only the descriptor is left
    std::random_device rd;
    std::string name = "/bineye-bm-" + std::to_string(rd() % 1000000000u);
    fd = shm_open(name.c_str(), O_CREAT | O_EXCL | O_RDWR, 0600);
    if (fd < 0) {
        error = errnoText("shm_open");
        return false;
    }
    shm_unlink(name.c_str());
    fcntl(fd, F_SETFD, FD_CLOEXEC);
#endif
    if (ftruncate(fd, static_cast<off_t>(size)) != 0) {
        error = errnoText("ftruncate");
        ::close(fd);
        return false;
    }
    void* ptr = mmap(nullptr, static_cast<size_t>(size), PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    if (ptr == MAP_FAILED) {
        error = errnoText("mmap");
        ::close(fd);
        return false;
    }
    r.ptr = static_cast<uint8_t*>(ptr);
    r.size = size;
    r.handle = fd;
    return true;
}

void destroyRegion(SharedRegion& r) {
    if (r.ptr) munmap(r.ptr, static_cast<size_t>(r.size));
    if (r.handle >= 0) ::close(static_cast<int>(r.handle));
    r = SharedRegion{};
}

namespace {

std::mutex standInMutex;
std::string standIns; // set once, at the start

std::string standInFolder() {
    const std::lock_guard<std::mutex> lock(standInMutex);
    return standIns;
}

// The file at `path`, made and locked; -1 and `errno` when another has it. It may be removed by who
// sweeps between its opening and its lock, and a lock on a file without a name is nobody's
int lockNamed(const std::string& path) {
    for (;;) {
        const int fd = ::open(path.c_str(), O_RDWR | O_CREAT | O_CLOEXEC, 0600);
        if (fd < 0) return -1;
        if (flock(fd, LOCK_EX | LOCK_NB) != 0) {
            const int e = errno;
            ::close(fd);
            errno = e;
            return -1;
        }
        struct stat held{};
        struct stat named{};
        if (::fstat(fd, &held) == 0 && ::stat(path.c_str(), &named) == 0 &&
            held.st_ino == named.st_ino && held.st_dev == named.st_dev)
            return fd;
        ::close(fd);
    }
}

int lockStandIn(const std::string& folder, const std::string& place) {
    // FNV-1a, 64 bits
    uint64_t hash = 14695981039346656037ull;
    for (const unsigned char c : place) hash = (hash ^ c) * 1099511628211ull;
    char name[17];
    std::snprintf(name, sizeof name, "%016llx", static_cast<unsigned long long>(hash));
    return lockNamed(folder + "/" + name);
}

} // namespace

void setLockFolder(const std::string& folder) {
    std::error_code error;
    std::filesystem::create_directories(std::filesystem::u8path(folder), error);
    {
        const std::lock_guard<std::mutex> lock(standInMutex);
        standIns = folder;
    }
    // Those no window holds
    for (std::filesystem::directory_iterator each(std::filesystem::u8path(folder), error), end;
         !error && each != end; each.increment(error)) {
        const std::string path = each->path().u8string();
        const int fd = lockNamed(path);
        if (fd < 0) continue;
        ::unlink(path.c_str());
        ::close(fd);
    }
}

static std::string stampOf(const struct stat& st) {
#ifdef __APPLE__
    const struct timespec& at = st.st_mtimespec;
#else
    const struct timespec& at = st.st_mtim;
#endif
    const long long mtimeNs = static_cast<long long>(at.tv_sec) * 1000000000LL + at.tv_nsec;
    return "p:" + std::to_string(static_cast<uint64_t>(st.st_size)) + ":" +
           std::to_string(mtimeNs) + ":" +
           std::to_string(static_cast<unsigned long long>(st.st_dev)) + ":" +
           std::to_string(static_cast<unsigned long long>(st.st_ino));
}

bool openForEngine(const std::string& utf8Path, OpenedFile& f, std::string& error) {
    int fd = ::open(lent::openable(utf8Path).c_str(), O_RDONLY | O_CLOEXEC | O_NONBLOCK);
    if (fd < 0) {
        f.code = errno;
        error = errnoText("open");
        return false;
    }
    struct stat st{};
    // Anything that isn't a regular file (a FIFO, a device, /proc) lies about its size and can
    // block (bitsmixer-sources.md 7.2)
    if (fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) {
        error = "not a regular file";
        ::close(fd);
        return false;
    }
    fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) & ~O_NONBLOCK);
    f.handle = fd;
    f.size = static_cast<uint64_t>(st.st_size);
    f.stamp = stampOf(st);
    return true;
}

bool fileIdOfHandle(intptr_t handle, FileId& id) {
    struct stat st{};
    if (fstat(static_cast<int>(handle), &st) != 0) return false;
    id.volume = static_cast<uint64_t>(st.st_dev);
    id.index = static_cast<uint64_t>(st.st_ino);
    return true;
}

bool fileIdOfPath(const std::string& utf8Path, FileId& id) {
    struct stat st{};
    if (::stat(lent::openable(utf8Path).c_str(), &st) != 0) return false;
    id.volume = static_cast<uint64_t>(st.st_dev);
    id.index = static_cast<uint64_t>(st.st_ino);
    return true;
}

std::string stampOfPath(const std::string& utf8Path) {
    struct stat st{};
    return ::stat(lent::openable(utf8Path).c_str(), &st) == 0 ? stampOf(st) : std::string();
}

bool openDocForEngine(const std::string& utf8Path, bool create, OpenedFile& f, bool& writable,
                      std::string& error) {
    writable = true;
    // Never O_TRUNC here: a file another BinEye holds would be emptied before its lock refused us.
    // It's truncated once the lock is ours (below)
    int flags = O_RDWR | O_CLOEXEC | O_NONBLOCK | (create ? O_CREAT : 0);
    const std::string path = lent::openable(utf8Path);
    int fd = ::open(path.c_str(), flags, 0644);
    if (fd < 0 && !create && (errno == EACCES || errno == EROFS || errno == EPERM)) {
        writable = false;
        fd = ::open(path.c_str(), O_RDONLY | O_CLOEXEC | O_NONBLOCK);
    }
    if (fd < 0) {
        f.code = errno;
        error = errnoText("open");
        return false;
    }
    struct stat st{};
    if (fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) {
        error = "not a regular file";
        ::close(fd);
        return false;
    }
    if (writable) {
        // An exclusive advisory lock while it's open for writing, as Windows'
        // sharing mode (no FILE_SHARE_WRITE) refuses a second writer: two BinEye instances never
        // append to one working copy or document. It's the open file description's, so the engine's
        // duplicate holds it too, until both are closed. A refusal is "Resource busy", the words
        // the page reads as "open in another BinEye window"
        if (flock(fd, LOCK_EX | LOCK_NB) != 0) {
            int e = errno;
            // The portal's file system has no locks: a file of BinEye's own stands for the document
            if (const std::string folder = standInFolder(); e == ENOSYS && !folder.empty()) {
                f.lock = lockStandIn(folder, lent::placeOf(path));
                e = f.lock < 0 ? errno : 0;
            }
            if (e == 0) {
                // Locked
            } else {
                ::close(fd);
                error = e == EWOULDBLOCK ? "open: Resource busy (another BinEye has it open)"
                                         : "flock: " + std::string(std::strerror(e));
                return false;
            }
        }
        if (create && (ftruncate(fd, 0) != 0 || fstat(fd, &st) != 0)) {
            error = errnoText("ftruncate");
            ::close(fd);
            if (f.lock >= 0) ::close(static_cast<int>(f.lock));
            f.lock = -1;
            return false;
        }
    }
    fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) & ~O_NONBLOCK);
    f.handle = fd;
    f.size = static_cast<uint64_t>(st.st_size);
    f.stamp = "d:" + std::to_string(static_cast<unsigned long long>(st.st_dev)) + ":" +
              std::to_string(static_cast<unsigned long long>(st.st_ino));
    return true;
}

void closeOpened(OpenedFile& f) {
    if (f.handle >= 0) ::close(static_cast<int>(f.handle));
    if (f.lock >= 0) ::close(static_cast<int>(f.lock));
    f.handle = f.lock = -1;
}

bool readOpened(const OpenedFile& f, std::string& out, std::string& error) {
    out.resize(static_cast<size_t>(f.size));
    size_t at = 0;
    while (at < out.size()) {
        const ssize_t got = ::read(static_cast<int>(f.handle), out.data() + at, out.size() - at);
        if (got < 0 && errno == EINTR) continue;
        if (got < 0) {
            error = errnoText("read");
            return false;
        }
        if (got == 0) break; // shorter by now
        at += static_cast<size_t>(got);
    }
    out.resize(at);
    return true;
}

#endif

} // namespace bineye::bitsmixer::host

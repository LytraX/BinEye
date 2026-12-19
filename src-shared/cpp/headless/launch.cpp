#include "launch.h"

#include <string>
#include <vector>

#ifdef _WIN32
#include <cstdlib>
#include <windows.h>
// After windows.h
#include <appmodel.h>
#else
#include <cerrno>
#include <cstdlib>
#include <fcntl.h>
#include <filesystem>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>
#endif
#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif

#ifndef _WIN32
extern char** environ;
#endif

namespace bineye::headless {

#ifdef _WIN32

namespace {

std::wstring ownProgram() {
    UINT32 name = 0;
    if (GetCurrentPackageFullName(&name, nullptr) != APPMODEL_ERROR_NO_PACKAGE) {
        // Under another parent, the package's own path would start it outside its package, with
        // another data folder: its alias (assets/AppxManifest.xml.in) starts it inside
        const wchar_t* local = _wgetenv(L"LOCALAPPDATA");
        return local ? std::wstring(local) + LR"(\Microsoft\WindowsApps\BinEye.exe)" : L"";
    }
    std::wstring path(32 * 1024, L'\0');
    const DWORD length = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    if (length == 0 || length >= path.size()) return {};
    path.resize(length);
    return path;
}

// The folder a program of the user's starts in. Not this process's, the agent's project: Windows
// lets nobody rename or delete a folder that a program works in
std::wstring startFolder() {
    const wchar_t* home = _wgetenv(L"USERPROFILE");
    const DWORD is = home && *home ? GetFileAttributesW(home) : INVALID_FILE_ATTRIBUTES;
    if (is != INVALID_FILE_ATTRIBUTES && (is & FILE_ATTRIBUTE_DIRECTORY)) return home;
    std::wstring windows(MAX_PATH, L'\0');
    windows.resize(GetWindowsDirectoryW(windows.data(), static_cast<UINT>(windows.size())));
    return windows;
}

// Started with the user's shell as its parent: in no job of the client's, and not under the server
// in the tree a client ends. It gets no handle, the protocol's pipes least of all
bool startUnderShell(std::wstring command, void* variables, PROCESS_INFORMATION& started) {
    DWORD shell = 0;
    GetWindowThreadProcessId(GetShellWindow(), &shell);
    HANDLE parent = shell ? OpenProcess(PROCESS_CREATE_PROCESS, FALSE, shell) : nullptr;
    if (!parent) return false;
    SIZE_T size = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
    std::vector<unsigned char> memory(size);
    auto* list = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(memory.data());
    bool made = false;
    if (InitializeProcThreadAttributeList(list, 1, 0, &size)) {
        if (UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_PARENT_PROCESS, &parent,
                                      sizeof parent, nullptr, nullptr)) {
            STARTUPINFOEXW info{};
            info.StartupInfo.cb = sizeof info;
            info.lpAttributeList = list;
            made =
                CreateProcessW(nullptr, command.data(), nullptr, nullptr, FALSE,
                               EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT |
                                   CREATE_NEW_PROCESS_GROUP,
                               variables, startFolder().c_str(), &info.StartupInfo, &started) != 0;
        }
        DeleteProcThreadAttributeList(list);
    }
    CloseHandle(parent);
    return made;
}

// Where there is no shell to be the parent: out of the client's job, where that lets go of it
bool startApart(std::wstring command, void* variables, PROCESS_INFORMATION& started) {
    STARTUPINFOW info{};
    info.cb = sizeof info;
    for (const DWORD apart : {DWORD{CREATE_BREAKAWAY_FROM_JOB}, DWORD{0}}) {
        std::wstring line = command;
        if (CreateProcessW(nullptr, line.data(), nullptr, nullptr, FALSE,
                           CREATE_UNICODE_ENVIRONMENT | CREATE_NEW_PROCESS_GROUP | apart, variables,
                           startFolder().c_str(), &info, &started))
            return true;
    }
    return false;
}

} // namespace

bool startApp(bool fresh) {
    const std::wstring program = ownProgram();
    if (program.empty()) return false;
    const std::wstring command = L"\"" + program + (fresh ? L"\" --fresh" : L"\"");
    // This process's own: the client may have given it another data folder
    wchar_t* variables = GetEnvironmentStringsW();
    PROCESS_INFORMATION started{};
    const bool made =
        startUnderShell(command, variables, started) || startApart(command, variables, started);
    if (variables) FreeEnvironmentStringsW(variables);
    if (!made) return false;
    // The client was started by its user's act: what this process may do with the front it passes
    // on
    AllowSetForegroundWindow(started.dwProcessId);
    CloseHandle(started.hThread);
    CloseHandle(started.hProcess);
    return true;
}

#elif defined(__APPLE__)

bool startApp(bool fresh) {
    uint32_t size = 0;
    _NSGetExecutablePath(nullptr, &size);
    std::vector<char> buffer(size);
    if (_NSGetExecutablePath(buffer.data(), &size) != 0) return false;
    std::error_code error;
    // <name>.app/Contents/MacOS/<program>
    const std::filesystem::path program = std::filesystem::canonical(buffer.data(), error);
    const std::filesystem::path bundle = program.parent_path().parent_path().parent_path();
    if (error || bundle.extension() != ".app") return false;
    // The system starts it, as a double click does, so it's nobody's child here. Another data
    // folder than the user's (HOME) is this process's own, which the system wouldn't pass on
    std::vector<std::string> words{"/usr/bin/open", "-a", bundle.string()};
    if (const char* home = std::getenv("HOME"))
        words.insert(words.begin() + 1, {"--env", std::string("HOME=") + home});
    if (fresh) {
        // Beside the BinEye that runs already, which `open` would bring to the front instead
        words.insert(words.begin() + 1, "-n");
        words.insert(words.end(), {"--args", "--fresh"});
    }
    std::vector<char*> arguments;
    for (std::string& word : words) arguments.push_back(word.data());
    arguments.push_back(nullptr);
    // stdout is the protocol's
    posix_spawn_file_actions_t files;
    posix_spawn_file_actions_init(&files);
    for (const int stream : {0, 1, 2})
        posix_spawn_file_actions_addopen(&files, stream, "/dev/null", O_RDWR, 0);
    pid_t child = 0;
    const bool made =
        posix_spawn(&child, words[0].c_str(), &files, nullptr, arguments.data(), environ) == 0;
    posix_spawn_file_actions_destroy(&files);
    if (!made) return false;
    int status = 0;
    while (::waitpid(child, &status, 0) < 0 && errno == EINTR) {
    }
    return WIFEXITED(status) && WEXITSTATUS(status) == 0;
}

#else

bool startApp(bool fresh) {
    // An AppImage's program lies in a mount that ends with the server; its file is what starts it
    const char* image = std::getenv("APPIMAGE");
    const char* mount = std::getenv("APPDIR");
    std::error_code error;
    std::string program = std::filesystem::read_symlink("/proc/self/exe", error).string();
    if (error) return false;
    const bool fromImage = image && mount && *mount && program.rfind(mount, 0) == 0;
    if (fromImage) program = image;
    // What AppImage's own start sets names that mount
    std::vector<std::string> variables;
    for (char** one = environ; *one; ++one) {
        const std::string variable = *one;
        const std::string name = variable.substr(0, variable.find('='));
        if (fromImage &&
            (name == "APPIMAGE" || name == "APPDIR" || name == "ARGV0" || name == "OWD"))
            continue;
        variables.push_back(variable);
    }
    std::vector<char*> environment;
    for (std::string& variable : variables) environment.push_back(variable.data());
    environment.push_back(nullptr);
    std::string option = "--fresh";
    char* const arguments[] = {program.data(), fresh ? option.data() : nullptr, nullptr};
    // Not the agent's project folder, which is this process's
    const char* home = std::getenv("HOME");
    const char* const folder = home && *home ? home : "/";

    // Tells whether the program was started: closed by it, or given the error
    int told[2];
    if (::pipe2(told, O_CLOEXEC) != 0) return false;
    const long descriptors = ::sysconf(_SC_OPEN_MAX);
    const pid_t middle = ::fork();
    if (middle == 0) {
        // In a session of its own, and a child of nobody here: between fork and exec only calls
        // that are safe in a program with threads
        ::setsid();
        const pid_t last = ::fork();
        if (last != 0) ::_exit(last < 0 ? 1 : 0);
        const int nothing = ::open("/dev/null", O_RDWR);
        for (const int stream : {0, 1, 2}) ::dup2(nothing, stream);
        for (int fd = 3; fd < (descriptors > 0 && descriptors < 65536 ? descriptors : 65536);
             ++fd) {
            if (fd != told[1]) ::close(fd);
        }
        if (::chdir(folder) != 0) (void)!::chdir("/");
        ::execve(arguments[0], arguments, environment.data());
        const char failed = 1;
        (void)!::write(told[1], &failed, 1);
        ::_exit(127);
    }
    ::close(told[1]);
    bool made = middle > 0;
    if (made) {
        int status = 0;
        while (::waitpid(middle, &status, 0) < 0 && errno == EINTR) {
        }
        char failed = 0;
        ssize_t n = 0;
        while ((n = ::read(told[0], &failed, 1)) < 0 && errno == EINTR) {
        }
        made = WIFEXITED(status) && WEXITSTATUS(status) == 0 && n == 0;
    }
    ::close(told[0]);
    return made;
}

#endif

} // namespace bineye::headless

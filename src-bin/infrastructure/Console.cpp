#include "Console.h"
#include <chrono>
#include <cstdlib>
#include <mutex>
#include <thread>

#ifdef _WIN32
#include <windows.h>
#elif defined(__APPLE__)
#include <cstdlib>
#include <unistd.h>
#include <signal.h>
#else // Linux
#include <cstdlib>
#include <unistd.h>
#include <signal.h>
#endif

namespace Console {

// Initialize global variables
std::unique_ptr<TeeStreamBuf> outBuf = nullptr;
std::unique_ptr<TeeStreamBuf> errBuf = nullptr;
std::streambuf* oldOutBuf = nullptr;
std::streambuf* oldErrBuf = nullptr;
std::filesystem::path logFilePath;

#ifdef _WIN32
HWND consoleWindow = nullptr;
#else
pid_t terminalPid = -1;
#endif

// TeeStreamBuf implementation
TeeStreamBuf::TeeStreamBuf(std::streambuf* consoleBuf, const std::filesystem::path& filename)
    : consoleBuf(consoleBuf) {
    fileStream.open(filename, std::ios::out | std::ios::app);
    setp(buffer, buffer + sizeof(buffer) - 1);
}

TeeStreamBuf::~TeeStreamBuf() {
    sync();
    fileStream.close();
}

int TeeStreamBuf::overflow(int c) {
    if (c != EOF) {
        *pptr() = static_cast<char>(c);
        pbump(1);
    }

    if (sync() == -1) {
        return EOF;
    }

    return c;
}

int TeeStreamBuf::sync() {
    if (pptr() > pbase()) {
        // Write to console buffer
        if (consoleBuf) {
            consoleBuf->sputn(pbase(), pptr() - pbase());
        }

        // Write to file
        fileStream.write(pbase(), pptr() - pbase());
        fileStream.flush();

        // Reset buffer
        setp(pbase(), epptr());
    }

    return 0;
}

// Helper function for fmt support
void log_message(const std::string& msg) {
    // The UI thread, the local server's threads and the update check's all write here, and the
    // redirected buffer has no lock of its own
    static std::mutex mutex;
    const std::lock_guard lock(mutex);
    // Write to cout (which is already redirected)
    std::cout << msg;
    std::cout.flush();
}

// Initialize console for development mode
bool initialize(const std::filesystem::path& logFile) {
    logFilePath = logFile;
    // The exit() paths that never return from w.run() (macOS Cmd+Q: [NSApp terminate:] calls
    // exit()) must still undo the stream-buffer swap below: flushing/closing the tee
    // inside the libc++ iostream teardown itself crashes (DoIOSInit's destructor flushes cout
    // through our buffer after the library has begun its own cleanup). This atexit handler runs
    // before the static destructors; where main does return, shutdown() ran already and is a
    // no-op the second time.
    std::atexit(shutdown);

#ifdef BINEYE_DEBUG
    // In debug mode, ensure console is visible
#ifdef _WIN32
    // Windows: Allocate a console if we're in WIN32 mode
    if (AllocConsole()) {
        // Redirect stdout and stderr to the console
        FILE* dummy;
        freopen_s(&dummy, "CONOUT$", "w", stdout);
        freopen_s(&dummy, "CONOUT$", "w", stderr);

        // While text is selected in a console, Windows holds whoever writes to it: one click there
        // would stop the local server at its next line, and the page with it
        HANDLE input = CreateFileW(L"CONIN$", GENERIC_READ | GENERIC_WRITE,
                                   FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING,
                                   0, nullptr);
        DWORD mode = 0;
        if (input != INVALID_HANDLE_VALUE) {
            if (GetConsoleMode(input, &mode))
                SetConsoleMode(input, (mode & ~ENABLE_QUICK_EDIT_MODE) | ENABLE_EXTENDED_FLAGS);
            CloseHandle(input);
        }

        consoleWindow = GetConsoleWindow();
        SetConsoleTitle("Debug Console");
    }
#elif defined(__APPLE__)
    // macOS: Launch Terminal with a command to tail the log file
    terminalPid = fork();
    if (terminalPid == 0) {
        // Child process
        std::string command = "osascript -e 'tell application \"Terminal\" to do script \"echo \\\"Debug Console\\\" && tail -f \\\"" + logFile.string() + "\\\"\"'";
        system(command.c_str());
        exit(0);
    }
#else
    // Linux: Launch a terminal with tail command
    terminalPid = fork();
    if (terminalPid == 0) {
        // Child process
        std::string command = "x-terminal-emulator -e 'bash -c \"echo Debug Console; tail -f " + logFile.string() + "; read\"'";
        system(command.c_str());
        exit(0);
    }
#endif

    // Set up the tee stream buffers for C++ streams
    oldOutBuf = std::cout.rdbuf();
    oldErrBuf = std::cerr.rdbuf();
    outBuf = std::make_unique<TeeStreamBuf>(oldOutBuf, logFile);
    errBuf = std::make_unique<TeeStreamBuf>(oldErrBuf, logFile);
    std::cout.rdbuf(outBuf.get());
    std::cerr.rdbuf(errBuf.get());

    return true;
#else
    // In release mode, just redirect output to the log file
    oldOutBuf = std::cout.rdbuf();
    oldErrBuf = std::cerr.rdbuf();
    outBuf = std::make_unique<TeeStreamBuf>(nullptr, logFile);
    errBuf = std::make_unique<TeeStreamBuf>(nullptr, logFile);
    std::cout.rdbuf(outBuf.get());
    std::cerr.rdbuf(errBuf.get());

    return false;
#endif
}

// Clean up resources. Idempotent: called after w.run() and again from atexit.
void shutdown() {
    // Restore original stream buffers
    if (oldOutBuf) std::cout.rdbuf(oldOutBuf);
    if (oldErrBuf) std::cerr.rdbuf(oldErrBuf);
    oldOutBuf = nullptr;
    oldErrBuf = nullptr;

    outBuf.reset();
    errBuf.reset();

#ifdef _WIN32
    if (consoleWindow) {
        FreeConsole();
        consoleWindow = nullptr;
    }
#else
    // For Unix systems, try to terminate the terminal process
    if (terminalPid > 0) {
        // The child's pid is only used on Linux (kill by pid); macOS quits the Terminal
        // window it opened, so it does not need the pid and warns about an unused one
#ifndef __APPLE__
        pid_t pid = terminalPid;
#endif
        terminalPid = -1;
        // Add a termination message to the log file
        std::ofstream logEnd(logFilePath, std::ios::app);
        if (logEnd.is_open()) {
            logEnd << "\n--- Application terminated ---\n";
            logEnd.close();
        }

        // Give the terminal process a chance to read the last line
        std::this_thread::sleep_for(std::chrono::milliseconds(300));

#ifdef __APPLE__
        // On macOS, we need a special approach for Terminal
        std::string closeCommand = "osascript -e 'tell application \"Terminal\" to quit'";
        system(closeCommand.c_str());
#else
        // On Linux, we need to kill the process
        // This is the process we created in initialize()
        kill(pid, SIGTERM);

        // If that doesn't work, force kill after a small delay
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
        kill(pid, SIGKILL);
#endif
    }
#endif
}

} // namespace Console

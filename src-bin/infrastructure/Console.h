#pragma once

// Console.h - Cross-platform console handling

#include <iostream>
#include <fstream>
#include <string>
#include <memory>

#ifdef _WIN32
#include <windows.h>
#elif defined(__APPLE__)
#include <cstdlib>
#include <unistd.h>
#else // Linux
#include <cstdlib>
#include <unistd.h>
#endif

template <typename... Args>
void fmtprint(const char* format, const Args&... args) {
    std::string msg = fmt::format(format, args...);
    Console::log_message(msg);
}

namespace Console {
    // Stream buffer to redirect cout/cerr to a file and external console
    class TeeStreamBuf : public std::streambuf {
    private:
        std::streambuf* consoleBuf;
        std::ofstream fileStream;
        char buffer[1024];

    public:
        TeeStreamBuf(std::streambuf* consoleBuf, const std::string& filename)
            : consoleBuf(consoleBuf) {
            fileStream.open(filename, std::ios::out | std::ios::app);
            setp(buffer, buffer + sizeof(buffer) - 1);
        }

        ~TeeStreamBuf() {
            sync();
            fileStream.close();
        }

    protected:
        virtual int overflow(int c) {
            if (c != EOF) {
                *pptr() = c;
                pbump(1);
            }

            if (sync() == -1) {
                return EOF;
            }

            return c;
        }

        virtual int sync() {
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
    };

    // Custom streams that tee to both console and file
    inline std::unique_ptr<TeeStreamBuf> outBuf;
    inline std::unique_ptr<TeeStreamBuf> errBuf;
    inline std::streambuf* oldOutBuf = nullptr;
    inline std::streambuf* oldErrBuf = nullptr;
    inline std::string logFilePath;

#ifdef _WIN32
    inline HWND consoleWindow = nullptr;
#endif

    // Initialize console for development mode
    inline bool initialize(const std::string& logFile) {
        logFilePath = logFile;

#ifdef _DEBUG
        // In debug mode, ensure console is visible
#ifdef _WIN32
        // Windows: Allocate a console if we're in WIN32 mode
        if (AllocConsole()) {
            // Redirect stdout and stderr to the console
            FILE* dummy;
            freopen_s(&dummy, "CONOUT$", "w", stdout);
            freopen_s(&dummy, "CONOUT$", "w", stderr);

            consoleWindow = GetConsoleWindow();
            SetConsoleTitle("Debug Console");
        }
#elif defined(__APPLE__)
        // macOS: Launch Terminal with a command to tail the log file
        if (fork() == 0) {
            // Child process
            std::string command = "osascript -e 'tell application \"Terminal\" to do script \"echo \\\"Debug Console\\\" && tail -f \\\"" + logFile + "\\\"\"'";
            system(command.c_str());
            exit(0);
        }
#else
        // Linux: Launch a terminal with tail command
        if (fork() == 0) {
            // Child process
            std::string command = "x-terminal-emulator -e 'bash -c \"echo Debug Console; tail -f " + logFile + "; read\"'";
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

    // Clean up resources
    inline void shutdown() {
        // Restore original stream buffers
        if (oldOutBuf) std::cout.rdbuf(oldOutBuf);
        if (oldErrBuf) std::cerr.rdbuf(oldErrBuf);

        outBuf.reset();
        errBuf.reset();

#ifdef _WIN32
        if (consoleWindow) {
            FreeConsole();
        }
#endif
    }

    // Helper function for fmt support
    inline void log_message(const std::string& msg) {
        // Write to cout (which is already redirected)
        std::cout << msg;
        std::cout.flush();
    }
}

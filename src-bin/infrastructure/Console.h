#pragma once

// Console.h - Cross-platform console handling

#include <iostream>
#include <fstream>
#include <filesystem>
#include <string>
#include <memory>
#include <fmt/format.h>

#ifdef _WIN32
#include <windows.h>
#elif defined(__APPLE__)
#include <unistd.h>
#else // Linux
#include <unistd.h>
#endif

namespace Console {
    // Stream buffer to redirect cout/cerr to a file and external console
    class TeeStreamBuf : public std::streambuf {
    private:
        std::streambuf* consoleBuf;
        std::ofstream fileStream;
        char buffer[1024];

    public:
        TeeStreamBuf(std::streambuf* consoleBuf, const std::filesystem::path& filename);
        ~TeeStreamBuf();

    protected:
        virtual int overflow(int c) override;
        virtual int sync() override;
    };

    // Custom streams that tee to both console and file
    extern std::unique_ptr<TeeStreamBuf> outBuf;
    extern std::unique_ptr<TeeStreamBuf> errBuf;
    extern std::streambuf* oldOutBuf;
    extern std::streambuf* oldErrBuf;
    extern std::filesystem::path logFilePath;

#ifdef _WIN32
    extern HWND consoleWindow;
#else
    // Process ID for the terminal window (on Unix systems)
    extern pid_t terminalPid;
#endif

    // Helper function for fmt support
    void log_message(const std::string& msg);

    // Initialize console for development mode. The path stays std::filesystem::path to here and
    // to the file streams: on Windows a UTF-8 std::string would be read as ANSI by the streams,
    // while the wide path always opens.
    bool initialize(const std::filesystem::path& logFile);

    // Clean up resources
    void shutdown();
}

// Logs one line: its end is added here, and the streams write it as the system has it
template <typename... Args>
void fmtprintln(const char* format, const Args&... args) {
    Console::log_message(fmt::format(format, args...) + "\n");
}

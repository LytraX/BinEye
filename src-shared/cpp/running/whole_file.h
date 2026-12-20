#pragma once
// A file that another process replaces (AtomicFile.h), read whole. C++17, and nothing to link: the
// desktop app's storage and the agents' server both read storage.json with it
#include <filesystem>
#include <string>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <fstream>
#include <iterator>
#include <system_error>
#endif

namespace bineye::running {

enum class FileRead { Ok, Missing, Failed };

// One try. On Windows the file is shared for delete, so that it can be replaced while it is read;
// in the middle of a replacement it can be missing or refused for a moment
inline FileRead readWhole(const std::filesystem::path& path, std::string& out) {
    out.clear();
#ifdef _WIN32
    HANDLE file = CreateFileW(path.c_str(), GENERIC_READ,
                              FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                              OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) {
        const DWORD error = GetLastError();
        return error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND ? FileRead::Missing
                                                                              : FileRead::Failed;
    }
    char buffer[64 * 1024];
    DWORD read = 0;
    BOOL ok = TRUE;
    while ((ok = ReadFile(file, buffer, sizeof(buffer), &read, nullptr)) && read > 0)
        out.append(buffer, read);
    CloseHandle(file);
    return ok ? FileRead::Ok : FileRead::Failed;
#else
    std::ifstream file(path, std::ios::binary);
    if (!file) {
        std::error_code error;
        const bool there = std::filesystem::exists(path, error);
        return there || error ? FileRead::Failed : FileRead::Missing;
    }
    out.assign(std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>());
    return file.bad() ? FileRead::Failed : FileRead::Ok;
#endif
}

} // namespace bineye::running

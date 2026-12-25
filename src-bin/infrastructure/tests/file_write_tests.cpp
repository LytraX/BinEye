// A whole file written, and why it couldn't be (FileWrite.h). Built only when asked for
// (`--target file-write-tests`), never shipped
#include "../FileWrite.h"
#include <cstdio>
#include <fstream>
#include <sstream>
#ifdef _WIN32
#include <process.h>
#include <windows.h>
#else
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace fs = std::filesystem;
using FileWrite::Result;
using FileWrite::writeWhole;

static int failures = 0;

static void check(const char* what, bool right) {
    if (right) return;
    ++failures;
    std::printf("FAIL %s\n", what);
}

static std::string slurp(const fs::path& path) {
    std::ifstream in(path, std::ios::binary);
    std::stringstream all;
    all << in.rdbuf();
    return all.str();
}

int main() {
#ifdef _WIN32
    const auto id = _getpid();
#else
    const auto id = getpid();
#endif
    const fs::path dir = fs::temp_directory_path() / ("bineye-file-write-" + std::to_string(id));
    fs::create_directories(dir);
    const fs::path file = dir / fs::u8path("\xCE\xB1.bineye");

    check("a new file", writeWhole(file, "one\ntwo") == Result::done && slurp(file) == "one\ntwo");
    check("over a file", writeWhole(file, "x") == Result::done && slurp(file) == "x");
    check("a folder that isn't there", writeWhole(dir / "no" / "a", "x") == Result::failed);
    check("a folder's own name", writeWhole(dir, "x") == Result::failed);

    fs::permissions(file, fs::perms::owner_write | fs::perms::group_write | fs::perms::others_write,
                    fs::perm_options::remove);
#ifndef _WIN32
    if (geteuid() != 0)
#endif
        check("a read-only file", writeWhole(file, "y") == Result::fileReadOnly && slurp(file) == "x");
    fs::permissions(file, fs::perms::owner_write, fs::perm_options::add);

#ifdef _WIN32
    for (const DWORD shared : {static_cast<DWORD>(0), static_cast<DWORD>(FILE_SHARE_READ)}) {
        HANDLE held = CreateFileW(file.c_str(), GENERIC_READ, shared, nullptr, OPEN_EXISTING, 0, nullptr);
        check("another program holds it",
              held != INVALID_HANDLE_VALUE && writeWhole(file, "y") == Result::heldOpen);
        CloseHandle(held);
    }
    check("what it held is as it was", slurp(file) == "x");
    // A file mapped into memory can't be emptied
    HANDLE read = CreateFileW(file.c_str(), GENERIC_READ,
                              FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                              OPEN_EXISTING, 0, nullptr);
    HANDLE mapping = CreateFileMappingW(read, nullptr, PAGE_READONLY, 0, 0, nullptr);
    const void* seen = MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, 0);
    check("another program has it mapped", seen && writeWhole(file, "y") == Result::heldOpen);
    UnmapViewOfFile(seen);
    CloseHandle(mapping);
    CloseHandle(read);
    SetFileAttributesW(file.c_str(), FILE_ATTRIBUTE_HIDDEN);
    check("a hidden file isn't read-only", writeWhole(file, "y") == Result::failed);
    SetFileAttributesW(file.c_str(), FILE_ATTRIBUTE_NORMAL);
#else
    if (geteuid() != 0) {
        fs::permissions(dir, fs::perms::owner_read | fs::perms::owner_exec);
        check("a read-only folder", writeWhole(dir / "new", "x") == Result::folderReadOnly);
        fs::permissions(dir, fs::perms::owner_all);
    }
#endif
    check("written again", writeWhole(file, "z") == Result::done && slurp(file) == "z");

    fs::remove_all(dir);
    std::printf(failures ? "%d failed\n" : "file-write-tests: all right\n", failures);
    return failures ? 1 : 0;
}

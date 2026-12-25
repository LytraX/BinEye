// The platform seams on Windows (platform.h)
#ifdef _WIN32

#include "platform.h"

#include <windows.h>

#include <cstdlib>
#include <filesystem>
#include <system_error>

namespace bineye::plat {

namespace fs = std::filesystem;

static std::wstring wide(const std::string& s) {
    if (s.empty()) return {};
    int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    std::wstring w(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), w.data(), n);
    return w;
}

static std::string utf8(const std::wstring& w) {
    if (w.empty()) return {};
    int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), nullptr, 0,
                                nullptr, nullptr);
    std::string s(static_cast<size_t>(n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), s.data(), n, nullptr,
                        nullptr);
    return s;
}

static HANDLE h(const File& f) {
    return reinterpret_cast<HANDLE>(f.handle);
}

File openFile(const std::string& utf8Path, OpenMode mode) {
    DWORD access = GENERIC_READ, share = FILE_SHARE_READ, disposition = OPEN_EXISTING;
    DWORD flags = FILE_ATTRIBUTE_NORMAL;
    switch (mode) {
    case OpenMode::Read:
        // Another program that has the file open for writing would refuse a reader that doesn't
        // share writing: BinEye has a document open so
        share |= FILE_SHARE_WRITE | FILE_SHARE_DELETE;
        flags |= FILE_FLAG_SEQUENTIAL_SCAN;
        break;
    case OpenMode::CreateTemp:
        access |= GENERIC_WRITE;
        disposition = CREATE_ALWAYS;
        flags = FILE_ATTRIBUTE_TEMPORARY;
        break;
    case OpenMode::CreateTempDeleteOnClose:
        // Deleted when the last handle closes, so a crashed engine leaves nothing behind (a power
        // cut still can: the start-up sweep removes what it leaves)
        access |= GENERIC_WRITE | DELETE;
        share |= FILE_SHARE_DELETE;
        disposition = CREATE_ALWAYS;
        flags = FILE_ATTRIBUTE_TEMPORARY | FILE_FLAG_DELETE_ON_CLOSE;
        break;
    case OpenMode::ReadWrite:
        access |= GENERIC_WRITE;
        break;
    case OpenMode::Create:
        access |= GENERIC_WRITE;
        disposition = CREATE_ALWAYS;
        break;
    }
    File f;
    HANDLE fh =
        CreateFileW(wide(utf8Path).c_str(), access, share, nullptr, disposition, flags, nullptr);
    if (fh == INVALID_HANDLE_VALUE) {
        f.error = static_cast<int>(GetLastError());
        return f;
    }
    LARGE_INTEGER size{};
    GetFileSizeEx(fh, &size);
    f.handle = reinterpret_cast<intptr_t>(fh);
    f.size = static_cast<uint64_t>(size.QuadPart);
    return f;
}

void closeFile(File& f) {
    if (f.ok()) CloseHandle(h(f));
    f.handle = -1;
}

bool readAt(const File& f, uint64_t offset, void* dst, size_t n) {
    auto* p = static_cast<uint8_t*>(dst);
    while (n) {
        OVERLAPPED o{};
        o.Offset = static_cast<DWORD>(offset);
        o.OffsetHigh = static_cast<DWORD>(offset >> 32);
        DWORD part = n > (1u << 30) ? (1u << 30) : static_cast<DWORD>(n), got = 0;
        if (!ReadFile(h(f), p, part, &got, &o) || got == 0) return false;
        p += got;
        offset += got;
        n -= got;
    }
    return true;
}

static thread_local bool noRoom = false;

static bool writeResult(bool ok) {
    if (!ok) {
        const DWORD error = GetLastError();
        noRoom = error == ERROR_DISK_FULL || error == ERROR_HANDLE_DISK_FULL ||
                 error == ERROR_DISK_QUOTA_EXCEEDED;
    }
    return ok;
}

bool lastWriteFull() {
    return noRoom;
}

bool writeAt(const File& f, uint64_t offset, const void* src, size_t n) {
    auto* p = static_cast<const uint8_t*>(src);
    while (n) {
        OVERLAPPED o{};
        o.Offset = static_cast<DWORD>(offset);
        o.OffsetHigh = static_cast<DWORD>(offset >> 32);
        DWORD part = n > (1u << 30) ? (1u << 30) : static_cast<DWORD>(n), put = 0;
        if (!WriteFile(h(f), p, part, &put, &o) || put == 0) return writeResult(false);
        p += put;
        offset += put;
        n -= put;
    }
    return true;
}

uint64_t fileLength(const File& f) {
    LARGE_INTEGER size{};
    if (!f.ok() || !GetFileSizeEx(h(f), &size)) return 0;
    return static_cast<uint64_t>(size.QuadPart);
}

bool inputFileReadable(const File& f) {
    return fileLength(f) == f.size;
}

std::optional<uint64_t> inputFileModified(const File& f) {
    FILETIME modified{};
    if (!GetFileTime(h(f), nullptr, nullptr, &modified)) return std::nullopt;
    return (static_cast<uint64_t>(modified.dwHighDateTime) << 32) | modified.dwLowDateTime;
}

bool truncateFile(const File& f, uint64_t size) {
    FILE_END_OF_FILE_INFO info{};
    info.EndOfFile.QuadPart = static_cast<LONGLONG>(size);
    return f.ok() && writeResult(SetFileInformationByHandle(h(f), FileEndOfFileInfo, &info,
                                                            sizeof info) != FALSE);
}

bool flushFile(const File& f) {
    return f.ok() && writeResult(FlushFileBuffers(h(f)) != FALSE);
}

std::string tempDir() {
    std::error_code ec;
    auto p = fs::temp_directory_path(ec);
    return ec ? std::string(".") : utf8(p.wstring());
}

bool makeDir(const std::string& path) {
    std::error_code ec;
    fs::create_directories(fs::path(wide(path)), ec);
    return !ec;
}

std::vector<std::string> listDir(const std::string& path) {
    std::vector<std::string> names;
    std::error_code ec;
    for (fs::directory_iterator it(fs::path(wide(path)), ec), end; !ec && it != end;
         it.increment(ec)) {
        names.push_back(utf8(it->path().filename().wstring()));
    }
    return names;
}

bool removeTree(const std::string& path) {
    std::error_code ec;
    fs::remove_all(fs::path(wide(path)), ec);
    return !ec;
}

bool exists(const std::string& path) {
    std::error_code ec;
    return fs::exists(fs::path(wide(path)), ec);
}

void* holdLock(const std::string& path) {
    // No sharing: the handle is the lock, and the OS closes it when the process ends
    HANDLE fh = CreateFileW(wide(path).c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr,
                            OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    return fh == INVALID_HANDLE_VALUE ? nullptr : fh;
}

void releaseLock(void* lock) {
    if (lock) CloseHandle(static_cast<HANDLE>(lock));
}

bool lockIsFree(const std::string& path) {
    HANDLE fh = CreateFileW(wide(path).c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr,
                            OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (fh == INVALID_HANDLE_VALUE) return GetLastError() == ERROR_FILE_NOT_FOUND;
    CloseHandle(fh);
    return true;
}

uint32_t processId() {
    return static_cast<uint32_t>(GetCurrentProcessId());
}

uint64_t memoryForOps() {
    return UINT64_MAX;
}

uint64_t chunkTrim(uint64_t) {
    return 0;
}

uint8_t* chunkAlloc(size_t n) {
    // A short chunk (an item's value in a chain run per item) from the heap: a page of the OS's
    // each, its system calls and its first touch, cost more than the work on it
    if (n < kHeapChunk) return static_cast<uint8_t*>(std::malloc(n));
    // Straight from the OS, so a freed chunk's memory is back at once
    return static_cast<uint8_t*>(
        VirtualAlloc(nullptr, n, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE));
}

void chunkFree(uint8_t* p, size_t n) {
    if (!p) return;
    if (n < kHeapChunk)
        std::free(p);
    else
        VirtualFree(p, 0, MEM_RELEASE);
}

} // namespace bineye::plat

#endif

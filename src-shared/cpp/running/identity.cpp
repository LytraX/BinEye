#include "identity.h"

#include <lent.h>

#include <cstring>

#ifdef _WIN32
#include <windows.h>
#else
#include <climits>
#include <cstdlib>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace fs = std::filesystem;

namespace bineye::running {

std::string utf8Of(const fs::path& path) {
    const auto text = path.u8string();
    return {text.begin(), text.end()};
}

fs::path pathFrom(const std::string& utf8) {
    return fs::path(std::u8string(utf8.begin(), utf8.end()));
}

#ifdef _WIN32

bool same(const Identity& a, const Identity& b) {
    if (a.hasId && b.hasId)
        return a.volume == b.volume && std::memcmp(a.id, b.id, sizeof a.id) == 0;
    return a.hasIndex && b.hasIndex && a.volume32 == b.volume32 && a.index == b.index;
}

namespace {

// Backup semantics open a folder too; no access is asked but its attributes
HANDLE openToLook(const fs::path& path) {
    return CreateFileW(path.c_str(), FILE_READ_ATTRIBUTES,
                       FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                       OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
}

// The `\\?\` the system adds is taken off again
std::optional<fs::path> finalPath(HANDLE handle) {
    std::wstring text(MAX_PATH, L'\0');
    for (;;) {
        const DWORD n =
            GetFinalPathNameByHandleW(handle, text.data(), static_cast<DWORD>(text.size()),
                                      FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
        if (n == 0) return std::nullopt;
        if (n < text.size()) {
            text.resize(n);
            break;
        }
        text.resize(n);
    }
    if (text.rfind(LR"(\\?\UNC\)", 0) == 0) return fs::path(LR"(\\)" + text.substr(8));
    if (text.rfind(LR"(\\?\)", 0) == 0) return fs::path(text.substr(4));
    return fs::path(text);
}

} // namespace

std::optional<fs::path> resolved(const fs::path& path) {
    HANDLE handle = openToLook(path);
    if (handle == INVALID_HANDLE_VALUE) return std::nullopt;
    std::optional<fs::path> found = finalPath(handle);
    CloseHandle(handle);
    return found;
}

std::optional<fs::path> resolvedHandle(intptr_t handle) {
    return finalPath(reinterpret_cast<HANDLE>(handle));
}

std::optional<Identity> identityOf(const fs::path& path) {
    HANDLE handle = openToLook(path);
    if (handle == INVALID_HANDLE_VALUE) return std::nullopt;
    Identity found;
    FILE_ID_INFO info{};
    if (GetFileInformationByHandleEx(handle, FileIdInfo, &info, sizeof info)) {
        found.hasId = true;
        found.volume = info.VolumeSerialNumber;
        static_assert(sizeof found.id == sizeof info.FileId);
        std::memcpy(found.id, &info.FileId, sizeof found.id);
    }
    BY_HANDLE_FILE_INFORMATION older{};
    if (GetFileInformationByHandle(handle, &older)) {
        found.hasIndex = true;
        found.volume32 = older.dwVolumeSerialNumber;
        found.index = (static_cast<uint64_t>(older.nFileIndexHigh) << 32) | older.nFileIndexLow;
    }
    CloseHandle(handle);
    if (!found.hasId && !found.hasIndex) return std::nullopt;
    return found;
}

#else

bool same(const Identity& a, const Identity& b) {
    return a.device == b.device && a.inode == b.inode;
}

std::optional<fs::path> resolved(const fs::path& path) {
    char buffer[PATH_MAX];
    if (!::realpath(lent::openable(utf8Of(path)).c_str(), buffer)) return std::nullopt;
    return pathFrom(lent::placeOf(buffer));
}

std::optional<fs::path> resolvedHandle(intptr_t handle) {
#ifdef __APPLE__
    char buffer[PATH_MAX];
    if (::fcntl(static_cast<int>(handle), F_GETPATH, buffer) != -1) return fs::path(buffer);
    return std::nullopt;
#else
    std::error_code error;
    const fs::path link = fs::read_symlink("/proc/self/fd/" + std::to_string(handle), error);
    if (error || !link.is_absolute()) return std::nullopt;
    return pathFrom(lent::placeOf(utf8Of(link)));
#endif
}

std::optional<Identity> identityOf(const fs::path& path) {
    struct stat info{};
    if (::stat(lent::openable(utf8Of(path)).c_str(), &info) != 0) return std::nullopt;
    return Identity{info.st_dev, info.st_ino};
}

#endif

std::vector<std::string> tellsOf(const fs::path& path) {
    std::vector<std::string> tells;
    if (const std::optional<Identity> is = identityOf(path)) {
#ifdef _WIN32
        // A file system with no ids of its own may answer with zeros, which are every file's
        bool any = false;
        std::string id = "id:" + std::to_string(is->volume) + ":";
        for (const unsigned char byte : is->id) {
            any = any || byte != 0;
            id += std::to_string(byte) + ".";
        }
        if (is->hasId && any) tells.push_back(std::move(id));
        if (is->hasIndex && is->index != 0)
            tells.push_back("index:" + std::to_string(is->volume32) + ":" +
                            std::to_string(is->index));
#else
        if (is->inode != 0)
            tells.push_back("inode:" + std::to_string(is->device) + ":" +
                            std::to_string(is->inode));
#endif
    }
    if (const std::optional<fs::path> real = resolved(path)) {
        tells.push_back("path:" + utf8Of(*real));
    } else if (const std::optional<fs::path> folder = resolved(path.parent_path())) {
        tells.push_back("path:" + utf8Of(*folder / path.filename()));
    } else if (lent::inSandbox()) {
        // The folder around a file that isn't there is seldom lent, and the place is real already
        tells.push_back("path:" + utf8Of(path));
    }
    return tells;
}

} // namespace bineye::running

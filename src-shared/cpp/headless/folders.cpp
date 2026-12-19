#include "folders.h"

#include "paths.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cstring>
#include <fstream>
#include <iterator>
#include <optional>

#ifdef _WIN32
#include <windows.h>
#else
#include <climits>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace bineye::headless {

namespace {

// What a file system says a file or folder is, whatever path reaches it
struct Identity {
#ifdef _WIN32
    // FileIdInfo's: 128-bit ids (ReFS); the older 64-bit index where a file system has no other
    bool hasId = false;
    ULONGLONG volume = 0;
    FILE_ID_128 id{};
    bool hasIndex = false;
    DWORD volume32 = 0;
    ULONGLONG index = 0;
#else
    dev_t device = 0;
    ino_t inode = 0;
#endif
};

bool same(const Identity& a, const Identity& b) {
#ifdef _WIN32
    if (a.hasId && b.hasId)
        return a.volume == b.volume && std::memcmp(&a.id, &b.id, sizeof a.id) == 0;
    return a.hasIndex && b.hasIndex && a.volume32 == b.volume32 && a.index == b.index;
#else
    return a.device == b.device && a.inode == b.inode;
#endif
}

#ifdef _WIN32
// Backup semantics open a folder too; no access is asked but its attributes
HANDLE openToLook(const fs::path& path) {
    return CreateFileW(path.c_str(), FILE_READ_ATTRIBUTES,
                       FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                       OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
}

// The path the system has for an open file or folder: links and junctions followed, short names
// long, `..` gone, the volume's own spelling, with the `\\?\` it adds taken off again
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
        found.id = info.FileId;
    }
    BY_HANDLE_FILE_INFORMATION older{};
    if (GetFileInformationByHandle(handle, &older)) {
        found.hasIndex = true;
        found.volume32 = older.dwVolumeSerialNumber;
        found.index = (static_cast<ULONGLONG>(older.nFileIndexHigh) << 32) | older.nFileIndexLow;
    }
    CloseHandle(handle);
    if (!found.hasId && !found.hasIndex) return std::nullopt;
    return found;
}

bool sameText(const wchar_t* a, const wchar_t* b, size_t n, bool caseless) {
    if (!caseless) return std::wmemcmp(a, b, n) == 0;
    return CompareStringOrdinal(a, static_cast<int>(n), b, static_cast<int>(n), TRUE) == CSTR_EQUAL;
}

// This computer's names, as a UNC path's server may give them
bool thisComputer(const std::wstring& host) {
    const auto is = [&](const wchar_t* name) {
        return CompareStringOrdinal(host.c_str(), -1, name, -1, TRUE) == CSTR_EQUAL;
    };
    if (is(L"localhost") || is(L"127.0.0.1") || is(L"::1") || is(L"[::1]") ||
        is(L"0--1.ipv6-literal.net")) {
        return true;
    }
    for (const auto kind :
         {ComputerNameNetBIOS, ComputerNameDnsHostname, ComputerNameDnsFullyQualified}) {
        wchar_t name[256];
        DWORD size = static_cast<DWORD>(std::size(name));
        if (GetComputerNameExW(kind, name, &size) && is(name)) return true;
    }
    return false;
}

// For a path through a share of this computer: true, and the drive's own path where the share is
// a drive's (`\\host\D$\a` is `D:\a`)
bool localShare(const fs::path& real, std::string& drive) {
    const std::wstring& text = real.native();
    if (text.rfind(LR"(\\)", 0) != 0) return false;
    const size_t hostEnd = text.find(L'\\', 2);
    if (hostEnd == std::wstring::npos) return false;
    if (!thisComputer(text.substr(2, hostEnd - 2))) return false;
    const size_t shareEnd = text.find(L'\\', hostEnd + 1);
    const std::wstring share = text.substr(
        hostEnd + 1, shareEnd == std::wstring::npos ? std::wstring::npos : shareEnd - hostEnd - 1);
    if (share.size() == 2 && share[1] == L'$' && iswalpha(share[0])) {
        std::wstring path = std::wstring(1, towupper(share[0])) + L":\\";
        if (shareEnd != std::wstring::npos) path += text.substr(shareEnd + 1);
        drive = utf8Path(fs::path(path));
    }
    return true;
}
#else
std::optional<fs::path> resolved(const fs::path& path) {
    char buffer[PATH_MAX];
    if (!::realpath(path.c_str(), buffer)) return std::nullopt;
    return fs::path(buffer);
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
    return link;
#endif
}

std::optional<Identity> identityOf(const fs::path& path) {
    struct stat info{};
    if (::stat(path.c_str(), &info) != 0) return std::nullopt;
    return Identity{info.st_dev, info.st_ino};
}

bool sameText(const char* a, const char* b, size_t n, bool caseless) {
    if (!caseless) return std::char_traits<char>::compare(a, b, n) == 0;
    // Only ASCII letters are folded: a stricter test than the file system's own
    for (size_t i = 0; i < n; ++i) {
        const auto fold = [](char c) { return c >= 'A' && c <= 'Z' ? char(c - 'A' + 'a') : c; };
        if (fold(a[i]) != fold(b[i])) return false;
    }
    return true;
}

bool localShare(const fs::path&, std::string&) {
    return false;
}
#endif

// Whether `path` is `folder` or lies in it; both resolved
bool inside(const fs::path& path, const fs::path& folder, bool caseless) {
    const auto& child = path.native();
    const auto& parent = folder.native();
    if (parent.empty() || child.size() < parent.size()) return false;
    if (!sameText(child.data(), parent.data(), parent.size(), caseless)) return false;
    if (child.size() == parent.size()) return true;
    const auto separator = fs::path::preferred_separator;
    // A drive's root ends with its separator: `D:\`, `/`
    return parent.back() == separator || child[parent.size()] == separator;
}

// Whether a path is a link or a junction itself, wherever it leads or doesn't
bool isLink(const fs::path& path) {
#ifdef _WIN32
    const DWORD attributes = GetFileAttributesW(path.c_str());
    return attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_REPARSE_POINT);
#else
    struct stat info{};
    return ::lstat(path.c_str(), &info) == 0 && S_ISLNK(info.st_mode);
#endif
}

// A path that may not be there: its nearest folder that is, resolved, and the rest as written.
// None through a link that leads nowhere: the rest would be made or read where it leads, which
// no folder there tells, so it is taken as outside whether its target is there or not
std::optional<fs::path> resolvedAsFarAsThere(const fs::path& path) {
    const fs::path absolute = fs::absolute(path).lexically_normal();
    if (std::optional<fs::path> real = resolved(absolute)) return *real;
    fs::path rest;
    for (fs::path at = absolute; at.has_relative_path(); at = at.parent_path()) {
        if (isLink(at)) return std::nullopt;
        rest = rest.empty() ? at.filename() : at.filename() / rest;
        if (std::optional<fs::path> real = resolved(at.parent_path())) return *real / rest;
    }
    return absolute;
}

// Whether a path as given goes through a share of this computer, and the drive's own path for it.
// A drive mapped to a share (`net use`) is followed to its share; nothing below its root is, so
// the answer is the same whether what the path names is there or not
bool givenThroughShare(const fs::path& given, std::string& drive) {
    const fs::path absolute = fs::absolute(given).lexically_normal();
    fs::path through = absolute;
    if (absolute.has_root_name() && absolute.root_name().native().size() == 2) {
        if (std::optional<fs::path> root = resolved(absolute.root_path()))
            through = *root / absolute.relative_path();
    }
    return localShare(through, drive);
}

// Whether a resolved path is the data folder or lies in it, by what each folder above it is
bool inDataFolder(const fs::path& real) {
    const fs::path data = dataFolder();
    const std::optional<Identity> dataIs = identityOf(data);
    // Not made yet: nothing can be in it but by its own path
    if (!dataIs) {
        return inside(real, resolvedAsFarAsThere(data).value_or(data),
                      caselessAt(data.parent_path()));
    }
    for (fs::path at = real;; at = at.parent_path()) {
        if (const std::optional<Identity> is = identityOf(at); is && same(*is, *dataIs))
            return true;
        if (at == at.parent_path() || at.empty()) return false;
    }
}

// Whether a file open by `handle`, at `real`, has another name in the data folder: a hard link
// to one of its files, whose own path has no ancestor that is the data folder
bool linkedIntoDataFolder(intptr_t handle, const fs::path& real) {
#ifdef _WIN32
    BY_HANDLE_FILE_INFORMATION info{};
    if (!GetFileInformationByHandle(reinterpret_cast<HANDLE>(handle), &info)) return false;
    if (info.nNumberOfLinks < 2) return false;
    // Each name comes from the volume's root, without its drive
    const fs::path volume = real.root_name();
    std::wstring name(MAX_PATH, L'\0');
    DWORD size = static_cast<DWORD>(name.size());
    HANDLE names = FindFirstFileNameW(real.c_str(), 0, &size, name.data());
    if (names == INVALID_HANDLE_VALUE && GetLastError() == ERROR_MORE_DATA) {
        name.resize(size);
        names = FindFirstFileNameW(real.c_str(), 0, &size, name.data());
    }
    if (names == INVALID_HANDLE_VALUE) return false;
    bool found = false;
    for (;;) {
        if (inDataFolder(volume / fs::path(name.c_str()))) {
            found = true;
            break;
        }
        size = static_cast<DWORD>(name.size());
        BOOL more = FindNextFileNameW(names, &size, name.data());
        if (!more && GetLastError() == ERROR_MORE_DATA) {
            name.resize(size);
            more = FindNextFileNameW(names, &size, name.data());
        }
        if (!more) break;
    }
    FindClose(names);
    return found;
#else
    (void)real;
    struct stat info{};
    if (::fstat(static_cast<int>(handle), &info) != 0 || info.st_nlink < 2) return false;
    // The system has no list of a file's names: the data folder, which is small, is searched
    std::error_code error;
    fs::recursive_directory_iterator it(dataFolder(), fs::directory_options::skip_permission_denied,
                                        error);
    for (const fs::recursive_directory_iterator end; !error && it != end; it.increment(error)) {
        struct stat other{};
        if (::lstat(it->path().c_str(), &other) == 0 && other.st_dev == info.st_dev &&
            other.st_ino == info.st_ino) {
            return true;
        }
    }
    return false;
#endif
}

// The folders of the app's settings; none when the file isn't there or can't be read
void settingsFolders(std::vector<fs::path>& read, std::vector<fs::path>& write) {
    std::ifstream file(dataFolder() / "storage.json", std::ios::binary);
    if (!file) return;
    const std::string text{std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
    const json storage = json::parse(text, nullptr, false);
    if (!storage.is_object()) return;
    const auto found = storage.find(kFoldersKey);
    if (found == storage.end() || !found->is_string()) return;
    const json list = json::parse(found->get<std::string>(), nullptr, false);
    if (!list.is_array()) return;
    for (const json& entry : list) {
        if (!entry.is_object() || !entry.contains("path") || !entry["path"].is_string()) continue;
        const fs::path folder = pathOf(entry["path"].get<std::string>());
        read.push_back(folder);
        if (entry.value("access", "") == "readWrite") write.push_back(folder);
    }
}

struct Folder {
    fs::path real;
    bool caseless;
};

std::vector<Folder> resolvedFolders(const std::vector<fs::path>& folders) {
    std::vector<Folder> real;
    for (const fs::path& folder : folders) {
        // A folder that isn't there allows nothing
        if (std::optional<fs::path> found = resolved(folder))
            real.push_back({*found, caselessAt(*found)});
    }
    return real;
}

} // namespace

bool caselessAt(const fs::path& folder) {
#ifdef _WIN32
    // NTFS ignores case, but a folder can be made to keep it (fsutil file setCaseSensitiveInfo)
    HANDLE handle = openToLook(folder);
    if (handle == INVALID_HANDLE_VALUE) return true;
    FILE_CASE_SENSITIVE_INFO info{};
    const bool told =
        GetFileInformationByHandleEx(handle, FileCaseSensitiveInfo, &info, sizeof info) != 0;
    CloseHandle(handle);
    return !(told && (info.Flags & FILE_CS_FLAG_CASE_SENSITIVE_DIR));
#elif defined(__APPLE__)
    // APFS and HFS+ come either way; a volume that can't say is taken to keep case, the stricter
    return ::pathconf(folder.c_str(), _PC_CASE_SENSITIVE) == 0;
#else
    (void)folder;
    return false;
#endif
}

bool reservedName(const fs::path& name) {
#ifdef _WIN32
    const std::wstring text = name.filename().native();
    if (text.empty()) return false;
    if (text.back() == L'.' || text.back() == L' ') return true;
    // After a colon comes a stream of the file before it, which is made instead
    if (text.find(L':') != std::wstring::npos) return true;
    // The device names stand with any extension: `CON.txt` is CON
    std::wstring base = text.substr(0, text.find(L'.'));
    while (!base.empty() && base.back() == L' ') base.pop_back();
    std::transform(base.begin(), base.end(), base.begin(), towupper);
    for (const wchar_t* device : {L"CON", L"PRN", L"AUX", L"NUL", L"CONIN$", L"CONOUT$"}) {
        if (base == device) return true;
    }
    return base.size() == 4 && (base.rfind(L"COM", 0) == 0 || base.rfind(L"LPT", 0) == 0) &&
           base[3] >= L'1' && base[3] <= L'9';
#else
    (void)name;
    return false;
#endif
}

void FolderGuard::allow(std::vector<fs::path> read, std::vector<fs::path> write) {
    active_ = true;
    read_ = std::move(read);
    write_ = std::move(write);
}

// A path as written, without `.`, `..` or a separator at its end
static fs::path plainPath(const fs::path& path) {
    fs::path plain = path.lexically_normal();
    if (!plain.has_filename() && plain != plain.root_path()) plain = plain.parent_path();
    return plain;
}

// Outside, or through a share of this computer, as the path was given: what it leads to outside
// isn't told by the kind of refusal either
FolderGuard::Verdict FolderGuard::outsideOf(const fs::path& given) const {
    Verdict verdict;
    if (givenThroughShare(given, verdict.drive)) {
        verdict.refusal = Refusal::LocalShare;
        return verdict;
    }
    verdict.refusal = Refusal::Outside;
    std::vector<fs::path> read = read_;
    std::vector<fs::path> write = write_;
    settingsFolders(read, write);
    read.insert(read.end(), write.begin(), write.end());
    const fs::path at = plainPath(given);
    for (const fs::path& folder : read) {
        const fs::path plain = plainPath(folder);
        if (!inside(at, plain, caselessAt(plain))) continue;
        verdict.allowed = utf8Path(folder);
        verdict.gone = !resolved(folder);
        break;
    }
    return verdict;
}

FolderGuard::Verdict FolderGuard::judge(const std::optional<fs::path>& found, const fs::path& given,
                                        bool writing) const {
    if (!found) return outsideOf(given);
    const fs::path& real = *found;
    Verdict verdict;
    if (inDataFolder(real)) {
        verdict.refusal = Refusal::DataFolder;
        return verdict;
    }
    std::vector<fs::path> read = read_;
    std::vector<fs::path> write = write_;
    settingsFolders(read, write);
    const auto anyHolds = [&](const std::vector<fs::path>& folders) {
        for (const Folder& folder : resolvedFolders(folders)) {
            if (inside(real, folder.real, folder.caseless)) return true;
        }
        return false;
    };
    const bool canWrite = anyHolds(write);
    const bool canRead = canWrite || anyHolds(read);
    if (writing ? canWrite : canRead) return verdict;
    if (canRead) {
        verdict.refusal = Refusal::ReadOnly;
        return verdict;
    }
    return outsideOf(given);
}

FolderGuard::Verdict FolderGuard::opened(intptr_t handle, const fs::path& path) const {
    if (!active_) return {};
    std::optional<fs::path> real = resolvedHandle(handle);
    if (!real) real = resolved(path);
    // A file whose place can't be told is not taken to be inside
    Verdict verdict = judge(real, path, false);
    if (!real && verdict.refusal == Refusal::Outside) verdict.unknown = true;
    if (verdict.refusal == Refusal::None && linkedIntoDataFolder(handle, *real))
        verdict.refusal = Refusal::DataFolder;
    return verdict;
}

FolderGuard::Verdict FolderGuard::reading(const fs::path& path) const {
    if (!active_) return {};
    return judge(resolvedAsFarAsThere(path), path, false);
}

FolderGuard::Verdict FolderGuard::writing(const fs::path& path) const {
    if (!active_) return {};
    return judge(resolvedAsFarAsThere(path), path, true);
}

FolderGuard::Verdict FolderGuard::writingAt(intptr_t handle, const fs::path& path) const {
    if (!active_) return {};
    const std::optional<fs::path> real = resolvedHandle(handle);
    Verdict verdict = judge(real, path, true);
    if (!real && verdict.refusal == Refusal::Outside) verdict.unknown = true;
    return verdict;
}

const char* refusalName(FolderGuard::Refusal refusal) {
    switch (refusal) {
    case FolderGuard::Refusal::Outside:
        return "outside";
    case FolderGuard::Refusal::ReadOnly:
        return "readOnly";
    case FolderGuard::Refusal::DataFolder:
        return "dataFolder";
    case FolderGuard::Refusal::LocalShare:
        return "localShare";
    case FolderGuard::Refusal::None:
        break;
    }
    return "";
}

} // namespace bineye::headless

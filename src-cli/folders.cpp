#include "folders.h"

#include "paths.h"

#include <nlohmann/json.hpp>

#include <cstdlib>
#include <fstream>
#include <iterator>
#include <optional>

#ifdef _WIN32
#include <windows.h>
#else
#include <climits>
#include <fcntl.h>
#include <unistd.h>
#endif

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace bineye::cli {

namespace {

#ifdef _WIN32
// The path the system has for an open file or folder: links and junctions followed, short names
// long, `..` gone, the volume's own spelling, with the `\\?\` it adds taken off again
std::optional<fs::path> finalPath(HANDLE handle) {
    std::wstring text(MAX_PATH, L'\0');
    for (;;) {
        const DWORD n = GetFinalPathNameByHandleW(handle, text.data(),
                                                  static_cast<DWORD>(text.size()),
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
    // Backup semantics open a folder too; no access is asked but its attributes
    HANDLE handle = CreateFileW(path.c_str(), FILE_READ_ATTRIBUTES,
                                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                                OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
    if (handle == INVALID_HANDLE_VALUE) return std::nullopt;
    std::optional<fs::path> found = finalPath(handle);
    CloseHandle(handle);
    return found;
}

bool sameText(const wchar_t* a, const wchar_t* b, size_t n) {
    return CompareStringOrdinal(a, static_cast<int>(n), b, static_cast<int>(n), TRUE) == CSTR_EQUAL;
}
#else
std::optional<fs::path> resolved(const fs::path& path) {
    char buffer[PATH_MAX];
    if (!::realpath(path.c_str(), buffer)) return std::nullopt;
    return fs::path(buffer);
}

#ifdef __APPLE__
// APFS as macOS formats it takes names that differ in case as one; only ASCII letters are folded
bool sameText(const char* a, const char* b, size_t n) {
    for (size_t i = 0; i < n; ++i) {
        const auto fold = [](char c) { return c >= 'A' && c <= 'Z' ? char(c - 'A' + 'a') : c; };
        if (fold(a[i]) != fold(b[i])) return false;
    }
    return true;
}
#else
bool sameText(const char* a, const char* b, size_t n) {
    return std::char_traits<char>::compare(a, b, n) == 0;
}
#endif
#endif

// Whether `path` is `folder` or lies in it; both resolved
bool inside(const fs::path& path, const fs::path& folder) {
    const auto& child = path.native();
    const auto& parent = folder.native();
    if (parent.empty() || child.size() < parent.size()) return false;
    if (!sameText(child.data(), parent.data(), parent.size())) return false;
    if (child.size() == parent.size()) return true;
    const auto separator = fs::path::preferred_separator;
    // A drive's root ends with its separator: `D:\`, `/`
    return parent.back() == separator || child[parent.size()] == separator;
}

// A path that may not be there: its nearest folder that is, resolved, and the rest as written
fs::path resolvedAsFarAsThere(const fs::path& path) {
    const fs::path absolute = fs::absolute(path).lexically_normal();
    if (std::optional<fs::path> real = resolved(absolute)) return *real;
    fs::path rest;
    for (fs::path at = absolute; at.has_relative_path(); at = at.parent_path()) {
        rest = rest.empty() ? at.filename() : at.filename() / rest;
        if (std::optional<fs::path> real = resolved(at.parent_path())) return *real / rest;
    }
    return absolute;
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

std::vector<fs::path> resolvedFolders(const std::vector<fs::path>& folders) {
    std::vector<fs::path> real;
    for (const fs::path& folder : folders) {
        // A folder that isn't there allows nothing
        if (std::optional<fs::path> found = resolved(folder)) real.push_back(*found);
    }
    return real;
}

} // namespace

fs::path dataFolder() {
#ifdef _WIN32
    const wchar_t* appData = _wgetenv(L"APPDATA");
    if (appData && *appData) return fs::path(appData) / "BinEye";
    const wchar_t* profile = _wgetenv(L"USERPROFILE");
    return fs::path(profile ? profile : L".") / "AppData" / "Roaming" / "BinEye";
#elif defined(__APPLE__)
    const char* home = std::getenv("HOME");
    return fs::path(home ? home : ".") / "Library" / "Application Support" / "BinEye";
#else
    const char* dataHome = std::getenv("XDG_DATA_HOME");
    if (dataHome && *dataHome) return fs::path(dataHome) / "BinEye";
    const char* home = std::getenv("HOME");
    return fs::path(home ? home : ".") / ".local" / "share" / "BinEye";
#endif
}

void FolderGuard::allow(std::vector<fs::path> read, std::vector<fs::path> write) {
    active_ = true;
    read_ = std::move(read);
    write_ = std::move(write);
}

FolderGuard::Verdict FolderGuard::judge(const fs::path& real, bool writing) const {
    Verdict verdict{Refusal::None, utf8Path(real)};
    const fs::path data = resolvedAsFarAsThere(dataFolder());
    if (inside(real, data)) {
        verdict.refusal = Refusal::DataFolder;
        return verdict;
    }
    std::vector<fs::path> read = read_;
    std::vector<fs::path> write = write_;
    settingsFolders(read, write);
    // A folder allowed to be written is allowed to be read
    read.insert(read.end(), write.begin(), write.end());
    const auto anyHolds = [&](const std::vector<fs::path>& folders) {
        for (const fs::path& folder : resolvedFolders(folders)) {
            if (inside(real, folder)) return true;
        }
        return false;
    };
    if (writing && anyHolds(write)) return verdict;
    if (anyHolds(read)) {
        if (writing) verdict.refusal = Refusal::ReadOnly;
        return verdict;
    }
    verdict.refusal = Refusal::Outside;
    return verdict;
}

FolderGuard::Verdict FolderGuard::opened(intptr_t handle, const fs::path& path) const {
    if (!active_) return {};
#ifdef _WIN32
    std::optional<fs::path> real = finalPath(reinterpret_cast<HANDLE>(handle));
#elif defined(__APPLE__)
    std::optional<fs::path> real;
    char buffer[PATH_MAX];
    if (::fcntl(static_cast<int>(handle), F_GETPATH, buffer) != -1) real = fs::path(buffer);
#else
    std::optional<fs::path> real;
    std::error_code error;
    const fs::path link = fs::read_symlink("/proc/self/fd/" + std::to_string(handle), error);
    if (!error && link.is_absolute()) real = link;
#endif
    if (!real) real = resolved(path);
    // A file whose place can't be told is not taken to be inside
    if (!real) return {Refusal::Outside, utf8Path(fs::absolute(path))};
    return judge(*real, false);
}

FolderGuard::Verdict FolderGuard::reading(const fs::path& path) const {
    if (!active_) return {};
    return judge(resolvedAsFarAsThere(path), false);
}

FolderGuard::Verdict FolderGuard::writing(const fs::path& path) const {
    if (!active_) return {};
    return judge(resolvedAsFarAsThere(path), true);
}

const char* refusalName(FolderGuard::Refusal refusal) {
    switch (refusal) {
    case FolderGuard::Refusal::Outside:
        return "outside";
    case FolderGuard::Refusal::ReadOnly:
        return "readOnly";
    case FolderGuard::Refusal::DataFolder:
        return "dataFolder";
    case FolderGuard::Refusal::None:
        break;
    }
    return "";
}

} // namespace bineye::cli

#include "Links.h"

#include "../infrastructure/AtomicFile.h"

#include <json-c/json.h>
#include <lent.h>

#include <algorithm>
#include <cctype>
#include <cerrno>
#include <chrono>
#include <cstdio>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <thread>

#ifdef _WIN32
#include <windows.h>
#include <winnetwk.h>

#pragma comment(lib, "mpr.lib")
#else
#include <climits>
#include <cstdlib>
#include <fcntl.h>
#include <sys/file.h>
#include <unistd.h>
#endif

namespace bineye::bitsmixer::links {

namespace fs = std::filesystem;

namespace {

fs::path u8(const std::string& s) {
    return fs::u8path(s);
}

std::string u8s(const fs::path& p) {
    return p.u8string();
}

bool startsWith(const std::string& s, const char* p) {
    return s.rfind(p, 0) == 0;
}

std::string upper(std::string s) {
    for (auto& c : s) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    return s;
}

#ifdef _WIN32
std::wstring wide(const std::string& s) {
    if (s.empty()) return {};
    int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    std::wstring w(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), w.data(), n);
    return w;
}

std::string narrow(const std::wstring& w) {
    if (w.empty()) return {};
    int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), nullptr, 0,
                                nullptr, nullptr);
    std::string s(static_cast<size_t>(n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), s.data(), n, nullptr,
                        nullptr);
    return s;
}

// A Windows device name as a path component: CON, NUL, COM1, ... with or without an extension
bool deviceName(const std::string& component) {
    std::string base = component.substr(0, component.find('.'));
    while (!base.empty() && (base.back() == ' ' || base.back() == '.')) base.pop_back();
    base = upper(base);
    static const std::set<std::string> names{"CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"};
    if (names.count(base)) return true;
    if (base.size() == 4 && (startsWith(base, "COM") || startsWith(base, "LPT")) &&
        base[3] >= '0' && base[3] <= '9')
        return true;
    return false;
}
#endif

} // namespace

Classified classify(const std::string& input) {
    Classified c;
    std::string s = input;
#ifdef _WIN32
    std::replace(s.begin(), s.end(), '/', '\\');
    if (startsWith(s, "\\\\?\\")) {
        std::string rest = s.substr(4);
        if (startsWith(upper(rest), "UNC\\")) {
            s = "\\\\" + rest.substr(4);
        } else if (rest.size() >= 3 && std::isalpha(static_cast<unsigned char>(rest[0])) &&
                   rest[1] == ':' && rest[2] == '\\') {
            s = rest;
        } else {
            c.kind = PathKind::Refused;
            c.reason = startsWith(upper(rest), "GLOBALROOT") ? "globalroot" : "device";
            return c;
        }
    }
    if (startsWith(s, "\\\\.\\") || startsWith(s, "\\??\\")) {
        c.kind = PathKind::Refused;
        c.reason = "device";
        return c;
    }
    bool unc = startsWith(s, "\\\\");
    bool drive = s.size() >= 3 && std::isalpha(static_cast<unsigned char>(s[0])) && s[1] == ':' &&
                 s[2] == '\\';
    if (!unc && !drive) {
        c.kind = PathKind::Refused;
        c.reason = "notAbsolute";
        return c;
    }
    // An alternate data stream: a colon past the drive's
    if (s.find(':', drive ? 2 : 0) != std::string::npos) {
        c.kind = PathKind::Refused;
        c.reason = "stream";
        return c;
    }
    c.path = u8s(u8(s).lexically_normal());
    size_t start = drive ? 3 : 2;
    while (start < c.path.size()) {
        size_t end = c.path.find('\\', start);
        std::string part =
            c.path.substr(start, end == std::string::npos ? std::string::npos : end - start);
        if (deviceName(part)) {
            c.kind = PathKind::Refused;
            c.reason = "device";
            return c;
        }
        if (end == std::string::npos) break;
        start = end + 1;
    }
    if (unc) {
        c.kind = PathKind::Network;
        return c;
    }
    // A mapped network drive: the drive's type is the local mount table's, asked without touching
    // the share
    std::wstring root = wide(c.path.substr(0, 3));
    if (GetDriveTypeW(root.c_str()) == DRIVE_REMOTE) c.kind = PathKind::Network;
    return c;
#else
    if (s.empty() || s[0] != '/') {
        c.kind = PathKind::Refused;
        c.reason = "notAbsolute";
        return c;
    }
    c.path = u8s(u8(s).lexically_normal());
    for (const char* sys : {"/proc/", "/sys/", "/dev/"}) {
        if (startsWith(c.path + "/", sys)) {
            c.kind = PathKind::Refused;
            c.reason = "system";
            return c;
        }
    }
    // Network mounts (NFS, SMB) aren't told apart here: they look like local folders (HOST.md)
    return c;
#endif
}

std::string mappedShare([[maybe_unused]] char letter) {
#ifdef _WIN32
    const wchar_t drive[] = {static_cast<wchar_t>(letter), L':', L'\0'};
    wchar_t name[32768];
    DWORD size = 32768;
    return WNetGetConnectionW(drive, name, &size) == NO_ERROR ? narrow(name) : "";
#else
    return {};
#endif
}

std::string onShare(const std::string& p, const std::function<std::string(char)>& shareOf) {
    if (p.size() < 3 || p[1] != ':') return {};
    const auto share = shareOf(p[0]);
    return share.empty() ? "" : share + p.substr(2);
}

std::string normcase(const std::string& p) {
#ifdef _WIN32
    std::wstring w = wide(p);
    for (auto& ch : w) ch = static_cast<wchar_t>(towlower(ch));
    std::string s = narrow(w);
    std::replace(s.begin(), s.end(), '/', '\\');
    return s;
#else
    return p;
#endif
}

bool realPath(const std::string& p, std::string& real) {
#ifdef _WIN32
    HANDLE h =
        CreateFileW(wide(p).c_str(), 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                    nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
    if (h == INVALID_HANDLE_VALUE) return false;
    wchar_t buf[32768];
    DWORD n = GetFinalPathNameByHandleW(h, buf, 32768, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
    CloseHandle(h);
    if (!n || n >= 32768) return false;
    std::string s = narrow(std::wstring(buf, n));
    if (startsWith(s, "\\\\?\\UNC\\"))
        s = "\\\\" + s.substr(8);
    else if (startsWith(s, "\\\\?\\"))
        s = s.substr(4);
    real = s;
    return true;
#else
    char buf[PATH_MAX];
    if (!::realpath(lent::openable(p).c_str(), buf)) return false;
    real = lent::placeOf(buf);
    return true;
#endif
}

bool inside(const std::string& dir, const std::string& child) {
    std::string d = normcase(dir), c = normcase(child);
#ifdef _WIN32
    const char sep = '\\';
#else
    const char sep = '/';
#endif
    if (!d.empty() && d.back() != sep) d.push_back(sep);
    return c.size() > d.size() && c.compare(0, d.size(), d) == 0;
}

bool isTemporary(const std::string& p, bool byPlace) {
    std::error_code ec;
    std::vector<std::string> folders{u8s(fs::temp_directory_path(ec))};
#ifndef _WIN32
    folders.emplace_back("/tmp");
    if (const char* runtime = std::getenv("XDG_RUNTIME_DIR"); runtime && !byPlace)
        folders.push_back(join(runtime, "doc"));
#endif
    return std::any_of(folders.begin(), folders.end(), [&](const std::string& folder) {
        return !folder.empty() && leadsInto(folder, p);
    });
}

bool leadsInto(const std::string& folder, const std::string& p) {
    const auto real = [](const std::string& path) {
        std::string r;
        return realPath(path, r) ? r : path;
    };
    const auto in = real(folder);
    // A link in it is as short-lived as a file in it
    return inside(in, real(p)) || inside(in, join(real(parentOf(p)), u8s(u8(p).filename())));
}

std::string parentOf(const std::string& p) {
    return u8s(u8(p).parent_path());
}

std::string join(const std::string& dir, const std::string& relative) {
    std::string r = relative;
#ifdef _WIN32
    std::replace(r.begin(), r.end(), '/', '\\');
#endif
    return u8s((u8(dir) / u8(r)).lexically_normal());
}

std::string stampTime(const std::string& stamp) {
    // w:<size>:<FILETIME>:...  or  p:<size>:<mtime ns>:...
    size_t a = stamp.find(':'), b = stamp.find(':', a + 1), c = stamp.find(':', b + 1);
    if (a == std::string::npos || b == std::string::npos || c == std::string::npos) return {};
    const long long v = std::strtoll(stamp.substr(b + 1, c - b - 1).c_str(), nullptr, 10);
    // Counted from 1570, before the first date of either: Windows' gmtime_s refuses a negative
    // time. The calendar repeats after 400 years
    constexpr long long kFourCenturies = 146097LL * 86400 * 1000;
    long long ms;
    if (startsWith(stamp, "w:")) {
        ms = v / 10000 - 11644473600000LL + kFourCenturies;
    } else if (startsWith(stamp, "p:")) {
        ms = v / 1000000 - (v % 1000000 < 0 ? 1 : 0) + kFourCenturies;
    } else {
        return {};
    }
    std::time_t secs = static_cast<std::time_t>(ms / 1000);
    std::tm tm{};
#ifdef _WIN32
    gmtime_s(&tm, &secs);
#else
    gmtime_r(&secs, &tm);
#endif
    char buf[96]; // room for the seven numbers at an int's full width
    std::snprintf(buf, sizeof buf, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", tm.tm_year + 1500,
                  tm.tm_mon + 1, tm.tm_mday, tm.tm_hour, tm.tm_min, tm.tm_sec,
                  static_cast<int>(ms % 1000));
    return buf;
}

// ---- approvals
// -----------------------------------------------------------------------------------

std::string ownerKey(const std::string& docId, const std::string& docFile) {
    return docId + " " + normcase(docFile);
}

bool isOwnerKey(const std::string& key) {
    auto sp = key.find(' ');
    return sp != std::string::npos && sp > 0 && sp + 1 < key.size();
}

void Approvals::setFile(const std::string& f) {
    std::lock_guard<std::mutex> l(mu_);
    file_ = f;
    loaded_ = false;
}

void Approvals::load() {
    if (loaded_) return;
    loaded_ = true;
    byDoc_.clear();
    // The temp files a window killed mid-save left, at this process's first look
    if (!file_.empty()) {
        const fs::path f = u8(file_);
        AtomicFile::sweep(f.parent_path(), u8s(f.filename()) + ".");
    }
    std::ifstream in(u8(file_), std::ios::binary);
    std::string text((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    json_object* o = text.empty() ? nullptr : json_tokener_parse(text.c_str());
    if (!o) return;
    if (json_object_get_type(o) == json_type_object) {
        json_object_object_foreach(o, doc, list) {
            if (json_object_get_type(list) != json_type_array || !isOwnerKey(doc)) continue;
            for (size_t k = 0; k < json_object_array_length(list); ++k) {
                json_object* v = json_object_array_get_idx(list, k);
                if (json_object_get_type(v) == json_type_string)
                    byDoc_[doc].insert(json_object_get_string(v));
            }
        }
    }
    json_object_put(o);
}

bool Approvals::save() {
    json_object* o = json_object_new_object();
    for (auto& [doc, keys] : byDoc_) {
        json_object* list = json_object_new_array();
        for (auto& k : keys) json_object_array_add(list, json_object_new_string(k.c_str()));
        json_object_object_add(o, doc.c_str(), list);
    }
    std::error_code ec;
    fs::create_directories(u8(file_).parent_path(), ec);
    const std::string text = json_object_to_json_string_ext(o, JSON_C_TO_STRING_PRETTY);
    json_object_put(o);
    // A failed save keeps the file as it was; the approvals stay for this session
    std::string error;
    const bool saved = AtomicFile::write(u8(file_), text, &error);
    if (!saved)
        std::fprintf(stderr, "[BitsMixer] Could not save the link approvals: %s\n", error.c_str());
    return saved;
}

bool Approvals::has(const std::string& doc, const std::string& key) {
    std::lock_guard<std::mutex> l(mu_);
    if (classify(key).kind == PathKind::Network) return network_.count(key) > 0;
    load();
    auto it = byDoc_.find(doc);
    return it != byDoc_.end() && it->second.count(key) > 0;
}

void Approvals::add(const std::string& doc, const std::vector<std::string>& keys) {
    std::lock_guard<std::mutex> l(mu_);
    load();
    bool kept = false;
    for (auto& k : keys) {
        const bool network = classify(k).kind == PathKind::Network;
        (network ? network_ : byDoc_[doc]).insert(k);
        kept = kept || !network;
    }
    if (kept && !file_.empty()) save();
}

void Approvals::copy(const std::string& fromOwner, const std::string& toOwner) {
    std::lock_guard<std::mutex> l(mu_);
    load();
    auto it = byDoc_.find(fromOwner);
    if (it == byDoc_.end() || fromOwner == toOwner) return;
    const auto previous = byDoc_;
    const auto& keys = it->second;
    byDoc_[toOwner].insert(keys.begin(), keys.end());
    if (!file_.empty() && !save()) {
        byDoc_ = previous;
        throw std::runtime_error("The link approvals could not be stored.");
    }
}

namespace {

// The map is replaced atomically. Hold the lock across reading and replacing it so a second
// app process can't write back a snapshot taken before this one changed it.
class DestinationLock {
public:
    explicit DestinationLock(const fs::path& file) {
        fs::create_directories(file.parent_path());
        fs::path lock = file;
        lock += ".lock";
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(3);
#ifdef _WIN32
        do {
            handle_ = CreateFileW(lock.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr,
                                  OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
            if (handle_ != INVALID_HANDLE_VALUE) return;
            if (GetLastError() != ERROR_SHARING_VIOLATION) break;
            std::this_thread::sleep_for(std::chrono::milliseconds(25));
        } while (std::chrono::steady_clock::now() < deadline);
#else
        fd_ = ::open(lock.c_str(), O_CREAT | O_RDWR | O_CLOEXEC, 0600);
        if (fd_ != -1) {
            do {
                if (flock(fd_, LOCK_EX | LOCK_NB) == 0) return;
                if (errno != EWOULDBLOCK && errno != EINTR) break;
                std::this_thread::sleep_for(std::chrono::milliseconds(25));
            } while (std::chrono::steady_clock::now() < deadline);
            ::close(fd_);
        }
#endif
        throw std::runtime_error("The save destinations are busy or inaccessible.");
    }
    ~DestinationLock() {
#ifdef _WIN32
        CloseHandle(handle_);
#else
        ::close(fd_);
#endif
    }
    DestinationLock(const DestinationLock&) = delete;
    DestinationLock& operator=(const DestinationLock&) = delete;

private:
#ifdef _WIN32
    HANDLE handle_;
#else
    int fd_;
#endif
};

// A sheet's sidebar pins share the map with the destinations: the key `pins:<sheet>`, or
// `window-pins:<sheet>` for the sidebar's own window (a node's id has no colon), the value the
// monitors' ids separated by single spaces
const std::string kPanelPinsPrefix = "pins:";
const std::string kWindowPinsPrefix = "window-pins:";

std::string pinsKey(const std::string& sheet, PinsPlace place) {
    return (place == PinsPlace::Window ? kWindowPinsPrefix : kPanelPinsPrefix) + sheet;
}

// The length of a pins key's prefix; 0 for a destination's key
size_t pinsPrefixSize(const std::string& key) {
    for (const auto& prefix : {kPanelPinsPrefix, kWindowPinsPrefix})
        if (key.compare(0, prefix.size(), prefix) == 0) return prefix.size();
    return 0;
}

bool isPinsKey(const std::string& key) {
    return pinsPrefixSize(key) != 0;
}

bool isPinId(const std::string& id) {
    if (id.empty() || id.size() > 64) return false;
    return std::all_of(id.begin(), id.end(), [](unsigned char c) {
        return std::isalnum(c) || c == '.' || c == '_' || c == '-';
    });
}

std::vector<std::string> pinIds(const std::string& value) {
    std::vector<std::string> ids;
    size_t at = 0;
    while (at <= value.size()) {
        auto end = value.find(' ', at);
        if (end == std::string::npos) end = value.size();
        ids.push_back(value.substr(at, end - at));
        at = end + 1;
    }
    return ids;
}

bool isPinsValue(const std::string& value) {
    const auto ids = pinIds(value);
    return !ids.empty() && std::all_of(ids.begin(), ids.end(), isPinId);
}

// Whether a key's value is a list of ids: never a path, and no node's destination
bool isListKey(const std::string& key) {
    return isPinsKey(key) || key == kDeviceSecretsKey;
}

std::string pinsValue(const std::vector<std::string>& ids) {
    std::string value;
    std::set<std::string> seen;
    for (const auto& id : ids) {
        if (!isPinId(id) || !seen.insert(id).second) continue;
        if (!value.empty()) value += ' ';
        value += id;
    }
    return value;
}

} // namespace

bool isHiddenFromSnap(const std::string& path, const std::string& home) {
    if (home.empty()) return false;
    const std::string start = home.back() == '/' ? home : home + '/';
    return path.size() > start.size() && path.compare(0, start.size(), start) == 0 &&
           path[start.size()] == '.';
}

void SaveDestinations::setFile(const std::string& f) {
    std::lock_guard<std::mutex> l(mu_);
    file_ = f;
    recovered_ = false;
}

void SaveDestinations::load() {
    entries_.clear();
    const auto file = u8(file_);
    std::string text;
    for (int attempt = 0;; ++attempt) {
#ifdef _WIN32
        FILE* in = nullptr;
        const auto opened = _wfopen_s(&in, file.c_str(), L"rb");
#else
        FILE* in = std::fopen(file.c_str(), "rb");
        const auto opened = in ? 0 : errno;
#endif
        if (opened == ENOENT) return;
        if (in) {
            text.clear();
            char part[4096];
            size_t count;
            while ((count = std::fread(part, 1, sizeof(part), in)) > 0) text.append(part, count);
            const bool read = !std::ferror(in);
            std::fclose(in);
            if (read) break;
        }
        if (attempt == 4)
            throw SaveDestinationsReadError(
                "The file choices on this device can't be read right now.");
        std::this_thread::sleep_for(std::chrono::milliseconds(25));
    }
    auto* parser = json_tokener_new();
    if (!parser) throw std::bad_alloc();
    json_tokener_set_flags(parser, JSON_TOKENER_STRICT);
    json_object* root =
        json_tokener_parse_ex(parser, text.c_str(), static_cast<int>(text.size() + 1));
    bool valid = root && json_tokener_get_error(parser) == json_tokener_success &&
                 json_object_get_type(root) == json_type_object;
    json_tokener_free(parser);
    if (valid) {
        json_object_object_foreach(root, owner, nodes) {
            if (!isOwnerKey(owner) || json_object_get_type(nodes) != json_type_object) {
                valid = false;
                break;
            }
            json_object_object_foreach(nodes, node, path) {
                if (json_object_get_type(path) != json_type_string) {
                    valid = false;
                    break;
                }
                const std::string value = json_object_get_string(path);
                if (isListKey(node) ? isPinsValue(value)
                                    : classify(value).kind != PathKind::Refused)
                    entries_[owner][node] = value;
            }
        }
    }
    json_object_put(root);
    recovered_ = !valid;
    if (!valid) {
        entries_.clear();
        auto aside = file;
        const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                            std::chrono::system_clock::now().time_since_epoch())
                            .count();
        aside += "." + std::to_string(ms) + ".corrupt";
        fs::rename(file, aside);
    }
}

bool SaveDestinations::recoveredCorruptMap() {
    std::lock_guard<std::mutex> l(mu_);
    return recovered_;
}

void SaveDestinations::save() {
    auto* root = json_object_new_object();
    for (const auto& [owner, nodes] : entries_) {
        if (nodes.empty()) continue;
        auto* list = json_object_new_object();
        for (const auto& [node, path] : nodes)
            json_object_object_add(list, node.c_str(), json_object_new_string(path.c_str()));
        json_object_object_add(root, owner.c_str(), list);
    }
    const std::string text = json_object_to_json_string_ext(root, JSON_C_TO_STRING_PRETTY);
    json_object_put(root);
    std::error_code ec;
    fs::create_directories(u8(file_).parent_path(), ec);
    std::string error;
    if (!AtomicFile::write(u8(file_), text, &error))
        throw std::runtime_error("Could not store the save destination: " + error);
    recovered_ = false;
}

bool SaveDestinations::choose(const std::string& owner, const std::string& node,
                              const std::string& dialogPath) {
    if (!isOwnerKey(owner) || node.empty() || isListKey(node) ||
        classify(dialogPath).kind == PathKind::Refused)
        return false;
    std::lock_guard<std::mutex> l(mu_);
    const DestinationLock lock(u8(file_));
    load();
    entries_[owner][node] = dialogPath;
    save();
    return true;
}

std::string SaveDestinations::get(const std::string& owner, const std::string& node) {
    // The lists share the map: never a node's destination
    if (isListKey(node)) return {};
    std::lock_guard<std::mutex> l(mu_);
    const DestinationLock lock(u8(file_));
    load();
    const auto doc = entries_.find(owner);
    if (doc == entries_.end()) return {};
    const auto file = doc->second.find(node);
    return file == doc->second.end() ? std::string{} : file->second;
}

bool SaveDestinations::holds(const std::string& owner, const std::string& path, bool folder) {
    std::lock_guard<std::mutex> l(mu_);
    const DestinationLock lock(u8(file_));
    load();
    const auto doc = entries_.find(owner);
    if (doc == entries_.end()) return false;
    return std::any_of(doc->second.begin(), doc->second.end(), [&](const auto& entry) {
        return !isListKey(entry.first) && entry.second == path &&
               (entry.first.rfind("folder:", 0) == 0) == folder;
    });
}

std::string SaveDestinations::other(const std::string& owner, const std::string& node) const {
    if (!isOwnerKey(owner) || isListKey(node)) return {};
    const auto prefix = owner.substr(0, owner.find(' ') + 1);
    for (auto it = entries_.lower_bound(prefix);
         it != entries_.end() && it->first.compare(0, prefix.size(), prefix) == 0; ++it) {
        if (it->first == owner) continue;
        const auto file = it->second.find(node);
        if (file != it->second.end()) return file->second;
    }
    return {};
}

std::string SaveDestinations::offer(const std::string& owner, const std::string& node) {
    std::lock_guard<std::mutex> l(mu_);
    const DestinationLock lock(u8(file_));
    load();
    return other(owner, node);
}

std::string SaveDestinations::adopt(const std::string& owner, const std::string& node) {
    if (isListKey(node)) return {};
    std::lock_guard<std::mutex> l(mu_);
    const DestinationLock lock(u8(file_));
    load();
    auto& nodes = entries_[owner];
    if (auto existing = nodes.find(node); existing != nodes.end()) return existing->second;
    const auto path = other(owner, node);
    if (!path.empty()) {
        nodes[node] = path;
        save();
    }
    return path;
}

void SaveDestinations::forget(const std::string& owner, const std::string& node) {
    if (isListKey(node)) return;
    std::lock_guard<std::mutex> l(mu_);
    const DestinationLock lock(u8(file_));
    load();
    if (entries_[owner].erase(node)) save();
}

void SaveDestinations::copy(const std::string& from, const std::string& to,
                            const std::function<void()>& copyApprovals) {
    if (from == to || !isOwnerKey(to)) return;
    std::lock_guard<std::mutex> l(mu_);
    const DestinationLock lock(u8(file_));
    load();
    const auto previous = entries_;
    // The file saved over may have pins of its own, also on sheets that have none now, and a
    // `.env` file and secrets that this document doesn't use
    if (const auto target = entries_.find(to); target != entries_.end()) {
        auto& entries = target->second;
        for (auto it = entries.begin(); it != entries.end();)
            it = isListKey(it->first) || it->first == kSecretsKey ? entries.erase(it)
                                                                  : std::next(it);
        if (entries.empty()) entries_.erase(target);
    }
    if (const auto doc = entries_.find(from); doc != entries_.end()) {
        const auto copied = doc->second;
        for (const auto& [node, path] : copied) entries_[to][node] = path;
    }
    if (entries_ == previous) {
        if (copyApprovals) copyApprovals();
        return;
    }
    save();
    try {
        if (copyApprovals) copyApprovals();
    } catch (...) {
        entries_ = previous;
        save();
        throw;
    }
}

void SaveDestinations::prune(const std::string& owner, const std::set<std::string>& live,
                             const std::map<std::string, std::set<std::string>>* pins,
                             const std::set<std::string>* secrets) {
    std::lock_guard<std::mutex> l(mu_);
    const DestinationLock lock(u8(file_));
    load();
    auto& nodes = entries_[owner];
    bool changed = false;
    for (auto it = nodes.begin(); it != nodes.end();) {
        if (!isListKey(it->first)) {
            if (live.count(it->first) ||
                (it->first.compare(0, 7, "folder:") == 0 && live.count(it->first.substr(7)))) {
                ++it;
            } else {
                it = nodes.erase(it);
                changed = true;
            }
            continue;
        }
        const bool isSecrets = it->first == kDeviceSecretsKey;
        if (isSecrets ? !secrets : !pins) {
            ++it;
            continue;
        }
        // A sheet's pins keep the monitors still on it; a sheet gone takes its entry
        const std::set<std::string>* left = secrets;
        if (!isSecrets) {
            const auto sheet = pins->find(it->first.substr(pinsPrefixSize(it->first)));
            left = sheet == pins->end() ? nullptr : &sheet->second;
        }
        std::vector<std::string> kept;
        if (left) {
            for (const auto& id : pinIds(it->second))
                if (left->count(id)) kept.push_back(id);
        }
        const auto value = pinsValue(kept);
        if (value.empty()) {
            it = nodes.erase(it);
            changed = true;
        } else {
            if (value != it->second) {
                it->second = value;
                changed = true;
            }
            ++it;
        }
    }
    if (nodes.empty()) entries_.erase(owner);
    if (changed) save();
}

std::vector<std::string> SaveDestinations::pins(const std::string& owner, const std::string& sheet,
                                                PinsPlace place) {
    return idList(owner, pinsKey(sheet, place));
}

std::vector<std::string> SaveDestinations::deviceSecrets(const std::string& owner) {
    return idList(owner, kDeviceSecretsKey);
}

std::vector<std::string> SaveDestinations::idList(const std::string& owner,
                                                  const std::string& key) {
    std::lock_guard<std::mutex> l(mu_);
    const DestinationLock lock(u8(file_));
    load();
    const auto doc = entries_.find(owner);
    if (doc == entries_.end()) return {};
    const auto entry = doc->second.find(key);
    if (entry == doc->second.end()) return {};
    return pinIds(entry->second);
}

void SaveDestinations::setPins(const std::string& owner, const std::string& sheet,
                               const std::vector<std::string>& ids, PinsPlace place) {
    if (!isPinId(sheet)) return;
    changeIdList(owner, pinsKey(sheet, place),
                 [&](const std::vector<std::string>&) { return ids; });
}

void SaveDestinations::allowDeviceSecret(const std::string& owner, const std::string& id,
                                         bool isAllowed) {
    changeIdList(owner, kDeviceSecretsKey, [&](std::vector<std::string> ids) {
        const auto at = std::find(ids.begin(), ids.end(), id);
        if (isAllowed && at == ids.end()) ids.push_back(id);
        if (!isAllowed && at != ids.end()) ids.erase(at);
        return ids;
    });
}

void SaveDestinations::changeIdList(
    const std::string& owner, const std::string& key,
    const std::function<std::vector<std::string>(const std::vector<std::string>&)>& change) {
    if (!isOwnerKey(owner)) return;
    std::lock_guard<std::mutex> l(mu_);
    const DestinationLock lock(u8(file_));
    load();
    const auto before = entries_.find(owner);
    std::vector<std::string> now;
    if (before != entries_.end())
        if (const auto entry = before->second.find(key); entry != before->second.end())
            now = pinIds(entry->second);
    const auto value = pinsValue(change(now));
    auto& nodes = entries_[owner];
    const auto it = nodes.find(key);
    if (value.empty()) {
        if (it == nodes.end()) {
            if (nodes.empty()) entries_.erase(owner);
            return;
        }
        nodes.erase(it);
        if (nodes.empty()) entries_.erase(owner);
    } else {
        if (it != nodes.end() && it->second == value) return;
        nodes[key] = value;
    }
    save();
}

} // namespace bineye::bitsmixer::links

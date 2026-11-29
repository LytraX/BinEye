#include "Links.h"

#include "../infrastructure/AtomicFile.h"

#include <json-c/json.h>

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdio>
#include <ctime>
#include <filesystem>
#include <fstream>

#ifdef _WIN32
#include <windows.h>
#else
#include <climits>
#include <cstdlib>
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
    if (!::realpath(p.c_str(), buf)) return false;
    real = buf;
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
    unsigned long long v = std::strtoull(stamp.substr(b + 1, c - b - 1).c_str(), nullptr, 10);
    long long ms;
    if (startsWith(stamp, "w:")) {
        ms = static_cast<long long>(v / 10000ULL) - 11644473600000LL;
    } else if (startsWith(stamp, "p:")) {
        ms = static_cast<long long>(v / 1000000ULL);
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
    char buf[40];
    std::snprintf(buf, sizeof buf, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", tm.tm_year + 1900,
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

void Approvals::save() {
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
    if (!AtomicFile::write(u8(file_), text, &error))
        std::fprintf(stderr, "[BitsMixer] Could not save the link approvals: %s\n", error.c_str());
}

bool Approvals::has(const std::string& doc, const std::string& key) {
    std::lock_guard<std::mutex> l(mu_);
    load();
    auto it = byDoc_.find(doc);
    return it != byDoc_.end() && it->second.count(key) > 0;
}

void Approvals::add(const std::string& doc, const std::vector<std::string>& keys) {
    std::lock_guard<std::mutex> l(mu_);
    load();
    for (auto& k : keys) byDoc_[doc].insert(k);
    if (!file_.empty()) save();
}

void Approvals::copy(const std::string& fromOwner, const std::string& toOwner) {
    std::lock_guard<std::mutex> l(mu_);
    load();
    auto it = byDoc_.find(fromOwner);
    if (it == byDoc_.end() || fromOwner == toOwner) return;
    std::set<std::string> keys = it->second; // byDoc_[toOwner] may rehash the map
    byDoc_[toOwner].insert(keys.begin(), keys.end());
    if (!file_.empty()) save();
}

} // namespace bineye::bitsmixer::links

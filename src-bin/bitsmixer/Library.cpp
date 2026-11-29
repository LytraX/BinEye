#include "Library.h"

#include <json-c/json.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <regex>
#include <thread>
#include <vector>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <cerrno>
#include <fcntl.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace bineye::bitsmixer::library {

namespace fs = std::filesystem;

namespace {

const char* const kTool = "bitsmixer-library";
const char* const kChains = "chains";
const char* const kRemoved = "removed";

fs::path u8(const std::string& s) {
    return fs::u8path(s);
}

std::string u8s(const fs::path& p) {
    auto s = p.u8string();
    return std::string(s.begin(), s.end());
}

bool endsWith(const std::string& s, const char* tail) {
    const size_t n = std::strlen(tail);
    return s.size() >= n && s.compare(s.size() - n, n, tail) == 0;
}

// A chain the library can hold: a user's chain id, which is a plain file name
bool idOk(const std::string& id) {
    static const std::regex re("^ch-[0-9a-f]{32}$");
    return std::regex_match(id, re);
}

// A removed file's time: UTC to the millisecond, no colons
bool stampOk(const std::string& stamp) {
    static const std::regex re("^[0-9]{8}T[0-9]{9}Z$");
    return std::regex_match(stamp, re);
}

// A removed file's name: its chain's id; "" when it isn't one
std::string removedId(const std::string& name) {
    static const std::regex re("^(ch-[0-9a-f]{32})\\.([0-9]{8}T[0-9]{9}Z)\\.json$");
    std::smatch m;
    return std::regex_match(name, m, re) ? m[1].str() : std::string();
}

// A chain's file name: its id; "" for anything else (a temp file, a stray)
std::string chainId(const std::string& name) {
    if (!endsWith(name, ".json")) return {};
    std::string id = name.substr(0, name.size() - 5);
    return idOk(id) ? id : std::string();
}

enum class Read { Ok, Missing, Failed };

// The whole file. Windows shares it for deleting too, so another window's rename over it isn't
// refused while it's read
Read readFile(const fs::path& p, std::string& out) {
    out.clear();
#ifdef _WIN32
    HANDLE f =
        CreateFileW(p.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                    nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (f == INVALID_HANDLE_VALUE) {
        DWORD e = GetLastError();
        return e == ERROR_FILE_NOT_FOUND || e == ERROR_PATH_NOT_FOUND ? Read::Missing
                                                                      : Read::Failed;
    }
    char buf[64 * 1024];
    DWORD n = 0;
    BOOL ok = TRUE;
    while ((ok = ReadFile(f, buf, sizeof buf, &n, nullptr)) && n > 0) out.append(buf, n);
    CloseHandle(f);
    return ok ? Read::Ok : Read::Failed;
#else
    int fd = ::open(p.c_str(), O_RDONLY | O_CLOEXEC);
    if (fd < 0) return errno == ENOENT ? Read::Missing : Read::Failed;
    char buf[64 * 1024];
    for (;;) {
        ssize_t n = ::read(fd, buf, sizeof buf);
        if (n < 0 && errno == EINTR) continue;
        if (n < 0) {
            ::close(fd);
            return Read::Failed;
        }
        if (n == 0) break;
        out.append(buf, static_cast<size_t>(n));
    }
    ::close(fd);
    return Read::Ok;
#endif
}

std::vector<std::string> names(const fs::path& dir) {
    std::vector<std::string> out;
    std::error_code ec;
    for (fs::directory_iterator it(dir, ec), end; !ec && it != end; it.increment(ec))
        out.push_back(u8s(it->path().filename()));
    std::sort(out.begin(), out.end());
    return out;
}

// Moves a file to a name known to be free (checked under the lock)
bool moveFile(const fs::path& from, const fs::path& to, std::string& error) {
#ifdef _WIN32
    for (int attempt = 0; attempt < 10; ++attempt) {
        if (MoveFileExW(from.c_str(), to.c_str(), MOVEFILE_WRITE_THROUGH)) return true;
        DWORD e = GetLastError();
        if (e != ERROR_ACCESS_DENIED && e != ERROR_SHARING_VIOLATION) {
            error = "MoveFileEx failed (" + std::to_string(e) + ")";
            return false;
        }
        Sleep(20);
    }
    error = "MoveFileEx: the file is in use";
    return false;
#else
    if (::rename(from.c_str(), to.c_str()) != 0) {
        error = std::string("rename: ") + std::strerror(errno);
        return false;
    }
    return true;
#endif
}

#ifdef BM_LIBRARY_TEST_HOOKS
// A test build's pause in the middle of a write (half the temp file written and flushed), so a
// window can be killed there: BINEYE_BM_LIBRARY_WRITE_DELAY_MS
void testPause() {
    const char* v = std::getenv("BINEYE_BM_LIBRARY_WRITE_DELAY_MS");
    int ms = v ? std::atoi(v) : 0;
    if (ms > 0) {
        std::fprintf(stderr, "bitsmixer: library write paused for %d ms (test build)\n", ms);
        std::this_thread::sleep_for(std::chrono::milliseconds(ms));
    }
}
#else
void testPause() {}
#endif

std::atomic<unsigned> tempCounter{0};

std::string tempSuffix() {
#ifdef _WIN32
    unsigned long pid = GetCurrentProcessId();
#else
    unsigned long pid = static_cast<unsigned long>(getpid());
#endif
    return "." + std::to_string(pid) + "-" + std::to_string(++tempCounter) + ".tmp";
}

// ---- the reply's JSON ----------------------------------------------------------------------

std::string dump(json_object* o) {
    std::string s =
        json_object_to_json_string_ext(o, JSON_C_TO_STRING_PLAIN | JSON_C_TO_STRING_NOSLASHESCAPE);
    json_object_put(o);
    return s;
}

json_object* str(const std::string& s) {
    return json_object_new_string_len(s.data(), static_cast<int>(s.size()));
}

// { ok: true, reply }
std::string wrap(json_object* reply) {
    json_object* o = json_object_new_object();
    json_object_object_add(o, "ok", json_object_new_boolean(true));
    json_object_object_add(o, "reply", reply);
    return dump(o);
}

// { ok: false, error: { code, message } }: the host couldn't do it
std::string failure(const char* code, const std::string& message) {
    json_object* o = json_object_new_object();
    json_object* e = json_object_new_object();
    json_object_object_add(e, "code", json_object_new_string(code));
    json_object_object_add(e, "message", str(message));
    json_object_object_add(o, "ok", json_object_new_boolean(false));
    json_object_object_add(o, "error", e);
    return dump(o);
}

json_object* answer(bool ok) {
    json_object* r = json_object_new_object();
    json_object_object_add(r, "ok", json_object_new_boolean(ok));
    return r;
}

// { ok: false, code, ...: the text or null }
json_object* refusal(const char* code, const char* field = nullptr,
                     const std::string* text = nullptr, bool nullText = false) {
    json_object* r = answer(false);
    json_object_object_add(r, "code", json_object_new_string(code));
    if (field) json_object_object_add(r, field, nullText ? nullptr : str(*text));
    return r;
}

json_object* invalid(const std::string& message) {
    json_object* r = refusal("invalid");
    json_object_object_add(r, "message", str(message));
    return r;
}

std::string field(json_object* o, const char* k, bool* had = nullptr) {
    json_object* v = nullptr;
    if (!json_object_object_get_ex(o, k, &v) || json_object_get_type(v) != json_type_string)
        return {};
    if (had) *had = true;
    return std::string(json_object_get_string(v),
                       static_cast<size_t>(json_object_get_string_len(v)));
}

// `expect`: a revision (>= 1), or null (0 here); false when it's neither
bool expectOf(json_object* o, int64_t& expect) {
    json_object* v = nullptr;
    if (!json_object_object_get_ex(o, "expect", &v)) return false;
    if (v == nullptr) {
        expect = 0;
        return true;
    }
    if (json_object_get_type(v) != json_type_int) return false;
    expect = json_object_get_int64(v);
    return expect >= 1 && expect <= (int64_t(1) << 53);
}

} // namespace

// ---- the lock --------------------------------------------------------------------------------

Lock::Lock(const std::string& dir, int waitMs) {
    std::error_code ec;
    fs::create_directories(u8(dir), ec);
    const fs::path p = u8(dir) / ".lock";
    const auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(waitMs);
#ifdef _WIN32
    for (;;) {
        // No sharing: a second open of it, in any process, fails until this handle is closed
        HANDLE h = CreateFileW(p.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_ALWAYS,
                               FILE_ATTRIBUTE_NORMAL, nullptr);
        if (h != INVALID_HANDLE_VALUE) {
            handle_ = reinterpret_cast<intptr_t>(h);
            return;
        }
        DWORD e = GetLastError();
        if (e != ERROR_SHARING_VIOLATION && e != ERROR_ACCESS_DENIED) {
            error_ = "the library's lock: CreateFile failed (" + std::to_string(e) + ")";
            return;
        }
        if (std::chrono::steady_clock::now() >= until) {
            error_ = "the chain library is locked by another window";
            return;
        }
        Sleep(20);
    }
#else
    int fd = ::open(p.c_str(), O_RDWR | O_CREAT | O_CLOEXEC, 0644);
    if (fd < 0) {
        error_ = std::string("the library's lock: open: ") + std::strerror(errno);
        return;
    }
    for (;;) {
        // The open file description's lock: a second open of the file (another window, or this
        // process again) is refused until this one is closed
        if (flock(fd, LOCK_EX | LOCK_NB) == 0) {
            handle_ = fd;
            return;
        }
        if (errno != EWOULDBLOCK && errno != EINTR) {
            error_ = std::string("the library's lock: flock: ") + std::strerror(errno);
            ::close(fd);
            return;
        }
        if (std::chrono::steady_clock::now() >= until) {
            error_ = "the chain library is locked by another window";
            ::close(fd);
            return;
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
#endif
}

Lock::~Lock() {
    if (handle_ == -1) return;
#ifdef _WIN32
    CloseHandle(reinterpret_cast<HANDLE>(handle_));
#else
    flock(static_cast<int>(handle_), LOCK_UN);
    ::close(static_cast<int>(handle_));
#endif
}

// ---- the file --------------------------------------------------------------------------------

bool header(const std::string& text, int64_t& revision, std::string& id) {
    json_tokener* tok = json_tokener_new();
    if (!tok) return false;
    json_object* o = json_tokener_parse_ex(tok, text.c_str(), static_cast<int>(text.size()));
    bool ok =
        o && json_tokener_get_error(tok) == json_tokener_success &&
        text.find_first_not_of(" \t\r\n", json_tokener_get_parse_end(tok)) == std::string::npos &&
        json_object_get_type(o) == json_type_object;
    json_tokener_free(tok);
    json_object *v = nullptr, *chain = nullptr, *uses = nullptr;
    ok = ok && field(o, "tool") == kTool;
    ok = ok && json_object_object_get_ex(o, "version", &v) &&
         json_object_get_type(v) == json_type_int && json_object_get_int64(v) == 1;
    ok = ok && json_object_object_get_ex(o, "revision", &v) &&
         json_object_get_type(v) == json_type_int && json_object_get_int64(v) >= 1;
    if (ok) revision = json_object_get_int64(v);
    ok = ok && json_object_object_get_ex(o, "uses", &uses) &&
         json_object_get_type(uses) == json_type_array;
    ok = ok && json_object_object_get_ex(o, "chain", &chain) &&
         json_object_get_type(chain) == json_type_object;
    bool hadId = false;
    if (ok) id = field(chain, "id", &hadId);
    ok = ok && hadId;
    if (o) json_object_put(o);
    return ok;
}

bool writeWhole(const std::string& file, const std::string& bytes, std::string& error) {
    const fs::path target = u8(file);
    fs::path temp = target;
    temp += tempSuffix();
    const size_t half = bytes.size() / 2;
#ifdef _WIN32
    HANDLE f = CreateFileW(temp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                           FILE_ATTRIBUTE_NORMAL, nullptr);
    if (f == INVALID_HANDLE_VALUE) {
        error = "CreateFile failed (" + std::to_string(GetLastError()) + ")";
        return false;
    }
    auto put = [&](size_t from, size_t to) {
        while (from < to) {
            DWORD chunk = static_cast<DWORD>(std::min<size_t>(to - from, 1 << 20)), done = 0;
            if (!WriteFile(f, bytes.data() + from, chunk, &done, nullptr) || done == 0)
                return false;
            from += done;
        }
        return true;
    };
    bool ok = put(0, half) && FlushFileBuffers(f);
    if (ok) testPause();
    ok = ok && put(half, bytes.size()) && FlushFileBuffers(f);
    if (!ok) error = "WriteFile failed (" + std::to_string(GetLastError()) + ")";
    CloseHandle(f);
    if (ok) {
        // A reader that doesn't share deleting (an editor, a virus scanner) makes the replace fail
        // for a moment
        ok = false;
        for (int attempt = 0; attempt < 10 && !ok; ++attempt) {
            if (MoveFileExW(temp.c_str(), target.c_str(),
                            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
                ok = true;
                break;
            }
            DWORD e = GetLastError();
            error = "MoveFileEx failed (" + std::to_string(e) + ")";
            if (e != ERROR_ACCESS_DENIED && e != ERROR_SHARING_VIOLATION) break;
            Sleep(20);
        }
    }
    if (!ok) DeleteFileW(temp.c_str());
    return ok;
#else
    int fd = ::open(temp.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0644);
    if (fd < 0) {
        error = std::string("open: ") + std::strerror(errno);
        return false;
    }
    auto put = [&](size_t from, size_t to) {
        while (from < to) {
            ssize_t n = ::write(fd, bytes.data() + from, to - from);
            if (n < 0 && errno == EINTR) continue;
            if (n <= 0) return false;
            from += static_cast<size_t>(n);
        }
        return true;
    };
    bool ok = put(0, half) && ::fsync(fd) == 0;
    if (ok) testPause();
    ok = ok && put(half, bytes.size()) && ::fsync(fd) == 0;
    if (!ok) error = std::string("write: ") + std::strerror(errno);
    ::close(fd);
    // rename() replaces the target at once: a reader has the old file or the new one
    if (ok && ::rename(temp.c_str(), target.c_str()) != 0) {
        error = std::string("rename: ") + std::strerror(errno);
        ok = false;
    }
    if (!ok) {
        ::unlink(temp.c_str());
        return false;
    }
    // The rename itself on the disk: the folder flushed
    int dfd = ::open(target.parent_path().c_str(), O_RDONLY | O_CLOEXEC);
    if (dfd >= 0) {
        ::fsync(dfd);
        ::close(dfd);
    }
    return true;
#endif
}

// ---- the operations --------------------------------------------------------------------------

std::string run(const std::string& dir, const std::string& requestJson) {
    if (dir.empty()) return failure("unavailable", "this host has no library folder");
    json_object* in = json_tokener_parse(requestJson.c_str());
    if (!in || json_object_get_type(in) != json_type_object) {
        if (in) json_object_put(in);
        return failure("bad-command", "a library operation is { action, ... }");
    }
    struct Put {
        json_object* o;
        ~Put() { json_object_put(o); }
    } hold{in};
    const std::string action = field(in, "action");
    const fs::path root = u8(dir);
    const fs::path chains = root / kChains, removed = root / kRemoved;
    std::error_code ec;
    auto chainPath = [&](const std::string& id) { return chains / u8(id + ".json"); };
    // The file's text, and whether there is one; nullopt-like `failed` when it can't be read
    auto current = [&](const fs::path& p, std::string& text, bool& there) {
        Read r = readFile(p, text);
        there = r == Read::Ok;
        return r != Read::Failed;
    };

    if (action == "open") {
        Lock lock(dir);
        if (!lock.held()) return failure("busy", lock.error());
        int swept = 0;
        for (const fs::path& d : {chains, removed})
            for (const std::string& n : names(d))
                if (endsWith(n, ".tmp") && fs::remove(d / u8(n), ec)) ++swept;
        json_object* r = answer(true);
        json_object_object_add(r, "swept", json_object_new_int(swept));
        return wrap(r);
    }
    if (action == "list" || action == "listRemoved") {
        const bool live = action == "list";
        json_object* arr = json_object_new_array();
        for (const std::string& n : names(live ? chains : removed)) {
            const std::string id = live ? chainId(n) : removedId(n);
            if (id.empty()) continue;
            std::string text;
            if (readFile((live ? chains : removed) / u8(n), text) != Read::Ok) continue;
            json_object* e = json_object_new_object();
            json_object_object_add(e, live ? "id" : "name", str(live ? id : n));
            json_object_object_add(e, "text", str(text));
            json_object_array_add(arr, e);
        }
        json_object* r = answer(true);
        json_object_object_add(r, live ? "chains" : "removed", arr);
        return wrap(r);
    }
    if (action == "read") {
        const std::string id = field(in, "id");
        if (!idOk(id)) return failure("bad-command", "a library read names a chain id");
        std::string text;
        bool there = false;
        if (!current(chainPath(id), text, there))
            return failure("io", "the chain's file can't be read");
        json_object* r = answer(true);
        json_object_object_add(r, "text", there ? str(text) : nullptr);
        return wrap(r);
    }
    if (action == "write") {
        const std::string id = field(in, "id");
        bool hadText = false;
        const std::string text = field(in, "text", &hadText);
        int64_t expect = 0;
        if (!idOk(id) || !hadText || !expectOf(in, expect))
            return failure("bad-command", "a library write is { id, text, expect }");
        int64_t revision = 0;
        std::string textId;
        if (!header(text, revision, textId) || textId != id || revision != expect + 1)
            return wrap(invalid("a write of " + id + " at revision " + std::to_string(expect) +
                                " makes revision " + std::to_string(expect + 1) + " of it"));
        fs::create_directories(chains, ec);
        Lock lock(dir);
        if (!lock.held()) return failure("busy", lock.error());
        std::string now;
        bool there = false;
        if (!current(chainPath(id), now, there))
            return failure("io", "the chain's file can't be read");
        int64_t nowRevision = 0;
        std::string nowId;
        // A file that isn't a library file, or holds another chain, is never written over
        if (there && (!header(now, nowRevision, nowId) || nowId != id))
            return wrap(refusal("unreadable", "current", &now));
        if ((there ? nowRevision : 0) != expect)
            return wrap(refusal("changed", "current", &now, !there));
        std::string error;
        if (!writeWhole(u8s(chainPath(id)), text, error)) return failure("io", error);
        json_object* r = answer(true);
        json_object_object_add(r, "revision", json_object_new_int64(revision));
        return wrap(r);
    }
    if (action == "remove") {
        const std::string id = field(in, "id"), stamp = field(in, "stamp");
        int64_t expect = 0;
        if (!idOk(id) || !stampOk(stamp) || !expectOf(in, expect))
            return failure("bad-command", "a library remove is { id, expect, stamp }");
        const std::string to = id + "." + stamp + ".json";
        Lock lock(dir);
        if (!lock.held()) return failure("busy", lock.error());
        std::string now;
        bool there = false;
        if (!current(chainPath(id), now, there))
            return failure("io", "the chain's file can't be read");
        int64_t nowRevision = 0;
        std::string nowId;
        const bool readable = there && header(now, nowRevision, nowId) && nowId == id;
        // A file that can't be read is removed with no revision (null)
        if (!there || (readable ? nowRevision != expect : expect != 0))
            return wrap(refusal("changed", "current", &now, !there));
        if (fs::exists(removed / u8(to), ec)) return wrap(invalid(to + " is there already"));
        fs::create_directories(removed, ec);
        std::string error;
        if (!moveFile(chainPath(id), removed / u8(to), error)) return failure("io", error);
        json_object* r = answer(true);
        json_object_object_add(r, "name", str(to));
        return wrap(r);
    }
    if (action == "restore" || action == "deleteRemoved") {
        const std::string name = field(in, "name");
        const std::string id = removedId(name);
        if (id.empty()) return failure("bad-command", "a removed chain's file name");
        Lock lock(dir);
        if (!lock.held()) return failure("busy", lock.error());
        if (action == "deleteRemoved") {
            fs::remove(removed / u8(name), ec);
            if (ec) return failure("io", ec.message());
            return wrap(answer(true));
        }
        if (!fs::exists(removed / u8(name), ec)) return wrap(refusal("missing"));
        std::string now;
        bool there = false;
        if (!current(chainPath(id), now, there))
            return failure("io", "the chain's file can't be read");
        if (there) return wrap(refusal("exists", "current", &now));
        fs::create_directories(chains, ec);
        std::string error;
        if (!moveFile(removed / u8(name), chainPath(id), error)) return failure("io", error);
        json_object* r = answer(true);
        json_object_object_add(r, "id", str(id));
        return wrap(r);
    }
    return failure("bad-command", "an unknown library action: " + action);
}

} // namespace bineye::bitsmixer::library

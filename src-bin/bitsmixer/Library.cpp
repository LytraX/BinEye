#include "Library.h"

#include "../infrastructure/AtomicFile.h"

#include <json-c/json.h>

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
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

// The test pause stops a write halfway so a window can be killed there: never in a shipped build
#if defined(BM_LIBRARY_TEST_HOOKS) && defined(NDEBUG)
#error "BM_LIBRARY_TEST_HOOKS is for test builds: a Release build can't carry it"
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

// A chain's file name: its id; "" for anything else (a temp file, a stray)
std::string chainIdOfName(const std::string& name) {
    if (!endsWith(name, ".json")) return {};
    std::string id = name.substr(0, name.size() - 5);
    return isLibraryId(id) ? id : std::string();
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

// What runs between a write's temp file and its rename: nothing, but in a test build
std::function<void()> beforeReplace(const std::atomic<bool>* cancel) {
#ifdef BM_LIBRARY_TEST_HOOKS
    // A test build's pause (BINEYE_BM_LIBRARY_WRITE_DELAY_MS), so a window can be killed while it
    // holds the lock with a whole temp file not yet renamed. It ends early when the app closes
    const char* v = std::getenv("BINEYE_BM_LIBRARY_WRITE_DELAY_MS");
    const int ms = v ? std::atoi(v) : 0;
    if (ms <= 0) return {};
    return [ms, cancel] {
        std::fprintf(stderr, "bitsmixer: library write paused for %d ms (test build)\n", ms);
        const auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(ms);
        while (std::chrono::steady_clock::now() < until && !(cancel && cancel->load()))
            std::this_thread::sleep_for(std::chrono::milliseconds(20));
    };
#else
    (void)cancel;
    return {};
#endif
}

int64_t systemNowMs() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
               std::chrono::system_clock::now().time_since_epoch())
        .count();
}

// Days since 1970-01-01 of a civil date (proleptic Gregorian)
int64_t daysFromCivil(int64_t y, unsigned m, unsigned d) {
    y -= m <= 2;
    const int64_t era = (y >= 0 ? y : y - 399) / 400;
    const unsigned yoe = static_cast<unsigned>(y - era * 400);
    const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
    const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    return era * 146097 + static_cast<int64_t>(doe) - 719468;
}

// ---- JSON as JSON.parse reads it -------------------------------------------------------------

// The deepest nesting a file may have: deeper than any definition, and far below a stack's limit
constexpr int kMaxDepth = 512;

// RFC 8259's grammar, checked before json-c reads the text: json-c, even strict, takes NaN,
// Infinity and single-quoted strings, which JSON.parse (the page's reader) refuses
class StrictJson {
public:
    explicit StrictJson(const std::string& t) : t_(t) {}
    bool whole() {
        ws();
        if (!value(0)) return false;
        ws();
        return i_ == t_.size();
    }

private:
    const std::string& t_;
    size_t i_ = 0;

    bool at(char c) const { return i_ < t_.size() && t_[i_] == c; }
    void ws() {
        while (i_ < t_.size() &&
               (t_[i_] == ' ' || t_[i_] == '\t' || t_[i_] == '\n' || t_[i_] == '\r'))
            ++i_;
    }
    bool digits() {
        const size_t from = i_;
        while (i_ < t_.size() && t_[i_] >= '0' && t_[i_] <= '9') ++i_;
        return i_ > from;
    }
    bool literal(const char* word) {
        const size_t n = std::strlen(word);
        if (t_.compare(i_, n, word) != 0) return false;
        i_ += n;
        return true;
    }
    bool string() {
        if (!at('"')) return false;
        ++i_;
        while (i_ < t_.size()) {
            const unsigned char c = static_cast<unsigned char>(t_[i_++]);
            if (c == '"') return true;
            if (c < 0x20) return false;
            if (c != '\\') continue;
            if (i_ >= t_.size()) return false;
            const char e = t_[i_++];
            if (e == 'u') {
                for (int k = 0; k < 4; ++k, ++i_)
                    if (i_ >= t_.size() || !std::isxdigit(static_cast<unsigned char>(t_[i_])))
                        return false;
            } else if (!std::strchr("\"\\/bfnrt", e) || e == 0) {
                return false;
            }
        }
        return false;
    }
    bool number() {
        if (at('-')) ++i_;
        if (at('0')) {
            ++i_;
        } else if (i_ < t_.size() && t_[i_] >= '1' && t_[i_] <= '9') {
            digits();
        } else {
            return false;
        }
        if (at('.')) {
            ++i_;
            if (!digits()) return false;
        }
        if (at('e') || at('E')) {
            ++i_;
            if (at('+') || at('-')) ++i_;
            if (!digits()) return false;
        }
        return true;
    }
    bool value(int depth) {
        if (depth > kMaxDepth || i_ >= t_.size()) return false;
        const char c = t_[i_];
        if (c == '{' || c == '[') {
            const char close = c == '{' ? '}' : ']';
            ++i_;
            ws();
            if (at(close)) {
                ++i_;
                return true;
            }
            for (;;) {
                if (c == '{') {
                    if (!string()) return false;
                    ws();
                    if (!at(':')) return false;
                    ++i_;
                    ws();
                }
                if (!value(depth + 1)) return false;
                ws();
                if (at(close)) {
                    ++i_;
                    return true;
                }
                if (!at(',')) return false;
                ++i_;
                ws();
            }
        }
        if (c == '"') return string();
        if (c == 't') return literal("true");
        if (c == 'f') return literal("false");
        if (c == 'n') return literal("null");
        return number();
    }
};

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

// The lock refused: the app is closing, or another window held it too long
std::string lockFailure(const Lock& lock) {
    return failure(lock.cancelled() ? "cancelled" : "busy", lock.error());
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

bool stringField(json_object* o, const char* k, std::string& out) {
    json_object* v = nullptr;
    if (!o || !json_object_object_get_ex(o, k, &v) || json_object_get_type(v) != json_type_string)
        return false;
    out.assign(json_object_get_string(v), static_cast<size_t>(json_object_get_string_len(v)));
    return true;
}

std::string field(json_object* o, const char* k) {
    std::string s;
    stringField(o, k, s);
    return s;
}

// `expect`: a revision token, or null ("" here); false when it's neither
bool expectOf(json_object* o, std::string& expect) {
    json_object* v = nullptr;
    if (!json_object_object_get_ex(o, "expect", &v)) return false;
    expect.clear();
    if (v == nullptr) return true;
    return stringField(o, "expect", expect) && isRevision(expect);
}

} // namespace

// ---- the rules (format/bitsmixer/library.ts's; library-cases.json) ----------------------------

bool isRevision(const std::string& s) {
    static const std::regex re("^r-[0-9a-f]{32}$");
    return s.size() == 34 && std::regex_match(s, re);
}

bool isLibraryId(const std::string& s) {
    static const std::regex re("^ch-[0-9a-f]{32}$");
    return s.size() == 35 && std::regex_match(s, re);
}

bool isChainId(const std::string& s) {
    // An op's id (op-spec.ts's OP_ID): category, family, name
    static const std::regex op("^[a-z][a-z0-9]*\\.[a-z][a-z0-9-]*\\.[a-z][a-z0-9-]*$");
    return isLibraryId(s) || (s.find('\n') == std::string::npos && std::regex_match(s, op));
}

bool stampTime(const std::string& stamp, int64_t& ms) {
    static const std::regex re(
        "^([0-9]{4})([0-9]{2})([0-9]{2})T([0-9]{2})([0-9]{2})([0-9]{2})"
        "([0-9]{3})Z$");
    std::smatch m;
    if (stamp.size() != 19 || !std::regex_match(stamp, m, re)) return false;
    const int y = std::stoi(m[1]), mo = std::stoi(m[2]), d = std::stoi(m[3]);
    const int h = std::stoi(m[4]), mi = std::stoi(m[5]), s = std::stoi(m[6]);
    const int milli = std::stoi(m[7]);
    if (y < 1970 || mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return false;
    const bool leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    static const int days[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    if (d > days[mo - 1] + (mo == 2 && leap ? 1 : 0)) return false;
    ms = ((daysFromCivil(y, static_cast<unsigned>(mo), static_cast<unsigned>(d)) * 24 + h) * 60 +
          mi) *
             60000LL +
         s * 1000LL + milli;
    return true;
}

std::string removedIdOf(const std::string& name) {
    static const std::regex re("^(ch-[0-9a-f]{32})\\.([^.]+)\\.json$");
    std::smatch m;
    int64_t ms = 0;
    if (!std::regex_match(name, m, re) || !stampTime(m[2].str(), ms)) return {};
    return m[1].str();
}

bool header(const std::string& text, std::string& revision, std::string& id) {
    // 1. one JSON value, by the grammar (a byte order mark isn't JSON's whitespace either)
    if (!StrictJson(text).whole()) return false;
    json_tokener* tok = json_tokener_new_ex(kMaxDepth + 2);
    if (!tok) return false;
    json_tokener_set_flags(tok, JSON_TOKENER_STRICT);
    json_object* o = json_tokener_parse_ex(tok, text.c_str(), static_cast<int>(text.size()));
    bool ok =
        o && json_tokener_get_error(tok) == json_tokener_success &&
        text.find_first_not_of(" \t\r\n", json_tokener_get_parse_end(tok)) == std::string::npos &&
        json_object_get_type(o) == json_type_object;
    json_tokener_free(tok);
    json_object *v = nullptr, *chain = nullptr, *uses = nullptr;
    // 2. this tool
    ok = ok && field(o, "tool") == kTool;
    // 3. version 1, as a number (1.0 too)
    ok = ok && json_object_object_get_ex(o, "version", &v) &&
         ((json_object_get_type(v) == json_type_int && json_object_get_int64(v) == 1) ||
          (json_object_get_type(v) == json_type_double && json_object_get_double(v) == 1.0));
    // 4. uses, and the chain an object
    ok = ok && json_object_object_get_ex(o, "uses", &uses) &&
         json_object_get_type(uses) == json_type_array;
    ok = ok && json_object_object_get_ex(o, "chain", &chain) &&
         json_object_get_type(chain) == json_type_object;
    // 5. a revision token
    ok = ok && stringField(o, "revision", revision) && isRevision(revision);
    // 6. a chain id
    ok = ok && stringField(chain, "id", id) && isChainId(id);
    if (o) json_object_put(o);
    return ok;
}

// ---- the lock --------------------------------------------------------------------------------

Lock::Lock(const std::string& dir, int waitMs, const std::atomic<bool>* cancel) {
    std::error_code ec;
    fs::create_directories(u8(dir), ec);
    const fs::path p = u8(dir) / ".lock";
    const auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(waitMs);
    auto giveUp = [&]() {
        if (cancel && cancel->load()) {
            cancelled_ = true;
            error_ = "the app is closing";
            return true;
        }
        if (std::chrono::steady_clock::now() >= until) {
            error_ = "the chain library is locked by another window";
            return true;
        }
        return false;
    };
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
        if (giveUp()) return;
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
        if (giveUp()) {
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

// ---- the operations --------------------------------------------------------------------------

std::string run(const std::string& dir, const std::string& requestJson,
                const std::atomic<bool>* cancel, int64_t nowMs) {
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
    // The file's text, and whether there is one; false when it can't be read
    auto current = [&](const fs::path& p, std::string& text, bool& there) {
        Read r = readFile(p, text);
        there = r == Read::Ok;
        return r != Read::Failed;
    };
    // The current file's token for a write's check: "" with `readable` false when it can't be
    // read, or holds another chain than its name's
    auto tokenOf = [&](const std::string& text, const std::string& id, bool& readable) {
        std::string revision, textId;
        readable = header(text, revision, textId) && textId == id;
        return readable ? revision : std::string();
    };

    if (action == "open") {
        Lock lock(dir, kLockWaitMs, cancel);
        if (!lock.held()) return lockFailure(lock);
        int swept = 0;
        for (const fs::path& d : {chains, removed})
            for (const std::string& n : names(d))
                if (endsWith(n, ".tmp") && fs::remove(d / u8(n), ec)) ++swept;
        json_object* r = answer(true);
        json_object_object_add(r, "swept", json_object_new_int(swept));
        // A move here is a rename: a chain is never left in both folders, so nothing to repair
        json_object_object_add(r, "repaired", json_object_new_int(0));
        return wrap(r);
    }
    if (action == "list" || action == "listRemoved") {
        const bool live = action == "list";
        json_object* arr = json_object_new_array();
        for (const std::string& n : names(live ? chains : removed)) {
            const std::string id = live ? chainIdOfName(n) : removedIdOf(n);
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
        if (!isLibraryId(id)) return failure("bad-command", "a library read names a chain id");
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
        std::string text, expect;
        if (!isLibraryId(id) || !stringField(in, "text", text) || !expectOf(in, expect))
            return failure("bad-command", "a library write is { id, text, expect }");
        std::string revision, textId;
        if (!header(text, revision, textId) || textId != id)
            return wrap(invalid("the text isn't a library file of " + id));
        if (revision == expect) return wrap(invalid("a write makes a revision token of its own"));
        fs::create_directories(chains, ec);
        Lock lock(dir, kLockWaitMs, cancel);
        if (!lock.held()) return lockFailure(lock);
        std::string now;
        bool there = false, readable = false;
        if (!current(chainPath(id), now, there))
            return failure("io", "the chain's file can't be read");
        const std::string token = there ? tokenOf(now, id, readable) : std::string();
        // A file that isn't a library file, or holds another chain, is never written over
        if (there && !readable) return wrap(refusal("unreadable", "current", &now));
        if (token != expect) return wrap(refusal("changed", "current", &now, !there));
        std::string error;
        if (!AtomicFile::write(chainPath(id), text, &error, beforeReplace(cancel)))
            return failure("io", error);
        json_object* r = answer(true);
        json_object_object_add(r, "revision", str(revision));
        return wrap(r);
    }
    if (action == "remove") {
        const std::string id = field(in, "id"), stamp = field(in, "stamp");
        std::string expect;
        int64_t ms = 0;
        if (!isLibraryId(id) || !stampTime(stamp, ms) || !expectOf(in, expect))
            return failure("bad-command", "a library remove is { id, expect, stamp }");
        const std::string to = id + "." + stamp + ".json";
        Lock lock(dir, kLockWaitMs, cancel);
        if (!lock.held()) return lockFailure(lock);
        std::string now;
        bool there = false, readable = false;
        if (!current(chainPath(id), now, there))
            return failure("io", "the chain's file can't be read");
        const std::string token = there ? tokenOf(now, id, readable) : std::string();
        // A file that can't be read is removed with no revision (null)
        if (!there || (readable ? token != expect : !expect.empty()))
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
        const std::string id = removedIdOf(name);
        if (id.empty()) return failure("bad-command", "a removed chain's file name");
        if (action == "deleteRemoved") {
            // Its 30 days by this host's own clock, whoever asks
            int64_t at = 0;
            stampTime(name.substr(id.size() + 1, 19), at);
            if ((nowMs < 0 ? systemNowMs() : nowMs) - at < kRemovedMs)
                return wrap(refusal("young"));
        }
        Lock lock(dir, kLockWaitMs, cancel);
        if (!lock.held()) return lockFailure(lock);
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

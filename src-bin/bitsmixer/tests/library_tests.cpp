// The chain library (Library.h): the shared cases of library-cases.json (the same rules as the
// page's TypeScript); the lock (Windows' sharing mode, POSIX's flock) refuses a second holder until
// the first lets go, and its wait ends when the app closes; a write is whole (AtomicFile: a temp
// file of a random name renamed over the old one, nothing left of a failed one, old leftovers
// swept); a file that isn't UTF-8 reads as the empty text; a write names the revision token it
// read, and two writers of one chain get one success and one "changed", as does a write after the
// chain was removed and added again; a removed chain is deleted only after its 30 days; Removed and
// Restore move the file. Two locks in one process are two open file descriptions, so they stand for
// two BinEye windows. Built on request (`cmake --build <dir> --target bm-library-tests`), run with
// the cases file's path (or none: the path it was built with): prints each check, exits 0 when all
// pass.
#include "../Library.h"
#include "../../infrastructure/AtomicFile.h"

#include <json-c/json.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <memory>
#include <string>
#include <thread>
#include <vector>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <unistd.h>
#endif

namespace fs = std::filesystem;
namespace lib = bineye::bitsmixer::library;

static int failures = 0;
static int checks = 0;

static void check(bool ok, const std::string& what) {
    ++checks;
    if (!ok) ++failures;
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what.c_str());
}

static std::string u8s(const fs::path& p) {
    auto s = p.u8string();
    return std::string(s.begin(), s.end());
}

// The time an hour ago as the library writes it, in UTC
static std::string anHourAgo() {
    const std::time_t at =
        std::chrono::system_clock::to_time_t(std::chrono::system_clock::now()) - 3600;
    char text[32];
    // Its result is a buffer all threads share; none is running where this is called
    std::strftime(text, sizeof text, "%Y%m%dT%H%M%S123Z", std::gmtime(&at));
    return text;
}

static std::string get(const fs::path& p) {
    std::ifstream f(p, std::ios::binary);
    return std::string((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
}

static void put(const fs::path& p, const std::string& s) {
    std::ofstream f(p, std::ios::binary | std::ios::trunc);
    f << s;
}

static std::vector<std::string> names(const fs::path& d) {
    std::vector<std::string> out;
    std::error_code ec;
    for (fs::directory_iterator it(d, ec), end; !ec && it != end; it.increment(ec))
        out.push_back(u8s(it->path().filename()));
    return out;
}

static const std::string kId1 = "ch-00000000000000000000000000000001";
static const std::string kId2 = "ch-00000000000000000000000000000002";

// A revision token the tests can name: `r-` and k in 32 hex digits
static std::string rev(int k) {
    char buf[40];
    std::snprintf(buf, sizeof buf, "r-%032x", k);
    return buf;
}

// A library file's text: the format's fields; the chain only as far as the host reads it
static std::string fileText(const std::string& id, int k, const std::string& note = "") {
    return "{\n  \"tool\": \"bitsmixer-library\",\n  \"version\": 1,\n  \"revision\": \"" + rev(k) +
           "\",\n  \"chain\": { \"id\": \"" + id + "\", \"card\": { \"name\": \"" + note +
           "\" } },\n  \"uses\": []\n}\n";
}

// An operation's request: { action, fields... }; `expect` "" is null, "-" is left out
static std::string request(const std::string& action, const std::string& id = "",
                           const std::string* text = nullptr, const std::string& expect = "-",
                           const std::string& stamp = "", const std::string& name = "") {
    json_object* o = json_object_new_object();
    json_object_object_add(o, "action", json_object_new_string(action.c_str()));
    if (!id.empty()) json_object_object_add(o, "id", json_object_new_string(id.c_str()));
    if (text)
        json_object_object_add(o, "text",
                               json_object_new_string_len(text->data(), (int)text->size()));
    if (expect != "-")
        json_object_object_add(o, "expect",
                               expect.empty() ? nullptr : json_object_new_string(expect.c_str()));
    if (!stamp.empty()) json_object_object_add(o, "stamp", json_object_new_string(stamp.c_str()));
    if (!name.empty()) json_object_object_add(o, "name", json_object_new_string(name.c_str()));
    std::string s = json_object_to_json_string_ext(o, JSON_C_TO_STRING_PLAIN);
    json_object_put(o);
    return s;
}

// The reply's fields: the host's ok, the operation's ok and code, a string field
struct Reply {
    bool hostOk = false, ok = false;
    std::string code, text, revision;
    bool textNull = false;
    std::string raw;
};

static Reply parse(const std::string& json, const char* textField = "current") {
    Reply r;
    r.raw = json;
    json_object* o = json_tokener_parse(json.c_str());
    json_object *v = nullptr, *reply = nullptr;
    if (o && json_object_object_get_ex(o, "ok", &v)) r.hostOk = json_object_get_boolean(v);
    if (o && json_object_object_get_ex(o, "error", &v) && json_object_object_get_ex(v, "code", &v))
        r.code = json_object_get_string(v);
    if (o && json_object_object_get_ex(o, "reply", &reply)) {
        if (json_object_object_get_ex(reply, "ok", &v)) r.ok = json_object_get_boolean(v);
        if (json_object_object_get_ex(reply, "code", &v)) r.code = json_object_get_string(v);
        if (json_object_object_get_ex(reply, "revision", &v))
            r.revision = json_object_get_string(v);
        if (json_object_object_get_ex(reply, textField, &v)) {
            r.textNull = v == nullptr;
            if (v) r.text = json_object_get_string(v);
        }
    }
    if (o) json_object_put(o);
    return r;
}

static Reply write(const std::string& dir, const std::string& id, const std::string& text,
                   const std::string& expect) {
    return parse(lib::run(dir, request("write", id, &text, expect)));
}

static std::string str(json_object* o, const char* k) {
    json_object* v = nullptr;
    if (!json_object_object_get_ex(o, k, &v) || json_object_get_type(v) != json_type_string)
        return {};
    return std::string(json_object_get_string(v), (size_t)json_object_get_string_len(v));
}

// ---- library-cases.json, the rules both languages run ---------------------------------------

static void sharedCases(const std::string& file) {
    const std::string text = get(fs::u8path(file));
    json_object* all = json_tokener_parse(text.c_str());
    check(all != nullptr, "the shared cases read: " + file);
    if (!all) return;
    json_object* arr = nullptr;
    int n = 0, bad = 0;
    json_object_object_get_ex(all, "headers", &arr);
    for (size_t i = 0; i < json_object_array_length(arr); ++i) {
        json_object* c = json_object_array_get_idx(arr, i);
        json_object* okv = nullptr;
        json_object_object_get_ex(c, "ok", &okv);
        const bool want = json_object_get_boolean(okv);
        std::string revision, id;
        // The file's bytes: the text's UTF-8, or bytes a text can't hold, in hex
        std::string bytes = str(c, "text");
        const std::string hex = str(c, "hex");
        if (!hex.empty()) {
            bytes.clear();
            for (size_t k = 0; k + 1 < hex.size(); k += 2)
                bytes.push_back(static_cast<char>(std::stoi(hex.substr(k, 2), nullptr, 16)));
        }
        const bool got = lib::header(bytes, revision, id);
        bool same = got == want;
        if (same && want) same = revision == str(c, "revision") && id == str(c, "id");
        ++n;
        if (!same) {
            ++bad;
            std::printf("      header \"%s\": %s, wanted %s\n", str(c, "name").c_str(),
                        got ? "ok" : "refused", want ? "ok" : "refused");
        }
    }
    check(bad == 0, "headers: " + std::to_string(n) + " cases, " + std::to_string(bad) + " differ");

    auto list = [&](const char* group, const char* kind, bool want,
                    bool (*fn)(const std::string&)) {
        json_object *g = nullptr, *a = nullptr;
        json_object_object_get_ex(all, group, &g);
        json_object_object_get_ex(g, kind, &a);
        int count = 0, wrong = 0;
        for (size_t i = 0; i < json_object_array_length(a); ++i) {
            json_object* e = json_object_array_get_idx(a, i);
            const std::string s(json_object_get_string(e), (size_t)json_object_get_string_len(e));
            ++count;
            if (fn(s) != want) {
                ++wrong;
                std::printf("      %s.%s: \"%s\"\n", group, kind, s.c_str());
            }
        }
        check(wrong == 0, std::string(group) + "." + kind + ": " + std::to_string(count) +
                              " cases, " + std::to_string(wrong) + " differ");
    };
    list("revisions", "valid", true, lib::isRevision);
    list("revisions", "invalid", false, lib::isRevision);
    list("ids", "library", true, lib::isLibraryId);
    list("ids", "notLibrary", false, lib::isLibraryId);
    list("chainIds", "valid", true, lib::isChainId);
    list("chainIds", "invalid", false, lib::isChainId);

    json_object_object_get_ex(all, "stamps", &arr);
    n = bad = 0;
    for (size_t i = 0; i < json_object_array_length(arr); ++i) {
        json_object* c = json_object_array_get_idx(arr, i);
        json_object* t = nullptr;
        json_object_object_get_ex(c, "time", &t);
        int64_t ms = 0;
        const bool got = lib::stampTime(str(c, "stamp"), ms);
        const bool same = t == nullptr ? !got : got && ms == json_object_get_int64(t);
        ++n;
        if (!same) {
            ++bad;
            std::printf("      stamp \"%s\": %s\n", str(c, "stamp").c_str(),
                        got ? std::to_string(ms).c_str() : "refused");
        }
    }
    check(bad == 0, "stamps: " + std::to_string(n) + " cases, " + std::to_string(bad) + " differ");

    json_object_object_get_ex(all, "removedNames", &arr);
    n = bad = 0;
    for (size_t i = 0; i < json_object_array_length(arr); ++i) {
        json_object* c = json_object_array_get_idx(arr, i);
        const std::string want = str(c, "id"); // "" for null
        const std::string got = lib::removedIdOf(str(c, "name"));
        ++n;
        if (got != want) {
            ++bad;
            std::printf("      removed name \"%s\": \"%s\"\n", str(c, "name").c_str(), got.c_str());
        }
    }
    check(bad == 0,
          "removed names: " + std::to_string(n) + " cases, " + std::to_string(bad) + " differ");
    json_object_put(all);
}

int main(int argc, char** argv) {
#ifdef BM_LIBRARY_CASES
    std::string casesFile = argc > 1 ? argv[1] : BM_LIBRARY_CASES;
#else
    if (argc < 2) {
        std::printf("usage: bm-library-tests <library-cases.json>\n");
        return 2;
    }
    std::string casesFile = argv[1];
#endif
    const fs::path root = fs::temp_directory_path() / "bm-library-tests";
    std::error_code ec;
    fs::remove_all(root, ec);
    fs::create_directories(root);
    const std::string dir = u8s(root / "library");
    const fs::path chains = root / "library" / "chains", removed = root / "library" / "removed";

    sharedCases(casesFile);

    // ---- the lock
    {
        lib::Lock first(dir);
        check(first.held(), "the lock: the first holder has it");
        auto t0 = std::chrono::steady_clock::now();
        lib::Lock second(dir, 300);
        auto waited = std::chrono::duration_cast<std::chrono::milliseconds>(
                          std::chrono::steady_clock::now() - t0)
                          .count();
        check(!second.held(), "a second holder (another window) is refused while it's held");
        check(waited >= 250, "after waiting for it");
        std::printf("      (%s, %lld ms)\n", second.error().c_str(), (long long)waited);

        // The app closing ends a wait at once
        std::atomic<bool> cancel{false};
        std::thread closing([&] {
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
            cancel = true;
        });
        t0 = std::chrono::steady_clock::now();
        lib::Lock third(dir, lib::kLockWaitMs, &cancel);
        waited = std::chrono::duration_cast<std::chrono::milliseconds>(
                     std::chrono::steady_clock::now() - t0)
                     .count();
        closing.join();
        check(!third.held() && third.cancelled() && waited < 1000,
              "a wait ends when the app closes (cancelled), not after 30 s");
        std::printf("      (%s, %lld ms)\n", third.error().c_str(), (long long)waited);
        Reply r = parse(lib::run(dir, request("open"), &cancel));
        check(!r.hostOk && r.code == "cancelled", "an operation waiting then is cancelled");
    }
    {
        lib::Lock again(dir, 300);
        check(again.held(), "once the first lets go, the next one has it");
    }
    {
        // A writer waits for the lock and goes on when it's let go
        auto holder = std::make_unique<lib::Lock>(dir);
        std::atomic<bool> done{false};
        Reply r;
        std::thread t([&] {
            r = write(dir, kId2, fileText(kId2, 1), "");
            done = true;
        });
        std::this_thread::sleep_for(std::chrono::milliseconds(200));
        check(!done, "a write waits while another window holds the lock");
        holder.reset();
        t.join();
        check(r.ok && r.revision == rev(1), "and is written when it's let go");
        fs::remove(chains / (kId2 + ".json"), ec);
    }

    // ---- the whole write (AtomicFile, the app's storage file's too)
    {
        const fs::path p = root / "whole.json";
        put(p, "old");
        std::string error;
        int between = 0;
        check(AtomicFile::write(p, "new and longer", &error, [&] { between = get(p) == "old"; }) &&
                  get(p) == "new and longer",
              "a whole write replaces the file");
        check(between == 1, "the file is the old one until the rename");
        bool temp = false;
        for (const auto& n : names(root)) temp = temp || n.find(".tmp") != std::string::npos;
        check(!temp, "and leaves no temp file");
        fs::remove(p, ec);
        fs::create_directories(root / "target-is-a-folder" / "x");
        check(!AtomicFile::write(root / "target-is-a-folder", "y", &error),
              "a write that can't rename fails");
        temp = false;
        for (const auto& n : names(root)) temp = temp || n.find(".tmp") != std::string::npos;
        check(!temp, "and leaves no temp file");
        std::printf("      (%s)\n", error.c_str());
    }

    // ---- the temp file's name: random, so one a killed process left never blocks a write; the
    // leftovers swept once they're old
    {
        const fs::path p = root / "named.json";
        auto tempNow = [&] {
            for (const auto& n : names(root))
                if (n.rfind("named.json.", 0) == 0 && AtomicFile::isTemp(n)) return n;
            return std::string();
        };
        std::string first, second;
        check(AtomicFile::write(p, "1", nullptr, [&] { first = tempNow(); }) &&
                  AtomicFile::write(p, "2", nullptr, [&] { second = tempNow(); }),
              "two writes");
        check(!first.empty() && !second.empty() && first != second,
              "each write's temp file has a name of its own (" + first + ", " + second + ")");
#ifdef _WIN32
        const std::string pid = std::to_string(GetCurrentProcessId());
#else
        const std::string pid = std::to_string(getpid());
#endif
        // What a killed process with this id would have left under counter names
        auto counterName = [&](int k) {
            return "named.json." + pid + "-" + std::to_string(k) + ".tmp";
        };
        for (int k = 0; k < 4; ++k) put(root / counterName(k), "x");
        check(AtomicFile::write(p, "3") && get(p) == "3", "a write beside them");
        // Two left long ago, one being written now by another process, one of another target
        put(root / "named.json.1-aaaaaaaaaaaa.tmp", "");
        put(root / "named.json.2-bbbbbbbbbbbb.tmp", "");
        put(root / "other.json.3-cccccccccccc.tmp", "");
        const auto old = fs::file_time_type::clock::now() - std::chrono::hours(2);
        fs::last_write_time(root / "named.json.1-aaaaaaaaaaaa.tmp", old, ec);
        fs::last_write_time(root / "other.json.3-cccccccccccc.tmp", old, ec);
        for (int k = 0; k < 4; ++k) fs::last_write_time(root / counterName(k), old, ec);
        const size_t swept = AtomicFile::sweep(root, "named.json.");
        std::vector<std::string> left;
        for (const auto& n : names(root))
            if (AtomicFile::isTemp(n)) left.push_back(n);
        std::sort(left.begin(), left.end());
        check(swept == 5 && left == std::vector<std::string>{"named.json.2-bbbbbbbbbbbb.tmp",
                                                             "other.json.3-cccccccccccc.tmp"},
              "a sweep removes the target's old temp files, keeps a young one and another's");
        for (const auto& n : left) fs::remove(root / n, ec);
        fs::remove(p, ec);
    }

    // ---- a write and its revision token
    {
        Reply r = write(dir, kId1, fileText(kId1, 1, "first"), "");
        check(r.hostOk && r.ok && r.revision == rev(1), "a new chain: written");
        check(get(chains / (kId1 + ".json")) == fileText(kId1, 1, "first"), "the file is the text");
        r = write(dir, kId1, fileText(kId1, 2, "second"), rev(1));
        check(r.ok && r.revision == rev(2), "the next write names the token it read");
        r = write(dir, kId1, fileText(kId1, 3, "stale"), rev(1));
        check(!r.ok && r.code == "changed" && r.text == fileText(kId1, 2, "second"),
              "a stale token: changed since read, with the current text");
        check(get(chains / (kId1 + ".json")) == fileText(kId1, 2, "second"), "and nothing written");
        r = write(dir, kId1, fileText(kId1, 4, "again"), "");
        check(!r.ok && r.code == "changed", "a new chain whose id is there: changed");
        r = write(dir, kId1, fileText(kId1, 2), rev(2));
        check(r.hostOk && !r.ok && r.code == "invalid", "a text with the token it read: invalid");
        r = write(dir, kId1, fileText(kId2, 5), rev(2));
        check(!r.ok && r.code == "invalid", "a text of another chain: invalid");
        Reply bad = parse(lib::run(dir, request("write", "../x", nullptr, "")));
        check(!bad.hostOk && bad.code == "bad-command", "an id that isn't a chain's is refused");
        const std::string t = fileText(kId1, 6);
        bad = parse(lib::run(dir, request("write", kId1, &t, "r-1")));
        check(!bad.hostOk && bad.code == "bad-command", "an expect that isn't a token is refused");

        put(chains / (kId2 + ".json"), "{ broken");
        r = write(dir, kId2, fileText(kId2, 1), "");
        check(!r.ok && r.code == "unreadable" && r.text == "{ broken",
              "a file that can't be read: unreadable");
        check(get(chains / (kId2 + ".json")) == "{ broken", "and never overwritten");
        put(chains / (kId2 + ".json"), fileText(kId1, 3));
        r = write(dir, kId2, fileText(kId2, 4), rev(3));
        check(!r.ok && r.code == "unreadable", "a file holding another chain: unreadable");
        fs::remove(chains / (kId2 + ".json"), ec);
    }

    // ---- scenario 7: read, removed and added again, then the stale write is refused
    {
        const std::string id3 = "ch-00000000000000000000000000000003";
        write(dir, id3, fileText(id3, 1, "original"), "");
        const std::string readByC = rev(1);
        lib::run(dir, request("remove", id3, nullptr, rev(1), "20261129T120000000Z"));
        Reply added = write(dir, id3, fileText(id3, 2, "added again"), "");
        Reply r = write(dir, id3, fileText(id3, 3, "from C"), readByC);
        check(added.ok && !r.ok && r.code == "changed" && r.text == fileText(id3, 2, "added again"),
              "scenario 7: a stale write after a remove and a re-add is changed");
        check(get(chains / (id3 + ".json")) == fileText(id3, 2, "added again"),
              "and the chain added again stays");
        lib::run(dir, request("remove", id3, nullptr, rev(2), "20261129T120000001Z"));
    }

    // ---- two windows
    {
        // Two writers of one chain, both from one token: one is written, the other is told
        std::string at = rev(2);
        for (int round = 0; round < 20; ++round) {
            Reply a, b;
            std::thread ta([&] { a = write(dir, kId1, fileText(kId1, 100 + round * 2), at); });
            std::thread tb([&] { b = write(dir, kId1, fileText(kId1, 101 + round * 2), at); });
            ta.join();
            tb.join();
            if ((a.ok ? 1 : 0) + (b.ok ? 1 : 0) != 1 ||
                (a.ok ? b.code : a.code) != std::string("changed")) {
                check(false, "two writes to one chain: one wins, the other is changed");
                std::printf("      round %d: %s / %s\n", round, a.raw.c_str(), b.raw.c_str());
                break;
            }
            at = a.ok ? a.revision : b.revision;
            if (round == 19)
                check(true, "two writes to one chain, 20 times: one wins, the other is changed");
        }
        Reply a, b;
        std::thread ta([&] { a = write(dir, kId2, fileText(kId2, 1), ""); });
        const std::string id4 = "ch-00000000000000000000000000000004";
        std::thread tb([&] { b = write(dir, id4, fileText(id4, 1), ""); });
        ta.join();
        tb.join();
        check(a.ok && b.ok, "two windows writing two chains: both succeed");
        Reply l = parse(lib::run(dir, request("list")));
        check(l.hostOk && l.raw.find(kId2) != std::string::npos &&
                  l.raw.find(id4) != std::string::npos,
              "and both are listed");
        lib::run(dir, request("remove", id4, nullptr, rev(1), "20261129T120000002Z"));
    }

    // ---- Removed
    {
        const std::string stamp = anHourAgo();
        const std::string name = kId2 + "." + stamp + ".json";
        int64_t at = 0;
        lib::stampTime(stamp, at);
        Reply r = parse(lib::run(dir, request("remove", kId2, nullptr, rev(3), stamp)));
        check(!r.ok && r.code == "changed", "a remove at another token: changed");
        r = parse(lib::run(dir, request("remove", kId2, nullptr, rev(1), stamp)), "name");
        check(r.ok && r.text == name, "remove: moved to removed/<id>.<time>.json");
        check(!fs::exists(chains / (kId2 + ".json")) && get(removed / name) == fileText(kId2, 1),
              "the file is there, as it was");
        Reply l = parse(lib::run(dir, request("listRemoved")));
        check(l.raw.find(name) != std::string::npos, "listed as removed");
        r = parse(lib::run(dir, request("restore", "", nullptr, "-", "", name)), "id");
        check(r.ok && r.text == kId2 && get(chains / (kId2 + ".json")) == fileText(kId2, 1),
              "restore moves it back");
        lib::run(dir, request("remove", kId2, nullptr, rev(1), stamp));
        write(dir, kId2, fileText(kId2, 7, "new"), "");
        r = parse(lib::run(dir, request("restore", "", nullptr, "-", "", name)));
        check(!r.ok && r.code == "exists" && r.text == fileText(kId2, 7, "new"),
              "restore while the library has the chain again: exists");
        // 30 days by the host's clock
        const int64_t day30 = at + lib::kRemovedMs;
        r = parse(lib::run(dir, request("deleteRemoved", "", nullptr, "-", "", name), nullptr,
                           day30 - 1));
        check(!r.ok && r.code == "young" && fs::exists(removed / name),
              "a removed chain 1 ms short of 30 days is kept (young)");
        r = parse(lib::run(dir, request("deleteRemoved", "", nullptr, "-", "", name)));
        check(!r.ok && r.code == "young", "and by the system clock, it's young today");
        r = parse(
            lib::run(dir, request("deleteRemoved", "", nullptr, "-", "", name), nullptr, day30));
        check(r.ok && !fs::exists(removed / name), "at 30 days it's deleted");
        r = parse(lib::run(dir, request("restore", "", nullptr, "-", "", name)));
        check(!r.ok && r.code == "missing", "restore of one gone: missing");
        r = parse(lib::run(dir, request("deleteRemoved", "", nullptr, "-", "", "../.lock")));
        check(!r.hostOk && r.code == "bad-command", "delete takes only a removed file's name");
        r = parse(lib::run(dir, request("deleteRemoved", "", nullptr, "-", "",
                                        kId2 + ".99999999T999999999Z.json")));
        check(!r.hostOk && r.code == "bad-command", "nor one whose time isn't a time");
    }

    // ---- a file that isn't UTF-8 reads as the empty text, as the page's hosts read it
    {
        // An overlong "/" (C0 AF)
        put(chains / (kId2 + ".json"), std::string("{\"tool\":\"\xC0\xAF\"}"));
        Reply r = parse(lib::run(dir, request("read", kId2)), "text");
        check(r.ok && !r.textNull && r.text.empty(), "a read of a file that isn't UTF-8: \"\"");
        r = parse(lib::run(dir, request("list")));
        check(r.ok && r.raw.find("\"id\":\"" + kId2 + "\",\"text\":\"\"") != std::string::npos,
              "a list holds it with the empty text");
        const std::string text = fileText(kId2, 7);
        r = write(dir, kId2, text, rev(6));
        check(!r.ok && r.code == "unreadable" && r.text.empty(),
              "a write over it: unreadable, never overwritten");
        fs::remove(chains / (kId2 + ".json"), ec);
    }

    // ---- a writer killed mid-write: the old file, and its temp file gone at the next open
    {
        const std::string before = get(chains / (kId1 + ".json"));
        put(chains / (kId1 + ".json.4242-1.tmp"), before.substr(0, before.size() / 2));
        put(removed / "x.tmp", "");
        Reply r = parse(lib::run(dir, request("list")));
        check(r.raw.find(".tmp") == std::string::npos, "a list shows no temp file");
        r = parse(lib::run(dir, request("open")));
        check(r.ok && r.raw.find("\"swept\":2") != std::string::npos, "open removes them");
        bool left = false;
        for (const auto& n : names(chains)) left = left || n.find(".tmp") != std::string::npos;
        check(!left && get(chains / (kId1 + ".json")) == before,
              "no partial file left, the old one intact");
    }

    fs::remove_all(root, ec);
    std::printf("%d checks, %d failed\n", checks, failures);
    return failures ? 1 : 0;
}

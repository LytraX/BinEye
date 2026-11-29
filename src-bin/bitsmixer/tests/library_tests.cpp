// The chain library (Library.h): the lock (Windows' sharing mode, POSIX's flock) refuses a second
// holder until the first lets go; a write is whole (a temp file renamed over the old one, nothing
// left of a failed or killed one after the next open); a write names the revision it read, and two
// writers of one chain get one success and one "changed"; Removed and Restore move the file. Two
// locks in one process are two open file descriptions, so they stand for two BinEye windows.
// Built on request (`cmake --build <dir> --target bm-library-tests`), run with no arguments:
// prints each check, exits 0 when all pass.
#include "../Library.h"

#include <json-c/json.h>

#include <atomic>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <memory>
#include <string>
#include <thread>
#include <vector>

namespace fs = std::filesystem;
namespace lib = bineye::bitsmixer::library;

static int failures = 0;
static int checks = 0;

static void check(bool ok, const char* what) {
    ++checks;
    if (!ok) ++failures;
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what);
}

static std::string u8s(const fs::path& p) {
    auto s = p.u8string();
    return std::string(s.begin(), s.end());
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

// A library file's text: the format's fields; the chain only as far as the host reads it
static std::string fileText(const std::string& id, int revision, const std::string& note = "") {
    return "{\n  \"tool\": \"bitsmixer-library\",\n  \"version\": 1,\n  \"revision\": " +
           std::to_string(revision) + ",\n  \"chain\": { \"id\": \"" + id +
           "\", \"card\": { \"name\": \"" + note + "\" } },\n  \"uses\": []\n}\n";
}

// An operation's request: { action, fields... } with a text escaped as JSON
static std::string request(const std::string& action, const std::string& id = "",
                           const std::string* text = nullptr, long long expect = -1,
                           const std::string& stamp = "", const std::string& name = "") {
    json_object* o = json_object_new_object();
    json_object_object_add(o, "action", json_object_new_string(action.c_str()));
    if (!id.empty()) json_object_object_add(o, "id", json_object_new_string(id.c_str()));
    if (text)
        json_object_object_add(o, "text",
                               json_object_new_string_len(text->data(), (int)text->size()));
    if (expect >= 0)
        json_object_object_add(o, "expect", expect == 0 ? nullptr : json_object_new_int64(expect));
    if (!stamp.empty()) json_object_object_add(o, "stamp", json_object_new_string(stamp.c_str()));
    if (!name.empty()) json_object_object_add(o, "name", json_object_new_string(name.c_str()));
    std::string s = json_object_to_json_string_ext(o, JSON_C_TO_STRING_PLAIN);
    json_object_put(o);
    return s;
}

// The reply's fields: the host's ok, the operation's ok and code, a string field
struct Reply {
    bool hostOk = false, ok = false;
    std::string code, text;
    bool textNull = false;
    long long revision = 0;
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
        if (json_object_object_get_ex(reply, "revision", &v)) r.revision = json_object_get_int64(v);
        if (json_object_object_get_ex(reply, textField, &v)) {
            r.textNull = v == nullptr;
            if (v) r.text = json_object_get_string(v);
        }
    }
    if (o) json_object_put(o);
    return r;
}

static Reply write(const std::string& dir, const std::string& id, const std::string& text,
                   long long expect) {
    return parse(lib::run(dir, request("write", id, &text, expect)));
}

int main() {
    const fs::path root = fs::temp_directory_path() / "bm-library-tests";
    std::error_code ec;
    fs::remove_all(root, ec);
    fs::create_directories(root);
    const std::string dir = u8s(root / "library");
    const fs::path chains = root / "library" / "chains", removed = root / "library" / "removed";

    // ---- the header
    {
        int64_t revision = 0;
        std::string id;
        check(lib::header(fileText(kId1, 7), revision, id) && revision == 7 && id == kId1,
              "a library file's header: its revision and its chain's id");
        check(!lib::header("{\"tool\":\"bitsmixer-library\",\"version\":2,\"revision\":1,"
                           "\"chain\":{\"id\":\"x\"},\"uses\":[]}",
                           revision, id),
              "a newer version is not this host's to write over");
        check(!lib::header("{\"tool\":\"bitsmixer-library\",\"version\":1,\"revision\":0,"
                           "\"chain\":{\"id\":\"x\"},\"uses\":[]}",
                           revision, id),
              "revision 0 is no revision");
        check(!lib::header("{ \"tool\": \"bitsm", revision, id), "a cut file is not a header");
        check(!lib::header(fileText(kId1, 1) + "x", revision, id), "nor one with bytes after it");
    }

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
            r = write(dir, kId2, fileText(kId2, 1), 0);
            done = true;
        });
        std::this_thread::sleep_for(std::chrono::milliseconds(200));
        check(!done, "a write waits while another window holds the lock");
        holder.reset();
        t.join();
        check(r.ok && r.revision == 1, "and is written when it's let go");
        fs::remove(chains / (kId2 + ".json"), ec);
    }

    // ---- the whole write
    {
        const fs::path p = root / "whole.json";
        put(p, "old");
        std::string error;
        check(lib::writeWhole(u8s(p), "new and longer", error) && get(p) == "new and longer",
              "a whole write replaces the file");
        bool temp = false;
        for (const auto& n : names(root)) temp = temp || n.find(".tmp") != std::string::npos;
        check(!temp, "and leaves no temp file");
        fs::remove(p, ec);
        fs::create_directories(root / "target-is-a-folder" / "x");
        check(!lib::writeWhole(u8s(root / "target-is-a-folder"), "y", error),
              "a write that can't rename fails");
        bool tempLeft = false;
        for (const auto& n : names(root))
            if (n.find(".tmp") != std::string::npos) tempLeft = true;
        check(!tempLeft, "and leaves no temp file");
        std::printf("      (%s)\n", error.c_str());
    }

    // ---- a write and its revision
    {
        Reply r = write(dir, kId1, fileText(kId1, 1, "first"), 0);
        check(r.hostOk && r.ok && r.revision == 1, "a new chain: written at revision 1");
        check(get(chains / (kId1 + ".json")) == fileText(kId1, 1, "first"), "the file is the text");
        r = write(dir, kId1, fileText(kId1, 2, "second"), 1);
        check(r.ok && r.revision == 2, "the next write names the revision it read");
        r = write(dir, kId1, fileText(kId1, 2, "stale"), 1);
        check(!r.ok && r.code == "changed" && r.text == fileText(kId1, 2, "second"),
              "a stale revision: changed since read, with the current text");
        check(get(chains / (kId1 + ".json")) == fileText(kId1, 2, "second"), "and nothing written");
        r = write(dir, kId1, fileText(kId1, 1, "again"), 0);
        check(!r.ok && r.code == "changed", "a new chain whose id is there: changed");
        r = write(dir, kId1, fileText(kId1, 4), 2);
        check(r.hostOk && !r.ok && r.code == "invalid",
              "a text that isn't the next revision: invalid");
        r = write(dir, kId1, fileText(kId2, 3), 2);
        check(!r.ok && r.code == "invalid", "a text of another chain: invalid");
        Reply bad = parse(lib::run(dir, request("write", "../x", nullptr, 0)));
        check(!bad.hostOk && bad.code == "bad-command", "an id that isn't a chain's is refused");

        put(chains / (kId2 + ".json"), "{ broken");
        r = write(dir, kId2, fileText(kId2, 1), 0);
        check(!r.ok && r.code == "unreadable" && r.text == "{ broken",
              "a file that can't be read: unreadable");
        check(get(chains / (kId2 + ".json")) == "{ broken", "and never overwritten");
        put(chains / (kId2 + ".json"), fileText(kId1, 3));
        r = write(dir, kId2, fileText(kId2, 4), 3);
        check(!r.ok && r.code == "unreadable", "a file holding another chain: unreadable");
        fs::remove(chains / (kId2 + ".json"), ec);
    }

    // ---- two windows
    {
        // Two writers of one chain, both at revision 2: one is written, the other is told
        for (int round = 0; round < 20; ++round) {
            const long long at = 2 + round;
            Reply a, b;
            std::thread ta([&] { a = write(dir, kId1, fileText(kId1, (int)at + 1, "a"), at); });
            std::thread tb([&] { b = write(dir, kId1, fileText(kId1, (int)at + 1, "b"), at); });
            ta.join();
            tb.join();
            if ((a.ok ? 1 : 0) + (b.ok ? 1 : 0) != 1 ||
                (a.ok ? b.code : a.code) != std::string("changed")) {
                check(false, "two writes to one chain: one wins, the other is changed");
                std::printf("      round %d: %s / %s\n", round, a.raw.c_str(), b.raw.c_str());
                break;
            }
            if (round == 19)
                check(true, "two writes to one chain, 20 times: one wins, the other is changed");
        }
        Reply a, b;
        std::thread ta([&] { a = write(dir, kId2, fileText(kId2, 1), 0); });
        const std::string id3 = "ch-00000000000000000000000000000003";
        std::thread tb([&] { b = write(dir, id3, fileText(id3, 1), 0); });
        ta.join();
        tb.join();
        check(a.ok && b.ok, "two windows writing two chains: both succeed");
        Reply l = parse(lib::run(dir, request("list")));
        check(l.hostOk && l.raw.find(kId2) != std::string::npos &&
                  l.raw.find(id3) != std::string::npos,
              "and both are listed");
        lib::run(dir, request("remove", id3, nullptr, 1, "20261129T120000000Z"));
    }

    // ---- Removed
    {
        const std::string stamp = "20261129T124651123Z";
        const std::string name = kId2 + "." + stamp + ".json";
        Reply r = parse(lib::run(dir, request("remove", kId2, nullptr, 3, stamp)));
        check(!r.ok && r.code == "changed", "a remove at another revision: changed");
        r = parse(lib::run(dir, request("remove", kId2, nullptr, 1, stamp)), "name");
        check(r.ok && r.text == name, "remove: moved to removed/<id>.<time>.json");
        check(!fs::exists(chains / (kId2 + ".json")) && get(removed / name) == fileText(kId2, 1),
              "the file is there, as it was");
        Reply l = parse(lib::run(dir, request("listRemoved")));
        check(l.raw.find(name) != std::string::npos, "listed as removed");
        r = parse(lib::run(dir, request("restore", "", nullptr, -1, "", name)), "id");
        check(r.ok && r.text == kId2 && get(chains / (kId2 + ".json")) == fileText(kId2, 1),
              "restore moves it back");
        lib::run(dir, request("remove", kId2, nullptr, 1, stamp));
        write(dir, kId2, fileText(kId2, 1, "new"), 0);
        r = parse(lib::run(dir, request("restore", "", nullptr, -1, "", name)));
        check(!r.ok && r.code == "exists" && r.text == fileText(kId2, 1, "new"),
              "restore while the library has the chain again: exists");
        r = parse(lib::run(dir, request("deleteRemoved", "", nullptr, -1, "", name)));
        check(r.ok && !fs::exists(removed / name), "a removed chain deleted");
        r = parse(lib::run(dir, request("restore", "", nullptr, -1, "", name)));
        check(!r.ok && r.code == "missing", "restore of one gone: missing");
        r = parse(lib::run(dir, request("deleteRemoved", "", nullptr, -1, "", "../.lock")));
        check(!r.hostOk && r.code == "bad-command", "delete takes only a removed file's name");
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

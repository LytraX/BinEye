// A page's start gives up what the page before it held: the host is
// driven as a page drives it. Each round opens the document's working copy and its file (`work`,
// `open`), starts the engine (a command: the engine gets the files, its own duplicates of the
// host's handles), and the next round's `page` ends that engine and closes the host's handles. The
// next round's opens must never be refused, whatever the old engine was doing when it was killed.
// Built on request (`cmake --build <dir> --target bm-page-tests`), run with no arguments (the
// test is its own engine: started with --engine, it runs the engine's main): prints each check,
// exits 0 when all pass.
#include "../EngineHost.h"
#include "../EngineMain.h"
#include "../Process.h"

#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <string>
#include <thread>

#ifdef _WIN32
#include <windows.h>
#else
#include <cerrno>
#include <csignal>
#include <unistd.h>
#endif

namespace fs = std::filesystem;
using bineye::bitsmixer::host::EngineHost;

static int failures = 0;
static int checks = 0;

static void check(bool ok, const std::string& what) {
    ++checks;
    if (!ok) ++failures;
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what.c_str());
    std::fflush(stdout);
}

static std::string u8s(const fs::path& p) {
    auto s = p.u8string();
    return std::string(s.begin(), s.end());
}

static std::string esc(const std::string& s) {
    std::string r;
    for (char c : s) {
        if (c == '\\' || c == '"') r.push_back('\\');
        r.push_back(c);
    }
    return r;
}

// One reply, waited for (every op here answers within seconds)
template <typename Call>
static std::string wait(Call call) {
    std::mutex mu;
    std::condition_variable cv;
    bool done = false;
    std::string reply;
    call([&](const std::string& r) {
        std::lock_guard<std::mutex> l(mu);
        reply = r;
        done = true;
        cv.notify_all();
    });
    std::unique_lock<std::mutex> l(mu);
    if (!cv.wait_for(l, std::chrono::seconds(30), [&] { return done; })) return "(no answer)";
    return reply;
}

static std::string docFile(const std::string& json) {
    return wait([&](EngineHost::ReplyFn fn) { EngineHost::instance().docFile(json, fn); });
}

static std::string command(const std::string& json) {
    return wait([&](EngineHost::ReplyFn fn) { EngineHost::instance().command(json, fn); });
}

// The engine's pid, from the host's info ({ running, pid, ... }); 0 when none runs
static long enginePid() {
    std::string i = EngineHost::instance().info();
    auto at = i.find("\"pid\"");
    if (at == std::string::npos) return 0;
    at = i.find_first_of("0123456789", at);
    return at == std::string::npos ? 0 : std::atol(i.c_str() + at);
}

// Whether a process still exists: running, or ended but not yet torn down (Windows: its object
// not yet signaled, so its handles may still be open) or not yet reaped (POSIX: a zombie)
static bool exists(long pid) {
#ifdef _WIN32
    HANDLE h = OpenProcess(SYNCHRONIZE, FALSE, static_cast<DWORD>(pid));
    if (!h) return false;
    bool running = WaitForSingleObject(h, 0) == WAIT_TIMEOUT;
    CloseHandle(h);
    return running;
#else
    return kill(static_cast<pid_t>(pid), 0) == 0 || errno != ESRCH;
#endif
}

static bool ok(const std::string& r) {
    return r.find("\"ok\": true") != std::string::npos ||
           r.find("\"ok\":true") != std::string::npos;
}

int main(int argc, char** argv) {
    for (int i = 1; i < argc; ++i) {
        if (std::strcmp(argv[i], "--engine") == 0) return bmEngineMain(argc, argv);
    }
    const fs::path dir =
        fs::temp_directory_path() /
        ("bm-page-tests-" +
         std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    fs::create_directories(dir / "work");
    const fs::path docPath = dir / "A.bitsmixer.bineye";
    {
        std::ofstream(docPath, std::ios::binary) << "A's bytes";
    }
    const std::string doc = "doc-0123456789abcdef0123456789abcdef";
    const std::string path = u8s(docPath);

    auto& host = EngineHost::instance();
    bineye::bitsmixer::host::HostConfig cfg;
    cfg.budget = 4ull << 30;
    cfg.test = true; // the alloc frame (a large engine)
    cfg.spillRoot = u8s(dir / "spill");
    host.configure(cfg);
    // A run that was killed while it took a file's bytes leaves them, and the next start removes
    // them
    const auto leave = [&](const std::string& name) { std::ofstream(dir / name) << "bytes"; };
    leave("added.2147483647-0123456789ab.tmp");
    leave("added.2147483647-0123456789ab.txt");
#ifdef _WIN32
    const auto own = "added." + std::to_string(GetCurrentProcessId());
#else
    const auto own = "added." + std::to_string(getpid());
#endif
    leave(own + "-0123456789ab.tmp");
    fs::last_write_time(dir / (own + "-0123456789ab.tmp"),
                        fs::file_time_type::clock::now() - std::chrono::hours(2));
    leave(own + "-ba9876543210.tmp");
    host.setWorkDir(u8s(dir / "work"));
    check(!fs::exists(dir / "added.2147483647-0123456789ab.tmp"), "a killed run's bytes go");
    check(fs::exists(dir / "added.2147483647-0123456789ab.txt"), "nothing else does");
    check(!fs::exists(dir / (own + "-0123456789ab.tmp")), "an old one of the same number does");
    check(fs::exists(dir / (own + "-ba9876543210.tmp")), "a new one, still being taken, stays");
    fs::remove(dir / (own + "-ba9876543210.tmp"));
    fs::remove(dir / "added.2147483647-0123456789ab.txt");
    host.approvePath(path);

    const std::string work =
        "{\"op\":\"work\",\"doc\":\"" + doc + "\",\"docPath\":\"" + esc(path) + "\"";
    const std::string open = "{\"op\":\"open\",\"path\":\"" + esc(path) + "\"}";

    // Show in folder: the app's own documents on this computer, and no other file
    const auto known = [](const std::string& p) {
        return ok(docFile("{\"op\":\"known\",\"path\":\"" + esc(p) + "\"}"));
    };
    check(known(u8s(dir / "W.words.bineye")), "a document not picked in this session is known");
    check(known(u8s(dir / "W.BINEYE")), "whatever its extension's case");
    check(!known(u8s(dir / "W.txt")), "another file isn't");
    check(!known(u8s(dir / "W.bineye" / "a.txt")), "nor one in a folder of that name");
#ifdef _WIN32
    check(!known("//server/share/W.bineye"), "nor a document on another computer");
#endif

    // The first page of a run: nothing held yet, so no engine to end
    check(ok(docFile("{\"op\":\"page\"}")), "the first page's start");

    // A page reloaded while its engine held no file: the engine stays, and the new page learns
    // that it runs (its pid, as the page before had it), so its start can end as a started one's
    command("{\"cmd\":\"status\"}");
    long kept = enginePid();
    check(kept > 0, "a command started the engine");
    check(ok(docFile("{\"op\":\"page\"}")), "the reloaded page's start");
    std::string info = host.info();
    check(info.find("\"running\": true") != std::string::npos ||
              info.find("\"running\":true") != std::string::npos,
          "the reloaded page is told the engine runs: " + info);
    check(enginePid() == kept, "the same engine, with its pid");
    std::string r = docFile(work + ",\"create\":true}");
    check(ok(r), "the working copy is created: " + r);

    // The page before held both files, its engine their duplicates (a command started it, and the
    // host gave it every file it holds); each reload's opens must come back
    const int rounds = 60;
    int refusedWork = 0, refusedOpen = 0, notEnded = 0;
    std::string firstRefusal;
    for (int k = 0; k < rounds; ++k) {
        std::string rw = docFile(work + "}");
        std::string ro = docFile(open);
        if (!ok(rw)) {
            ++refusedWork;
            if (firstRefusal.empty()) firstRefusal = "round " + std::to_string(k) + ", work: " + rw;
        }
        if (!ok(ro)) {
            ++refusedOpen;
            if (firstRefusal.empty()) firstRefusal = "round " + std::to_string(k) + ", open: " + ro;
        }
        // The engine starts and holds the files (status: any command starts it)
        command("{\"cmd\":\"status\"}");
        // The reload: the next page's start
        std::string rp = docFile("{\"op\":\"page\"}");
        if (rp.find("\"engineEnded\": true") == std::string::npos &&
            rp.find("\"engineEnded\":true") == std::string::npos)
            ++notEnded;
    }
    check(notEnded == 0, "every page's start ended the engine that held the files (" +
                             std::to_string(rounds - notEnded) + " of " + std::to_string(rounds) +
                             ")");
    check(refusedWork == 0, "the working copy opened again after every page's start (" +
                                std::to_string(refusedWork) + " refused)");
    check(refusedOpen == 0, "the document's file opened again after every page's start (" +
                                std::to_string(refusedOpen) + " refused)");
    if (!firstRefusal.empty()) std::printf("      first refusal: %s\n", firstRefusal.c_str());

    // The same with a large engine, killed while it's busy: 1.5 GiB taken and touched (the
    // self-test's alloc frame), the page's start while it's at it. Windows takes longer to tear a
    // large process down
    const int bigRounds = 12;
    int bigRefused = 0, bigLeft = 0;
    std::string bigFirst;
    for (int k = 0; k < bigRounds; ++k) {
        std::string rw = docFile(work + "}");
        std::string ro = docFile(open);
        if ((!ok(rw) || !ok(ro)) && bigFirst.empty())
            bigFirst = "round " + std::to_string(k) + ": " + (ok(rw) ? ro : rw);
        if (!ok(rw) || !ok(ro)) ++bigRefused;
        command("{\"cmd\":\"status\"}");
        host.sendTest("{\"test\":\"alloc\",\"bytes\":1610612736}", [](const std::string&) {});
        std::this_thread::sleep_for(std::chrono::milliseconds(150 + 60 * k));
        long old = enginePid();
        docFile("{\"op\":\"page\"}");
        // The answer comes once the old engine is gone for good, its handles with it: its channel
        // closes before a large process has closed its files
        if (old && exists(old)) ++bigLeft;
    }
    {
        std::string rw = docFile(work + "}");
        std::string ro = docFile(open);
        if ((!ok(rw) || !ok(ro)) && bigFirst.empty()) bigFirst = "last: " + (ok(rw) ? ro : rw);
        if (!ok(rw) || !ok(ro)) ++bigRefused;
    }
    check(bigRefused == 0, "a large, busy engine's files opened again after every page's start (" +
                               std::to_string(bigRefused) + " of " + std::to_string(bigRounds + 1) +
                               " refused)");
    if (!bigFirst.empty()) std::printf("      first refusal: %s\n", bigFirst.c_str());
    check(bigLeft == 0, "the page's start answered once the large engine had exited (" +
                            std::to_string(bigLeft) + " of " + std::to_string(bigRounds) +
                            " still there)");

    // A second writer is still refused: another BinEye's open of the file the host holds
    check(ok(docFile(open)), "the document's file is held");
    {
        bineye::bitsmixer::host::OpenedFile f;
        bool writable = false;
        std::string error;
        bool second = bineye::bitsmixer::host::openDocForEngine(path, false, f, writable, error);
        if (second) bineye::bitsmixer::host::closeOpened(f);
        check(!second, "another writer's open is still refused: " + error);
    }

    // A dropped or a pasted file: its bytes come in pieces, the engine reads them back, and the
    // file they were written into has no name from the end of it
    const auto left = [&] {
        size_t n = 0;
        for (const auto& entry : fs::directory_iterator(dir))
            n += entry.path().filename().string().rfind("added.", 0) == 0;
        return n;
    };
    const auto field = [](const std::string& reply, const std::string& key) {
        const auto at = reply.find("\"" + key + "\"");
        const auto from = at == std::string::npos ? at : reply.find('"', reply.find(':', at));
        return from == std::string::npos
                   ? std::string()
                   : reply.substr(from + 1, reply.find('"', from + 1) - from - 1);
    };
    const auto take = [](const std::string& rest) { return docFile("{\"op\":\"take\"," + rest); };
    std::string first = take("\"data\":\"VGhlIGZpbGXi\"}");
    std::string other = take("\"data\":\"eHh4\"}");
    check(ok(first) && ok(other) && left() == 2, "two files are taken at once: " + first);
    const std::string id = field(first, "id");
    check(ok(take("\"id\":\"" + id + "\",\"data\":\"gJlz\"}")), "the next piece goes on");
    r = take("\"id\":\"" + id + "\",\"data\":\"IGJ5dGVz\",\"last\":true}");
    check(ok(r) && r.find("18") != std::string::npos, "the last gives the file: " + r);
    check(left() == 1, "which has no name on the disk");
    const std::string file = field(r, "file");
    check(host.pathOf(file) == "" && !host.pathOf("f0"),
          "nor a path for anyone, which isn't the same as an id nobody knows");
    const std::string quick = command("{\"cmd\":\"fileQuick\",\"file\":\"" + file + "\"}");
    check(ok(quick) && quick.find("\"size\"") != std::string::npos &&
              quick.find("18") != std::string::npos,
          "the engine reads it: " + quick);
    r = take("\"id\":\"" + id + "\",\"data\":\"\"}");
    check(!ok(r), "nothing more goes into it: " + r);
    check(!ok(take("\"data\":\"no base64\"}")), "what isn't base64 is refused");
    check(ok(take("\"id\":\"" + field(other, "id") + "\",\"drop\":true}")) && left() == 0,
          "one given up leaves nothing");
    r = take("\"data\":\"\",\"last\":true}");
    check(ok(r) && left() == 0, "an empty file is a file: " + r);
    check(ok(docFile("{\"op\":\"close\",\"file\":\"" + file + "\"}")), "it closes as any other");
    r = host.giveBytes(std::string_view("a\0", 2), "b");
    const std::string given =
        command("{\"cmd\":\"fileQuick\",\"file\":\"" + field(r, "file") + "\"}");
    check(ok(r) && left() == 0 && ok(given) && given.find("\"size\":3") != std::string::npos,
          "the host's own bytes are such a file too: " + given);
    check(ok(take("\"data\":\"eHh4\"}")) && left() == 1, "one is half taken");
    check(ok(docFile("{\"op\":\"page\"}")) && left() == 0, "the next page's start gives it up");

    // Who follows the page and its documents
    int pages = 0;
    std::string savedAs;
    host.setFollowers([&] { ++pages; }, [&](const std::string& from,
                                            const std::string& to) { savedAs = from + "|" + to; });
    check(ok(docFile("{\"op\":\"page\"}")) && pages == 1, "a page's start is told");
    const std::string saved = u8s(dir / "B.bitsmixer.bineye");
    const std::string follow =
        "{\"op\":\"approvalsCopy\",\"doc\":\"" + doc + "\",\"to\":\"" + esc(saved) + "\"}";
    check(!ok(docFile(follow)) && savedAs.empty(), "a file nobody chose gets no approvals");
    host.approveSavePath(saved);
    check(ok(docFile(follow)) &&
              savedAs == host.documentOwner(doc, "") + "|" + host.documentOwner(doc, saved) &&
              host.documentOwner(doc, "") != host.documentOwner(doc, saved),
          "the one the user saved it to does: " + savedAs);
    check(host.documentOwner(doc, u8s(dir / "C.bitsmixer.bineye")).empty(),
          "and a file nobody chose is nobody's");
    host.setFollowers({}, {});

    // A file's bytes for the page: a link's only once it's allowed, a picked file's at once
    const fs::path words = dir / "keys.words.bineye";
    {
        std::ofstream(words, std::ios::binary) << "Words";
    }
    const std::string wordsPath = u8s(words);
    const auto link = [&](const std::string& op, const std::string& rest) {
        return docFile("{\"op\":\"" + op + "\",\"doc\":\"" + doc + "\"," + rest + "}");
    };
    const std::string at = "\"path\":\"" + esc(wordsPath) + "\"";
    const std::string ref =
        "\"read\":true,\"ref\":{\"name\":\"keys.words.bineye\",\"path\":{"
        "\"absolute\":\"" +
        esc(wordsPath) + "\"}}";
    r = link("resolve", ref);
    check(field(r, "state") == "awaiting-approval" && r.find("data") == std::string::npos,
          "a link that isn't allowed gives no bytes: " + r);
    check(!ok(docFile("{\"op\":\"head\",\"whole\":true," + at + "}")),
          "nor does a file nobody picked");
    check(!ok(link("linkCreated", at)), "which no link is made from either");
    host.approvePath(wordsPath);
    r = docFile("{\"op\":\"head\",\"whole\":true," + at + "}");
    check(ok(r) && field(r, "data") == "V29yZHM=", "a picked file gives its bytes: " + r);
    check(field(link("resolve", ref), "state") == "awaiting-approval",
          "looking into one allows no link to it");
    // The engine's file of the same path, a File node's, stays open beside it
    r = host.openFile(wordsPath);
    const std::string held = field(r, "file");
    check(ok(link("linkCreated", at)), "a link is made from a picked file");
    r = link("resolve", ref);
    check(field(r, "state") == "ready" && field(r, "data") == "V29yZHM=",
          "it gives its bytes: " + r);
    check(field(r, "file").empty() && !held.empty() && host.pathOf(held) == wordsPath,
          "and the engine's file of that path stays");
    {
        std::ofstream(words, std::ios::binary) << std::string("\0\xff", 2);
    }
    r = link("resolve", ref);
    check(field(r, "data") == "AP8=", "the bytes of now, whatever they are: " + r);
    fs::remove(words);
    r = link("resolve", ref);
    check(field(r, "state") == "missing" || field(r, "state") == "blocked",
          "one that's gone gives none: " + r);

    host.shutdown();
    std::error_code ec;
    fs::remove_all(dir, ec);
    std::printf("%d of %d passed\n", checks - failures, checks);
    return failures ? 1 : 0;
}

// BitsMixer: the engine process (BinEye --engine), docs/en/architecture/bitsmixer/HOST.md.
//
// One reader thread takes the host's frames and answers the synchronous ones; a completer thread
// answers window requests as they finish (the session's listener wakes it), copying each window
// into the shared region the request named, and sends status events while work goes on.
//
// Everything that comes on the channel is checked: sizes, offsets, regions, types. A bad frame
// gets an error reply and the engine goes on; only a closed channel, or a host of another
// protocol version, ends it.
#include "EngineMain.h"

#include "Channel.h"
#include "Protocol.h"

#include "engine/errors.h"
#include "engine/executor.h"
#include "core/platform.h"
#include "core/rope.h"
#include "session/session.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <atomic>
#include <cerrno>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <memory>
#include <mutex>
#include <new>
#include <string>
#include <thread>
#include <vector>

#ifdef _WIN32
#include <io.h>
#include <windows.h>
// After windows.h
#include <werapi.h>
#else
#include <fcntl.h>
#include <signal.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#endif
#ifdef __linux__
#include <sys/prctl.h>
#endif
#ifdef __APPLE__
#include <sys/event.h>
#endif

using json = nlohmann::json;
using namespace bineye::bitsmixer::proto;

namespace {

using Clock = std::chrono::steady_clock;

struct Region {
    uint8_t* ptr = nullptr;
    uint64_t size = 0;
#ifdef _WIN32
    HANDLE mapping = nullptr;
#endif
};

struct Dest {
    uint32_t region = 0;
    uint64_t offset = 0, capacity = 0;
};

[[noreturn]] void quit(int code) {
    std::fflush(stderr);
    std::_Exit(code);
}

#ifndef _WIN32
// A crash in the engine is the host's to report, not the OS's: the engine is
// BinEye itself, so on macOS every crash showed "BinEye quit unexpectedly" and wrote a crash
// report while the app went on. The fatal signals exit at once with kExitCrash; the handler does
// nothing else, as nothing else is safe there. SIGTRAP too: a trap instruction (__builtin_trap,
// libc++'s hardening) raises it on arm64.
void onFatalSignal(int) {
    _exit(kExitCrash);
}

// The handler's own stack, so a crash with no stack left (an overflow) still reaches it; per
// thread: the threads this file starts, and the evaluator's pool, through the engine's
// thread-start hook (without it, an overflow there would crash the OS's way)
void crashStack() {
    static thread_local std::vector<char> stack(64 * 1024);
    stack_t ss{};
    ss.ss_sp = stack.data();
    ss.ss_size = stack.size();
    sigaltstack(&ss, nullptr);
}

void exitOnCrash() {
    crashStack();
    // The pool's threads start in the engine library, which stays free of signal code: it calls
    // this hook first on each of them
    bineye::bitsmixer::setThreadStartHook([] { crashStack(); });
    struct sigaction sa{};
    sa.sa_handler = onFatalSignal;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = SA_ONSTACK | SA_RESETHAND;
    for (int sig : {SIGSEGV, SIGBUS, SIGILL, SIGFPE, SIGABRT, SIGTRAP})
        sigaction(sig, &sa, nullptr);
}
#endif

// Test only (the self-test's "overflow" test frame): recursion until the stack runs out, on
// whichever thread calls it. The volatile flag keeps compilers from proving it endless.
volatile bool g_recurse = true;

#if defined(_MSC_VER)
__declspec(noinline)
#else
__attribute__((noinline))
#endif
int overflowStack(int depth) {
    volatile char pad[4096];
    pad[0] = static_cast<char>(depth);
    if (!g_recurse) return pad[0];
    return overflowStack(depth + 1) + pad[1];
}

void onNewFailure() {
    // The OS limit (the job object's, RLIMIT_DATA) or the system refused memory outside the
    // budget: the host reads this exit code as a limit breach
    quit(kExitMemory);
}

bool getU64(const json& j, const char* name, uint64_t& out) {
    auto it = j.find(name);
    if (it == j.end() || !it->is_number_unsigned()) {
        if (it != j.end() && it->is_number_integer() && it->get<int64_t>() >= 0) {
            out = static_cast<uint64_t>(it->get<int64_t>());
            return true;
        }
        return false;
    }
    out = it->get<uint64_t>();
    return true;
}

json errorReply(const std::string& code, const std::string& message) {
    return json{{"ok", false}, {"error", {{"code", code}, {"message", message}}}};
}

json opErrorReply(const bineye::OpError& e) {
    return json{{"ok", false},
                {"error",
                 {{"code", "refused"},
                  {"key", e.key("")},
                  {"values", bineye::bitsmixer::Session::errorJson("", e.values())["values"]}}}};
}

const char* outcomeName(bineye::bitsmixer::Ticket::Outcome o) {
    switch (o) {
    case bineye::bitsmixer::Ticket::Outcome::Value:
        return "value";
    case bineye::bitsmixer::Ticket::Outcome::Error:
        return "error";
    case bineye::bitsmixer::Ticket::Outcome::Cancelled:
        return "cancelled";
    case bineye::bitsmixer::Ticket::Outcome::Stale:
        return "stale";
    default:
        return "pending";
    }
}

class Engine {
public:
    explicit Engine(Channel& ch) : ch_(ch) {}

    int run() {
        if (!hello()) return kExitProtocol;
        completer_ = std::thread([this] {
#ifndef _WIN32
            crashStack();
#endif
            completeLoop();
        });
        Frame f;
        bool tooLarge = false;
        while (ch_.read(f, tooLarge)) {
            if (tooLarge) {
                reply(f.header.id, errorReply("too-large", "the frame is larger than " +
                                                               std::to_string(kMaxPayload)));
                continue;
            }
            if (f.header.magic != kMagic) {
                closeHandle(f.handle);
                reply(f.header.id, errorReply("bad-frame", "the frame's magic is wrong"));
                continue;
            }
            dispatch(f);
            if (bye_) break;
        }
        // The host closed the channel or said bye: nothing more can be answered. Spill files are
        // delete-on-close or unlinked, and the next store sweeps stale folders.
        quit(bye_ ? kExitOk : kExitHostGone);
    }

private:
    bool hello() {
        Frame f;
        bool tooLarge = false;
        if (!ch_.read(f, tooLarge) || tooLarge || f.header.magic != kMagic ||
            f.header.kind != static_cast<uint16_t>(Kind::Hello)) {
            return false;
        }
        json h = json::parse(f.payload, nullptr, false);
        uint64_t protocol = 0;
        if (h.is_discarded() || !h.is_object() || !getU64(h, "protocol", protocol) ||
            protocol != kVersion) {
            reply(f.header.id,
                  errorReply("protocol", "the engine speaks protocol " + std::to_string(kVersion) +
                                             ", the host another"));
            return false;
        }
        bineye::bitsmixer::SessionConfig cfg;
        uint64_t v = 0;
        if (getU64(h, "budget", v) && v >= (16u << 20)) cfg.store.memoryBudget = v;
        if (getU64(h, "limit", v)) cfg.store.memoryLimit = v;
        if (getU64(h, "spillLimit", v)) cfg.store.spillLimit = v;
        if (getU64(h, "threads", v) && v <= 256) cfg.threads = static_cast<size_t>(v);
        if (h.contains("spillRoot") && h["spillRoot"].is_string()) {
            cfg.store.spillRoot = h["spillRoot"].get<std::string>();
        }
        test_ = h.value("test", false);
        try {
            session_ = std::make_unique<bineye::bitsmixer::Session>(cfg);
        } catch (const std::exception& e) {
            reply(f.header.id, errorReply("start", e.what()));
            return false;
        }
        session_->setListener([this] {
            std::lock_guard<std::mutex> l(wakeMu_);
            wake_ = true;
            wakeCv_.notify_one();
        });
        reply(f.header.id, json{{"ok", true},
                                {"protocol", kVersion},
                                {"pid", bineye::plat::processId()},
                                {"budget", cfg.store.memoryBudget}});
        return true;
    }

    void reply(uint64_t id, const json& j) { ch_.write(Kind::Reply, id, j.dump()); }

    static void closeHandle(intptr_t h) {
#ifndef _WIN32
        if (h >= 0) ::close(static_cast<int>(h));
#else
        (void)h;
#endif
    }

    void dispatch(Frame& f) {
        const uint64_t id = f.header.id;
        json j = json::parse(f.payload, nullptr, false);
        if (j.is_discarded() || !j.is_object()) {
            closeHandle(f.handle);
            reply(id, errorReply("bad-json", "the payload isn't a JSON object"));
            return;
        }
        try {
            switch (static_cast<Kind>(f.header.kind)) {
            case Kind::Command:
                command(id, j);
                return;
            case Kind::File:
                file(id, j, f.handle);
                return;
            case Kind::Region:
                region(id, j, f.handle);
                return;
            case Kind::Test:
                testCommand(id, j);
                return;
            case Kind::Bye:
                bye_ = true;
                return;
            default:
                closeHandle(f.handle);
                reply(id, errorReply("bad-frame",
                                     "unknown frame kind " + std::to_string(f.header.kind)));
                return;
            }
        } catch (const bineye::OpError& e) {
            reply(id, opErrorReply(e));
        } catch (const bineye::bitsmixer::doc::ContainerError& e) {
            // A document's container refused (DOCUMENT.md, "Errors"): its code is the reason
            json r = errorReply("document", e.detail());
            r["error"]["reason"] = e.code();
            reply(id, r);
        } catch (const bineye::bitsmixer::FormError& e) {
            reply(id, errorReply("bad-command", e.what()));
        } catch (const json::exception& e) {
            reply(id, errorReply("bad-command", e.what()));
        } catch (const std::exception& e) {
            reply(id, errorReply("failed", e.what()));
        }
    }

    void command(uint64_t id, const json& j) {
        auto it = j.find("cmd");
        if (it == j.end() || !it->is_string()) {
            reply(id, errorReply("bad-command", "a command is { cmd: <name> }"));
            return;
        }
        const std::string cmd = it->get<std::string>();
        if (cmd == "request") {
            request(id, j);
            return;
        }
        if (cmd == "cancel") {
            uint64_t rid = 0;
            if (!getU64(j, "rid", rid)) throw bineye::bitsmixer::FormError("cancel needs a rid");
            reply(id, json{{"ok", true}, {"found", session_->cancel(rid)}});
            return;
        }
        if (cmd == "closeFile") {
            if (!j.contains("file") || !j["file"].is_string())
                throw bineye::bitsmixer::FormError("closeFile needs a file id");
            reply(id, json{{"ok", true}, {"found", session_->removeFile(j["file"])}});
            return;
        }
        json out = session_->command(j);
        out["ok"] = true;
        reply(id, out);
    }

    // { cmd: "request", node, port?, offset, length, priority?, pin?, region, dst, cap }
    void request(uint64_t id, const json& j) {
        bineye::bitsmixer::Request rq;
        if (!j.contains("node") || !j["node"].is_string())
            throw bineye::bitsmixer::FormError("request: node");
        rq.node = j["node"].get<std::string>();
        if (j.contains("port")) {
            if (!j["port"].is_string())
                throw bineye::bitsmixer::FormError("request: port must be a string");
            rq.port = j["port"].get<std::string>();
        }
        uint64_t offset = 0, length = 0, region = 0, dst = 0, cap = 0;
        if (!getU64(j, "offset", offset) || !getU64(j, "length", length) ||
            !getU64(j, "region", region) || !getU64(j, "dst", dst) || !getU64(j, "cap", cap)) {
            throw bineye::bitsmixer::FormError(
                "request: offset, length, region, dst and cap are numbers >= 0");
        }
        if (length == 0 || length > cap)
            throw bineye::bitsmixer::FormError("request: length must be 1..cap");
        if (offset > UINT64_MAX - length)
            throw bineye::bitsmixer::FormError("request: offset + length overflows");
        Dest d;
        {
            std::lock_guard<std::mutex> l(regionsMu_);
            auto r = regions_.find(static_cast<uint32_t>(region));
            if (region > UINT32_MAX || r == regions_.end()) {
                throw bineye::bitsmixer::FormError("request: no such region");
            }
            if (dst > r->second.size || cap > r->second.size - dst) {
                throw bineye::bitsmixer::FormError(
                    "request: the destination is outside the region");
            }
            d = Dest{static_cast<uint32_t>(region), dst, cap};
        }
        if (j.contains("priority")) {
            if (!j["priority"].is_number_integer())
                throw bineye::bitsmixer::FormError("request: priority");
            rq.priority = j["priority"].get<int>();
        }
        if (j.contains("format")) {
            if (!j["format"].is_boolean())
                throw bineye::bitsmixer::FormError("request: format must be a bool");
            rq.format = j["format"].get<bool>();
        }
        if (j.contains("pin")) {
            if (!j["pin"].is_boolean())
                throw bineye::bitsmixer::FormError("request: pin must be a bool");
            rq.pin = j["pin"].get<bool>();
        }
        // A node inside a chain run per item or repeating: the item and the pass (from 1)
        for (const char* k : {"item", "pass"}) {
            if (!j.contains(k)) continue;
            if (!j[k].is_number_unsigned())
                throw bineye::bitsmixer::FormError(std::string("request: ") + k);
            (k[0] == 'i' ? rq.item : rq.pass) = j[k].get<uint64_t>();
        }
        rq.offset = offset;
        rq.length = length;
        {
            std::lock_guard<std::mutex> l(destMu_);
            if (dests_.count(id))
                throw bineye::bitsmixer::FormError("request: this id is pending already");
            dests_[id] = d;
        }
        session_->request(id, rq, id);
    }

    // { file: id, stamp } + the handle: Windows, its value in "handle" (duplicated into this
    // process by the host); POSIX, the descriptor that came with the frame
    void file(uint64_t id, const json& j, intptr_t fd) {
        if (!j.contains("file") || !j["file"].is_string() || !j.contains("stamp") ||
            !j["stamp"].is_string()) {
            closeHandle(fd);
            throw bineye::bitsmixer::FormError("file: { file, stamp }");
        }
        bineye::plat::File pf;
#ifdef _WIN32
        uint64_t hv = 0;
        if (!getU64(j, "handle", hv) || hv == 0)
            throw bineye::bitsmixer::FormError("file: no handle");
        HANDLE h = reinterpret_cast<HANDLE>(static_cast<uintptr_t>(hv));
        LARGE_INTEGER size{};
        if (GetFileType(h) != FILE_TYPE_DISK || !GetFileSizeEx(h, &size)) {
            throw bineye::bitsmixer::FormError("file: the handle isn't an open file");
        }
        pf.handle = reinterpret_cast<intptr_t>(h);
        pf.size = static_cast<uint64_t>(size.QuadPart);
#else
        struct stat st{};
        if (fd < 0 || fstat(static_cast<int>(fd), &st) != 0 || !S_ISREG(st.st_mode)) {
            closeHandle(fd);
            throw bineye::bitsmixer::FormError("file: no regular file came with the frame");
        }
        pf.handle = fd;
        pf.size = static_cast<uint64_t>(st.st_size);
#endif
        // Writable: the host opened it for a document's container. POSIX checks the
        // descriptor's own mode; on Windows a write through a read-only handle fails as an I/O
        // error, so the host's word is enough there.
        bool writable = j.value("writable", false);
#ifndef _WIN32
        if (writable && (fcntl(static_cast<int>(fd), F_GETFL) & O_ACCMODE) != O_RDWR) {
            writable = false;
        }
#endif
        // The size is the OS's for this handle, never the JSON's
        auto src = bineye::FileSource::adopt(pf);
        // A save target: a file the user chose in the save dialog, fileWrite's only kind
        const bool saveTarget = writable && j.value("saveTarget", false);
        session_->addFile(j["file"].get<std::string>(), src, j["stamp"].get<std::string>(),
                          writable, saveTarget);
        reply(id, json{{"ok", true}, {"size", pf.size}});
    }

    void region(uint64_t id, const json& j, intptr_t fd) {
        uint64_t rid = 0, size = 0;
        if (!getU64(j, "region", rid) || !getU64(j, "size", size) || rid == 0 || rid > UINT32_MAX ||
            size == 0 || size > (1ull << 32)) {
            closeHandle(fd);
            throw bineye::bitsmixer::FormError("region: { region: 1.., size: 1..4 GiB }");
        }
        Region r;
        r.size = size;
#ifdef _WIN32
        uint64_t hv = 0;
        if (!getU64(j, "handle", hv) || hv == 0)
            throw bineye::bitsmixer::FormError("region: no handle");
        HANDLE h = reinterpret_cast<HANDLE>(static_cast<uintptr_t>(hv));
        void* p = MapViewOfFile(h, FILE_MAP_WRITE, 0, 0, static_cast<SIZE_T>(size));
        if (!p) {
            // Not closed: a value that isn't a mapping may be another handle of this process
            throw bineye::bitsmixer::FormError("region: the mapping can't be mapped at that size");
        }
        r.ptr = static_cast<uint8_t*>(p);
        r.mapping = h;
#else
        struct stat st{};
        if (fd < 0 || fstat(static_cast<int>(fd), &st) != 0 ||
            static_cast<uint64_t>(st.st_size) < size) {
            closeHandle(fd);
            throw bineye::bitsmixer::FormError("region: the descriptor is smaller than the size");
        }
        void* p = mmap(nullptr, static_cast<size_t>(size), PROT_READ | PROT_WRITE, MAP_SHARED,
                       static_cast<int>(fd), 0);
        ::close(static_cast<int>(fd));
        if (p == MAP_FAILED) throw bineye::bitsmixer::FormError("region: mmap failed");
        r.ptr = static_cast<uint8_t*>(p);
#endif
        {
            std::lock_guard<std::mutex> l(regionsMu_);
            auto old = regions_.find(static_cast<uint32_t>(rid));
            if (old != regions_.end()) {
                // A region is replaced only between requests: the host sends it before any
                // request that names it. Its old mapping is left in place (a request may be
                // copying into it); it's small and lives as long as the engine.
                retired_.push_back(old->second);
            }
            regions_[static_cast<uint32_t>(rid)] = r;
        }
        reply(id, json{{"ok", true}});
    }

    void testCommand(uint64_t id, const json& j) {
        if (!test_) {
            reply(id, errorReply("refused", "test frames need a self-test engine"));
            return;
        }
        std::string what = j.value("test", "");
        if (what == "crash") {
            reply(id, json{{"ok", true}});
            std::this_thread::sleep_for(std::chrono::milliseconds(20));
            volatile int* p = nullptr;
            *p = 1; // a real crash, as a hostile file could cause
            return;
        }
        if (what == "overflow") {
            // A stack overflow on one of the evaluator's pool threads: the next slice
            // recurses as it starts. The engine must end by its own crash handler (exit 5 on
            // macOS and Linux, no OS crash report), as on its other threads.
            bineye::bitsmixer::EvaluatorHooks hooks;
            hooks.sliceStart = [](const std::vector<bineye::bitsmixer::NodeId>&) {
                (void)overflowStack(0);
            };
            session_->evaluator().setHooks(hooks);
            reply(id, json{{"ok", true}});
            return;
        }
        if (what == "alloc") {
            // Memory outside the budget, as a buggy op could take: the OS limit (or the host's
            // watchdog on macOS) must end the engine
            uint64_t bytes = 0;
            if (!getU64(j, "bytes", bytes)) throw bineye::bitsmixer::FormError("alloc: bytes");
            std::vector<std::unique_ptr<uint8_t[]>> blocks;
            const size_t block = 64u << 20;
            uint64_t got = 0;
            while (got < bytes) {
                std::unique_ptr<uint8_t[]> b(new uint8_t[block]);
                // Touched page by page, so it's committed and resident (macOS's footprint)
                for (size_t k = 0; k < block; k += 4096) b[k] = static_cast<uint8_t>(k);
                blocks.push_back(std::move(b));
                got += block;
                std::this_thread::sleep_for(std::chrono::milliseconds(1));
            }
            // Held a second, as a buggy op would hold it: macOS's limit is the host's watchdog,
            // which looks every 20 ms, and an allocation can finish between two looks
            std::this_thread::sleep_for(std::chrono::seconds(1));
            reply(id, json{{"ok", true}, {"allocated", got}});
            return;
        }
        reply(id, errorReply("bad-command", "unknown test"));
    }

    void completeLoop() {
        Clock::time_point lastStatus{};
        bool wasBusy = false;
        for (;;) {
            {
                std::unique_lock<std::mutex> l(wakeMu_);
                wakeCv_.wait_for(l, std::chrono::milliseconds(100), [this] { return wake_; });
                wake_ = false;
            }
            auto done = session_->takeCompletions();
            for (auto& c : done) complete(c);
            // Status and progress while work goes on, at most 10 a second, and once more when it
            // stops. A request that started and ended between two looks was never seen busy, but
            // a status asked meanwhile may have said running: its end is sent too
            bool busy = session_->pendingCount() > 0 || !session_->evaluator().idle();
            auto now = Clock::now();
            if ((busy && now - lastStatus >= std::chrono::milliseconds(100)) ||
                (!busy && (wasBusy || !done.empty()))) {
                json ev = session_->statusJson();
                ev["event"] = "status";
                ch_.write(Kind::Event, 0, ev.dump());
                lastStatus = now;
            }
            wasBusy = busy;
        }
    }

    void complete(bineye::bitsmixer::Completion& c) {
        Dest d;
        {
            std::lock_guard<std::mutex> l(destMu_);
            auto it = dests_.find(c.rid);
            if (it == dests_.end()) return;
            d = it->second;
            dests_.erase(it);
        }
        json r{{"ok", true},
               {"outcome", outcomeName(c.outcome)},
               {"state", bineye::bitsmixer::nodeStateName(c.status.state)}};
        if (c.outcome == bineye::bitsmixer::Ticket::Outcome::Value) {
            uint64_t n = std::min<uint64_t>(c.window.size(), d.capacity);
            try {
                uint8_t* base = nullptr;
                {
                    std::lock_guard<std::mutex> l(regionsMu_);
                    auto it = regions_.find(d.region);
                    if (it != regions_.end() && d.offset + n <= it->second.size)
                        base = it->second.ptr;
                }
                if (!base) throw std::runtime_error("the region is gone");
                c.window.read(0, static_cast<size_t>(n), base + d.offset);
                r["length"] = n;
                r["size"] = c.size;
                if (c.formats) r["formats"] = bineye::bitsmixer::Session::formatsToJson(*c.formats);
                if (!c.status.cutLimit.empty()) {
                    r["cut"] = json{{"limit", c.status.cutLimit}, {"value", c.status.cutValue}};
                }
            } catch (const bineye::OpError& e) {
                r = json{{"ok", true},
                         {"outcome", "error"},
                         {"state", "error"},
                         {"error", bineye::bitsmixer::Session::errorJson(e.key(""), e.values())}};
            } catch (const std::exception& e) {
                r = json{{"ok", true},
                         {"outcome", "error"},
                         {"state", "error"},
                         {"error", {{"key", "engine.errors.ioError"}, {"message", e.what()}}}};
            }
        } else if (c.outcome == bineye::bitsmixer::Ticket::Outcome::Error) {
            r["error"] = bineye::bitsmixer::Session::errorJson(
                c.status.errorKey, c.status.errorValues, c.status.errorNode);
        }
        // A repeating node's passes
        if (c.status.repeat.on)
            r["repeat"] = bineye::bitsmixer::Session::repeatToJson(c.status.repeat);
        if (c.status.lift.on) r["lift"] = bineye::bitsmixer::Session::liftToJson(c.status.lift);
        reply(c.rid, r);
    }

    Channel& ch_;
    std::unique_ptr<bineye::bitsmixer::Session> session_;
    bool test_ = false;
    bool bye_ = false;
    std::thread completer_;

    std::mutex wakeMu_;
    std::condition_variable wakeCv_;
    bool wake_ = false;

    std::mutex regionsMu_;
    std::map<uint32_t, Region> regions_;
    std::vector<Region> retired_;

    std::mutex destMu_;
    std::map<uint64_t, Dest> dests_;
};

#ifdef __APPLE__
// macOS has no parent-death signal: a thread waits for the host's exit
void watchHost(pid_t host) {
    std::thread([host] {
        int kq = kqueue();
        struct kevent ev;
        EV_SET(&ev, host, EVFILT_PROC, EV_ADD | EV_ONESHOT, NOTE_EXIT, 0, nullptr);
        if (kq >= 0 && kevent(kq, &ev, 1, nullptr, 0, nullptr) == 0) {
            struct kevent out;
            for (;;) {
                int n = kevent(kq, nullptr, 0, &out, 1, nullptr);
                if (n > 0) quit(kExitHostGone);
                if (n < 0 && errno != EINTR) break;
            }
        }
        // No watch (the kqueue failed, or the host's exit can't be watched): the host is gone only
        // when this process has another parent, so a failed kevent never ends a new engine while
        // the host is alive (see bmEngineMain)
        while (getppid() == host) std::this_thread::sleep_for(std::chrono::milliseconds(250));
        quit(kExitHostGone);
    }).detach();
}
#endif

} // namespace

int bmEngineMain(int argc, char** argv) {
    std::set_new_handler(onNewFailure);
    long hostPid = 0;
    int channelFd = -1;
    for (int i = 1; i + 1 < argc; ++i) {
        std::string a = argv[i];
        if (a == "--host-pid") hostPid = std::atol(argv[i + 1]);
        if (a == "--channel") channelFd = std::atoi(argv[i + 1]);
    }
#ifdef _WIN32
    // No error boxes for a crash: the host sees the pipe close and restarts the engine
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
    // And no Windows Error Reporting UI for it
    WerSetFlags(WER_FAULT_REPORTING_NO_UI);
    // The channel is the pipes the host gave as stdin and stdout. They're duplicated first: the
    // CRT owns its own stdin and stdout, and reopening those on NUL closes the originals. From
    // then on nothing else can write into the channel.
    HANDLE in = nullptr, out = nullptr;
    HANDLE self = GetCurrentProcess();
    if (!DuplicateHandle(self, GetStdHandle(STD_INPUT_HANDLE), self, &in, 0, FALSE,
                         DUPLICATE_SAME_ACCESS) ||
        !DuplicateHandle(self, GetStdHandle(STD_OUTPUT_HANDLE), self, &out, 0, FALSE,
                         DUPLICATE_SAME_ACCESS)) {
        return kExitProtocol;
    }
    FILE* ignored = nullptr;
    freopen_s(&ignored, "NUL", "w", stdout);
    freopen_s(&ignored, "NUL", "r", stdin);
    HANDLE nul =
        CreateFileW(L"NUL", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE,
                    nullptr, OPEN_EXISTING, 0, nullptr);
    SetStdHandle(STD_OUTPUT_HANDLE, nul);
    SetStdHandle(STD_INPUT_HANDLE, nul);
    (void)channelFd;
    (void)hostPid;
    Channel ch(in, out);
#else
    signal(SIGPIPE, SIG_IGN);
    exitOnCrash();
#ifdef __linux__
    // apport (Ubuntu) added 1.2 s to every crash, and a core file would hold the
    // user's data: no dumps. The parent-death signal is set by the host before exec; if the host
    // died before that, the parent is already another process.
    prctl(PR_SET_DUMPABLE, 0);
    if (hostPid > 0 && getppid() != static_cast<pid_t>(hostPid)) return kExitHostGone;
#endif
    if (channelFd < 0) return kExitProtocol;
    // Nothing else may write into the channel: stdout goes to /dev/null. And descriptors 0 to 2
    // are never left free: macOS's spawn closes every one but the channel, so the next open would
    // take them. The host watch's kqueue (its own thread) could get 1 between this open and the
    // dup2 onto 1, which would close it; its kevent would then fail and a new engine quit at once
    // with kExitHostGone, before its hello. So this comes before any thread starts.
    int devnull = ::open("/dev/null", O_RDWR | O_CLOEXEC);
    if (devnull >= 0) {
        for (int fd = 0; fd <= 2; ++fd) {
            if (fd != devnull && (fd == 1 || fcntl(fd, F_GETFD) == -1)) dup2(devnull, fd);
        }
        if (devnull > 2) {
            ::close(devnull);
        } else {
            fcntl(devnull, F_SETFD, 0); // it is 0, 1 or 2 now: kept across an exec, as those are
        }
    }
#ifdef __APPLE__
    if (hostPid > 0) watchHost(static_cast<pid_t>(hostPid));
#endif
    Channel ch(channelFd, channelFd);
#endif
    Engine engine(ch);
    return engine.run();
}

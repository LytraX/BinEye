#include "EngineHost.h"

#include "Library.h"
#include "Links.h"
#include "WorkCopies.h"
#include "../infrastructure/AtomicFile.h"
#include "../infrastructure/FileMark.h"
#include <lent.h>
#include "../infrastructure/Base64.h"

#include "Channel.h"
#include "Process.h"
#include "Protocol.h"

#include <json-c/json.h>

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <filesystem>
#include <fstream>
#include <regex>
#include <cstdio>
#include <condition_variable>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <map>
#include <mutex>
#include <set>
#include <thread>
#include <vector>

namespace bineye::bitsmixer::host {

using Clock = std::chrono::steady_clock;
using bineye::bitsmixer::proto::Kind;

namespace {

// ---- JSON (json-c, as the rest of the host) -----------------------------------------------------

struct Json {
    json_object* o = nullptr;
    explicit Json(json_object* p = nullptr) : o(p) {}
    Json(const Json&) = delete;
    Json& operator=(const Json&) = delete;
    ~Json() {
        if (o) json_object_put(o);
    }
    static Json parse(const std::string& s) { return Json(json_tokener_parse(s.c_str())); }
    static Json object() { return Json(json_object_new_object()); }
    bool isObject() const { return o && json_object_get_type(o) == json_type_object; }
    json_object* get(const char* k) const {
        json_object* v = nullptr;
        return isObject() && json_object_object_get_ex(o, k, &v) ? v : nullptr;
    }
    bool has(const char* k) const { return get(k) != nullptr; }
    std::string str(const char* k, const std::string& def = {}) const {
        json_object* v = get(k);
        return v && json_object_get_type(v) == json_type_string ? json_object_get_string(v) : def;
    }
    // A non-negative integer; false if missing or of another type
    bool u64(const char* k, uint64_t& out) const {
        json_object* v = get(k);
        if (!v || json_object_get_type(v) != json_type_int) return false;
        int64_t n = json_object_get_int64(v);
        if (n < 0) return false;
        out = static_cast<uint64_t>(n);
        return true;
    }
    Json& set(const char* k, json_object* v) {
        json_object_object_add(o, k, v);
        return *this;
    }
    Json& set(const char* k, const std::string& v) {
        return set(k, json_object_new_string(v.c_str()));
    }
    Json& set(const char* k, const char* v) { return set(k, json_object_new_string(v)); }
    Json& setU(const char* k, uint64_t v) {
        return set(k, json_object_new_int64(static_cast<int64_t>(v)));
    }
    Json& setI(const char* k, int64_t v) { return set(k, json_object_new_int64(v)); }
    Json& setB(const char* k, bool v) { return set(k, json_object_new_boolean(v)); }
    // Copies member k of another object (a deep copy)
    Json& copy(const Json& from, const char* k) {
        json_object* v = from.get(k);
        if (v) {
            json_object* c = nullptr;
            json_object_deep_copy(v, &c, nullptr);
            set(k, c);
        }
        return *this;
    }
    std::string dump() const {
        return o ? json_object_to_json_string_ext(o, JSON_C_TO_STRING_PLAIN) : "null";
    }
};

std::string hostError(const std::string& code, const std::string& message,
                      const std::string& reason = {}, int exitCode = 0) {
    Json e = Json::object();
    e.set("code", code).set("message", message);
    if (!reason.empty()) e.set("reason", reason).setI("exitCode", exitCode);
    Json r = Json::object();
    r.setB("ok", false);
    r.set("error", e.o);
    e.o = nullptr;
    return r.dump();
}

// `reply` with a file for the page to show: as `values.<name>` of its error, or as its own `<name>`
std::string withPath(const std::string& reply, const char* name, const std::string& path) {
    Json r = Json::parse(reply);
    json_object* error = r.get("error");
    if (!error) return r.set(name, path).dump();
    Json values = Json::object();
    values.set(name, path);
    json_object_object_add(error, "values", values.o);
    values.o = nullptr;
    return r.dump();
}

double msSince(Clock::time_point t) {
    return std::chrono::duration<double, std::milli>(Clock::now() - t).count();
}

} // namespace

// ---- the host ---------------------------------------------------------------------------------

struct EngineHost::Impl {
    struct Pending {
        ReplyFn reply;
        BytesFn bytes;
        int slot = -1;
        uint64_t pageRid = 0;
    };

    struct Instance {
        EngineProcess proc;
        std::thread reader, watchdog;
        std::map<uint64_t, Pending> pending; // under Impl::mu
        bool dead = false;
        std::atomic<bool> killedByHost{false}, killedByWatchdog{false}, stopWatch{false};
        std::atomic<bool> byeSent{false}; // the host ended it (at exit)
        // It was given a file (a document's, an input's): a page that held them may have left
        // them open in it ("A page's start")
        std::atomic<bool> hadFiles{false};
        // Its process is gone for good, reaped: set by died() after the wait. The
        // channel closes first; a large process still holds its other handles (the files it was
        // given) for a while after that
        std::atomic<bool> exited{false};
        Clock::time_point killedAt;
        Clock::time_point spawned;
        long pid = 0;
        std::string limitNote;
    };
    using InstancePtr = std::shared_ptr<Instance>;

    HostConfig cfg;
    mutable std::mutex mu;
    InstancePtr cur;
    // The running engine's pid, for abandon(), which takes no lock; 0 once it's seen to end
    std::atomic<long> livePid{0};
    std::atomic<bool> abandoned{false};
    std::vector<InstancePtr> graveyard; // dead engines whose threads are joined later
    EventFn events;
    std::atomic<uint64_t> nextId{1};
    int starts = 0;
    double lastStartMs = 0;

    // The worker: starts engines and writes frames, in order
    std::thread worker;
    std::mutex qmu;
    std::condition_variable qcv;
    std::deque<std::function<void()>> queue;
    bool stopping = false;
    bool workerStarted = false;

    // Regions
    SharedRegion scheme;
    std::vector<int> freeSlots;
    std::deque<std::function<void()>> slotWaiters;
    intptr_t sharedHandle = -1;
    uint64_t sharedSize = 0;

    // Files: the approved paths, and the ones opened for the engine
    std::set<std::string> approved;
    struct FileRec {
        std::string id;
        OpenedFile f;
        bool writable = false;   // a document's file
        bool saveTarget = false; // a file the user chose to save data into
        std::string destination; // The bound path, when the open file is its staging file
        unsigned destinationMode = 0;
        bool created = false; // the chosen file itself, made for the save: it goes when that fails
        bool made = false; // a document's file that wasn't there: it goes with a close that says so
        bool finishing = false;
        // Its staging file is being copied into the destination: only that copy's thread removes
        // the record and the file, which is the only whole one until the end
        bool copying = false;
        // A file of a list's folder: `replaceItem` says that one of its name may be replaced, asked
        // again at the end, as the file may have come meanwhile
        bool folderItem = false;
        bool replaceItem = false;
        std::string own; // the id of the document's file that this staging file is to replace
    };
    // Whether what has the path is still the file open under this id. With the lock held
    bool isOwnFile(const std::string& id, const std::string& path) const {
        FileId held, there;
        for (const auto& [p, rec] : files)
            if (rec.id == id)
                return fileIdOfHandle(rec.f.handle, held) && fileIdOfPath(path, there) &&
                       held == there;
        return false;
    }
    // The bytes of files the page has no path for (dropped, pasted), as they come in pieces
    struct Taking {
        std::filesystem::path path;
        std::ofstream out;
    };
    std::map<std::string, Taking> taking; // by the id the page sends the next piece under
    void dropTaken(std::map<std::string, Taking>::iterator it) {
        it->second.out.close();
        std::error_code ec;
        std::filesystem::remove(it->second.path, ec);
        taking.erase(it);
    }
    // A file of ours whose bytes are all there, for the engine
    std::string giveTaken(const std::filesystem::path& path, const std::string& made) {
        OpenedFile f;
        std::string error;
        const bool opened = openForEngine(path.u8string(), f, error);
        // Its name goes now and its bytes with the last handle, so a crash from here on leaves
        // nothing
        std::error_code ec;
        std::filesystem::remove(path, ec);
        if (!opened) return hostError("open-failed", error);
        // Under a name no file has: another may get the one it had
        return giveFile(path.u8string() + "\n" + made, f);
    }
    // A file open for reading gets an id, and the engine its handle: the page's reply
    std::string giveFile(const std::string& key, const OpenedFile& f) {
        std::string id;
        {
            std::lock_guard<std::mutex> l(mu);
            const auto it = files.find(key);
            if (it != files.end()) {
                // Changed since: a new id (a new key), and the old handle goes when the engine has
                // the new one (the old id keeps working until then)
                closeOpened(it->second.f);
                files.erase(it);
            }
            id = "f" + std::to_string(nextFile++);
            files[key] = FileRec{id, f};
        }
        post([this, id, handle = f.handle, stamp = f.stamp, size = f.size] {
            InstancePtr inst;
            {
                std::lock_guard<std::mutex> l(mu);
                if (!cur || cur->dead) return; // the next engine gets it at its start
                inst = cur;
            }
            sendFile(inst, id, handle, stamp, size);
        });
        Json r = Json::object();
        r.setB("ok", true).set("file", id).setU("size", f.size);
        return r.dump();
    }
    int copies = 0; // the threads that copy; shutdown() waits for them
    std::condition_variable copied;
    std::set<std::string> saveApproved; // paths from the save dialog
    std::string workDir;
    std::string libraryDir; // the chain library (Library.h)
    // The chain library's operations in flight, each on a thread of its own: shutdown() cancels
    // their lock waits (libraryStop) and waits for them, so none answers a page that's gone
    std::mutex libraryMu;
    std::condition_variable libraryCv;
    int libraryOps = 0;
    std::atomic<bool> libraryStop{false};
    // shutdown() runs once: main calls it, and so does the exit handler after it
    std::atomic<bool> shutDown{false};
    bool workAdopted = false; // the old-named working copies moved to their files' (WorkCopies.h)
    bineye::bitsmixer::links::Approvals approvals; // links the user allowed or made (Links.h)
    bineye::bitsmixer::links::SaveDestinations destinations;
    SecretIdsFn secretIds;
    std::function<void()> onPage;
    std::function<void(const std::string&, const std::string&)> onSavedAs;
    std::atomic<uint64_t> edits{0};
    std::map<std::string, FileRec> files; // by path
    int nextFile = 1;
    uint64_t pageEpoch = 0;
    std::map<uint64_t, uint64_t> pageRids; // the page's request id -> the frame's

    void post(std::function<void()> fn) {
        std::lock_guard<std::mutex> l(qmu);
        if (stopping) return;
        if (!workerStarted) {
            workerStarted = true;
            worker = std::thread([this] { workLoop(); });
        }
        queue.push_back(std::move(fn));
        qcv.notify_one();
    }

    void workLoop() {
        for (;;) {
            std::function<void()> fn;
            {
                std::unique_lock<std::mutex> l(qmu);
                qcv.wait(l, [this] { return stopping || !queue.empty(); });
                if (queue.empty()) return;
                fn = std::move(queue.front());
                queue.pop_front();
            }
            fn();
        }
    }

    void emit(const std::string& json) {
        EventFn fn;
        {
            std::lock_guard<std::mutex> l(mu);
            fn = events;
        }
        if (fn) fn(json);
    }

    uint64_t osLimit() const {
        return watchdogIsTheLimit() ? 0 : cfg.budget + cfg.osLimitExtra + stackHeadroom();
    }

    // On the worker thread: the running engine, or a new one
    InstancePtr ensureStarted() {
        {
            std::lock_guard<std::mutex> l(mu);
            if (cur && !cur->dead) return cur;
        }
        joinGraveyard();
        auto inst = std::make_shared<Instance>();
        SpawnOptions o;
        o.exe = selfExePath();
        o.memoryLimit = osLimit();
        o.args = {"--engine"};
        std::string error;
        inst->spawned = Clock::now();
        if (!spawnEngine(o, inst->proc, error, inst->limitNote)) {
            std::fprintf(stderr, "bitsmixer: the engine didn't start: %s\n", error.c_str());
            Json ev = Json::object();
            ev.set("event", "engine").set("state", "failed").set("message", error);
            emit(ev.dump());
            return nullptr;
        }
        inst->pid = inst->proc.pid;
        livePid = inst->pid;
        {
            std::lock_guard<std::mutex> l(mu);
            cur = inst;
            ++starts;
        }
        inst->reader = std::thread([this, inst] { readLoop(inst); });
        if (watchdogIsTheLimit()) {
            inst->watchdog = std::thread([this, inst] { watchLoop(inst); });
        }
        // Hello first; the engine answers it before any other frame
        Json hello = Json::object();
        hello.setU("protocol", bineye::bitsmixer::proto::kVersion)
            .setU("budget", cfg.budget)
            .setU("limit", cfg.budget + cfg.osLimitExtra)
            .setU("spillLimit", cfg.spillLimit)
            .setB("test", cfg.test);
        if (!cfg.spillRoot.empty()) hello.set("spillRoot", cfg.spillRoot);
        uint64_t helloId = nextId++;
        auto spawned = inst->spawned;
        long pid = inst->pid;
        std::string note = inst->limitNote;
        register_(
            inst, helloId, Pending{[this, spawned, pid, note](const std::string& reply) {
                Json r = Json::parse(reply);
                json_object* ok = r.get("ok");
                bool good = ok && json_object_get_boolean(ok);
                double ms = msSince(spawned);
                {
                    std::lock_guard<std::mutex> l(mu);
                    if (good) lastStartMs = ms;
                }
                Json ev = Json::object();
                ev.set("event", "engine").set("state", good ? "started" : "refused");
                ev.setI("pid", pid).set("startMs", json_object_new_double(ms)).set("limit", note);
                {
                    std::lock_guard<std::mutex> l(mu);
                    ev.setI("starts", starts);
                }
                if (!good) ev.set("reply", reply);
                emit(ev.dump());
            }});
        send(inst, Kind::Hello, helloId, hello.dump());
        // The regions and the files, before any command
        sendRegions(inst);
        std::vector<std::pair<std::string, intptr_t>> fileList;
        std::vector<std::string> stamps;
        std::vector<uint64_t> sizes;
        std::vector<bool> writables;
        std::vector<bool> saveTargets;
        {
            std::lock_guard<std::mutex> l(mu);
            for (auto& [path, rec] : files) {
                if (rec.f.handle == -1) continue; // a save being finished
                fileList.emplace_back(rec.id, rec.f.handle);
                stamps.push_back(rec.f.stamp);
                sizes.push_back(rec.f.size);
                writables.push_back(rec.writable);
                saveTargets.push_back(rec.saveTarget);
            }
        }
        for (size_t k = 0; k < fileList.size(); ++k) {
            sendFile(inst, fileList[k].first, fileList[k].second, stamps[k], sizes[k], writables[k],
                     saveTargets[k]);
        }
        return inst;
    }

    void sendRegions(const InstancePtr& inst) {
        std::string error;
        {
            std::lock_guard<std::mutex> l(mu);
            if (!scheme.ptr) {
                if (createRegion(cfg.schemeRegionSize, scheme, error)) {
                    size_t slots = static_cast<size_t>(cfg.schemeRegionSize / cfg.schemeSlotSize);
                    for (size_t k = 0; k < slots; ++k) freeSlots.push_back(static_cast<int>(k));
                }
            }
        }
        if (scheme.ptr)
            sendRegion(inst, bineye::bitsmixer::proto::kRegionScheme, scheme.handle, scheme.size);
        intptr_t sh;
        uint64_t ss;
        {
            std::lock_guard<std::mutex> l(mu);
            sh = sharedHandle;
            ss = sharedSize;
        }
        if (sh != -1) sendRegion(inst, bineye::bitsmixer::proto::kRegionShared, sh, ss);
    }

    void sendRegion(const InstancePtr& inst, uint32_t id, intptr_t handle, uint64_t size) {
        std::string error;
        intptr_t h = handleForEngine(inst->proc, handle, error);
        Json j = Json::object();
        j.setU("region", id).setU("size", size);
#ifdef _WIN32
        j.setU("handle", static_cast<uint64_t>(h));
        h = -1;
#endif
        uint64_t fid = nextId++;
        register_(inst, fid, Pending{[](const std::string&) {}});
        send(inst, Kind::Region, fid, j.dump(), h);
    }

    void sendFile(const InstancePtr& inst, const std::string& id, intptr_t handle,
                  const std::string& stamp, uint64_t size, bool writable = false,
                  bool saveTarget = false) {
        std::string error;
        inst->hadFiles = true;
        intptr_t h = handleForEngine(inst->proc, handle, error);
        Json j = Json::object();
        j.set("file", id).set("stamp", stamp).setU("size", size);
        if (writable) j.setB("writable", true);
        if (saveTarget) j.setB("saveTarget", true);
#ifdef _WIN32
        j.setU("handle", static_cast<uint64_t>(h));
        h = -1;
#endif
        uint64_t fid = nextId++;
        register_(inst, fid, Pending{[](const std::string&) {}});
        send(inst, Kind::File, fid, j.dump(), h);
    }

    // Registers a pending reply on `inst`; if it's dead already, answers at once
    void register_(const InstancePtr& inst, uint64_t id, Pending p) {
        std::unique_lock<std::mutex> l(mu);
        if (!inst || inst->dead) {
            l.unlock();
            fail(p, "engine-gone", "the engine stopped", "crash", 0);
            return;
        }
        if (p.pageRid) pageRids[p.pageRid] = id;
        inst->pending[id] = std::move(p);
    }

    void send(const InstancePtr& inst, Kind kind, uint64_t id, const std::string& payload,
              intptr_t handle = -1) {
        // A failed write means the engine is gone: its reader sees the channel close, and fails
        // what's pending
        inst->proc.channel.write(kind, id, payload, handle);
    }

    void fail(Pending& p, const std::string& code, const std::string& message,
              const std::string& reason, int exitCode) {
        std::string j = hostError(code, message, reason, exitCode);
        if (p.bytes) {
            p.bytes(j, nullptr, 0);
            freeSlot(p.slot);
        } else if (p.reply) {
            p.reply(j);
        }
    }

    void freeSlot(int slot) {
        if (slot < 0) return;
        std::function<void()> next;
        {
            std::lock_guard<std::mutex> l(mu);
            freeSlots.push_back(slot);
            if (!slotWaiters.empty()) {
                next = std::move(slotWaiters.front());
                slotWaiters.pop_front();
            }
        }
        if (next) post(std::move(next));
    }

    void readLoop(InstancePtr inst) {
        bineye::bitsmixer::proto::Frame f;
        bool tooLarge = false;
        while (inst->proc.channel.read(f, tooLarge)) {
            if (tooLarge) continue;
            if (f.header.kind == static_cast<uint16_t>(Kind::Event)) {
                emit(f.payload);
                continue;
            }
            if (f.header.kind != static_cast<uint16_t>(Kind::Reply)) continue;
            Pending p;
            bool found = false;
            {
                std::lock_guard<std::mutex> l(mu);
                auto it = inst->pending.find(f.header.id);
                if (it != inst->pending.end()) {
                    p = std::move(it->second);
                    inst->pending.erase(it);
                    found = true;
                    if (p.pageRid) pageRids.erase(p.pageRid);
                }
            }
            if (!found) continue;
            if (p.bytes) {
                Json r = Json::parse(f.payload);
                uint64_t n = 0;
                const uint8_t* bytes = nullptr;
                if (r.str("outcome") == "value" && r.u64("length", n) && p.slot >= 0 &&
                    n <= cfg.schemeSlotSize) {
                    bytes = scheme.ptr + static_cast<uint64_t>(p.slot) * cfg.schemeSlotSize;
                }
                p.bytes(f.payload, bytes, bytes ? static_cast<size_t>(n) : 0);
                freeSlot(p.slot);
            } else if (p.reply) {
                p.reply(f.payload);
            }
        }
        died(inst);
    }

    void watchLoop(InstancePtr inst) {
        // macOS: no rlimit works, so the footprint is watched every 20 ms
        const uint64_t limit = cfg.budget + cfg.osLimitExtra;
        while (!inst->stopWatch.load()) {
            uint64_t fp = footprint(inst->pid);
            if (fp > limit) {
                inst->killedByWatchdog = true;
                killEngine(inst->proc);
                return;
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(20));
        }
    }

    // On the reader thread, when the channel closed: why it ended, and the pending ones fail
    void died(const InstancePtr& inst) {
        // A kill by the host or its watchdog says why at once: the pending requests end as soon as
        // the channel closes. Windows takes hundreds of ms more to tear a large process down, and
        // nothing has to wait for that. Otherwise the exit code says why (a crash, the OS limit).
        const bool known = inst->killedByHost || inst->killedByWatchdog;
        const double eofMs = inst->killedByHost ? msSince(inst->killedAt) : 0;
        // Before it's reaped, so abandon() never kills a pid the OS gave to another process
        long expected = inst->pid;
        livePid.compare_exchange_strong(expected, 0);
        int code = -1;
        if (!known && !waitEngine(inst->proc, 3000, code)) {
            killEngine(inst->proc);
            waitEngine(inst->proc, 3000, code);
        }
        inst->stopWatch = true;
        std::string reason = "crash";
        if (inst->byeSent) {
            reason = "exit";
        } else if (inst->killedByHost || abandoned) {
            reason = "killed";
        } else if (inst->killedByWatchdog || memoryLimitHit(inst->proc) ||
                   code == bineye::bitsmixer::proto::kExitMemory) {
            reason = "limit";
        } else if (code == bineye::bitsmixer::proto::kExitCrash) {
            reason = "crash"; // the engine's own handler (a fatal signal)
        } else if (code == bineye::bitsmixer::proto::kExitProtocol) {
            reason = "protocol";
        } else if (code == bineye::bitsmixer::proto::kExitOk ||
                   code == bineye::bitsmixer::proto::kExitHostGone) {
            reason = "exit";
        }
        std::map<uint64_t, Pending> pending;
        {
            std::lock_guard<std::mutex> l(mu);
            inst->dead = true;
            pending.swap(inst->pending);
            for (auto& [id, p] : pending) {
                if (p.pageRid) pageRids.erase(p.pageRid);
            }
            if (cur == inst) cur.reset();
            graveyard.push_back(inst);
        }
        std::string message = reason == "limit"    ? "the engine went over its memory limit"
                              : reason == "killed" ? "the engine was stopped"
                              : reason == "exit"   ? "the engine ended"
                                                   : "the engine crashed";
        // The event first: the page hears that the engine is gone before any reply says so, so
        // its next request already knows a new engine needs the graph
        Json ev = Json::object();
        ev.set("event", "engine").set("state", "gone").set("reason", reason);
        ev.setI("exitCode", code).setI("pid", inst->pid);
        if (inst->killedByHost) ev.set("channelClosedMs", json_object_new_double(eofMs));
        emit(ev.dump());
        for (auto& [id, p] : pending) fail(p, "engine-gone", message, reason, code);
        if (known) {
            // Reaped here (POSIX), so no zombie is left; its exit only goes to the log
            if (!waitEngine(inst->proc, 10000, code)) killEngine(inst->proc);
        }
        inst->exited = true;
        std::fprintf(stderr, "bitsmixer: engine %ld ended: %s (exit code %d%s)\n", inst->pid,
                     reason.c_str(), code,
                     inst->killedByHost
                         ? (", gone " + std::to_string(static_cast<int>(msSince(inst->killedAt))) +
                            " ms after the kill")
                               .c_str()
                         : "");
    }

    void joinGraveyard() {
        std::vector<InstancePtr> dead;
        {
            std::lock_guard<std::mutex> l(mu);
            dead.swap(graveyard);
        }
        for (auto& d : dead) {
            if (d->reader.joinable() && d->reader.get_id() != std::this_thread::get_id())
                d->reader.join();
            d->stopWatch = true;
            if (d->watchdog.joinable()) d->watchdog.join();
            closeEngine(d->proc);
        }
    }

    // Builds the engine's request from the page's fields (only these: the page can't name a
    // region or a destination)
    bool buildRequest(const std::string& json, uint32_t region, uint64_t dst, uint64_t cap,
                      std::string& out, uint64_t& pageRid, std::string& error) {
        Json in = Json::parse(json);
        if (!in.isObject()) {
            error = "a request is a JSON object";
            return false;
        }
        uint64_t offset = 0, length = 0;
        if (!in.u64("rid", pageRid) || pageRid == 0) {
            error = "a request needs its rid";
            return false;
        }
        if (!in.has("node") || in.str("node").empty() || !in.u64("offset", offset) ||
            !in.u64("length", length) || length == 0 || length > cap) {
            error = "a request needs node, offset and length (1.." + std::to_string(cap) + ")";
            return false;
        }
        Json r = Json::object();
        r.set("cmd", "request")
            .copy(in, "node")
            .copy(in, "port")
            .copy(in, "priority")
            .copy(in, "pin")
            .copy(in, "format")
            .copy(in, "item")
            .copy(in, "pass")
            .copy(in, "shown")
            .copy(in, "runCovered");
        r.setU("offset", offset)
            .setU("length", length)
            .setU("region", region)
            .setU("dst", dst)
            .setU("cap", cap);
        out = r.dump();
        return true;
    }
};

// ---- the public side ----------------------------------------------------------------------------

EngineHost& EngineHost::instance() {
    static EngineHost* host = [] {
        auto* h = new EngineHost();
        std::atexit([] { EngineHost::instance().shutdown(); });
        return h;
    }();
    return *host;
}

EngineHost::EngineHost() : impl_(new Impl()) {}
EngineHost::~EngineHost() = default;

void EngineHost::configure(const HostConfig& config) {
    std::lock_guard<std::mutex> l(impl_->mu);
    impl_->cfg = config;
}

const HostConfig& EngineHost::config() const {
    return impl_->cfg;
}

void EngineHost::setEventListener(EventFn fn) {
    std::lock_guard<std::mutex> l(impl_->mu);
    impl_->events = std::move(fn);
}

void EngineHost::command(const std::string& json, ReplyFn done) {
    Json in = Json::parse(json);
    std::string cmd = in.str("cmd");
    static const std::set<std::string> allowed{
        "load",           "edit",       "status",       "stats",          "cancelNode",
        "closeFile",      "stageInput", "releaseInput", "readInputBytes", "docOpen",
        "docCreate",      "docSave",    "docInfo",      "docClose",       "docCompact",
        "docCompactMore", "docExport",  "docCheck",     "fileQuick",      "fileWrite",
        "fileStamp",      "valueWrite", "secretsLock",  "secretsOpen",    "secretsSeal"};
    // Answered when they're done, and cancelled meanwhile, as a window request
    static const std::set<std::string> later{"valueWrite", "secretsOpen", "secretsSeal"};
    if (!in.isObject() || !allowed.count(cmd)) {
        done(hostError("bad-command", "not a command the page may send: " + cmd));
        return;
    }
    uint64_t pageRid = 0;
    if (later.count(cmd) && (!in.u64("rid", pageRid) || pageRid == 0)) {
        done(hostError("bad-request", cmd + " needs its rid"));
        return;
    }
    auto* d = impl_.get();
    const bool isEdit = cmd == "load" || cmd == "edit";
    d->post([d, json, pageRid, isEdit, done]() mutable {
        auto inst = d->ensureStarted();
        if (!inst) {
            done(hostError("engine-gone", "the engine could not start", "start", 0));
            return;
        }
        // Here, where the windows asked for before it and after it are in their order with it
        if (isEdit) ++d->edits;
        uint64_t id = d->nextId++;
        Impl::Pending p{std::move(done)};
        p.pageRid = pageRid;
        d->register_(inst, id, std::move(p));
        d->send(inst, Kind::Command, id, json);
    });
}

void EngineHost::requestShared(const std::string& json, uint64_t dst, uint64_t cap, ReplyFn done) {
    auto* d = impl_.get();
    uint64_t size;
    {
        std::lock_guard<std::mutex> l(d->mu);
        size = d->sharedSize;
    }
    if (!size || dst > size || cap > size - dst || cap == 0) {
        done(hostError("bad-request", "the slot is outside the shared buffer"));
        return;
    }
    std::string req, error;
    uint64_t pageRid = 0;
    if (!d->buildRequest(json, bineye::bitsmixer::proto::kRegionShared, dst, cap, req, pageRid,
                         error)) {
        done(hostError("bad-request", error));
        return;
    }
    d->post([d, req, pageRid, done]() mutable {
        auto inst = d->ensureStarted();
        if (!inst) {
            done(hostError("engine-gone", "the engine could not start", "start", 0));
            return;
        }
        uint64_t id = d->nextId++;
        Impl::Pending p{std::move(done)};
        p.pageRid = pageRid;
        d->register_(inst, id, std::move(p));
        d->send(inst, Kind::Command, id, req);
    });
}

void EngineHost::requestScheme(const std::string& json, BytesFn done) {
    auto* d = impl_.get();
    // Validated before it waits for a slot
    {
        std::string req, error;
        uint64_t rid = 0;
        if (!d->buildRequest(json, bineye::bitsmixer::proto::kRegionScheme, 0,
                             d->cfg.schemeSlotSize, req, rid, error)) {
            done(hostError("bad-request", error), nullptr, 0);
            return;
        }
    }
    d->post([d, json, done]() mutable {
        auto inst = d->ensureStarted();
        if (!inst) {
            done(hostError("engine-gone", "the engine could not start", "start", 0), nullptr, 0);
            return;
        }
        int slot = -1;
        {
            std::lock_guard<std::mutex> l(d->mu);
            if (!d->freeSlots.empty()) {
                slot = d->freeSlots.back();
                d->freeSlots.pop_back();
            } else {
                // Every slot is in use: this request goes when one is free
                d->slotWaiters.push_back([json, done]() mutable {
                    EngineHost::instance().requestScheme(json, std::move(done));
                });
                return;
            }
        }
        std::string req, error;
        uint64_t pageRid = 0;
        uint64_t dst = static_cast<uint64_t>(slot) * d->cfg.schemeSlotSize;
        d->buildRequest(json, bineye::bitsmixer::proto::kRegionScheme, dst, d->cfg.schemeSlotSize,
                        req, pageRid, error);
        uint64_t id = d->nextId++;
        Impl::Pending p;
        p.bytes = std::move(done);
        p.slot = slot;
        p.pageRid = pageRid;
        d->register_(inst, id, std::move(p));
        d->send(inst, Kind::Command, id, req);
    });
}

void EngineHost::cancel(uint64_t pageRid) {
    auto* d = impl_.get();
    d->post([d, pageRid] {
        Impl::InstancePtr inst;
        uint64_t frame = 0;
        {
            std::lock_guard<std::mutex> l(d->mu);
            auto it = d->pageRids.find(pageRid);
            if (it == d->pageRids.end() || !d->cur || d->cur->dead) return;
            frame = it->second;
            inst = d->cur;
        }
        Json j = Json::object();
        j.set("cmd", "cancel").setU("rid", frame);
        uint64_t id = d->nextId++;
        d->register_(inst, id, Impl::Pending{[](const std::string&) {}});
        d->send(inst, Kind::Command, id, j.dump());
    });
}

void EngineHost::setSharedRegion(intptr_t mappingHandle, uint64_t size) {
    auto* d = impl_.get();
    {
        std::lock_guard<std::mutex> l(d->mu);
        d->sharedHandle = mappingHandle;
        d->sharedSize = size;
    }
    d->post([d, mappingHandle, size] {
        Impl::InstancePtr inst;
        {
            std::lock_guard<std::mutex> l(d->mu);
            if (!d->cur || d->cur->dead) return; // the next engine gets it at its start
            inst = d->cur;
        }
        d->sendRegion(inst, bineye::bitsmixer::proto::kRegionShared, mappingHandle, size);
    });
}

void EngineHost::approvePath(const std::string& utf8Path) {
    std::lock_guard<std::mutex> l(impl_->mu);
    impl_->approved.insert(utf8Path);
}

void EngineHost::approveSavePath(const std::string& utf8Path) {
    std::lock_guard<std::mutex> l(impl_->mu);
    impl_->saveApproved.insert(utf8Path);
}

// The target the taken files' temp files are named after, itself never written. Beside the working
// copies' folder, which holds documents only
static std::filesystem::path takenBeside(const std::string& workDir) {
    return std::filesystem::u8path(workDir).parent_path() / "added";
}

void EngineHost::setWorkDir(const std::string& utf8Dir) {
    std::lock_guard<std::mutex> l(impl_->mu);
    impl_->workDir = utf8Dir;
    // The approvals beside the working copies: <app data>/bitsmixer/approvals.json
    impl_->approvals.setFile(
        (std::filesystem::u8path(utf8Dir).parent_path() / "approvals.json").u8string());
    impl_->destinations.setFile(
        (std::filesystem::u8path(utf8Dir).parent_path() / "save-destinations.json").u8string());
    // What a run that crashed was still taking from its page
    const auto taken = takenBeside(utf8Dir);
    AtomicFile::sweepUnpublished(taken);
    // By its age too: in a sandbox each run has the same process number
    AtomicFile::sweep(taken.parent_path(), taken.filename().string() + ".");
}

void EngineHost::setLibraryDir(const std::string& utf8Dir) {
    std::lock_guard<std::mutex> l(impl_->mu);
    impl_->libraryDir = utf8Dir;
}

namespace {

namespace fs = std::filesystem;

// The app's sources are C++17: paths from and to UTF-8 the C++17 way
fs::path u8path(const std::string& s) {
    return fs::u8path(s);
}

std::string u8string(const fs::path& p) {
    return p.u8string();
}

// Where the file of a place is on this side of a sandbox (lent.h)
fs::path here(const std::string& place) {
    return u8path(lent::openable(place));
}

// A document id names its working copy: the manifest's rule, so it is a plain file name
bool docIdOk(const std::string& id) {
    static const std::regex re("^[A-Za-z0-9._-]{1,64}$");
    return std::regex_match(id, re) && id != "." && id != "..";
}

// A document of the app's by its name, Words' or BitsMixer's
bool isDocumentName(const std::string& path) {
    static const std::string ext = ".bineye";
    return path.size() > ext.size() &&
           std::equal(ext.begin(), ext.end(), path.end() - ext.size(), [](char a, char b) {
               return a == std::tolower(static_cast<unsigned char>(b));
           });
}

const char* kOk = "{\"ok\":true}";

// The most of a file the page is given whole, in a binding's reply: a Words document, thousands of
// times smaller. More would hold up every other reply of the window
constexpr uint64_t kMostForThePage = 64ull << 20;

} // namespace

std::string EngineHost::documentOwner(const std::string& doc, const std::string& docPath) {
    if (!docIdOk(doc)) return {};
    {
        std::lock_guard<std::mutex> l(impl_->mu);
        if (docPath.empty()) {
            if (impl_->workDir.empty()) return {};
            return links::ownerKey(
                doc, u8string(u8path(impl_->workDir) / u8path(doc + ".bitsmixer.bineye")));
        }
        if (!impl_->approved.count(docPath) && !impl_->saveApproved.count(docPath)) return {};
    }
    std::string real;
    return links::ownerKey(doc, links::realPath(docPath, real) ? real : docPath);
}

bool EngineHost::rememberSaveDestination(const std::string& doc, const std::string& docPath,
                                         const std::string& node, const std::string& dialogPath,
                                         bool folder) {
    if (!docIdOk(node) || !impl_->destinations.choose(documentOwner(doc, docPath),
                                                      folder ? "folder:" + node : node, dialogPath))
        return false;
    if (folder) return true;
    std::error_code error;
    const auto target = AtomicFile::destination(here(dialogPath), error);
    if (!target.empty()) AtomicFile::sweepAbandoned(target);
    return true;
}

bool EngineHost::rememberSecretsFile(const std::string& doc, const std::string& docPath,
                                     const std::string& dialogPath) {
    return impl_->destinations.choose(documentOwner(doc, docPath), links::kSecretsKey, dialogPath);
}

std::string EngineHost::secretsFolder(const std::string& doc, const std::string& docPath) {
    try {
        const auto now = impl_->destinations.get(documentOwner(doc, docPath), links::kSecretsKey);
        if (!now.empty()) return links::parentOf(now);
    } catch (const std::exception&) {
        // The choices can't be read: the document's folder
    }
    return docPath.empty() ? std::string{} : links::parentOf(docPath);
}

std::optional<std::vector<std::string>> EngineHost::deviceSecrets(const std::string& doc,
                                                                  const std::string& docPath) {
    const auto owner = documentOwner(doc, docPath);
    if (owner.empty()) return std::nullopt;
    return impl_->destinations.deviceSecrets(owner);
}

bool EngineHost::allowDeviceSecret(const std::string& doc, const std::string& docPath,
                                   const std::string& id, bool isAllowed) {
    const auto owner = documentOwner(doc, docPath);
    if (owner.empty()) return false;
    impl_->destinations.allowDeviceSecret(owner, id, isAllowed);
    return true;
}

void EngineHost::setSecretIds(SecretIdsFn idsOf) {
    std::lock_guard<std::mutex> l(impl_->mu);
    impl_->secretIds = std::move(idsOf);
}

// The most a `.env` file has: the page's parser takes no more (utils/dotenv.ts)
constexpr uint64_t kMostSecrets = 1ull << 20;

// Why a `.env` file can't be opened, of the system's `code`
static const char* secretsRefusal(const std::string& path, long code) {
#ifdef _WIN32
    (void)path;
    if (code == ERROR_SHARING_VIOLATION || code == ERROR_LOCK_VIOLATION) return "locked";
    // Of a drive or a share that isn't there Windows says many things
    const bool denied =
        code == ERROR_ACCESS_DENIED || code == ERROR_LOGON_FAILURE || code == ERROR_VIRUS_INFECTED;
    return denied ? "denied" : "gone";
#else
    if (code == ENOENT || code == ENOTDIR) return "gone";
    const char* home = std::getenv("SNAP_REAL_HOME");
    if (std::getenv("SNAP") && links::isHiddenFromSnap(path, home ? home : "")) return "snapHidden";
    return "denied";
#endif
}

// The reply of `secretsRead`. An editor puts a new file in the old one's place, or holds it for a
// moment: one that isn't there or is held is tried again
static std::string readSecrets(const std::string& path, const std::string& known) {
    Json r = Json::object();
    r.setB("ok", true).set("path", path).set("name", u8string(u8path(path).filename()));
    OpenedFile f;
    std::string error, bytes;
    for (int attempt = 0;; ++attempt) {
        f = OpenedFile{};
        if (openForEngine(path, f, error)) break;
        const std::string state = f.code ? secretsRefusal(path, f.code) : "notFile";
        if (attempt == 3 || (state != "gone" && state != "locked"))
            return r.set("state", state).dump();
        std::this_thread::sleep_for(std::chrono::milliseconds(40));
    }
    if (!known.empty() && f.stamp == known) {
        closeOpened(f);
        return r.set("state", "same").dump();
    }
    const bool fits = f.size <= kMostSecrets;
    const bool read = fits && readOpened(f, bytes, error);
    closeOpened(f);
    if (!read) return r.set("state", fits ? "denied" : "tooLarge").dump();
    return r.set("state", "ready").set("stamp", f.stamp).set("data", Base64::encode(bytes)).dump();
}

static bool saveEntryName(const std::string& name) {
    if (name.empty() || name.size() > 720 || name.front() == ' ' || name.back() == ' ' ||
        name.back() == '.' || name.find_first_of("<>:\"/\\|?*") != std::string::npos)
        return false;
    for (unsigned char c : name)
        if (c < 32 || c == 127) return false;
    auto first = name.substr(0, name.find_first_of(" ."));
    for (auto& c : first)
        if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
    if (first == "con" || first == "prn" || first == "aux" || first == "nul") return false;
    if (first.compare(0, 3, "com") != 0 && first.compare(0, 3, "lpt") != 0) return true;
    const auto suffix = first.substr(3);
    return !(suffix.size() == 1 && suffix[0] >= '0' && suffix[0] <= '9') && suffix != "¹" &&
           suffix != "²" && suffix != "³";
}

static std::string checkFolderItem(const fs::path& target, bool replace) {
    std::error_code ec;
    const auto status = fs::symlink_status(target, ec);
    if (ec == std::errc::no_such_file_or_directory || status.type() == fs::file_type::not_found)
        return {};
    if (ec) return hostError("save-destination", ec.message());
    if (!fs::is_regular_file(status))
        return hostError("save-destination", "The folder entry is not a regular file.");
    if (!replace) return hostError("save-destination", "A file appeared at this name.");
    return {};
}

// The reason a file can't be written, of an open that failed with the system's `code`: what the
// system says, else "open-failed"
static const char* saveRefusal(const std::string& path, long code) {
#ifdef _WIN32
    const bool denied = code == ERROR_ACCESS_DENIED || code == ERROR_WRITE_PROTECT;
#else
    const bool denied = code == EACCES || code == EPERM || code == EROFS;
#endif
    if (AtomicFile::isDiskFull(code)) return "disk-full";
    if (!denied) return "open-failed";
    std::error_code ec;
    const auto status = fs::status(here(path), ec);
    if (status.type() == fs::file_type::not_found) return "folder-read-only";
    if (status.type() != fs::file_type::regular) return "open-failed";
#ifdef _WIN32
    // Windows also denies emptying a hidden or a system file, which isn't read-only
    const DWORD attributes = GetFileAttributesW(u8path(path).c_str());
    if (code == ERROR_ACCESS_DENIED && !(attributes & FILE_ATTRIBUTE_READONLY) &&
        (attributes & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM)))
        return "open-failed";
#endif
    return "file-read-only";
}

void EngineHost::docFile(const std::string& json, ReplyFn done) {
    auto* d = impl_.get();
    Json in = Json::parse(json);
    if (!in.isObject()) {
        done(hostError("bad-command", "a document file operation is { op, ... }"));
        return;
    }
    const std::string op = in.str("op");
    auto flag = [&](const char* k) {
        json_object* v = in.get(k);
        return v && json_object_get_type(v) == json_type_boolean && json_object_get_boolean(v);
    };
    std::string workDir;
    {
        std::lock_guard<std::mutex> l(d->mu);
        workDir = d->workDir;
    }
    // A document with no file yet: its working copy has the id alone for a name (WorkCopies.h),
    // and owns the document's link approvals until it has a file
    auto workPath = [&](const std::string& doc) {
        return u8path(workDir) / u8path(doc + ".bitsmixer.bineye");
    };
    // The working copies of older builds ("<doc id>.*" for every document), moved once
    // to their files' names at the first working-copy op of a run (WorkCopies.h, adoptOld)
    auto adoptOldWork = [&](const std::string& dir) {
        {
            std::lock_guard<std::mutex> l(d->mu);
            if (d->workAdopted) return;
            d->workAdopted = true;
        }
        for (const auto& a : bineye::bitsmixer::work::adoptOld(dir))
            std::fprintf(stderr, "bitsmixer: working copy %s is now %s (%s)\n", a.from.c_str(),
                         a.to.c_str(), a.work ? "with its note" : "a note");
    };
    // Another file may have the path of one the host has open: that one keeps its handle and its id
    // under a name no file has, and the path is the other's. Called with the lock held
    auto freePath = [d](const std::string& path) {
        const auto it = d->files.find(path);
        FileId held, there;
        if (it == d->files.end() || !fileIdOfHandle(it->second.f.handle, held) ||
            !fileIdOfPath(path, there) || there == held)
            return;
        auto rec = d->files.extract(it);
        rec.key() = path + "\n" + rec.mapped().id;
        rec.mapped().made = false;
        d->files.insert(std::move(rec));
    };
    // Opens a document's file for the engine and registers it: the reply's JSON
    auto open = [&](const std::string& path, bool create, bool saveTarget,
                    const std::string& destination = std::string{}, unsigned mode = 0) {
        if (!create && destination.empty()) {
            // Open already (the page asked again after a reload): the same id, one handle. Checked
            // before opening: a second open of a file this host holds for writing is a sharing
            // violation on Windows (the handle shares reading and deleting only)
            std::lock_guard<std::mutex> l(d->mu);
            freePath(path);
            auto it = d->files.find(path);
            if (it != d->files.end()) {
                Json r = Json::object();
                r.setB("ok", true).set("file", it->second.id).setU("size", it->second.f.size);
                r.setB("writable", it->second.writable).set("path", path);
                return r.dump();
            }
        }
        OpenedFile f;
        bool writable = false;
        std::string error;
        std::error_code ec;
        const bool made = create && !saveTarget && !fs::exists(here(path), ec) && !ec;
        if (!openDocForEngine(path, create, f, writable, error))
            return hostError(create || saveTarget ? saveRefusal(path, f.code) : "open-failed",
                             error);
        if (saveTarget && !writable) {
            closeOpened(f);
            return hostError("file-read-only", "the save target is not writable");
        }
        std::string id;
        bool isDocument = false;
        {
            std::lock_guard<std::mutex> l(d->mu);
            freePath(path);
            auto it = d->files.find(path);
            if (it != d->files.end()) {
                closeOpened(it->second.f);
                d->files.erase(it);
            }
            // A document's Save may have to write its file anew
            isDocument = writable && !saveTarget && d->approved.count(path);
            if (isDocument) d->saveApproved.insert(path);
            id = "d" + std::to_string(d->nextFile++);
            d->files[path] =
                Impl::FileRec{id, f, writable, saveTarget && writable, destination, mode};
            d->files[path].made = made;
        }
        // What a killed save left beside it is as large as the document
        if (isDocument)
            std::thread([path] {
                std::error_code error;
                const auto file = AtomicFile::destination(here(path), error);
                if (!file.empty()) AtomicFile::sweepAbandoned(file);
            }).detach();
        intptr_t handle = f.handle;
        std::string stamp = f.stamp;
        uint64_t size = f.size;
        const bool target = saveTarget && writable;
        d->post([d, id, handle, stamp, size, writable, target] {
            Impl::InstancePtr inst;
            {
                std::lock_guard<std::mutex> l(d->mu);
                if (!d->cur || d->cur->dead) return; // the next engine gets it at its start
                inst = d->cur;
            }
            d->sendFile(inst, id, handle, stamp, size, writable, target);
        });
        Json r = Json::object();
        r.setB("ok", true).set("file", id).setU("size", size).setB("writable", writable);
        r.set("path", path);
        if (!destination.empty()) {
            std::error_code ec;
            r.setB("staged", true).setB("replaces", fs::exists(u8path(destination), ec));
        }
        return r.dump();
    };
    // Saving into any open file could invalidate a reader or replace a writer's handle.
    // Compare its identity first, then its real path for file systems without ids.
    auto saveConflict = [d](const std::string& path, const std::string& ignore = {},
                            const std::string& own = {}) -> const char* {
        FileId want;
        const bool wantId = fileIdOfPath(path, want);
        std::string real;
        const bool wantReal = bineye::bitsmixer::links::realPath(path, real);
        const std::string wantName = bineye::bitsmixer::links::normcase(real);
        const auto lexical = links::normcase(path);
        for (const auto& [p, rec] : d->files) {
            if (rec.id == ignore || (!own.empty() && rec.id == own)) continue;
            const char* code = rec.saveTarget ? "being-written" : "being-read";
            if (!rec.destination.empty()) {
                if (links::normcase(rec.destination) == lexical) return code;
                FileId dest;
                if (wantId && fileIdOfPath(rec.destination, dest) && dest == want) return code;
                std::string resolved;
                if (wantReal && links::realPath(rec.destination, resolved) &&
                    links::normcase(resolved) == wantName)
                    return code;
            }
            FileId held;
            if (wantId && fileIdOfHandle(rec.f.handle, held)) {
                if (held == want) return code;
                continue;
            }
            std::string r;
            if (wantReal && bineye::bitsmixer::links::realPath(p, r) &&
                bineye::bitsmixer::links::normcase(r) == wantName)
                return code;
        }
        return nullptr;
    };
    // A staging file for the document's own file or its working copy, which the host has open as
    // `own` and which only a whole new one may replace, in one step. Refused with `cannot-replace`
    // where that can't be: nothing is written then, and the caller appends to the file instead
    auto openOwn = [&](const std::string& path, const std::string& own) {
        const auto refuse = [](const std::string& why) { return hostError("cannot-replace", why); };
        std::error_code error;
        const auto target = AtomicFile::destination(here(path), error);
        if (target.empty()) return refuse(error.message());
        // A file that is lent has a folder of its own, where nothing replaces it
        if (lent::lends(lent::openable(path))) return refuse("a lent file");
        {
            std::lock_guard<std::mutex> l(d->mu);
            if (!d->isOwnFile(own, u8string(target))) return refuse("another file is there");
            if (saveConflict(u8string(target), own)) return refuse("the file is in use here");
        }
        AtomicFile::sweepAbandoned(target);
        const auto temp = AtomicFile::reserve(target, error);
        if (temp.path.empty()) return refuse(error.message());
        std::string why;
        std::string reply;
        if (AtomicFile::canSwap(temp, target, &why) != AtomicFile::ReplaceResult::replaced)
            reply = refuse(why);
        else
            reply = open(u8string(temp.path), false, true, u8string(target), temp.mode);
        if (!json_object_get_boolean(Json::parse(reply).get("ok"))) {
            fs::remove(temp.path, error);
            return reply;
        }
        std::lock_guard<std::mutex> l(d->mu);
        d->files[u8string(temp.path)].own = own;
        return reply;
    };
    // Opens a staging file beside the chosen one. `fromDialog`: a save into the file its dialog
    // just returned, which may also be written directly. From here on the names are those the files
    // open by, as a staging file has no place of its own
    auto openSave = [&](const std::string& place, bool fromDialog = false, bool folderItem = false,
                        bool replaceItem = false) {
        const std::string chosen = lent::openable(place);
        std::error_code error;
        const auto stageError = [&] {
            const char* code = "open-failed";
            if (error == std::errc::no_space_on_device)
                code = "disk-full";
            else if (AtomicFile::stagingDenied(error))
                code = fromDialog ? "folder-read-only" : "save-folder";
            return hostError(code, error.message());
        };
        if (folderItem) {
            const auto checked = checkFolderItem(u8path(chosen), replaceItem);
            if (!checked.empty()) return checked;
        }
        const auto path =
            folderItem ? chosen : u8string(AtomicFile::destination(u8path(chosen), error));
        if (path.empty()) return stageError();
        {
            std::lock_guard<std::mutex> l(d->mu);
            if (const char* conflict = saveConflict(path))
                return hostError(conflict, std::strcmp(conflict, "being-written") == 0
                                               ? "this file is already being written"
                                               : "this file is being read by the sheet");
        }
        std::error_code ec;
        const bool exists = fs::exists(u8path(path), ec);
        if ((fromDialog || folderItem) && exists) {
            // A file another program holds, or one that's read-only, is refused before the data is
            // written beside it. The replacement alone would find the first only at the end, and on
            // POSIX it would replace the second
            OpenedFile current;
            bool writable = false;
            std::string why;
            if (!openDocForEngine(path, false, current, writable, why)) {
                // Windows' sharing and lock violations, and POSIX's lock of another BinEye
                const bool held = why.find("(32)") != std::string::npos ||
                                  why.find("(33)") != std::string::npos ||
                                  why.find("Resource busy") != std::string::npos;
                return hostError(held ? "save-file-open" : saveRefusal(path, current.code), why);
            }
            closeOpened(current);
            if (!writable) return hostError("file-read-only", "the save target is not writable");
        }
        AtomicFile::sweepAbandoned(u8path(path));
        const auto temp = AtomicFile::reserve(u8path(path), error);
        if (temp.path.empty()) {
            if (!fromDialog || !AtomicFile::stagingDenied(error)) return stageError();
            // The folder allows no new file, but the one there can be written
            if (exists) return open(path, true, true);
            // A system that asks the user which files an app may use can allow the chosen name and
            // nothing beside it
            if (ec) return stageError();
            Json made = Json::parse(open(path, true, true));
            if (!json_object_get_boolean(made.get("ok"))) return stageError();
            std::lock_guard<std::mutex> l(d->mu);
            d->files[path].created = true;
            return made.setB("created", true).dump();
        }
        const auto reply = open(u8string(temp.path), false, true, path, temp.mode);
        if (!json_object_get_boolean(Json::parse(reply).get("ok"))) {
            fs::remove(temp.path, ec);
        } else if (folderItem) {
            std::lock_guard<std::mutex> l(d->mu);
            auto it = d->files.find(u8string(temp.path));
            if (it != d->files.end()) {
                it->second.folderItem = true;
                it->second.replaceItem = replaceItem;
            }
        }
        return reply;
    };

    if (op == "library") {
        // The chain library: a thread of its own, as a write may wait for another window's lock.
        // Counted, so shutdown() can end its wait and wait for its answer
        std::string dir;
        {
            std::lock_guard<std::mutex> l(d->mu);
            dir = d->libraryDir;
        }
        {
            std::lock_guard<std::mutex> l(d->libraryMu);
            if (d->libraryStop) {
                done(hostError("cancelled", "the app is closing"));
                return;
            }
            ++d->libraryOps;
        }
        std::thread([d, dir, json, done] {
            done(bineye::bitsmixer::library::run(dir, json, &d->libraryStop));
            std::lock_guard<std::mutex> l(d->libraryMu);
            --d->libraryOps;
            d->libraryCv.notify_all();
        }).detach();
        return;
    }

    if (op == "page") {
        std::function<void()> onPage;
        {
            std::lock_guard<std::mutex> l(d->mu);
            ++d->pageEpoch;
            onPage = d->onPage;
        }
        if (onPage) onPage();
        // A page starts (HOST.md, "A page's start"): what the page before it held goes.
        // A reload leaves that page's containers open in the engine, each with its own handle of
        // its file (a duplicate of the host's), and the host's records of them: a later close by
        // the new page drops the host's record while the engine still holds the file for writing,
        // and the next open of it is a sharing violation (Windows' CreateFile, error 32). So the
        // engine the page before used ends (only when it was given a file: the first page of a
        // run, or one that opened nothing, keeps its engine), and every handle the host opened
        // for it closes. The answer comes once the engine has ended: its "gone" event reaches the
        // page before the answer does, never in the middle of what the page does next. Ended means
        // its process has exited, not only its channel closed: Windows closes the
        // channel of a large engine (hundreds of MB) a second or so before the engine's own handles
        // of the files, and the page's restore that follows was refused its working copy then
        // ("open in another BinEye window"). POSIX's exit closes the descriptors one by one too.
        d->post([d, done] {
            Impl::InstancePtr inst;
            std::vector<Impl::InstancePtr> leaving;
            std::map<std::string, Impl::FileRec> gone;
            {
                std::lock_guard<std::mutex> l(d->mu);
                if (d->cur && !d->cur->dead && d->cur->hadFiles) inst = d->cur;
                // An engine that ended by itself just before (a crash, its limit) may still be
                // going too, its handles with it
                for (auto& g : d->graveyard)
                    if (!g->exited) leaving.push_back(g);
            }
            if (inst) {
                inst->killedByHost = true;
                inst->killedAt = Clock::now();
                killEngine(inst->proc);
                leaving.push_back(inst);
            }
            // Up to 15 s: died() waits up to 10 s for a process before it kills it again
            const auto since = Clock::now();
            for (auto& g : leaving) {
                while (!g->exited && Clock::now() - since < std::chrono::seconds(15))
                    std::this_thread::sleep_for(std::chrono::milliseconds(5));
                if (!g->exited)
                    std::fprintf(stderr, "bitsmixer: a page's start: engine %ld hasn't exited\n",
                                 g->pid);
            }
            {
                std::lock_guard<std::mutex> l(d->mu);
                for (auto it = d->files.begin(); it != d->files.end();) {
                    const auto next = std::next(it);
                    if (!it->second.copying) gone.insert(d->files.extract(it));
                    it = next;
                }
                while (!d->taking.empty()) d->dropTaken(d->taking.begin());
            }
            for (auto& [path, rec] : gone) {
                closeOpened(rec.f);
                if (!rec.destination.empty() || rec.created) {
                    std::error_code ec;
                    fs::remove(u8path(path), ec);
                }
            }
            Json r = Json::object();
            r.setB("ok", true).setB("engineEnded", inst != nullptr);
            r.setU("filesClosed", gone.size());
            if (inst) r.set("endedMs", json_object_new_double(msSince(inst->killedAt)));
            done(r.dump());
        });
        return;
    }
    // A sheet's sidebar pins: the second kind of entry in the save destinations' map
    if (op == "savePins" || op == "saveSetPins") {
        const auto owner = documentOwner(in.str("doc"), in.str("docPath"));
        const auto sheet = in.str("sheet");
        if (owner.empty() || !docIdOk(sheet)) {
            done(hostError("not-approved", "pins need their document and sheet"));
            return;
        }
        // The sidebar's own window has pins of its own
        const auto place =
            in.str("place") == "window" ? links::PinsPlace::Window : links::PinsPlace::Panel;
        try {
            if (op == "savePins") {
                auto* list = json_object_new_array();
                for (const auto& id : d->destinations.pins(owner, sheet, place))
                    json_object_array_add(list, json_object_new_string(id.c_str()));
                Json r = Json::object();
                r.setB("ok", true).set("pins", list);
                done(r.dump());
                return;
            }
            auto* ids = in.get("pins");
            if (!ids || json_object_get_type(ids) != json_type_array) {
                done(hostError("bad-command", "expected the pinned monitors' ids"));
                return;
            }
            std::vector<std::string> pins;
            for (size_t i = 0; i < json_object_array_length(ids); ++i) {
                auto* id = json_object_array_get_idx(ids, i);
                if (json_object_get_type(id) == json_type_string &&
                    docIdOk(json_object_get_string(id)))
                    pins.push_back(json_object_get_string(id));
            }
            d->destinations.setPins(owner, sheet, pins, place);
            done(kOk);
        } catch (const links::SaveDestinationsReadError& e) {
            done(hostError("save-destinations-unreadable", e.what()));
        } catch (const std::exception& e) {
            done(hostError("save-choice", e.what()));
        }
        return;
    }
    if (op == "saveStatus" || op == "saveAdopt" || op == "saveForget" || op == "saveOpen" ||
        op == "savePrune" || op == "saveFolderEntries" || op == "saveFolderOpen") {
        const auto owner = documentOwner(in.str("doc"), in.str("docPath"));
        const auto id = in.str("node");
        const bool folder = json_object_get_boolean(in.get("folder")) ||
                            op == "saveFolderEntries" || op == "saveFolderOpen";
        const auto node = folder ? "folder:" + id : id;
        if (owner.empty() || (op != "savePrune" && !docIdOk(id)) || (folder && op == "saveOpen")) {
            done(hostError("not-approved", "a save destination needs its document and node"));
            return;
        }
        auto& store = d->destinations;
        try {
            if (op == "savePrune") {
                auto* ids = in.get("nodes");
                if (!ids || json_object_get_type(ids) != json_type_array) {
                    done(hostError("bad-command", "expected the saved document's node ids"));
                    return;
                }
                std::set<std::string> keep;
                for (size_t i = 0; i < json_object_array_length(ids); ++i) {
                    auto* id = json_object_array_get_idx(ids, i);
                    if (json_object_get_type(id) == json_type_string)
                        keep.insert(json_object_get_string(id));
                }
                // Each sheet's monitors, for the sidebar pins; absent, the pins stay
                std::map<std::string, std::set<std::string>> sheets;
                auto* pins = in.get("pins");
                const bool hasPins = pins && json_object_get_type(pins) == json_type_object;
                if (hasPins) {
                    json_object_object_foreach(pins, sheet, list) {
                        auto& monitors = sheets[sheet];
                        if (json_object_get_type(list) != json_type_array) continue;
                        for (size_t i = 0; i < json_object_array_length(list); ++i) {
                            auto* id = json_object_array_get_idx(list, i);
                            if (json_object_get_type(id) == json_type_string)
                                monitors.insert(json_object_get_string(id));
                        }
                    }
                }
                // The names of its Secrets; absent, what it may use of this device stays
                std::optional<std::vector<std::string>> named;
                auto* secrets = in.get("secrets");
                if (secrets && json_object_get_type(secrets) == json_type_array) {
                    std::vector<std::string> names;
                    for (size_t i = 0; i < json_object_array_length(secrets); ++i) {
                        auto* name = json_object_array_get_idx(secrets, i);
                        if (json_object_get_type(name) == json_type_string)
                            names.push_back(json_object_get_string(name));
                    }
                    SecretIdsFn idsOf;
                    {
                        std::lock_guard<std::mutex> l(d->mu);
                        idsOf = d->secretIds;
                    }
                    if (idsOf) named = idsOf(names);
                }
                std::set<std::string> mayUse;
                if (named) mayUse.insert(named->begin(), named->end());
                store.prune(owner, keep, hasPins ? &sheets : nullptr, named ? &mayUse : nullptr);
            } else if (op == "saveAdopt") {
                store.adopt(owner, node);
            } else if (op == "saveForget") {
                store.forget(owner, node);
            } else if (op == "saveFolderEntries" || op == "saveFolderOpen") {
                const auto chosen = store.get(owner, node);
                if (chosen.empty()) {
                    done(hostError("not-approved", "choose a folder to write first"));
                    return;
                }
                std::error_code error;
                const auto dir = fs::canonical(here(chosen), error);
                if (error || !fs::is_directory(dir, error)) {
                    done(hostError("save-folder-gone", error.message()));
                    return;
                }
                if (op == "saveFolderOpen") {
                    const auto name = in.str("name");
                    if (!saveEntryName(name) ||
                        name.size() !=
                            static_cast<size_t>(json_object_get_string_len(in.get("name")))) {
                        done(hostError("not-approved", "expected a plain file name"));
                        return;
                    }
                    done(openSave(u8string(dir / u8path(name)), false, true,
                                  json_object_get_boolean(in.get("replace"))));
                    return;
                }
                auto* names = json_object_new_array();
                for (fs::directory_iterator it(dir, error), end; !error && it != end;
                     it.increment(error)) {
                    const auto name = u8string(it->path().filename());
                    json_object_array_add(names, json_object_new_string(name.c_str()));
                }
                if (error) {
                    json_object_put(names);
                    done(hostError("save-folder", error.message()));
                    return;
                }
                Json r = Json::object();
                done(r.setB("ok", true).set("names", names).dump());
                return;
            } else if (op == "saveOpen") {
                const auto path = store.get(owner, node);
                if (path.empty())
                    done(hostError("not-approved", "choose a file to write first"));
                else
                    done(openSave(path));
                return;
            } else {
                const auto path = store.get(owner, node);
                const auto offer = path.empty() ? store.offer(owner, node) : std::string{};
                Json r = Json::object();
                r.setB("ok", true).setB("corrupt", store.recoveredCorruptMap());
                if (!path.empty())
                    r.set("name", u8string(u8path(path).filename())).set("path", path);
                if (!offer.empty()) r.set("offer", u8string(u8path(offer).filename()));
                done(r.dump());
                return;
            }
            done(kOk);
        } catch (const links::SaveDestinationsReadError& e) {
            done(hostError("save-destinations-unreadable", e.what()));
        } catch (const std::exception& e) {
            done(hostError("save-choice", e.what()));
        }
        return;
    }
    if (op == "secretsFile" || op == "secretsRead" || op == "secretsForget") {
        const auto owner = documentOwner(in.str("doc"), in.str("docPath"));
        if (owner.empty()) {
            done(hostError("not-approved", "a .env file needs its document"));
            return;
        }
        std::string path;
        try {
            if (op == "secretsForget")
                d->destinations.forget(owner, links::kSecretsKey);
            else
                path = d->destinations.get(owner, links::kSecretsKey);
        } catch (const std::exception& e) {
            done(hostError("save-destinations-unreadable", e.what()));
            return;
        }
        if (op == "secretsRead" && !path.empty()) {
            // On a thread of its own: a share that is gone takes long to say so
            std::thread([path, known = in.str("known"), done] {
                done(readSecrets(path, known));
            }).detach();
            return;
        }
        Json r = Json::object();
        r.setB("ok", true);
        if (!path.empty()) r.set("path", path).set("name", u8string(u8path(path).filename()));
        done(r.dump());
        return;
    }
    if (op == "saveCommit" || op == "saveAbort") {
        const auto id = in.str("file");
        const bool commit = op == "saveCommit";
        // What the page knows the destination as (FileMark.h): another program's version stays
        const auto isChanged = [was = in.str("was")](const std::string& path) {
            return !was.empty() &&
                   FileMark::isChanged(was,
                                       FileMark::now(u8path(path), FileMark::Read::sampled, was));
        };
        const std::string changed = hostError("file-changed", "another program changed the file");
        std::string temp;
        uint64_t epoch;
        {
            std::lock_guard<std::mutex> l(d->mu);
            epoch = d->pageEpoch;
            for (auto& [path, rec] : d->files) {
                if (rec.id == id && (!rec.destination.empty() || rec.created) && !rec.finishing) {
                    rec.finishing = true;
                    temp = path;
                    break;
                }
            }
        }
        if (temp.empty()) {
            done(hostError("not-approved", "only a bound save target can be finished"));
            return;
        }
        // What a commit that replaced nothing answers; `removeStaging` false when the staging file
        // is the only whole one
        auto refusal = [](AtomicFile::ReplaceResult result, const std::string& path,
                          const std::string& error, bool& removeStaging) {
            if (result == AtomicFile::ReplaceResult::locked)
                return hostError("save-file-open", error);
            if (result != AtomicFile::ReplaceResult::kept)
                return hostError("save-destination", error);
            removeStaging = false;
            return withPath(hostError("save-stage-kept", error), "path", lent::placeOf(path));
        };
        // The staging file's bytes into a destination that can't be replaced, on a thread of its
        // own: a large file takes as long as its disk or its network does
        auto copyInto = [d, done, id, saveConflict, refusal, isChanged, changed](
                            const Impl::FileRec& rec, const std::string& temp) {
            std::thread([d, done, id, saveConflict, refusal, isChanged, changed,
                         destination = rec.destination,
                         staged =
                             AtomicFile::StagingFile{u8path(temp), rec.destinationMode}]() mutable {
                std::string reply = kOk;
                bool removeStaging = true;
                for (int attempt = 0;; ++attempt) {
                    // Held until the destination is open, so no reader arrives in between
                    std::unique_lock<std::mutex> l(d->mu);
                    if (const char* conflict = saveConflict(destination, id)) {
                        reply = hostError(conflict, "the destination is open in BinEye");
                        break;
                    }
                    if (isChanged(destination)) {
                        reply = changed;
                        break;
                    }
                    std::string error;
                    const auto result = AtomicFile::copyStaged(staged, u8path(destination), &error,
                                                               [&l] { l.unlock(); });
                    if (result == AtomicFile::ReplaceResult::replaced) break;
                    if (result == AtomicFile::ReplaceResult::locked && attempt < 9) {
                        l.unlock();
                        std::this_thread::sleep_for(std::chrono::milliseconds(20));
                        continue;
                    }
                    reply = refusal(result, u8string(staged.path), error, removeStaging);
                    break;
                }
                if (removeStaging) {
                    std::error_code ec;
                    fs::remove(staged.path, ec);
                    if (ec) reply = withPath(reply, "left", lent::placeOf(u8string(staged.path)));
                }
                {
                    std::lock_guard<std::mutex> l(d->mu);
                    for (auto it = d->files.begin(); it != d->files.end(); ++it) {
                        if (it->second.id != id) continue;
                        d->files.erase(it);
                        break;
                    }
                }
                done(reply);
                std::lock_guard<std::mutex> l(d->mu);
                --d->copies;
                d->copied.notify_all();
            }).detach();
        };
        auto finish = [d, done, temp, id, epoch, commit, saveConflict, refusal, isChanged, changed,
                       copyInto](const std::string&) {
            std::string reply = kOk;
            // Hold the registry for each replacement, but let other operations run between tries.
            for (int attempt = 0;; ++attempt) {
                std::unique_lock<std::mutex> l(d->mu);
                auto it = d->files.find(temp);
                if (it == d->files.end() || it->second.id != id || epoch != d->pageEpoch) {
                    reply = hostError("cancelled", "the page was reloaded");
                    break;
                }
                auto& rec = it->second;
                closeOpened(rec.f);
                bool removeStaging = !commit || !rec.created;
                if (commit && !rec.created) {
                    std::string error;
                    if (const char* conflict = saveConflict(rec.destination, id, rec.own)) {
                        reply = hostError(conflict, "the destination is open in BinEye");
                    } else if (isChanged(rec.destination)) {
                        reply = changed;
                    } else if (!rec.own.empty()) {
                        reply = kOk;
                        const auto result =
                            d->isOwnFile(rec.own, rec.destination)
                                ? AtomicFile::swapStaged({u8path(temp), rec.destinationMode},
                                                         u8path(rec.destination), &error)
                                : AtomicFile::ReplaceResult::unsupported;
                        if ((result == AtomicFile::ReplaceResult::accessDenied ||
                             result == AtomicFile::ReplaceResult::locked) &&
                            attempt < 9) {
                            l.unlock();
                            std::this_thread::sleep_for(std::chrono::milliseconds(20));
                            continue;
                        }
                        if (result == AtomicFile::ReplaceResult::replaced)
                            removeStaging = false;
                        else
                            reply = hostError("cannot-replace", error);
                    } else if (rec.folderItem &&
                               !(reply = checkFolderItem(u8path(rec.destination), rec.replaceItem))
                                    .empty()) {
                        // The entry changed while its data was being written.
                    } else {
                        reply = kOk;
                        const auto result = AtomicFile::replaceStaged(
                            {u8path(temp), rec.destinationMode}, u8path(rec.destination), &error);
                        const bool denied = result == AtomicFile::ReplaceResult::accessDenied;
                        if ((denied || result == AtomicFile::ReplaceResult::locked) &&
                            attempt < 9) {
                            l.unlock();
                            std::this_thread::sleep_for(std::chrono::milliseconds(20));
                            continue;
                        }
                        if (denied || result == AtomicFile::ReplaceResult::unsupported) {
                            rec.copying = true;
                            ++d->copies;
                            copyInto(rec, temp);
                            return;
                        }
                        if (result == AtomicFile::ReplaceResult::replaced)
                            removeStaging = false;
                        else
                            reply = refusal(result, temp, error, removeStaging);
                    }
                }
                d->files.erase(it);
                if (removeStaging) {
                    std::error_code ec;
                    fs::remove(u8path(temp), ec);
                    if (ec && !commit) reply = hostError("save-left", ec.message());
                    if (ec) reply = withPath(reply, "left", lent::placeOf(temp));
                }
                break;
            }
            done(reply);
        };
        d->post([this, d, id, finish] {
            bool engineHasFile;
            {
                std::lock_guard<std::mutex> l(d->mu);
                engineHasFile = d->cur && !d->cur->dead && d->cur->hadFiles;
            }
            if (engineHasFile) {
                Json close = Json::object();
                close.set("cmd", "closeFile").set("file", id);
                command(close.dump(), finish);
            } else
                finish({});
        });
        return;
    }
    if (op == "open") {
        std::string path = in.str("path");
        bool create = flag("create");
        // A save target (target "save"): data saved into a file the save dialog gave; the engine
        // writes data into nothing else
        const bool saveTarget = in.str("target") == "save";
        const std::string own = in.str("own");
        bool approved;
        {
            std::lock_guard<std::mutex> l(d->mu);
            // Written where the user chose to save, read (and written) where they picked a file
            approved =
                d->saveApproved.count(path) || (!create && !saveTarget && d->approved.count(path));
        }
        if (path.empty() || !approved || (saveTarget && !create)) {
            done(hostError("not-approved", "only a path the user chose can hold a document"));
            return;
        }
        if (saveTarget && !own.empty())
            done(openOwn(path, own));
        else
            done(saveTarget ? openSave(path, true) : open(path, create, false));
        return;
    }
    if (op == "take") {
        done(takeBytes(in.str("id"), in.str("data"), flag("last"), flag("drop")));
        return;
    }
    if (op == "sameFile") {
        // Save As onto the document's own file, by any name of it, and a Save's look at what its
        // path has now. The open handle's identity, not its path's: another file can have the path
        // by now, and a save into the handle would then write what nobody finds
        const std::string path = in.str("path"), id = in.str("file");
        std::string openPath;
        FileId held, want;
        bool heldId = false;
        {
            std::lock_guard<std::mutex> l(d->mu);
            if (!d->saveApproved.count(path) && !d->approved.count(path)) {
                done(hostError("not-approved", "only a path the user chose"));
                return;
            }
            for (const auto& [p, rec] : d->files) {
                if (rec.id != id) continue;
                openPath = p;
                heldId = fileIdOfHandle(rec.f.handle, held);
                break;
            }
        }
        bool same = false;
        if (heldId && fileIdOfPath(path, want)) {
            same = held == want;
        } else if (!openPath.empty()) {
            std::string a, b;
            same = links::realPath(openPath, a) && links::realPath(path, b) &&
                   links::normcase(a) == links::normcase(b);
        }
        const char* at = same ? "same" : "unknown";
        std::error_code ec;
        const auto target = AtomicFile::destination(here(path), ec);
        if (!same && !target.empty()) {
            // Nothing there is only what the folder says, and on the disk the open file is on: of a
            // drive or a share that's gone nobody knows what it has
            FileId folder;
            const auto type = fs::status(target, ec).type();
            if (type == fs::file_type::not_found) {
                if (heldId && fileIdOfPath(u8string(target.parent_path()), folder) &&
                    folder.volume == held.volume)
                    at = "missing";
            } else if (type != fs::file_type::none && type != fs::file_type::unknown) {
                at = "other";
            }
        }
        Json r = Json::object();
        r.setB("ok", true).setB("same", same).set("at", at);
        if (!target.empty()) {
            const auto was = in.str("was");
            const auto mark = FileMark::now(target, FileMark::Read::sampled, was);
            r.set("mark", mark).setB("changed", FileMark::isChanged(was, mark));
        }
        done(r.dump());
        return;
    }
    if (op == "head") {
        // The first bytes of a file the user picked: the app's Open tells the tool from them
        // (bitsmixer-sources.md 5.3) without reading the whole file as text
        std::string path = in.str("path");
        bool approved;
        {
            std::lock_guard<std::mutex> l(d->mu);
            approved = d->approved.count(path) > 0;
        }
        if (!approved) {
            done(hostError("not-approved", "only a file the user picked"));
            return;
        }
        if (flag("whole")) {
            OpenedFile opened;
            std::string error, bytes;
            if (!openForEngine(path, opened, error)) {
                done(hostError("open", error));
                return;
            }
            const bool fits = opened.size <= kMostForThePage;
            const bool read = fits && readOpened(opened, bytes, error);
            closeOpened(opened);
            if (!read) {
                done(hostError(fits ? "open" : "too-large", fits ? error : "a file this large"));
                return;
            }
            Json r = Json::object();
            r.setB("ok", true).set("data", Base64::encode(bytes));
            done(r.dump());
            return;
        }
        std::ifstream f(here(path), std::ios::binary);
        char buf[512];
        f.read(buf, sizeof buf);
        auto n = static_cast<size_t>(f.gcount());
        static const char* hx = "0123456789abcdef";
        std::string hex;
        for (size_t k = 0; k < n; ++k) {
            hex.push_back(hx[static_cast<uint8_t>(buf[k]) >> 4]);
            hex.push_back(hx[static_cast<uint8_t>(buf[k]) & 15]);
        }
        Json r = Json::object();
        r.setB("ok", true).set("hex", hex);
        done(r.dump());
        return;
    }
    if (op == "work" || op == "workMeta" || op == "workRemove" || op == "base" ||
        op == "workMove") {
        // A working copy belongs to the document's id and its file (WorkCopies.h): the
        // page names the file it has (docPath; "" for a document with no file yet), and the host
        // finds the name from the file's real path, as the approvals' owner (below)
        std::string doc = in.str("doc");
        if (workDir.empty() || !docIdOk(doc)) {
            done(hostError("bad-command", "a working copy needs a document id"));
            return;
        }
        std::error_code ec;
        fs::create_directories(u8path(workDir), ec);
        adoptOldWork(workDir);
        if (op == "workMove") {
            // Locate… (the session's file found elsewhere) and the unsaved edits opened without
            // their file: the working copy and its note go to the other file's name, never over one
            std::string from = in.str("docPath"), to = in.str("to");
            {
                std::lock_guard<std::mutex> l(d->mu);
                std::string open = u8string(
                    u8path(workDir) / u8path(bineye::bitsmixer::work::find(workDir, doc, from) +
                                             bineye::bitsmixer::work::kWorkExt));
                if (d->files.count(open)) {
                    done(hostError("failed", "the working copy is open"));
                    return;
                }
            }
            std::string error;
            done(bineye::bitsmixer::work::move(workDir, doc, from, to, error)
                     ? std::string(kOk)
                     : hostError("failed", error));
            return;
        }
        // The file a note is for: workMeta's own path, else the page's docPath
        std::string docPath = in.str("docPath");
        json_object* m = in.get("meta");
        if (op == "workMeta") {
            if (!m || json_object_get_type(m) != json_type_object) {
                done(hostError("bad-command", "workMeta needs { meta: {...} }"));
                return;
            }
            json_object* mp = nullptr;
            docPath.clear();
            if (json_object_object_get_ex(m, "path", &mp) &&
                json_object_get_type(mp) == json_type_string) {
                docPath = json_object_get_string(mp);
                std::lock_guard<std::mutex> l(d->mu);
                if (!d->approved.count(docPath) && !d->saveApproved.count(docPath)) {
                    done(hostError("not-approved", "a note names only a file the user chose"));
                    return;
                }
            }
        }
        const std::string name = bineye::bitsmixer::work::find(workDir, doc, docPath);
        fs::path p = u8path(workDir) / u8path(name + bineye::bitsmixer::work::kWorkExt);
        fs::path meta = u8path(workDir) / u8path(name + bineye::bitsmixer::work::kNoteExt);
        if (op == "work") {
            if (const std::string own = in.str("own"); !own.empty()) {
                done(openOwn(u8string(p), own));
                return;
            }
            bool create = flag("create");
            if (!create && !fs::exists(p, ec)) {
                done(hostError("not-found", "no working copy of this document"));
                return;
            }
            Json r = Json::parse(open(u8string(p), create, false));
            bineye::bitsmixer::work::Note n;
            if (bineye::bitsmixer::work::readNote(u8string(meta), n) && !n.mark.empty())
                r.set("mark", n.mark);
            done(r.dump());
            return;
        }
        if (op == "base") {
            // The user's file of a document, as its note names it: approved when it was written
            // (workMeta takes only an approved path), so it opens again after a restart
            bineye::bitsmixer::work::Note n;
            if (docPath.empty() || !bineye::bitsmixer::work::readNote(u8string(meta), n) ||
                n.path.empty() || (n.hasDoc && n.doc != doc)) {
                done(hostError("not-found", "this document has no file"));
                return;
            }
            {
                std::lock_guard<std::mutex> l(d->mu);
                d->approved.insert(n.path);
            }
            done(open(n.path, false, false));
            return;
        }
        if (op == "workMeta") {
            // The note names the document's id and its file, atomically written
            bineye::bitsmixer::work::Note n;
            n.doc = doc;
            json_object* v = nullptr;
            if (json_object_object_get_ex(m, "name", &v) &&
                json_object_get_type(v) == json_type_string)
                n.name = json_object_get_string(v);
            n.path = docPath;
            if (json_object_object_get_ex(m, "mark", &v) &&
                json_object_get_type(v) == json_type_string)
                n.mark = json_object_get_string(v);
            done(bineye::bitsmixer::work::writeNote(u8string(meta), n)
                     ? std::string(kOk)
                     : hostError("failed", "the note wasn't written"));
            return;
        }
        // workRemove: the host's handle closes; the engine closed its own before (closeFile), and
        // the files are shared for deleting. Only this file's working copy: a copy of the file
        // (the same id) has its own
        {
            std::lock_guard<std::mutex> l(d->mu);
            auto it = d->files.find(u8string(p));
            if (it != d->files.end()) {
                closeOpened(it->second.f);
                d->files.erase(it);
            }
        }
        AtomicFile::sweepUnpublished(p);
        fs::remove(p, ec);
        if (!flag("keepMeta")) fs::remove(meta, ec);
        done(kOk);
        return;
    }
    if (op == "workList") {
        Json r = Json::object();
        json_object* list = json_object_new_array();
        std::error_code ec;
        const std::string ext = ".bitsmixer.bineye";
        for (fs::directory_iterator it(u8path(workDir), ec), end; !ec && it != end;
             it.increment(ec)) {
            std::string name = u8string(it->path().filename());
            if (name.size() <= ext.size() ||
                name.compare(name.size() - ext.size(), ext.size(), ext) != 0)
                continue;
            // The name: the id, and the file's hash for a document with a file; the
            // note names the id
            std::string stem = name.substr(0, name.size() - ext.size());
            if (!docIdOk(stem)) continue;
            bineye::bitsmixer::work::Note note;
            std::string doc = bineye::bitsmixer::work::readNote(
                                  u8string(u8path(workDir) / u8path(stem + ".json")), note) &&
                                      note.hasDoc
                                  ? note.doc
                                  : stem;
            std::error_code se;
            auto size = it->file_size(se);
            json_object* e = json_object_new_object();
            json_object_object_add(e, "doc", json_object_new_string(doc.c_str()));
            json_object_object_add(e, "name", json_object_new_string(stem.c_str()));
            json_object_object_add(e, "size", json_object_new_int64(static_cast<int64_t>(size)));
            std::ifstream mf(u8path(workDir) / u8path(stem + ".json"), std::ios::binary);
            std::string text((std::istreambuf_iterator<char>(mf)),
                             std::istreambuf_iterator<char>());
            json_object* meta = text.empty() ? nullptr : json_tokener_parse(text.c_str());
            if (meta && json_object_get_type(meta) == json_type_object) {
                json_object_object_add(e, "meta", meta);
            } else if (meta) {
                json_object_put(meta);
            }
            json_object_array_add(list, e);
        }
        r.setB("ok", true).set("work", list);
        done(r.dump());
        return;
    }
    if (op == "known") {
        // Whether the host knows a path (Show in folder): a file the user picked,
        // handed over or saved to in this session, or a link the document's approvals hold (an
        // allowed network link, this session), or one of the app's own documents on this computer:
        // Words' reopened at launch was picked in an earlier session; or the file a node of the
        // document writes to. A folder is known only when a node writes into it, as it's opened
        // rather than shown in the one it's in. Anything else: not-approved.
        //   { op: "known", path, doc?, docPath?, folder? }
        std::string path = in.str("path");
        if (path.empty()) {
            done(hostError("bad-command", "known needs a path"));
            return;
        }
        bineye::bitsmixer::links::Classified c = bineye::bitsmixer::links::classify(path);
        if (c.kind == bineye::bitsmixer::links::PathKind::Refused) {
            done(hostError("refused", "this path is never read: " + c.reason));
            return;
        }
        const bool folder = json_object_get_boolean(in.get("folder"));
        try {
            const auto writer = documentOwner(in.str("doc"), in.str("docPath"));
            if (!writer.empty() && d->destinations.holds(writer, path, folder)) {
                done(kOk);
                return;
            }
        } catch (const std::exception&) {
            // The choices can't be read: the path is known by the other rules or not at all
        }
        if (folder) {
            done(hostError("not-approved", "only a folder this sheet writes to is opened"));
            return;
        }
        auto key = [](const std::string& p) { return bineye::bitsmixer::links::normcase(p); };
        {
            std::lock_guard<std::mutex> l(d->mu);
            if (d->approved.count(path) || d->saveApproved.count(path)) {
                done(kOk);
                return;
            }
        }
        const bool network = c.kind == bineye::bitsmixer::links::PathKind::Network;
        if (network ? d->approvals.has("", key(c.path)) : isDocumentName(c.path)) {
            done(kOk);
            return;
        }
        std::string doc = in.str("doc");
        std::string docPath = in.str("docPath");
        if (c.kind == bineye::bitsmixer::links::PathKind::Local && docIdOk(doc)) {
            // The approvals' owner, as for a link (below): the working copy's, or the document
            // file's when it's one the user chose
            std::string owner;
            bool chosen = docPath.empty();
            if (!chosen) {
                std::lock_guard<std::mutex> l(d->mu);
                chosen = d->approved.count(docPath) || d->saveApproved.count(docPath);
            }
            if (chosen) {
                std::string real;
                owner = docPath.empty()
                            ? bineye::bitsmixer::links::ownerKey(doc, u8string(workPath(doc)))
                            : bineye::bitsmixer::links::ownerKey(
                                  doc, bineye::bitsmixer::links::realPath(docPath, real) ? real
                                                                                         : docPath);
                if (d->approvals.has(owner, key(c.path))) {
                    done(kOk);
                    return;
                }
            }
        }
        done(hostError("not-approved",
                       "only a file picked in this session or an approved link is shown"));
        return;
    }
    if (op == "resolve" || op == "allow" || op == "linkCreated" || op == "stat" ||
        op == "approvalsCopy") {
        // Linked sources (Links.h; bitsmixer-sources.md 2.2, 7)
        std::string doc = in.str("doc");
        if (!docIdOk(doc)) {
            done(hostError("bad-command", "a link needs its document's id"));
            return;
        }
        auto& approvals = d->approvals;
        auto key = [](const std::string& p) { return bineye::bitsmixer::links::normcase(p); };
        const auto owner = documentOwner(doc, in.str("docPath"));
        if (owner.empty()) {
            done(hostError("not-approved", "a document's file is one the user chose"));
            return;
        }
        if (op == "approvalsCopy") {
            // The user's own Save As (or first Save): the approvals go with the document to the
            // file they chose in the save dialog. Never an Open: `to` must be a save target.
            std::string to = in.str("to");
            {
                std::lock_guard<std::mutex> l(d->mu);
                if (to.empty() || !d->saveApproved.count(to)) {
                    done(hostError("not-approved",
                                   "approvals follow a document only to a file "
                                   "the user saved it to"));
                    return;
                }
            }
            const auto target = documentOwner(doc, to);
            try {
                d->destinations.copy(owner, target, [&] { approvals.copy(owner, target); });
                if (d->onSavedAs) d->onSavedAs(owner, target);
                done(kOk);
            } catch (const std::exception& e) {
                done(hostError(
                    "save-choice",
                    std::string("The link approvals and save destinations were not copied. ") +
                        e.what()));
            }
            return;
        }
        if (op == "allow" || op == "linkCreated") {
            std::string path = in.str("path");
            bineye::bitsmixer::links::Classified c = bineye::bitsmixer::links::classify(path);
            if (c.kind == bineye::bitsmixer::links::PathKind::Refused) {
                done(hostError("refused", "this path is never read: " + c.reason));
                return;
            }
            if (op == "linkCreated") {
                std::lock_guard<std::mutex> l(d->mu);
                if (!d->approved.count(path) && !d->saveApproved.count(path)) {
                    done(hostError("not-approved", "a link is made from a file the user chose"));
                    return;
                }
            }
            std::vector<std::string> keys{key(c.path)};
            // A file on a mapped drive has its real path on the share, and is the one allowed
            const auto share = bineye::bitsmixer::links::onShare(c.path);
            if (!share.empty()) keys.push_back(key(share));
            std::string real;
            // The user's own link: its real path too (they picked it). An allowed link's real
            // path is checked at its resolve, and asked about when it differs.
            if (op == "linkCreated" && bineye::bitsmixer::links::realPath(c.path, real))
                keys.push_back(key(real));
            if (in.has("real")) keys.push_back(key(in.str("real")));
            approvals.add(owner, keys);
            done(kOk);
            return;
        }
        if (op == "stat") {
            // A focus check (3.1 (b)): only an approved path, never a network one not allowed
            std::string path = in.str("path");
            bineye::bitsmixer::links::Classified c = bineye::bitsmixer::links::classify(path);
            if (c.kind == bineye::bitsmixer::links::PathKind::Refused ||
                !approvals.has(owner, key(c.path))) {
                done(hostError("not-approved", "not an approved link"));
                return;
            }
            OpenedFile f;
            std::string error;
            Json r = Json::object();
            r.setB("ok", true);
            if (openForEngine(c.path, f, error)) {
                r.setB("exists", true)
                    .setU("size", f.size)
                    .set("mtime", bineye::bitsmixer::links::stampTime(f.stamp));
                closeOpened(f);
            } else {
                r.setB("exists", false).set("error", error);
            }
            done(r.dump());
            return;
        }
        // resolve: { doc, docPath?, ref: { name, path?: { relative?, absolute?, platform? } },
        //   read? }; with `read`, the page gets the file's bytes (a link to a value in a Words
        //   document) and the engine nothing
        std::string docPath = in.str("docPath");
        json_object* ref = in.get("ref");
        auto refStr = [&](json_object* o, const char* k) {
            json_object* v = nullptr;
            return o && json_object_object_get_ex(o, k, &v) &&
                           json_object_get_type(v) == json_type_string
                       ? std::string(json_object_get_string(v))
                       : std::string();
        };
        json_object* pathObj = nullptr;
        if (ref) json_object_object_get_ex(ref, "path", &pathObj);
        std::string name = refStr(ref, "name"), relative = refStr(pathObj, "relative"),
                    absolute = refStr(pathObj, "absolute"), platform = refStr(pathObj, "platform");
#ifdef _WIN32
        const bool samePlatform = platform.empty() || platform == "windows";
#else
        const bool samePlatform = platform.empty() || platform == "posix";
#endif
        std::string dir =
            docPath.empty() ? std::string() : bineye::bitsmixer::links::parentOf(docPath);
        struct Cand {
            std::string path, tag;
        };
        std::vector<Cand> cands;
        // The order of 2.2: relative (the sheet moved with its folder), absolute, then a file of
        // the same name in the sheet's folder
        if (!relative.empty() && !dir.empty())
            cands.push_back({bineye::bitsmixer::links::join(dir, relative), "relative"});
        if (!absolute.empty() && samePlatform) cands.push_back({absolute, "absolute"});
        if (!name.empty() && !dir.empty() && name.find_first_of("/\\") == std::string::npos)
            cands.push_back({bineye::bitsmixer::links::join(dir, name), "name"});
        std::string firstAsk, askReal, refusedReason;
        bool askNetwork = false;
        Json tried = Json(json_object_new_array());
        for (auto& cand : cands) {
            bineye::bitsmixer::links::Classified c = bineye::bitsmixer::links::classify(cand.path);
            if (c.kind == bineye::bitsmixer::links::PathKind::Refused) {
                if (cand.tag != "name") {
                    // The link itself names a path that's never read (a device, a stream): it's
                    // refused, not offered for approval through the same-name fallback
                    Json r = Json::object();
                    r.setB("ok", true).set("state", "unsupported-here").set("why", c.reason);
                    r.set("path", cand.path);
                    done(r.dump());
                    return;
                }
                if (refusedReason.empty()) refusedReason = c.reason;
                continue;
            }
            const auto isNetwork = [](const std::string& path) {
                return bineye::bitsmixer::links::classify(path).kind ==
                       bineye::bitsmixer::links::PathKind::Network;
            };
            if (!approvals.has(owner, key(c.path))) {
                // The same-name fallback is a convenience: it's tried only when approved, and never
                // asked about on its own
                if (cand.tag == "name") continue;
                // Not read, not even stat'ed (7.1): only named, for the user to allow
                if (firstAsk.empty()) {
                    firstAsk = c.path;
                    askNetwork = isNetwork(c.path);
                }
                continue;
            }
            json_object_array_add(tried.o, json_object_new_string(c.path.c_str()));
            std::string real;
            if (!bineye::bitsmixer::links::realPath(c.path, real))
                continue; // not there: the next candidate
            bool realOk = bineye::bitsmixer::links::normcase(real) ==
                              bineye::bitsmixer::links::normcase(c.path) ||
                          approvals.has(owner, key(real));
            if (!realOk) {
                // A link that points elsewhere (a symlink, a junction): asked again, naming it
                if (firstAsk.empty()) {
                    firstAsk = c.path;
                    askReal = real;
                    askNetwork = isNetwork(c.path) || isNetwork(real);
                }
                continue;
            }
            OpenedFile f;
            std::string error;
            if (!openForEngine(real, f, error)) {
                Json r = Json::object();
                r.setB("ok", true).set("state", "blocked").set("path", c.path).set("reason", error);
                if (error.find("(225)") != std::string::npos)
                    r.set("why", "virus");
                else if (error.find("(32)") != std::string::npos ||
                         error.find("(33)") != std::string::npos)
                    r.set("why", "locked");
                else if (error == "not a regular file")
                    r.set("state", "unsupported-here").set("why", "notRegular");
                else
                    r.set("why", "denied");
                done(r.dump());
                return;
            }
            if (flag("read")) {
                std::string bytes;
                const bool fits = f.size <= kMostForThePage;
                const bool read = fits && readOpened(f, bytes, error);
                closeOpened(f);
                Json r = Json::object();
                r.setB("ok", true).set("path", c.path);
                if (isNetwork(c.path)) r.setB("network", true);
                if (!fits) {
                    r.set("state", "unsupported-here").set("why", "tooLarge");
                } else if (!read) {
                    r.set("state", "blocked").set("why", "denied").set("reason", error);
                } else {
                    r.set("state", "ready").setU("size", f.size).set("real", real);
                    r.set("mtime", bineye::bitsmixer::links::stampTime(f.stamp));
                    r.set("data", Base64::encode(bytes));
                }
                done(r.dump());
                return;
            }
            std::string id;
            {
                std::lock_guard<std::mutex> l(d->mu);
                auto it = d->files.find(real);
                if (it != d->files.end()) {
                    closeOpened(it->second.f);
                    d->files.erase(it);
                }
                id = "f" + std::to_string(d->nextFile++);
                d->files[real] = Impl::FileRec{id, f, false};
            }
            intptr_t handle = f.handle;
            std::string stamp = f.stamp;
            uint64_t size = f.size;
            d->post([d, id, handle, stamp, size] {
                Impl::InstancePtr inst;
                {
                    std::lock_guard<std::mutex> l(d->mu);
                    if (!d->cur || d->cur->dead) return;
                    inst = d->cur;
                }
                d->sendFile(inst, id, handle, stamp, size);
            });
            Json r = Json::object();
            r.setB("ok", true).set("state", "ready").set("file", id).setU("size", size);
            r.set("mtime", bineye::bitsmixer::links::stampTime(stamp))
                .set("path", c.path)
                .set("real", real);
            r.set("via", cand.tag);
            if (isNetwork(c.path)) r.setB("network", true);
            done(r.dump());
            return;
        }
        Json r = Json::object();
        r.setB("ok", true);
        if (!firstAsk.empty()) {
            r.set("state", "awaiting-approval").set("path", firstAsk).setB("network", askNetwork);
            if (!askReal.empty()) r.set("real", askReal);
        } else if (!refusedReason.empty() && json_object_array_length(tried.o) == 0) {
            r.set("state", "unsupported-here").set("why", refusedReason);
        } else if (cands.empty()) {
            r.set("state", "unsupported-here")
                .set("why", samePlatform ? "noPath" : "otherPlatform");
        } else {
            r.set("state", "missing");
        }
        r.set("tried", tried.o);
        tried.o = nullptr;
        done(r.dump());
        return;
    }
    if (op == "close") {
        std::string id = in.str("file");
        bool found = false;
        // A Save As that failed: the new file it made goes, never one that was there
        std::string made;
        {
            std::lock_guard<std::mutex> l(d->mu);
            for (auto it = d->files.begin(); it != d->files.end(); ++it) {
                if (it->second.id == id && it->second.destination.empty()) {
                    if (it->second.made && flag("discard")) made = it->first;
                    closeOpened(it->second.f);
                    d->files.erase(it);
                    found = true;
                    break;
                }
            }
        }
        if (!found) {
            done("{\"ok\":true,\"found\":false}");
            return;
        }
        // The engine's handle (a duplicate) goes with its closeFile
        Json c = Json::object();
        c.set("cmd", "closeFile").set("file", id);
        command(c.dump(), [done, made](const std::string&) {
            std::error_code ec;
            if (!made.empty()) fs::remove(here(made), ec);
            done("{\"ok\":true,\"found\":true}");
        });
        return;
    }
    done(hostError("bad-command", "unknown document file operation: " + op));
}

std::string EngineHost::takeBytes(const std::string& id, const std::string& base64, bool last,
                                  bool drop) {
    auto* d = impl_.get();
    std::string bytes;
    if (!Base64::decode(base64, bytes)) return hostError("bad-command", "a piece's data is base64");
    std::string made = id;
    fs::path path;
    std::error_code ec;
    {
        std::lock_guard<std::mutex> l(d->mu);
        auto it = d->taking.find(id);
        if (it == d->taking.end()) {
            if (!id.empty()) return hostError("not-found", "no such file is being taken");
            const auto beside = takenBeside(d->workDir);
            fs::create_directories(beside.parent_path(), ec);
            const auto temp = AtomicFile::reserve(beside, ec);
            if (temp.path.empty())
                return hostError(ec == std::errc::no_space_on_device ? "disk-full" : "open-failed",
                                 ec.message());
            made = "t" + std::to_string(d->nextFile++);
            it = d->taking.emplace(made, Impl::Taking{temp.path, {}}).first;
            it->second.out.open(temp.path, std::ios::binary | std::ios::trunc);
        }
        if (drop) {
            d->dropTaken(it);
            return kOk;
        }
        auto& [at, out] = it->second;
        out.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
        out.flush();
        if (!out) {
            const auto space = fs::space(at, ec);
            const bool full = !ec && space.available < bytes.size();
            d->dropTaken(it);
            return hostError(full ? "disk-full" : "open-failed", "the file's bytes aren't written");
        }
        if (!last) {
            Json r = Json::object();
            r.setB("ok", true).set("id", made);
            return r.dump();
        }
        out.close();
        path = at;
        d->taking.erase(it);
    }
    return d->giveTaken(path, made);
}

std::string EngineHost::giveBytes(std::string_view bytes, std::string_view more) {
    auto* d = impl_.get();
    std::error_code ec;
    AtomicFile::StagingFile temp;
    std::string made;
    {
        std::lock_guard<std::mutex> l(d->mu);
        const auto beside = takenBeside(d->workDir);
        fs::create_directories(beside.parent_path(), ec);
        temp = AtomicFile::reserve(beside, ec);
        made = "t" + std::to_string(d->nextFile++);
    }
    if (temp.path.empty()) return hostError("open-failed", ec.message());
    {
        std::ofstream out(temp.path, std::ios::binary | std::ios::trunc);
        out.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
        out.write(more.data(), static_cast<std::streamsize>(more.size()));
        out.flush();
        if (!out) {
            out.close();
            fs::remove(temp.path, ec);
            return hostError("open-failed", "the file's bytes aren't written");
        }
    }
    return d->giveTaken(temp.path, made);
}

void EngineHost::setFollowers(
    std::function<void()> onPage,
    std::function<void(const std::string&, const std::string&)> onSavedAs) {
    std::lock_guard<std::mutex> l(impl_->mu);
    impl_->onPage = std::move(onPage);
    impl_->onSavedAs = std::move(onSavedAs);
}

uint64_t EngineHost::edits() const {
    return impl_->edits;
}

std::optional<std::string> EngineHost::pathOf(const std::string& file) const {
    auto* d = impl_.get();
    std::lock_guard<std::mutex> l(d->mu);
    for (const auto& [path, record] : d->files) {
        // A dropped or pasted file has none: its key is a name no file has
        if (record.id == file) return path.find('\n') == std::string::npos ? path : std::string();
    }
    return std::nullopt;
}

std::string EngineHost::openFile(const std::string& utf8Path) {
    auto* d = impl_.get();
    {
        std::lock_guard<std::mutex> l(d->mu);
        if (!d->approved.count(utf8Path)) {
            return hostError("not-approved", "only a file the user picked can go to the engine");
        }
    }
    OpenedFile f;
    std::string error;
    if (!openForEngine(utf8Path, f, error)) return hostError("open-failed", error);
    {
        std::lock_guard<std::mutex> l(d->mu);
        auto it = d->files.find(utf8Path);
        if (it != d->files.end() && it->second.f.stamp == f.stamp) {
            // The same file, unchanged: its id stays, and its open handle
            closeOpened(f);
            Json r = Json::object();
            r.setB("ok", true).set("file", it->second.id).setU("size", it->second.f.size);
            return r.dump();
        }
    }
    return d->giveFile(utf8Path, f);
}

std::string EngineHost::info() {
    auto* d = impl_.get();
    std::lock_guard<std::mutex> l(d->mu);
    Json r = Json::object();
    bool running = d->cur && !d->cur->dead;
    r.setB("running", running).setI("pid", running ? d->cur->pid : 0).setI("starts", d->starts);
    r.setU("protocol", bineye::bitsmixer::proto::kVersion).setU("budget", d->cfg.budget);
    r.setU("osLimit", d->osLimit()).setU("slotSize", d->cfg.schemeSlotSize);
    r.set("lastStartMs", json_object_new_double(d->lastStartMs));
    if (running) r.set("limit", d->cur->limitNote);
    return r.dump();
}

void EngineHost::abandon() {
    impl_->abandoned = true;
    long pid = impl_->livePid.exchange(0);
    if (pid > 0) killPid(pid);
}

bool EngineHost::kill() {
    auto* d = impl_.get();
    if (!d->cfg.test) return false;
    std::lock_guard<std::mutex> l(d->mu);
    if (!d->cur || d->cur->dead) return false;
    d->cur->killedByHost = true;
    d->cur->killedAt = Clock::now();
    killEngine(d->cur->proc);
    return true;
}

void EngineHost::sendTest(const std::string& json, ReplyFn done) {
    auto* d = impl_.get();
    if (!d->cfg.test) {
        done(hostError("refused", "test frames need --bm-selftest"));
        return;
    }
    d->post([d, json, done]() mutable {
        auto inst = d->ensureStarted();
        if (!inst) {
            done(hostError("engine-gone", "the engine could not start", "start", 0));
            return;
        }
        uint64_t id = d->nextId++;
        d->register_(inst, id, Impl::Pending{std::move(done)});
        d->send(inst, Kind::Test, id, json);
    });
}

void EngineHost::sendRaw(const std::string& framesJson, ReplyFn done) {
    auto* d = impl_.get();
    if (!d->cfg.test) {
        done(hostError("refused", "raw frames need --bm-selftest"));
        return;
    }
    d->post([d, framesJson, done]() mutable {
        auto inst = d->ensureStarted();
        Json frames = Json::parse(framesJson);
        if (!inst || !frames.o || json_object_get_type(frames.o) != json_type_array) {
            done(hostError("bad-request", "frames: an array, and a running engine"));
            return;
        }
        size_t n = json_object_array_length(frames.o);
        struct Collect {
            std::mutex m;
            std::vector<std::string> replies;
            size_t left;
            ReplyFn done;
        };
        auto c = std::make_shared<Collect>();
        c->replies.resize(n);
        c->left = n;
        c->done = std::move(done);
        auto finish = [c] {
            json_object* arr = json_object_new_array();
            for (auto& r : c->replies) {
                json_object* p = json_tokener_parse(r.c_str());
                json_object_array_add(arr, p ? p : json_object_new_string(r.c_str()));
            }
            Json out(arr);
            c->done(out.dump());
        };
        for (size_t k = 0; k < n; ++k) {
            Json spec(json_object_get(json_object_array_get_idx(frames.o, k)));
            uint64_t kind = 2, magic = bineye::bitsmixer::proto::kMagic, size = 0;
            spec.u64("kind", kind);
            spec.u64("magic", magic);
            std::string payload = spec.str("payload");
            if (spec.u64("size", size)) payload.assign(static_cast<size_t>(size), ' ');
            uint64_t id = d->nextId++;
            d->register_(inst, id, Impl::Pending{[c, k, finish](const std::string& r) {
                             bool last;
                             {
                                 std::lock_guard<std::mutex> l(c->m);
                                 c->replies[k] = r;
                                 last = --c->left == 0;
                             }
                             if (last) finish();
                         }});
            std::lock_guard<std::mutex> l(inst->proc.channel.writeMutex);
            inst->proc.channel.writeRaw(static_cast<Kind>(kind), id, payload, -1,
                                        static_cast<uint32_t>(magic));
        }
        if (n == 0) finish();
    });
}

void EngineHost::protocolMismatchProbe(ReplyFn done) {
    auto* d = impl_.get();
    std::thread([d, done] {
        EngineProcess p;
        SpawnOptions o;
        o.exe = selfExePath();
        o.args = {"--engine"};
        std::string error, note;
        auto t0 = Clock::now();
        if (!spawnEngine(o, p, error, note)) {
            done(hostError("start", error));
            return;
        }
        Json hello = Json::object();
        hello.setU("protocol", bineye::bitsmixer::proto::kVersion + 1000)
            .setU("budget", d->cfg.budget);
        p.channel.write(Kind::Hello, 1, hello.dump());
        bineye::bitsmixer::proto::Frame f;
        bool tooLarge = false;
        std::string reply = p.channel.read(f, tooLarge) ? f.payload : std::string("null");
        int code = -1;
        if (!waitEngine(p, 5000, code)) {
            killEngine(p);
            waitEngine(p, 3000, code);
        }
        double ms = msSince(t0);
        closeEngine(p);
        Json r = Json::object();
        json_object* parsed = json_tokener_parse(reply.c_str());
        r.set("reply", parsed ? parsed : json_object_new_string(reply.c_str()));
        r.setI("exitCode", code).set("ms", json_object_new_double(ms));
        done(r.dump());
    }).detach();
}

void EngineHost::shutdown() {
    auto* d = impl_.get();
    // A second call (the exit handler after main's) returns at once, before any wait
    if (d->shutDown.exchange(true)) return;
    {
        // The chain library's operations: their lock waits end now (cancelled), and each answers
        // before the app goes on closing
        std::unique_lock<std::mutex> l(d->libraryMu);
        d->libraryStop = true;
        if (!d->libraryCv.wait_for(l, std::chrono::seconds(10), [d] { return d->libraryOps == 0; }))
            std::fprintf(stderr, "bitsmixer: %d library operations still running at exit\n",
                         d->libraryOps);
    }
    Impl::InstancePtr inst;
    {
        std::lock_guard<std::mutex> l(d->qmu);
        if (d->stopping) return;
        d->stopping = true;
        d->qcv.notify_all();
    }
    if (d->worker.joinable()) d->worker.join();
    {
        std::lock_guard<std::mutex> l(d->mu);
        inst = d->cur;
    }
    if (inst) {
        // The reader sees the channel close and reaps the engine (died()); a second wait here would
        // find it reaped already on POSIX
        inst->byeSent = true;
        inst->proc.channel.write(Kind::Bye, 0, "{}");
        for (int k = 0; k < 100; ++k) {
            {
                std::lock_guard<std::mutex> l(d->mu);
                if (inst->dead) break;
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(10));
        }
        bool dead;
        {
            std::lock_guard<std::mutex> l(d->mu);
            dead = inst->dead;
        }
        if (!dead) killEngine(inst->proc);
        if (inst->reader.joinable()) inst->reader.join();
    }
    d->joinGraveyard();
    std::unique_lock<std::mutex> l(d->mu);
    // A copy stopped here would leave the user's file half old and half new, and nobody to say so
    d->copied.wait(l, [d] { return d->copies == 0; });
    for (auto& [path, rec] : d->files) {
        closeOpened(rec.f);
        if (!rec.destination.empty() || rec.created) {
            std::error_code ec;
            std::filesystem::remove(std::filesystem::u8path(path), ec);
        }
    }
    d->files.clear();
    while (!d->taking.empty()) d->dropTaken(d->taking.begin());
    destroyRegion(d->scheme);
}

} // namespace bineye::bitsmixer::host

// BitsMixer's engine in the web worker (docs/en/architecture/bitsmixer/WEB.md): the session
// (session/session.h) behind a small C API that the worker's script calls
// (src-shared/typescript/tools/bitsmixer/web/engine-worker.ts). The desktop's engine process does
// the same over its pipe (src-bin/bitsmixer/EngineMain.cpp); this is its single-threaded form:
//
// - one thread: the worker's. Nothing runs by itself; the worker calls bm_pump() between its
//   messages, one slice at a time (a sliced executor of 1-chunk slices), so a window request or a
//   cancel waits at most one slice (ENGINE.md, "Slices");
// - commands come as JSON and their replies go back as JSON, the same commands as HOST.md's;
// - a finished request's window is copied into one buffer of the engine's (bm_window_ptr), from
//   which the worker copies it into a buffer it transfers to the page;
// - every argument is checked: a bad message ends the message, never the engine (WEB.md,
//   "Hostile input").
//
// Strings returned are valid until the next call. Numbers that may pass 2^32 (offsets, ids) come
// as doubles, exact up to 2^53, which the worker checks they stay under.
#include "engine/errors.h"
#include "engine/executor.h"
#include "core/op_memory.h"
#include "core/platform.h"
#include "core/rope.h"
#include "core/small_blocks_web.h"
#include "session/replies.h"
#include "session/session.h"

#include <emscripten/emscripten.h>
#include <malloc.h>
#include <nlohmann/json.hpp>

#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <memory>
#include <new>
#include <optional>
#include <string>
#include <thread>
#include <utility>
#include <vector>

using json = nlohmann::json;
using bineye::bitsmixer::errorReply;

namespace bineye::plat {
// platform_web.cpp: the chunk buffers handed out, and the ones in its pool
uint64_t webChunkBytes();
uint64_t webPoolBytes();
} // namespace bineye::plat

namespace {

// The largest window one reply carries (the transport's maxPiece, WEB.md)
constexpr size_t kMaxPiece = 4u << 20;
constexpr double kMaxSafe = 9007199254740991.0; // 2^53 - 1

std::unique_ptr<bineye::bitsmixer::Session> g_session;
std::string g_out;       // the last returned string that was built
const char* g_last = ""; // the last returned one
uint8_t* g_window = nullptr;
// Finished windows, by request id, until the worker has copied them
std::map<uint64_t, bineye::Rope> g_windows;
// Finished requests bm_take() hasn't told the worker of yet
std::vector<bineye::bitsmixer::Completion> g_done;
// Test only (the self-test): memory held outside the budget, and a slice that blocks
std::vector<void*> g_held;
bool g_test = false;
double g_stallMs = 0;

const char* out(std::string s) {
    g_out = std::move(s);
    return g_last = g_out.c_str();
}

// A text that takes no memory, for the handler of a failed allocation
const char* fixed(const char* text) {
    return g_last = text;
}
constexpr const char* kNoMemoryReply =
    R"({"ok":false,"error":{"code":"failed","message":"out of memory"}})";
// The same for a request that had its answer: the node's error
constexpr const char* kNoMemoryOutcome =
    R"({"ok":true,"outcome":"error","state":"error",)"
    R"("error":{"key":"engine.errors.limitNoMemory","values":{}}})";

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

bool safeId(double v) {
    return std::isfinite(v) && v >= 1 && v <= kMaxSafe && std::floor(v) == v;
}

bool getU64(const json& j, const char* name, uint64_t& v) {
    auto it = j.find(name);
    if (it == j.end()) return false;
    if (it->is_number_unsigned()) {
        v = it->get<uint64_t>();
        return true;
    }
    if (it->is_number_integer()) {
        int64_t x = it->get<int64_t>();
        if (x < 0) return false;
        v = static_cast<uint64_t>(x);
        return true;
    }
    return false;
}

// Memory for a call to end with once there's no other: a json value takes some to be destroyed, and
// ends the engine without it. The first allocation that fails gets it, the next one throws
constexpr size_t kReserve = 128u << 10;
void* g_reserve = nullptr;
void giveReserve() {
    if (!g_reserve) throw std::bad_alloc();
    ::operator delete(std::exchange(g_reserve, nullptr));
}

// For a call from the worker: an allocation of its own that fails drops cached values first, as
// one of a slice's does, and gives the reserve back when none is left. Without a reserve (`!room`)
// the call builds nothing
struct Evicting {
    std::optional<bineye::OpMemoryScope> scope;
    bool room;
    Evicting() {
        if (g_session) scope.emplace(g_session->store());
        if (!g_reserve) g_reserve = ::operator new(kReserve, std::nothrow);
        room = g_reserve != nullptr;
    }
};

// Runs a command body; any error is the command's
template <typename F>
const char* guarded(F&& f) {
    const Evicting memory;
    if (!memory.room) return fixed(kNoMemoryReply);
    try {
        try {
            return out(f().dump());
        } catch (const std::bad_alloc&) {
            throw;
        } catch (const std::exception&) {
            return out(bineye::bitsmixer::caughtErrorReply().dump());
        }
    } catch (const std::bad_alloc&) {
        // Of the command's, or of its error's reply
        return fixed(kNoMemoryReply);
    }
}

// A finished request's or write's message; a value's window goes to g_windows
json completionJson(const bineye::bitsmixer::Completion& c) {
    if (c.isWrite) {
        json r = bineye::bitsmixer::writeReply(c);
        r["rid"] = c.rid;
        r["write"] = true;
        return r;
    }
    json r{{"rid", c.rid},
           {"ok", true},
           {"outcome", outcomeName(c.outcome)},
           {"state", bineye::bitsmixer::nodeStateName(c.status.state)}};
    if (c.outcome == bineye::bitsmixer::Ticket::Outcome::Value) {
        r["length"] = std::min<uint64_t>(c.window.size(), kMaxPiece);
        r["size"] = c.size;
        if (c.formats) r["formats"] = bineye::bitsmixer::Session::formatsToJson(*c.formats);
        if (!c.status.cutLimit.empty()) {
            r["cut"] = json{{"limit", c.status.cutLimit}, {"value", c.status.cutValue}};
        }
        g_windows[c.rid] = c.window;
    } else if (c.outcome == bineye::bitsmixer::Ticket::Outcome::Error) {
        r["error"] = bineye::bitsmixer::Session::errorJson(c.status.errorKey, c.status.errorValues,
                                                           c.status.errorNode);
    }
    if (c.status.repeat.on) r["repeat"] = bineye::bitsmixer::Session::repeatToJson(c.status.repeat);
    if (c.status.lift.on) r["lift"] = bineye::bitsmixer::Session::liftToJson(c.status.lift);
    return r;
}

// The finished requests' replies when there's no memory to build them, though no cached value is
// left to drop: the error, in memory of their own. What doesn't fit comes with the next call.
const char* noMemoryReplies() {
    static char text[4096];
    size_t at = 0, told = 0;
    text[at++] = '[';
    for (; told < g_done.size() && at + 200 < sizeof text; ++told) {
        const auto rid = static_cast<unsigned long long>(g_done[told].rid);
        g_windows.erase(rid);
        at += static_cast<size_t>(
            std::snprintf(text + at, sizeof text - at,
                          "%s{\"rid\":%llu,\"ok\":true,\"outcome\":\"error\",\"state\":\"error\","
                          "\"error\":{\"key\":\"engine.errors.limitNoMemory\",\"values\":{}}}",
                          told ? "," : "", rid));
    }
    std::memcpy(text + at, "]", 2);
    g_done.erase(g_done.begin(), g_done.begin() + static_cast<std::ptrdiff_t>(told));
    return text;
}

} // namespace

extern "C" {

// { budget, spillLimit, spillFolder?, chunkSize?, test? } -> "" when the engine is up, else the
// reason. The worker made the spill folder, its lock and its file before this (WEB.md).
EMSCRIPTEN_KEEPALIVE const char* bm_init(const char* configJson) {
    // Once, below an OpMemoryScope's own, which asks this one when nothing is left to evict
    [[maybe_unused]] static const auto before = std::set_new_handler(giveReserve);
    try {
        json c = json::parse(configJson);
        bineye::bitsmixer::SessionConfig sc;
        sc.sliced = true;
        sc.sliceChunks = 1;
        sc.pieceBytes = 256u << 10;
        uint64_t v = 0;
        if (getU64(c, "budget", v) && v > 0) sc.store.memoryBudget = v;
        if (getU64(c, "spillLimit", v)) sc.store.spillLimit = v;
        if (getU64(c, "chunkSize", v) && v >= 4096 && v <= (16u << 20)) {
            sc.store.chunkSize = static_cast<size_t>(v);
        }
        if (c.contains("spillFolder") && c["spillFolder"].is_string() &&
            !c["spillFolder"].get<std::string>().empty()) {
            sc.store.spillFolder = c["spillFolder"].get<std::string>();
            sc.store.spill = true;
        } else {
            sc.store.spill = false;
        }
        // Waiting for another thread to release memory means nothing with one thread
        sc.store.waitMs = 0;
        g_test = c.value("test", false);
        g_session = std::make_unique<bineye::bitsmixer::Session>(sc);
        if (!g_window) g_window = static_cast<uint8_t*>(std::malloc(kMaxPiece));
        if (!g_window) return out("no memory for the window buffer");
        g_done.reserve(64);
        return out("");
    } catch (const std::exception& e) {
        return out(std::string("the engine did not start: ") + e.what());
    }
}

// Ends the engine: the store closes its spill file (truncated, platform_web.cpp)
EMSCRIPTEN_KEEPALIVE void bm_shutdown() {
    g_windows.clear();
    g_done.clear();
    g_session.reset();
}

// A command (load, edit, status, stats, closeFile): its reply, { ok, ... }
EMSCRIPTEN_KEEPALIVE const char* bm_command(const char* text) {
    return guarded([&]() -> json {
        if (!g_session) return errorReply("bad-command", "the engine isn't started");
        json j = json::parse(text);
        if (!j.is_object()) return errorReply("bad-json", "a command is a JSON object");
        auto it = j.find("cmd");
        if (it == j.end() || !it->is_string()) {
            return errorReply("bad-command", "a command is { cmd: <name> }");
        }
        if (*it == "closeFile") {
            if (!j.contains("file") || !j["file"].is_string())
                throw bineye::bitsmixer::FormError("closeFile needs a file id");
            return json{{"ok", true}, {"found", g_session->removeFile(j["file"])}};
        }
        if (*it == "request" || *it == "cancel") {
            return errorReply("bad-command", "requests and cancels are messages of their own");
        }
        json r = g_session->command(j);
        r["ok"] = true;
        return r;
    });
}

// { node, port?, offset, length, priority?, pin? } as request `rid` -> "" when it's pending, else
// the error reply. Its answer comes from bm_take().
EMSCRIPTEN_KEEPALIVE const char* bm_request(double rid, const char* text) {
    const char* r = guarded([&]() -> json {
        if (!safeId(rid)) return errorReply("bad-request", "a request id is 1..2^53");
        if (!g_session) return errorReply("bad-command", "the engine isn't started");
        json j = json::parse(text);
        if (!j.is_object()) return errorReply("bad-json", "a request is a JSON object");
        bineye::bitsmixer::Request rq;
        if (!j.contains("node") || !j["node"].is_string())
            throw bineye::bitsmixer::FormError("request: node");
        rq.node = j["node"].get<std::string>();
        if (j.contains("port")) {
            if (!j["port"].is_string())
                throw bineye::bitsmixer::FormError("request: port must be a string");
            rq.port = j["port"].get<std::string>();
        }
        uint64_t offset = 0, length = 0;
        if (!getU64(j, "offset", offset) || !getU64(j, "length", length)) {
            throw bineye::bitsmixer::FormError("request: offset and length are numbers >= 0");
        }
        if (length == 0 || length > kMaxPiece) {
            throw bineye::bitsmixer::FormError("request: length must be 1..4 MiB");
        }
        if (offset > static_cast<uint64_t>(kMaxSafe) - length) {
            throw bineye::bitsmixer::FormError("request: offset + length is past 2^53");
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
            uint64_t v = 0;
            if (!getU64(j, k, v)) throw bineye::bitsmixer::FormError(std::string("request: ") + k);
            (k[0] == 'i' ? rq.item : rq.pass) = v;
        }
        rq.offset = offset;
        rq.length = length;
        auto id = static_cast<uint64_t>(rid);
        if (g_windows.count(id))
            throw bineye::bitsmixer::FormError("request: this id is pending already");
        g_session->request(id, rq, id);
        return json{{"ok", true}};
    });
    return std::strcmp(r, "{\"ok\":true}") == 0 ? out("") : r;
}

// A stretch of a node's output into a save target, as write `rid` (Session::write) -> "" when it's
// pending, else the error reply. Its answer comes from bm_take(), a cancel names it as a request.
EMSCRIPTEN_KEEPALIVE const char* bm_write(double rid, const char* text) {
    const char* r = guarded([&]() -> json {
        if (!safeId(rid)) return errorReply("bad-request", "a request id is 1..2^53");
        if (!g_session) return errorReply("bad-command", "the engine isn't started");
        json j = json::parse(text);
        if (!j.is_object()) return errorReply("bad-json", "a write is a JSON object");
        auto id = static_cast<uint64_t>(rid);
        g_session->write(id, j, id);
        return json{{"ok", true}};
    });
    return std::strcmp(r, "{\"ok\":true}") == 0 ? out("") : r;
}

// Cancels a pending request: it completes as cancelled. 1 if it was pending.
EMSCRIPTEN_KEEPALIVE int bm_cancel(double rid) {
    if (!g_session || !safeId(rid)) return 0;
    const Evicting memory;
    try {
        return g_session->cancel(static_cast<uint64_t>(rid)) ? 1 : 0;
    } catch (const std::bad_alloc&) {
        return 0; // not cancelled: its answer comes
    }
}

// The requests finished since the last call, some of them where there are many: the host calls it
// until it gives none. [{ rid, ok, outcome, state, length?, size?, cut?,
// error?, repeat? }], and a write's reply with its `rid` and `write`. A value's window waits in the
// engine for bm_window_copy().
EMSCRIPTEN_KEEPALIVE const char* bm_take() {
    if (!g_session) return out("[]");
    const Evicting memory;
    try {
        // The most answers one call gives: room taken as the engine starts
        g_session->takeCompletions(g_done);
        if (!memory.room) return noMemoryReplies();
        json all = json::array();
        for (const auto& c : g_done) all.push_back(completionJson(c));
        out(all.dump());
        g_done.clear();
        return g_last;
    } catch (const std::bad_alloc&) {
        return noMemoryReplies();
    }
}

// The buffer windows are copied into (kMaxPiece bytes)
EMSCRIPTEN_KEEPALIVE uint8_t* bm_window_ptr() {
    return g_window;
}

EMSCRIPTEN_KEEPALIVE const char* bm_detect_formats(const uint8_t* bytes, size_t size,
                                                   int complete) {
    bineye::detect::Source source{
        size, bytes,
        [](const void* ptr, uint64_t offset, size_t length, uint8_t* destination) {
            std::memcpy(destination, static_cast<const uint8_t*>(ptr) + offset, length);
            return length;
        },
        complete != 0};
    return out(bineye::bitsmixer::Session::formatsToJson(bineye::detect::detect(source)).dump());
}

// Copies a finished window into the buffer and forgets it: its length, or -1 (an error reply's
// JSON is then in bm_last()). Reading it may need the spill or the input: an error there is the
// request's.
EMSCRIPTEN_KEEPALIVE double bm_window_copy(double rid) {
    size_t n = 0;
    bool copied = false;
    guarded([&]() -> json {
        const auto it = safeId(rid) ? g_windows.find(static_cast<uint64_t>(rid)) : g_windows.end();
        if (it == g_windows.end()) return errorReply("bad-request", "no such window");
        const bineye::Rope w = std::move(it->second);
        g_windows.erase(it);
        n = static_cast<size_t>(std::min<uint64_t>(w.size(), kMaxPiece));
        try {
            w.read(0, n, g_window);
        } catch (const std::bad_alloc&) {
            throw;
        } catch (const std::exception&) {
            return bineye::bitsmixer::failedWindowReply(json::object());
        }
        copied = true;
        return nullptr;
    });
    if (g_last == kNoMemoryReply) fixed(kNoMemoryOutcome);
    return copied ? static_cast<double>(n) : -1;
}

EMSCRIPTEN_KEEPALIVE const char* bm_last() {
    return g_last;
}

// One slice: the chunks it used, 0 when there was nothing to run, -1 when the next slice is one
// long call that nothing can stop (kLongSliceNext)
EMSCRIPTEN_KEEPALIVE int bm_pump(int chunks) {
    if (!g_session) return 0;
    const Evicting memory;
    if (g_stallMs > 0) {
        // Test only: this slice blocks, as a slice that never yields would (the terminate()
        // fallback of a cancel, WEB.md)
        double ms = g_stallMs;
        g_stallMs = 0;
        double t0 = emscripten_get_now();
        while (emscripten_get_now() - t0 < ms) {
        }
    }
    try {
        size_t used = g_session->pump(chunks > 0 ? static_cast<size_t>(chunks) : 1);
        return used == bineye::bitsmixer::kLongSliceNext ? -1 : static_cast<int>(used);
    } catch (const std::bad_alloc&) {
        return 1; // before a slice or between two: what waits runs with the next call
    }
}

// 1 while something runs or waits to run, or a request is pending
EMSCRIPTEN_KEEPALIVE int bm_busy() {
    if (!g_session) return 0;
    return !g_done.empty() || g_session->pendingCount() > 0 || !g_session->evaluator().idle();
}

// The heap: malloc's arena, what's in use and free in it, and the store's numbers (the memory
// rule, WEB.md: the store's budget is the memory's 512 MB less 64 MB)
EMSCRIPTEN_KEEPALIVE const char* bm_heap() {
    struct mallinfo mi = mallinfo();
    const uint64_t smallFree = bineye::plat::webSmallFree();
    json r{{"arena", static_cast<uint64_t>(mi.arena)},
           {"inUse", static_cast<uint64_t>(mi.uordblks) - smallFree},
           {"free", static_cast<uint64_t>(mi.fordblks) + smallFree},
           {"chunkBuffers", bineye::plat::webChunkBytes()},
           {"pool", bineye::plat::webPoolBytes()}};
    if (g_session) {
        bineye::StoreStats s = g_session->store().stats();
        r["storeUsed"] = s.used;
        r["storePeak"] = s.peak;
        r["chunksResident"] = s.chunksResident;
        r["chunksLive"] = s.chunksLive;
    }
    return out(r.dump());
}

// Every node's state and progress
EMSCRIPTEN_KEEPALIVE const char* bm_status() {
    return guarded([&]() -> json {
        if (!g_session) return errorReply("bad-command", "the engine isn't started");
        return g_session->statusJson();
    });
}

// A file the worker opened and registered as `handle` (platform_web.cpp): its id in the graph
// ({ file: id }), its size and its change stamp. `access`: 0 read-only, 1 writable (a document's
// container), 2 a file the user chose to save data into (writable, and fileWrite's to write)
EMSCRIPTEN_KEEPALIVE const char* bm_add_file(const char* id, int handle, double size,
                                             const char* stamp, int access) {
    return guarded([&]() -> json {
        if (!g_session) return errorReply("bad-command", "the engine isn't started");
        if (handle < 0 || handle >= (1 << 30) || !std::isfinite(size) || size < 0 ||
            size > kMaxSafe) {
            throw bineye::bitsmixer::FormError("file: a handle and a size");
        }
        bineye::plat::File f;
        f.handle = (intptr_t(1) << 30) | handle;
        f.size = static_cast<uint64_t>(size);
        if (access < 0 || access > 2) throw bineye::bitsmixer::FormError("file: access 0..2");
        g_session->addFile(id, bineye::FileSource::adopt(f), stamp, access != 0, access == 2);
        return json{{"ok", true}, {"size", f.size}};
    });
}

// ---- test only: the self-test's failures (WEB.md, "The self-test") -----------------------------

// A trap: `unreachable`, as a bug or a hostile input could hit
EMSCRIPTEN_KEEPALIVE void bm_test_trap() {
    if (g_test) __builtin_trap();
}

// An abort (Emscripten's abort(): a failed assertion, an uncaught exception)
EMSCRIPTEN_KEEPALIVE void bm_test_abort() {
    if (g_test) std::abort();
}

// Takes memory outside the budget until memory.grow fails at the maximum: 16 MiB at a time, then
// 1 MiB, so less than a chunk is left (small allocations still work). The MiB it took.
EMSCRIPTEN_KEEPALIVE int bm_test_fill() {
    if (!g_test) return -1;
    int mib = 0;
    for (size_t block : {size_t(16) << 20, size_t(1) << 20}) {
        for (;;) {
            void* p = std::malloc(block);
            if (!p) break;
            std::memset(p, 1, 4096);
            g_held.push_back(p);
            mib += static_cast<int>(block >> 20);
        }
    }
    return mib;
}

EMSCRIPTEN_KEEPALIVE void bm_test_release() {
    for (void* p : g_held) std::free(p);
    g_held.clear();
}

// The next slice blocks for `ms`
EMSCRIPTEN_KEEPALIVE void bm_test_stall(double ms) {
    if (g_test) g_stallMs = ms;
}

// The self-test's input, as SelfTest.cpp writes it: Base64 of the pattern bytes, [offset, +n)
EMSCRIPTEN_KEEPALIVE void bm_test_generate(uint8_t* dst, double offset, int n) {
    static const char* b64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    auto pattern = [](uint64_t i) -> uint32_t {
        auto x = static_cast<uint32_t>(i);
        return ((x * 2654435761u) >> 24 ^ static_cast<uint32_t>(i >> 13)) & 0xff;
    };
    auto p = static_cast<uint64_t>(offset);
    for (int k = 0; k < n; ++k, ++p) {
        uint64_t g = p / 4 * 3;
        uint32_t v = pattern(g) << 16 | pattern(g + 1) << 8 | pattern(g + 2);
        dst[k] = static_cast<uint8_t>(b64[(v >> (18 - 6 * (p % 4))) & 63]);
    }
}

} // extern "C"

// The core's own tests: what the vectors can't reach
#include "check.h"
#include "core/chunk_sink.h"
#include "core/number.h"
#include "core/number_text.h"
#include "core/numeric.h"
#include "core/op_memory.h"
#include "core/small_blocks_web.h"
#include "core/wide.h"
#include "engine/op.h"
#include "engine/params.h"
#include "core/rope.h"
#include "engine/run.h"
#include "core/store.h"
#include "engine/value_pool.h"
#include "uuid/uuid.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstring>
#include <fstream>
#include <future>
#include <new>
#include <numeric>
#include <random>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#ifdef __EMSCRIPTEN__
#include <malloc.h>
#endif

namespace bineye::bitsmixer::test {

namespace {

std::vector<uint8_t> bytes(size_t n, uint8_t seed) {
    std::vector<uint8_t> v(n);
    uint32_t x = seed * 2654435761u + 1;
    for (auto& b : v) {
        x = x * 1664525u + 1013904223u;
        b = static_cast<uint8_t>(x >> 24);
    }
    return v;
}

std::vector<uint8_t> all(const Rope& r) {
    std::vector<uint8_t> v(static_cast<size_t>(r.size()));
    r.read(0, v.size(), v.data());
    return v;
}

template <class F>
std::string errorOf(F&& f) {
    try {
        f();
    } catch (const OpError& e) {
        return e.id().name;
    } catch (const std::exception& e) {
        return std::string("other: ") + e.what();
    }
    return "";
}

StoreConfig config(uint64_t budget, size_t chunk, const std::string& root) {
    StoreConfig c;
    c.memoryBudget = budget;
    c.chunkSize = chunk;
    c.spillRoot = root;
    c.waitMs = 20;
    return c;
}

void ropes(Tally& t, const std::string& root) {
    Store s(config(64 << 20, 1000, root));
    auto data = bytes(10'000, 1);
    Rope r = ropeFromBytes(s, data.data(), data.size());
    t.check(r.size() == 10'000 && r.pieceCount() == 10, "a rope of 10 chunks");
    t.check(all(r) == data, "a rope reads back its bytes");
    Rope sl = r.slice(995, 3010);
    std::vector<uint8_t> want(data.begin() + 995, data.begin() + 3010);
    t.check(all(sl) == want && sl.pieceCount() == 4, "a slice across chunks, zero copy");
    Rope cat = Rope::concat(r.slice(0, 5000), r.slice(5000, 10'000));
    t.check(all(cat) == data, "concat of two slices");
    uint8_t buf[20];
    t.check(r.read(9990, 20, buf) == 10 && std::memcmp(buf, data.data() + 9990, 10) == 0,
            "a read past the end stops at the end");

    // Scheme A: the same op output twice has the same key; the same bytes cut differently don't
    Rope again = ropeFromBytes(s, data.data(), data.size());
    t.check(r.key() == again.key(), "the same bytes, the same chunking: the same key");
    Rope other = ropeFromBytes(s, data.data(), data.size(), 999);
    t.check(r.key() != other.key(), "the same bytes, chunked differently: another key (a miss)");
    t.check(cat.key() == r.key(),
            "slices on chunk boundaries, concatenated: the same pieces, the same key");
    Rope cut = Rope::concat(r.slice(0, 4500), r.slice(4500, 10'000));
    t.check(all(cut) == data && cut.key() != r.key(),
            "cut inside a chunk: other pieces, another key");
    t.check(r.slice(0, 1000).key() == again.slice(0, 1000).key(), "equal slices, equal keys");
    auto changed = data;
    changed[5] ^= 1;
    t.check(ropeFromBytes(s, changed.data(), changed.size()).key() != r.key(),
            "one bit changed: another key");

    // Each store has its own secret: the same chunk hashes differently
    Store s2(config(64 << 20, 1000, root));
    Rope r2 = ropeFromBytes(s2, data.data(), data.size());
    t.check(r.piece(0).chunk->hash() != r2.piece(0).chunk->hash(),
            "another launch, another chunk hash");
    t.check(r.key() != r2.key(), "another launch, another key");
}

void budgetAndSpill(Tally& t, const std::string& root) {
#ifndef __EMSCRIPTEN__
    {
        // 32 chunks of 64 KiB through a budget of 4: they spill and come back
        Store s(config(4 * 65536, 65536, root));
        t.check(!s.spillFolder().empty() && plat::exists(s.spillFolder() + "/lock"),
                "the spill folder and its lock exist");
        auto data = bytes(32 * 65536, 2);
        Rope r = ropeFromBytes(s, data.data(), data.size());
        auto st = s.stats();
        t.check(st.peak <= 4 * 65536, "the peak stays within the budget");
        t.check(st.spillWrites >= 28, "what doesn't fit is spilled");
        t.check(all(r) == data, "spilled chunks read back the same");
        t.check(s.stats().spillReads > 0, "and were read back from the spill");
        std::string folder = s.spillFolder();
        t.check(Store::sweepStaleSpill(root).empty() && plat::exists(folder),
                "a live store's folder isn't swept");
    }
    {
        // A crashed engine's folder: a lock nobody holds
        std::string stale = root + "/bm-spill-1-deadbeef";
        plat::makeDir(stale);
        std::ofstream(stale + "/lock") << "";
        std::ofstream(stale + "/spill.bin") << "left behind";
        Store s(config(1 << 20, 65536, root)); // opening sweeps
        t.check(!plat::exists(stale), "a stale spill folder is swept when a store opens");
    }
    {
        // A closed store removes its folder
        std::string folder;
        {
            Store s(config(2 * 65536, 65536, root));
            folder = s.spillFolder();
        }
        t.check(!folder.empty() && !plat::exists(folder),
                "a closed store removes its spill folder");
    }
    {
        // Spill off: a node error, never a crash, and the next request works
        StoreConfig c = config(2 * 65536, 65536, root);
        c.spill = false;
        Store s(c);
        auto d = bytes(4 * 65536, 4);
        std::string e = errorOf([&] { Rope r = ropeFromBytes(s, d.data(), d.size()); });
        t.check(e == "limitSpillOff", "spill off: LimitError limitSpillOff (" + e + ")");
        Rope small = ropeFromBytes(s, d.data(), 65536);
        t.check(small.size() == 65536, "the next request works");
    }
    {
        // The disk cap without a pool: the spill limit's error
        StoreConfig c = config(2 * 65536, 65536, root);
        c.spillLimit = 4 * 65536;
        Store s(c);
        auto d = bytes(8 * 65536, 5);
        std::string e = errorOf([&] { Rope r = ropeFromBytes(s, d.data(), d.size()); });
        t.check(e == "limitSpill", "the disk cap reached: LimitError limitSpill (" + e + ")");
        t.check(s.stats().spillFileBytes <= 4 * 65536, "the spill file stays within its cap");
    }
#endif
    {
        // Memory only (WebAssembly's store; natively with spill off): values over the budget fail
        StoreConfig c = config(4 * 65536, 65536, root);
        c.spill = false;
        Store s(c);
        auto d = bytes(3 * 65536, 6);
        Rope r = ropeFromBytes(s, d.data(), d.size());
        t.check(all(r) == d, "memory only: what fits works");
        std::string e = errorOf([&] { Rope more = ropeFromBytes(s, d.data(), d.size()); });
        t.check(e == "limitSpillOff", "memory only: over the budget is a LimitError (" + e + ")");
    }
}

void diskCap(Tally& t, const std::string& root) {
    // The cache's values under a disk cap: whole values go, least recently used first, never a
    // held one; their chunks free their memory and their spill space
    StoreConfig c = config(4 * 65536, 65536, root);
    c.spillLimit = 8 * 65536;
    Store s(c);
    ValuePool pool(s);
    std::vector<ValueKey> keys;
    std::vector<std::vector<uint8_t>> values;
    for (int i = 0; i < 12; ++i) {
        values.push_back(bytes(2 * 65536, static_cast<uint8_t>(10 + i)));
        Rope r = ropeFromBytes(s, values.back().data(), values.back().size());
        keys.push_back(r.key());
        pool.put(keys.back(), std::move(r));
        if (i == 0) pool.hold(keys[0]); // a monitor shows the first value
    }
    auto st = s.stats();
    t.check(pool.dropped() > 0, "values were dropped to stay under the caps");
    t.check(st.spillFileBytes <= 8 * 65536 && st.peak <= 4 * 65536,
            "memory and spill stay within their caps (spill " + std::to_string(st.spillFileBytes) +
                ")");
    Rope first;
    t.check(pool.get(keys[0], first) && all(first) == values[0], "a held value is never dropped");
    Rope last;
    t.check(pool.get(keys[11], last) && all(last) == values[11], "the newest value is there");
    t.check(!pool.contains(keys[1]), "the least recently used unheld value went first");
#ifndef __EMSCRIPTEN__
    // Everything held, and no room: the store's error, not a dropped held value
    for (auto& k : keys) pool.hold(k);
    auto big = bytes(16 * 65536, 30);
    std::string e = errorOf([&] { Rope r = ropeFromBytes(s, big.data(), big.size()); });
    t.check(e == "limitSpill" || e == "limitMemory", "everything held: a LimitError (" + e + ")");
    t.check(pool.get(keys[0], first) && all(first) == values[0], "and the held values are intact");
#endif
}

void dropSource(Tally& t, const std::string& root) {
    // A source that is gone takes what was worked out from it, and from it patched; a held value
    // goes at its last release; a value from another source stays
    Store s(config(4 * 65536, 65536, root));
    ValuePool pool(s);
    std::vector<ValueKey> keys;
    for (int i = 0; i < 4; ++i) {
        auto v = bytes(100, static_cast<uint8_t>(i));
        Rope r = ropeFromBytes(s, v.data(), v.size());
        keys.push_back(r.key());
        pool.put(keys.back(), std::move(r));
    }
    pool.tag(keys[0], {"bm.file:a:1"});
    pool.tag(keys[1], {"bm.file:a:1:patch:9f"});
    pool.tag(keys[2], {"bm.file:a:1", "bm.file:b:1"});
    pool.tag(keys[3], {"bm.file:a:10"});
    pool.hold(keys[2]);
    t.check(pool.dropSource("bm.file:a:1") == 3,
            "a source's values, patched ones too, are dropped");
    t.check(!pool.contains(keys[0]) && !pool.contains(keys[1]), "its unheld values are gone");
    t.check(pool.contains(keys[2]), "a held one stays while it's held");
    pool.release(keys[2]);
    t.check(!pool.contains(keys[2]), "and goes at its last release");
    t.check(pool.contains(keys[3]), "another source whose identity begins alike stays");
    t.check(pool.dropSource("bm.file:a:1") == 0, "nothing is dropped twice");
}

// A source that stays open, as the app's file does while its document is edited: the values the
// pool lets go of, erased or under pressure, leave nothing of theirs under it
void sourceKeysBounded(Tally& t, const std::string& root) {
    Store s(config(4 * 65536, 65536, root));
    ValuePool pool(s);
    constexpr int kEdits = 10'000;
    ValueKey last{};
    for (int i = 0; i < kEdits; ++i) {
        auto v = bytes(100, 7);
        for (int k = 0; k < 4; ++k) v[k] = static_cast<uint8_t>(i >> (8 * k));
        Rope r = ropeFromBytes(s, v.data(), v.size());
        const ValueKey key = r.key();
        pool.put(key, std::move(r));
        pool.tag(key, {"bm.file:open:1"});
        // Every other edit replaces the value the one before made
        if (i % 2) pool.erase(last);
        last = key;
    }
    t.check(pool.count() < kEdits, "the pool let values go");
    t.check(pool.sourceKeys() == pool.count(),
            "the source holds only the keys the pool has: " + std::to_string(pool.sourceKeys()) +
                " for " + std::to_string(pool.count()));
    pool.dropSource("bm.file:open:1");
    t.check(pool.count() == 0 && pool.sourceKeys() == 0, "closed, it takes them all");
}

// An op's own memory, in a ceiling like the web worker's: the results the pool keeps give way to
// it, those in use stay, and it's refused only when nothing more can go
void opMemory(Tally& t, const std::string& root) {
    constexpr uint64_t kMiB = 1u << 20;
    struct Ceiling {
        explicit Ceiling(uint64_t bytes) { setOpMemoryCeiling(bytes); }
        ~Ceiling() { setOpMemoryCeiling(0); }
    };
    const auto text = bytes(100'000, 3);
    struct Case {
        const char* what;
        const char* op;
        RawParams params;
        const char* refused;
    };
    // What each takes in one piece at least: XZ's default preset 64 MiB, scrypt's V 64 MiB,
    // Zstandard's level 19 an 8 MiB window and its tables
    const Case cases[] = {
        {"XZ compress, default preset", "compress.xz.compress", {}, "memoryNeed"},
        {"scrypt, N 65536 and r 8",
         "kdf.scrypt.derive",
         {{"n", RawParam::ofInt(65536)}, {"r", RawParam::ofInt(8)}},
         "memory"},
        {"Zstandard compress, level 19",
         "compress.zstd.compress",
         {{"level", RawParam::ofInt(19)}},
         "memory"},
    };
    for (const bool spill : {true, false}) {
        for (const Case& c : cases) {
            const std::string what = std::string(c.what) + (spill ? ", spill" : ", memory only");
            const OpSpec* spec = findOp(c.op);
            if (!t.check(spec != nullptr, what + ": the op")) continue;
            StoreConfig cfg = config(128 * kMiB, kMiB, root);
            cfg.spill = spill;
            Store s(cfg);
            ValuePool pool(s);
            Rope in = ropeFromBytes(s, text.data(), text.size());
            const auto want = all(runOp(s, *spec, c.params, {{"in", in}}).outputs.at(0));
            std::vector<ValueKey> keys;
            for (int i = 0; i < 110; ++i) {
                const auto data = bytes(kMiB, static_cast<uint8_t>(i));
                Rope r = ropeFromBytes(s, data.data(), data.size());
                keys.push_back(r.key());
                pool.put(keys.back(), std::move(r));
            }
            // The least recently used, so the first to go if nothing kept them
            pool.hold(keys[0]);
            Rope pinnedValue;
            pool.get(keys[1], pinnedValue);
            ChunkPin pin(pinnedValue.piece(0).chunk);
            const auto pinned = all(pinnedValue);
            const uint64_t full = s.used();
            Ceiling ceiling(160 * kMiB);
            std::string e = errorOf([&] {
                t.check(all(runOp(s, *spec, c.params, {{"in", in}}).outputs.at(0)) == want,
                        what + ": the same bytes over a full store");
            });
            t.check(e.empty(), what + ": not refused (" + e + ")");
            t.check(full >= 110 * kMiB && s.used() < 100 * kMiB, what + ": kept results gave way");
            Rope held;
            t.check(pool.get(keys[0], held) && all(held) == bytes(kMiB, 0),
                    what + ": the held value is there");
            t.check(std::memcmp(pin.data(), pinned.data(), pinned.size()) == 0 &&
                        pinnedValue.piece(0).chunk->resident(),
                    what + ": the pinned chunk stayed in memory");
            // Everything in use: nothing to drop, and the op's own refusal
            std::vector<ChunkPin> pins;
            for (int i = 0; i < 110; ++i) {
                const auto data = bytes(kMiB, static_cast<uint8_t>(i));
                pins.emplace_back(ropeFromBytes(s, data.data(), data.size()).piece(0).chunk);
            }
            e = errorOf([&] { runOp(s, *spec, c.params, {{"in", in}}); });
            t.check(e == c.refused, what + ": refused when all of it is in use (" + e + ")");
            t.check(all(Rope(pinnedValue)) == pinned, what + ": and the values are intact");
        }
    }
    {
        // Through the sink an op writes to, which doesn't know how much is coming
        Store s(config(64 * kMiB, kMiB, root));
        const auto data = bytes(static_cast<size_t>(2 * kMiB + 1), 9);
        auto written = [&](size_t n, bool flushed) {
            ChunkSink out(s);
            out.write(data.data(), n);
            if (flushed) {
                out.flush();
                out.write(data.data(), 1);
            }
            return out.finish();
        };
        {
            const Rope few = written(5, false);
            t.check(s.used() == 4096 &&
                        all(few) == std::vector<uint8_t>(data.begin(), data.begin() + 5),
                    "a value of 5 bytes holds 4 KiB, not a whole chunk");
        }
        {
            const Rope more = written(data.size(), false);
            t.check(s.used() == 3 * kMiB && all(more) == data, "a long value's chunks stay whole");
        }
        const Rope run = written(5, true);
        t.check(s.used() == 2 * kMiB && run.size() == 6, "and a flushed run's");
    }
}

enum class Stop { Never, Cancel, Fail };
// An input that cancels the run, or fails, at the first read after the op took memory
struct StoppingInput : ChunkSource {
    const std::vector<uint8_t>& data;
    const Store& store;
    CancelToken& cancel;
    Stop stop;
    StoppingInput(const std::vector<uint8_t>& d, const Store& s, CancelToken& c, Stop how)
        : data(d), store(s), cancel(c), stop(how) {}
    uint64_t size() const override { return data.size(); }
    bool readAt(uint64_t offset, uint8_t* dst, size_t n) const override {
        if (store.opUsed() > 0) {
            if (stop == Stop::Fail) return false;
            if (stop == Stop::Cancel) cancel.cancel();
        }
        std::memcpy(dst, data.data() + offset, n);
        return true;
    }
};

// The same memory counted in the budget: room made before it's taken, all of it given back, and
// what can't fit refused before anything is dropped
void opMemoryCount(Tally& t, const std::string& root) {
    constexpr uint64_t kMiB = 1u << 20;
    auto data = bytes(kMiB, 1);
    auto fill = [&](Store& s, ValuePool& pool, int n) {
        for (int i = 0; i < n; ++i) {
            data[0] = static_cast<uint8_t>(i);
            Rope r = ropeFromBytes(s, data.data(), data.size());
            const ValueKey key = r.key();
            pool.put(key, std::move(r));
        }
    };
    // Nested deep: the parser's own memory is its stack
    std::string yaml(2000, '[');
    for (int i = 0; i < 10'000; ++i) yaml += "a, ";
    const std::string cut = yaml + "}"; // an error after the stack grew
    yaml += "a" + std::string(2000, ']');
    const auto text = bytes(500'000, 3);
    const std::vector<uint8_t> yamlBytes(yaml.begin(), yaml.end());
    const std::vector<uint8_t> cutBytes(cut.begin(), cut.end());
    struct Case {
        const char* what;
        const char* op;
        RawParams params;
        const std::vector<uint8_t>& in;
    };
    const Case cases[] = {
        {"XZ", "compress.xz.compress", {}, text},
        {"Zstandard", "compress.zstd.compress", {{"level", RawParam::ofInt(19)}}, text},
        {"bzip2", "compress.bzip2.compress", {}, text},
        {"scrypt",
         "kdf.scrypt.derive",
         {{"n", RawParam::ofInt(65536)}, {"r", RawParam::ofInt(8)}},
         text},
        {"YAML", "parse.yaml.parse", {{"maxDepth", RawParam::ofInt(4096)}}, yamlBytes},
    };
    for (const Case& c : cases) {
        const OpSpec* spec = findOp(c.op);
        if (!t.check(spec != nullptr, std::string(c.what) + ": the op")) continue;
        for (const Stop stop : {Stop::Never, Stop::Cancel, Stop::Fail}) {
            const std::string what = std::string(c.what) + (stop == Stop::Never    ? ""
                                                            : stop == Stop::Cancel ? " cancelled"
                                                                                   : " failing");
            StoreConfig cfg = config(128 * kMiB, kMiB, root);
            cfg.spill = false;
            Store s(cfg);
            ValuePool pool(s);
            CancelToken cancel;
            const auto& input = stop == Stop::Fail && &c.in == &yamlBytes ? cutBytes : c.in;
            auto source = std::make_shared<StoppingInput>(input, s, cancel, stop);
            Rope in;
            for (size_t at = 0; at < input.size(); at += 65536)
                in.append(s.sourceChunk(source, at, std::min<size_t>(65536, input.size() - at)));
            fill(s, pool, 120);
            RunOptions opt;
            opt.cancel = &cancel;
            opt.stepBytes = 65536;
            opt.afterStep = [&] {
                if (stop == Stop::Never || !s.opUsed()) return;
                if (stop == Stop::Fail) throw EngineError(bineye::engine_errors::limitOutput);
                cancel.cancel();
            };
#ifdef __EMSCRIPTEN__
            // YAML reads all of it before its parser takes memory, and runs in one step: only
            // another thread can cancel it there
            if (stop == Stop::Cancel && &c.in == &yamlBytes) continue;
#else
            std::atomic<bool> done{false};
            std::thread watcher([&] {
                while (stop == Stop::Cancel && !done && !cancel.cancelled())
                    if (s.opUsed()) cancel.cancel();
            });
#endif
            const std::string e = errorOf([&] { runOp(s, *spec, c.params, {{"in", in}}, opt); });
#ifndef __EMSCRIPTEN__
            done = true;
            watcher.join();
#endif
            const StoreStats st = s.stats();
            t.check(e.empty() == (stop == Stop::Never) && st.opTakes > 0,
                    what + ": as meant, its memory counted " + e);
            t.check(st.peak <= st.budget, what + ": chunks and op memory within the budget (" +
                                              std::to_string(st.peak) + ")");
            t.check(st.opUsed == 0, what + ": all of it given back");
        }
    }
    const OpSpec* xz = findOp("compress.xz.compress");
    if (!t.check(xz != nullptr, "XZ: the op")) return;
    struct Limit {
        const char* what;
        uint64_t budget, process;
        int preset, kept;
        bool runs;
    };
    // The default preset takes 94 MiB, preset 9 674
    for (const Limit& l : {Limit{"over a small budget, in the process", 64, 144, 6, 60, true},
                           Limit{"past the process", 64, 96, 6, 60, false},
                           Limit{"preset 9", 448, 512, 9, 200, false}}) {
        StoreConfig cfg = config(l.budget * kMiB, kMiB, root);
        cfg.spill = false;
        cfg.memoryLimit = l.process * kMiB;
        Store s(cfg);
        ValuePool pool(s);
        Rope in = ropeFromBytes(s, text.data(), 100'000);
        fill(s, pool, l.kept);
        const uint64_t before = s.used();
        std::string e =
            errorOf([&] { runOp(s, *xz, {{"preset", RawParam::ofInt(l.preset)}}, {{"in", in}}); });
        t.check(e == (l.runs ? "" : "memoryNeed"), std::string(l.what) + ": " + e);
        t.check(s.opUsed() == 0, std::string(l.what) + ": given back");
        if (l.runs)
            t.check(s.stats().peak <= (94 + 17) * kMiB, std::string(l.what) + ": chunks made way");
        else
            t.check(s.used() >= before - 2 * kMiB && pool.dropped() == 0,
                    std::string(l.what) + ": refused with every kept result still there");
    }
    for (const bool room : {true, false}) {
        // 40 MiB in use that can't be spilled, an op of 94 MiB, and a budget of 64
        const std::string what = room ? "beside values in use" : "the same, past the process";
        StoreConfig cfg = config(64 * kMiB, kMiB, root);
        cfg.spill = false;
        cfg.memoryLimit = (room ? 192 : 128) * kMiB;
        cfg.waitMs = 0; // as in the web worker
        Store s(cfg);
        ValuePool pool(s);
        std::vector<Rope> used;
        for (int i = 0; i < 40; ++i) {
            data[0] = static_cast<uint8_t>(i);
            used.push_back(ropeFromBytes(s, data.data(), data.size()));
        }
        Rope in = ropeFromBytes(s, text.data(), 100'000);
        std::string e = errorOf([&] { runOp(s, *xz, {}, {{"in", in}}); });
        t.check(e == (room ? "" : "memoryNeed"), what + ": " + e);
        t.check(s.opUsed() == 0, what + ": given back");
        t.check(s.stats().peak <= cfg.memoryLimit - 16 * kMiB, what + ": inside the process");
    }
#ifndef __EMSCRIPTEN__ // it has no spill here
    {
        // Kept values on disk free no memory, so a chunk written beside a large op drops none
        StoreConfig cfg = config(64 * kMiB, kMiB, root);
        cfg.memoryLimit = 192 * kMiB;
        Store s(cfg);
        ValuePool pool(s);
        std::vector<ChunkPin> pins;
        for (int i = 0; i < 50; ++i) {
            data[0] = static_cast<uint8_t>(i);
            Rope r = ropeFromBytes(s, data.data(), data.size());
            if (i < 20) {
                pins.emplace_back(r.piece(0).chunk);
            } else {
                const auto key = r.key();
                pool.put(key, std::move(r));
            }
        }
        OpMemoryScope scope(s);
        void* p = opAlloc(60 * kMiB);
        data[0] = 99;
        const Rope written = ropeFromBytes(s, data.data(), data.size());
        t.check(p && all(written) == data && pool.dropped() == 0 && pool.count() == 30,
                "a chunk beside a large op drops no kept value that's on disk");
        opFree(p);
    }
#endif
    {
        Store s(config(64 * kMiB, kMiB, root));
        OpMemoryScope scope(s);
        void* a = opCalloc(1, 100'000);
        t.check(a && s.opUsed() == 100'000, "a block counts as asked for");
        std::memset(a, 7, 100'000);
        void* b = opRealloc(a, 200'000);
        t.check(b && s.opUsed() == 200'000 && static_cast<uint8_t*>(b)[99'999] == 7,
                "a block made larger keeps its bytes");
        void* small = opAlloc(100);
        t.check(s.opUsed() == 200'000, "a small one doesn't count");
#ifdef __EMSCRIPTEN__
        opFree(b);
#else
        std::thread([&] { opFree(b); }).join();
#endif
        opFree(small);
        opFree(std::malloc(200'000));
        t.check(s.opUsed() == 0, "freed on another thread, and malloc's own");
        setOpMemoryCeiling(32 * kMiB);
        t.check(opAlloc(40 * kMiB) == nullptr && s.opUsed() == 0, "refused: null, not thrown");
        setOpMemoryCeiling(0);
    }
}

void sink(Tally& t, const std::string& root) {
    Store s(config(64 << 20, 1000, root));
    ChunkSink out(s, 2500);
    auto d = bytes(2500, 7);
    out.write(d.data(), 1200);
    size_t room;
    uint8_t* p = out.space(room);
    t.check(room == 800, "space() offers the rest of the chunk");
    std::memcpy(p, d.data() + 1200, 800);
    out.commit(800);
    out.write(d.data() + 2000, 500);
    std::string e = errorOf([&] { out.put(1); });
    t.check(e == "limitOutput", "the output budget is a LimitError (" + e + ")");
    Rope r = out.finish();
    t.check(r.size() == 2500 && r.pieceCount() == 3 && all(r) == d, "chunks cut from the start");
}

void params(Tally& t) {
    const OpSpec* spec = findOp("bytes.order.reverse");
    if (!t.check(spec != nullptr, "the table has bytes.order.reverse")) return;
    ParamSet p = ParamSet::validate(*spec, {});
    t.check(p.get("unit").i == 1, "a missing parameter takes its default");
    t.check(errorOf([&] { ParamSet::validate(*spec, {{"unit", RawParam::ofNumber(1.5)}}); }) ==
                "paramType",
            "an int parameter refuses 1.5");
    t.check(ParamSet::validate(*spec, {{"unit", RawParam::ofNumber(4)}}).get("unit").i == 4,
            "an int parameter takes 4.0");
    const OpSpec* aes = findOp("cipher.aes.decrypt");
    if (!t.check(aes != nullptr, "the table has cipher.aes.decrypt")) return;
    t.check(aes->param("key")->wirable && aes->param("key")->portConstraint.lenSet.size() == 3,
            "the key is a parameter and a port, with its constraint");
    // SeekableWhen and holdOutput, by the mode
    auto mode = [](const char* m) { return RawParams{{"mode", RawParam::ofString(m)}}; };
    t.check(aes->seekableFor({}) && aes->seekableFor(mode("ecb")) &&
                aes->seekableFor(mode("ctr")) && !aes->seekableFor(mode("ofb")) &&
                !aes->seekableFor(mode("gcm")),
            "AES decrypt seeks in ECB, CBC (the default) and CTR, not in OFB or GCM");
    t.check(aes->holdsFor(mode("gcm")) && !aes->holdsFor({}) && !aes->holdsFor(mode("ctr")),
            "AES decrypt holds its output in GCM only");
    // A hidden parameter's length isn't checked: GCM's empty tag in CBC mode
    t.check(errorOf([&] {
                ParamSet::validate(*aes, {{"key", RawParam::ofBytes(std::vector<uint8_t>(16))}});
            }).empty(),
            "a hidden parameter's length isn't checked (the empty tag in CBC)");
    t.check(errorOf([&] {
                ParamSet::validate(*aes, {{"key", RawParam::ofBytes(std::vector<uint8_t>(16))},
                                          {"mode", RawParam::ofString("gcm")}});
            }) == "constraintLen",
            "a shown one's is (the empty tag in GCM)");
}

void cancel(Tally& t, const std::string& root) {
    Store s(config(64 << 20, 65536, root));
    const OpSpec* spec = findOp("bytes.order.reverse");
    auto d = bytes(1 << 20, 8);
    RunInputs in{{"in", ropeFromBytes(s, d.data(), d.size())}};
    CancelToken token;
    token.cancel();
    RunOptions opt;
    opt.cancel = &token;
    std::string e = errorOf([&] { runOp(s, *spec, {}, in, opt); });
    t.check(e == "cancelled", "a cancelled run ends with Cancelled (" + e + ")");
    const OpSpec* b64 = findOp("encode.base64.decode");
    std::string text(1 << 20, 'A');
    RunInputs in2{
        {"in", ropeFromBytes(s, reinterpret_cast<const uint8_t*>(text.data()), text.size())}};
    e = errorOf([&] { runOp(s, *b64, {}, in2, opt); });
    t.check(e == "cancelled", "a cancelled streaming run too (" + e + ")");
    // A long Range under the time limit (CI run 45344424562's input, From 1 to
    // 7777777): it ends as limitTime, soon after the limit, never building the whole list. The
    // fuzz target sets a limit too: without one, it would run on to the spill's cap past
    // libFuzzer's 10 s
    {
        const OpSpec* range = findOp("generate.list.range");
        CancelToken deadline;
        deadline.setDeadline(50);
        RunOptions o;
        o.cancel = &deadline;
        auto t0 = std::chrono::steady_clock::now();
        e = errorOf([&] { runOp(s, *range, {{"to", RawParam::ofString("7777777")}}, {}, o); });
        auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                      std::chrono::steady_clock::now() - t0)
                      .count();
        t.check(e == "limitTime" && ms < 5000,
                "Range 1 to 7777777 under a 50 ms limit ends as limitTime (" + e + ", " +
                    std::to_string(ms) + " ms)");
    }
    Progress progress;
    RunOptions withProgress;
    withProgress.progress = &progress;
    runOp(s, *b64, {}, in2, withProgress);
    t.check(progress.done() == text.size() && progress.total() == text.size(),
            "progress reaches the total");
}

void inputs(Tally& t, const std::string& root) {
#ifndef __EMSCRIPTEN__
    // An input file: plain reads into budgeted chunks, dropped as soon as nothing pins them
    std::string folder = root + "/bm-test-input-" + std::to_string(plat::processId());
    plat::makeDir(folder);
    auto d = bytes(5 * 65536 + 17, 9);
    {
        std::ofstream f(folder + "/in.bin", std::ios::binary);
        f.write(reinterpret_cast<const char*>(d.data()), static_cast<std::streamsize>(d.size()));
    }
    {
        Store s(config(2 * 65536, 65536, root));
        plat::File f = plat::openFile(folder + "/in.bin", plat::OpenMode::Read);
        t.check(f.ok() && f.size == d.size(), "an input file opens");
        {
            Rope r = ropeOverFile(s, f);
            t.check(r.pieceCount() == 6, "a rope over the file, in chunks");
            t.check(all(r) == d, "reads the file's bytes within a 2-chunk budget");
            auto st = s.stats();
            t.check(st.sourceDrops >= 6 && st.spillWrites == 0,
                    "input chunks are dropped, never spilled");
            Rope again = ropeOverFile(s, f);
            t.check(r.key() == again.key(), "the same file, the same key");
        }
        plat::closeFile(f);
    }
    plat::removeTree(folder);
#else
    (void)t, (void)root;
#endif
}

// Runs out of memory in its first `failing` reads, and whenever it's asked whether it still reads
struct ThrowingSource : ChunkSource {
    explicit ThrowingSource(int n) : failing(n) {}
    uint64_t size() const override { return 4096; }
    bool readAt(uint64_t, uint8_t* dst, size_t n) const override {
        if (failing-- > 0) throw std::bad_alloc();
        std::memset(dst, 0x5a, n);
        return true;
    }
    bool stillReadable() const override { throw std::bad_alloc(); }
    mutable std::atomic<int> failing;
};

void throwingReads(Tally& t, const std::string& root) {
    struct Case {
        Store store;
        ChunkPtr chunk;
        explicit Case(const std::string& folder)
            : store(config(4 * 65536, 65536, folder)),
              chunk(store.sourceChunk(std::make_shared<ThrowingSource>(1), 0, 4096)) {}
    };
    auto c = std::make_shared<Case>(root);
    bool threw = false;
    try {
        ChunkPin pin(c->chunk);
    } catch (const std::bad_alloc&) {
        threw = true;
    }
    const uint64_t left = c->store.stats().used;
    t.check(threw && left == 0, "a read that throws takes nothing: " + std::to_string(left));
#ifndef __EMSCRIPTEN__
    // On its own thread, which keeps the store: a pin that waits for ever fails here, by the time
    std::promise<bool> done;
    auto read = done.get_future();
    std::thread([c, done = std::move(done)]() mutable {
        bool right = false;
        try {
            ChunkPin pin(c->chunk);
            right = pin.size() == 4096 && pin.data()[0] == 0x5a && pin.data()[4095] == 0x5a;
        } catch (const std::exception&) {
        }
        c.reset();
        done.set_value(right);
    }).detach();
    t.check(read.wait_for(std::chrono::seconds(10)) == std::future_status::ready && read.get(),
            "and the next one reads the bytes");
#endif

    // The ninth source's chunk takes the place of the first in the step's cache, which asks the
    // first whether it still reads
    Store s(config(16 * 65536, 65536, root));
    SourceChunkWalk walk(SourceChunkWalk::Use::WholeStep);
    std::vector<ChunkPtr> chunks;
    for (int i = 0; i < 9; ++i)
        chunks.push_back(s.sourceChunk(std::make_shared<ThrowingSource>(0), 0, 4096));
    threw = false;
    try {
        SourceChunkWalk::Scope scope(walk);
        for (const auto& chunk : chunks) ChunkPin pin(chunk);
    } catch (const std::bad_alloc&) {
        threw = true;
    }
    t.check(threw && !chunks[8]->resident(), "a pin whose source's check throws is let go");
}

} // namespace

// The wide integers against 64-bit arithmetic; Number to text's Shortest read back by the
// one reader (the round trip, every output); a signed value that's positive read as positive
void numbers(Tally& t) {
    uint64_t s = 0x9E3779B97F4A7C15ull;
    auto next = [&] {
        s ^= s << 13;
        s ^= s >> 7;
        s ^= s << 17;
        return s;
    };
    int wideBad = 0;
    for (int k = 0; k < 20000; ++k) {
        auto a = static_cast<int64_t>(next() >> (next() % 64));
        auto b = static_cast<int64_t>(next() >> (next() % 64)) | 1;
        if (next() & 1) a = -a;
        if (next() & 1) b = -b;
        wide::Int wa = wide::fromI64(a), wb = wide::fromI64(b), q, r;
        wide::divide(wa, wb, q, r);
        bool ok = wide::compare(wide::sub(wide::add(wa, wb), wb), wa) == 0 &&
                  wide::compare(wide::add(wide::mul(q, wb), r), wa) == 0;
        ok = ok && wide::compare(q, wide::fromI64(a / b)) == 0 &&
             wide::compare(r, wide::fromI64(a % b)) == 0 &&
             wide::compare(wa, wb) == (a < b   ? -1
                                       : a > b ? 1
                                               : 0) &&
             wide::toDecimal(wa) == std::to_string(a);
        if (!ok) ++wideBad;
    }
    t.check(wideBad == 0, "wide integers: 20000 random pairs equal 64-bit arithmetic (" +
                              std::to_string(wideBad) + " differ)");
    int tripBad = 0, trips = 0;
    number::TextOptions o;
    for (int k = 0; k < 200000; ++k) {
        uint64_t bits = next();
        double d;
        std::memcpy(&d, &bits, 8);
        if (!std::isfinite(d)) continue;
        std::vector<uint8_t> v = number::writeFloat(d);
        number::ReadResult rr = number::read(v);
        std::string text;
        number::toText(rr.value, o, text);
        number::Options ro;
        ro.as = number::As::Float;
        number::TextResult back = number::fromText(text, ro);
        ++trips;
        if (back.value != v) ++tripBad;
    }
    t.check(tripBad == 0,
            "Number to text's Shortest reads back to the same float: " + std::to_string(trips) +
                " random floats (" + std::to_string(tripBad) + " differ)");
    // A signed 16-bit 5 (byte 1 set, top bit clear): every reader reads 5
    uint8_t five[2] = {5, 0};
    std::vector<uint8_t> sv = number::integerAt(five, 16, true, true);
    numeric::Num n;
    unsigned kind = 0;
    numeric::read(sv.data(), sv.size(), n, kind);
    t.check(number::text(sv) == "5" && wide::toDecimal(n.i) == "5" && n.isSigned && n.widthChosen,
            "a positive signed value at a chosen width reads positive");
    for (unsigned bit = 2; bit < 8; ++bit) {
        sv[1] = static_cast<uint8_t>(number::kIntegerFlags | (1u << bit));
        t.check(number::read(sv).why == "numberInvalid" &&
                    std::string(numeric::read(sv.data(), sv.size(), n, kind)) == "numberInvalid",
                "number readers refuse unknown integer flag bit " + std::to_string(bit));
    }
    const uint8_t legacy[] = {0, 1, 16, 0, 200, 0};
    numeric::read(legacy, sizeof legacy, n, kind);
    auto rd = number::read(legacy, sizeof legacy);
    t.check(rd.why.empty() && rd.value.width == 8 && !rd.value.negative &&
                rd.value.bits == std::vector<uint8_t>{200} && n.width == 8 && !n.isSigned &&
                wide::toDecimal(n.i) == "200",
            "readers normalize an adapted positive signed pattern without changing its value");
    t.check(number::integerAt(legacy + 4, 16, true) == std::vector<uint8_t>{0, 0, 8, 0, 200},
            "the pattern writer narrows an adapted positive signed integer");
}

// An error's values are capped where the error is made: a long one keeps its first characters,
// cut on a whole one, and says its full length
void errorValues(Tally& t) {
    const std::string e9 = "\xC3\xA9", u10000 = "\xF0\x90\x80\x80", more = "\xE2\x80\xA6";
    t.check(cappedErrorValue("short") == "short", "a short value is unchanged");
    const std::string a300(300, 'a');
    t.check(cappedErrorValue(a300) == std::string(256, 'a') + more + "(300 characters)",
            "300 characters keep 256 and say 300");
    std::string e256;
    for (int i = 0; i < 256; ++i) e256 += e9;
    t.check(cappedErrorValue(e256) == e256, "exactly 256 characters (512 bytes): not capped");
    const std::string cut = std::string(255, 'a') + u10000 + u10000 + "b";
    t.check(cappedErrorValue(cut) == std::string(255, 'a') + u10000 + more + "(258 characters)",
            "a four-byte character at the cut is kept whole");
    t.check(cappedErrorValue(std::string(255, 'a') + e9 + e9) ==
                std::string(255, 'a') + e9 + more + "(257 characters)",
            "a two-byte character at the cut is kept whole");
    t.check(cappedErrorValue(std::string(300, 'x'), 52'428'800) ==
                std::string(256, 'x') + more + "(52,428,800 characters)",
            "a value's start and its full length: grouped by thousands");
    t.check(cappedErrorValue("whole", 5) == "whole", "a length within the cap: the value as it is");
    // Bytes that start no well-formed sequence (Latin-1 text read as UTF-8) count one each
    std::string latin1;
    for (int i = 0; i < 300; ++i) latin1 += static_cast<char>(0x80 + i % 0x40);
    t.check(utf8Chars(latin1) == 300, "300 stray continuation bytes are 300 characters");
    t.check(cappedErrorValue(latin1) == latin1.substr(0, 256) + more + "(300 characters)",
            "300 stray continuation bytes keep 256 and say 300");
    std::string leads;
    for (int i = 0; i < 150; ++i) leads += std::string("\xE9") + "x";
    t.check(utf8Chars(leads) == 300 &&
                cappedErrorValue(leads) == leads.substr(0, 256) + more + "(300 characters)",
            "a lead byte without its continuations is one character, the byte after it another");
    t.check(utf8Chars("\xC0\x80\xED\xA0\x80\xF4\x90\x80\x80") == 9,
            "an overlong form, a surrogate and a code point past U+10FFFF: one per byte");
    t.check(utf8Chars(std::string(255, 'a') + "\xE2\x82") == 257 &&
                utf8Prefix(std::string(255, 'a') + "\xE2\x82", 256) == 256,
            "a sequence cut at the end: each of its bytes alone");
    const std::string once = cappedErrorValue(std::string(300, 'z'), 1'234'567);
    t.check(cappedErrorValue(once) == once && cappedErrorValues({{"v", once}}).at(0).value == once,
            "a capped value capped again is unchanged");
    const std::string lookalike = std::string(256, 'z') + more + "(1234 characters)";
    t.check(cappedErrorValue(lookalike) == std::string(256, 'z') + more + "(274 characters)",
            "words not grouped as a capped value's are capped as any value");
    const InputError e(ErrorId{"x", false},
                       {{"path", a300}, {"text", std::string(300, 'y'), 1'000'000}, {"n", "1"}});
    t.check(e.value("path") == std::string(256, 'a') + more + "(300 characters)" &&
                e.value("text") == std::string(256, 'y') + more + "(1,000,000 characters)" &&
                e.value("n") == "1",
            "an error caps its values where it is made");
}

#ifdef __EMSCRIPTEN__
// Small blocks lie together, away from the large ones (small_blocks_web.cpp)
void smallBlocks(Tally& t) {
    constexpr size_t kLarge = 1 << 20, kPairs = 32;
    std::vector<void*> large, small;
    small.reserve(400'000); // or its own memory would count, too
    const auto freeAll = [](std::vector<void*>& all) {
        for (void* p : all) std::free(p);
        all.clear();
    };
    for (size_t i = 0; i < kPairs; ++i) {
        large.push_back(std::malloc(kLarge));
        small.push_back(std::malloc(i % 2 ? 40 : 3000));
        small.push_back(std::malloc(128u << 10));
        small.push_back(std::calloc(1, 65'536));
        small.push_back(new std::string(100, 'x'));
    }
    const auto [from, to] = std::minmax_element(large.begin(), large.end());
    const auto between =
        std::count_if(small.begin(), small.end(), [&](void* p) { return p > *from && p < *to; });
    t.check(between == 0, "small blocks between the large ones: " + std::to_string(between));
    freeAll(large);
    for (size_t i = 4; i <= small.size(); i += 4)
        delete static_cast<std::string*>(std::exchange(small[i - 1], nullptr));
    freeAll(small);

    // What's free in the regions isn't in use: a MiB taken is a MiB less of it
    const uint64_t untaken = plat::webSmallFree();
    for (size_t i = 0; i < 16; ++i) small.push_back(std::malloc(64u << 10));
    const uint64_t taken = untaken - plat::webSmallFree();
    freeAll(small);
    t.check(taken == kLarge && plat::webSmallFree() == untaken,
            "a MiB in small blocks takes " + std::to_string(taken) + " of what's free");

    // A block given back is taken again before another page is
    for (size_t i = 0; i < 20'000; ++i) small.push_back(std::malloc(100));
    const uint64_t full = plat::webSmallFree();
    for (size_t i = 0; i < small.size(); i += 2) std::free(small[i]);
    for (size_t i = 0; i < small.size(); i += 2) small[i] = std::malloc(100);
    const uint64_t again = plat::webSmallFree();
    freeAll(small);
    t.check(again == full, "half of the blocks given back and taken again took " +
                               std::to_string(full - again) + " bytes more");

    // More of them than the first region holds: the others go back
    const uint64_t before = plat::webSmallFree();
    std::vector<uint64_t> left;
    for (int round = 0; round < 3; ++round) {
        for (size_t i = 0; i < 400'000; ++i) small.push_back(std::malloc(100));
        freeAll(small);
        left.push_back(plat::webSmallFree());
    }
    t.check(left[0] <= before && left[0] + 4 * kLarge > before && left[2] == left[0],
            "free in the small blocks' regions: " + std::to_string(before) + ", then " +
                std::to_string(left[0]) + " and " + std::to_string(left[2]));

    // Each keeps its bytes, whatever is taken, changed in size and given back around it
    struct Block {
        uint8_t* at;
        size_t size;
        uint8_t fill;
    };
    std::vector<Block> held;
    held.reserve(3001);
    const auto inUse = [] { return uint64_t{mallinfo().uordblks} - plat::webSmallFree(); };
    const uint64_t usedBefore = inUse();
    std::mt19937 random(330);
    const auto size = [&]() -> size_t {
        const size_t top[] = {40, 300, 2100, 10'000, 140'000};
        return random() % top[random() % std::size(top)];
    };
    size_t wrong = 0;
    const auto check = [&](const Block& b, size_t n) {
        for (size_t i = 0; i < n; ++i) wrong += b.at[i] != b.fill;
    };
    const auto take = [&](uint8_t* p, size_t n) {
        wrong += !p || reinterpret_cast<uintptr_t>(p) % 8;
        const auto fill = static_cast<uint8_t>(random());
        std::memset(p, fill, n);
        held.push_back({p, n, fill});
    };
    for (int step = 0; step < 60'000; ++step) {
        const size_t n = size();
        const size_t what = random() % 8;
        if (held.empty() || (what < 4 && held.size() < 3000)) {
            auto* p = static_cast<uint8_t*>(what ? std::malloc(n) : std::calloc(n, 1));
            for (size_t i = 0; !what && i < n; ++i) wrong += p[i] != 0;
            take(p, n);
            continue;
        }
        std::swap(held[random() % held.size()], held.back());
        const Block b = held.back();
        held.pop_back();
        check(b, b.size);
        if (what < 6) {
            std::free(b.at);
            continue;
        }
        auto* p = static_cast<uint8_t*>(std::realloc(b.at, n + 1));
        check({p, b.size, b.fill}, std::min(b.size, n + 1));
        take(p, n + 1);
    }
    for (const Block& b : held) {
        check(b, b.size);
        std::free(b.at);
    }
    t.check(wrong == 0,
            "blocks taken and given back at random: " + std::to_string(wrong) + " wrong bytes");
    // A page or two of each size can stay
    const uint64_t stays = inUse() - std::min(inUse(), usedBefore);
    t.check(stays < 256u << 10,
            "in use after all of them were given back: " + std::to_string(stays) + " bytes more");

    // Every free page is found again, before another region is taken
    constexpr size_t kPage = 4096;
    small.reserve(static_cast<size_t>(plat::webSmallFree() / kPage));
    const auto withTheList = mallinfo().uordblks;
    while (plat::webSmallFree() && small.size() < small.capacity())
        small.push_back(std::malloc(kPage));
    t.check(!plat::webSmallFree() && mallinfo().uordblks == withTheList,
            "of the free pages, " + std::to_string(plat::webSmallFree()) + " bytes aren't taken");
    freeAll(small);
}
#endif

void runCoreTests(Tally& t, const std::string& spillRoot, const TestItem& item) {
    // Each group on its own: an unexpected exception fails that group, not the run
    auto group = [&](const char* name, auto&& f) {
        item(std::string("core/") + name, [&] {
            try {
                f();
            } catch (const std::exception& e) {
                t.check(false, std::string(name) + " threw: " + e.what());
            }
        });
    };
    group("ropes", [&] { ropes(t, spillRoot); });
    group("budget-and-spill", [&] { budgetAndSpill(t, spillRoot); });
    group("disk-cap", [&] { diskCap(t, spillRoot); });
    group("drop-source", [&] { dropSource(t, spillRoot); });
    group("source-keys-bounded", [&] { sourceKeysBounded(t, spillRoot); });
    group("op-memory", [&] { opMemory(t, spillRoot); });
    group("op-memory-count", [&] { opMemoryCount(t, spillRoot); });
#ifdef __EMSCRIPTEN__
    group("small-blocks", [&] { smallBlocks(t); });
#endif
    group("sink", [&] { sink(t, spillRoot); });
    group("params", [&] { params(t); });
    group("cancel", [&] { cancel(t, spillRoot); });
    group("inputs", [&] { inputs(t, spillRoot); });
    group("throwing-reads", [&] { throwingReads(t, spillRoot); });
    group("numbers", [&] { numbers(t); });
    group("error-values", [&] { errorValues(t); });
    group("uuid", [&] {
        uuid::Bytes bytes{};
        uuid::read("919108f7-52d1-3320-5bac-f847db4148a8", bytes);
        uuid::layout(bytes, 4);
        t.check(uuid::format(bytes, "-") == "919108f7-52d1-4320-9bac-f847db4148a8",
                "RFC 9562 Appendix A.3 maps the random bytes to version 4");
        uuid::read("2489e9ad-2ee2-0e00-0ec9-32d5f69181c0", bytes);
        uuid::layout(bytes, 8);
        t.check(uuid::format(bytes, "-") == "2489e9ad-2ee2-8e00-8ec9-32d5f69181c0",
                "RFC 9562 Appendix B.1 maps custom bytes to version 8");
        uuid::read("017f22e2-79b0-7aff-bfff-ffffffffffff", bytes);
        t.check(uuid::incrementRandom(bytes) &&
                    uuid::format(bytes, "-") == "017f22e2-79b0-7b00-8000-000000000000",
                "v7 random carry skips the variant and leaves the version and time intact");
        uuid::read("017f22e2-79b0-7fff-bfff-ffffffffffff", bytes);
        t.check(!uuid::incrementRandom(bytes), "v7 random overflow is refused");
    });
}

} // namespace bineye::bitsmixer::test

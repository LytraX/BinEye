// The engine's test runner (bitsmixer-nodes.md 3.6), native and WebAssembly alike:
//
//   bm-engine-tests --ops <src-shared/ops> [--core] [--vectors] [--graphs] [--container]
//                   [--concurrency [n]] [--html] [--convert] [--lift]
//                   [--op <id>] [--report <file>] [--spill-root <dir>] [--chains <dir>]...
//
// With none of --core, --vectors, --graphs, --container and --concurrency it runs the first four
// (the concurrency tests are for the sanitizer builds, and take a scale: 1 by default). --html
// runs Parse HTML's suites alone, --convert the conversions' rules and round trips alone, --lift
// the lists' rule and its edges alone (in the graphs' run otherwise).
// - graphs: the graph scenarios of src-shared/ops/graphs (graph_tests.cpp), and the trimmed
//   OpenSSL's algorithms;
// - concurrency: the store and the evaluator from several threads (concurrency_tests.cpp).
// - core: the store, ropes, keys, spill, the disk cap, the sink, parameters.
// - container: the document container (container_tests.cpp, DOCUMENT.md).
// - vectors: every op's vectors/*.json, and the generic checks on each case:
//   - vector: the output (or the error, with its values) is the expected one;
//   - determinism: a second run gives the same bytes and the same structural key;
//   - chunks: the input fed in 1-byte, 7-byte, 4 KiB and random pieces (streaming ops), as a rope
//     of uneven chunks, and through a store of 4 KiB chunks: the same result as the whole-buffer
//     run;
//   - size: the output's size agrees with "outputSize";
//   - seek: a seekable op's windows equal the same windows of the full output;
//   - budget: a case with its own memory budget stays within it;
//   and every op folder's roundtrips.json: random bytes of each size, there and back, unchanged;
//   and every built-in chain's vectors (chain_vectors.cpp), its folders found under the ops folder
//   and under each --chains folder (the test fixture's).
// --report writes one JSON line per case (its result as hashes, and each check), which
// scripts/bitsmixer/compare-reports.mjs compares between the native and the WebAssembly runs.
#include "check.h"
#include "engine/list.h"
#include "engine/run.h"
#include "core/store.h"
#include "record/format.h"
#include "record/record.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#ifdef _WIN32
#include <crtdbg.h>
#include <stdlib.h>
#include <windows.h>
#endif

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <map>
#include <set>
#include <string>

using namespace bineye;
using namespace bineye::bitsmixer;
using namespace bineye::bitsmixer::test;
using json = nlohmann::json;

namespace {

struct Outcome {
    bool crashed = false; // anything but an OpError: a bug
    std::string crash;
    std::string errorKey;
    std::map<std::string, std::string> errorValues;
    std::vector<Rope> outputs;
    std::vector<std::string> sha; // per output

    bool same(const Outcome& o) const {
        return crashed == o.crashed && errorKey == o.errorKey && errorValues == o.errorValues &&
               sha == o.sha;
    }
    std::string describe() const {
        if (crashed) return "crash: " + crash;
        if (!errorKey.empty()) {
            std::string s = errorKey;
            for (auto& [k, v] : errorValues) s += " " + k + "=" + v;
            return s;
        }
        std::string s;
        for (auto& h : sha) s += h.substr(0, 16) + " ";
        return s;
    }
};

uint64_t fnv(const std::string& s) {
    uint64_t h = 1469598103934665603ull;
    for (unsigned char c : s) h = (h ^ c) * 1099511628211ull;
    return h;
}

const std::set<std::string>& engineErrorNames() {
    static std::set<std::string> names = [] {
        std::set<std::string> s;
        for (auto& e : bineye::bitsmixer::engine_errors::all) s.insert(e.name);
        return s;
    }();
    return names;
}

struct CaseRun {
    const OpSpec& spec;
    const VectorCase& vc;
    Tally& t;
    std::string label;
};

Outcome runWith(const CaseRun& cr, Store& store, const FeedPlan& feed,
                const std::vector<size_t>& cuts) {
    Outcome o;
    try {
        RunInputs inputs;
        for (auto& [port, value] : cr.vc.inputs) {
            inputs[port] =
                cuts.empty()
                    ? ropeFromBytes(store, value.bytes.data(), value.bytes.size())
                    : ropeFromBytesCut(store, value.bytes.data(), value.bytes.size(), cuts);
        }
        RunOptions opt;
        opt.feed = feed;
        opt.inputTypes = cr.vc.types;
        RunResult r = runOp(store, cr.spec, cr.vc.params, inputs, opt);
        for (size_t i = 0; i < r.outputs.size(); ++i) {
            auto f = r.failures.find(i);
            // An output's own error stands for its hash
            o.sha.push_back(f == r.failures.end() ? sha256Hex(r.outputs[i])
                                                  : "error " + f->second.first);
        }
        o.outputs = std::move(r.outputs);
    } catch (const OpError& e) {
        o.errorKey = e.key(cr.spec.id);
        for (auto& v : e.values()) o.errorValues[v.name] = v.value;
        // An op throws only the errors its texts declare; the engine only its own
        bool declared = e.id().engine ? engineErrorNames().count(e.id().name) != 0
                                      : std::find(cr.spec.errors.begin(), cr.spec.errors.end(),
                                                  e.id().name) != cr.spec.errors.end();
        cr.t.check(declared, cr.label + ": an undeclared error " + o.errorKey);
    } catch (const std::exception& e) {
        o.crashed = true;
        o.crash = e.what();
    }
    return o;
}

// A list output against an expected one, item by item: the layout is the op's
bool sameList(const Rope& got, const VectorValue& want, std::string& detail) {
    try {
        list::Reader r(got);
        if (r.itemType() != want.itemType) {
            detail = "a list of " + std::string(valueTypeName(r.itemType()));
            return false;
        }
        if (r.count() != want.items.size()) {
            detail = std::to_string(r.count()) + " items, not " + std::to_string(want.items.size());
            return false;
        }
        for (uint64_t k = 0; k < r.count(); ++k) {
            auto b = r.itemBytes(k);
            if (b != want.items[static_cast<size_t>(k)]) {
                detail = "item " + std::to_string(k) + " is " + hexOf(b.data(), b.size());
                return false;
            }
        }
        return true;
    } catch (const OpError& e) {
        detail = std::string("not a list: ") + e.what();
        return false;
    }
}

// A record output against an expected JSON value: written as minified JSON by the
// engine's own writer, then compared as JSON values: numbers by value, members by name
// `want` within `got` (a jsonSubset): an object's listed members, an array's items one
// for one, a scalar equal
bool holds(const nlohmann::json& got, const nlohmann::json& want) {
    if (want.is_object()) {
        if (!got.is_object()) return false;
        for (auto& [k, v] : want.items())
            if (!got.contains(k) || !holds(got[k], v)) return false;
        return true;
    }
    if (want.is_array()) {
        if (!got.is_array() || got.size() != want.size()) return false;
        for (size_t i = 0; i < want.size(); ++i)
            if (!holds(got[i], want[i])) return false;
        return true;
    }
    return got == want;
}

// BM_RECORD_DUMP: every record a case's op gives, written there as minified JSON, as
// <FNV-1a 64 of the case's label, hex>.json, with the label in labels.txt (media-oracle.py
// compares the records of files made by the systems' own encoders with their own readers)
void dumpRecord(const std::string& label, const std::vector<uint8_t>& text) {
#ifdef _MSC_VER
#pragma warning(push)
#pragma warning(disable : 4996) // getenv: only read here, on the runner's thread
#endif
    const char* dir = std::getenv("BM_RECORD_DUMP");
#ifdef _MSC_VER
#pragma warning(pop)
#endif
    if (!dir) return;
    char name[32];
    std::snprintf(name, sizeof name, "%016llx.json", static_cast<unsigned long long>(fnv(label)));
    std::ofstream f(std::string(dir) + "/" + name, std::ios::binary);
    f.write(reinterpret_cast<const char*>(text.data()), static_cast<std::streamsize>(text.size()));
    std::ofstream l(std::string(dir) + "/labels.txt", std::ios::app);
    l << name << '\t' << label << '\n';
}

bool sameRecord(Store& st, const Rope& got, const VectorValue& want, std::string& detail,
                const std::string& label = {}) {
    try {
        record::Reader r(got);
        if (!r.valid()) {
            detail = "not a record";
            return false;
        }
        ChunkSink sink(st, UINT64_MAX);
        record::FormatOptions o;
        o.pretty = false;
        record::FormatRun run(r, o);
        while (!run.step(UINT64_MAX, sink)) {
        }
        std::vector<uint8_t> text = readRope(sink.finish());
        if (!label.empty()) dumpRecord(label, text);
        auto a = nlohmann::json::parse(text.begin(), text.end());
        auto b = nlohmann::json::parse(want.json);
        if (want.subset ? holds(a, b) : a == b) return true;
        std::string s(text.begin(), text.end());
        detail = "the record " + (s.size() > 600 ? s.substr(0, 600) + "..." : s);
        return false;
    } catch (const std::exception& e) {
        detail = std::string("the record: ") + e.what();
        return false;
    }
}

StoreConfig storeConfig(uint64_t budget, size_t chunk, const std::string& spillRoot) {
    StoreConfig c;
    c.memoryBudget = budget;
    c.chunkSize = chunk;
    c.spillRoot = spillRoot;
    c.spillLimit = 4ull << 30;
    return c;
}

// An op's stores, kept from case to case: making a store makes its spill folder, which
// cost most of a small case's time (the Math ops' tens of thousands of cases). A case with its own
// budget gets fresh stores, so its peak is its own
struct StoreCache {
    std::unique_ptr<Store> main, small;
    Store& get(std::unique_ptr<Store>& slot, uint64_t budget, size_t chunk,
               const std::string& spillRoot) {
        if (!slot) slot = std::make_unique<Store>(storeConfig(budget, chunk, spillRoot));
        return *slot;
    }
};

// A case's output into BM_COMPRESS_OUT, as <FNV-1a 64 of its label, hex>.bin
void keepOutput(const std::string& label, const Rope& out) {
#ifdef _MSC_VER
#pragma warning(push)
#pragma warning(disable : 4996) // getenv: only read here, on the runner's thread
#endif
    const char* dir = std::getenv("BM_COMPRESS_OUT");
#ifdef _MSC_VER
#pragma warning(pop)
#endif
    if (!dir) return;
    char name[32];
    std::snprintf(name, sizeof name, "%016llx.bin", static_cast<unsigned long long>(fnv(label)));
    std::ofstream f(std::string(dir) + "/" + name, std::ios::binary);
    std::vector<uint8_t> b = readRope(out);
    f.write(reinterpret_cast<const char*>(b.data()), static_cast<std::streamsize>(b.size()));
}

json runCase(const OpSpec& spec, const VectorCase& vc, Tally& t, const std::string& spillRoot,
             StoreCache* cache = nullptr) {
    std::string label = spec.id + " / " + vc.file + " / " + vc.name;
    CaseRun cr{spec, vc, t, label};
    json checks = json::object();
    auto record = [&](const char* name, bool ok, const std::string& detail) {
        t.check(ok, label + ": " + name + (detail.empty() ? "" : " (" + detail + ")"));
        checks[name] = ok;
    };

#ifdef __EMSCRIPTEN__
    // No spill in WebAssembly yet: a case's small budget can't be met there (said in the report).
    // A budget of 256 MiB or more needs no spill (scrypt's refusal names its budget), so
    // it's the case's own, as natively
    uint64_t budget = vc.budget >= (256ull << 20) ? vc.budget : 512ull << 20;
#else
    uint64_t budget = vc.budget ? vc.budget : (256ull << 20);
#endif
    Outcome first;
    uint64_t peak = 0;
    bool shared = cache && !vc.budget;
    {
        std::unique_ptr<Store> own;
        if (!shared)
            own = std::make_unique<Store>(storeConfig(budget, kDefaultChunkSize, spillRoot));
        Store& store =
            shared ? cache->get(cache->main, budget, kDefaultChunkSize, spillRoot) : *own;
        first = runWith(cr, store, FeedPlan{}, {});
        peak = store.stats().peak;
        // vector: the expected result
        bool ok = !first.crashed;
        std::string detail = first.describe();
        if (ok && !vc.errorKey.empty()) {
            // "<op id>.errors.*": any of the op's own errors (JSONTestSuite's n_ files)
            bool any =
                vc.errorKey.size() > 2 && vc.errorKey.compare(vc.errorKey.size() - 2, 2, ".*") == 0;
            ok = any ? first.errorKey.rfind(vc.errorKey.substr(0, vc.errorKey.size() - 1), 0) == 0
                     : first.errorKey == vc.errorKey &&
                           (!vc.errorValues || *vc.errorValues == first.errorValues);
        } else if (ok) {
            ok = first.errorKey.empty();
            for (auto& [port, want] : vc.outputs) {
                int i = spec.outputIndex(port);
                if (!ok || i < 0) {
                    ok = false;
                    break;
                }
                const Rope& got = first.outputs[static_cast<size_t>(i)];
                if (!want.sha256.empty())
                    ok = first.sha[static_cast<size_t>(i)] == want.sha256;
                else if (want.list)
                    ok = sameList(got, want, detail);
                else if (want.record)
                    ok = sameRecord(store, got, want, detail, label + " / " + port);
                else
                    ok = readRope(got) == want.bytes;
            }
        }
        record("vector", ok, ok ? "" : "got " + detail);

        // back: a compressor's output through its decompressor gives the input again;
        // its bytes go to BM_COMPRESS_OUT for compress-oracle.py (Python's zlib, bz2, lzma)
        if (vc.back && first.errorKey.empty() && !first.crashed && !first.outputs.empty()) {
            bool backOk = false;
            std::string why;
            const OpSpec* b = findOp(vc.back->op);
            auto main = vc.inputs.find(spec.inputs.empty() ? "" : spec.inputs[0].id);
            if (!b || main == vc.inputs.end()) {
                why = "no op " + vc.back->op + " or no input";
            } else {
                try {
                    RunInputs in;
                    in[b->inputs[0].id] = first.outputs[0];
                    RunResult r = runOp(store, *b, vc.back->params, in);
                    backOk = readRope(r.outputs.at(0)) == main->second.bytes;
                    if (!backOk) why = "not the input";
                } catch (const OpError& e) {
                    why = e.key(b->id);
                }
            }
            record("back", backOk, why);
            keepOutput(label, first.outputs[0]);
        }

        // determinism: the same bytes, and the same structural key
        Outcome again = runWith(cr, store, FeedPlan{}, {});
        bool det = again.same(first);
        for (size_t i = 0; det && i < first.outputs.size(); ++i) {
            det = first.outputs[i].key() == again.outputs[i].key();
        }
        record("determinism", det, det ? "" : again.describe());

        // size: the output against "outputSize"
        if (first.errorKey.empty() && !first.crashed && !vc.inputs.empty()) {
            auto main = vc.inputs.find(spec.inputs.empty() ? "" : spec.inputs[0].id);
            int64_t want =
                main == vc.inputs.end() ? -1 : spec.outputSize.forInput(main->second.bytes.size());
            if (want >= 0) {
                uint64_t got = first.outputs[0].size();
                bool sizeOk = spec.outputSize.exact ? got == static_cast<uint64_t>(want)
                                                    : got <= static_cast<uint64_t>(want);
                record("size", sizeOk, std::to_string(got) + " against " + std::to_string(want));
            }
        }

        // seek: windows of a seekable op, without the prefix
        if (spec.seekableFor(vc.params) && first.errorKey.empty() && !first.crashed) {
            const Rope& full = first.outputs[0];
            uint64_t n = full.size();
            bool seekOk = true, declined = false;
            std::string where;
            if (spec.shape == Shape::Whole) {
                // The evaluator cuts a whole op's windows to this size: it must be the output's
                try {
                    RunInputs inputs;
                    for (auto& [port, value] : vc.inputs) {
                        inputs[port] = ropeFromBytes(store, value.bytes.data(), value.bytes.size());
                    }
                    int64_t ws = wholeWindowSize(store, spec, vc.params, inputs);
                    if (ws != static_cast<int64_t>(n)) {
                        seekOk = false;
                        where = "window size " + std::to_string(ws) + ", output " +
                                std::to_string(n) + "; ";
                    }
                } catch (const std::exception& e) {
                    seekOk = false;
                    where = std::string("window size: ") + e.what() + "; ";
                }
            }
            for (uint64_t off : {uint64_t{0}, uint64_t{1}, uint64_t{15}, uint64_t{16}, uint64_t{17},
                                 n / 2, n ? n - 1 : 0}) {
                if (off >= n) continue;
                uint64_t len = std::min<uint64_t>(4096, n - off);
                try {
                    RunInputs inputs;
                    for (auto& [port, value] : vc.inputs) {
                        inputs[port] = ropeFromBytes(store, value.bytes.data(), value.bytes.size());
                    }
                    std::optional<Rope> got = runFrom(store, spec, vc.params, inputs, off, len);
                    // A window the op declines for this run: the value is run instead
                    if (!got) {
                        declined = true;
                        continue;
                    }
                    std::vector<uint8_t> a = readRope(*got), b(static_cast<size_t>(len));
                    full.read(off, b.size(), b.data());
                    if (a != b) {
                        seekOk = false;
                        where = "offset " + std::to_string(off);
                    }
                } catch (const std::exception& e) {
                    seekOk = false;
                    where = "offset " + std::to_string(off) + ": " + e.what();
                }
            }
            record("seek", seekOk, seekOk && declined ? "declined" : where);
        }
        first.outputs.clear(); // the chunks die with their store
    }

    // chunks: other cuts of the input, other chunkings of the store
    {
        bool chunksOk = true;
        std::string detail;
        auto compare = [&](const Outcome& o, const std::string& how) {
            if (!o.same(first)) {
                chunksOk = false;
                detail += how + ": " + o.describe() + "; ";
            }
        };
        std::unique_ptr<Store> own, ownSmall;
        if (!shared) {
            own = std::make_unique<Store>(storeConfig(budget, kDefaultChunkSize, spillRoot));
            ownSmall = std::make_unique<Store>(storeConfig(budget, 4096, spillRoot));
        }
        Store& store =
            shared ? cache->get(cache->main, budget, kDefaultChunkSize, spillRoot) : *own;
        if (spec.shape == Shape::Streaming) {
            for (size_t size : {size_t{1}, size_t{7}, size_t{4096}}) {
                compare(runWith(cr, store, FeedPlan{FeedPlan::Kind::Fixed, size, 0}, {}),
                        std::to_string(size) + "-byte pieces");
            }
            compare(runWith(cr, store, FeedPlan{FeedPlan::Kind::Random, 65536, fnv(label)}, {}),
                    "random pieces");
        }
        compare(runWith(cr, store, FeedPlan{}, {1, 7, 4096, 65537, 3, size_t{1} << 20}),
                "uneven rope");
        Store& small = shared ? cache->get(cache->small, budget, 4096, spillRoot) : *ownSmall;
        compare(runWith(cr, small, FeedPlan{}, {}), "4 KiB chunks");
        record("chunks", chunksOk, detail);
    }

#ifndef __EMSCRIPTEN__
    if (vc.budget) record("budget", peak <= vc.budget, "peak " + std::to_string(peak));
#else
    (void)peak;
#endif

    json result = json::object();
    if (first.crashed)
        result["crash"] = first.crash;
    else if (!first.errorKey.empty())
        result["error"] = {{"key", first.errorKey}, {"values", first.errorValues}};
    else {
        for (size_t i = 0; i < first.sha.size(); ++i)
            result["out"][spec.outputs[i].id] = first.sha[i];
    }
    return {{"op", spec.id},
            {"file", vc.file},
            {"case", vc.name},
            {"result", result},
            {"checks", checks}};
}

void runVectors(const std::string& opsDir, const std::string& only, const std::string& spillRoot,
                std::ofstream& report, Tally& t) {
    std::vector<OpVectors> all = loadVectors(opsDir);

    // The texts of the engine's errors, both ways
    std::vector<std::string> texts = engineErrorTexts(opsDir);
    for (auto& name : engineErrorNames()) {
        t.check(std::find(texts.begin(), texts.end(), name) != texts.end(),
                "engine error " + name + " has a text in engine.texts.en.json");
    }
    for (auto& name : texts) {
        t.check(engineErrorNames().count(name) != 0,
                "engine.texts.en.json's " + name + " is an engine error");
    }

    std::set<std::string> folders;
    for (auto& ov : all) {
        folders.insert(ov.opId);
        if (!only.empty() && ov.opId != only) continue;
        const OpSpec* spec = findOp(ov.opId);
        if (!t.check(spec != nullptr, ov.opDir + ": " + ov.opId + " is in the generated table"))
            continue;
        t.check(!ov.cases.empty(), ov.opId + " has vectors");
        // The class matches the shape
        std::unique_ptr<Op> op = spec->make();
        bool shapeOk = spec->shape == Shape::Streaming
                           ? dynamic_cast<StreamingOp*>(op.get()) != nullptr
                           : dynamic_cast<WholeOp*>(op.get()) != nullptr;
        t.check(shapeOk, ov.opId + ": its class has its shape");
        auto t0 = std::chrono::steady_clock::now();
        int before = t.failed;
        StoreCache stores;
        for (auto& vc : ov.cases) {
            json line = runCase(*spec, vc, t, spillRoot, &stores);
            if (report) report << line.dump() << "\n";
        }
        double sec = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
        std::printf("%-28s %3zu cases  %s  %.2f s\n", ov.opId.c_str(), ov.cases.size(),
                    t.failed == before ? "ok" : "FAILED", sec);
        std::fflush(stdout);
    }
    for (auto& s : opTable()) t.check(folders.count(s.id) != 0, s.id + " has an op folder");
}

// The round trips (roundtrips.json): seeded random bytes of each size through `there` and `back`
// must come out unchanged. The sizes go past 4 MiB, so values of several store chunks go both ways.
void runRoundTrips(const std::string& opsDir, const std::string& only, const std::string& spillRoot,
                   std::ofstream& report, Tally& t) {
    std::vector<RoundTrip> all = loadRoundTrips(opsDir);
#ifdef __EMSCRIPTEN__
    uint64_t budget = 512ull << 20;
#else
    uint64_t budget = 256ull << 20;
#endif
    for (auto& rt : all) {
        if (!only.empty() && rt.there.op != only && rt.back.op != only) continue;
        std::string label = rt.there.op + " / " + rt.file + " / " + rt.name;
        const OpSpec* there = findOp(rt.there.op);
        const OpSpec* back = findOp(rt.back.op);
        if (!t.check(there && back, label + ": both ops are in the table")) continue;
        if (!t.check(!there->inputs.empty() && !back->inputs.empty(), label + ": both take input"))
            continue;
        auto t0 = std::chrono::steady_clock::now();
        bool ok = true;
        std::string detail;
        json mids =
            json::object(); // the middle value's hash per size: native and WebAssembly agree
        for (uint64_t size : rt.sizes) {
            std::vector<uint8_t> bytes = generate("random", size, rt.seed ^ (size * 0x9E37u), 0);
            std::string how = std::to_string(size) + " bytes";
            const std::string* step = &rt.there.op; // the op running, for an error's key
            try {
                Store store(storeConfig(budget, kDefaultChunkSize, spillRoot));
                RunInputs in1;
                in1[there->inputs[0].id] = ropeFromBytes(store, bytes.data(), bytes.size());
                RunResult mid = runOp(store, *there, rt.there.params, in1);
                mids[std::to_string(size)] = sha256Hex(mid.outputs.at(0));
                RunInputs in2;
                in2[back->inputs[0].id] = mid.outputs.at(0);
                step = &rt.back.op;
                RunResult end = runOp(store, *back, rt.back.params, in2);
                if (readRope(end.outputs.at(0)) != bytes) {
                    ok = false;
                    detail += how + ": not the same bytes; ";
                }
            } catch (const OpError& e) {
                ok = false;
                detail += how + ": " + e.key(*step) + "; ";
            } catch (const std::exception& e) {
                ok = false;
                detail += how + ": crash " + e.what() + "; ";
            }
        }
        t.check(ok, label + ": round trip" + (detail.empty() ? "" : " (" + detail + ")"));
        double sec = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
        std::printf("round trip %-40s %2zu sizes  %s  %.2f s\n",
                    (rt.there.op + " / " + rt.name).c_str(), rt.sizes.size(), ok ? "ok" : "FAILED",
                    sec);
        if (report) {
            json line = {{"op", "round trip " + rt.there.op},
                         {"back", rt.back.op},
                         {"file", rt.file},
                         {"case", rt.name},
                         {"result", {{"middle", mids}}},
                         {"checks", {{"roundTrip", ok}}}};
            report << line.dump() << "\n";
        }
    }
}

} // namespace

int main(int argc, char** argv) {
#ifdef _WIN32
    // Never a dialog (CI has no one to click it): CRT reports and crashes go to stderr
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
    _set_abort_behavior(0, _WRITE_ABORT_MSG | _CALL_REPORTFAULT);
    _CrtSetReportMode(_CRT_ASSERT, _CRTDBG_MODE_FILE);
    _CrtSetReportFile(_CRT_ASSERT, _CRTDBG_FILE_STDERR);
    _CrtSetReportMode(_CRT_ERROR, _CRTDBG_MODE_FILE);
    _CrtSetReportFile(_CRT_ERROR, _CRTDBG_FILE_STDERR);
#endif
    std::setvbuf(stdout, nullptr, _IONBF, 0);
    std::string opsDir, only, report, spillRoot, detectReport, detectFile, benchText, mojibakeFile;
    std::string benchHash, benchCipher, benchCompress, benchArchive, benchCheck, benchMedia;
    std::string benchFloats, formatCorpus;
    std::vector<std::string> chainRoots; // --chains: more folders of chain folders
    bool timeFormats = false;
    uint64_t benchMib = 1024;
    bool core = false, vectors = false, graphs = false, container = false, htmlOnly = false,
         convertOnly = false, liftOnly = false, textOnly = false;
    int concurrency = 0;
    for (int i = 1; i < argc; ++i) {
        std::string a = argv[i];
        auto next = [&]() -> std::string { return i + 1 < argc ? argv[++i] : ""; };
        if (a == "--ops")
            opsDir = next();
        else if (a == "--op")
            only = next();
        else if (a == "--chains")
            chainRoots.push_back(next());
        else if (a == "--report")
            report = next();
        else if (a == "--spill-root")
            spillRoot = next();
        else if (a == "--core")
            core = true;
        else if (a == "--vectors")
            vectors = true;
        else if (a == "--container")
            container = true;
        else if (a == "--graphs")
            graphs = true;
        else if (a == "--text")
            textOnly = true;
        else if (a == "--detect-report" && i + 1 < argc)
            detectReport = argv[++i];
        else if (a == "--detect" && i + 1 < argc)
            detectFile = argv[++i];
        else if (a == "--mojibake" && i + 1 < argc)
            mojibakeFile = argv[++i];
        else if (a == "--bench-text" && i + 1 < argc)
            benchText = argv[++i];
        else if (a == "--bench-hash" && i + 1 < argc)
            benchHash = argv[++i];
        else if (a == "--bench-cipher" && i + 1 < argc)
            benchCipher = argv[++i];
        else if (a == "--bench-compress" && i + 1 < argc)
            benchCompress = argv[++i];
        else if (a == "--bench-archive" && i + 1 < argc)
            benchArchive = argv[++i];
        else if (a == "--bench-media" && i + 1 < argc)
            benchMedia = argv[++i];
        else if (a == "--bench-check" && i + 1 < argc)
            benchCheck = argv[++i];
        else if (a == "--bench-floats" && i + 1 < argc)
            benchFloats = argv[++i];
        else if (a == "--format-corpus")
            formatCorpus = next();
        else if (a == "--time-formats")
            timeFormats = true;
        else if (a == "--bench-mib" && i + 1 < argc)
            benchMib = std::stoull(argv[++i]);
        else if (a == "--html")
            htmlOnly = true;
        else if (a == "--convert")
            convertOnly = true;
        else if (a == "--lift")
            liftOnly = true;
        else if (a == "--concurrency")
            concurrency = i + 1 < argc && argv[i + 1][0] != '-' ? std::atoi(argv[++i]) : 1;
        else {
            std::fprintf(stderr, "unknown argument %s\n", a.c_str());
            return 2;
        }
    }
    if (!formatCorpus.empty()) {
        Tally tally;
        runFormatCorpus(tally, formatCorpus, timeFormats);
        std::printf("%d passed, %d failed\n", tally.passed, tally.failed);
        return tally.failed ? 1 : 0;
    }
    if (convertOnly) {
        // The conversions' rules and round trips alone
        Tally ct;
        std::ofstream cout;
        if (!report.empty()) cout.open(report, std::ios::binary);
        runConvertTests(ct, opsDir, &cout);
        std::printf("%d passed, %d failed\n", ct.passed, ct.failed);
        return ct.failed ? 1 : 0;
    }
    if (liftOnly) {
        // The lists' rule and its edges alone
        Tally lt;
        std::ofstream lout;
        if (!report.empty()) lout.open(report, std::ios::binary);
        if (spillRoot.empty()) spillRoot = plat::tempDir();
        runLiftTests(lt, opsDir, spillRoot, &lout);
        std::printf("%d passed, %d failed\n", lt.passed, lt.failed);
        return lt.failed ? 1 : 0;
    }
    if (!benchFloats.empty()) {
        runFloatsBench(benchFloats);
        return 0;
    }
    if (!benchHash.empty()) {
        runHashBench(benchHash, benchMib);
        return 0;
    }
    if (!benchCipher.empty()) {
        runCipherBench(benchCipher, benchMib);
        return 0;
    }
    if (!benchCompress.empty()) {
        runCompressBench(benchCompress, benchMib);
        return 0;
    }
    if (!benchCheck.empty()) {
        runCheckBench(benchCheck, benchMib);
        return 0;
    }
    if (!benchArchive.empty()) {
        runArchiveBench(benchArchive, benchMib);
        return 0;
    }
    if (!benchMedia.empty()) {
        runMediaBench(benchMedia, opsDir, benchMib);
        return 0;
    }
    if (!benchText.empty()) {
        runTextBench(opsDir, benchText);
        return 0;
    }
    if (!mojibakeFile.empty()) {
        // One UTF-8 file through Fix mojibake (Auto, to UTF-8): the text and the words
        printMojibake(mojibakeFile);
        return 0;
    }
    if (!detectFile.empty()) {
        // One file's candidates, for working on the detector
        printDetect(detectFile);
        return 0;
    }
    if (!detectReport.empty()) {
        // Detect encoding's accuracy over the corpus, for the report
        runDetectReport(opsDir, detectReport);
        return 0;
    }
    if (textOnly) {
        // The text codecs alone, for working on the encodings
        Tally tt;
        std::ofstream tout;
        if (!report.empty()) tout.open(report, std::ios::binary);
        runTextTests(tt, opsDir, &tout);
        runDetectTests(tt, opsDir);
        std::printf("%d passed, %d failed\n", tt.passed, tt.failed);
        return tt.failed ? 1 : 0;
    }
    if (htmlOnly) {
        // Parse HTML's suites alone, for working on the parser
        Tally ht;
        std::ofstream hout;
        if (!report.empty()) hout.open(report, std::ios::binary);
        runHtmlTests(ht, opsDir, &hout);
        std::printf("%d passed, %d failed\n", ht.passed, ht.failed);
        return ht.failed ? 1 : 0;
    }
    if (!core && !vectors && !graphs && !concurrency && !container)
        core = vectors = graphs = container = true;
    if ((vectors || graphs) && opsDir.empty()) {
        std::fprintf(stderr, "--ops <src-shared/ops> is needed for the vectors\n");
        return 2;
    }
    if (spillRoot.empty()) spillRoot = plat::tempDir();
    Tally t;
    try {
        if (core) {
            std::printf("core\n");
            runCoreTests(t, spillRoot);
            runFormatTests(t);
            runFormatCorpus(t, opsDir + "/analyse/format-detect/corpus.tsv", false);
        }
        std::ofstream out;
        if (!report.empty()) out.open(report, std::ios::binary);
        if (vectors) {
            std::printf("text codecs\n");
            runTextTests(t, opsDir, &out);
            runDetectTests(t, opsDir);
            std::printf("regex\n");
            runRegexTests(t, opsDir, &out);
            std::printf("floats\n");
            runFloatsTests(t, opsDir);
            std::printf("jsonpath\n");
            runJsonPathTests(t, opsDir, &out);
            std::printf("xpath\n");
            runXPathTests(t, opsDir, &out);
            std::printf("html\n");
            runHtmlTests(t, opsDir, &out);
            std::printf("yaml, toml and xml suites\n");
            runSuiteTests(t, opsDir, &out);
            std::printf("conversions\n");
            runConvertTests(t, opsDir, &out);
            std::printf("vectors (%zu ops in the table)\n", opTable().size());
            runVectors(opsDir, only, spillRoot, out, t);
            std::printf("chains\n");
            chainRoots.insert(chainRoots.begin(), opsDir);
            runChainVectors(chainRoots, only, spillRoot, &out, t);
            std::printf("fast hashes\n");
            runFastHashTests(t, only, &out);
            std::printf("round trips\n");
            runRoundTrips(opsDir, only, spillRoot, out, t);
            // 7z and RAR on cut ropes, with the archive ops' vectors
            if (only.empty() || only.rfind("compress.archive", 0) == 0)
                runArchiveCutTests(t, opsDir);
            // Parse media's reads on 1 GiB files, with its vectors
            if (only.empty() || only == "parse.media.parse") runMediaTests(t, opsDir);
        }
        if (container) {
            std::printf("container\n");
            runContainerTests(t, spillRoot, &out);
        }
        if (graphs) {
            std::printf("graphs\n");
            runOpenSslChecks(&out, t);
            runEvaluatorUnitTests(t, spillRoot);
            runSessionTests(t, spillRoot);
            runPatchTests(t, spillRoot, opsDir);
            runGraphScenarios(opsDir, only, spillRoot, &out, t);
            if (only.empty() || only.find("chain") != std::string::npos)
                runChainTests(t, spillRoot, &out);
            std::printf("lists\n");
            runLiftTests(t, opsDir, spillRoot, &out);
        }
        if (concurrency) {
            std::printf("concurrency (scale %d)\n", concurrency);
            runConcurrencyTests(t, spillRoot, concurrency);
        }
    } catch (const std::exception& e) {
        std::printf("ERROR %s\n", e.what());
        return 1;
    }
    std::printf("%d passed, %d failed\n", t.passed, t.failed);
    return t.failed ? 1 : 0;
}

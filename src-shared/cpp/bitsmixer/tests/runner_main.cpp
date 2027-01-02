// The engine's test runner (bitsmixer-nodes.md 3.6), native and WebAssembly alike:
//
//   bm-engine-tests --ops <src-shared/ops> [--core] [--vectors] [--graphs] [--container]
//                   [--concurrency [n]] [--html] [--convert] [--lift] [--session [n]]
//                   [--op <id>] [--report <file>] [--spill-root <dir>] [--chain-plan <file>]
//                   [--plan-only] [--list-items | --item <id> ...] [--peak-rss]
//                   [--bench-diff <out.json> --bench-diff-case <case>]
//
// With none of --core, --vectors, --graphs, --container and --concurrency it runs the first four
// (the concurrency tests are for the sanitizer builds, and take a scale: 1 by default). --html
// runs Parse HTML's suites alone, --convert the conversions' rules and round trips alone, --lift
// the lists' rule and its edges alone (in the graphs' run otherwise), --session the hosts' session
// alone, n times over (1 by default), for the thread sanitizer's repeated runs.
// - graphs: the graph scenarios of src-shared/ops/graphs and every op's examples (examples.json),
//   both in graph_tests.cpp, and the trimmed OpenSSL's algorithms;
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
//   and every built-in chain's vectors (chain_vectors.cpp), from the plan --chain-plan names:
//   the chains' graph forms, made by the page's projection, and their cases (test-engine.mjs
//   writes it). --plan-only runs those alone: no op vectors and no other suite's cases.
// --report writes one JSON line per case (its result as hashes, and each check), which
// scripts/bitsmixer/compare-reports.mjs compares between the native and the WebAssembly runs.
#include "check.h"
#include "engine/run.h"
#include "core/store.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#ifdef _WIN32
#include <crtdbg.h>
#include <stdlib.h>
#include <windows.h>
#include <psapi.h>
#elif defined(__EMSCRIPTEN__)
#include <emscripten.h>
#else
#include <sys/resource.h>
#endif

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <map>
#include <set>
#include <string>

using namespace bineye;
using namespace bineye::bitsmixer;
using namespace bineye::bitsmixer::test;
using json = nlohmann::json;

namespace {

namespace fs = std::filesystem;

// The high-water mark of this process, including the Node host for WebAssembly.
uint64_t peakRssBytes() {
#ifdef _WIN32
    PROCESS_MEMORY_COUNTERS memory{};
    return K32GetProcessMemoryInfo(GetCurrentProcess(), &memory, sizeof memory)
               ? memory.PeakWorkingSetSize
               : 0;
#elif defined(__EMSCRIPTEN__)
    return static_cast<uint64_t>(EM_ASM_DOUBLE({ return process.resourceUsage().maxRSS; })) * 1024;
#else
    struct rusage usage{};
    if (getrusage(RUSAGE_SELF, &usage) != 0) return 0;
#ifdef __APPLE__
    return static_cast<uint64_t>(usage.ru_maxrss);
#else
    return static_cast<uint64_t>(usage.ru_maxrss) * 1024;
#endif
#endif
}

struct Outcome {
    bool crashed = false; // anything but an OpError: a bug
    std::string crash;
    std::string errorKey;
    std::map<std::string, std::string> errorValues;
    std::vector<Rope> outputs;
    std::vector<std::string> sha; // per output
    // An output's own error, by its index
    std::map<size_t, std::pair<std::string, std::vector<ErrorValue>>> failures;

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

    // The output made apart that the case expects, and nothing else then; -1: the others
    int part() const {
        int found = -1;
        auto look = [&](const auto& expected) {
            for (const auto& [port, want] : expected)
                if (const int i = spec.outputIndex(port);
                    i >= 0 && spec.outputs[static_cast<size_t>(i)].apart)
                    found = i;
        };
        look(vc.outputs);
        look(vc.outputErrors);
        return found;
    }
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
        opt.part = cr.part();
        opt.inputTypes = cr.vc.types;
        RunResult r = runOp(store, cr.spec, cr.vc.params, inputs, opt);
        cr.t.check(store.opUsed() == 0, cr.label + ": the op's memory is given back");
        for (size_t i = 0; i < r.outputs.size(); ++i) {
            auto f = r.failures.find(i);
            // An output's own error stands for its hash
            o.sha.push_back(f == r.failures.end() ? sha256Hex(r.outputs[i])
                                                  : "error " + f->second.first);
        }
        o.outputs = std::move(r.outputs);
        o.failures = std::move(r.failures);
    } catch (const OpError& e) {
        o.errorKey = e.key(cr.spec.id);
        for (auto& v : e.values()) o.errorValues[v.name] = v.value;
        // An op throws only the errors its texts declare; the engine only its own
        bool declared = e.id().engine ? engineErrorNames().count(e.id().name) != 0
                                      : std::find(cr.spec.errors.begin(), cr.spec.errors.end(),
                                                  e.id().name) != cr.spec.errors.end();
        cr.t.check(declared, cr.label + ": an undeclared error " + o.errorKey);
        cr.t.check(store.opUsed() == 0, cr.label + ": the op's memory is given back on an error");
        // An error of a run that makes one output is that output's
        if (const int part = cr.part(); part >= 0) {
            o.errorKey.clear();
            o.errorValues.clear();
            o.failures[static_cast<size_t>(part)] = {e.key(cr.spec.id), e.values()};
            o.sha.assign(cr.spec.outputs.size(), "error " + e.key(cr.spec.id));
        }
    } catch (const std::exception& e) {
        o.crashed = true;
        o.crash = e.what();
    }
    return o;
}

// An input that cancels the run at the first read after the op took memory
struct CancellingInput : ChunkSource {
    const std::vector<uint8_t>& bytes;
    const Store& store;
    CancelToken& cancel;
    CancellingInput(const std::vector<uint8_t>& b, const Store& s, CancelToken& c)
        : bytes(b), store(s), cancel(c) {}
    uint64_t size() const override { return bytes.size(); }
    bool readAt(uint64_t offset, uint8_t* dst, size_t n) const override {
        if (store.opUsed() > 0) cancel.cancel();
        std::memcpy(dst, bytes.data() + offset, n);
        return true;
    }
};

// The op cancelled while it holds memory: all of it is given back. False when the run ended before
bool cancelledHolding(const CaseRun& cr, Store& store) {
    CancelToken cancel;
    RunOptions opt;
    opt.part = cr.part();
    opt.inputTypes = cr.vc.types;
    opt.cancel = &cancel;
    if (cr.spec.shape == Shape::Whole) {
        opt.stepBytes = 64u << 10;
        opt.afterStep = [&] {
            if (store.opUsed() > 0) cancel.cancel();
        };
    }
    try {
        RunInputs inputs;
        for (auto& [port, value] : cr.vc.inputs) {
            auto source = std::make_shared<CancellingInput>(value.bytes, store, cancel);
            const size_t n = value.bytes.size(), piece = std::max<size_t>(512, n / 1024);
            Rope r;
            for (size_t at = 0; at < n; at += piece)
                r.append(store.sourceChunk(source, at, std::min(piece, n - at)));
            inputs[port] = std::move(r);
        }
        runOp(store, cr.spec, cr.vc.params, inputs, opt);
    } catch (const Cancelled&) {
        return true;
    } catch (const OpError&) {
    }
    return false;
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
        const uint64_t takes = store.stats().opTakes;
        first = runWith(cr, store, FeedPlan{}, {});
        peak = store.stats().peak;
        if (store.stats().opTakes > takes && cancelledHolding(cr, store))
            record("cancel", store.opUsed() == 0, "the op's memory is given back");
        // vector: the expected result
        bool ok = !first.crashed;
        std::string detail = first.describe();
        if (ok && !vc.errorKey.empty()) {
            ok = errorMatches(vc.errorKey, vc.errorValues, first.errorKey, first.errorValues);
        } else if (ok) {
            ok = first.errorKey.empty();
            for (auto& [port, want] : vc.outputs) {
                int i = spec.outputIndex(port);
                if (!ok || i < 0) {
                    ok = false;
                    break;
                }
                const Rope& got = first.outputs[static_cast<size_t>(i)];
                if (!want.sha256.empty()) {
                    // An output's own error stands for its hash
                    ok = first.sha[static_cast<size_t>(i)] == want.sha256;
                    continue;
                }
                // An op can give an output its bytes and fail it as well
                if (const auto f = first.failures.find(static_cast<size_t>(i));
                    f != first.failures.end()) {
                    ok = false;
                    detail = port + " failed: " + f->second.first;
                    break;
                }
                std::vector<uint8_t> text;
                ok = sameOutput(store, got, want, detail, &text);
                if (want.record && !text.empty()) dumpRecord(label + " / " + port, text);
            }
            for (auto& [port, want] : vc.outputErrors) {
                const int i = spec.outputIndex(port);
                const auto f = first.failures.find(static_cast<size_t>(i));
                if (!ok || i < 0 || f == first.failures.end()) {
                    ok = false;
                    break;
                }
                std::map<std::string, std::string> values;
                for (auto& v : f->second.second) values[v.name] = v.value;
                ok = errorMatches(want.key, want.values, f->second.first, values);
                if (!ok) detail = port + " " + f->second.first + " " + json(values).dump();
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
        } else if (vc.keep && first.errorKey.empty() && !first.crashed && !first.outputs.empty()) {
            // The first output under the case's label, each other one under the label and its
            // port, so an oracle can read every output of an op with several
            keepOutput(label, first.outputs[0]);
            for (size_t i = 1; i < first.outputs.size() && i < spec.outputs.size(); ++i)
                keepOutput(label + " / " + spec.outputs[i].id, first.outputs[i]);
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
            std::vector<size_t> sizes{1, 7, 4096};
            if (vc.finePieces) {
                for (size_t size = 2; size <= 17; ++size) {
                    if (size != 7) sizes.push_back(size);
                }
            }
            for (size_t size : sizes) {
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

// These checks cover files shared by the vector items and run once for the suite.
void checkVectorMetadata(const std::string& opsDir, const std::vector<std::string>& folders,
                         Tally& t) {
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

    std::set<std::string> ids;
    for (const auto& folder : folders) {
        std::ifstream in(fs::path(opsDir) / folder / "op.json", std::ios::binary);
        ids.insert(json::parse(in).at("id").get<std::string>());
    }
    for (const auto& s : opTable()) t.check(ids.count(s.id) != 0, s.id + " has an op folder");
}

void runVectors(const std::string& opsDir, const std::string& only, const std::string& spillRoot,
                std::ofstream& report, Tally& t, const std::string& folder = "") {
    auto all = loadVectors(opsDir, folder);
    for (auto& ov : all) {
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
}

// The round trips (roundtrips.json): seeded random bytes of each size through `there` and `back`
// must come out unchanged. The sizes go past 4 MiB, so values of several store chunks go both ways.
void runRoundTrips(const std::string& opsDir, const std::string& only, const std::string& spillRoot,
                   std::ofstream& report, Tally& t, const std::string& file = "") {
    auto all = loadRoundTrips(opsDir, file);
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

// Return sorted source paths so discovery and an unfiltered run have a stable order.
std::vector<std::string> testFiles(const std::string& opsDir, const std::string& name) {
    std::vector<std::string> files;
    for (const auto& entry : fs::recursive_directory_iterator(opsDir)) {
        if (entry.is_regular_file() && entry.path().filename() == name)
            files.push_back(entry.path().lexically_relative(opsDir).generic_string());
    }
    std::sort(files.begin(), files.end());
    return files;
}

std::vector<std::string> vectorFolders(const std::string& opsDir) {
    auto folders = testFiles(opsDir, "op.json");
    for (auto& folder : folders) folder = fs::path(folder).parent_path().generic_string();
    return folders;
}

std::vector<std::string> scenarioItems(const std::string& opsDir) {
    std::vector<std::string> items;
    const auto dir = fs::path(opsDir) / "graphs";
    if (fs::exists(dir)) {
        for (const auto& e : fs::directory_iterator(dir)) {
            if (e.path().extension() == ".json")
                items.push_back(e.path().lexically_relative(opsDir).generic_string());
        }
    }
    std::sort(items.begin(), items.end());
    for (const auto& file : testFiles(opsDir, "examples.json")) {
        const auto folder = fs::path(file).parent_path();
        if (!fs::exists(fs::path(opsDir) / folder / "op.json")) continue;
        std::ifstream in(fs::path(opsDir) / file, std::ios::binary);
        const auto doc = json::parse(in);
        for (const auto& ex : doc.at("examples"))
            items.push_back("example/" + folder.generic_string() + "/" +
                            ex.at("id").get<std::string>());
    }
    return items;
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
    std::string benchFormats, benchHash, benchCipher, benchCompress, benchArchive, benchCheck,
        benchImage, benchPictures, benchMedia;
    std::string benchDiff, benchDiffCase;
    uint64_t benchTree = 0;
    uint64_t benchTemplate = 0;
    std::string benchFloats, formatCorpus;
    std::string chainPlan; // --chain-plan: the built-in chains' graph forms and cases
    bool planOnly = false; // --plan-only: the plan's chain vectors and nothing else
    bool timeFormats = false;
    bool listItems = false, peakRss = false;
    std::set<std::string> selectedItems;
    uint64_t benchMib = 1024;
    bool core = false, vectors = false, graphs = false, container = false, htmlOnly = false,
         convertOnly = false, liftOnly = false, textOnly = false;
    int concurrency = 0;
    int sessionRuns = 0;
    for (int i = 1; i < argc; ++i) {
        std::string a = argv[i];
        auto next = [&]() -> std::string { return i + 1 < argc ? argv[++i] : ""; };
        if (a == "--ops")
            opsDir = next();
        else if (a == "--op")
            only = next();
        else if (a == "--chain-plan")
            chainPlan = next();
        else if (a == "--plan-only")
            planOnly = true;
        else if (a == "--list-items")
            listItems = true;
        else if (a == "--item")
            selectedItems.insert(next());
        else if (a == "--peak-rss")
            peakRss = true;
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
        else if (a == "--bench-formats" && i + 1 < argc)
            benchFormats = argv[++i];
        else if (a == "--bench-cipher" && i + 1 < argc)
            benchCipher = argv[++i];
        else if (a == "--bench-compress" && i + 1 < argc)
            benchCompress = argv[++i];
        else if (a == "--bench-image" && i + 1 < argc)
            benchImage = argv[++i];
        else if (a == "--bench-pictures" && i + 1 < argc)
            benchPictures = argv[++i];
        else if (a == "--bench-archive" && i + 1 < argc)
            benchArchive = argv[++i];
        else if (a == "--bench-media" && i + 1 < argc)
            benchMedia = argv[++i];
        else if (a == "--bench-tree" && i + 1 < argc)
            benchTree = std::stoull(argv[++i]);
        else if (a == "--bench-template" && i + 1 < argc)
            benchTemplate = std::stoull(argv[++i]);
        else if (a == "--bench-check" && i + 1 < argc)
            benchCheck = argv[++i];
        else if (a == "--bench-diff" && i + 1 < argc)
            benchDiff = argv[++i];
        else if (a == "--bench-diff-case" && i + 1 < argc)
            benchDiffCase = argv[++i];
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
        else if (a == "--session")
            sessionRuns = i + 1 < argc && argv[i + 1][0] != '-' ? std::atoi(argv[++i]) : 1;
        else if (a == "--concurrency")
            concurrency = i + 1 < argc && argv[i + 1][0] != '-' ? std::atoi(argv[++i]) : 1;
        else {
            std::fprintf(stderr, "unknown argument %s\n", a.c_str());
            return 2;
        }
    }
    struct RssReport {
        bool enabled;
        ~RssReport() {
            if (enabled)
                std::printf("peak-rss-bytes: %llu\n",
                            static_cast<unsigned long long>(peakRssBytes()));
        }
    } rssReport{peakRss};
    if (!formatCorpus.empty()) {
        Tally tally;
        runFormatCorpus(tally, formatCorpus, timeFormats);
        std::printf("%d passed, %d failed\n", tally.passed, tally.failed);
        return tally.failed ? 1 : 0;
    }
    if (sessionRuns > 0) {
        // The hosts' session alone, each run on a fresh session
        Tally st;
        if (spillRoot.empty()) spillRoot = plat::tempDir();
        for (int r = 0; r < sessionRuns; ++r) runSessionTests(st, spillRoot);
        std::printf("%d runs: %d passed, %d failed\n", sessionRuns, st.passed, st.failed);
        return st.failed ? 1 : 0;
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
        runLiftRule(lt, opsDir, vectorFolders(opsDir), spillRoot, &lout, 0, 1);
        runLiftEdges(lt, spillRoot, &lout);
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
    if (!benchFormats.empty()) {
        runFormatBench(benchFormats, opsDir);
        return 0;
    }
    if (!benchCompress.empty()) {
        runCompressBench(benchCompress, benchMib);
        return 0;
    }
    if (!benchImage.empty()) {
        runImageBench(benchImage, benchPictures);
        return 0;
    }
    if (!benchCheck.empty()) {
        runCheckBench(benchCheck, benchMib);
        return 0;
    }
    if (!benchDiff.empty()) return runDiffBench(benchDiff, benchDiffCase, peakRssBytes);
    if (benchTemplate) {
        // Template on a value of that many MiB and on a 1 MiB template, with its longest slice
        runTemplateBench(spillRoot.empty() ? plat::tempDir() : spillRoot, benchTemplate);
        return 0;
    }
    if (benchTree) {
        // The tree ops on a JSON of that many MiB, beside Format JSON
        runTreeBench(spillRoot.empty() ? plat::tempDir() : spillRoot, benchTree);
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
    if (planOnly) {
        if (chainPlan.empty()) {
            std::fprintf(stderr, "--plan-only needs --chain-plan <file>\n");
            return 2;
        }
        if (spillRoot.empty()) spillRoot = plat::tempDir();
        Tally t;
        std::ofstream out;
        if (!report.empty()) out.open(report, std::ios::binary);
        std::printf("chains\n");
        runChainVectors(chainPlan, spillRoot, &out, t);
        std::printf("%d passed, %d failed\n", t.passed, t.failed);
        return t.failed ? 1 : 0;
    }
    if (!core && !vectors && !graphs && !concurrency && !container) {
        core = vectors = graphs = container = true;
        if (selectedItems.count("concurrency")) concurrency = 1;
    }
    if ((vectors || graphs) && opsDir.empty()) {
        std::fprintf(stderr, "--ops <src-shared/ops> is needed for the vectors\n");
        return 2;
    }
    if (spillRoot.empty()) spillRoot = plat::tempDir();
    Tally t;
    auto pending = selectedItems;
    const TestItem item = [&](const std::string& name, const std::function<void()>& test) {
        if (listItems)
            std::puts(name.c_str());
        else if (selectedItems.empty() || pending.erase(name))
            test();
    };
    // A selected process only reads the fixtures it needs.
    auto fileItems = [&](const std::string& prefix, auto&& discover, auto&& test) {
        if (selectedItems.empty()) {
            for (const auto& name : discover()) item(prefix + name, [&] { test(name); });
        } else {
            for (const auto& name : selectedItems) {
                if (name.rfind(prefix, 0) == 0 && name.size() > prefix.size())
                    item(name, [&] { test(name.substr(prefix.size())); });
            }
        }
    };
    try {
        if (core) {
            runCoreTests(t, spillRoot, item);
            item("core/formats", [&] { runFormatTests(t); });
            item("core/fields", [&] { runFieldsTests(t); });
            item("core/trees", [&] { runTreeTests(t, spillRoot); });
            item("core/templates", [&] { runTemplateTests(t, spillRoot); });
            item("core/diff-steps", [&] { runDiffStepTests(t); });
            item("core/format-corpus",
                 [&] { runFormatCorpus(t, opsDir + "/analyse/format-detect/corpus.tsv", false); });
        }
        std::ofstream out;
        if (!report.empty() && !listItems) {
            out.open(report, std::ios::binary);
            if (!out) throw std::runtime_error("cannot open report " + report);
        }
        if (vectors) {
            item("vectors/text", [&] { runTextTests(t, opsDir, &out); });
            item("vectors/detect", [&] { runDetectTests(t, opsDir); });
            if (only.empty() || only.rfind("text.unicode.", 0) == 0)
                item("vectors/normalization", [&] { runNormalizationTests(t, opsDir, &out); });
            item("vectors/regex", [&] { runRegexTests(t, opsDir, &out); });
            item("vectors/floats", [&] { runFloatsTests(t, opsDir); });
            item("vectors/passwords", [&] { runPasswordTests(t, opsDir); });
            item("vectors/format-descriptions", [&] { runFormatInterpTests(t, &out); });
            item("vectors/jsonpath", [&] { runJsonPathTests(t, opsDir, &out); });
            item("vectors/xpath", [&] { runXPathTests(t, opsDir, &out); });
            item("vectors/html", [&] { runHtmlTests(t, opsDir, &out); });
            item("vectors/syntax-suites", [&] { runSuiteTests(t, opsDir, &out); });
            item("vectors/conversions", [&] { runConvertTests(t, opsDir, &out); });
            item("vectors/metadata",
                 [&] { checkVectorMetadata(opsDir, vectorFolders(opsDir), t); });
            if (!listItems && selectedItems.empty())
                runVectors(opsDir, only, spillRoot, out, t);
            else
                fileItems(
                    "op/", [&] { return vectorFolders(opsDir); },
                    [&](const auto& folder) {
                        runVectors(opsDir, only, spillRoot, out, t, folder);
                    });
            item("vectors/chains", [&] { runChainVectors(chainPlan, spillRoot, &out, t); });
            item("vectors/fast-hashes", [&] { runFastHashTests(t, only, &out); });
            if (!listItems && selectedItems.empty())
                runRoundTrips(opsDir, only, spillRoot, out, t);
            else
                fileItems(
                    "round-trip/", [&] { return testFiles(opsDir, "roundtrips.json"); },
                    [&](const auto& file) {
                        runRoundTrips(opsDir, only, spillRoot, out, t, file);
                    });
            if (only.empty() || only.rfind("compress.archive", 0) == 0)
                item("vectors/archive-cut", [&] { runArchiveCutTests(t, opsDir); });
            if (only.empty() || only == "parse.media.parse")
                item("vectors/media", [&] { runMediaTests(t, opsDir); });
            if (only.empty() || only == "image.file.decode")
                item("vectors/image", [&] { runImageTests(t, opsDir); });
            if (only.empty() || only == "image.animation.encode")
                item("vectors/animation", [&] { runAnimationTests(t); });
            if (only.empty() || only == "image.svg.draw")
                item("vectors/svg", [&] { runSvgTests(t, opsDir); });
            if (only.empty() || only == "image.qr.read")
                item("vectors/qr", [&] { runQrTests(t, opsDir); });
        }
        if (container) item("container", [&] { runContainerTests(t, spillRoot, opsDir, &out); });
        if (graphs) {
            item("graphs/openssl", [&] { runOpenSslChecks(&out, t); });
            runEvaluatorUnitTests(t, spillRoot, item);
            item("graphs/session", [&] { runSessionTests(t, spillRoot); });
            item("graphs/covers", [&] { runCoverTests(t, spillRoot); });
            item("graphs/secrets", [&] { runSecretsTests(t, spillRoot, opsDir); });
            item("graphs/value-writes", [&] { runValueWriteTests(t, spillRoot); });
            item("graphs/patch", [&] { runPatchTests(t, spillRoot, opsDir); });
            if (!listItems && selectedItems.empty())
                runGraphScenarios(opsDir, only, spillRoot, &out, t);
            else {
                item("graphs/metadata", [&] {
                    const auto scenarios = scenarioItems(opsDir);
                    for (const char* prefix : {"graphs/", "example/"})
                        t.check(std::any_of(scenarios.begin(), scenarios.end(),
                                            [&](const auto& n) { return n.rfind(prefix, 0) == 0; }),
                                std::string("there are scenarios under ") + prefix);
                });
                fileItems(
                    "scenario/", [&] { return scenarioItems(opsDir); },
                    [&](const auto& name) {
                        runGraphScenarios(opsDir, only, spillRoot, &out, t, name);
                    });
            }
            if (only.empty() || only.find("chain") != std::string::npos)
                item("graphs/chains", [&] { runChainTests(t, spillRoot, &out); });
            for (size_t k = 0, parts = 4; k < parts; ++k)
                item("graphs/lists-rule-" + std::to_string(k + 1), [&] {
                    runLiftRule(t, opsDir, vectorFolders(opsDir), spillRoot, &out, k, parts);
                });
            item("graphs/lists", [&] { runLiftEdges(t, spillRoot, &out); });
        }
        if (concurrency)
            item("concurrency", [&] { runConcurrencyTests(t, spillRoot, concurrency); });
    } catch (const std::exception& e) {
        std::printf("ERROR %s\n", e.what());
        return 1;
    }
    if (listItems) return 0;
    for (const auto& name : pending) std::fprintf(stderr, "unknown item %s\n", name.c_str());
    if (!pending.empty()) return 2;
    std::printf("%d passed, %d failed\n", t.passed, t.failed);
    return t.failed ? 1 : 0;
}

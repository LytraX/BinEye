// The compression ops' speed numbers (never in CI): `--bench-compress <out.json> [--bench-mib <n>]`
// in the test runner, natively and in WebAssembly. Two inputs of 64 MiB, made as the vectors make
// them: text-like (`words`) and random. Each op runs whole by runOp, in rounds of the 64 MiB, each
// round's output dropped, until n MiB (1 GiB by default) or 20 s, whichever comes first (the
// slowest levels can't do 1 GiB in a run: xz -9 makes about 1 to 3 MB/s); MB/s over the rounds
// done:
// - each compressor at its fastest level, its default and its slowest: MB/s of input;
// - each decompressor, of its default level's compression of the round: MB/s of output;
// - Entropy, Byte frequency and Strings: MB/s of input.
// Natively, also a window at 1 GiB of a 2 GiB output (2 GiB of zero bytes compressed, then a
// request through the evaluator, its value spilling): a decompressor isn't seekable, so the window
// reads from the start.
#include "check.h"
#include "engine/evaluator.h"
#include "engine/executor.h"
#include "engine/graph.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

using Clock = std::chrono::steady_clock;

double msSince(Clock::time_point a) {
    return std::chrono::duration<double, std::milli>(Clock::now() - a).count();
}

constexpr double kMaxMs = 20000;

Rope first(Store& store, const char* opId, const RawParams& params, const Rope& in) {
    RunInputs ri;
    ri["in"] = in;
    return runOp(store, *findOp(opId), params, ri).outputs.at(0);
}

// An op over the round until `total` input bytes or kMaxMs; MB/s of its input, or of its output
json timeOp(Store& store, const char* opId, const std::string& label, const RawParams& params,
            const Rope& round, uint64_t total, bool byOutput) {
    const OpSpec* op = findOp(opId);
    double ms = 0;
    uint64_t in = 0, out = 0;
    while (in < total && ms < kMaxMs) {
        RunInputs ri;
        ri["in"] = round;
        auto a = Clock::now();
        RunResult r = runOp(store, *op, params, ri);
        ms += msSince(a);
        in += round.size();
        out += r.outputs.at(0).size();
    }
    double bytes = static_cast<double>(byOutput ? out : in);
    double mbps = (bytes / 1e6) / (ms / 1000);
    std::printf("%-46s %10.0f ms %8.1f MB/s  (%llu MiB in, %llu out)\n", label.c_str(), ms, mbps,
                static_cast<unsigned long long>(in >> 20), static_cast<unsigned long long>(out));
    std::fflush(stdout);
    return {{"op", opId},
            {"case", label},
            {"in", in},
            {"out", out},
            {"ms", ms},
            {"MBps", mbps},
            {"of", byOutput ? "output" : "input"}};
}

struct Codec {
    const char* name;
    const char* compress;
    const char* decompress;
    const char* format; // the Format parameter, or nullptr
    const char* level;
    int fastest, standard, slowest;
};

const Codec kCodecs[] = {
    {"gzip", "compress.deflate.compress", "compress.deflate.decompress", "gzip", "level", 1, 6, 9},
    {"bzip2", "compress.bzip2.compress", "compress.bzip2.decompress", nullptr, "blockSize", 1, 9,
     9},
    {"xz", "compress.xz.compress", "compress.xz.decompress", "xz", "preset", 0, 6, 9},
    {"zstd", "compress.zstd.compress", "compress.zstd.decompress", nullptr, "level", 1, 3, 19},
};

} // namespace

void runCompressBench(const std::string& path, uint64_t mib) {
    StoreConfig c;
    c.memoryBudget = 448ull << 20;
    c.spillLimit = 0;
    Store store(c);
    const uint64_t unit = 64u << 20;
    const uint64_t total = mib << 20;
    json results = json::array();
    auto s = RawParam::ofString;
    for (const char* kind : {"text", "random"}) {
        Rope round;
        {
            std::vector<uint8_t> b =
                generate(std::string(kind) == "text" ? "words" : "random", unit, 140, 0);
            round = ropeFromBytes(store, b.data(), b.size());
        }
        for (const Codec& k : kCodecs) {
            auto params = [&](int level) {
                RawParams p;
                if (k.format) p["format"] = s(k.format);
                p[k.level] = RawParam::ofInt(level);
                return p;
            };
            std::vector<int> levels = {k.fastest, k.standard};
            if (k.slowest != k.standard) levels.push_back(k.slowest);
            for (int level : levels) {
                std::string label = std::string(k.name) + " compress " + k.level + " " +
                                    std::to_string(level) + ", " + kind;
                results.push_back(
                    timeOp(store, k.compress, label, params(level), round, total, false));
            }
            RawParams dp;
            if (k.format) dp["format"] = s(k.format);
            Rope packed = first(store, k.compress, params(k.standard), round);
            std::string label = std::string(k.name) + " decompress (of " + k.level + " " +
                                std::to_string(k.standard) + "), " + kind;
            // Rounds of the packed form, so its output goes on to the total
            uint64_t want = static_cast<uint64_t>(static_cast<double>(total) *
                                                  static_cast<double>(packed.size()) /
                                                  static_cast<double>(unit));
            results.push_back(
                timeOp(store, k.decompress, label, dp, packed, std::max<uint64_t>(want, 1), true));
        }
        results.push_back(timeOp(store, "analyse.bytes.entropy", std::string("Entropy, ") + kind,
                                 {}, round, total, false));
        results.push_back(timeOp(store, "analyse.bytes.frequency",
                                 std::string("Byte frequency, ") + kind, {}, round, total, false));
        results.push_back(timeOp(store, "extract.strings.find", std::string("Strings, ") + kind,
                                 {{"encoding", s("both")}}, round, total, false));
    }

    json windows = json::array();
#ifndef __EMSCRIPTEN__
    // A window at 1 GiB of a 2 GiB output, through the evaluator (its value spills)
    namespace fs = std::filesystem;
    std::string spill = (fs::path(path).parent_path() / "bench-compress-spill").string();
    fs::create_directories(spill);
    for (const Codec& k : kCodecs) {
        if (std::string(k.name) == "bzip2") continue; // 2 GiB through bzip2 -1 is minutes alone
        Rope packed;
        {
            Store tmp(c);
            std::vector<uint8_t> zeros(unit);
            Rope z = ropeFromBytes(tmp, zeros.data(), zeros.size());
            Rope two;
            for (int i = 0; i < 32; ++i) two.append(z);
            RawParams p;
            if (k.format) p["format"] = s(k.format);
            p[k.level] = RawParam::ofInt(k.fastest);
            Rope r = first(tmp, k.compress, p, two);
            std::vector<uint8_t> bytes(static_cast<size_t>(r.size()));
            r.read(0, bytes.size(), bytes.data());
            packed = ropeFromBytes(store, bytes.data(), bytes.size());
        }
        StoreConfig wc;
        wc.memoryBudget = 448ull << 20;
        wc.spillRoot = spill;
        wc.spillLimit = 8ull << 30;
        Store ws(wc);
        ThreadPoolExecutor exec;
        Evaluator ev(ws, exec);
        Graph g;
        Node in;
        in.id = "in";
        in.kind = Node::Kind::Input;
        std::vector<uint8_t> pb(static_cast<size_t>(packed.size()));
        packed.read(0, pb.size(), pb.data());
        in.value = InputValue::bytes(ws, pb.data(), pb.size());
        g.addNode(in);
        Node dec;
        dec.id = "dec";
        dec.op = k.decompress;
        if (k.format) dec.params["format"] = s(k.format);
        g.addNode(dec);
        g.connect({{"in", "out"}, {"dec", "in"}});
        ev.load(g);
        Request rq;
        rq.node = "dec";
        rq.offset = 1ull << 30;
        rq.length = 64u << 10;
        auto a = Clock::now();
        TicketPtr tk = ev.request(rq);
        tk->wait(600000);
        double ms = msSince(a);
        bool ok = tk->outcome() == Ticket::Outcome::Value && tk->window().size() == rq.length;
        std::printf("%-46s %10.0f ms %s (the input %llu bytes)\n",
                    (std::string(k.name) + ": 64 KiB at 1 GiB of 2 GiB").c_str(), ms,
                    ok ? "" : "FAILED", static_cast<unsigned long long>(packed.size()));
        windows.push_back({{"codec", k.name}, {"ms", ms}, {"ok", ok}, {"input", packed.size()}});
    }
    std::error_code ec;
    fs::remove_all(spill, ec);
#endif
    std::ofstream f(path, std::ios::binary);
    f << json{{"mib", mib}, {"results", results}, {"windows", windows}}.dump(1) << "\n";
}

} // namespace bineye::bitsmixer::test

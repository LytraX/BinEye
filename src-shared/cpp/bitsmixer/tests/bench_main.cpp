// The evaluator's benchmarks (bitsmixer.md 14.5.2's targets), run by scripts/bitsmixer/
// bench-engine.mjs, never in CI:
//
//   bm-engine-bench --work <dir> [--size <bytes of Base64 text>] [--repeat n] [--json <file>]
//
// It writes a Base64 file of --size bytes (2 GiB by default) into --work, then, on the chain
// file -> Base64 decode -> AES-CBC decrypt (fused) -> Reverse (whole):
// - preview: the first 64 KiB of AES-CBC's output, from a fresh evaluator (target: < 100 ms);
// - cancel: all of AES-CBC's output asked for, cancelled after 300 ms; the time from the cancel to
//   the last slice ending (target: < 50 ms);
// - edit: Reverse's whole output on the first 512 MiB of text, then AES-CBC's IV edited (Base64 is
//   a hit; AES-CBC and Reverse rerun), then the edit undone (every node a hit);
// - budget: the same chain on 1 GiB of text in a 16 MiB memory budget (everything spills).
// The file is removed at the end.
#include "engine/evaluator.h"
#include "graph_json.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>
#include <thread>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;
using namespace bineye::bitsmixer::test;
using json = nlohmann::json;
using Clock = std::chrono::steady_clock;
namespace fs = std::filesystem;

namespace {

double msSince(Clock::time_point t0) {
    return std::chrono::duration<double, std::milli>(Clock::now() - t0).count();
}

json stats(std::vector<double> v) {
    std::sort(v.begin(), v.end());
    return {{"runs", v.size()},
            {"min", v.front()},
            {"median", v[v.size() / 2]},
            {"max", v.back()},
            {"all", v}};
}

void writeInput(const std::string& path, uint64_t size) {
    std::ofstream f(path, std::ios::binary);
    std::vector<uint8_t> buf(4u << 20);
    for (uint64_t off = 0; off < size; off += buf.size()) {
        auto n = static_cast<size_t>(std::min<uint64_t>(buf.size(), size - off));
        GeneratedSource::fill("base64", 21, off, buf.data(), n);
        f.write(reinterpret_cast<const char*>(buf.data()), static_cast<std::streamsize>(n));
    }
    if (!f) throw std::runtime_error("cannot write " + path);
}

struct Chain {
    Graph graph;
    explicit Chain(std::shared_ptr<const InputValue> in, int ivByte = 0) {
        Node input;
        input.id = "in";
        input.kind = Node::Kind::Input;
        input.value = std::move(in);
        graph.addNode(input);
        Node b64;
        b64.id = "b64";
        b64.op = "encode.base64.decode";
        graph.addNode(b64);
        Node aes;
        aes.id = "aes";
        aes.op = "cipher.aes.cbc-decrypt";
        aes.params = {
            {"key", RawParam::ofBytes(std::vector<uint8_t>(16, 0x2b))},
            {"iv", RawParam::ofBytes(std::vector<uint8_t>(16, static_cast<uint8_t>(ivByte)))},
            {"padding", RawParam::ofString("none")}};
        graph.addNode(aes);
        Node rev;
        rev.id = "rev";
        rev.op = "bytes.order.reverse";
        graph.addNode(rev);
        graph.connect({{"in", "out"}, {"b64", "in"}});
        graph.connect({{"b64", "out"}, {"aes", "in"}});
        graph.connect({{"aes", "out"}, {"rev", "in"}});
    }
};

StoreConfig storeConfig(uint64_t budget, const std::string& spillRoot) {
    StoreConfig c;
    c.memoryBudget = budget;
    c.spillRoot = spillRoot;
    c.spillLimit = 64ull << 30;
    return c;
}

Edit ivEdit(int byte) {
    Edit e;
    e.kind = Edit::Kind::SetParam;
    e.nodeId = "aes";
    e.param = "iv";
    e.value = RawParam::ofBytes(std::vector<uint8_t>(16, static_cast<uint8_t>(byte)));
    return e;
}

json counts(Evaluator& ev) {
    json c = json::object();
    for (const char* n : {"b64", "aes", "rev"}) {
        EvaluatorCounters k = ev.counters(n);
        c[n] = {{"runs", k.runs}, {"hits", k.hits}, {"seeks", k.seeks}};
    }
    return c;
}

json storeStats(Store& s) {
    StoreStats st = s.stats();
    return {{"peak", st.peak},
            {"budget", st.budget},
            {"evictions", st.evictions},
            {"spillWriteBytes", st.spillWriteBytes},
            {"spillReadBytes", st.spillReadBytes},
            {"spillFileBytes", st.spillFileBytes}};
}

} // namespace

int main(int argc, char** argv) {
    std::setvbuf(stdout, nullptr, _IONBF, 0);
    std::string work, jsonFile;
    uint64_t size = 2ull << 30;
    int repeat = 5;
    for (int i = 1; i < argc; ++i) {
        std::string a = argv[i];
        auto next = [&]() -> std::string { return i + 1 < argc ? argv[++i] : ""; };
        if (a == "--work")
            work = next();
        else if (a == "--size")
            size = std::stoull(next());
        else if (a == "--repeat")
            repeat = std::stoi(next());
        else if (a == "--json")
            jsonFile = next();
        else {
            std::fprintf(stderr, "unknown argument %s\n", a.c_str());
            return 2;
        }
    }
    if (work.empty()) {
        std::fprintf(stderr,
                     "usage: bm-engine-bench --work <dir> [--size n] [--repeat n] [--json f]\n");
        return 2;
    }
    fs::create_directories(work);
    std::string spillRoot = (fs::path(work) / "spill").string();
    fs::create_directories(spillRoot);
    std::string input = (fs::path(work) / "bench-input.b64").string();
    json out;
    out["threads"] = std::thread::hardware_concurrency();
    out["textBytes"] = size;
    int failures = 0;
    try {
        auto t0 = Clock::now();
        writeInput(input, size);
        std::printf("input: %llu bytes of Base64 written in %.0f ms\n",
                    static_cast<unsigned long long>(size), msSince(t0));

        // ---- preview -------------------------------------------------------------------------
        {
            std::vector<double> times;
            json lastCounts;
            for (int r = 0; r < repeat; ++r) {
                Store store(storeConfig(256ull << 20, spillRoot));
                ThreadPoolExecutor exec;
                Evaluator ev(store, exec);
                auto in = InputValue::file(store, input, "bench");
                ev.load(Chain(in).graph);
                Request rq;
                rq.node = "aes";
                rq.length = 64u << 10;
                auto t = Clock::now();
                TicketPtr tk = ev.request(rq);
                tk->wait(60000);
                times.push_back(msSince(t));
                if (tk->outcome() != Ticket::Outcome::Value || tk->window().size() != rq.length) {
                    ++failures;
                    std::printf("preview: no value\n");
                }
                lastCounts = counts(ev);
            }
            out["preview"] = stats(times);
            out["preview"]["counts"] = lastCounts;
            std::printf("preview 64 KiB of a 2 GiB chain: median %.2f ms, max %.2f ms\n",
                        out["preview"]["median"].get<double>(),
                        out["preview"]["max"].get<double>());
        }

        // ---- cancel --------------------------------------------------------------------------
        {
            std::vector<double> times, ran;
            for (int r = 0; r < repeat; ++r) {
                Store store(storeConfig(256ull << 20, spillRoot));
                ThreadPoolExecutor exec;
                Evaluator ev(store, exec);
                auto in = InputValue::file(store, input, "bench");
                ev.load(Chain(in).graph);
                Request rq;
                rq.node = "aes";
                TicketPtr tk = ev.request(rq);
                std::this_thread::sleep_for(std::chrono::milliseconds(300));
                NodeStatus s = ev.status("aes");
                ran.push_back(static_cast<double>(s.done));
                bool going = !tk->done();
                auto t = Clock::now();
                tk->cancel();
                ev.waitIdle(60000);
                times.push_back(msSince(t));
                if (!going || tk->outcome() != Ticket::Outcome::Cancelled) {
                    ++failures;
                    std::printf("cancel: the run had ended or wasn't cancelled\n");
                }
            }
            out["cancel"] = stats(times);
            out["cancel"]["bytesDoneAtCancel"] = ran;
            std::printf("cancel after 300 ms: median %.2f ms, max %.2f ms\n",
                        out["cancel"]["median"].get<double>(), out["cancel"]["max"].get<double>());
        }

        // ---- a rerun after an edit -----------------------------------------------------------
        {
            uint64_t part = std::min<uint64_t>(size, 512ull << 20);
            Store store(storeConfig(256ull << 20, spillRoot));
            ThreadPoolExecutor exec;
            Evaluator ev(store, exec);
            auto file = FileSource::open(input);
            // The first `part` bytes of the file, as their own source
            struct Prefix : ChunkSource {
                std::shared_ptr<FileSource> f;
                uint64_t n;
                uint64_t size() const override { return n; }
                bool readAt(uint64_t o, uint8_t* d, size_t k) const override {
                    return f->readAt(o, d, k);
                }
            };
            auto pre = std::make_shared<Prefix>();
            pre->f = file;
            pre->n = part;
            auto in = InputValue::source(store, pre, "bench-prefix");
            ev.load(Chain(in).graph);
            json steps = json::array();
            auto runAll = [&](const char* name) {
                Request rq;
                rq.node = "rev";
                auto t = Clock::now();
                TicketPtr tk = ev.request(rq);
                tk->wait(600000);
                double ms = msSince(t);
                ev.waitIdle(600000);
                bool ok = tk->outcome() == Ticket::Outcome::Value;
                if (!ok) ++failures;
                json c = counts(ev);
                steps.push_back({{"step", name},
                                 {"ms", ms},
                                 {"counts", c},
                                 {"ok", ok},
                                 {"sha256", ok ? sha256Hex(tk->window()) : ""}});
                std::printf("edit / %s: %.0f ms %s\n", name, ms, c.dump().c_str());
            };
            runAll("first");
            ev.edit(ivEdit(1));
            runAll("after editing AES-CBC's IV");
            ev.edit(ivEdit(0));
            runAll("after the undo");
            out["edit"] = {{"textBytes", part}, {"steps", steps}, {"store", storeStats(store)}};
        }

        // ---- a small budget ------------------------------------------------------------------
        {
            uint64_t part = std::min<uint64_t>(size, 1ull << 30);
            Store store(storeConfig(16ull << 20, spillRoot));
            ThreadPoolExecutor exec;
            Evaluator ev(store, exec);
            struct Prefix : ChunkSource {
                std::shared_ptr<FileSource> f;
                uint64_t n;
                uint64_t size() const override { return n; }
                bool readAt(uint64_t o, uint8_t* d, size_t k) const override {
                    return f->readAt(o, d, k);
                }
            };
            auto pre = std::make_shared<Prefix>();
            pre->f = FileSource::open(input);
            pre->n = part;
            auto in = InputValue::source(store, pre, "bench-budget");
            ev.load(Chain(in).graph);
            Request rq;
            rq.node = "rev";
            auto t = Clock::now();
            TicketPtr tk = ev.request(rq);
            tk->wait(900000);
            double ms = msSince(t);
            bool ok = tk->outcome() == Ticket::Outcome::Value;
            if (!ok) ++failures;
            out["budget"] = {{"textBytes", part},
                             {"ms", ms},
                             {"ok", ok},
                             {"sha256", ok ? sha256Hex(tk->window()) : ""},
                             {"store", storeStats(store)}};
            if (!ok) out["budget"]["error"] = tk->status().errorKey;
            std::printf("budget 16 MiB, 1 GiB of text: %.0f ms, %s\n", ms,
                        out["budget"]["store"].dump().c_str());
        }
    } catch (const std::exception& e) {
        std::printf("ERROR %s\n", e.what());
        ++failures;
    }
    std::error_code ec;
    fs::remove(input, ec);
    fs::remove_all(spillRoot, ec);
    out["failures"] = failures;
    if (!jsonFile.empty()) std::ofstream(jsonFile) << out.dump(2) << "\n";
    return failures ? 1 : 0;
}

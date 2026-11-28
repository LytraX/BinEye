// The Check's comparing ops' speed numbers (never in CI): `--bench-check <out.json> [--bench-mib
// <n>]` in the test runner, natively and in WebAssembly. The Check's comparing ops on n MiB each
// way (1 GiB by default), each a 64 MiB round shared n/64 times (no memory), so the values are
// real:
// - Equal, Compare text (=) and Contains bytes (anywhere, not there) with Ignore case off, on two
//   copies of `words` (the same bytes, apart): the path of before;
// - the same with Ignore case on: against the words upper-cased (every letter differs, the worst
//   case), and against the copy (equal bytes);
// - Compare text with Ignore case on Greek, against its upper case (every character folded).
// An op without Ignore case (a build of before) gives only its off lines. Times are the best of 3
// runs, wall clock, in ms with MB/s of one side.
#include "check.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <fstream>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

using Clock = std::chrono::steady_clock;

bool hasParam(const OpSpec& op, const std::string& id) {
    for (const auto& p : op.params)
        if (p.id == id) return true;
    return false;
}

Rope shared(Store& store, const std::vector<uint8_t>& unit, uint64_t rounds) {
    Rope one = ropeFromBytes(store, unit.data(), unit.size());
    Rope r = one;
    for (uint64_t k = 1; k < rounds; ++k) r = Rope::concat(r, one);
    return r;
}

} // namespace

void runCheckBench(const std::string& path, uint64_t mib) {
    StoreConfig c;
    c.memoryBudget = 448ull << 20;
    c.spillLimit = 0;
    Store store(c);
    const uint64_t unit = 64u << 20;
    uint64_t rounds = std::max<uint64_t>(1, mib / 64);
    std::vector<uint8_t> w = generate("words", unit, 141, 0);
    std::vector<uint8_t> copy = w, upper = w;
    for (uint8_t& b : upper)
        if (b >= 'a' && b <= 'z') b = static_cast<uint8_t>(b - 32);
    // Greek, about 64 MiB: lower and upper (2 bytes a letter either way)
    std::string gl, gu;
    while (gl.size() < unit) {
        gl += "καλημέρα κόσμε, γεια σου ";
        gu += "ΚΑΛΗΜΈΡΑ ΚΌΣΜΕ, ΓΕΙΑ ΣΟΥ ";
    }
    std::vector<uint8_t> gL(gl.begin(), gl.end()), gU(gu.begin(), gu.end());
    Rope A = shared(store, w, rounds), B = shared(store, copy, rounds),
         U = shared(store, upper, rounds), GL = shared(store, gL, rounds),
         GU = shared(store, gU, rounds);
    uint64_t size = A.size();
    json results = json::array();

    auto time2 = [&](const std::string& label, const char* id, RawParams p, const Rope& a,
                     const Rope& b, uint64_t bytes) {
        const OpSpec& op = *findOp(id);
        bool on = p.count("ignoreCase") && p.at("ignoreCase").b;
        if (on && !hasParam(op, "ignoreCase")) return;
        double best = 1e18;
        int64_t out = -1;
        for (int k = 0; k < 3; ++k) {
            RunInputs ri;
            if (std::string(id) == "bytes.test.contains") {
                ri["in"] = a;
            } else {
                ri["a"] = a;
                ri["b"] = b;
            }
            RunOptions o;
            if (std::string(id) == "text.compare.compare") {
                o.inputTypes["a"] = VType(ValueType::Text);
                o.inputTypes["b"] = VType(ValueType::Text);
            }
            auto t = Clock::now();
            RunResult r = runOp(store, op, p, ri, o);
            best =
                std::min(best, std::chrono::duration<double, std::milli>(Clock::now() - t).count());
            std::vector<uint8_t> v(1);
            r.outputs.at(0).read(0, 1, v.data());
            out = v[0];
        }
        double mbps = (static_cast<double>(bytes) / 1e6) / (best / 1000);
        std::printf("%-66s %9.1f ms %8.1f MB/s  %s\n", label.c_str(), best, mbps,
                    out ? "true" : "false");
        std::fflush(stdout);
        results.push_back(
            {{"case", label}, {"ms", best}, {"bytes", bytes}, {"MBps", mbps}, {"out", out != 0}});
    };
    auto b = RawParam::ofBool;
    auto s = RawParam::ofString;
    std::string n = std::to_string(size >> 20) + " MiB";
    time2("Equal, off, " + n + " equal", "bytes.test.equal", {}, A, B, size);
    time2("Equal, Ignore ASCII case, " + n + " against its upper case", "bytes.test.equal",
          {{"ignoreCase", b(true)}}, A, U, size);
    time2("Equal, Ignore ASCII case, " + n + " equal", "bytes.test.equal",
          {{"ignoreCase", b(true)}}, A, B, size);
    time2("Compare text =, off, " + n + " equal", "text.compare.compare", {{"operation", s("eq")}},
          A, B, size);
    time2("Compare text =, Ignore case, " + n + " against its upper case", "text.compare.compare",
          {{"operation", s("eq")}, {"ignoreCase", b(true)}}, A, U, size);
    time2("Compare text =, Ignore case, " + n + " equal", "text.compare.compare",
          {{"operation", s("eq")}, {"ignoreCase", b(true)}}, A, B, size);
    time2("Compare text =, Ignore case, " + std::to_string(GL.size() >> 20) +
              " MiB of Greek against its upper case",
          "text.compare.compare", {{"operation", s("eq")}, {"ignoreCase", b(true)}}, GL, GU,
          GL.size());
    std::vector<uint8_t> pat = {'Q', 'z', 'Q', 'z', 'Q', 'z'};
    time2("Contains bytes anywhere, off, " + n + ", not there", "bytes.test.contains",
          {{"pattern", RawParam::ofBytes(pat)}}, A, A, size);
    time2("Contains bytes anywhere, Ignore ASCII case, " + n + ", not there", "bytes.test.contains",
          {{"pattern", RawParam::ofBytes(pat)}, {"ignoreCase", b(true)}}, A, A, size);
    std::vector<uint8_t> pat2 = {'z', 'Q', 'z'};
    time2("Contains bytes anywhere, Ignore ASCII case, " + n + ", zqz (a letter, both cases)",
          "bytes.test.contains", {{"pattern", RawParam::ofBytes(pat2)}, {"ignoreCase", b(true)}}, A,
          A, size);
    std::ofstream out(path, std::ios::binary);
    out << results.dump(1) << "\n";
}

} // namespace bineye::bitsmixer::test

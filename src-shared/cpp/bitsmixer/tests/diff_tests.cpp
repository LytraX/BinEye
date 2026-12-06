// The line diff run in steps, as the web worker runs it, and its reading:
// - the same answer in steps as in one go: a middle snake spread over many steps, the greedy pass
//   past the budget, and UTF-16 and UTF-32 sides whose units a chunk's end cuts;
// - a cancel inside one search: the run whole, its time limit set once the values are read, ends
//   inside the diff's single step, long before the search would;
// - a line longer than the memory given: refused with the words, never a failed allocation;
// - the ending decided by Ignore line endings alone, white space ignored or not;
// - a side read in its encoding (a single-byte one through its decoder, a UTF after its BOM)
//   against UTF-8, and a gate that's false: nothing found;
// - Auto's gates: the diff not chosen (the byte diff when both sides are text, the line diff when
//   one isn't) reads no byte of its inputs.
#include "check.h"
#include "core/store.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "vectors.h"

#include <atomic>
#include <chrono>
#include <cstring>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

namespace {

// `lines` lines "<prefix> <n>", every `every`-th one changed when `every` is set
std::string text(const std::string& prefix, int lines, int every) {
    std::string s;
    for (int i = 0; i < lines; ++i) {
        s += prefix + " " + std::to_string(i);
        if (every && i % every == every / 2) s += " changed";
        s += '\n';
    }
    return s;
}

std::vector<uint8_t> bytesOf(const std::string& s) {
    return {s.begin(), s.end()};
}

// ASCII text in UTF-16 or UTF-32, little- or big-endian
std::vector<uint8_t> wide(const std::string& s, unsigned width, bool big) {
    std::vector<uint8_t> out;
    for (unsigned char c : s)
        for (unsigned i = 0; i < width; ++i) out.push_back((big ? i == width - 1 : i == 0) ? c : 0);
    return out;
}

// A value whose reads are counted
struct Counted : ChunkSource {
    std::vector<uint8_t> b;
    mutable std::atomic<uint64_t> read{0};
    explicit Counted(std::vector<uint8_t> v) : b(std::move(v)) {}
    uint64_t size() const override { return b.size(); }
    bool readAt(uint64_t o, uint8_t* d, size_t n) const override {
        if (o > b.size() || n > b.size() - o) return false;
        std::memcpy(d, b.data() + o, n);
        read += n;
        return true;
    }
};

std::vector<std::vector<uint8_t>> outputs(const RunResult& r) {
    std::vector<std::vector<uint8_t>> out;
    for (const Rope& o : r.outputs) out.push_back(readRope(o));
    return out;
}

// The summary's numbers: a's lines, b's lines, hunks, removed, added, stopped, and the lines the
// hunks cover
std::vector<uint64_t> summary(const std::vector<std::vector<uint8_t>>& out) {
    std::vector<uint64_t> s;
    for (size_t i = 0; i + 8 <= out[1].size(); i += 8) {
        uint64_t v = 0;
        for (int k = 0; k < 8; ++k) v |= uint64_t{out[1][i + k]} << (8 * k);
        s.push_back(v);
    }
    return s;
}

} // namespace

void runDiffStepTests(Tally& t) {
    StoreConfig c;
    c.memoryBudget = 256ull << 20;
    c.spillLimit = 0;
    Store store(c);
    const OpSpec& op = *findOp("text.diff.lines");
    auto inputs = [&](const std::vector<uint8_t>& a, const std::vector<uint8_t>& b,
                      size_t chunk = 0) {
        RunInputs in;
        in["a"] = ropeFromBytes(store, a.data(), a.size(), chunk);
        in["b"] = ropeFromBytes(store, b.data(), b.size(), chunk);
        return in;
    };

    // ---- The same answer in steps; the search spread over them
    {
        RawParams params;
        params["unit"] = RawParam::ofString("byte");
        struct Case {
            const char* what;
            std::string a, b;
        };
        const Case cases[] = {
            {"no line in common", text("left", 3000, 0), text("right", 3000, 0)},
            {"every seventh line changed", text("line", 3000, 0), text("line", 3000, 7)},
        };
        for (const Case& k : cases) {
            RunInputs in = inputs(bytesOf(k.a), bytesOf(k.b));
            auto whole = outputs(runOp(store, op, params, in, {}));
            RunOptions stepped;
            stepped.stepBytes = 4096;
            int steps = 0;
            stepped.afterStep = [&] { ++steps; };
            auto inSteps = outputs(runOp(store, op, params, in, stepped));
            t.check(inSteps == whole,
                    std::string("diff in steps, ") + k.what + ": the same answer");
            // Reading the two values takes about 16 steps; the rest is the search
            t.check(steps > 100, std::string("diff in steps, ") + k.what + ": " +
                                     std::to_string(steps) + " steps, the search spread over them");
        }
    }

    // ---- The greedy pass and the stop past the budget, in steps
    {
        RawParams params;
        params["unit"] = RawParam::ofString("byte");
        params["budget"] = RawParam::ofInt(50);
        RunInputs in = inputs(bytesOf(text("left", 2000, 0)), bytesOf(text("right", 2000, 0)));
        auto whole = outputs(runOp(store, op, params, in, {}));
        RunOptions stepped;
        stepped.stepBytes = 64;
        int steps = 0;
        stepped.afterStep = [&] { ++steps; };
        auto inSteps = outputs(runOp(store, op, params, in, stepped));
        auto s = summary(whole);
        t.check(s.size() == 8 && s[5] == 1, "diff past the budget: it stopped");
        t.check(inSteps == whole, "diff past the budget, in steps of 64: the same answer (" +
                                      std::to_string(steps) + " steps)");
    }

    // ---- UTF-16 and UTF-32 sides whose units a chunk's end cuts, in steps: the same hunks as
    // the same lines in UTF-8
    {
        RawParams bytesUnit;
        bytesUnit["unit"] = RawParam::ofString("byte");
        const std::string a = text("line", 400, 0), b = text("line", 400, 9);
        auto plain = outputs(runOp(store, op, bytesUnit, inputs(bytesOf(a), bytesOf(b)), {}));
        struct Wide {
            const char* unit;
            unsigned width;
            bool big;
        };
        for (const Wide& w : {Wide{"utf16le", 2, false}, Wide{"utf16be", 2, true},
                              Wide{"utf32le", 4, false}, Wide{"utf32be", 4, true}}) {
            RawParams params;
            params["unit"] = RawParam::ofString(w.unit);
            // Chunks of an odd size: units cut at every chunk's end
            RunInputs in = inputs(wide(a, w.width, w.big), wide(b, w.width, w.big), 1001);
            RunOptions stepped;
            stepped.stepBytes = 333;
            auto inSteps = outputs(runOp(store, op, params, in, stepped));
            t.check(inSteps[0] == plain[0] && summary(inSteps) == summary(plain),
                    std::string("diff in steps, ") + w.unit +
                        " cut by chunks of 1001 bytes: the hunks of the same lines in UTF-8");
        }
    }

    // ---- A cancel inside one search: the whole diff is one step, its time limit set when the
    // values are read; the search (two texts with no line in common, about 1.6 billion units of
    // work at the largest budget) ends long before it would
    {
        RawParams params;
        params["unit"] = RawParam::ofString("byte");
        params["budget"] = RawParam::ofInt(1000000);
        RunInputs in = inputs(bytesOf(text("left", 40000, 0)), bytesOf(text("right", 40000, 0)));
        CancelToken token;
        RunOptions o;
        o.cancel = &token;
        o.stepBytes = UINT64_MAX;
        int steps = 0;
        std::chrono::steady_clock::time_point set;
        o.afterStep = [&] {
            if (++steps == 1) {
                token.setDeadline(20);
                set = std::chrono::steady_clock::now();
            }
        };
        bool limited = false;
        try {
            runOp(store, op, params, in, o);
        } catch (const LimitError& e) {
            limited = e.id().name == std::string("limitTime");
        }
        const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                            std::chrono::steady_clock::now() - set)
                            .count();
        t.check(limited && steps == 1, "diff, a cancel inside one search: the op ends its step " +
                                           std::string(limited ? "" : "(no time limit reached) ") +
                                           "after " + std::to_string(steps) + " step(s)");
        std::printf(
            "diff steps: a cancel inside one search ended %lld ms after its 20 ms limit was set\n",
            static_cast<long long>(ms));
        t.check(ms < 1000, "diff, a cancel inside one search: " + std::to_string(ms) +
                               " ms after the limit was set (20 ms)");
    }

    // ---- A line longer than the memory given: refused with words; compared when it fits
    {
        std::string a(4 << 20, 'a'), b(4 << 20, 'a');
        b[b.size() / 2] = 'A';
        RawParams params;
        params["unit"] = RawParam::ofString("byte");
        params["ignoreCase"] = RawParam::ofBool(true);
        RunInputs in = inputs(bytesOf(a), bytesOf(b));
        RunOptions small;
        small.memoryLimit = (32ull << 20) + (2ull << 20); // 2 MiB past the op's margin
        std::string lines, size;
        try {
            runOp(store, op, params, in, small);
        } catch (const InputError& e) {
            if (e.id().name == std::string("tooManyLines")) {
                lines = e.value("lines");
                size = e.value("size");
            }
        }
        std::printf("diff steps: a 4 MB line in 2 MiB refused: %s lines need about %s\n",
                    lines.c_str(), size.c_str());
        t.check(lines == "2", "diff, a 4 MB line in 2 MiB: refused, the lines counted (" + lines +
                                  ", needs about " + size + ")");
        auto out = outputs(runOp(store, op, params, in, {}));
        auto s = summary(out);
        t.check(s.size() == 8 && s[2] == 0,
                "diff, the same 4 MB lines with the host's memory: compared, folded alike");
    }

    // ---- The ending is Ignore line endings' alone
    {
        auto run = [&](bool space, bool ends) {
            RawParams params;
            params["unit"] = RawParam::ofString("byte");
            params["ignoreWhitespace"] = RawParam::ofBool(space);
            params["ignoreLineEndings"] = RawParam::ofBool(ends);
            auto out = outputs(
                runOp(store, op, params, inputs(bytesOf("a b\r\nc\n"), bytesOf("ab\nc\n")), {}));
            return summary(out)[2];
        };
        t.check(run(true, false) == 1,
                "diff, white space ignored, endings compared: CRLF and LF differ");
        t.check(run(true, true) == 0, "diff, white space and endings ignored: alike");
        t.check(run(false, true) == 1, "diff, endings ignored, white space compared: a b differs");
    }

    // ---- A side in its encoding, and a gate
    {
        // "café\n" in windows-1252, and "é" as U+00E9 in UTF-8
        const std::vector<uint8_t> latin = {'c', 'a', 'f', 0xE9, '\n', 'x', '\n'};
        const std::vector<uint8_t> utf8 = {'c', 'a', 'f', 0xC3, 0xA9, '\n', 'y', '\n'};
        RawParams params;
        params["encodingA"] = RawParam::ofString("windows-1252");
        auto s = summary(outputs(runOp(store, op, params, inputs(latin, utf8), {})));
        t.check(s.size() == 8 && s[2] == 1 && s[3] == 1 && s[4] == 1,
                "diff, windows-1252 against UTF-8: the first line alike, the second changed");
        std::vector<uint8_t> bom16 = {0xFF, 0xFE};
        auto body = wide("caf\n", 2, false);
        bom16.insert(bom16.end(), body.begin(), body.end());
        RawParams utf16;
        utf16["encodingA"] = RawParam::ofString("utf-16le");
        s = summary(outputs(runOp(store, op, utf16, inputs(bom16, bytesOf("caf\n")), {})));
        t.check(s.size() == 8 && s[2] == 0, "diff, UTF-16LE after its BOM against UTF-8: alike");
        RawParams gated;
        RunInputs in = inputs(bytesOf("a\n"), bytesOf("b\n"));
        const uint8_t no = 0;
        in["textA"] = ropeFromBytes(store, &no, 1);
        auto out = outputs(runOp(store, op, gated, in, {}));
        t.check(out[0].empty() && summary(out) == std::vector<uint64_t>(8, 0) &&
                    out[2] == std::vector<uint8_t>{0},
                "diff, gated off: no hunks, an empty summary, not the same");
    }

    // ---- Auto's gates: the diff not chosen reads nothing
    {
        const OpSpec& bytesOp = *findOp("bytes.diff.ranges");
        const uint8_t yes = 1, no = 0;
        struct Gate {
            const char* what;
            const OpSpec* op;
            uint8_t a, b;
        };
        const Gate gates[] = {
            {"the byte diff, both sides text (Lines chosen)", &bytesOp, yes, yes},
            {"the line diff, A not text (Bytes chosen)", &op, no, yes},
            {"the line diff, B not text (Bytes chosen)", &op, yes, no},
        };
        for (const Gate& g : gates) {
            auto a = std::make_shared<Counted>(bytesOf(text("left", 5000, 0)));
            auto b = std::make_shared<Counted>(bytesOf(text("right", 5000, 3)));
            RunInputs in;
            in["a"] = ropeOverSource(store, a);
            in["b"] = ropeOverSource(store, b);
            in["textA"] = ropeFromBytes(store, &g.a, 1);
            in["textB"] = ropeFromBytes(store, &g.b, 1);
            RunOptions stepped;
            stepped.stepBytes = 4096;
            auto out = outputs(runOp(store, *g.op, {}, in, stepped));
            t.check(a->read == 0 && b->read == 0 && out[2] == std::vector<uint8_t>{0},
                    std::string("diff gated off, ") + g.what + ": " +
                        std::to_string(a->read + b->read) + " bytes read, not the same");
        }
        // Both gates true: the line diff reads its sides (the gate is what stopped it above)
        auto a = std::make_shared<Counted>(bytesOf(text("left", 500, 0)));
        auto b = std::make_shared<Counted>(bytesOf(text("left", 500, 0)));
        RunInputs in;
        in["a"] = ropeOverSource(store, a);
        in["b"] = ropeOverSource(store, b);
        in["textA"] = ropeFromBytes(store, &yes, 1);
        in["textB"] = ropeFromBytes(store, &yes, 1);
        auto out = outputs(runOp(store, op, {}, in, {}));
        t.check(
            a->read == a->b.size() && b->read == b->b.size() && out[2] == std::vector<uint8_t>{1},
            "diff gated on: the line diff reads both sides, the same");
    }
}

} // namespace bineye::bitsmixer::test

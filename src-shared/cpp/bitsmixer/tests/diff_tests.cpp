// The line diff run in steps, as the web worker runs it: the same answer as a run in one go, and a
// search that spans many steps (two texts with no line in common: one middle snake of about nine
// million units of work) ends at the step after a cancel.
#include "check.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"
#include "vectors.h"

#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

namespace {

// `lines` lines "<prefix> <n>", every `every`-th one changed when `every` is set
std::vector<uint8_t> text(const std::string& prefix, int lines, int every) {
    std::string s;
    for (int i = 0; i < lines; ++i) {
        s += prefix + " " + std::to_string(i);
        if (every && i % every == every / 2) s += " changed";
        s += '\n';
    }
    return {s.begin(), s.end()};
}

std::vector<std::vector<uint8_t>> outputs(const RunResult& r) {
    std::vector<std::vector<uint8_t>> out;
    for (const Rope& o : r.outputs) out.push_back(readRope(o));
    return out;
}

} // namespace

void runDiffStepTests(Tally& t) {
    StoreConfig c;
    c.memoryBudget = 256ull << 20;
    c.spillLimit = 0;
    Store store(c);
    const OpSpec& op = *findOp("text.diff.lines");
    RawParams params;
    params["unit"] = RawParam::ofString("byte");
    struct Case {
        const char* what;
        std::vector<uint8_t> a, b;
    };
    const Case cases[] = {
        {"no line in common", text("left", 3000, 0), text("right", 3000, 0)},
        {"every seventh line changed", text("line", 3000, 0), text("line", 3000, 7)},
    };
    for (const Case& k : cases) {
        RunInputs in;
        in["a"] = ropeFromBytes(store, k.a.data(), k.a.size());
        in["b"] = ropeFromBytes(store, k.b.data(), k.b.size());
        auto whole = outputs(runOp(store, op, params, in, {}));
        RunOptions stepped;
        stepped.stepBytes = 4096;
        int steps = 0;
        stepped.afterStep = [&] { ++steps; };
        auto inSteps = outputs(runOp(store, op, params, in, stepped));
        t.check(inSteps == whole, std::string("diff in steps, ") + k.what + ": the same answer");
        // Reading the two values takes about 16 steps; the rest is the search
        t.check(steps > 100, std::string("diff in steps, ") + k.what + ": " +
                                 std::to_string(steps) + " steps, the search spread over them");
        // A cancel between two steps of the search: the run ends at the next one
        CancelToken token;
        RunOptions cancelled = stepped;
        cancelled.cancel = &token;
        int seen = 0;
        const int at = steps / 2;
        cancelled.afterStep = [&] {
            if (++seen == at) token.cancel();
        };
        bool ended = false;
        try {
            runOp(store, op, params, in, cancelled);
        } catch (const Cancelled&) {
            ended = true;
        }
        t.check(ended && seen == at, std::string("diff in steps, ") + k.what +
                                         ": a cancel after step " + std::to_string(at) +
                                         " ends the run there (" + std::to_string(seen) + ")");
    }
}

} // namespace bineye::bitsmixer::test

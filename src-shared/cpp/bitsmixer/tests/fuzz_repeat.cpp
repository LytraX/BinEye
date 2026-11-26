// Repeat (task 123): a libFuzzer target for a repeating node in the evaluator. The fuzzer's bytes
// pick an op that can repeat (one input, a repeat pair), its parameters, the mode (until, max, the
// text rule, the pass given) and the input. The evaluator runs it on the sliced executor, then the
// pass given changes (a setRepeat edit: the chain's memo or the walk again) and it runs again.
//
// The rules: no crash, no leak, no hang (libFuzzer's -timeout), each request ends with a value or
// an error, and the facts hold together: the pass given is from 1 to the last, the last at most the
// passes run, the passes run at most max, and a value's size is the given pass's in the list.
#include "engine/evaluator.h"
#include "core/store.h"

#include <cstdio>
#include <cstdlib>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

struct Reader {
    const uint8_t* p;
    size_t n;
    uint8_t byte() {
        if (!n) return 0;
        --n;
        return *p++;
    }
};

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "repeat: %s\n", what);
    std::abort();
}

// The ops that can repeat with one input of bytes or text: the target's choice (a record pair,
// Query's, would need a record made first)
const std::vector<const OpSpec*>& candidates() {
    static const std::vector<const OpSpec*> list = [] {
        std::vector<const OpSpec*> out;
        for (auto& s : opTable()) {
            int from, to;
            if (!s.repeatPair(from, to) || s.inputs.size() != 1) continue;
            ValueType t = s.inputs[0].type;
            if (t == ValueType::Bytes || t == ValueType::Text) out.push_back(&s);
        }
        return out;
    }();
    return list;
}

RawParam pickParam(const ParamSpec& s, Reader& r) {
    uint8_t b = r.byte();
    switch (s.type) {
    case ParamType::Enum:
        return RawParam::ofString(s.values[b % s.values.size()]);
    case ParamType::Bool:
        return RawParam::ofBool(b & 1);
    case ParamType::Int:
    case ParamType::Number: {
        // From the exact bounds of an int (task 150; a uint64 range from its bottom), a span
        // that can't overflow
        int64_t lo = s.type == ParamType::Int ? (s.hasMin ? s.imin : 0)
                                              : (s.hasMin ? static_cast<int64_t>(s.min) : 0);
        uint64_t span =
            s.type == ParamType::Int && s.uintRange ? s.umax - static_cast<uint64_t>(s.imin)
            : s.type == ParamType::Int
                ? (s.hasMax ? static_cast<uint64_t>(s.imax) - static_cast<uint64_t>(lo)
                            : static_cast<uint64_t>(64 - lo))
                : static_cast<uint64_t>((s.hasMax ? static_cast<int64_t>(s.max) : 64) - lo);
        if (span > 255) span = 255;
        uint64_t at = static_cast<uint64_t>(lo) + b % (span + 1);
        return s.type == ParamType::Int && s.uintRange ? RawParam::ofUInt(at)
                                                       : RawParam::ofInt(static_cast<int64_t>(at));
    }
    case ParamType::Bytes: {
        size_t len = b % 33;
        if (!s.constraint.lenSet.empty()) len = s.constraint.lenSet[b % s.constraint.lenSet.size()];
        std::vector<uint8_t> v(len);
        for (auto& x : v) x = r.byte();
        return RawParam::ofBytes(std::move(v));
    }
    default: {
        std::string v(b % 8, 'a');
        for (auto& c : v) c = static_cast<char>(r.byte());
        return RawParam::ofString(std::move(v));
    }
    }
}

Store* gStore = nullptr;
void closeStore() {
    if (gStore && gStore->stats().chunksLive == 0) {
        delete gStore;
        gStore = nullptr;
    }
}
Store& store() {
    static Store* s = [] {
        StoreConfig c;
        c.memoryBudget = 16u << 20;
        c.chunkSize = 64u << 10;
        c.spillLimit = 64u << 20;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

// One request on the node, pumped to its end; the facts checked
void runOnce(Evaluator& ev, SlicedExecutor& exec) {
    Request rq;
    rq.node = "x";
    TicketPtr t = ev.request(rq);
    for (int i = 0; i < 200000 && !t->done(); ++i) {
        if (exec.pump(4) == 0 && !t->done()) fail("idle with the request pending");
    }
    if (!t->done()) fail("the request never ended");
    auto outcome = t->outcome();
    if (outcome != Ticket::Outcome::Value && outcome != Ticket::Outcome::Error)
        fail("neither a value nor an error");
    NodeStatus s = t->status();
    const RepeatStatus& f = s.repeat;
    if (outcome == Ticket::Outcome::Value) {
        if (!f.on) fail("a value without its facts");
        if (f.output < 1 || f.output > f.last || f.last > f.passes) fail("the facts disagree");
        if (f.output <= f.list.size() &&
            f.list[f.output - 1].size != static_cast<uint64_t>(t->valueSize()))
            fail("the value isn't the given pass's");
    }
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    const auto& ops = candidates();
    if (ops.empty()) fail("no op can repeat");
    Reader r{data, size};
    const OpSpec& spec = *ops[r.byte() % ops.size()];
    RawParams params;
    for (auto& p : spec.params) {
        if (p.wirable && r.byte() % 4 == 0) continue;
        if (r.byte() & 1) params[p.id] = pickParam(p, r);
    }
    RepeatMode m;
    uint8_t a = r.byte(), b = r.byte();
    m.until = static_cast<RepeatMode::Until>(a % 3);
    m.text = (a & 4) != 0;
    m.pass = (a >> 3) % 5; // 0: the last
    m.max = 1 + b % 12;
    SlicedExecutor exec(4);
    {
        Evaluator ev(store(), exec);
        try {
            Graph g;
            Node in;
            in.id = "in";
            in.kind = Node::Kind::Input;
            in.value = InputValue::bytes(store(), r.p, r.n, spec.inputs[0].type);
            g.addNode(in);
            Node x;
            x.id = "x";
            x.op = spec.id;
            x.opVersion = spec.version;
            x.params = params;
            x.repeat = m;
            // The engine's own time limit, as the op's target (task 153): an op slow by design
            // at its defaults (PBKDF2's 600,000 iterations, up to 12 passes, twice) ends as
            // "time", not as libFuzzer's -timeout
            x.limits.timeMs = LimitOverride::of(1000);
            g.addNode(x);
            g.connect({{"in", "out"}, {"x", spec.inputs[0].id}});
            ev.load(g);
        } catch (const OpError&) {
            return 0; // a graph refused (never expected: the harness's own check)
        }
        runOnce(ev, exec);
        // Another pass given: the chain's memo, or the passes walked again
        Edit e;
        e.kind = Edit::Kind::SetRepeat;
        e.nodeId = "x";
        m.pass = m.pass == 0 ? 1 : 0;
        e.repeat = m;
        try {
            ev.edit(e);
        } catch (const OpError&) {
            return 0; // `until: fails` on an op that never fails (task 123 fix 1)
        }
        runOnce(ev, exec);
    }
    return 0;
}

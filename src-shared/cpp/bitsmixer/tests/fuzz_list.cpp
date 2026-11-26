// Lists (task 131): a libFuzzer target for lists and the run per item in the evaluator. The
// fuzzer's bytes pick Split's parameters, a separator for Join, an op to run per item (one of the
// ops with one bytes or text input) and its parameters, then an input. The graph:
//
//   input -> Split -> Join
//                  -> <the op, per item>
//                  -> Text to number (Skip), per item, when the input is valid UTF-8
//
// The rules: no crash, no leak, no hang (libFuzzer's -timeout), every request ends with a value or
// an error, and:
// - Split's items joined by its separator give the input back (by a separator, empty items kept,
//   no limit), and are each a slice of it;
// - Join's output is the items with its separator between them;
// - the lifting rule: the op per item gives a list whose items are its separate runs (runOp), in
//   order, or the node fails naming an item whose separate run fails too;
// - Text to number per item with Skip: its numbers and its skipped count add up to the items, each
//   number the reader's (number::fromText) of its text.
#include "engine/evaluator.h"
#include "engine/list.h"
#include "core/number.h"
#include "engine/run.h"
#include "core/store.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

using Bytes = std::vector<uint8_t>;

// The op's time limit per run, in ms (fuzz_op.cpp's)
constexpr int64_t kTimeMs = 1000;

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
    std::fprintf(stderr, "list: %s\n", what);
    std::abort();
}

// The ops to run per item: one input of bytes or text, one output, pure
const std::vector<const OpSpec*>& candidates() {
    static const std::vector<const OpSpec*> list = [] {
        std::vector<const OpSpec*> out;
        for (auto& s : opTable()) {
            if (s.inputs.size() != 1 || s.outputs.size() != 1 || s.purity != Purity::Pure) continue;
            ValueType in = s.inputs[0].type, o = s.outputs[0].type;
            if ((in == ValueType::Bytes || in == ValueType::Text) &&
                (o == ValueType::Bytes || o == ValueType::Text || o == ValueType::Number))
                out.push_back(&s);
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
        if (span > 64) span = 64;
        uint64_t at = static_cast<uint64_t>(lo) + b % (span + 1);
        return s.type == ParamType::Int && s.uintRange ? RawParam::ofUInt(at)
                                                       : RawParam::ofInt(static_cast<int64_t>(at));
    }
    case ParamType::Bytes: {
        size_t len = b % 9;
        if (!s.constraint.lenSet.empty()) len = s.constraint.lenSet[b % s.constraint.lenSet.size()];
        if (s.constraint.lenMin > 0 && len < static_cast<size_t>(s.constraint.lenMin))
            len = static_cast<size_t>(s.constraint.lenMin);
        Bytes v(len);
        for (auto& x : v) x = r.byte();
        return RawParam::ofBytes(std::move(v));
    }
    default: {
        std::string v(b % 4, 'a');
        for (auto& c : v) c = static_cast<char>('a' + r.byte() % 26);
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
        c.memoryBudget = 32u << 20;
        c.chunkSize = 4u << 10; // small chunks: items across chunks
        c.spillLimit = 64u << 20;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

struct Answer {
    bool value = false;
    Rope rope;
    NodeStatus status;
};

Answer ask(Evaluator& ev, SlicedExecutor& exec, const std::string& node) {
    Request rq;
    rq.node = node;
    TicketPtr t = ev.request(rq);
    for (int i = 0; i < 400000 && !t->done(); ++i) {
        if (exec.pump(4) == 0 && !t->done()) fail("idle with the request pending");
    }
    if (!t->done()) fail("the request never ended");
    auto o = t->outcome();
    if (o != Ticket::Outcome::Value && o != Ticket::Outcome::Error) fail("neither value nor error");
    return {o == Ticket::Outcome::Value, t->window(), t->status()};
}

Bytes readAll(const Rope& r) {
    Bytes b(static_cast<size_t>(r.size()));
    if (!b.empty()) r.read(0, b.size(), b.data());
    return b;
}

std::vector<Bytes> items(const Rope& v) {
    list::Reader r(v);
    std::vector<Bytes> out;
    for (uint64_t i = 0; i < r.count(); ++i) out.push_back(r.itemBytes(i));
    return out;
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    Reader r{data, size};
    uint8_t mode = r.byte();
    bool lines = mode & 1, keepEmpty = (mode & 2) != 0;
    int64_t limit = (mode & 4) ? r.byte() % 6 : 0;
    Bytes sep(1 + r.byte() % 3);
    for (auto& c : sep) c = (mode & 8) ? static_cast<uint8_t>(',' + r.byte() % 2) : r.byte();
    Bytes joinSep(r.byte() % 3, '|');
    const auto& ops = candidates();
    const OpSpec& op = *ops[r.byte() % ops.size()];
    RawParams params;
    for (auto& p : op.params) {
        if (p.wirable) continue;
        if (r.byte() & 1) params[p.id] = pickParam(p, r);
    }
    Bytes input(r.p, r.p + r.n);
    if (input.size() > 4096) input.resize(4096);
    bool text =
        list::validUtf8(input.data(), input.size()) && list::validUtf8(sep.data(), sep.size());
    SlicedExecutor exec(2, 1024);
    {
        Evaluator ev(store(), exec);
        Graph g;
        try {
            Node in;
            in.id = "in";
            in.kind = Node::Kind::Input;
            in.value = InputValue::bytes(store(), input.data(), input.size(),
                                         text ? ValueType::Text : ValueType::Bytes);
            g.addNode(in);
            Node split;
            split.id = "split";
            split.op = "list.split.split";
            split.params["by"] = RawParam::ofString(lines ? "lines" : "separator");
            split.params["separator"] = RawParam::ofBytes(sep);
            split.params["keepEmpty"] = RawParam::ofBool(keepEmpty);
            split.params["limit"] = RawParam::ofInt(limit);
            g.addNode(split);
            Node join;
            join.id = "join";
            join.op = "list.join.join";
            join.params["separator"] = RawParam::ofBytes(joinSep);
            g.addNode(join);
            Node x;
            x.id = "x";
            x.op = op.id;
            x.params = params;
            // The engine's own time limit, as the op's target (task 153): an op slow by design
            // at its defaults (PBKDF2's 600,000 iterations, which this target never sets: it
            // leaves wirable parameters alone) ends as "time", not as libFuzzer's -timeout
            x.limits.timeMs = LimitOverride::of(kTimeMs);
            g.addNode(x);
            g.connect({{"in", "out"}, {"split", "in"}});
            g.connect({{"split", "out"}, {"join", "in"}});
            if (op.inputs[0].type != ValueType::Text || text)
                g.connect({{"split", "out"}, {"x", op.inputs[0].id}});
            if (text) {
                Node num;
                num.id = "num";
                num.op = "bridge.text.to-number";
                num.params["misfit"] = RawParam::ofString("skip");
                g.addNode(num);
                g.connect({{"split", "out"}, {"num", "in"}});
            }
            ev.load(g);
        } catch (const OpError& e) {
            // Only a list or a record per item is refused: an op that gives one
            std::string k = e.key("");
            if (k != "engine.errors.listOfLists" && k != "engine.errors.listOfRecords")
                fail("a graph refused for another reason");
            return 0;
        }
        Answer s = ask(ev, exec, "split");
        if (!s.value) return 0; // a limit
        std::vector<Bytes> parts = items(s.rope);
        // Each item a slice of the input (Split shares it)
        list::Reader lr(s.rope);
        for (uint64_t i = 0; i < lr.count(); ++i) {
            list::Item it = lr.item(i);
            if (it.offset + it.length > input.size() ||
                std::memcmp(input.data() + it.offset, parts[i].data(), parts[i].size()) != 0)
                fail("an item isn't the input's slice");
        }
        if (!lines && keepEmpty && limit == 0) {
            Bytes back;
            for (size_t i = 0; i < parts.size(); ++i) {
                if (i) back.insert(back.end(), sep.begin(), sep.end());
                back.insert(back.end(), parts[i].begin(), parts[i].end());
            }
            if (back != input) fail("the items joined by the separator aren't the input");
        }
        Answer j = ask(ev, exec, "join");
        if (j.value) {
            Bytes want;
            for (size_t i = 0; i < parts.size(); ++i) {
                if (i) want.insert(want.end(), joinSep.begin(), joinSep.end());
                want.insert(want.end(), parts[i].begin(), parts[i].end());
            }
            if (readAll(j.rope) != want) fail("Join isn't the items with its separator");
        }
        // The lifting rule: the op per item is its separate runs (an item whose own error Skip
        // leaves out has no place in the list)
        if (ev.graph().wireInto("x", op.inputs[0].id)) {
            Answer a = ask(ev, exec, "x");
            // Cut at its time limit: nothing to compare (the separate runs could end either way)
            if (a.status.cutLimit == "time" || a.status.errorKey == "engine.errors.limitTime")
                return 0;
            bool skip = false;
            if (op.skipParam >= 0) {
                const ParamSpec& sp = op.params[static_cast<size_t>(op.skipParam)];
                auto it = params.find(sp.id);
                skip = (it != params.end() ? it->second.s : sp.defaultValue.s) == op.skipEquals;
            }
            std::vector<Bytes> got = a.value ? items(a.rope) : std::vector<Bytes>{};
            size_t k = 0;
            for (size_t i = 0; i < parts.size(); ++i) {
                RunInputs ri;
                ri[op.inputs[0].id] = ropeFromBytes(store(), parts[i].data(), parts[i].size());
                bool ok = true, own = false;
                Bytes one;
                try {
                    // The same time limit for the separate run
                    CancelToken deadline;
                    deadline.setDeadline(kTimeMs);
                    RunOptions opt;
                    opt.cancel = &deadline;
                    one = readAll(runOp(store(), op, params, ri, opt).outputs.at(0));
                } catch (const LimitError& e) {
                    // Past its time: the rule can't be checked for this input
                    if (e.id().name == std::string("limitTime")) return 0;
                    ok = false;
                    own = !e.id().engine && e.kind() == OpError::Kind::Input;
                } catch (const OpError& e) {
                    ok = false;
                    own = !e.id().engine && e.kind() == OpError::Kind::Input;
                }
                if (!a.value) {
                    if (!ok) break; // the node failed at an item that fails alone: the rule holds
                    continue;
                }
                if (!ok && skip && own) continue; // left out
                if (!ok) {
                    std::fprintf(stderr, "list: %s, item %zu of %zu\n", op.id.c_str(), i + 1,
                                 parts.size());
                    fail("a list although an item's run fails");
                }
                if (k >= got.size() || got[k] != one) fail("an item isn't its separate run");
                ++k;
            }
            if (a.value && k != got.size()) fail("a list of another length");
            if (a.value && got.size() + a.status.lift.skipped != parts.size())
                fail("the items and the skipped don't add up");
        }
        if (text) {
            Answer n = ask(ev, exec, "num");
            if (!n.value) return 0;
            std::vector<Bytes> nums = items(n.rope);
            size_t k = 0;
            for (auto& part : parts) {
                number::TextResult t =
                    number::fromText(std::string(part.begin(), part.end()), number::Options{});
                if (!t.why.empty()) continue;
                if (k >= nums.size() || nums[k] != t.value) fail("a number isn't the reader's");
                ++k;
            }
            if (k != nums.size() || nums.size() + n.status.lift.skipped != parts.size())
                fail("numbers and skipped don't add up to the items");
        }
    }
    return 0;
}

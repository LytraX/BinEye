// One libFuzzer target per op (bitsmixer-nodes.md 3.6), compiled once per op with BM_FUZZ_OP
// naming it. The fuzzer's bytes choose the parameters from the op's spec, how the input is cut,
// and the input itself; the op runs under a small memory budget with spill.
//
// The rules it holds an op to: no crash, no leak, no error that isn't an OpError (a typed node
// error), and no output past its budget (the sink would throw LimitError first).
#include "engine/run.h"
#include "core/store.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <memory>

#ifndef BM_FUZZ_OP
#error "BM_FUZZ_OP names the op"
#endif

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

RawParam pickParam(const ParamSpec& s, Reader& r, bool takesRest) {
    uint8_t b = r.byte();
    if (takesRest) {
        std::string v(reinterpret_cast<const char*>(r.p), r.n);
        r.n = 0;
        return RawParam::ofString(std::move(v));
    }
    switch (s.type) {
    case ParamType::Enum:
        // Mostly a real value; sometimes an unknown one
        return RawParam::ofString(b == 255 ? std::string("unknown")
                                           : s.values[b % s.values.size()]);
    case ParamType::Bool:
        return RawParam::ofBool(b & 1);
    case ParamType::Int: {
        // A uint64 range (a seed to 2^64 - 1): its bottom, its top, or one past it
        if (s.uintRange) {
            if (b == 255) return RawParam::ofString(std::to_string(s.umax) + "0");
            if (b < 128) return RawParam::ofUInt(static_cast<uint64_t>(s.imin) + b);
            return RawParam::ofUInt(s.umax - (b - 128u));
        }
        // From one under the range to one past it, from its exact bounds (never overflowing)
        int64_t lo = s.hasMin ? (s.imin == INT64_MIN ? s.imin : s.imin - 1) : -2;
        int64_t hi = s.hasMax ? (s.imax == INT64_MAX ? s.imax : s.imax + 1) : 300;
        uint64_t span = static_cast<uint64_t>(hi) - static_cast<uint64_t>(lo);
        uint64_t k = span == UINT64_MAX ? b : b % (span + 1);
        return RawParam::ofInt(static_cast<int64_t>(static_cast<uint64_t>(lo) + k));
    }
    case ParamType::Number: {
        int64_t lo = s.hasMin ? static_cast<int64_t>(s.min) - 1 : -2;
        int64_t hi = s.hasMax ? static_cast<int64_t>(s.max) + 1 : 300;
        return RawParam::ofInt(lo + static_cast<int64_t>(b) % (hi - lo + 1));
    }
    case ParamType::Bytes: {
        // A length the constraint allows (mostly), filled from the fuzzer's bytes
        size_t len = b;
        if (!s.constraint.lenSet.empty() && b < 240)
            len = s.constraint.lenSet[b % s.constraint.lenSet.size()];
        std::vector<uint8_t> v(len);
        for (auto& x : v) x = r.byte();
        return RawParam::ofBytes(std::move(v));
    }
    default: {
        std::string v(b % 16, 'a');
        for (auto& c : v) c = static_cast<char>(r.byte());
        return RawParam::ofString(std::move(v));
    }
    }
}

Store* gStore = nullptr;

// At exit (libFuzzer ends a timed run with exit()), the store closes: its spill file goes and its
// folder with it. Every input's values are gone by then; if one weren't, the folder stays for the
// next start's sweep rather than the store aborting on a live chunk.
void closeStore() {
    if (gStore && gStore->stats().chunksLive == 0) {
        delete gStore;
        gStore = nullptr;
    }
}

Store& store() {
    static Store* s = [] {
        StoreConfig c;
        c.memoryBudget = 4u << 20; // small: spill and the limits get exercised
        c.chunkSize = 64u << 10;
        c.spillLimit = 64u << 20;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    static const OpSpec* spec = findOp(BM_FUZZ_OP);
    if (!spec) {
        std::fprintf(stderr, "no op %s\n", BM_FUZZ_OP);
        std::abort();
    }
    Reader r{data, size};
    RawParams params;
    for (auto& p : spec->params) {
        // An op without inputs has nothing else to read: its JSON (Fake data's fields) gets all
        // the bytes left, where a text of 15 would never be a valid one
        bool takesRest = spec->inputs.empty() && p.canonicalJson;
        if (r.byte() & 1) params[p.id] = pickParam(p, r, takesRest); // else the default
    }
    RunOptions opt;
    // The engine's own time limit: parameters a run is slow on by design (scrypt's r
    // and p, PBKDF2's iterations and lengths) end it as limitTime, an expected refusal, well
    // inside libFuzzer's -timeout. Ops check it as they check a cancel
    CancelToken deadline;
    deadline.setDeadline(1000);
    opt.cancel = &deadline;
    uint8_t cut = r.byte();
    if (spec->shape == Shape::Streaming && cut % 3) {
        opt.feed = FeedPlan{cut % 3 == 1 ? FeedPlan::Kind::Fixed : FeedPlan::Kind::Random,
                            size_t{1} + cut / 3, cut};
    }
    try {
        RunInputs inputs;
        // Several inputs (Concat's two): one byte each says how much of the rest goes to the
        // inputs before the last; the last takes what's left
        for (size_t k = 0; k < spec->inputs.size(); ++k) {
            size_t n = r.n;
            if (k + 1 < spec->inputs.size()) n = std::min(r.n, static_cast<size_t>(r.byte()) * 16);
            inputs[spec->inputs[k].id] = ropeFromBytes(store(), r.p, n);
            r.p += n;
            r.n -= n;
        }
        RunResult out = runOp(store(), *spec, params, inputs, opt);
        for (auto& o : out.outputs) {
            // Read every output byte back, so a bad piece would show
            std::vector<uint8_t> buf(static_cast<size_t>(o.size()));
            o.read(0, buf.size(), buf.data());
        }
    } catch (const OpError&) {
        // A typed node error: fine
    }
    // Anything else escapes and the fuzzer reports it
    return 0;
}

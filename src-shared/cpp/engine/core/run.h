#pragma once
// Runs one op on values: parameters checked, wired parameters read, port constraints and limits
// enforced, the op driven by its shape. It's what the evaluator (task 107) calls per node, and what
// the test runner drives with every way of cutting the input.
#include "op.h"

#include <map>
#include <string>
#include <vector>

namespace bm {

// How a streaming op's main input is cut into pieces
struct FeedPlan {
    enum class Kind : uint8_t {
        Rope,   // as the rope's pieces lie (zero copy): the normal run
        Fixed,  // pieces of `size` bytes
        Random, // pieces of 1 to `size` bytes, from `seed`
    } kind = Kind::Rope;
    size_t size = 0;
    uint64_t seed = 0;
};

struct RunOptions {
    FeedPlan feed;
    const CancelToken* cancel = nullptr; // none: never cancelled
    Progress* progress = nullptr;
};

struct RunResult {
    std::vector<Rope> outputs; // by output index
};

// The largest value a wired parameter can carry (a key, an IV, a needle)
inline constexpr uint64_t kMaxWiredParam = 1u << 20;

// Inputs by port id. A parameter that has a port is wired by giving a value under its id: the
// wire wins over the parameter's value.
using RunInputs = std::map<std::string, Rope>;

// Throws OpError (InputError, LimitError, Cancelled, EngineError)
RunResult runOp(Store& store, const OpSpec& spec, const RawParams& params, const RunInputs& inputs,
                const RunOptions& options = {});

// A seekable op's first output from `offset` on, computed without the prefix: a streaming op
// starts at its seek point; a whole op reads its window (n bytes) straight from its input
Rope runFrom(Store& store, const OpSpec& spec, const RawParams& params, const RunInputs& inputs,
             uint64_t offset, uint64_t n);

} // namespace bm

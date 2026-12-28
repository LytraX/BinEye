#pragma once
// Runs one op on values: parameters checked, wired parameters read, port constraints and limits
// enforced, the op driven by its shape. It's what the evaluator calls per node, and what
// the test runner drives with every way of cutting the input.
#include "op.h"

#include <functional>
#include <map>
#include <optional>
#include <string>
#include <vector>

namespace bineye::bitsmixer {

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
    // The inputs' types, by port: an output whose type follows an input's (typeOf)
    // follows these; absent, the port's own type
    std::map<std::string, VType> inputTypes;
    // A whole op run in steps of this many bytes (ENGINE.md "Slices"), as the web worker runs
    // it, `afterStep` called between them; 0: run() whole
    uint64_t stepBytes = 0;
    std::function<void()> afterStep;
    // A whole op's memory for its own work at most (OpContext::memoryLimit); 0: the host's
    uint64_t memoryLimit = 0;
    // What a whole op keeps for its later runs on this input; none: nothing is kept
    KeptValues* kept = nullptr;
    // The output made apart (PortSpec::apart) that this run makes; -1: the others
    int part = -1;
};

// An output's type for inputs of these types (typeOf) and these parameters (itemParam), when the
// node doesn't run per item (graph.h's Typing does that)
VType declaredOutputType(const OpSpec& spec, size_t output,
                         const std::map<std::string, VType>& inputs, const RawParams& params);

struct RunResult {
    std::vector<Rope> outputs; // by output index
    // An output's own error (OpContext::failOutput): its key and values, by index
    std::map<size_t, std::pair<std::string, std::vector<ErrorValue>>> failures;
};

// The largest value a wired parameter can carry (a key, an IV, a needle)
inline constexpr uint64_t kMaxWiredParam = 1u << 20;

// Inputs by port id. A parameter that has a port is wired by giving a value under its id: the
// wire wins over the parameter's value.
using RunInputs = std::map<std::string, Rope>;

// A node's own limits over its spec's defaults (bitsmixer-nodes.md 2.7, 2.10): each can be left
// at the default, set to a value (raised, or lowered), or set to "no limit". The memory budget is
// never one of them: it's the engine's own setting (StoreConfig).
struct LimitOverride {
    enum class Kind : uint8_t { Default, Value, None } kind = Kind::Default;
    double value = 0;
    static LimitOverride of(double v) { return {Kind::Value, v}; }
    static LimitOverride none() { return {Kind::None, 0}; }
    bool operator==(const LimitOverride& o) const { return kind == o.kind && value == o.value; }
};

struct NodeLimits {
    LimitOverride outputRatio;    // the output budget as a ratio to the input
    LimitOverride outputAbsolute; // the output budget in bytes
    LimitOverride maxInput;       // bytes
    LimitOverride timeMs;         // the run's time, in ms (no default in a spec: none)
    bool operator==(const NodeLimits& o) const {
        return outputRatio == o.outputRatio && outputAbsolute == o.outputAbsolute &&
               maxInput == o.maxInput && timeMs == o.timeMs;
    }
    bool operator!=(const NodeLimits& o) const { return !(*this == o); }
};

// The spec's defaults with a node's overrides applied
struct EffectiveLimits {
    double outputRatio = 0;      // 0: none
    int64_t outputAbsolute = -1; // -1: none
    int64_t maxInput = -1;       // -1: any size
    int64_t timeMs = -1;         // -1: none
};
EffectiveLimits effectiveLimits(const OpSpec& spec, const NodeLimits& node);

// What a run needs before the op starts: its parameters checked (wired ones read from their
// values), its inputs and their constraints checked, and its limits worked out
struct PreparedRun {
    ParamSet params;
    std::vector<Value> inputs;
    Limits limits;
};
// The output budget's limit is from the inputs' sizes; for a fused run of streaming ops, it passes
// the sizes it knows (an upstream output not finished yet is bounded by its own budget).
// A main input that arrives as a stream while the run goes (a fused run, evaluator.h): its size
// isn't known yet, only a bound for the output budget; its constraints and maxInput are checked by
// the caller once it ends
struct StreamedInput {
    int index = -1;
    uint64_t sizeBound = UINT64_MAX;
};
// `listParams`: the wired parameters that take a list whole (Typing::listParams); each one's
// list is kept for the op (ParamSet::wiredList), its field's value left as the node's own
PreparedRun prepareRun(const OpSpec& spec, const RawParams& params, const RunInputs& inputs,
                       const EffectiveLimits& limits, const StreamedInput& streamed = {},
                       const std::vector<std::string>& listParams = {});
// The output budget for inputs totalling `total` bytes
uint64_t outputBudget(const EffectiveLimits& limits, uint64_t total);
std::vector<ChunkSink> makeSinks(Store& store, const OpSpec& spec, const Limits& limits);

// Throws OpError (InputError, LimitError, Cancelled, EngineError)
RunResult runOp(Store& store, const OpSpec& spec, const RawParams& params, const RunInputs& inputs,
                const RunOptions& options = {});

// A seekable op's first output from `offset` on, computed without the prefix: a streaming op
// starts at its seek point; a whole op reads its window (n bytes) straight from its input, or
// declines it for this run (nullopt: the evaluator runs the value instead)
std::optional<Rope> runFrom(Store& store, const OpSpec& spec, const RawParams& params,
                            const RunInputs& inputs, uint64_t offset, uint64_t n);

// The size a seekable whole op's windows are cut to (WholeOp::windowSize, else the spec's
// outputSize of the main input; -1 when neither says)
int64_t wholeWindowSize(Store& store, const OpSpec& spec, const RawParams& params,
                        const RunInputs& inputs);

} // namespace bineye::bitsmixer

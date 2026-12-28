#pragma once
// The op interface (bitsmixer-nodes.md 3.4). One op is one class, made by the generated table's
// factory for its id; the table gives it its spec.
//
// - WholeOp is the default: run() sees its inputs whole, through the rope (random access, spilling
//   under the budget), and writes its outputs through ChunkSinks. That's safe for any size (17.4).
// - StreamingOp is an optimisation an op declares ("shape": "streaming"): its main input arrives
//   in pieces of any size, and its output must not depend on where the pieces are cut. The
//   generic chunk-boundary checks hold it to that.
// - An op never allocates its output itself, never opens a file, never reads the clock and never
//   starts a thread: it gets everything through its OpContext (the import check refuses the rest).
// - Errors are typed (errors.h): InputError with one of the op's own error ids, LimitError,
//   Cancelled. The message is an i18n key with values, never English.
#include "core/chunk_sink.h"
#include "core/value.h"
#include "params.h"

#include <atomic>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {

struct ByteSpan {
    const uint8_t* data = nullptr;
    size_t size = 0;
};

// Bytes done of a total, for the node's progress bar; read from another thread
class Progress {
public:
    void set(uint64_t done, uint64_t total) {
        total_.store(total, std::memory_order_relaxed);
        done_.store(done, std::memory_order_relaxed);
    }
    uint64_t done() const { return done_.load(std::memory_order_relaxed); }
    uint64_t total() const { return total_.load(std::memory_order_relaxed); }
    // An op that searches (Read QR): its total is no number of bytes, and beside it there may be
    // things to try, of which it reads number `at` (from 1) of `of` now. 0, 0: none
    struct Search {
        bool on = false;
        uint32_t at = 0, of = 0;
    };
    void setSearch(uint64_t done, uint64_t total, uint32_t at, uint32_t of) {
        set(done, total);
        tries_.store(uint64_t{at} << 32 | of, std::memory_order_relaxed);
        search_.store(true, std::memory_order_relaxed);
    }
    Search search() const {
        const uint64_t tries = tries_.load(std::memory_order_relaxed);
        return {search_.load(std::memory_order_relaxed), static_cast<uint32_t>(tries >> 32),
                static_cast<uint32_t>(tries)};
    }
    // An op that makes the frames of an animation: its total is their number, not a number of bytes
    void setFrames(uint64_t done, uint64_t total) {
        set(done, total);
        frames_.store(true, std::memory_order_relaxed);
    }
    bool frames() const { return frames_.load(std::memory_order_relaxed); }
    // From a whole op's step that returns false: the next step is one long call that nothing can
    // stop, so a host with one thread shows that the node runs before it goes on (ENGINE.md,
    // "Slices")
    void announceLong() { long_.store(true, std::memory_order_relaxed); }
    bool takeLong() { return long_.exchange(false, std::memory_order_relaxed); }

private:
    std::atomic<uint64_t> done_{0}, total_{0}, tries_{0};
    std::atomic<bool> long_{false}, search_{false}, frames_{false};
};

// Set from another thread; an op checks it per chunk (1 MiB: a cancel lands within milliseconds).
// It also carries the run's time limit: past its deadline, check() throws LimitError (limitTime).
// The clock is read in the engine (run.cpp), never in an op's own code.
class CancelToken {
public:
    explicit CancelToken(const CancelToken* parent = nullptr) : parent_(parent) {}
    void cancel() { flag_.store(true, std::memory_order_relaxed); }
    bool cancelled() const {
        return flag_.load(std::memory_order_relaxed) || (parent_ && parent_->cancelled());
    }
    // A time limit of `ms` from now (the node's "time" limit)
    void setDeadline(int64_t ms);
    void check() const {
        if (parent_) parent_->check();
        if (flag_.load(std::memory_order_relaxed)) throw Cancelled();
        if (limitMs_ >= 0) checkDeadline();
    }

private:
    void checkDeadline() const;
    const CancelToken* parent_;
    std::atomic<bool> flag_{false};
    int64_t limitMs_ = -1;
    int64_t deadlineNs_ = 0; // on the steady clock
};

// The effective limits of one run
struct Limits {
    uint64_t outputBudget = UINT64_MAX; // per output
    int64_t maxInput = -1;
    int64_t timeMs = -1;
};

// Values an op keeps for its later runs on the same main input, by a name of its own (Decode
// image's canvas after a frame, where the next frame starts). They're in the engine's cache: any of
// them can be gone, so a run gives the same without them. A run outside a graph has none.
class KeptValues {
public:
    virtual ~KeptValues() = default;
    virtual bool get(const std::string& name, Rope& out) = 0;
    virtual void put(const std::string& name, const Rope& value) = 0;
};

class OpContext {
public:
    // `store` and `outputTypes`: an op that writes a list keeps its index in a sink of
    // its own (listSink), and learns its outputs' types from the graph (Split's list of texts or of
    // bytes follows its input); without them, a list op can't run and the types are the spec's
    // `inputTypes`: each input's type in this run, for an op that reads text and bytes
    // differently (the regex ops); without them, the ports' own types
    OpContext(const OpSpec& spec, const ParamSet& params, std::vector<Value>& inputs,
              std::vector<ChunkSink>& outputs, Progress& progress, const CancelToken& cancel,
              const Limits& limits, Store* store = nullptr, std::vector<VType> outputTypes = {},
              std::vector<ValueType> inputTypes = {})
        : spec(spec),
          params(params),
          progress(progress),
          cancel(cancel),
          limits(limits),
          inputs_(inputs),
          outputs_(outputs),
          store_(store),
          outputTypes_(std::move(outputTypes)),
          inputTypes_(std::move(inputTypes)) {}

    const OpSpec& spec;
    const ParamSet& params; // checked against the spec; the op reads its typed struct from it
    Progress& progress;
    const CancelToken& cancel;
    const Limits limits;
    KeptValues* kept = nullptr;

    // The inputs and outputs, by their index in op.json (the generated header names them)
    const Value& input(size_t index = 0) const { return inputs_.at(index); }
    ChunkSink& out(size_t index = 0) { return outputs_.at(index); }
    void checkCancel() const { cancel.check(); }
    void checkInputSources() const {
        for (const auto& input : inputs_) input.rope().checkSources();
    }
    // The store, for a list's index (list::Builder); throws when the run has none
    Store& store() const;
    // The memory the op may still take for its own work (arrays, tables), in bytes: an op that
    // needs more than this refuses with its own words rather than fail to allocate
    uint64_t memoryAvailable() const;
    // At most this for memoryAvailable (a test's small memory); UINT64_MAX: what the host gives
    uint64_t memoryLimit = UINT64_MAX;
    // One output's own error: that output fails with it, the others keep their values
    // (Query's Values when an item doesn't fit its type: its matches and count stay)
    struct OutputFailure {
        bool failed = false;
        std::string key;
        std::vector<ErrorValue> values;
    };
    void failOutput(size_t index, const OpError& e) {
        if (!wants(index)) return;
        if (outputFailures_.size() <= index) outputFailures_.resize(index + 1);
        outputFailures_[index] = {true, e.key(spec.id), e.values()};
    }
    const OutputFailure* outputFailure(size_t index) const {
        return index < outputFailures_.size() && outputFailures_[index].failed
                   ? &outputFailures_[index]
                   : nullptr;
    }
    bool hasOutputFailure() const { return !outputFailures_.empty(); }
    // Whether this run makes the output: not one that a run per item leaves out, and of an output
    // made apart (PortSpec::apart) and the others only one or the others. What's written to
    // one it doesn't make goes nowhere, so an op asks only to spare itself the work
    bool wants(size_t index) const { return index >= absent_.size() || !absent_[index]; }
    void setAbsent(std::vector<bool> absent) {
        absent_ = std::move(absent);
        for (size_t i = 0; i < absent_.size() && i < outputs_.size(); ++i)
            if (absent_[i]) outputs_[i].setWholeBudget(0, true);
    }
    // An output's type in this run: a list's item type follows the graph
    VType outputType(size_t index) const;
    // An input's type in this run: text or bytes into a port that takes both
    ValueType inputType(size_t index) const;

private:
    std::vector<Value>& inputs_;
    std::vector<ChunkSink>& outputs_;
    Store* store_;
    std::vector<VType> outputTypes_;
    std::vector<ValueType> inputTypes_;
    std::vector<OutputFailure> outputFailures_;
    std::vector<bool> absent_;
};

// Where a seekable streaming op starts, for a window at an output offset: the input offset to feed
// from, and how many output bytes to drop before the window starts
struct SeekPoint {
    uint64_t input = 0;
    uint64_t skip = 0;
};

class Op {
public:
    virtual ~Op() = default;
};

template <class Work>
void withSourceCache(OpContext& ctx, Work work) {
    SourceChunkWalk walk(SourceChunkWalk::Use::WholeStep);
    SourceChunkWalk::Scope scope(walk);
    try {
        work();
    } catch (const OpError& error) {
        if (ctx.cancel.cancelled()) throw Cancelled();
        if (error.kind() != OpError::Kind::Cancelled) {
            if (!scope.checksAtStageEnd()) walk.checkReads();
            // A source can change after its last chunk left the walk.
            ctx.checkInputSources();
        }
        throw;
    }
    if (ctx.cancel.cancelled()) throw Cancelled();
    if (!scope.checksAtStageEnd()) walk.checkReads();
    if (ctx.hasOutputFailure()) ctx.checkInputSources();
}

class WholeOp : public Op {
public:
    virtual void run(OpContext& ctx) = 0;
    // The run in steps (ENGINE.md, "Slices"): the evaluator calls step() until it returns true,
    // each time with a budget of about `bytes` of work, and may run other jobs in between. On the
    // web one thread does everything, and a window request or a cancel gets in only between
    // steps, so a step stays short (about 10 ms at 1 MiB chunks). The op keeps its own position
    // between calls. The default is one step: run() whole. An op that can run long on a large
    // input (a pass over all of it) overrides this.
    virtual bool step(OpContext& ctx, uint64_t bytes) {
        (void)bytes;
        run(ctx);
        return true;
    }
    bool stepWithSourceCache(OpContext& ctx, uint64_t bytes) {
        bool done;
        withSourceCache(ctx, [&] { done = step(ctx, bytes); });
        return done;
    }
    // A seekable whole op ("seekable": true) reads a window of its first output straight from its
    // input, with no pass; false if it can't for this run
    virtual bool readWindow(OpContext& ctx, uint64_t offset, size_t n, uint8_t* dst) {
        (void)ctx, (void)offset, (void)n, (void)dst;
        return false;
    }
    // A seekable whole op's first output size for this run, when its spec's outputSize isn't
    // exact for it or it has no input to work it out from (Slice, Concat, a generator); -1: the
    // spec's outputSize of the main input. A window is cut to it.
    virtual int64_t windowSize(OpContext& ctx) {
        (void)ctx;
        return -1;
    }
};

class StreamingOp : public Op {
public:
    virtual void begin(OpContext& ctx) = 0;
    virtual void push(OpContext& ctx, ByteSpan piece) = 0; // any piece boundaries
    virtual void end(OpContext& ctx) = 0;

    // Seekable streaming ops ("seekable": true): where to start for an output offset, and a begin()
    // that starts there instead of at 0 (it may read the input around that offset)
    virtual SeekPoint seek(OpContext& ctx, uint64_t outputOffset) {
        (void)ctx;
        return SeekPoint{0, outputOffset};
    }
    virtual void beginAt(OpContext& ctx, uint64_t inputOffset) {
        (void)inputOffset;
        begin(ctx);
    }

    // A push bounded by its output (ENGINE.md "Slices"): an op whose output can be far
    // larger than its input (a decompressor: a few KB can make gigabytes) stops once it has
    // written about `room` bytes, and returns how much of the piece it took. What it didn't take
    // comes back in a later slice; output it still owes for input it has taken is owes(), and
    // the evaluator calls pushSome with an empty piece for it. push() stays the whole piece's
    // (the runner, a lifted item, a seek). The default is push() whole.
    virtual size_t pushSome(OpContext& ctx, ByteSpan piece, uint64_t room) {
        (void)room;
        push(ctx, piece);
        return piece.size;
    }
    virtual bool owes() const { return false; }
};

} // namespace bineye::bitsmixer

// An op's factory, for the generated table: BM_OP(encode_base64_decode, Base64Decode) in the op's
// .cpp, where the first name is the op's namespace in the generated header
#define BM_OP(ns, Class)                                                        \
    std::unique_ptr<bineye::bitsmixer::Op> bineye::bitsmixer::ops::ns::make() { \
        return std::make_unique<Class>();                                       \
    }

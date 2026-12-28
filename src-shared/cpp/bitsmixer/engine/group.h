#pragma once
// A chain's group job (bitsmixer-chains.md 3.1 to 3.3): an instance that runs per item or repeats
// isn't inlined; its definition is compiled into a program, and the job runs the program once per
// item (or per pass), its inner nodes one after another inside the job's own slices.
//
// - The program (GroupProgram) is the definition expanded as a sheet would be (chain.h: inlined
//   instances inside it by their paths, nested group nodes kept), its steps in their wires' order,
//   each with the step the evaluator has for its kind: an op run whole or streamed, an op run per
//   item on a list inside the item, a nested group node run per item or per pass, and repeat on
//   either. Only the steps the outputs need run.
// - An item's values live while its run does: only the item's outputs are kept (the job writes
//   them into its output lists), and they're cached as the job's value. A request on an inner node
//   names its item or pass, and runs that one item with its values kept (GroupRunner's `keep`).
// - The recipe (recipeKey): the definition's engine form with the item's inputs as placeholders,
//   the instance's promoted values and its single inputs' keys put in. An item's key is the
//   recipe's with the item's bytes (bitsmixer-nodes.md 2.6), so an edit that leaves the form as
//   it was keeps each item's value, and a list with one item changed runs that item alone.
// - A failure names the inner node by its path ("n5/dec"), with the op's error and values; the
//   job adds the item's number (item, items) or the pass.
#include "engine/cache.h"
#include "engine/chain.h"
#include "engine/graph.h"
#include "engine/list.h"
#include "engine/run.h"

#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace bineye::bitsmixer {

// An inner node's failure: the error and its values, and the node by its path
struct GroupFailure {
    std::string key;
    std::vector<ErrorValue> values;
    NodeId node;
    bool closed = false; // a read of a source its host had let go of (SourceReadError)
};

// Whether a pass that failed with this key ends Repeat's `fails` on the pass before: the op refused
// what it was given. Bytes that couldn't be read say nothing about that
inline bool endsRepeat(const std::string& key) {
    return key != "engine.errors.ioError";
}

struct GroupProgram {
    // A value the steps read: one of the instance's ports (an item's, or a single input's), a
    // constant (an inner input, a Chain input's default), a step's output, nothing (an unwired
    // port), or a node that gives no value, with why
    struct Slot {
        enum class Kind : uint8_t { Port, Const, Out, None, Fail } kind = Kind::None;
        std::string port;                            // Port
        std::shared_ptr<const InputValue> value;     // Const
        size_t step = 0, out = 0;                    // Out
        std::shared_ptr<const GroupFailure> failure; // Fail
        // Fail: no run gives it a value, as what makes it reads a port with nothing in it or is
        // refused
        bool empty = false;
    };
    struct Step {
        enum class Kind : uint8_t { Op, Group } kind = Kind::Op;
        NodeId path; // the inner node's path ("n5/dec", "n5/n3/rev")
        // Its inputs and wired parameters (Op), or its ports (Group), by id: the slot each reads,
        // -1 when nothing is wired
        std::vector<std::pair<std::string, int>> ins;
        std::vector<int> outs; // the slot of each output
        // The outputs it doesn't make: an op's that is made apart (PortSpec::apart), or `part`'s
        // others, and those that a run per item leaves out. Empty: it makes them all
        std::vector<bool> absent;
        int part = -1; // the output it makes apart
        bool makes(size_t o) const { return o >= absent.size() || !absent[o]; }
        // An op
        const OpSpec* spec = nullptr;
        RawParams params;
        EffectiveLimits limits;
        int mainIndex = -1;
        std::vector<VType> outTypes; // one run's (an item's, when it runs per item)
        std::vector<ValueType> inTypes;
        // The wired parameters that take a list whole (Typing::listParams)
        std::vector<std::string> listParams;
        // Run per item on a list inside the item: its lifted ports, its outputs' item types
        bool lifted = false;
        std::vector<std::string> liftedPorts;
        std::vector<ValueType> outItems;
        bool skip = false; // Items that don't fit: Skip
        // Repeat: the mode, and the pair as indices into `ins` and `outs`
        std::optional<RepeatMode> repeat;
        int pairIn = -1, pairOut = -1;
        bool textRule = false, repeatList = false;
        // A nested group node: its program
        std::shared_ptr<const GroupProgram> sub;
        // Its outputs are the definition's, in their order, and nothing else reads them: a job
        // run per item has the op write each item's results straight into its output lists
        bool writesOutputs = false;
    };

    std::string chain; // the definition's name
    NodeId path;       // the instance's path id
    std::vector<Slot> slots;
    std::map<NodeId, std::vector<std::pair<std::string, int>>> probeOutputs;
    std::map<NodeId, std::shared_ptr<const GroupFailure>> refusals;
    std::map<NodeId, std::string> stoppedOps; // the ops with no step, as they can't run: their ids
    std::vector<Step> steps;                  // in their wires' order
    // The definition's outputs, in its order: the port and the slot it gives. An `empty` one fails
    // alone: the run is the other outputs'
    std::vector<std::pair<std::string, int>> outputs;
    // The instance's ports the program reads (Chain inputs and wired promoted parameters), and
    // which of them run per item (a list into a single-value port)
    std::vector<std::string> ports;
    std::vector<std::string> liftedPorts;
    std::vector<VType> outTypes; // the instance's outputs' types (lists when it runs per item)
    // The pair (Repeat, Bypass): a Chain input's port and an output's index
    std::string pairFrom;
    int pairTo = -1;
    // A repeating instance's pair input is always a port (each pass gives it the pass before's
    // output); pass 1 takes this default when nothing is wired there
    std::shared_ptr<const InputValue> pairDefault;
    EffectiveLimits limits; // the instance's: its time over the whole job, its output budget

    // The step of an inner node by its path, or null; `sub` gets the nested program it's in
    const Step* step(const NodeId& path) const;
    // Why this output (an inner node's, for probeEmpty) gives no value in any run, or null
    const GroupFailure* emptyOutput(size_t output) const;
    const GroupFailure* probeEmpty(const NodeId& path, size_t port) const;
    std::optional<size_t> probePort(const NodeId& path, const std::string& port) const;
    // An inner node's op id by its path (nested programs too), or ""
    std::string opOf(const NodeId& path) const;
};

// The program of group node `id` in graph `around` (the expanded graph, or a program's own for a
// nested one), whose wires say which of its ports are given and their types; `chains` are the
// document's definitions; `path` is the node's path id; `empty` are the ports whose wire's source
// gives no value (those the node says itself, Node::noValue, are added): neither a port's default
// nor the value typed on a promoted parameter stands in for them
std::shared_ptr<const GroupProgram> compileGroup(const Graph& around, const NodeId& id,
                                                 const ChainMap& chains, const NodeId& path,
                                                 std::set<std::string> empty = {});

// The recipe: the steps' keys from the ports' keys (a lifted port's placeholder, or a single
// input's value key), down to the outputs'. Equal programs on equal inputs share it.
ValueKey recipeKey(const GroupProgram& p, ChunkHashAlgo algo,
                   const std::map<std::string, ValueKey>& portKeys);
// Per-address recipes include the branches a probe can read, including nested values.
using ProbeRecipes = std::map<NodeId, std::vector<ValueKey>>;
void probeRecipes(const GroupProgram& p, ChunkHashAlgo algo,
                  const std::map<std::string, ValueKey>& portKeys, ProbeRecipes& recipes);

// A lifted port's key in the recipe: "an item of this port"
ValueKey itemPlaceholder(const std::string& port);

// Writes a value into a list's payload as one item: a short one copied (a list of many short items
// stays a few chunks), a long one shared
void appendListItem(ChunkSink& sink, const Rope& v);

// Repeat's rules on values (ENGINE.md, "Repeat"): readable text (the text rule), equal bytes
// (`same`), and the same on a list's items
bool readableText(const Rope& v);
bool sameBytes(const Rope& a, const Rope& b);
bool readableItems(const Rope& v);
bool sameItems(const Rope& a, const Rope& b);
// Repeat's `same`: a pass's value is its input's. `oneInput`: pass 1 ran per item for a list on
// another port, on a single main input, so every item it gave is compared with that.
bool samePass(const Rope& before, const Rope& after, bool list, bool oneInput);
// The ports that a repeat's pass after the first reads per item: those of the first, with the pair
// input, which then has the list that the pass before gave
void pairList(std::vector<std::string>& lists, const std::string& pairPort);

// The inner node's output that a request reads
struct GroupProbe {
    NodeId node;
    size_t port = 0;
};

// One run of a program on its ports' values (an item's, or a pass's), in steps of about a slice's
// bytes. Throws Cancelled on a cancel, LimitError at the time limit; an inner node's failure is
// its result, not thrown.
class GroupRunner {
public:
    // `keep`: every step runs and its values are kept (a request on an inner node, this one), not
    // only the ones the outputs need. A step that makes an output apart still runs only for who
    // reads it
    GroupRunner(Store& store, std::shared_ptr<const GroupProgram> program,
                std::map<std::string, Rope> ports, const CancelToken& cancel,
                std::shared_ptr<const GroupProbe> keep = nullptr);
    ~GroupRunner();
    GroupRunner(const GroupRunner&) = delete;
    GroupRunner& operator=(const GroupRunner&) = delete;

    // The job's output lists, before the first advance: the step whose outputs are the
    // definition's (Step::writesOutputs) writes its results there without a copy. Bounded outputs
    // are staged per item so their whole size, including the list index and trailer, can be
    // checked.
    void writeOutputsTo(std::vector<ChunkSink>* sinks);
    // Keep only the values and failures when the work and its cancellation token are released.
    void retainValues();
    // Once done: an output written into its list (writeOutputsTo), as its range there
    bool written(size_t output, uint64_t& at, uint64_t& length) const;

    // About `room` bytes of work (at least one step of progress); adds what it took to `spent`.
    // True once the run is done.
    bool advance(uint64_t room, uint64_t& spent);

    // Once done: each output's value, or its failure (the first output that failed is the run's;
    // an `empty` one has neither)
    const std::vector<Rope>& outputs() const { return outputs_; }
    const std::shared_ptr<const GroupFailure>& failure() const { return failure_; }
    // With `keep`: an inner node's output by its path, or its failure; false when the run doesn't
    // have it (a node it didn't reach)
    bool value(const NodeId& path, size_t port, Rope& out,
               std::shared_ptr<const GroupFailure>& failed) const;
    // The inner node running now, by its path ("" between steps)
    const NodeId& at() const { return at_; }

    struct Work;
    struct State;

private:
    std::unique_ptr<Work> makeWork(const GroupProgram::Step& st, RunInputs given);

    Store& store_;
    std::shared_ptr<const GroupProgram> program_;
    const CancelToken* cancel_;
    std::shared_ptr<const GroupProbe> keep_;
    std::unique_ptr<State> state_;
    std::vector<Rope> outputs_;
    std::shared_ptr<const GroupFailure> failure_;
    NodeId at_;
    std::vector<ChunkSink>* lists_ = nullptr;
    // Each output's range in its list, when its step wrote it there
    std::vector<std::pair<uint64_t, uint64_t>> ranges_;
    std::vector<char> inLists_;
};

} // namespace bineye::bitsmixer

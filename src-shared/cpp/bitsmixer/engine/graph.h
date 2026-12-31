#pragma once
#include "engine/format_memo.h"
// The graph the evaluator runs (evaluator.h): nodes and wires, given by the host through this API.
// The tests load it from a JSON form (tests/graph_json.cpp).
//
// - An op node is stored as in bitsmixer-nodes.md 2.2: an op id and version, its parameters, its
//   bypass flag and its own limits. An id the build doesn't know, or a newer opVersion, loads as
//   an opaque node (D7): kept and written back unchanged by the host, giving no value.
// - An input node holds a value the host gives: bytes in memory, a local file read through the
//   store (14.5.2), or any ChunkSource.
// - A converter chip on a wire (1.2) is, to the engine, an ordinary op node marked `chip`: it
//   can't be bypassed.
// - A wire goes from an output port to an input port, or to a parameter that has a port (3.2): a
//   wired parameter wins over its value.
//
// Checked on load and on every edit (OpError with an engine.errors.graph* key, the graph
// unchanged): a cycle, port types that don't match exactly (the UI inserts the chips, so the
// engine never converts), an unknown node or port, two wires into one port, a bypassed chip, and
// the setBypass edit on a node that can't be bypassed. A graph that comes bypassing such a node (a
// document's, by a hand edit or a later spec) loads: the node gives no value, failing
// with bypassNoPair, so the host can offer to turn it on. Repeat has the same rules:
// a repeating chip is refused, setRepeat on an op that can't repeat is refused, and a graph that
// comes repeating such an op loads, the node failing with repeatNoPair. Port constraints (1.4) are
// checked by the evaluator: before running when the size is known, at run time otherwise.
//
// Chains (bitsmixer-chains.md 3): the graph holds definitions by name (the page's hash, opaque
// here), and `chain` nodes that use one. A definition's nodes are ops, inputs, chain inputs (one
// per input port) and other chains; its outputs name their inner sources. The graph checks an
// instance at its interface, as an op at its ports: its ports' types come from its definition.
// The evaluator runs the graph expanded (chain.h), each instance's inner nodes under path ids.
#include "op_spec.h"
#include "params.h"
#include "core/rope.h"
#include "run.h"

#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace bineye::bitsmixer {

using NodeId = std::string;

struct ChainFailure;

// An input's value, as the host gives it. Its key is its identity in the cache: the structural
// key of bytes in memory, or the host's identity for a source (a file's path and change stamp):
// hashing a 2 GB file before its first preview would miss 14.5.2's targets.
struct InputValue {
    Rope rope;
    ValueKey key;
    VType type; // bytes, text, or (the tests') a list
    bool pending = false;
    // The host has no value for it, and why: what reads it fails with this
    std::shared_ptr<const ChainFailure> failure;
    std::shared_ptr<FormatMemo> formats = std::make_shared<FormatMemo>();
    // A source's identity as it was given (source()): the cache drops what was worked out from it
    // once the source is gone (ValuePool::dropSource). Empty for bytes in memory
    std::string origin;

    static std::shared_ptr<const InputValue> bytes(Store& store, const uint8_t* p, size_t n,
                                                   VType type = ValueType::Bytes);
    // A value already in the store (a list the tests build), keyed by its content
    static std::shared_ptr<const InputValue> ofRope(const Rope& r, VType type);
    // A local file, read through the store; nullptr if it can't be opened. `stamp` is the host's
    // change marker (its file's change detection), part of the key.
    static std::shared_ptr<const InputValue> file(Store& store, const std::string& path,
                                                  const std::string& stamp);
    // Any source, under an identity the caller vouches for
    static std::shared_ptr<const InputValue> source(Store& store,
                                                    std::shared_ptr<const ChunkSource> src,
                                                    const std::string& identity,
                                                    VType type = ValueType::Bytes);
};

// Repeat (bitsmixer-nodes.md 2.7): a node's mode, like bypass. Its op runs again on its
// own output, the repeat pair's output feeding the pair's input; the other inputs and the
// parameters are the same on every pass.
struct RepeatMode {
    enum class Until : uint8_t {
        Fails, // until a pass gives an error: the last good pass is kept
        Same,  // until a pass's output equals its input
        Count, // exactly `max` passes
    } until = Until::Fails;
    uint64_t max = 64; // the pass limit; reaching it under fails or same is a limit
    bool text = false; // also stop before a pass whose output isn't readable text
    uint64_t pass = 0; // the pass the node gives: 0 for the last, else a number from 1
    // The largest pass kept, in bytes; 0: the default, the larger of 64 MiB and
    // 4 times pass 1's input. A pass past it ends the run on the pass before, cut at `passSize`
    uint64_t maxSize = 0;
    bool operator==(const RepeatMode& o) const {
        return until == o.until && max == o.max && text == o.text && pass == o.pass &&
               maxSize == o.maxSize;
    }
};
inline constexpr uint64_t kRepeatMaxPasses = 1000000;       // the largest `max` a graph may ask for
inline constexpr uint64_t kRepeatDefaultSize = 64ull << 20; // the size limit's floor
inline constexpr uint64_t kRepeatSizeLimit = 1ull << 50;    // the largest `maxSize` a graph may ask
const char* repeatUntilName(RepeatMode::Until u);

struct ChainDef;

// Why a chain instance gives no value (chain.h): an error and its values
struct ChainFailure {
    ErrorId error;
    std::vector<ErrorValue> values;

    // Its values capped as an OpError's are (errors.h), however it is made
    ChainFailure(ErrorId e, std::vector<ErrorValue> v)
        : error(e), values(cappedErrorValues(std::move(v))) {}
};

struct PortRef {
    NodeId node;
    std::string port; // an output port; on a wire's end, an input port or a parameter's id
    bool operator==(const PortRef& o) const { return node == o.node && port == o.port; }
    bool operator<(const PortRef& o) const {
        return node < o.node || (node == o.node && port < o.port);
    }
};

struct Node {
    // Op and Input on a sheet; ChainInput only inside a definition; Chain: an instance
    enum class Kind : uint8_t { Op, Input, ChainInput, Chain };
    NodeId id;
    Kind kind = Kind::Op;

    // An op node
    std::string op;
    int opVersion = 1;
    RawParams params;
    bool bypass = false;
    std::optional<RepeatMode> repeat; // repeat; bypass wins
    NodeLimits limits;
    bool chip = false; // a converter chip on a wire (1.2)
    // The ports and parameters a wire comes into whose source gives no value and isn't in the
    // graph: the node fails with inputMissing, never runs with a default or its own parameter
    std::vector<std::string> noValue;

    // An input node; a chain input's default (null: none, and the port must be wired)
    std::shared_ptr<const InputValue> value;
    // An input that is a secret: what is made with it is covered (cover.h)
    bool secret = false;

    // A chain input: its port's id on the instance, and its declared type
    std::string port;
    VType valueType;
    std::optional<PortRef> defaultFrom;

    // A chain instance: its definition's name in the graph's chains. `params` hold its promoted
    // parameters' values by their ids; bypass, repeat and limits are the instance's.
    std::string chain;

    // Set when the node joins a graph: the op's spec, or null for an opaque node and an input;
    // an instance's definition, or null when the graph has none of that name
    const OpSpec* spec = nullptr;
    std::shared_ptr<const ChainDef> def;
    // Why the node gives no value whatever comes into it, so that what reads it fails with the
    // reason: said by the host (`refused` in the graph's form), or in an expanded graph an
    // instance's
    std::shared_ptr<const ChainFailure> failure;
    // In an expanded graph only: a port whose list runs an instance per item. A list that never
    // comes has no wire there to tell it by
    std::string liftedPort;
    bool opaque() const { return kind == Kind::Op && spec == nullptr; }
    // The first of `noValue` that stops the node, or null: an absentWhenFailed input does not
    const std::string* stoppedBy() const;
};

struct Wire {
    PortRef from, to;
};

// A definition's output port: its inner source and its declared type
struct ChainOutput {
    std::string port;
    PortRef from; // empty node when the output is unwired
    VType valueType;
};

// A promoted parameter (bitsmixer-chains.md 1.2): the instance's value is written into each
// target, an inner op's parameter. Wirable when every target's parameter has a port: a wire into
// it is then a wire into each target's port, of `portType`.
struct ChainParam {
    std::string id;
    std::vector<PortRef> targets; // node, parameter
    bool wirable = false;
    ValueType portType = ValueType::Bytes;
};

// A chain's definition, as the graph form gives it (3.7). `id` is the chain's own id when the
// form names it (a cycle is a chain inside itself by id, at any version), else its name.
struct ChainDef {
    std::string id;
    std::optional<ChainFailure> failure;
    // One refused for the chains it uses, as it was written: judged again when those change
    std::shared_ptr<const ChainDef> written;
    std::map<NodeId, Node> nodes;
    std::vector<Wire> wires;
    std::vector<ChainOutput> outputs;
    std::vector<ChainParam> params;
    // Bypass's and repeat's pair: a Chain input's port and a Chain output's, given or inferred
    // (one input and one output of the same type); empty when there's none
    std::string pairFrom, pairTo;
    std::map<std::string, NodeId> inputPorts; // the Chain inputs by port (finishChain, chain.h)

    // The chain input node of a port, or null
    const Node* inputNode(const std::string& port) const;
    const ChainOutput* output(const std::string& port) const;
    const ChainParam* param(const std::string& name) const;
};
using ChainMap = std::map<std::string, std::shared_ptr<const ChainDef>>;

// The largest expanded graph, in engine nodes, and the deepest nesting, counted from the sheet
inline constexpr uint64_t kChainMaxNodes = 10000;
inline constexpr int kChainMaxDepth = 16;

// "bytes", "text", "number", "bool", "record", "list<text>": nullopt for anything else
std::optional<VType> parseVType(const std::string& name);

// How an op node's values flow (bitsmixer-lists.md 2.1): which of its ports get a
// `list<T>` they run per item, and the types its outputs give. A port that takes a single value
// and gets a list of its type is lifted: the op runs once per item and every output gives a list.
// Not ok (with the error) when a wire carries a type its port doesn't take, or when no output of
// the run per item can be in a list.
struct Typing {
    bool ok = true;
    const ErrorId* error = nullptr;
    std::vector<ErrorValue> values;
    bool lifted = false;
    std::vector<std::string> liftedPorts; // inputs and wired parameters, by id
    std::vector<VType> outputs;           // by output index
    // Of a run per item, the outputs that no list can hold (a list or a record for each item), by
    // output index: why, or null for one that has a value. Empty when there is none of them
    std::vector<const ErrorId*> leftOut;
    const ErrorId* leftOutAt(size_t output) const {
        return output < leftOut.size() ? leftOut[output] : nullptr;
    }
    // Each input's type in one run: what's wired (an item's when it runs per item), or
    // the port's own when nothing is; by input index
    std::vector<ValueType> inputs;
    // The wired parameters that take a list whole (their port accepts `list`) and get one
    std::vector<std::string> listParams;
};

// An input node's one output port
inline constexpr const char* kInputPort = "out";

// One edit (14.3)
struct Edit {
    enum class Kind : uint8_t {
        SetParam,   // node, param, value
        ResetParam, // node, param: back to its default
        Connect,    // wire
        Disconnect, // wire.to
        AddNode,    // node (and wires, connected with it)
        RemoveNode, // node id: its wires go with it
        SetBypass,  // node, flag
        SetLimits,  // node, limits
        SetInput,   // node, value: an input's new value
        SetRepeat,  // node, repeat (none: off)
        SetChain,   // chainName, chainDef: adds a definition, or replaces one
        DropChain,  // chainName
        // node, chainName, wires: an instance's new definition, and the wires it keeps
        SetNodeChain,
    } kind = Kind::SetParam;
    NodeId nodeId;
    std::string param;
    RawParam value;
    Wire wire;
    Node node;
    std::vector<Wire> wires;
    bool flag = false;
    NodeLimits limits;
    std::shared_ptr<const InputValue> input;
    std::optional<RepeatMode> repeat;
    std::string chainName;
    std::shared_ptr<const ChainDef> chainDef;
};

class Graph {
public:
    // Adds a node; throws graphDuplicateNode. Resolves its spec (opaque when unknown).
    void addNode(Node node);
    // Adds a wire; throws graphUnknownNode, graphUnknownPort, graphPortTaken, graphTypeMismatch,
    // graphCycle
    void connect(const Wire& wire);
    // Checks that no chip is bypassed, and that the wires hold (after a whole load)
    void validate() const;

    // Applies edits in order to one copy, which is checked once, after the last: the result, or
    // OpError with the graph unchanged. What they need of each other (a node a wire goes to, a free
    // port) is asked as each is applied; loops and types only of the end
    Graph applied(const std::vector<Edit>& edits) const;
    Graph applied(const Edit& edit) const { return applied(std::vector<Edit>{edit}); }

    // Adds or replaces a definition, checked (checkChain), with every definition that uses it
    // and every instance's wires; the instances that name it take it
    void setChain(const std::string& name, std::shared_ptr<const ChainDef> def);
    // Installs the definitions of a new graph and records each refused body individually.
    void loadChains(ChainMap chains);
    const ChainMap& chains() const { return chains_; }
    const ChainDef* chain(const std::string& name) const;
    // A definition's own checks (OpError when refused): its nodes and wires as a graph of their
    // own, its chain inputs giving their declared types; its outputs, promoted parameters and
    // pair. Nested instances are checked at their interface, by this graph's definitions.
    void checkChain(const ChainDef& def) const;
    // A definition's nodes and wires as a graph of their own (trusted: checked when it joined),
    // each Chain input a node of its declared type: its inner nodes' types, independent of where
    // it's used
    Graph chainBody(const ChainDef& def) const;
    // Takes these definitions as they are, unchecked (a graph made from checked pieces)
    void useChains(const ChainMap& chains);
    // Connects wires sources first: a wire's types are checked against what its source gives
    // once the source's own inputs are wired (a node run per item gives a list only then)
    void connectAll(const std::vector<Wire>& wires);
    // The same for a graph as its document has it: a wire whose type its port doesn't take is kept,
    // and only the node it goes into fails
    void loadWires(const std::vector<Wire>& wires);
    // Trusted additions for an expanded graph (chain.h), made of pieces checked already
    void addExpanded(Node node);
    void wireExpanded(const Wire& wire);
    // A wire into this port or parameter has a source that gives no value (Node::noValue)
    void stopExpanded(const PortRef& to);

    const Node* node(const NodeId& id) const;
    const std::map<NodeId, Node>& nodes() const { return nodes_; }
    const std::vector<Wire>& wires() const { return wires_; }
    // The wire into a port or a parameter, or null
    const Wire* wireInto(const NodeId& node, const std::string& port) const;
    // The wires into a node's ports and parameters
    std::vector<const Wire*> wiresInto(const NodeId& node) const;
    // The wires out of a node's output port
    std::vector<const Wire*> readers(const NodeId& node, const std::string& port) const;
    size_t readerCount(const NodeId& node, const std::string& port) const;

    // The type an output port gives (a list when its node runs per item); nullopt for
    // an opaque node's port, or for an output whose node's types don't hold
    std::optional<VType> outputType(const Node& n, const std::string& port) const;
    // The type wired into a port or a wired parameter; nullopt when nothing (known) is wired
    std::optional<VType> inputType(const NodeId& node, const std::string& port) const;
    // An op node's flow of types. Memoised until the graph changes.
    const Typing& typing(const Node& n) const;
    // Why this output of a node run per item has no value (Typing::leftOut), or null; and the
    // values of that error
    const ErrorId* leftOut(const Node& n, const std::string& port) const;
    static std::vector<ErrorValue> leftOutValues(const Node& n);
    // The nodes and every node after them: their types hold, else graphError with the first one's
    // error (a wire made, an input's type changed)
    void checkTypesFrom(std::vector<NodeId> nodes) const;

private:
    // A bypassed chip is refused; so is a bypass without a pair when `strict` (the setBypass edit)
    void checkBypass(const Node& n, bool strict) const;
    // The same for repeat: a repeating chip is refused; so is setRepeat on for an op
    // that can't repeat when `strict`, and `until: fails` on an op that never fails.
    // Loaded, such a node fails with repeatNoPair or repeatNeverFails.
    void checkRepeat(const Node& n, bool strict) const;
    void checkEnds(const Wire& w) const;                      // the nodes and ports exist
    void checkWire(const Wire& w) const;                      // checkEnds, and the types hold
    void checkLoops(const std::vector<Wire>& made) const;     // none of these wires closes one
    void checkChains(const std::set<std::string>& set) const; // these, and what uses them
    bool reaches(const NodeId& from, const NodeId& to) const; // a path from -> ... -> to
    void place(const Wire& w); // adds it between ends that exist, into a free port
    // What edits left to check at their end
    struct Unchecked {
        std::vector<Wire> wires;
        std::vector<NodeId> nodes; // from here on
        std::set<std::string> chains;
        bool judge = false;                 // a chain was set or dropped
        std::set<NodeId> repeats, bypasses; // the nodes an edit set one of
    };
    void apply(const Edit& edit, Unchecked& left);
    void putChain(const std::string& name, std::shared_ptr<const ChainDef> def, Unchecked& left);
    // The definitions, those refused as they were written: what a load judges them by
    Graph chainsAsWritten() const;
    std::shared_ptr<const ChainDef> judged(std::shared_ptr<const ChainDef> def) const;
    void judgeRefused(Unchecked& left);
    void check(const Unchecked& left) const;
    void disconnect(const PortRef& to);
    void removeNode(const NodeId& id);

    struct Output {
        const Node* node;
        const std::string* port;
    };
    // The wire whose value a bypassed node passes on at this output, or null
    const Wire* passedOn(const Node& n, const std::string& port) const;
    // An output, the one it passes on when its node is bypassed, and so on to the one that makes it
    std::vector<Output> passedFrom(const Node& n, const std::string& port) const;
    // An output's type by its node's own types, where nothing with a type is passed on
    std::optional<VType> ownOutputType(const Node& n, const std::string& port) const;
    Typing computeTyping(const Node& n, int depth) const;
    // An instance's types at its interface: its ports' from its definition
    Typing chainTyping(const Node& n) const;
    // The edits' own rules for an instance, each for what its edit set: both need the definition's
    // pair (chainRepeat, chainBypass), and repeating until it fails an inner op some inputs fail
    // (repeatNeverFails). An instance loaded or added against them is kept and gives no value.
    void checkInstanceRepeat(const Node& n) const;
    void checkInstanceBypass(const Node& n) const;
    // Every instance takes its definition again, after the chains changed
    void relink();
    void invalidate() const {
        types_.clear();
        indexed_ = false;
    }
    void index() const;

    std::map<NodeId, Node> nodes_;
    std::vector<Wire> wires_;
    ChainMap chains_;
    mutable std::map<NodeId, Typing> types_;
    // The wires by their target port, and by their source and target nodes (indices into
    // wires_), built when first asked for: a graph of thousands of nodes is looked up, not scanned
    mutable bool indexed_ = false;
    mutable std::map<PortRef, size_t> into_;
    mutable std::map<NodeId, std::vector<size_t>> out_, in_;
};

// Whether a definition holds an op some inputs fail (failsOnInput), at any depth: what repeating
// a chain until it fails needs
bool chainFailsOnInput(const ChainDef& def, const ChainMap& chains);

// Throws the OpError a graph check raises
[[noreturn]] void graphError(ErrorId id, std::vector<ErrorValue> values);

} // namespace bineye::bitsmixer

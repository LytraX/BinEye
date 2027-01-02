#include "evaluator.h"

#include "group.h"

#include "chain.h"
#include "list.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstring>
#include <deque>
#include <set>
#include <thread>
#include <unordered_map>

namespace bineye::bitsmixer {

const char* nodeStateName(NodeState s) {
    switch (s) {
    case NodeState::Idle:
        return "idle";
    case NodeState::Running:
        return "running";
    case NodeState::Waiting:
        return "waiting";
    case NodeState::Partial:
        return "partial";
    case NodeState::Done:
        return "done";
    case NodeState::Cut:
        return "cut";
    case NodeState::Error:
        return "error";
    case NodeState::Cancelled:
        return "cancelled";
    case NodeState::Stale:
        return "stale";
    case NodeState::Bypassed:
        return "bypassed";
    case NodeState::Opaque:
        return "opaque";
    }
    return "?";
}

namespace {

constexpr uint64_t kAll = UINT64_MAX;
using Clock = std::chrono::steady_clock;

struct Failure {
    std::string key;
    std::vector<ErrorValue> values;
    NodeId node; // where it came from
    // A read of a source its host had let go of (SourceReadError). It is no fact about the value:
    // whoever waits gets it, a later request runs again, and an input that may be absent isn't
    // absent for it
    bool closed = false;
    // The value that failed first and the node it was planned for. Equal keys share a run, so the
    // node may be another one with the same value, even one that has left the graph: whoever says
    // the failure looks its own node up by the key (`failedNode`)
    std::optional<ValueKey> origin;
    NodeId ran;

    Failure() = default;
    // Its values capped as an OpError's are (errors.h), however it is made
    Failure(std::string k, std::vector<ErrorValue> v, NodeId n, bool c = false)
        : key(std::move(k)),
          values(cappedErrorValues(std::move(v))),
          node(std::move(n)),
          closed(c) {}
    Failure(const OpError& e, const std::string& op, const NodeId& ran)
        : Failure(e.key(op), e.values(), sourceErrorNode(e, ran), sourceClosed(e)) {}
    explicit Failure(const GroupFailure& f) : Failure(f.key, f.values, f.node, f.closed) {}
};

struct Job;

// One value being made, or made with an error: an op's output (or an input's value)
struct Run {
    uint64_t serial = 0; // for describe()
    ValueKey key;
    NodeId node; // the node it was planned for
    size_t port = 0;
    Rope produced;
    std::shared_ptr<FormatMemo> formats;
    bool complete = false;
    bool input = false; // an input's value: its key is already its identity
    bool cut = false;
    std::string cutLimit, cutValue;
    // The key of its job's run by its inputs' contents, when its value was kept under that too
    std::optional<ValueKey> byContent;
    // Held until the run ends ("holdOutput"): what the op writes waits here, and
    // `produced` gets it all when the run finishes; a failed run drops it unseen
    bool held = false;
    Rope heldBack;
    bool failed = false;
    // Its stage doesn't make this output (Stage::part, Typing::leftOut): failed from the start,
    // with why, and never in the table of runs
    bool absent = false;
    bool outputBudgetFailed = false;
    Failure failure;
    uint64_t want = 0; // output bytes asked for (kAll: everything)
    std::shared_ptr<Job> job;
    std::vector<std::weak_ptr<Job>> waiters;
    std::vector<uint64_t> tickets;
    // For needed(): the look that found it needed, and the next one that look goes on from
    uint64_t neededBy = 0;
    Run* nextNeeded = nullptr;

    Run() { failure.key.reserve(kNoMemoryError.size()); }
    // Under mu, in the handler of a failed allocation: takes no memory
    void failForMemory() noexcept {
        produced = Rope();
        heldBack = Rope();
        failure.key = kNoMemoryError;
        failure.values.clear();
        failure.node.clear();
        failure.ran.clear();
        failure.origin.reset();
        failure.closed = false;
        failed = true;
        job.reset();
    }
};
using RunPtr = std::shared_ptr<Run>;

// What a stage's op keeps in the cache (KeptValues), under its main input's key. It goes there once
// the run has ended well: one whose file changed meanwhile may have read another file's bytes, and
// the key is the file's from before
class StageKept : public KeptValues {
public:
    StageKept(Cache& cache, const OpSpec& spec, const ValueKey& input,
              std::vector<std::string> sources)
        : cache_(cache), spec_(spec), input_(input), sources_(std::move(sources)) {}
    bool get(const std::string& name, Rope& out) override { return cache_.get(key(name), out); }
    void put(const std::string& name, const Rope& value) override { made_[name] = value; }
    void endedWell() {
        for (const auto& [name, value] : made_) {
            cache_.put(key(name), value);
            cache_.tag(key(name), sources_);
        }
        made_.clear();
    }

private:
    ValueKey key(const std::string& name) const {
        KeyHasher h;
        h.add(std::string("kept")).add(spec_.id).add(static_cast<uint64_t>(spec_.version));
        return h.add(input_).add(name).finish();
    }
    Cache& cache_;
    const OpSpec& spec_;
    ValueKey input_;
    std::vector<std::string> sources_;
    std::map<std::string, Rope> made_;
};

// One node of a job: an op, its inputs and outputs, and, once begun, the op itself
struct Stage {
    NodeId node;
    const OpSpec* spec = nullptr;
    RawParams params;
    EffectiveLimits limits;
    ValueKey runKey;
    std::vector<RunPtr> outs;            // per output port
    RunPtr main;                         // the main input's run (stage 0 only)
    RunPtr feeder;                       // stages after the first: the stage before's output
    uint64_t mainSize = kAll;            // the main input's size once it's finished (read under mu)
    int mainIndex = -1;                  // the main input's port (-1: none)
    std::map<std::string, RunPtr> sides; // other inputs and wired parameters, by id
    uint64_t inputBound = kAll;          // the main input's size, or a bound on it
    // Once begun
    std::unique_ptr<Op> op;
    std::unique_ptr<PreparedRun> pr;
    std::vector<ChunkSink> sinks;
    std::unique_ptr<StageKept> kept;
    std::unique_ptr<OpContext> ctx;
    Progress progress;
    // Written by the slice that runs the stage, outside the lock; read under it by the debug
    // dump (describeLocked), so atomic, as the progress is
    std::atomic<bool> begun{false}, ended{false};
    uint64_t consumed = 0;
    // The stage before's output, sealed and not pushed in yet: a slice pushes only up to its
    // budget, and the rest waits here, in order (ENGINE.md, "Slices")
    Rope inbox;
    // Its main input not taken yet by an op that bounds its push by its output (a
    // decompressor's pushSome stopped at its room): taken in later slices, before anything after it
    Rope rest;
    // Its first chunk, held between the slices as the head's input chunk is (`headPin`): a short
    // chunk (a whole small compressed input) evicted and read back from the spill every slice
    // would carve the web worker's pooled buffers into fragments until no chunk fits
    ChunkPin restPin;
    // A repeating node's pass: its runs and hits count for the node too, by its key
    std::optional<ValueKey> alsoCount;
    // Its outputs' types in this graph: a list's item type follows the graph; for a
    // node run per item, one item's run's
    std::vector<VType> outTypes;
    std::vector<ValueType> inTypes; // each input's type in one run
    // The wired parameters that take a list whole (Typing::listParams)
    std::vector<std::string> listParams;
    // The ports a run per item reads its items from
    std::vector<std::string> liftedPorts;
    // The output it makes apart from the others (PortSpec::apart); -1: the others
    int part = -1;
    std::vector<bool> absent() const {
        std::vector<bool> out;
        for (auto& r : outs) out.push_back(r->absent);
        return out;
    }
};

// How many of a Repeat's first passes keep their values, and how many of its latest. A small value
// takes about 8 KiB of the web worker's 512 MB, so 200,000 of them would leave no room for a chunk
inline constexpr uint64_t kPassesKept = 1024;

// How many values the cache keeps, the current graph's aside: eight runs of a Repeat's 1,024 first
// and latest passes, each under two keys. The store's budget doesn't bound them: 16,384 short
// values are 512 KB to it, and take up to 128 MB of the web worker's memory
inline constexpr size_t kValuesKept = 16384;

// What the engine keeps of a pass is under these keys
struct PassKeys {
    ValueKey run;
    std::vector<ValueKey> outs;
    std::optional<ValueKey> byContent;
};

// Passes that ran before, by their recipe: which one is the last and why
struct PassesMemo {
    RepeatStatus facts;
    bool cut = false;
    uint64_t sizeLimit = 0; // the size limit it ran under
    ValueKey run;           // the node's own
};

// A repeating node's passes: its job runs one pass after another, each a job of its
// own (or a cache hit) keyed by the op, its parameters and the pass before's output
struct RepeatJob {
    RepeatMode mode;
    int from = -1, to = -1; // the pair
    bool textRule = false;  // mode.text, on a bytes or text pair
    bool begun = false;
    uint64_t pass = 0;                     // the pass under way, from 1
    RunPtr input;                          // pass 1's main input
    std::vector<RunPtr> prev, cur, chosen; // the pass before's outputs, this pass's, `pass`'s
    ValueKey runKey;                       // the pass under way's
    std::deque<PassKeys> latest;           // the latest passes after the first kPassesKept
    std::chrono::steady_clock::time_point started;
    RepeatStatus facts;      // so far
    uint64_t knownLimit = 0; // the size limit a run before used (the passes' memo), else 0
    // The run before's end, when the pass the node gives isn't kept: run again up to pass `stopAt`
    std::optional<PassesMemo> known;
    uint64_t stopAt = 0;
    bool forProbe = false; // one pass worked out again for a probe: not the node's own run
    bool list = false;     // the pair is a list: its passes run per item
    bool oneInput = false; // of a list on another port: pass 1's main input is a single value
};

// A run per item's keys: each item's key from the last run of a recipe, and where its
// result is in that run's outputs, so the next run with one item changed runs that item only
struct LiftMemo {
    std::vector<ValueKey> outs;  // the outputs' value keys of that run
    std::vector<ValueKey> items; // each item's key, in order
    std::vector<uint32_t> at;    // each item's index in the outputs (UINT32_MAX: skipped)
    std::vector<bool> lost;      // the outputs that have no value, an item's having failed
};
// A list past this many items keeps no keys of its items (16 bytes and 4 an item)
inline constexpr uint64_t kLiftMemoItems = uint64_t{4} << 20;
inline constexpr size_t kLiftMemos = 64; // the recipes remembered
inline constexpr uint64_t kLiftItemCost =
    256; // an item's cost in a slice's budget, its bytes aside

// A node run per item (bitsmixer-lists.md 2.1-2.3): its op once per item of its lists,
// the single values the same for every item, each output a list. Its job reads its lists whole,
// then runs the items in slices, an item's op kept across slices when it's long.
// An item's error that stops the node (it names the item)
struct LiftFailure {
    Failure failure;
};

struct LiftJob {
    // Published under the evaluator mutex between slices for status readers.
    LiftStatus status;
    std::vector<std::string> ports;  // the lifted ports, by id
    std::vector<ValueType> outItems; // each output list's item type
    bool begun = false;
    std::vector<list::Reader> lists; // their lists, in `ports`' order
    uint64_t count = 0, next = 0;    // the items, and the next one to run
    ValueKey base;                   // the recipe: the op's key without its lists' contents
    bool keyed = false;              // each item's key kept (count <= kLiftMemoItems)
    // The last run of the recipe, and its outputs from the cache
    std::shared_ptr<const LiftMemo> prev;
    std::vector<std::optional<list::Reader>> prevLists;
    std::unordered_map<ValueKey, uint32_t, ValueKeyHash> prevIndex; // built at the first miss
    bool indexed = false;
    std::shared_ptr<LiftMemo> memo; // this run's
    // The outputs: every item's bytes back to back, then the index and the trailer
    std::vector<ChunkSink> sinks;
    std::vector<std::unique_ptr<list::Builder>> builders;
    // Items found by their key, side by side in the run before: appended as one slice
    bool pending = false;
    std::vector<uint64_t> pendFrom, pendTo;
    // The item under way
    bool inItem = false;
    bool budgetDropped = false;
    std::vector<bool> lost; // the outputs dropped at an item where they failed alone
    SourceChunkWalk inputChunks{SourceChunkWalk::Use::Stage};
    struct KeyWalk {
        explicit KeyWalk(const ValueKey& base) { hash.add(std::string("bm.item")).add(base); }

        KeyHasher hash;
        size_t port = 0, piece = 0;
        std::optional<Rope> item;
    };
    std::optional<KeyWalk> keyWalk;
    bool keyReady = false;
    ValueKey itemKey;
    std::unique_ptr<Op> op;
    std::unique_ptr<PreparedRun> pr;
    std::unique_ptr<OpContext> ctx;
    Progress progress;
    std::vector<uint64_t> starts; // each output's bytes when the item began
    uint64_t fed = 0;             // a streaming op's main input pushed in
    // Skip (Items that don't fit: Skip): the items left out
    bool skip = false;
    uint64_t skipped = 0, reused = 0, ran = 0;
    std::vector<LiftSkip> skippedList;
};

// A chain instance run per item or repeating (group.h): its definition's program, run once per
// item (the items' lists and keys in the job's LiftJob) or once (a pass, or a run on single values)
struct GroupJob {
    std::shared_ptr<const GroupProgram> program;
    bool begun = false;
    std::map<std::string, Rope> singles; // the ports that aren't run per item
    std::unique_ptr<GroupRunner> runner; // the item (or the run) under way
    SourceChunkWalk inputChunks{SourceChunkWalk::Use::Stage};
    NodeId at; // its inner node running, for the status (under mu)
    // A request on an inner node: one item's (or pass's) run, its values kept
    bool probe = false;
    NodeId probeNode;
    size_t probePort = 0;
    std::string probePortName;
    ValueKey probeGroupKey;
    ProbeRecipes probeRecipes;
    uint64_t item = 0;               // from 0
    uint64_t pass = 0;               // from 1; 0 for none
    std::optional<ValueKey> passKey; // the pass's input's value key (pass > 1)
    RunPtr passInput;
    RunPtr waitedRepeat; // the node's own, once waited for
    RunPtr passAgain;    // the pass before, worked out again
};

struct Job {
    enum class Kind : uint8_t { Fused, Whole, Seek, Repeat, Lift, Group } kind = Kind::Fused;
    enum class Phase : uint8_t {
        Ready,
        Running,
        Waiting,
        Suspended,
        Finished
    } phase = Phase::Ready;
    int priority = 0;
    uint64_t order = 0;
    CancelToken cancel;
    std::vector<std::unique_ptr<Stage>> stages;
    // Bytes of stage 0's main input pushed in; a slice counts them without the lock, which a status
    // dump holds
    std::atomic<uint64_t> fed{0};
    RunPtr waitingOn;
    bool waitingMain = false; // on the main input's next chunk (else on a whole input)
    size_t keep = SIZE_MAX;   // an edit dropped the stages from here on (applied between slices)
    // A fused run's flush (a preview's prefix out) and its end go one stage a step, each once the
    // stages before it have taken their queued input: the stage they're at, SIZE_MAX for none
    size_t flushAt = SIZE_MAX, endAt = SIZE_MAX;
    bool flushed = false; // nothing was fed since the last whole flush
    // Slices of pieces smaller than a chunk: the head's input chunk, held between them while the
    // job runs. An input's chunk is dropped once nothing pins it (the OS caches the file), and on
    // the web every read of it is a FileReaderSync read: 4 pieces would read it 4 times.
    ChunkPin headPin;
    // A seek: one window of stage 0's first output, for one ticket
    uint64_t ticket = 0;
    uint64_t offset = 0, length = 0;
    // A repeating node's job: its passes
    std::unique_ptr<RepeatJob> repeat;
    // A node run per item: its items
    std::unique_ptr<LiftJob> lift;
    // A chain instance run per item or repeating
    std::unique_ptr<GroupJob> group;
};
using JobPtr = std::shared_ptr<Job>;

// An error of stage `index` of a job
struct StageError {
    size_t index;
    Failure failure;
    bool limit;       // a LimitError
    bool cancelled;   // Cancelled
    std::string what; // its limit's name, for a cut
    std::string value;
};

enum class StepResult : uint8_t { Ready, Waiting, Suspended, Finished };

} // namespace

struct EvalCore : WorkSource, std::enable_shared_from_this<EvalCore> {
    using TicketState = Ticket::State;
    using TicketStatePtr = std::shared_ptr<TicketState>;

    EvalCore(Store& s, Executor& e) : store(s), exec(e), cache(s) {}

    Store& store;
    Executor& exec;
    Cache cache;
    mutable std::mutex mu;
    std::condition_variable cv; // tickets and idleness

    // The graph as it was given (`doc`: instances and their definitions) and as it runs (`graph`:
    // expanded, chain.h); the instances by their path ids
    Graph doc;
    Graph graph;
    std::map<NodeId, ChainInstance> instances;
    Covers covers; // of the graph as it is now
    uint64_t gen = 0;
    // This generation's keys: a node's op run key, its outputs' value keys (bypass followed)
    std::map<NodeId, ValueKey> runKeys;
    std::map<std::pair<NodeId, size_t>, ValueKey> outKeys;
    std::unordered_map<ValueKey, std::vector<NodeId>, ValueKeyHash> keyNodes; // output 0's key
    // Every output's key, to the nodes that make it (none that pass it on, bypassed)
    std::unordered_map<ValueKey, std::vector<NodeId>, ValueKeyHash> makers;
    std::map<NodeId, ValueKey> lastValue; // a node's output 0 key when it last had a value
    std::map<NodeId, std::vector<std::string>> nodeSources; // sourcesOf's, until the keys change

    std::unordered_map<ValueKey, RunPtr, ValueKeyHash> runs; // in progress, or failed
    std::unordered_map<ValueKey, bool, ValueKeyHash> cancelledKeys;
    uint64_t looks = 0; // needed()
    // Values whose seekable whole op declined a window (readWindow false: Extract file's
    // compressed entry): their windows come from a run, not a seek
    std::unordered_map<ValueKey, bool, ValueKeyHash> declinedSeeks;
    std::unordered_map<ValueKey, bool, ValueKeyHash> exactSeeks;
    // Values cut at a limit, by key: the limit's name and value (the cache holds the bytes)
    std::unordered_map<ValueKey, std::pair<std::string, std::string>, ValueKeyHash> cutInfo;
    std::vector<JobPtr> jobs;
    std::vector<std::function<void()>> toPlan;  // `planned`'s, the next one last
    std::map<uint64_t, TicketStatePtr> tickets; // until their hosts let go of them
    std::map<uint64_t, RunPtr> ticketRuns;
    // The node outputs live tickets name, with the value's key, and how many tickets name each key
    struct Asked {
        NodeId node;
        size_t port;
        std::optional<ValueKey> key;
    };
    std::map<uint64_t, Asked> requested;
    std::unordered_map<ValueKey, size_t, ValueKeyHash> requestedKeys;
    uint64_t nextTicket = 1, nextOrder = 1, nextRun = 1;
    size_t running = 0;
    bool closing = false;
    EvaluatorHooks hooks;           // tests only
    std::function<void()> onChange; // the host's listener (Evaluator::setListener)

    std::unordered_map<ValueKey, EvaluatorCounters, ValueKeyHash> counts; // by op run key
    EvaluatorCounters total;

    // Repeat: a repeating node's run's facts, by its run key (kept like cutInfo, so a
    // value from the cache has them); a base run key per node (the op's own, without repeat);
    // whether a value is readable text, by its key
    std::unordered_map<ValueKey, RepeatStatus, ValueKeyHash> repeatFacts;
    // A repeating node's passes by their recipe (the op's key with until, max and text, not
    // `pass`), so another `pass` reads its value from the cache
    std::unordered_map<ValueKey, PassesMemo, ValueKeyHash> passMemos;
    std::map<NodeId, ValueKey> baseKeys;
    std::unordered_map<ValueKey, bool, ValueKeyHash> textMemo;

    // Lists: a node run per item's facts by its run key (kept like repeatFacts, so a
    // value from the cache has them), and each item's key from the last run of a recipe (the
    // op's key without its lists' contents), so a list with one item changed runs that item only
    std::unordered_map<ValueKey, LiftStatus, ValueKeyHash> liftFacts;
    std::unordered_map<ValueKey, std::shared_ptr<const LiftMemo>, ValueKeyHash> liftMemos;
    std::vector<ValueKey> liftMemoOrder; // oldest first
    // The sizes at which sweepFacts() looks at the tables above again
    size_t factsMost = kValuesKept * 4, repeatsMost = 256;

    // Group nodes' programs (group.h), compiled when first asked for in a generation
    mutable std::map<NodeId, std::shared_ptr<const GroupProgram>> programs;
    mutable std::map<std::pair<NodeId, size_t>, std::optional<Failure>> nevers; // neverComes's

    static bool within(const NodeId& path, const NodeId& node) {
        return path == node || path.compare(0, node.size() + 1, node + "/") == 0;
    }

    // Where a run's failure came from: the run, unless one upstream already said so
    void setOrigin(Failure& f, const Run& r) const {
        if (f.origin) return;
        if (within(f.node, r.node)) {
            f.origin = r.key;
            f.ran = r.node;
        } else if (const Node* n = graph.node(f.node);
                   n && n->kind == Node::Kind::Input && n->value) {
            f.origin = n->value->key; // a source that couldn't be read
            f.ran = f.node;
        }
    }

    // The one input a bypassed node reads, or null
    const std::string* passedPort(const NodeId& id) const {
        const Node* n = graph.node(id);
        if (!n || !n->bypass) return nullptr;
        if (keptChain(*n)) return &n->def->pairFrom;
        int from, to;
        if (!n->spec || !n->spec->bypassPair(from, to)) return nullptr;
        return &n->spec->inputs[static_cast<size_t>(from)].id;
    }

    // The node a failure names to `asker`: the nearest one upstream of it (or itself) that makes
    // the value that failed
    NodeId failedNode(const Failure& f, const NodeId& asker) const {
        if (!f.origin) return f.node;
        auto it = makers.find(*f.origin);
        if (it == makers.end()) return f.node;
        const std::vector<NodeId>& among = it->second;
        NodeId as = among.front();
        if (among.size() > 1) {
            // A node inside a chain run per item or pass isn't in the graph: its instance is
            const NodeId from = graph.node(asker) ? asker : groupOf(instances, asker);
            std::set<NodeId> seen{from};
            std::deque<NodeId> work{from};
            while (!work.empty()) {
                const NodeId at = std::move(work.front());
                work.pop_front();
                if (std::find(among.begin(), among.end(), at) != among.end()) {
                    as = at;
                    break;
                }
                const std::string* only = passedPort(at);
                for (const Wire* w : graph.wiresInto(at)) {
                    if (only && w->to.port != *only) continue;
                    if (seen.insert(w->from.node).second) work.push_back(w->from.node);
                }
            }
        }
        return within(f.node, f.ran) ? as + f.node.substr(f.ran.size()) : f.node;
    }

    // Tickets or the jobs changed: wakes the waiters, and tells the host's listener
    void notifyAll() {
        cv.notify_all();
        if (onChange) onChange();
    }

    // ---- keys ---------------------------------------------------------------------------------

    void rebuildKeys() {
        nodeSources.clear();
        runKeys.clear();
        outKeys.clear();
        keyNodes.clear();
        makers.clear();
        baseKeys.clear();
        programs.clear();
        nevers.clear();
        for (auto& [id, n] : graph.nodes()) {
            if (n.kind == Node::Kind::Op && n.spec) {
                for (size_t p = 0; p < n.spec->outputs.size(); ++p) valueKey(id, p);
            } else if (n.kind == Node::Kind::Input) {
                valueKey(id, 0);
            } else if (keptChain(n)) {
                for (size_t p = 0; p < n.def->outputs.size(); ++p) valueKey(id, p);
            }
        }
        for (auto& [np, k] : outKeys) {
            const Node& n = *graph.node(np.first);
            if (np.second == mainOutput(n)) keyNodes[k].push_back(np.first);
            if (n.bypass) continue;
            auto& of = makers[k];
            if (of.empty() || of.back() != np.first) of.push_back(np.first);
        }
        requestedKeys.clear();
        for (auto& [id, a] : requested) {
            a.key = graph.node(a.node) ? valueKey(a.node, a.port) : std::nullopt;
            if (a.key) ++requestedKeys[*a.key];
        }
    }

    void ask(uint64_t ticket, const NodeId& node, size_t port) {
        unask(ticket);
        auto key = graph.node(node) ? valueKey(node, port) : std::nullopt;
        if (key) ++requestedKeys[*key];
        requested[ticket] = {node, port, key};
    }

    void unask(uint64_t ticket) {
        auto it = requested.find(ticket);
        if (it == requested.end()) return;
        if (it->second.key)
            if (auto n = requestedKeys.find(*it->second.key); n != requestedKeys.end())
                if (--n->second == 0) requestedKeys.erase(n);
        requested.erase(it);
    }

    // The sources a node's values are worked out from: those of the inputs upstream of it
    const std::vector<std::string>& sourcesOf(const NodeId& id) {
        if (auto memo = nodeSources.find(id); memo != nodeSources.end()) return memo->second;
        std::set<std::string> found;
        std::set<NodeId> seen{id};
        std::vector<NodeId> work{id};
        while (!work.empty()) {
            const NodeId at = std::move(work.back());
            work.pop_back();
            const Node* n = graph.node(at);
            if (!n) continue;
            if (n->kind == Node::Kind::Input && n->value && !n->value->origin.empty())
                found.insert(n->value->origin);
            for (const Wire* w : graph.wiresInto(at)) {
                if (seen.insert(w->from.node).second) work.push_back(w->from.node);
            }
        }
        return nodeSources[id] = std::vector<std::string>(found.begin(), found.end());
    }

    // A finished value into the cache, with the sources it came from and the run that made it
    void keep(const ValueKey& key, const Rope& value, const NodeId& node, const ValueKey& run) {
        cache.put(key, value, run);
        cache.tag(key, sourcesOf(node));
        cache.pool().trim(kValuesKept, [&](const ValueKey& k) { return makers.count(k) != 0; });
    }

    // Under mu, between two slices' work: a run's facts and its values come under one lock. What
    // the tables hold of a run goes once none of its values is in the cache or the graph, or they
    // would grow with every letter typed above it. The facts of a value in the cache stay: it
    // would be given without its cut, its passes or its items.
    void sweepFacts() {
        const auto repeats = [&] { return repeatFacts.size() + passMemos.size(); };
        const auto facts = [&] {
            return counts.size() + liftFacts.size() + cutInfo.size() + textMemo.size();
        };
        if (repeats() <= repeatsMost && facts() <= factsMost) return;
        std::unordered_set<ValueKey, ValueKeyHash> wanted;
        try {
            wanted = cache.pool().runs();
            for (const auto& [_, run] : runKeys) wanted.insert(run);
            for (const auto& j : jobs) {
                for (const auto& st : j->stages) wanted.insert(st->runKey);
            }
        } catch (const std::bad_alloc&) {
            return;
        }
        const auto drop = [](auto& table, auto gone) {
            for (auto it = table.begin(); it != table.end();)
                it = gone(*it) ? table.erase(it) : std::next(it);
        };
        const auto noRun = [&](const auto& fact) { return !wanted.count(fact.first); };
        const auto noValue = [&](const auto& fact) { return !cache.contains(fact.first); };
        drop(repeatFacts, noRun);
        drop(liftFacts, noRun);
        drop(counts, noRun);
        drop(passMemos, [&](const auto& memo) { return !wanted.count(memo.second.run); });
        drop(cutInfo, noValue);
        drop(textMemo, noValue);
        repeatsMost = std::max<size_t>(256, 2 * repeats());
        factsMost = std::max(4 * kValuesKept, 2 * facts());
    }

    // Where a node's output really comes from, through bypassed nodes; false if it gives no value
    bool resolve(NodeId& node, size_t& port, Failure* why) const {
        for (int guard = 0; guard < 10000; ++guard) {
            const Node* n = graph.node(node);
            if (!n) {
                if (why) *why = {"engine.errors.graphUnknownNode", {{"node", node}}, node};
                return false;
            }
            if (n->kind == Node::Kind::Input) return true;
            if (keptChain(*n) && !n->bypass) {
                // Its job makes it, unless nothing can
                const auto* f = programOf(node)->emptyOutput(port);
                if (f && why) *why = {f->key, f->values, f->node};
                return !f;
            }
            if (keptChain(*n)) {
                // Bypassed: the pair's output is its input's value; the others give none
                const ChainDef& d = *n->def;
                if (d.outputs.size() <= port || d.outputs[port].port != d.pairTo) {
                    if (why) {
                        std::string out = port < d.outputs.size() ? d.outputs[port].port : "";
                        *why = {"engine.errors.bypassNoValue", {{"port", out}}, node};
                    }
                    return false;
                }
                const Wire* w = graph.wireInto(node, d.pairFrom);
                if (!w) {
                    if (why) *why = {"engine.errors.inputMissing", {{"name", d.pairFrom}}, node};
                    return false;
                }
                node = w->from.node;
                port = portIndex(*graph.node(node), w->from.port);
                continue;
            }
            if (n->kind == Node::Kind::Chain) {
                // An instance whose expansion was refused: no value, and why
                if (why) {
                    if (n->failure) {
                        *why = {std::string("engine.errors.") + n->failure->error.name,
                                n->failure->values, node};
                    } else {
                        *why = {"engine.errors.chainUnknown", {{"chain", n->chain}}, node};
                    }
                }
                return false;
            }
            if (!n->spec) {
                if (why) {
                    *why = {"engine.errors.opUnknown",
                            {{"op", n->op}, {"version", std::to_string(n->opVersion)}},
                            node};
                }
                return false;
            }
            if (!n->bypass) {
                int f, t;
                if (n->repeat && !n->spec->repeatPair(f, t)) {
                    // A graph loaded repeating an op that can't: no value, and why
                    if (why) {
                        *why = {"engine.errors.repeatNoPair",
                                {{"node", node}, {"op", n->spec->id}},
                                node};
                    }
                    return false;
                }
                if (n->repeat && !neverFailsOk(*n)) {
                    // `until: fails` on an op that never fails: it would run to its limit
                    if (why) {
                        *why = {"engine.errors.repeatNeverFails",
                                {{"node", node}, {"op", n->spec->id}},
                                node};
                    }
                    return false;
                }
                if (!hasValues(*n, why)) return false;
                const Typing& ty = graph.typing(*n);
                const ErrorId* left = ty.lifted ? ty.leftOutAt(port) : nullptr;
                if (left && why)
                    *why = {std::string("engine.errors.") + left->name, Graph::leftOutValues(*n),
                            node};
                return !left;
            }
            int from, to;
            if (!n->spec->bypassPair(from, to)) {
                // A graph loaded bypassing an op that can't be: no value, and why
                if (why) {
                    *why = {
                        "engine.errors.bypassNoPair", {{"node", node}, {"op", n->spec->id}}, node};
                }
                return false;
            }
            if (static_cast<int>(port) != to) {
                if (why) {
                    *why = {
                        "engine.errors.bypassNoValue", {{"port", n->spec->outputs[port].id}}, node};
                }
                return false;
            }
            const Wire* w = graph.wireInto(node, n->spec->inputs[static_cast<size_t>(from)].id);
            if (!w) {
                if (why) {
                    *why = {"engine.errors.inputMissing",
                            {{"name", n->spec->inputs[static_cast<size_t>(from)].id}},
                            node};
                }
                return false;
            }
            node = w->from.node;
            port = portIndex(*graph.node(node), w->from.port);
        }
        return false;
    }

    // Whether every input an op needs is wired, every wire into the node brings a value the graph
    // has a source for, and its types hold. A streaming op would run without the input, and give an
    // empty value.
    bool hasValues(const Node& n, Failure* why) const {
        if (n.failure) {
            if (why)
                *why = {std::string("engine.errors.") + n.failure->error.name, n.failure->values,
                        n.id};
            return false;
        }
        const std::string* port = n.stoppedBy();
        if (!port && n.kind == Node::Kind::Op && n.spec) {
            for (auto& in : n.spec->inputs) {
                if (in.optional || graph.wireInto(n.id, in.id)) continue;
                port = &in.id;
                break;
            }
        }
        if (port && why) *why = {"engine.errors.inputMissing", {{"name", *port}}, n.id};
        if (port || n.kind != Node::Kind::Op || !n.spec) return !port;
        // Types that don't hold: a wire of a document made elsewhere, or one whose type changed
        // upstream after it was made (an item type set, a wire taken away, a bypass)
        const Typing& ty = graph.typing(n);
        if (ty.ok) return true;
        if (!why) return false;
        // Where a list that never comes made a source run once, that is the reason
        for (const Wire* w : graph.wiresInto(n.id)) {
            NodeId from = w->from.node;
            const Node* source = graph.node(from);
            size_t at = source ? portIndex(*source, w->from.port) : 0;
            if (!resolve(from, at, why)) return false;
        }
        *why = {std::string("engine.errors.") + ty.error->name, ty.values, n.id};
        return false;
    }

    // A chain instance kept as one node of the expanded graph: a group node or a bypassed one
    static bool keptChain(const Node& n) {
        return n.kind == Node::Kind::Chain && n.def && !n.failure;
    }

    size_t portIndex(const Node& n, const std::string& port) const {
        if (keptChain(n)) {
            for (size_t i = 0; i < n.def->outputs.size(); ++i) {
                if (n.def->outputs[i].port == port) return i;
            }
            return 0;
        }
        if (n.kind == Node::Kind::Input || !n.spec) return 0;
        int i = n.spec->outputIndex(port);
        return i < 0 ? 0 : static_cast<size_t>(i);
    }

    using Output = std::pair<NodeId, size_t>;

    Output sourceOf(const Wire& w) const {
        return {w.from.node, portIndex(*graph.node(w.from.node), w.from.port)};
    }

    // Works out what `make` keeps for an output, once it's kept for all that it's made from
    // (`unmade`: those it isn't yet), the furthest first. Plain calls would go one deeper with each
    // node, and a row of some thousand needs more than a thread's stack.
    template <class Unmade, class Make>
    static void sourcesFirst(const Output& output, Unmade unmade, Make make) {
        struct Step {
            Output at;
            std::vector<Output> sources;
        };
        std::vector<Step> steps;
        steps.push_back({output, unmade(output)});
        if (steps[0].sources.empty()) return make(output);
        std::set<Output> met{output};
        while (!steps.empty()) {
            Step& step = steps.back();
            if (step.sources.empty()) {
                make(step.at);
                steps.pop_back();
                continue;
            }
            Output source = std::move(step.sources.back());
            step.sources.pop_back();
            if (met.insert(source).second) steps.push_back({source, unmade(source)});
        }
    }

    // The outputs whose value keys an output's is made from, those without one yet. Each is where
    // a value really comes from (`resolve`)
    std::vector<Output> unkeyedBefore(const Output& output) const {
        std::vector<Output> out;
        const auto& [node, port] = output;
        const Node& n = *graph.node(node);
        auto look = [&](const std::string& in) {
            const Wire* w = graph.wireInto(node, in);
            if (!w) return;
            Output source = sourceOf(*w);
            if (!outKeys.count(source) && resolve(source.first, source.second, nullptr) &&
                !outKeys.count(source))
                out.push_back(std::move(source));
        };
        if (keptChain(n)) {
            for (auto& in : programOf(node)->ports) look(in);
        } else if (n.kind == Node::Kind::Op) {
            for (auto& in : n.spec->inputs) look(in.id);
            for (auto& p : n.spec->params)
                if (p.wirable && !unread(*n.spec, partOf(n, port), p.id)) look(p.id);
        }
        return out;
    }

    // The value key of a node's output, or nullopt when it gives none
    std::optional<ValueKey> valueKey(const NodeId& id, size_t port) {
        auto memo = outKeys.find({id, port});
        if (memo != outKeys.end()) return memo->second;
        Output source{id, port};
        if (!resolve(source.first, source.second, nullptr)) return std::nullopt;
        memo = outKeys.find(source);
        if (memo == outKeys.end()) {
            sourcesFirst(
                source, [&](const Output& at) { return unkeyedBefore(at); },
                [&](const Output& at) { makeValueKey(at.first, at.second); });
            memo = outKeys.find(source);
        }
        if (memo == outKeys.end()) return std::nullopt;
        const ValueKey k = memo->second;
        outKeys[{id, port}] = k;
        return k;
    }

    void makeValueKey(const NodeId& node, size_t port) {
        const Node& n = *graph.node(node);
        if (n.kind != Node::Kind::Input) {
            const ValueKey k = outputKey(runKey(node, partOf(n, port)), port);
            outKeys[{node, port}] = k;
        } else if (n.value) {
            outKeys[{node, port}] = n.value->key;
        }
    }

    // A node that repeats: an op with a repeat pair, repeat on, not bypassed (bypass
    // wins)
    static bool repeating(const Node& n) {
        // A repeating instance: the expansion refused it without a pair, or until it fails with
        // nothing inside that fails
        if (keptChain(n)) return !n.bypass && n.repeat;
        int from, to;
        return n.kind == Node::Kind::Op && n.spec && !n.bypass && n.repeat &&
               n.spec->repeatPair(from, to) && neverFailsOk(n);
    }

    // A node run per item: an op whose single-value ports get a list, not bypassed
    bool lifted(const Node& n) const {
        if (keptChain(n) && !n.bypass) {
            const Typing& t = graph.typing(n);
            return t.ok && t.lifted;
        }
        if (n.kind != Node::Kind::Op || !n.spec || n.bypass) return false;
        const Typing& t = graph.typing(n);
        return t.ok && t.lifted;
    }
    bool liftedPort(const Node& n, const std::string& port) const {
        if (!lifted(n)) return false;
        const Typing& t = graph.typing(n);
        return std::find(t.liftedPorts.begin(), t.liftedPorts.end(), port) != t.liftedPorts.end();
    }

    // `until: fails` needs an op some inputs fail
    static bool neverFailsOk(const Node& n) {
        return !n.repeat || n.kind != Node::Kind::Op ||
               n.repeat->until != RepeatMode::Until::Fails || !n.spec || n.spec->failsOnInput;
    }

    // A node's run key: its op's, or, for a repeating node, its passes' recipe: the
    // op's own key (pass 1's) with the mode, so a change of the mode or of `pass` is a new value
    std::optional<ValueKey> runKey(const NodeId& id) {
        auto memo = runKeys.find(id);
        if (memo != runKeys.end()) return memo->second;
        const Node& n = *graph.node(id);
        ValueKey k = baseRunKey(id);
        if (repeating(n)) {
            const RepeatMode& m = *n.repeat;
            KeyHasher h;
            h.add(std::string("bm.repeat")).add(k);
            addPair(h, n);
            h.add(std::string(repeatUntilName(m.until))).add(m.max).add(uint64_t{m.text});
            h.add(m.pass).add(m.maxSize);
            k = h.finish();
        }
        runKeys[id] = k;
        return k;
    }

    // The key of the run that makes `part` apart, or of the node's (-1)
    ValueKey runKey(const NodeId& id, int part) {
        return part < 0 ? *runKey(id) : opKey(id, nullptr, part);
    }

    // Which input a chain's passes go back into, and from which output: chains with the same first
    // pass can differ in it. An op's is its spec's.
    void addPair(KeyHasher& h, const Node& n) const {
        if (keptChain(n)) h.add(n.def->pairFrom).add(n.def->pairTo);
    }

    // The op's own run key (without repeat): pass 1's for a repeating node
    ValueKey baseRunKey(const NodeId& id) {
        auto memo = baseKeys.find(id);
        if (memo != baseKeys.end()) return memo->second;
        ValueKey k = opKey(id, nullptr);
        baseKeys[id] = k;
        return k;
    }

    // The key of a wire whose source gives no value, with the reason: a failed run is kept under
    // its key, so another reason needs another key
    ValueKey noValueKey(const Wire& w) const {
        NodeId node = w.from.node;
        size_t port = portIndex(*graph.node(node), w.from.port);
        Failure why;
        resolve(node, port, &why);
        KeyHasher h;
        h.add(std::string("bm.novalue")).add(w.from.node).add(w.from.port);
        h.add(why.node).add(why.key);
        for (auto& v : why.values) h.add(v.name).add(v.value);
        return h.finish();
    }

    // The op's run key with its inputs from the graph; `main`, when given, is the key of the
    // value in its repeat pair's input instead (a pass after the first); `part`: the run's that
    // makes that output apart
    ValueKey opKey(const NodeId& id, const ValueKey* main, int part = -1) {
        const Node& n = *graph.node(id);
        if (keptChain(n)) return groupKey(id, main);
        int pairIn = -1, pairOut = -1;
        if (main) n.spec->repeatPair(pairIn, pairOut);
        std::vector<KeyInput> inputs;
        auto add = [&](const std::string& port) {
            KeyInput in;
            in.id = port;
            if (main && pairIn >= 0 && port == n.spec->inputs[static_cast<size_t>(pairIn)].id) {
                in.present = true;
                in.key = *main;
            } else if (const Wire* w =
                           unread(*n.spec, part, port) ? nullptr : graph.wireInto(id, port)) {
                const Node* from = graph.node(w->from.node);
                auto k = valueKey(w->from.node, portIndex(*from, w->from.port));
                in.present = true;
                if (k) {
                    in.key = *k;
                } else {
                    // An input that gives no value: the node can't run; key it apart anyway
                    in.key = noValueKey(*w);
                }
            }
            inputs.push_back(in);
        };
        for (auto& port : n.spec->inputs) add(port.id);
        for (auto& p : n.spec->params) {
            if (p.wirable) add(p.id);
        }
        const Typing& ty = graph.typing(n);
        RunTypes types{ty.inputs, stageTypes(n), ty.liftedPorts, ty.listParams, part};
        if (main && pairIn >= 0 && !types.lifted.empty())
            pairList(types.lifted, n.spec->inputs[static_cast<size_t>(pairIn)].id);
        return opRunKey(*n.spec, store.hasher().algo(), paramsFor(n, part), inputs,
                        effectiveLimits(*n.spec, n.limits), types);
    }

    // ---- planning -----------------------------------------------------------------------------

    RunPtr failedRun(const ValueKey& key, const NodeId& node, Failure f) {
        auto r = std::make_shared<Run>();
        r->serial = nextRun++;
        r->key = key;
        r->node = node;
        r->failed = true;
        r->failure = std::move(f);
        setOrigin(r->failure, *r);
        return r;
    }

    // The run of an output that nothing can make (a chain's `emptyOutput`, one that a run per item
    // leaves out): failed, or null for others
    RunPtr emptyRun(const Node& n, size_t port, const ValueKey& key) {
        if (!keptChain(n)) {
            auto r = outputRun(n, port, key, -1);
            return r->absent ? r : nullptr;
        }
        const auto* f = programOf(n.id)->emptyOutput(port);
        return f ? failedRun(key, n.id, {f->key, f->values, f->node}) : nullptr;
    }

    RunPtr completeRun(const ValueKey& key, const NodeId& node, size_t port, Rope value) {
        auto r = std::make_shared<Run>();
        r->serial = nextRun++;
        r->key = key;
        r->node = node;
        r->port = port;
        r->produced = std::move(value);
        r->complete = true;
        return r;
    }

    RunPtr waitingInput(const ValueKey& key, const NodeId& node) {
        if (auto it = runs.find(key); it != runs.end()) return it->second;
        auto r = std::make_shared<Run>();
        r->serial = nextRun++;
        r->key = key;
        r->node = node;
        r->input = true;
        runs.emplace(key, r);
        return r;
    }

    // Generated inputs must be ready before starting a group. Its Repeat or Skip rules apply
    // to failures computing an item, so handle a page that cannot be generated before those rules.
    template <class Match>
    const GroupProgram::Slot* groupSlot(const GroupProgram& program, int output,
                                        Match match) const {
        std::vector<char> seen(program.slots.size());
        std::vector<int> work{output};
        while (!work.empty()) {
            const int index = work.back();
            work.pop_back();
            if (index < 0 || seen[static_cast<size_t>(index)]) continue;
            seen[static_cast<size_t>(index)] = 1;
            const auto& slot = program.slots[static_cast<size_t>(index)];
            if (match(slot)) return &slot;
            if (slot.kind != GroupProgram::Slot::Kind::Out) continue;
            const auto& step = program.steps[slot.step];
            if (step.sub && slot.out < step.sub->outputs.size())
                if (auto* inner = groupSlot(*step.sub, step.sub->outputs[slot.out].second, match))
                    return inner;
            for (const auto& [port, dependency] : step.ins) work.push_back(dependency);
        }
        return nullptr;
    }

    template <class Match>
    const GroupProgram::Slot* groupProbeSlot(const GroupProgram& program, const NodeId& path,
                                             size_t port, Match match) const {
        if (auto found = program.probeOutputs.find(path); found != program.probeOutputs.end())
            return port < found->second.size()
                       ? groupSlot(program, found->second[port].second, match)
                       : nullptr;
        for (const auto& step : program.steps)
            if (step.sub)
                if (auto* inner = groupProbeSlot(*step.sub, path, port, match)) return inner;
        return nullptr;
    }

    static bool pendingInput(const GroupProgram::Slot& slot) {
        return slot.kind == GroupProgram::Slot::Kind::Const && slot.value->pending;
    }

    static bool groupedReport(const GroupProgram::Slot& slot) {
        return slot.kind == GroupProgram::Slot::Kind::Fail &&
               slot.failure->key == "engine.errors.reportGrouped";
    }

    // An op output's size before anything runs, when its spec says it up front (1.4)
    std::optional<uint64_t> staticSize(const NodeId& id, size_t port, int depth = 0) {
        if (depth > 64) return std::nullopt;
        NodeId node = id;
        size_t p = port;
        if (!resolve(node, p, nullptr)) return std::nullopt;
        const Node& n = *graph.node(node);
        if (n.kind == Node::Kind::Input) {
            if (!n.value || n.value->pending || n.value->failure) return std::nullopt;
            return n.value->rope.size();
        }
        if (n.kind == Node::Kind::Chain) return std::nullopt; // a group node's value is whole
        if (repeating(n)) return std::nullopt; // its passes' sizes aren't known up front
        if (lifted(n)) return std::nullopt;    // a list's size isn't known up front
        // outputSize is the first output's (an AEAD's tag isn't its ciphertext's size)
        if (p != 0) return std::nullopt;
        const OutputSize& os = n.spec->outputSize;
        if (!os.exact) return std::nullopt;
        if (os.kind == OutputSize::Kind::Fixed) return os.fixed;
        if (n.spec->inputs.empty()) return std::nullopt;
        const Wire* w = graph.wireInto(node, n.spec->inputs[0].id);
        if (!w) return std::nullopt;
        auto in =
            staticSize(w->from.node, portIndex(*graph.node(w->from.node), w->from.port), depth + 1);
        if (!in) return std::nullopt;
        int64_t out = os.forInput(*in);
        if (out < 0) return std::nullopt;
        return static_cast<uint64_t>(out);
    }

    using SizeBounds = std::map<std::pair<NodeId, size_t>, uint64_t>;

    // The bytes the node's output is bounded by, for an output budget in a fused run
    uint64_t sizeBound(const NodeId& id, size_t port) {
        SizeBounds known; // an op with two inputs may meet a node by many ways
        return sizeBound(id, port, 0, known);
    }

    uint64_t sizeBound(const NodeId& id, size_t port, int depth, SizeBounds& known) {
        if (auto s = staticSize(id, port)) return *s;
        if (depth > 64) return kAll;
        NodeId node = id;
        size_t p = port;
        if (!resolve(node, p, nullptr)) return kAll;
        const Node& n = *graph.node(node);
        if (n.kind == Node::Kind::Input || n.kind == Node::Kind::Chain || n.spec->inputs.empty() ||
            repeating(n) || lifted(n))
            return kAll;
        if (auto it = known.find({node, p}); it != known.end()) return it->second;
        // A budget's ratio is of all the inputs together (prepareRun), a size's of the first, and
        // it is the first output's
        uint64_t first = kAll, all = 0;
        for (size_t k = 0; k < n.spec->inputs.size(); ++k) {
            const Wire* w = graph.wireInto(node, n.spec->inputs[k].id);
            if (!w) continue;
            uint64_t in = sizeBound(
                w->from.node, portIndex(*graph.node(w->from.node), w->from.port), depth + 1, known);
            if (k == 0) first = in;
            all = in > kAll - all ? kAll : all + in;
        }
        uint64_t bound = outputBudget(effectiveLimits(*n.spec, n.limits), all);
        if (p == 0 && first != kAll) {
            int64_t os = n.spec->outputSize.forInput(first);
            if (os >= 0) bound = std::min(bound, static_cast<uint64_t>(os));
        }
        return known[{node, p}] = bound;
    }

    // The number of readers of a node's output, through bypassed nodes and chains
    size_t effectiveReaders(const NodeId& id, const std::string& port, int depth = 0) const {
        if (depth > 64) return 2;
        size_t count = 0;
        for (const Wire* w : graph.readers(id, port)) {
            const Node* to = graph.node(w->to.node);
            int from, out;
            if (to && to->kind == Node::Kind::Op && to->spec && to->bypass &&
                to->spec->bypassPair(from, out) &&
                to->spec->inputs[static_cast<size_t>(from)].id == w->to.port) {
                count += effectiveReaders(to->id, to->spec->outputs[static_cast<size_t>(out)].id,
                                          depth + 1);
            } else if (to && keptChain(*to) && to->bypass && to->def->pairFrom == w->to.port) {
                count += effectiveReaders(to->id, to->def->pairTo, depth + 1);
            } else {
                ++count;
            }
        }
        return count;
    }

    // The readers of a value: those of every node that makes it, as they share its run
    size_t valueReaders(const ValueKey& key) {
        auto same = makers.find(key);
        if (same == makers.end()) return 0;
        size_t count = 0;
        for (const NodeId& maker : same->second) {
            const Node* n = graph.node(maker);
            if (!n->spec) continue;
            for (size_t p = 0; p < n->spec->outputs.size(); ++p) {
                if (valueKey(maker, p) == key)
                    count += effectiveReaders(maker, n->spec->outputs[p].id);
            }
        }
        return count;
    }

    // Whether a job may wait for a run in the table. Not for a value within a fused run: that run
    // ends only with its last stage, whose key or another side input may need the very same value,
    // also through a job that plans as it goes (a Repeat's passes), and both would wait for ever.
    // The job makes the value itself then. So a job waits only for runs its own values are made
    // from, and those can't wait for it in turn.
    static bool mayWaitFor(const Run& r) {
        if (!r.job) return true;
        if (r.job->cancel.cancelled()) return false;
        if (r.job->kind != Job::Kind::Fused) return true;
        const size_t end = std::min(r.job->stages.size(), r.job->keep);
        if (!end) return false; // being planned: this is one of its own inputs
        for (auto& out : r.job->stages[end - 1]->outs) {
            if (out.get() == &r) return true;
        }
        return false;
    }

    // What a job's planning leaves for after it, first to last
    using PlanSteps = std::vector<std::function<void()>>;

    void leave(PlanSteps steps) {
        toPlan.insert(toPlan.end(), std::make_move_iterator(steps.rbegin()),
                      std::make_move_iterator(steps.rend()));
    }

    // Runs `first`, which plans jobs, and all it leaves: a job's inputs one after another, each
    // with all before it, then the job's own end, as plain calls would go, which need a stack as
    // deep as the row of nodes is long
    template <class First>
    auto planned(First first) {
        const size_t before = toPlan.size();
        try {
            auto made = first();
            while (toPlan.size() > before) {
                auto step = std::move(toPlan.back());
                toPlan.pop_back();
                step();
            }
            return made;
        } catch (...) {
            toPlan.resize(before);
            throw;
        }
    }

    // The run of a node's output: in progress, from the cache, a new job's, or failed. A ticket
    // takes any run of the value, a job one it may wait for
    RunPtr plan(const NodeId& id, size_t port, bool forTicket = false) {
        return planned([&] { return startPlan(id, port, forTicket); });
    }

    // `plan`, with a new job's inputs still to plan (`leave`)
    RunPtr startPlan(const NodeId& id, size_t port, bool forTicket = false) {
        NodeId node = id;
        size_t p = port;
        Failure why;
        auto vk = valueKey(id, port);
        if (!resolve(node, p, &why)) {
            KeyHasher h;
            h.add(std::string("bm.failed")).add(id).add(static_cast<uint64_t>(port));
            return failedRun(vk ? *vk : h.finish(), id, why);
        }
        const Node& n = *graph.node(node);
        if (n.kind == Node::Kind::Input) {
            if (!n.value) {
                KeyHasher h;
                h.add(std::string("bm.novalue")).add(node);
                return failedRun(h.finish(), node,
                                 {"engine.errors.inputMissing", {{"name", node}}, node});
            }
            if (n.value->pending) return waitingInput(*vk, node);
            if (const auto& refused = n.value->failure)
                return failedRun(*vk, node, {failureKey(refused->error), refused->values, node});
            auto r = completeRun(*vk, node, 0, n.value->rope);
            r->input = true;
            r->formats = n.value->formats;
            return r;
        }
        if (keptChain(n)) {
            auto program = programOf(node);
            if (p < program->outputs.size()) {
                const int output = program->outputs[p].second;
                if (auto* failed = groupSlot(*program, output, groupedReport)) {
                    const auto& cause = *failed->failure;
                    return failedRun(*vk, node, {cause.key, cause.values, cause.node});
                }
                if (groupSlot(*program, output, pendingInput)) return waitingInput(*vk, node);
            }
        }
        if (auto it = runs.find(*vk); it != runs.end()) {
            // A run whose job is cancelled, but still in its slice, ends without a value: a new
            // job makes it instead (the cancelled one leaves the new run in the table)
            const RunPtr& r = it->second;
            if (forTicket ? !r->job || !r->job->cancel.cancelled() : mayWaitFor(*r)) return r;
        }
        // From the cache (a value cut at a limit is cached under its key, which has the limits)
        Rope value;
        if (cache.get(*vk, value)) {
            countHit(*runKey(node));
            auto r = completeRun(*vk, node, p, std::move(value));
            if (auto c = cutInfo.find(*vk); c != cutInfo.end()) {
                r->cut = true;
                r->cutLimit = c->second.first;
                r->cutValue = c->second.second;
            }
            return r;
        }
        cancelledKeys.erase(*vk);
        return newJob(node, p);
        // newJob registers the node's outputs in `runs`
    }

    void countHit(const ValueKey& runKey) {
        counts[runKey].hits++;
        total.hits++;
    }

    // Can `up` (streaming, not run yet) be fused in front of `down`, which reads its output 0?
    bool fusable(const NodeId& up, size_t upPort) {
        const Node* n = graph.node(up);
        if (!n || n->kind != Node::Kind::Op || !n->spec || n->bypass) return false;
        if (repeating(*n)) return false; // its value comes from its passes, whole
        if (lifted(*n)) return false;    // its value comes from its items, whole
        if (n->spec->shape != Shape::Streaming || upPort != 0) return false;
        // Its output is held until it ends: no stage may read it before
        if (n->spec->holdsFor(n->params)) return false;
        // Several readers: the output is shared, so it ends its own run (the fusion policy)
        auto vk = valueKey(up, 0);
        if (!vk || valueReaders(*vk) != 1) return false;
        for (size_t p = 1; p < n->spec->outputs.size(); ++p) {
            if (graph.readerCount(up, n->spec->outputs[p].id)) return false;
        }
        // A request names it: its value must exist on its own
        if (requestedKeys.count(*vk)) return false;
        return !runs.count(*vk) && !cache.contains(*vk);
    }

    // The main input's port of an op: the bypass pair's input, else its first input
    static int mainInput(const OpSpec& s) {
        int from, to;
        if (s.bypassPair(from, to)) return from;
        return s.inputs.empty() ? -1 : 0;
    }

    std::unique_ptr<Stage> makeStage(const NodeId& id, int part = -1) {
        const Node& n = *graph.node(id);
        auto st = std::make_unique<Stage>();
        st->node = id;
        st->part = part;
        st->spec = n.spec;
        st->params = paramsFor(n, part);
        st->limits = effectiveLimits(*n.spec, n.limits);
        st->runKey = runKey(id, part);
        if (part >= 0) st->alsoCount = *runKey(id);
        st->mainIndex = mainInput(*n.spec);
        st->outTypes = stageTypes(n);
        st->inTypes = graph.typing(n).inputs;
        st->listParams = graph.typing(n).listParams;
        for (size_t p = 0; p < n.spec->outputs.size(); ++p) {
            auto r = outputRun(n, p, outputKey(st->runKey, p), part);
            r->held = n.spec->holdsFor(n.params);
            st->outs.push_back(r);
        }
        return st;
    }

    // A stage's outputs' types: the graph's, or one item's run's when it runs per item
    std::vector<VType> stageTypes(const Node& n) const {
        std::vector<VType> out;
        const Typing& ty = graph.typing(n);
        if (!ty.ok) return out;
        for (size_t p = 0; p < ty.outputs.size(); ++p)
            out.push_back(ty.lifted && !ty.leftOutAt(p) ? VType(ty.outputs[p].base)
                                                        : ty.outputs[p]);
        return out;
    }

    // ---- outputs a stage doesn't make -----------------------------------------------------------

    // The output made apart that `port` of an op is, or -1
    static int partOf(const Node& n, size_t port) {
        return n.spec && port < n.spec->outputs.size() && n.spec->outputs[port].apart
                   ? static_cast<int>(port)
                   : -1;
    }

    // Whether a run made apart leaves this parameter of the op alone
    static bool unread(const OpSpec& s, int part, const std::string& param) {
        if (part < 0) return false;
        for (int k : s.outputs[static_cast<size_t>(part)].without)
            if (s.params[static_cast<size_t>(k)].id == param) return true;
        return false;
    }

    static RawParams paramsFor(const Node& n, int part) {
        RawParams out = n.params;
        if (part >= 0)
            std::erase_if(out, [&](const auto& p) { return unread(*n.spec, part, p.first); });
        return out;
    }

    // The run of output `p` for a stage of an op that makes `part`: new, or absent
    RunPtr outputRun(const Node& n, size_t p, const ValueKey& key, int part) {
        auto r = std::make_shared<Run>();
        r->serial = nextRun++;
        r->key = key;
        r->node = n.id;
        r->port = p;
        const ErrorId* why = lifted(n) ? graph.typing(n).leftOutAt(p) : nullptr;
        if (!why && partOf(n, p) == part) return r;
        r->absent = r->failed = true;
        if (why)
            r->failure = {std::string("engine.errors.") + why->name, Graph::leftOutValues(n), n.id};
        return r;
    }

    void enter(const RunPtr& r, const JobPtr& job) {
        if (r->absent) return;
        r->job = job;
        runs[r->key] = r;
    }

    // The output that stands for a node: its first, or the first that its run per item gives
    size_t mainOutput(const Node& n) const {
        if (!lifted(n)) return 0;
        const Typing& ty = graph.typing(n);
        for (size_t p = 0; p < ty.outputs.size(); ++p)
            if (!ty.leftOutAt(p) && !(n.spec && n.spec->outputs[p].internal)) return p;
        return 0;
    }

    // The runs a stage reads besides its main input: other inputs and wired parameters
    void planSides(Stage& st, bool includeMain) {
        planned([&] {
            PlanSteps steps;
            addSides(st, includeMain, steps);
            leave(std::move(steps));
            return true;
        });
    }

    void addSides(Stage& st, bool includeMain, PlanSteps& steps) {
        const Node& n = *graph.node(st.node);
        auto plug = [&](const std::string& port) {
            const Wire* w = graph.wireInto(st.node, port);
            if (!w || unread(*n.spec, st.part, port)) return;
            steps.push_back([this, &st, port, source = sourceOf(*w)] {
                st.sides[port] = startPlan(source.first, source.second);
            });
        };
        for (size_t i = 0; i < n.spec->inputs.size(); ++i) {
            if (static_cast<int>(i) == st.mainIndex && !includeMain) continue;
            plug(n.spec->inputs[i].id);
        }
        for (auto& p : n.spec->params) {
            if (p.wirable) plug(p.id);
        }
    }

    // A port constraint broken by a size known before anything runs (1.4): the node's error
    std::optional<Failure> staticConstraint(const NodeId& id) {
        const Node& n = *graph.node(id);
        auto check = [&](const std::string& port, const Constraint& c) -> std::optional<Failure> {
            const Wire* w = graph.wireInto(id, port);
            if (!w || !c.any()) return std::nullopt;
            if (liftedPort(n, port)) return std::nullopt; // per item, as it runs
            auto size =
                staticSize(w->from.node, portIndex(*graph.node(w->from.node), w->from.port));
            if (!size) return std::nullopt;
            try {
                checkLength(port, c, *size);
            } catch (const OpError& e) {
                return Failure{e.key(n.spec->id), e.values(), id};
            }
            return std::nullopt;
        };
        for (auto& p : n.spec->inputs) {
            if (auto f = check(p.id, p.constraint)) return f;
        }
        for (auto& p : n.spec->params) {
            if (p.wirable) {
                if (auto f = check(p.id, p.portConstraint)) return f;
            }
        }
        return std::nullopt;
    }

    // A job that makes `id`'s outputs, with the streaming nodes before it fused in
    // A job for a node's run; returns the run of its output `port` (every output is registered:
    // an op with two outputs, Query's matches and count, makes both in one run). It leaves its
    // inputs to plan (`planned`), as the jobs of a list and of a chain do
    RunPtr newJob(const NodeId& id, size_t port) {
        const Node& n = *graph.node(id);
        auto vk = *valueKey(id, port);
        if (keptChain(n)) {
            const Typing& ty = graph.typing(n);
            if (!ty.ok) {
                auto r = failedRun(vk, id,
                                   {std::string("engine.errors.") + ty.error->name, ty.values, id});
                runs[vk] = r;
                return r;
            }
            if (repeating(n)) return newRepeatJob(id, port);
            auto outs = newGroupJob(id, *runKey(id), nullptr, std::nullopt, 0);
            return outs.at(port);
        }
        if (repeating(n)) return newRepeatJob(id, port);
        if (lifted(n)) return newLiftJob(id, port);
        if (auto f = staticConstraint(id)) {
            auto r = failedRun(vk, id, *f);
            runs[vk] = r;
            return r;
        }
        auto job = std::make_shared<Job>();
        job->order = nextOrder++;
        std::vector<std::unique_ptr<Stage>> row;
        row.push_back(makeStage(id, partOf(n, port)));
        if (n.spec->shape == Shape::Streaming) {
            job->kind = Job::Kind::Fused;
            // Walk upstream along the main inputs while the fusion policy allows
            for (;;) {
                Stage& head = *row.front();
                if (head.mainIndex < 0) break;
                const Wire* w = graph.wireInto(head.node, head.spec->inputs[head.mainIndex].id);
                if (!w) break;
                NodeId up = w->from.node;
                size_t upPort = portIndex(*graph.node(up), w->from.port);
                if (!resolve(up, upPort, nullptr) || !fusable(up, upPort)) break;
                if (staticConstraint(up)) break;
                row.insert(row.begin(), makeStage(up));
            }
        } else {
            job->kind = Job::Kind::Whole;
        }
        // Register the outputs first: planning upstream can't come back here (no cycles)
        for (auto& st : row) {
            for (auto& r : st->outs) enter(r, job);
        }
        RunPtr made = runs[vk];
        // The head's main input, and every stage's other inputs
        PlanSteps steps;
        for (size_t i = 0; i < row.size(); ++i) {
            Stage& st = *row[i];
            bool whole = job->kind == Job::Kind::Whole;
            addSides(st, whole, steps);
            if (st.mainIndex < 0) continue;
            const Wire* w = graph.wireInto(st.node, st.spec->inputs[st.mainIndex].id);
            if (!w) continue;
            const Output source = sourceOf(*w);
            if (i == 0 && !whole)
                steps.push_back(
                    [this, &st, source] { st.main = startPlan(source.first, source.second); });
            st.inputBound = sizeBound(source.first, source.second);
        }
        for (size_t i = 1; i < row.size(); ++i) row[i]->feeder = row[i - 1]->outs[0];
        // The job has its stages only then (`mayWaitFor`)
        steps.push_back([this, job, stages = std::make_shared<decltype(row)>(std::move(row))] {
            job->stages = std::move(*stages);
            jobs.push_back(job);
        });
        leave(std::move(steps));
        return made;
    }

    // ---- lists ----------------------------------------------------------------------------------

    // A node run per item's job: one stage, every input (its lists too) read whole before it
    // starts. The items run in stepLift.
    RunPtr newLiftJob(const NodeId& id, size_t port) {
        const Node& n = *graph.node(id);
        auto vk = *valueKey(id, port);
        if (auto f = staticConstraint(id)) {
            auto r = failedRun(vk, id, *f);
            runs[vk] = r;
            return r;
        }
        auto job = std::make_shared<Job>();
        job->kind = Job::Kind::Lift;
        job->order = nextOrder++;
        job->lift = std::make_unique<LiftJob>();
        prepareLift(*job->lift, n);
        auto st = makeStage(id);
        st->liftedPorts = job->lift->ports;
        for (auto& r : st->outs) enter(r, job);
        RunPtr made = runs[vk];
        PlanSteps steps;
        addSides(*st, true, steps);
        finishLater(job, std::move(st), steps);
        leave(std::move(steps));
        return made;
    }

    // The last of a job's steps: with all its inputs, it's one of the jobs to run
    void finishLater(const JobPtr& job, std::unique_ptr<Stage> stage, PlanSteps& steps) {
        steps.push_back(
            [this, job, st = std::make_shared<std::unique_ptr<Stage>>(std::move(stage))] {
                job->stages.push_back(std::move(*st));
                jobs.push_back(job);
            });
    }

    // Under mu. Remembers a run's item keys for its recipe, the oldest recipe going first
    void keepMemo(const ValueKey& base, std::shared_ptr<const LiftMemo> memo) {
        auto it = liftMemos.find(base);
        if (it == liftMemos.end()) liftMemoOrder.push_back(base);
        liftMemos[base] = std::move(memo);
        while (liftMemoOrder.size() > kLiftMemos) {
            liftMemos.erase(liftMemoOrder.front());
            liftMemoOrder.erase(liftMemoOrder.begin());
        }
    }

    // ---- repeat ---------------------------------------------------------------------------------

    // A repeating node's job: one stage, its outputs, made from its passes when it ends. Nothing
    // is planned until something asks for the value (stepRepeat). `upTo`, of an instance: that
    // pass's value alone, for a probe (passAgain).
    RunPtr newRepeatJob(const NodeId& id, size_t port, uint64_t upTo = 0) {
        const Node& n = *graph.node(id);
        auto job = std::make_shared<Job>();
        job->kind = Job::Kind::Repeat;
        job->order = nextOrder++;
        job->repeat = std::make_unique<RepeatJob>();
        RepeatJob& rr = *job->repeat;
        rr.mode = *n.repeat;
        if (upTo) {
            rr.forProbe = true;
            rr.mode.until = RepeatMode::Until::Count;
            rr.mode.max = upTo;
            rr.mode.text = false;
            rr.mode.pass = 0;
        }
        std::unique_ptr<Stage> st;
        if (keptChain(n)) {
            // A chain's pair: its main input's port, its main output's index
            auto prog = programOf(id);
            rr.from = 0;
            rr.to = prog->pairTo;
            VType t = n.def->outputs[static_cast<size_t>(rr.to)].valueType;
            rr.list = lifted(n) || t.list;
            rr.oneInput = lifted(n) && !liftedPortOf(*prog, prog->pairFrom);
            rr.textRule = rr.mode.text && (t.base == ValueType::Bytes || t.base == ValueType::Text);
            st = std::make_unique<Stage>();
            st->node = id;
            st->runKey = upTo ? passAgainKey(id, upTo) : *runKey(id);
            st->limits = prog->limits;
            if (upTo) st->limits.timeMs = -1; // it ran before, within the node's time
            for (size_t p = 0; p < n.def->outputs.size(); ++p) {
                auto r = std::make_shared<Run>();
                r->serial = nextRun++;
                r->key = outputKey(st->runKey, p);
                r->node = id;
                r->port = p;
                st->outs.push_back(r);
            }
        } else {
            n.spec->repeatPair(rr.from, rr.to);
            ValueType t = n.spec->outputs[static_cast<size_t>(rr.to)].type;
            rr.textRule = rr.mode.text && (t == ValueType::Bytes || t == ValueType::Text);
            rr.list = lifted(n); // a list's passes: the text rule and `same` look at its items
            rr.oneInput = rr.list && !liftedPort(n, pairInPort(n, rr));
            st = makeStage(id);
        }
        rr.facts.on = true;
        st->mainIndex = rr.from;
        for (auto& r : st->outs) enter(r, job);
        RunPtr asked = st->outs[port];
        job->stages.push_back(std::move(st));
        jobs.push_back(job);
        return asked;
    }

    ValueKey passAgainKey(const NodeId& id, uint64_t pass) {
        KeyHasher h;
        return h.add(std::string("bm.repeat.pass")).add(*runKey(id)).add(pass).finish();
    }

    // Under mu. The value of a repeating instance's pass that ran and isn't kept, in its pair's
    // output: the passes run again up to it. The probes of one pass share the run.
    RunPtr passAgain(const NodeId& id, uint64_t pass) {
        const auto port = static_cast<size_t>(programOf(id)->pairTo);
        const ValueKey key = outputKey(passAgainKey(id, pass), port);
        if (auto it = runs.find(key); it != runs.end() && !givenUp(*it->second) &&
                                      (!it->second->job || !it->second->job->cancel.cancelled()))
            return it->second;
        Rope v;
        if (cache.get(key, v)) return completeRun(key, id, port, std::move(v));
        return newRepeatJob(id, port, pass);
    }

    // Under mu. A pass has ended. What's kept of the passes would grow with their number: past the
    // first ones, only the latest stay. Another is worked out again when it's asked for.
    void passEnded(RepeatJob& rr, const std::vector<RunPtr>& outs) {
        if (rr.pass <= kPassesKept) return;
        PassKeys keys{rr.runKey, {}, outs[static_cast<size_t>(rr.to)]->byContent};
        for (auto& r : outs) keys.outs.push_back(r->key);
        rr.latest.push_back(std::move(keys));
        if (rr.latest.size() <= kPassesKept) return;
        forgetPass(rr.latest.front());
        rr.latest.pop_front();
    }

    void forgetPass(const PassKeys& pass) {
        for (auto& key : pass.outs) {
            if (makers.count(key)) return; // a node's own value too
        }
        for (size_t p = 0; p < pass.outs.size(); ++p) {
            const ValueKey& key = pass.outs[p];
            if (cache.forget(key)) cutInfo.erase(key);
            if (pass.byContent) cache.forget(outputKey(*pass.byContent, p));
            textMemo.erase(key);
            if (auto it = runs.find(key); it != runs.end() && it->second->failed) runs.erase(it);
        }
        if (pass.byContent) liftFacts.erase(*pass.byContent);
        liftFacts.erase(pass.run);
        counts.erase(pass.run);
    }

    // Under mu. The outputs of the pass under way (rr.pass): in progress, from the cache, or a
    // new job's. Pass 1 is the op's own run on the node's input; pass k reads pass k-1's output.
    std::vector<RunPtr> planPass(Job& j) {
        Stage& head = *j.stages[0];
        RepeatJob& rr = *j.repeat;
        const Node& n = *graph.node(head.node);
        RunPtr mainRun;
        ValueKey rk;
        if (rr.pass == 1) {
            rk = baseRunKey(head.node);
            const std::string port = pairInPort(n, rr);
            if (const Wire* w = graph.wireInto(head.node, port)) {
                mainRun = plan(w->from.node, portIndex(*graph.node(w->from.node), w->from.port));
            } else if (keptChain(n)) {
                // Nothing wired into a chain's main input: its default, else no input
                auto prog = programOf(head.node);
                if (prog->pairDefault) {
                    mainRun =
                        completeRun(prog->pairDefault->key, head.node, 0, prog->pairDefault->rope);
                    mainRun->input = true;
                }
            }
            rr.input = mainRun;
        } else {
            mainRun = rr.prev[static_cast<size_t>(rr.to)];
            rk = opKey(head.node, &mainRun->key);
        }
        rr.runKey = rk;
        size_t outs = outCount(n);
        std::vector<RunPtr> found(outs);
        bool hits = true, all = true;
        for (size_t p = 0; p < outs; ++p) {
            ValueKey vk = outputKey(rk, p);
            if (auto none = emptyRun(n, p, vk)) {
                found[p] = none;
                continue;
            }
            if (auto it = runs.find(vk); it != runs.end() && mayWaitFor(*it->second)) {
                found[p] = it->second;
                hits = hits && it->second->complete;
                continue;
            }
            Rope v;
            if (cache.get(vk, v)) {
                found[p] = completeRun(vk, head.node, p, std::move(v));
                if (auto c = cutInfo.find(vk); c != cutInfo.end()) {
                    found[p]->cut = true;
                    found[p]->cutLimit = c->second.first;
                    found[p]->cutValue = c->second.second;
                }
                continue;
            }
            all = false;
        }
        if (all) {
            if (hits) {
                countHit(rk);
                counts[head.runKey].hits++;
            }
            return found;
        }
        return newPassJob(j, rk, mainRun);
    }

    // A repeat's pair input port: the op's, or the chain's main input
    std::string pairInPort(const Node& n, const RepeatJob& rr) {
        if (keptChain(n)) return programOf(n.id)->pairFrom;
        return n.spec->inputs[static_cast<size_t>(rr.from)].id;
    }

    static size_t outCount(const Node& n) {
        if (keptChain(n)) return n.def->outputs.size();
        return n.spec ? n.spec->outputs.size() : 0;
    }

    // Under mu. A pass's own job: the node's op on the pass before's output (or the node's input),
    // the other inputs as the graph wires them. Never fused: the pass needs its whole input.
    std::vector<RunPtr> newPassJob(Job& coord, const ValueKey& rk, const RunPtr& mainRun) {
        Stage& head = *coord.stages[0];
        const RepeatJob& rr = *coord.repeat;
        const Node& n = *graph.node(head.node);
        // A chain's pass: a group job's run of its definition on the pass before's output
        if (keptChain(n)) {
            return planned([&] {
                return newGroupJob(head.node, rk, mainRun, head.runKey, coord.priority,
                                   rr.pass > 1);
            });
        }
        auto job = std::make_shared<Job>();
        job->order = nextOrder++;
        job->priority = coord.priority;
        job->kind = n.spec->shape == Shape::Streaming ? Job::Kind::Fused : Job::Kind::Whole;
        if (lifted(n)) {
            // Repeat on a list: each pass runs on the whole list, item by item
            job->kind = Job::Kind::Lift;
            job->lift = std::make_unique<LiftJob>();
            prepareLift(*job->lift, n);
            if (rr.pass > 1) pairList(job->lift->ports, pairInPort(n, rr));
        }
        auto st = std::make_unique<Stage>();
        st->node = head.node;
        st->spec = n.spec;
        st->params = n.params;
        st->limits = effectiveLimits(*n.spec, n.limits);
        st->runKey = rk;
        st->mainIndex = rr.from;
        st->alsoCount = head.runKey;
        st->outTypes = stageTypes(n);
        st->inTypes = graph.typing(n).inputs;
        st->listParams = graph.typing(n).listParams;
        if (job->lift) st->liftedPorts = job->lift->ports;
        std::vector<RunPtr> outs;
        for (size_t p = 0; p < n.spec->outputs.size(); ++p) {
            auto r = outputRun(n, p, outputKey(rk, p), -1);
            enter(r, job);
            st->outs.push_back(r);
            outs.push_back(r);
        }
        planSides(*st, false);
        st->main = mainRun;
        if (mainRun && mainRun->complete) {
            st->inputBound = mainRun->produced.size();
        } else if (rr.pass == 1) {
            const std::string& port = n.spec->inputs[static_cast<size_t>(rr.from)].id;
            if (const Wire* w = graph.wireInto(head.node, port))
                st->inputBound =
                    sizeBound(w->from.node, portIndex(*graph.node(w->from.node), w->from.port));
        }
        job->stages.push_back(std::move(st));
        jobs.push_back(job);
        return outs;
    }

    // The passes, one after another. A pass found done (the cache) is looked at at once; one
    // being made is waited on. After each pass: its facts, then the stop rules, in this order: a
    // failure, the text rule, `same`, `count`, the pass limit, the time limit.
    StepResult stepRepeat(Job& j, size_t& used) {
        used = 1;
        Stage& head = *j.stages[0];
        RepeatJob& rr = *j.repeat;
        auto to = static_cast<size_t>(rr.to);
        for (int round = 0; round < 16; ++round) {
            std::vector<RunPtr> outs;
            RunPtr input;
            {
                std::lock_guard<std::mutex> l(mu);
                if (j.cancel.cancelled()) {
                    abandon(j, 0, true);
                    return StepResult::Finished;
                }
                if (!rr.begun) {
                    if (wantsMet(j)) return StepResult::Suspended;
                    rr.begun = true;
                    rr.started = Clock::now();
                    if (auto done = fromPasses(j)) return *done;
                    if (rr.pass == 0) rr.pass = 1;
                    rr.cur = planPass(j);
                }
                // A pass whose job gave it up (a cancel): planned again
                if (givenUp(*rr.cur[to])) rr.cur = planPass(j);
                head.main = rr.cur[to];
                const Node& n = *graph.node(head.node);
                for (size_t p = 0; p < rr.cur.size(); ++p) {
                    const RunPtr& r = rr.cur[p];
                    if (r->failed && !r->outputBudgetFailed && !emptyRun(n, p, r->key))
                        return passFailed(j, ofPass(*r, head.node));
                }
                // The size limit: a pass after the first past it isn't kept, and one being
                // made stops there, not at its end
                if (rr.pass > 1 && rr.cur[to]->produced.size() > sizeLimit(rr)) {
                    if (auto pj = rr.cur[to]->job) cancelJob(pj);
                    rr.facts.passes = rr.pass;
                    return finishRepeat(j, rr.prev, rr.pass - 1, "size", true);
                }
                for (auto& r : rr.cur) raiseWant(r, kAll, j.priority);
                for (auto& r : rr.cur) {
                    if (r->complete || r->failed) continue;
                    j.waitingOn = r;
                    // The pass's output, chunk by chunk, so the size limit is seen as it's crossed
                    j.waitingMain = rr.pass > 1 && r == rr.cur[to];
                    j.fed = r->produced.size();
                    r->waiters.push_back(jobOf(j));
                    return StepResult::Waiting;
                }
                if (rr.cur[to]->outputBudgetFailed) {
                    const auto& failure = rr.cur[to]->failure;
                    if (rr.mode.until == RepeatMode::Until::Fails && rr.pass > 1)
                        return passFailed(j, failure);
                    rr.facts.passes = rr.pass;
                    rr.facts.errorKey = failure.key;
                    rr.facts.errorValues = failure.values;
                    return finishRepeat(j, rr.cur, rr.pass, "error", false);
                }
                outs = rr.cur;
                input = rr.pass == 1 ? rr.input : rr.prev[to];
            }
            // The pass's value is complete: what the rules need, outside the lock
            const Rope& v = outs[to]->produced;
            RepeatPass fact;
            fact.size = v.size();
            fact.head.resize(static_cast<size_t>(std::min<uint64_t>(kRepeatHead, v.size())));
            if (!fact.head.empty()) v.read(0, fact.head.size(), fact.head.data());
            std::optional<bool> text;
            if (rr.textRule) {
                std::lock_guard<std::mutex> l(mu);
                if (auto it = textMemo.find(outs[to]->key); it != textMemo.end()) text = it->second;
            }
            if (rr.textRule && !text) text = rr.list ? readableItems(v) : readableText(v);
            Rope before = input && input->complete ? input->produced : Rope();
            bool same = rr.mode.until == RepeatMode::Until::Same &&
                        samePass(before, v, rr.list, rr.pass == 1 && rr.oneInput);
            std::lock_guard<std::mutex> l(mu);
            if (j.cancel.cancelled()) {
                abandon(j, 0, true);
                return StepResult::Finished;
            }
            if (text) textMemo[outs[to]->key] = *text;
            uint64_t k = rr.pass;
            RepeatStatus& f = rr.facts;
            f.passes = k;
            if (f.list.size() < kRepeatListMax) f.list.push_back(std::move(fact));
            if (rr.mode.pass == k) rr.chosen = outs;
            if (rr.known && rr.stopAt == k) return finishKnown(j, outs, *rr.known);
            if (outs[to]->cut) return finishRepeat(j, outs, k, outs[to]->cutLimit, true);
            if (text && !*text) {
                // Stopped before this pass: the one before is the last (pass 1 is kept)
                if (k > 1) return finishRepeat(j, rr.prev, k - 1, "text", false);
                return finishRepeat(j, outs, 1, "text", false);
            }
            if (same) {
                if (k > 1) return finishRepeat(j, rr.prev, k - 1, "same", false);
                return finishRepeat(j, outs, 1, "same", false);
            }
            if (rr.mode.until == RepeatMode::Until::Count && k >= rr.mode.max)
                return finishRepeat(j, outs, k, "count", false);
            if (k >= rr.mode.max) return finishRepeat(j, outs, k, "max", true);
            // Passes run again ended within the time once
            if (!rr.known && head.limits.timeMs >= 0 &&
                Clock::now() - rr.started >= std::chrono::milliseconds(head.limits.timeMs)) {
                return finishRepeat(j, outs, k, "time", true);
            }
            passEnded(rr, outs);
            rr.prev = std::move(outs);
            rr.pass = k + 1;
            rr.cur = planPass(j);
            head.main = rr.cur[to];
        }
        return StepResult::Ready;
    }

    // The size limit: the mode's, or the larger of 64 MiB and 4 times pass 1's
    // input
    static uint64_t sizeLimit(const RepeatJob& rr) {
        if (rr.mode.maxSize) return rr.mode.maxSize;
        if (rr.knownLimit) return rr.knownLimit;
        uint64_t in = rr.input && rr.input->complete ? rr.input->produced.size() : 0;
        return std::max<uint64_t>(kRepeatDefaultSize, in > UINT64_MAX / 4 ? UINT64_MAX : in * 4);
    }

    // The passes' key: the op's own (pass 1's) with the pair and the stop rules, without `pass`
    ValueKey passesKey(const NodeId& id, const RepeatMode& m) {
        KeyHasher h;
        h.add(std::string("bm.repeat.chain")).add(baseRunKey(id));
        addPair(h, *graph.node(id));
        h.add(std::string(repeatUntilName(m.until))).add(m.max).add(uint64_t{m.text});
        h.add(m.maxSize);
        return h.finish();
    }

    // Under mu. Passes run before (another `pass`): the pass asked for, from the cache, keyed
    // through the passes before it (their recipes, no values). When it isn't there the passes run
    // again up to it, from the nearest one before it that is: their values don't depend on where
    // the walk began, and why it ended is known.
    std::optional<StepResult> fromPasses(Job& j) {
        Stage& head = *j.stages[0];
        RepeatJob& rr = *j.repeat;
        auto memo = passMemos.end();
        uint64_t want = rr.mode.max; // of a probe's: it ran, within the limits
        uint64_t limit = UINT64_MAX;
        if (!rr.forProbe) {
            memo = passMemos.find(passesKey(head.node, rr.mode));
            if (memo == passMemos.end() || memo->second.facts.last == 0) return std::nullopt;
            const RepeatStatus& known = memo->second.facts;
            if (known.stop == "time") return std::nullopt; // the machine's: run again
            want = rr.mode.pass == 0 || rr.mode.pass > known.last ? known.last : rr.mode.pass;
            limit = memo->second.sizeLimit;
        }
        const Node& n = *graph.node(head.node);
        const auto to = static_cast<size_t>(rr.to);
        ValueKey rk = baseRunKey(head.node);
        uint64_t near = 0;
        ValueKey nearKey;
        for (uint64_t k = 1; k < want; ++k) {
            ValueKey out = outputKey(rk, to);
            if (cache.contains(out)) {
                near = k;
                nearKey = out;
            }
            rk = opKey(head.node, &out);
        }
        const auto goOn = [&]() -> std::optional<StepResult> {
            Rope v;
            if (near == 0 || !cache.get(nearKey, v)) return std::nullopt;
            rr.prev.assign(outCount(n), nullptr); // a pass reads the pair's output alone
            rr.prev[to] = completeRun(nearKey, head.node, to, std::move(v));
            rr.pass = near + 1;
            rr.knownLimit = limit; // pass 1's input, which gives it, isn't read
            return std::nullopt;
        };
        if (rr.forProbe) return goOn();
        std::vector<RunPtr> outs;
        for (size_t p = 0; p < outCount(n); ++p) {
            ValueKey vk = outputKey(rk, p);
            if (auto none = emptyRun(n, p, vk)) {
                outs.push_back(none);
                continue;
            }
            Rope v;
            if (!cache.get(vk, v)) {
                rr.known = memo->second;
                rr.stopAt = want;
                return goOn();
            }
            outs.push_back(completeRun(vk, head.node, p, std::move(v)));
            if (auto c = cutInfo.find(vk); c != cutInfo.end()) {
                outs.back()->cut = true;
                outs.back()->cutLimit = c->second.first;
                outs.back()->cutValue = c->second.second;
            }
        }
        countHit(rk);
        counts[head.runKey].hits++;
        return finishKnown(j, outs, memo->second);
    }

    // Under mu. The run ends as the one before did, with the outputs of the pass the node gives
    StepResult finishKnown(Job& j, const std::vector<RunPtr>& outs, const PassesMemo& known) {
        RepeatJob& rr = *j.repeat;
        rr.facts = known.facts;
        rr.chosen = outs;
        rr.knownLimit = known.sizeLimit;
        return finishRepeat(j, outs, known.facts.last, known.facts.stop, known.cut);
    }

    // Under mu. The run ends: the node gives pass `pass`'s outputs (or the last's, `last`), with
    // its facts. A stop at the pass limit or the time limit keeps the value, marked cut.
    StepResult finishRepeat(Job& j, const std::vector<RunPtr>& last, uint64_t lastPass,
                            const std::string& stop, bool cut) {
        Stage& head = *j.stages[0];
        RepeatJob& rr = *j.repeat;
        RepeatStatus& f = rr.facts;
        f.last = lastPass;
        f.stop = stop;
        f.past = rr.mode.pass > lastPass;
        f.output = rr.mode.pass == 0 || f.past ? lastPass : rr.mode.pass;
        const std::vector<RunPtr>& from = f.output == lastPass ? last : rr.chosen;
        std::string limit = stop, value;
        if (stop == "max") {
            limit = "passes";
            value = std::to_string(rr.mode.max);
        } else if (stop == "time") {
            value = std::to_string(head.limits.timeMs);
        } else if (stop == "size") {
            limit = "passSize";
            value = std::to_string(sizeLimit(rr));
        } else if (cut) {
            value = last[static_cast<size_t>(rr.to)]->cutValue;
        }
        if (!rr.forProbe) {
            repeatFacts[head.runKey] = f;
            passMemos[passesKey(head.node, rr.mode)] = {f, cut, sizeLimit(rr), head.runKey};
        }
        head.main.reset();
        for (size_t p = 0; p < head.outs.size(); ++p) {
            const RunPtr& r = head.outs[p];
            if (r->complete || r->failed) continue;
            const RunPtr& src = from[p];
            if (src->failed) {
                r->outputBudgetFailed = src->outputBudgetFailed;
                failRun(r, src->failure);
                continue;
            }
            r->produced = src->produced;
            if (cut) {
                r->cut = true;
                r->cutLimit = limit;
                r->cutValue = value;
            }
            finishRun(r, head, false);
        }
        return StepResult::Finished;
    }

    // A pass's failure as the repeating node's: no node makes the pass's own value
    static Failure ofPass(const Run& pass, const NodeId& node) {
        Failure f = pass.failure;
        if (f.origin == pass.key) {
            if (within(f.node, f.ran)) f.node = node + f.node.substr(f.ran.size());
            f.origin.reset();
        }
        return f;
    }

    // Under mu. A pass failed. Under `fails`, a pass after the first ends the run on the pass
    // before; otherwise (pass 1, or `same` and `count`) it's the node's error.
    StepResult passFailed(Job& j, const Failure& failure) {
        Stage& head = *j.stages[0];
        RepeatJob& rr = *j.repeat;
        RepeatStatus& f = rr.facts;
        f.passes = rr.pass;
        f.errorKey = failure.key;
        f.errorValues = failure.values;
        // Passes run again had their end before: a failure now is this run's
        if (rr.mode.until == RepeatMode::Until::Fails && rr.pass > 1 && !rr.known &&
            endsRepeat(failure.key))
            return finishRepeat(j, rr.prev, rr.pass - 1, "fails", false);
        if (const Node* n = graph.node(head.node); n && keptChain(*n)) {
            // A chain's pass failing: the inner node's error, with the pass
            Failure named = failure;
            named.values.push_back({"pass", std::to_string(rr.pass)});
            named.values.push_back({"passes", std::to_string(rr.pass)});
            f.stop = rr.mode.until == RepeatMode::Until::Fails ? "fails" : "error";
            f.last = rr.pass - 1;
            repeatFacts[head.runKey] = f;
            head.main.reset();
            for (auto& r : head.outs) {
                if (!r->complete && !r->failed) failRun(r, named);
            }
            return StepResult::Finished;
        }
        f.stop = rr.mode.until == RepeatMode::Until::Fails ? "fails" : "error";
        f.last = rr.pass - 1;
        repeatFacts[head.runKey] = f;
        head.main.reset();
        for (auto& r : head.outs) {
            if (!r->complete && !r->failed) failRun(r, failure);
        }
        return StepResult::Finished;
    }

    // Under mu. A repeating node's facts for a run of its value, when `key` is the value's key
    std::optional<RepeatStatus> factsFor(const Run& r) {
        const Node* n = graph.node(r.node);
        if (!n || !repeating(*n)) return std::nullopt;
        auto vk = valueKey(r.node, r.port);
        if (!vk || *vk != r.key) return std::nullopt;
        auto it = repeatFacts.find(*runKey(r.node));
        if (it == repeatFacts.end()) return std::nullopt;
        return it->second;
    }

    // Under mu. A node run per item's facts for a run of its value
    std::optional<LiftStatus> liftFactsFor(const Run& r) {
        const Node* n = graph.node(r.node);
        if (!n || !lifted(*n)) return std::nullopt;
        auto vk = valueKey(r.node, r.port);
        if (!vk || *vk != r.key) return std::nullopt;
        auto it = liftFacts.find(*runKey(r.node));
        if (it == liftFacts.end()) return std::nullopt;
        return it->second;
    }

    // ---- chains run per item or repeating: the group job ---------------------------------------

    // Why an output has no value in any run, when a node before it, however far, has nothing in a
    // needed input or is refused; null when it can have one. A chain that reads it goes on without
    // it, as one inside a chain does (Compiler::emptyInput); one whose source fails as it runs
    // fails with it.
    const std::optional<Failure>& neverComes(const NodeId& id, size_t port) const {
        if (auto memo = nevers.find({id, port}); memo != nevers.end()) return memo->second;
        sourcesFirst(
            {id, port},
            [&](const Output& at) {
                std::vector<Output> out;
                for (const Wire* w : graph.wiresInto(at.first))
                    if (Output source = sourceOf(*w); !nevers.count(source))
                        out.push_back(std::move(source));
                return out;
            },
            [&](const Output& at) { lookForSource(at.first, at.second); });
        return nevers.at({id, port});
    }

    void lookForSource(const NodeId& id, size_t port) const {
        NodeId node = id;
        size_t p = port;
        Failure why;
        std::optional<Failure> never;
        if (!resolve(node, p, &why)) {
            never = std::move(why);
        } else if (const Node& n = *graph.node(node); n.kind == Node::Kind::Op) {
            for (const Wire* w : graph.wiresInto(node)) {
                const int input = n.spec->inputIndex(w->to.port);
                if (input >= 0 && n.spec->inputs[static_cast<size_t>(input)].absentWhenFailed)
                    continue;
                never =
                    neverComes(w->from.node, portIndex(*graph.node(w->from.node), w->from.port));
                if (never) break;
            }
        }
        nevers[{id, port}] = std::move(never);
    }

    // The program with the outputs that `reasons`' ports leave empty failing as those do, with the
    // node that has nothing in it: compiled with one of the ports empty, it says which outputs
    std::shared_ptr<const GroupProgram> withReasons(
        const NodeId& id, const GroupProgram& p,
        const std::map<std::string, Failure>& reasons) const {
        auto named = std::make_shared<GroupProgram>(p);
        const auto all = compileGroup(graph, id, doc.chains(), id);
        std::set<size_t> done;
        for (auto& [port, why] : reasons) {
            const auto one = compileGroup(graph, id, doc.chains(), id, {port});
            GroupProgram::Slot slot;
            slot.kind = GroupProgram::Slot::Kind::Fail;
            slot.empty = true;
            slot.failure = std::make_shared<GroupFailure>(
                GroupFailure{why.key, why.values, why.node, why.closed});
            named->slots.push_back(std::move(slot));
            const int at = static_cast<int>(named->slots.size()) - 1;
            for (size_t o = 0; o < named->outputs.size(); ++o) {
                if (!one->emptyOutput(o) || all->emptyOutput(o) || !done.insert(o).second) continue;
                named->outputs[o].second = at;
            }
        }
        return named;
    }

    // A group node's program, compiled once a generation (its wires and its definition decide it)
    std::shared_ptr<const GroupProgram> programOf(const NodeId& id) const {
        auto it = programs.find(id);
        if (it != programs.end()) return it->second;
        std::set<std::string> empty;
        std::map<std::string, Failure> reasons;
        for (const Wire* w : graph.wiresInto(id)) {
            const Node* from = graph.node(w->from.node);
            if (!from) continue;
            if (auto& why = neverComes(w->from.node, portIndex(*from, w->from.port))) {
                empty.insert(w->to.port);
                reasons.emplace(w->to.port, *why);
            }
        }
        auto p = compileGroup(graph, id, doc.chains(), id, std::move(empty));
        if (!reasons.empty()) p = withReasons(id, *p, reasons);
        programs[id] = p;
        return p;
    }

    // The key of what a group node's port reads: what's wired into it, or the main input's default
    std::optional<ValueKey> portKey(const NodeId& id, const std::string& port,
                                    const GroupProgram& p) {
        if (const Wire* w = graph.wireInto(id, port)) {
            const Node* from = graph.node(w->from.node);
            if (auto k = valueKey(w->from.node, portIndex(*from, w->from.port))) return k;
            return noValueKey(*w);
        }
        if (port == p.pairFrom && p.pairDefault) return p.pairDefault->key;
        return std::nullopt;
    }

    static bool liftedPortOf(const GroupProgram& p, const std::string& port) {
        return among(p.liftedPorts, port);
    }

    // The ports a run of a group node reads a list's items from. A repeat's pass after the first
    // reads the pass before's list, when the pass ran per item for a list on another port.
    static std::vector<std::string> groupLists(const GroupProgram& p, bool laterPass) {
        auto ports = p.liftedPorts;
        if (laterPass && !ports.empty() &&
            std::find(p.ports.begin(), p.ports.end(), p.pairFrom) != p.ports.end())
            pairList(ports, p.pairFrom);
        return ports;
    }

    static bool among(const std::vector<std::string>& ports, const std::string& port) {
        return std::find(ports.begin(), ports.end(), port) != ports.end();
    }

    // The recipe an item's key starts from: the definition's engine form with the single inputs'
    // keys put in and the items as placeholders, and the instance's limits. With the lists' ports
    // in their order: an item's key has only its bytes, and the recipe not the ports no output
    // reads
    ValueKey groupBase(const GroupProgram& p, const std::map<std::string, ValueKey>& singles,
                       const std::vector<std::string>& lists) {
        KeyHasher h;
        h.add(std::string("bm.group.base")).add(recipeKey(p, store.hasher().algo(), singles));
        for (auto& port : lists) h.add(port);
        h.add(static_cast<uint64_t>(p.limits.outputAbsolute));
        h.add(static_cast<uint64_t>(p.limits.timeMs));
        return h.finish();
    }

    // A group node's run key: its recipe with its inputs' keys; `main`, when given, is the key of
    // its pair input's value instead (a pass after the first)
    ValueKey groupKey(const NodeId& id, const ValueKey* main) {
        auto p = programOf(id);
        const auto lists = groupLists(*p, main != nullptr);
        std::map<std::string, ValueKey> singles;
        KeyHasher h;
        h.add(std::string("bm.group.run"));
        for (auto& port : p->ports) {
            std::optional<ValueKey> k = main && port == p->pairFrom ? std::optional<ValueKey>(*main)
                                                                    : portKey(id, port, *p);
            if (!k) continue;
            // The job waits for every port and fails with it, also one that no output reads
            h.add(port).add(*k);
            if (!among(lists, port)) singles[port] = *k;
        }
        h.add(groupBase(*p, singles, lists));
        return h.finish();
    }

    // Under mu. A group node's job, for its value (`rk` its run key) or for a pass of its repeat
    // (`rk` the pass's key, `mainRun` the pass before's output in its main input). Every input is
    // read whole before it starts; the items run in stepGroup.
    std::vector<RunPtr> newGroupJob(const NodeId& id, const ValueKey& rk, RunPtr mainRun,
                                    std::optional<ValueKey> alsoCount, int priority,
                                    bool laterPass = false) {
        const Node& n = *graph.node(id);
        auto prog = programOf(id);
        auto job = std::make_shared<Job>();
        job->kind = Job::Kind::Group;
        job->order = nextOrder++;
        job->priority = priority;
        job->group = std::make_unique<GroupJob>();
        job->group->program = prog;
        auto st = std::make_unique<Stage>();
        st->node = id;
        st->runKey = rk;
        st->alsoCount = alsoCount;
        st->limits = prog->limits;
        std::vector<RunPtr> outs;
        for (size_t p = 0; p < n.def->outputs.size(); ++p) {
            auto key = outputKey(rk, p);
            if (auto old = runs.find(key); old != runs.end() && old->second->outputBudgetFailed) {
                st->outs.push_back(old->second);
                outs.push_back(old->second);
                continue;
            }
            auto r = std::make_shared<Run>();
            r->serial = nextRun++;
            r->key = key;
            r->node = id;
            r->port = p;
            r->job = job;
            runs[r->key] = r;
            st->outs.push_back(r);
            outs.push_back(r);
        }
        if (!prog->liftedPorts.empty()) {
            job->lift = std::make_unique<LiftJob>();
            job->lift->ports = groupLists(*prog, laterPass);
            for (auto& t : prog->outTypes) job->lift->outItems.push_back(t.base);
        }
        PlanSteps steps;
        addGroupSides(*st, *prog, mainRun, false, steps);
        finishLater(job, std::move(st), steps);
        leave(std::move(steps));
        return outs;
    }

    // The runs a group node's ports read: what's wired, the pass before's output in the main
    // input (`mainRun`), or the main input's default; `skipPair`: the main input comes later
    void planGroupSides(Stage& st, const GroupProgram& prog, const RunPtr& mainRun, bool skipPair) {
        planned([&] {
            PlanSteps steps;
            addGroupSides(st, prog, mainRun, skipPair, steps);
            leave(std::move(steps));
            return true;
        });
    }

    void addGroupSides(Stage& st, const GroupProgram& prog, const RunPtr& mainRun, bool skipPair,
                       PlanSteps& steps) {
        for (auto& port : prog.ports) {
            if (port == prog.pairFrom && (mainRun || skipPair)) {
                if (mainRun) st.sides[port] = mainRun;
                continue;
            }
            if (const Wire* w = graph.wireInto(st.node, port)) {
                steps.push_back([this, &st, port, source = sourceOf(*w)] {
                    st.sides[port] = startPlan(source.first, source.second);
                });
            } else if (port == prog.pairFrom && prog.pairDefault) {
                steps.push_back([this, &st, port, value = prog.pairDefault] {
                    auto r = completeRun(value->key, st.node, 0, value->rope);
                    r->input = true;
                    st.sides[port] = r;
                });
            }
        }
    }

    // The ports' values for one item's run: the single ones, and item `i` of each list
    std::map<std::string, Rope> itemPorts(const GroupJob& gj, const LiftJob& lj, uint64_t i) {
        std::map<std::string, Rope> ports = gj.singles;
        for (size_t k = 0; k < lj.ports.size(); ++k) ports[lj.ports[k]] = lj.lists[k].itemRope(i);
        return ports;
    }

    // Reads the inputs, pairs the lists, finds the recipe's run before (as a node run per item)
    void beginGroup(Job& j) {
        Stage& st = *j.stages[0];
        GroupJob& gj = *j.group;
        const GroupProgram& prog = *gj.program;
        auto fromList = [&](const std::string& port) {
            return j.lift && among(j.lift->ports, port);
        };
        std::map<std::string, ValueKey> singleKeys;
        for (auto& [port, r] : st.sides) {
            if (fromList(port)) continue;
            gj.singles[port] = r->produced;
            singleKeys[port] = r->key;
        }
        // A probe of a pass after the first: its main input is the pass before's output
        bool passIn = gj.probe && gj.passInput;
        if (passIn && !fromList(prog.pairFrom)) gj.singles[prog.pairFrom] = gj.passInput->produced;
        gj.begun = true;
        {
            std::lock_guard<std::mutex> l(mu);
            st.begun = true;
        }
        if (!j.lift) {
            st.progress.set(0, 0);
            if (!gj.probe) countRun(st);
            return;
        }
        LiftJob& lj = *j.lift;
        for (auto& port : lj.ports) {
            lj.lists.emplace_back(passIn && port == prog.pairFrom ? gj.passInput->produced
                                                                  : st.sides.at(port)->produced);
        }
        for (size_t k = 1; k < lj.lists.size(); ++k) {
            if (lj.lists[k].count() != lj.lists[0].count()) {
                throw LiftFailure{{"engine.errors.listLengths",
                                   {{"a", lj.ports[0]},
                                    {"aCount", std::to_string(lj.lists[0].count())},
                                    {"b", lj.ports[k]},
                                    {"bCount", std::to_string(lj.lists[k].count())}},
                                   st.node}};
            }
        }
        lj.count = lj.lists.empty() ? 0 : lj.lists[0].count();
        lj.begun = true;
        if (gj.probe) {
            std::lock_guard<std::mutex> l(mu);
            if (!j.cancel.cancelled()) {
                auto& facts = liftFacts[gj.probeGroupKey];
                facts.on = true;
                facts.items = lj.count;
            }
            return;
        }
        lj.base = groupBase(prog, singleKeys, lj.ports);
        lj.keyed = lj.count <= kLiftMemoItems;
        size_t outs = st.outs.size();
        if (lj.keyed) {
            std::shared_ptr<const LiftMemo> prev;
            {
                std::lock_guard<std::mutex> l(mu);
                if (auto it = liftMemos.find(lj.base); it != liftMemos.end()) prev = it->second;
            }
            if (prev && prev->outs.size() == outs) {
                std::vector<std::optional<list::Reader>> found;
                for (size_t p = 0; p < outs && prev; ++p) {
                    Rope v;
                    if (!cache.get(prev->outs[p], v)) {
                        prev.reset();
                        break;
                    }
                    found.emplace_back(v);
                }
                if (prev) {
                    lj.prev = prev;
                    lj.prevLists = std::move(found);
                }
            }
            lj.memo = std::make_shared<LiftMemo>();
            lj.memo->items.reserve(static_cast<size_t>(lj.count));
            lj.memo->at.reserve(static_cast<size_t>(lj.count));
        }
        // Each output's whole list counts against the instance's budget, including shared bytes,
        // the index and the trailer.
        lj.sinks.reserve(outs);
        for (size_t p = 0; p < outs; ++p) lj.sinks.emplace_back(store);
        for (size_t p = 0; p < outs; ++p) {
            lj.builders.push_back(
                std::make_unique<list::Builder>(store, lj.sinks[p], lj.outItems.at(p)));
        }
        lj.starts.assign(outs, 0);
        lj.pendFrom.assign(outs, 0);
        lj.pendTo.assign(outs, 0);
        st.progress.set(0, lj.count);
        countRun(st);
    }

    static bool groupOutputFits(const GroupProgram& prog, uint64_t payload, uint64_t metadata) {
        if (prog.limits.outputAbsolute < 0) return true;
        const auto budget = static_cast<uint64_t>(prog.limits.outputAbsolute);
        return payload <= budget && metadata <= budget - payload;
    }

    static void dropGroupOutput(LiftJob& lj, size_t p) {
        lj.builders[p].reset();
        lj.sinks[p].finish();
        lj.sinks[p].setWholeBudget(lj.sinks[p].written(), true);
        lj.memo.reset();
        lj.budgetDropped = true;
    }

    static bool addGroupItem(const GroupProgram& prog, LiftJob& lj, size_t p, uint64_t at,
                             uint64_t length) {
        if (!lj.builders[p]) return false;
        if (!prog.emptyOutput(p) &&
            !groupOutputFits(prog, at + length, lj.builders[p]->metadataSizeAfter(at, length))) {
            dropGroupOutput(lj, p);
            return false;
        }
        lj.builders[p]->add(at, length);
        return true;
    }

    static Failure groupOutputLimit(const GroupProgram& prog, const NodeId& node) {
        return {
            "engine.errors.limitOutput", {{"budget", byteCount(prog.limits.outputAbsolute)}}, node};
    }

    void groupItemBudgets(Job& j) {
        const auto limit = j.group->program->limits.outputAbsolute;
        if (limit < 0) return;
        auto& lj = *j.lift;
        const auto budget = static_cast<uint64_t>(limit);
        for (size_t p = 0; p < lj.builders.size(); ++p) {
            if (!lj.builders[p]) continue;
            auto& sink = lj.sinks[p];
            const auto at = sink.written();
            const auto remaining = budget - std::min(budget, at);
            const auto bytes = lj.builders[p]->itemCapacity(at, remaining);
            sink.setWholeBudget(at + bytes, lj.sinks.size() > 1);
        }
    }

    void groupLiftFacts(const Stage& st, const LiftJob& lj, uint64_t done) {
        LiftStatus f;
        f.on = true;
        f.items = lj.count;
        f.done = done;
        f.reused = lj.reused;
        liftFacts[st.runKey] = f;
    }

    bool failUnavailableGroupOutput(Stage& st, const GroupProgram& prog, const LiftJob& lj,
                                    size_t p) {
        const auto& out = st.outs[p];
        if (out->failed || out->complete) return true;
        if (const auto* f = prog.emptyOutput(p)) {
            failRun(out, {f->key, f->values, f->node});
        } else if (!lj.builders[p]) {
            out->outputBudgetFailed = true;
            failRun(out, groupOutputLimit(prog, st.node));
        } else {
            return false;
        }
        return true;
    }

    // Budget failures are terminal even when a sibling needs more items.
    bool stopAfterGroupBudget(Job& j, uint64_t done) {
        auto& lj = *j.lift;
        if (!lj.budgetDropped) return false;
        lj.budgetDropped = false;
        Stage& st = *j.stages[0];
        const auto& prog = *j.group->program;
        if (j.cancel.cancelled()) throw Cancelled();
        checkStageSources(st);
        std::lock_guard<std::mutex> l(mu);
        if (j.cancel.cancelled()) {
            abandon(j, 0, true);
            return true;
        }
        groupLiftFacts(st, lj, done);
        bool wanted = false;
        for (size_t p = 0; p < st.outs.size(); ++p) {
            if (!failUnavailableGroupOutput(st, prog, lj, p))
                wanted = wanted || st.outs[p]->want != 0;
        }
        if (!wanted) abandon(j, 0, false);
        return !wanted;
    }

    static void dropExceededGroupOutputs(LiftJob& lj) {
        for (size_t p = 0; p < lj.sinks.size(); ++p) {
            if (lj.builders[p] && lj.sinks[p].wholeBudgetExceeded()) dropGroupOutput(lj, p);
        }
    }

    // An item's run is done: its outputs into the lists, or its failure, naming the item
    bool groupItemDone(Job& j) {
        Stage& st = *j.stages[0];
        GroupJob& gj = *j.group;
        LiftJob& lj = *j.lift;
        GroupRunner& r = *gj.runner;
        for (size_t p = 0; p < lj.sinks.size(); ++p) {
            if (lj.builders[p]) lj.sinks[p].setWholeBudget(UINT64_MAX, false);
        }
        if (const auto& f = r.failure()) {
            Failure fl(*f);
            for (auto it = fl.values.begin(); it != fl.values.end();) {
                it =
                    it->name == "item" || it->name == "items" ? fl.values.erase(it) : std::next(it);
            }
            if (j.cancel.cancelled()) throw Cancelled();
            checkStageSources(st);
            gj.runner.reset();
            throw LiftFailure{withItem(lj, std::move(fl))};
        }
        for (size_t p = 0; p < lj.sinks.size(); ++p) {
            uint64_t at = 0, n = 0;
            if (!lj.builders[p]) continue;
            if (r.written(p, at, n)) {
                addGroupItem(*gj.program, lj, p, at, n);
                continue;
            }
            const Rope& value = r.outputs()[p];
            if (addGroupItem(*gj.program, lj, p, lj.sinks[p].written(), value.size()))
                appendListItem(lj.sinks[p], value);
        }
        remember(lj, static_cast<uint32_t>(lj.next));
        ++lj.ran;
        gj.runner.reset();
        ++lj.next;
        st.progress.set(lj.next, lj.count);
        return stopAfterGroupBudget(j, lj.next);
    }

    void beforeGroupFinish(const NodeId& node, bool probe, bool lifted) {
        decltype(hooks.groupFinish) hook;
        {
            std::lock_guard<std::mutex> l(mu);
            hook = hooks.groupFinish;
        }
        if (hook) hook(node, probe, lifted);
    }

    StepResult finishGroupItems(Job& j, size_t& used, uint64_t spent, size_t feed) {
        Stage& st = *j.stages[0];
        LiftJob& lj = *j.lift;
        const GroupProgram& prog = *j.group->program;
        if (j.cancel.cancelled()) throw Cancelled();
        checkStageSources(st);
        flushPending(lj);
        std::vector<Rope> outs(lj.sinks.size());
        for (size_t p = 0; p < lj.sinks.size(); ++p) {
            if (!lj.builders[p]) continue;
            if (!prog.emptyOutput(p) &&
                !groupOutputFits(prog, lj.sinks[p].written(), lj.builders[p]->metadataSize())) {
                dropGroupOutput(lj, p);
                continue;
            }
            lj.builders[p]->finish();
            outs[p] = lj.sinks[p].finish();
        }
        beforeGroupFinish(st.node, false, true);
        std::lock_guard<std::mutex> l(mu);
        if (j.cancel.cancelled()) {
            abandon(j, 0, true);
            return StepResult::Finished;
        }
        groupLiftFacts(st, lj, lj.next);
        if (lj.memo) {
            for (size_t p = 0; p < st.outs.size(); ++p) {
                const auto& r = st.outs[p];
                if (prog.emptyOutput(p)) {
                    KeyHasher h;
                    h.add(std::string("bm.group.unwired")).add(r->key);
                    auto key = h.finish();
                    keep(key, outs[p], st.node, st.runKey);
                    lj.memo->outs.push_back(key);
                } else {
                    lj.memo->outs.push_back(r->key);
                }
            }
            keepMemo(lj.base, lj.memo);
        }
        for (size_t p = 0; p < st.outs.size(); ++p) {
            if (failUnavailableGroupOutput(st, prog, lj, p)) continue;
            st.outs[p]->produced = std::move(outs[p]);
            finishRun(st.outs[p], st, false);
        }
        lj.inputChunks.clear();
        used = slicesUsed(spent, feed);
        return StepResult::Finished;
    }

    StepResult finishGroupOnce(Job& j, size_t& used, uint64_t spent, size_t feed) {
        Stage& st = *j.stages[0];
        GroupJob& gj = *j.group;
        const GroupProgram& prog = *gj.program;
        if (j.cancel.cancelled()) throw Cancelled();
        checkStageSources(st);
        beforeGroupFinish(st.node, false, false);
        std::lock_guard<std::mutex> l(mu);
        if (j.cancel.cancelled()) {
            abandon(j, 0, true);
            return StepResult::Finished;
        }
        GroupRunner& r = *gj.runner;
        if (const auto& f = r.failure()) {
            failFrom(j, 0, {f->key, f->values, f->node}, false);
            used = slicesUsed(spent, feed);
            return StepResult::Finished;
        }
        for (size_t p = 0; p < st.outs.size(); ++p) {
            if (const auto* f = prog.emptyOutput(p)) {
                failRun(st.outs[p], {f->key, f->values, f->node});
                continue;
            }
            const Rope& v = r.outputs()[p];
            if (prog.limits.outputAbsolute >= 0 &&
                v.size() > static_cast<uint64_t>(prog.limits.outputAbsolute)) {
                // The instance's output budget: its value is whole, so past it is an error
                st.outs[p]->outputBudgetFailed = true;
                failRun(st.outs[p], groupOutputLimit(prog, st.node));
                continue;
            }
            st.outs[p]->produced = v;
            finishRun(st.outs[p], st, false);
        }
        gj.runner.reset();
        used = slicesUsed(spent, feed);
        return StepResult::Finished;
    }

    void noteAt(Job& j) {
        GroupJob& gj = *j.group;
        NodeId at = gj.runner ? gj.runner->at() : NodeId();
        std::lock_guard<std::mutex> l(mu);
        gj.at = std::move(at);
    }

    // Under mu. A probe for pass `pass` > 1 needs that pass's input: the pass before's output,
    // which the node's repeat made. Nothing when it's there; else waits on the repeat, once, then
    // on that pass worked out again when it ran and isn't kept.
    std::optional<StepResult> probePassInput(Job& j) {
        GroupJob& gj = *j.group;
        Stage& st = *j.stages[0];
        if (gj.pass <= 1 || gj.passInput) return std::nullopt;
        RunPtr found;
        if (auto it = runs.find(*gj.passKey); it != runs.end() && it->second->complete)
            found = it->second;
        Rope v;
        if (!found && cache.get(*gj.passKey, v)) found = completeRun(*gj.passKey, st.node, 0, v);
        if (!found && gj.passAgain && gj.passAgain->complete) found = gj.passAgain;
        if (found) {
            gj.passInput = found;
            gj.passAgain.reset();
            return std::nullopt;
        }
        auto waitFor = [&](const RunPtr& r) {
            raiseWant(r, kAll, j.priority);
            j.waitingOn = r;
            j.waitingMain = false;
            r->waiters.push_back(jobOf(j));
            return StepResult::Waiting;
        };
        if (!gj.waitedRepeat) {
            const RunPtr node = gj.waitedRepeat = plan(st.node, 0);
            if (!node->complete && !node->failed) return waitFor(node);
            return probePassInput(j);
        }
        uint64_t ran = 0;
        if (auto it = repeatFacts.find(*runKey(st.node)); it != repeatFacts.end())
            ran = it->second.last;
        if (gj.pass - 1 <= ran) {
            if (gj.passAgain && gj.passAgain->failed) {
                failFrom(j, 0, gj.passAgain->failure, true);
                return StepResult::Finished;
            }
            gj.passAgain = passAgain(st.node, gj.pass - 1);
            if (gj.passAgain->complete || gj.passAgain->failed) return probePassInput(j);
            return waitFor(gj.passAgain);
        }
        if (gj.waitedRepeat->failed && gj.waitedRepeat->failure.key == kNoMemoryError) {
            // It may have that pass: how many it ran isn't known
            failFrom(j, 0, gj.waitedRepeat->failure, true);
            return StepResult::Finished;
        }
        failFrom(j, 0,
                 {"engine.errors.chainNoPass",
                  {{"node", st.node},
                   {"pass", std::to_string(gj.pass)},
                   {"passes", std::to_string(ran)}},
                  st.node},
                 false);
        return StepResult::Finished;
    }

    // A chain instance's group job (group.h): its definition's program once per item, about a
    // slice's budget of work a slice, so a cancel or an edit lands within an item; an item found
    // by its own key (unchanged since the recipe's run before) isn't run. An item's failure stops
    // the instance, naming the item and the inner node.
    StepResult stepGroup(Job& j, size_t maxChunks, size_t& used) {
        used = 1;
        Stage& st = *j.stages[0];
        GroupJob& gj = *j.group;
        {
            std::lock_guard<std::mutex> l(mu);
            if (j.cancel.cancelled()) {
                abandon(j, 0, true);
                return StepResult::Finished;
            }
            if (!gj.begun) {
                for (auto& [port, r] : st.sides) {
                    if (!refresh(r)) {
                        abandon(j, 0, true);
                        return StepResult::Finished;
                    }
                }
                for (auto& [port, r] : st.sides) {
                    if (r->failed) {
                        failFrom(j, 0, r->failure, true);
                        return StepResult::Finished;
                    }
                }
                for (auto& [port, r] : st.sides) {
                    if (r->complete) continue;
                    raiseWant(r, kAll, j.priority);
                    j.waitingOn = r;
                    j.waitingMain = false;
                    r->waiters.push_back(jobOf(j));
                    return StepResult::Waiting;
                }
                if (gj.probe) {
                    if (auto res = probePassInput(j)) return *res;
                } else if (wantsMet(j)) {
                    return StepResult::Suspended;
                }
                // The instance's time is over the whole job (all its items)
                if (st.limits.timeMs >= 0) j.cancel.setDeadline(st.limits.timeMs);
            }
        }
        size_t chunk = store.config().chunkSize;
        size_t feed = exec.pieceBytes() ? std::min(exec.pieceBytes(), chunk) : chunk;
        uint64_t budget = static_cast<uint64_t>(std::max<size_t>(maxChunks, 1)) * feed;
        uint64_t spent = 0;
        try {
            if (!gj.begun) beginGroup(j);
            if (gj.probe) return stepProbe(j, budget, used, feed);
            if (!j.lift) {
                SourceChunkWalk::Scope inputScope(gj.inputChunks, &spent);
                if (!gj.runner)
                    gj.runner =
                        std::make_unique<GroupRunner>(store, gj.program, gj.singles, j.cancel);
                if (!gj.runner->advance(budget, spent)) {
                    noteAt(j);
                    used = slicesUsed(spent, feed);
                    return StepResult::Ready;
                }
                return finishGroupOnce(j, used, spent, feed);
            }
            LiftJob& lj = *j.lift;
            SourceChunkWalk::Scope inputScope(lj.inputChunks, &spent);
            while (spent < budget) {
                if (j.cancel.cancelled()) throw Cancelled();
                if (!gj.runner) {
                    if (lj.next == lj.count) return finishGroupItems(j, used, spent, feed);
                    if (!keyItem(lj, st.node, j.cancel, budget, spent)) break;
                    if (reuseItem(j)) {
                        spent += 64;
                        if (stopAfterGroupBudget(j, lj.next)) {
                            used = slicesUsed(spent, feed);
                            return StepResult::Finished;
                        }
                        continue;
                    }
                    flushPending(lj);
                    gj.runner = std::make_unique<GroupRunner>(store, gj.program,
                                                              itemPorts(gj, lj, lj.next), j.cancel);
                    groupItemBudgets(j);
                    gj.runner->writeOutputsTo(&lj.sinks);
                }
                const bool done = gj.runner->advance(budget - spent, spent);
                if (gj.program->limits.outputAbsolute >= 0) {
                    dropExceededGroupOutputs(lj);
                    if (stopAfterGroupBudget(j, lj.next + 1)) {
                        gj.runner.reset();
                        used = slicesUsed(spent, feed);
                        return StepResult::Finished;
                    }
                }
                if (!done) break;
                lj.keyReady = false;
                if (groupItemDone(j)) {
                    used = slicesUsed(spent, feed);
                    return StepResult::Finished;
                }
            }
            noteAt(j);
            used = slicesUsed(spent, feed);
            return StepResult::Ready;
        } catch (const Cancelled&) {
            std::lock_guard<std::mutex> l(mu);
            abandon(j, 0, true);
            return StepResult::Finished;
        } catch (const LiftFailure& f) {
            std::lock_guard<std::mutex> l(mu);
            failFrom(j, 0, f.failure, false);
            return StepResult::Finished;
        } catch (const OpError& e) {
            // The group job's deadline or an error preparing or building its lists.
            std::lock_guard<std::mutex> l(mu);
            if (j.cancel.cancelled() || e.kind() == OpError::Kind::Cancelled)
                abandon(j, 0, true);
            else
                failFrom(j, 0, {e, "", st.node}, false);
            return StepResult::Finished;
        }
    }

    // A probe's run: its item (or pass), every inner value kept; the one asked for is its value,
    // and the others are cached under their own probe keys for the monitors beside it
    StepResult stepProbe(Job& j, uint64_t budget, size_t& used, size_t feed) {
        Stage& st = *j.stages[0];
        GroupJob& gj = *j.group;
        uint64_t spent = 0;
        auto withWhere = [&](std::vector<ErrorValue> values) {
            for (auto it = values.begin(); it != values.end();) {
                it = it->name == "item" || it->name == "items" ? values.erase(it) : std::next(it);
            }
            if (j.lift) {
                values.push_back({"item", std::to_string(gj.item + 1)});
                values.push_back({"items", std::to_string(j.lift->count)});
            }
            if (gj.pass) values.push_back({"pass", std::to_string(gj.pass)});
            return values;
        };
        if (!gj.runner) {
            std::map<std::string, Rope> ports = gj.singles;
            if (j.lift) {
                if (gj.item >= j.lift->count) {
                    std::lock_guard<std::mutex> l(mu);
                    failFrom(j, 0,
                             {"engine.errors.chainNoItem",
                              {{"node", st.node},
                               {"item", std::to_string(gj.item + 1)},
                               {"items", std::to_string(j.lift->count)}},
                              st.node},
                             false);
                    return StepResult::Finished;
                }
                ports = itemPorts(gj, *j.lift, gj.item);
            }
            gj.runner = std::make_unique<GroupRunner>(
                store, gj.program, ports, j.cancel,
                std::make_shared<const GroupProbe>(GroupProbe{gj.probeNode, gj.probePort}));
            gj.singles = std::move(ports);
        }
        if (!gj.runner->advance(budget, spent)) {
            noteAt(j);
            used = slicesUsed(spent, feed);
            return StepResult::Ready;
        }
        const GroupProgram& prog = *gj.program;
        GroupRunner& r = *gj.runner;
        beforeGroupFinish(st.node, true, j.lift != nullptr);
        if (j.cancel.cancelled()) throw Cancelled();
        checkStageSources(st);
        if (gj.passInput) gj.passInput->produced.checkSources();
        std::lock_guard<std::mutex> l(mu);
        if (j.cancel.cancelled()) {
            abandon(j, 0, true);
            return StepResult::Finished;
        }
        // The values beside it, for the other monitors of this item
        for (const auto& step : prog.steps) {
            for (size_t p = 0; p < step.outs.size(); ++p) {
                Rope v;
                std::shared_ptr<const GroupFailure> bad;
                if (step.path == gj.probeNode && p == gj.probePort) continue;
                if (r.value(step.path, p, v, bad) && !bad)
                    keep(probeKey(st.runKey, gj.item, step.path, p,
                                  gj.probeRecipes.at(step.path).at(p)),
                         v, st.node, st.runKey);
            }
        }
        const RunPtr& out = st.outs[0];
        Rope v;
        std::shared_ptr<const GroupFailure> bad;
        bool have = r.value(gj.probeNode, gj.probePort, v, bad);
        if (bad) {
            failRun(out, {bad->key, withWhere(bad->values), bad->node, bad->closed});
        } else if (!have) {
            failRun(out, {"engine.errors.inputMissing", {{"name", gj.probeNode}}, gj.probeNode});
        } else {
            out->produced = v;
            finishRun(out, st, false);
        }
        gj.runner.reset();
        used = slicesUsed(spent, feed);
        return StepResult::Finished;
    }

    ProbeRecipes groupProbeRecipes(const NodeId& id, const GroupProgram& prog,
                                   const std::optional<ValueKey>& passInput) {
        const auto lists = groupLists(prog, passInput.has_value());
        std::map<std::string, ValueKey> singles;
        for (const auto& port : prog.ports) {
            if (among(lists, port)) continue;
            auto key = passInput && port == prog.pairFrom ? passInput : portKey(id, port, prog);
            if (key) singles.emplace(port, *key);
        }
        ProbeRecipes recipes;
        probeRecipes(prog, store.hasher().algo(), singles, recipes);
        return recipes;
    }

    ValueKey probeKey(const ValueKey& runKey, uint64_t item, const NodeId& path, size_t port,
                      const ValueKey& recipe) {
        KeyHasher h;
        h.add(std::string("bm.group.probe")).add(runKey).add(item).add(path);
        h.add(static_cast<uint64_t>(port)).add(recipe);
        return h.finish();
    }

    // Under mu. A request on a node inside group node `g`: the run of its item (or pass) gives its
    // value. The pass's key is worked out through the passes before it (their recipes, no values).
    void probeRequest(const TicketStatePtr& t, const NodeId& g) {
        const Request& rq = t->req;
        const Node& gn = *graph.node(g);
        auto prog = programOf(g);
        auto fail = [&](Failure f) {
            t->outcome = Ticket::Outcome::Error;
            t->status.state = NodeState::Error;
            t->status.errorKey = f.key;
            t->status.errorValues = f.values;
            t->status.errorNode = f.node;
            hideErrorOfCovered(t->status, t->req.shown);
        };
        auto resolvedPort = prog->probePort(rq.node, rq.port);
        if (!resolvedPort) {
            if (prog->probePort(rq.node, "")) {
                fail({"engine.errors.graphUnknownPort",
                      {{"node", rq.node}, {"port", rq.port}},
                      rq.node});
            } else {
                fail({"engine.errors.graphUnknownNode", {{"node", rq.node}}, rq.node});
            }
            return;
        }
        size_t port = *resolvedPort;
        if (const auto* why = prog->probeEmpty(rq.node, port)) {
            fail({why->key, why->values, why->node});
            return;
        }
        uint64_t item = rq.item ? rq.item - 1 : 0;
        uint64_t pass = repeating(gn) ? std::max<uint64_t>(rq.pass, 1) : 0;
        // The pass's run key, through the passes before it
        ValueKey rk = repeating(gn) ? baseRunKey(g) : *runKey(g);
        std::optional<ValueKey> passKey;
        for (uint64_t k = 1; k < pass; ++k) {
            ValueKey out = outputKey(rk, static_cast<size_t>(prog->pairTo));
            passKey = out;
            rk = opKey(g, &out);
        }
        auto recipes = groupProbeRecipes(g, *prog, passKey);
        ValueKey key = probeKey(rk, item, rq.node, port, recipes.at(rq.node).at(port));
        if (auto* failed = groupProbeSlot(*prog, rq.node, port, groupedReport)) {
            const auto& why = *failed->failure;
            fail({why.key, why.values, why.node});
            return;
        }
        if (groupProbeSlot(*prog, rq.node, port, pendingInput)) {
            attachRun(t, waitingInput(key, rq.node));
            return;
        }
        RunPtr run;
        if (auto it = runs.find(key);
            it != runs.end() && (!it->second->job || !it->second->job->cancel.cancelled())) {
            run = it->second;
        }
        Rope v;
        if (!run && cache.get(key, v)) run = completeRun(key, rq.node, port, std::move(v));
        if (!run) {
            auto job = std::make_shared<Job>();
            job->kind = Job::Kind::Group;
            job->order = nextOrder++;
            job->priority = rq.priority;
            job->group = std::make_unique<GroupJob>();
            GroupJob& gj = *job->group;
            gj.program = prog;
            gj.probe = true;
            gj.probeNode = rq.node;
            gj.probePort = port;
            gj.probePortName = rq.port;
            gj.probeGroupKey = *runKey(g);
            gj.probeRecipes = std::move(recipes);
            gj.item = item;
            gj.pass = pass;
            gj.passKey = passKey;
            auto st = std::make_unique<Stage>();
            st->node = g;
            st->runKey = rk;
            st->limits = prog->limits;
            run = std::make_shared<Run>();
            run->serial = nextRun++;
            run->key = key;
            run->node = rq.node;
            run->port = port;
            run->job = job;
            runs[key] = run;
            st->outs.push_back(run);
            planGroupSides(*st, *prog, nullptr, pass > 1);
            if (!prog->liftedPorts.empty()) {
                job->lift = std::make_unique<LiftJob>();
                job->lift->ports = groupLists(*prog, pass > 1);
            }
            job->stages.push_back(std::move(st));
            jobs.push_back(job);
        }
        ask(t->id, rq.node, port);
        attachRun(t, run);
    }

    // An instance run per item or repeating: its own node's state, with its items or passes, and
    // the inner node it follows (the one that runs, or the one that failed)
    NodeStatus groupStatus(const NodeId& id) {
        const Node* n = graph.node(id);
        if (!n) return {};
        NodeStatus s = statusOf(id, *n);
        auto prog = programOf(id);
        const GroupJob* live = nullptr;
        // A job runs this value now: its status is its own, empty until its first slice says
        // more, never the facts an earlier run of the same key left
        bool ownJob = false;
        if (auto k = valueKey(id, mainOutput(*n))) {
            if (auto it = runs.find(*k); it != runs.end() && it->second->job) {
                const Job& j = *it->second->job;
                ownJob = true;
                if (j.kind == Job::Kind::Group) {
                    live = j.group.get();
                    if (j.lift) s.lift = j.lift->status;
                } else if (j.kind == Job::Kind::Repeat && !j.repeat->cur.empty()) {
                    const RunPtr& cur = j.repeat->cur[static_cast<size_t>(j.repeat->to)];
                    if (cur && cur->job && cur->job->kind == Job::Kind::Group) {
                        live = cur->job->group.get();
                        if (const auto& lift = cur->job->lift; lift && lift->status.on) {
                            s.lift.on = true;
                            s.lift.items = lift->status.items;
                            s.lift.done = lift->status.done;
                        }
                    }
                }
            }
        }
        if (repeating(*n)) {
            s.repeat.on = true;
            if (s.repeat.passes == 0) {
                if (auto it = repeatFacts.find(*runKey(id)); it != repeatFacts.end())
                    s.repeat = it->second;
            }
        }
        if (lifted(*n) && !s.lift.on && !ownJob) {
            if (auto it = liftFacts.find(*runKey(id)); it != liftFacts.end()) s.lift = it->second;
        }
        if (s.state == NodeState::Error) {
            if (auto k = valueKey(id, mainOutput(*n))) {
                if (auto it = runs.find(*k); it != runs.end() && it->second->failed)
                    s.errorNode = failedNode(it->second->failure, id);
            }
        }
        if (s.state == NodeState::Error && s.errorNode != id && !s.errorNode.empty()) {
            s.inner = s.errorNode;
            s.innerOp = prog->opOf(s.inner);
        } else if (live && !live->at.empty() &&
                   (s.state == NodeState::Running || s.state == NodeState::Waiting)) {
            s.inner = live->at;
            s.innerOp = prog->opOf(s.inner);
        }
        return s;
    }

    // ---- demand -------------------------------------------------------------------------------

    void raiseWant(const RunPtr& r, uint64_t want, int priority) {
        if (!r || r->complete || r->failed) return;
        if (want > r->want) r->want = want;
        if (auto j = r->job) {
            bumpPriority(j, priority);
            if (j->phase == Job::Phase::Suspended) j->phase = Job::Phase::Ready;
        }
    }

    void bumpPriority(const JobPtr& j, int priority, int depth = 0) {
        if (depth > 256 || j->priority >= priority) return;
        j->priority = priority;
        for (auto& st : j->stages) {
            if (st->main && st->main->job) bumpPriority(st->main->job, priority, depth + 1);
            for (auto& [_, s] : st->sides) {
                if (s->job) bumpPriority(s->job, priority, depth + 1);
            }
        }
    }

    // Jobs waiting on this run: on more of it (a main input's next chunk), or, when `ended`, on
    // all of it (a whole input), which only its end or its failure answers
    void wakeWaiters(Run& r, bool ended = true) {
        const auto done = [&](const std::weak_ptr<Job>& w) {
            auto j = w.lock();
            if (!j || j->waitingOn.get() != &r) return true;
            // Still in the slice that began the wait: runSlice looks at the run again as the
            // slice ends, and the job stays a waiter for what comes after
            if (j->phase == Job::Phase::Running) return false;
            if (j->phase != Job::Phase::Waiting) return true;
            if (!ended && !j->waitingMain) return false;
            j->phase = Job::Phase::Ready;
            j->waitingOn.reset();
            return true;
        };
        r.waiters.erase(std::remove_if(r.waiters.begin(), r.waiters.end(), done), r.waiters.end());
    }

    // A run its job gave up (a cancel, a truncation, or a fused run's failure after it), no longer
    // in the table: nothing will finish it. A job that reads it plans it again (refresh).
    static bool givenUp(const Run& r) { return !r.complete && !r.failed && !r.job && !r.input; }

    // Under mu. Replaces a given-up input run with the run that makes its value now: in progress,
    // from the cache, or a new job's. False if no node in the graph gives its key any more.
    bool refresh(RunPtr& r, bool forTicket = false) {
        if (!r || !givenUp(*r)) return true;
        RunPtr again;
        if (graph.node(r->node)) {
            auto k = valueKey(r->node, r->port);
            if (k && *k == r->key) again = plan(r->node, r->port, forTicket);
        }
        for (auto it = outKeys.begin(); !again && it != outKeys.end(); ++it) {
            if (it->second == r->key) again = plan(it->first.first, it->first.second, forTicket);
        }
        if (!again) return false;
        r = again;
        return true;
    }

    // Marks the runs live tickets still need, through the jobs that make them: `neededBy` is
    // what it returns. A ticket's end asks for it, and a destructor can't fail: it takes no memory
    uint64_t needed() {
        const uint64_t look = ++looks;
        Run* next = nullptr;
        const auto need = [&](const RunPtr& r) {
            if (!r || r->neededBy == look) return;
            r->neededBy = look;
            r->nextNeeded = next;
            next = r.get();
        };
        for (auto& [id, r] : ticketRuns) need(r);
        for (auto& j : jobs) {
            if (j->kind == Job::Kind::Seek && tickets.count(j->ticket)) {
                for (auto& st : j->stages) {
                    for (auto& [_, s] : st->sides) need(s);
                }
            }
        }
        while (next) {
            const Run* r = std::exchange(next, next->nextNeeded);
            if (!r->job) continue;
            for (auto& st : r->job->stages) {
                need(st->main);
                for (auto& [_, s] : st->sides) need(s);
            }
            // A probe's pass before isn't one of its inputs until it's there
            if (r->job->group && r->job->group->probe) need(r->job->waitingOn);
        }
        return look;
    }

    // Cancels the jobs nothing needs any more
    void dropUnneeded() {
        const uint64_t look = needed();
        for (auto& j : jobs) {
            if (j->phase == Job::Phase::Finished) continue;
            // A paused prefix run (its wants met, nothing running) stays: its key is still in the
            // graph (setGraph cancels it otherwise), and the next window of it goes on from where
            // it stopped. Without this a host that drops each ticket once it has answered (the
            // desktop's engine process) lost the prefix, and every later window of the
            // value computed it again from its start.
            if (j->phase == Job::Phase::Suspended && j->kind != Job::Kind::Seek) continue;
            // So does one about to pause: its slice published the prefix (which answered the
            // ticket) and returns, but the phase is set only after it, under the lock again. A
            // ticket dropped between the two would cancel the prefix it has just made. Only a
            // running job that has made something asked of it: one planned but never asked (an
            // upstream job, a side input before its consumer's first slice) is cancelled.
            if (j->phase == Job::Phase::Running && j->kind == Job::Kind::Fused &&
                prefixPublished(*j))
                continue;
            bool wanted = false;
            if (j->kind == Job::Kind::Seek) {
                wanted = tickets.count(j->ticket) != 0;
            } else {
                for (auto& st : j->stages) {
                    for (auto& r : st->outs) wanted = wanted || r->neededBy == look;
                }
            }
            if (!wanted) cancelJob(j);
        }
        reapJobs();
    }

    void cancelJob(const JobPtr& j) {
        j->cancel.cancel();
        if (j->phase == Job::Phase::Running) return; // the worker ends it at its next check
        abandon(*j, 0, true);
        j->phase = Job::Phase::Finished;
    }

    // The job stops making the outputs of stages [from, end): they leave the run table
    void abandon(Job& j, size_t from, bool cancelled) {
        for (size_t i = from; i < j.stages.size(); ++i) {
            for (auto& r : j.stages[i]->outs) {
                if (!r->complete && !r->failed) giveUp(r, cancelled);
            }
        }
    }

    void giveUp(const RunPtr& r, bool cancelled) {
        r->job.reset();
        auto it = runs.find(r->key);
        bool current = it != runs.end() && it->second == r;
        if (current) runs.erase(it);
        // A newer run of the key (planned after this job's cancel) goes on: not cancelled
        if (cancelled && (current || it == runs.end())) {
            try {
                cancelledKeys[r->key] = true;
            } catch (const std::bad_alloc&) {
                // The node's state says idle and not cancelled; a ticket's end can't fail
            }
        }
        wakeWaiters(*r);
        failTickets(*r, nullptr, cancelled);
    }

    void reapJobs() {
        jobs.erase(std::remove_if(jobs.begin(), jobs.end(),
                                  [](const JobPtr& j) { return j->phase == Job::Phase::Finished; }),
                   jobs.end());
    }

    // ---- publishing ---------------------------------------------------------------------------

    void publish(const RunPtr& r, const Rope& piece) {
        if (piece.empty()) return;
        if (r->held) {
            r->heldBack.append(piece);
            return;
        }
        r->produced.append(piece);
        wakeWaiters(*r, false);
        deliverAll(*r);
    }

    // Its value kept under its inputs' contents too, unless they gave it or can't (`byContents`)
    void finishRun(const RunPtr& r, const Stage& st, bool byContents = true) {
        if (r->held) {
            // The op has checked all of its input: what it wrote is seen now, whole
            r->produced.append(r->heldBack);
            r->heldBack = Rope();
            r->held = false;
        }
        r->complete = true;
        r->job.reset();
        // A cut at the time limit depends on the machine: kept for this run only, not cached
        bool timeCut = r->cut && r->cutLimit == "time";
        // Before the value: one kept without it would be taken for whole
        if (r->cut && !timeCut) cutInfo[r->key] = {r->cutLimit, r->cutValue};
        if (!timeCut) keep(r->key, r->produced, r->node, st.runKey);
        // Early cutoff: the same value under the key of its inputs' contents
        if (byContents && !r->cut) {
            if (auto ck = contentRunKey(st)) {
                keep(outputKey(*ck, r->port), r->produced, r->node, *ck);
                r->byContent = ck;
            }
        }
        if (auto kn = keyNodes.find(r->key); kn != keyNodes.end()) {
            for (auto& node : kn->second) lastValue[node] = r->key;
        }
        auto it = runs.find(r->key);
        if (!timeCut && it != runs.end() && it->second == r) runs.erase(it);
        wakeWaiters(*r);
        deliverAll(*r);
    }

    void failRun(const RunPtr& r, const Failure& f) {
        r->produced = Rope();
        r->heldBack = Rope();
        // A cancelled job's step goes on to its next check, and what it reads may be gone by then:
        // its failure isn't the value's. Those waiting on the run plan it again (refresh).
        if (r->job && r->job->cancel.cancelled()) return giveUp(r, true);
        Failure said = f; // before the run says it failed, or a copy cut short would be its reason
        setOrigin(said, *r);
        r->failed = true;
        r->failure = std::move(said);
        r->job.reset();
        // The failure stays in the table for later requests, unless a newer run of the key (planned
        // after this job's cancel) is going on
        auto it = runs.find(r->key);
        if (f.closed) {
            if (it != runs.end() && it->second == r) runs.erase(it);
        } else if (it == runs.end())
            runs.emplace(r->key, r);
        else if (!it->second->job || it->second->job->cancel.cancelled())
            it->second = r;
        wakeWaiters(*r);
        failTickets(*r, &r->failure, false);
    }

    // A stage's key by its inputs' contents, when all its inputs are finished
    std::optional<ValueKey> contentRunKey(const Stage& st) {
        std::vector<KeyInput> inputs;
        const OpSpec& s = *st.spec;
        auto add = [&](const std::string& port, RunPtr r) -> bool {
            KeyInput in;
            in.id = port;
            if (r && r->failed && absentWhenFailed(st, port)) r = nullptr; // as if unwired
            if (r) {
                if (!r->complete || r->cut) return false;
                in.present = true;
                // An input's key is already its content or identity: hashing a 2 GB file's chunks
                // here would read all of it before the first preview
                try {
                    in.key = r->input ? r->key : contentKey(r->produced);
                } catch (const SourceReadError&) {
                    // A value that reads its source (a slice): the op that reads it says so, and
                    // one that doesn't has its value
                    return false;
                }
            }
            inputs.push_back(in);
            return true;
        };
        for (size_t i = 0; i < s.inputs.size(); ++i) {
            RunPtr r;
            if (static_cast<int>(i) == st.mainIndex && (st.main || st.feeder))
                r = st.main ? st.main : st.feeder;
            else if (auto it = st.sides.find(s.inputs[i].id); it != st.sides.end())
                r = it->second;
            else if (static_cast<int>(i) == st.mainIndex)
                return std::nullopt; // fed by a stage
            if (!add(s.inputs[i].id, r)) return std::nullopt;
        }
        for (auto& p : s.params) {
            if (!p.wirable) continue;
            auto it = st.sides.find(p.id);
            if (!add(p.id, it == st.sides.end() ? nullptr : it->second)) return std::nullopt;
        }
        KeyHasher h;
        h.add(std::string("bm.bycontent"))
            .add(opRunKey(s, store.hasher().algo(), st.params, inputs, st.limits,
                          {st.inTypes, st.outTypes, st.liftedPorts, st.listParams, st.part}));
        return h.finish();
    }

    // ---- tickets ------------------------------------------------------------------------------

    TicketStatePtr ticketOf(uint64_t id) const {
        auto it = tickets.find(id);
        return it == tickets.end() ? nullptr : it->second;
    }

    void deliverAll(Run& r) {
        auto ids = r.tickets;
        for (auto id : ids) deliver(id);
    }

    void failTicket(TicketState& t, Run& r, Failure f) {
        setOrigin(f, r);
        t.status.errorKey = f.key;
        t.status.errorValues = f.values;
        t.status.errorNode = failedNode(f, t.req.node);
        hideErrorOfCovered(t.status, t.req.shown);
        if (auto facts = factsFor(r)) t.status.repeat = *facts;
        if (auto facts = liftFactsFor(r)) t.status.lift = *facts;
        // Last: until all of it is there the ticket is pending, for settle() to answer
        t.status.state = NodeState::Error;
        t.outcome = Ticket::Outcome::Error;
    }

    // In the handler of a failed allocation: takes no memory
    void refuseForMemory(uint64_t id, TicketState& t) noexcept {
        t.window = Rope();
        t.formatValue = Rope();
        t.format.reset();
        t.pins.clear();
        t.status.errorKey = kNoMemoryError;
        t.status.errorValues.clear();
        t.status.errorNode.clear();
        t.status.state = NodeState::Error;
        t.outcome = Ticket::Outcome::Error;
        closeTicket(id);
    }

    void failTickets(Run& r, const Failure* f, bool cancelled) {
        const auto ids = std::exchange(r.tickets, {});
        for (auto id : ids) {
            auto t = ticketOf(id);
            if (!t || t->outcome != Ticket::Outcome::Pending) continue;
            if (f) {
                failTicket(*t, r, *f);
            } else {
                t->outcome = cancelled ? Ticket::Outcome::Cancelled : Ticket::Outcome::Stale;
                t->status.state = cancelled ? NodeState::Cancelled : NodeState::Stale;
            }
            closeTicket(id);
        }
        notifyAll();
    }

    void closeTicket(uint64_t id) {
        auto it = ticketRuns.find(id);
        if (it != ticketRuns.end()) {
            auto& v = it->second->tickets;
            v.erase(std::remove(v.begin(), v.end(), id), v.end());
            ticketRuns.erase(it);
        }
        unask(id);
    }

    size_t portOf(const Request& rq) const {
        const Node* n = graph.node(rq.node);
        if (!n) return 0;
        return rq.port.empty() ? mainOutput(*n) : portIndex(*n, rq.port);
    }

    void deliver(uint64_t id) {
        auto t = ticketOf(id);
        auto rit = ticketRuns.find(id);
        if (!t || rit == ticketRuns.end() || t->outcome != Ticket::Outcome::Pending) return;
        Run& r = *rit->second;
        if (r.failed) {
            failTickets(r, &r.failure, false);
            return;
        }
        uint64_t have = r.produced.size();
        uint64_t end = t->req.length == kAll ? kAll : t->req.offset + t->req.length;
        if (!r.complete && have < end) return;
        t->window = r.produced.slice(t->req.offset, std::min(end, have));
        t->size = r.complete ? static_cast<int64_t>(have) : -1;
        if (t->req.format) {
            if (!r.formats || r.formats->complete() != r.complete) {
                r.formats =
                    r.complete ? cache.pool().formats(r.key) : std::make_shared<FormatMemo>(false);
            }
            t->format = r.formats;
            t->formatValue = r.produced;
        }
        t->status.state =
            r.cut ? NodeState::Cut : (r.complete ? NodeState::Done : NodeState::Partial);
        t->status.cutLimit = r.cutLimit;
        t->status.cutValue = r.cutValue;
        if (r.complete) {
            if (auto f = factsFor(r)) t->status.repeat = *f;
            if (auto f = liftFactsFor(r)) t->status.lift = *f;
        }
        if (t->req.pin) {
            t->pins.clear();
            try {
                for (size_t k = 0; k < t->window.pieceCount(); ++k) {
                    t->pins.emplace_back(t->window.piece(k).chunk);
                }
            } catch (const SourceReadError& e) {
                // A value that reads its source: the window can't be given, whatever the run made
                t->pins.clear();
                t->window = Rope();
                failTicket(*t, r, {e, "", r.node});
                closeTicket(id);
                notifyAll();
                return;
            }
            if (r.complete && !r.cut) {
                cache.hold(r.key);
                t->held = true;
                t->heldKey = r.key;
            }
        }
        // Last: until all of it is there the ticket is pending, for settle() to answer
        t->outcome = Ticket::Outcome::Value;
        closeTicket(id);
        notifyAll();
    }

    // ---- running ------------------------------------------------------------------------------

    // Under mu, in the handler of a failed allocation: takes no memory of its own. What the
    // exception left half done, where nothing else would go on: a run planned without its job, a
    // request nobody would answer. The engine would be busy for good with nothing to run.
    void settle() noexcept {
        for (auto it = runs.begin(); it != runs.end();) {
            const RunPtr r = it->second;
            const bool ended = r->complete || r->failed;
            if (!ended && !r->input &&
                (!r->job || std::find(jobs.begin(), jobs.end(), r->job) == jobs.end())) {
                r->job.reset();
                if (!r->tickets.empty()) r->failForMemory();
                it = runs.erase(it);
            } else {
                it = r->complete && r->cutLimit != "time" ? runs.erase(it) : std::next(it);
            }
        }
        for (auto& j : jobs) {
            if (j->phase != Job::Phase::Waiting || !waitIsOver(*j)) continue;
            j->phase = Job::Phase::Ready;
            j->waitingOn.reset();
        }
        const auto seeks = [&](uint64_t ticket) {
            return std::any_of(jobs.begin(), jobs.end(), [&](const JobPtr& j) {
                return j->kind == Job::Kind::Seek && j->ticket == ticket &&
                       j->phase != Job::Phase::Finished;
            });
        };
        for (auto& [id, t] : tickets) {
            if (t->outcome != Ticket::Outcome::Pending) continue;
            const auto on = ticketRuns.find(id);
            if (on == ticketRuns.end() ? seeks(id) : !on->second->complete && !on->second->failed)
                continue;
            try {
                deliver(id);
            } catch (const std::bad_alloc&) {
                // Answered below
            }
            if (t->outcome == Ticket::Outcome::Pending) refuseForMemory(id, *t);
        }
        notifyAll();
    }

    // Under mu, in the handler of a failed allocation: the job ends, its unfinished outputs failed
    void endForMemory(Job& j) noexcept {
        for (auto& st : j.stages) {
            for (auto& r : st->outs) {
                if (!r->complete && !r->failed) r->failForMemory();
            }
        }
        j.phase = Job::Phase::Finished;
        settle();
    }

    // What the job waits for came, ended or was given up
    static bool waitIsOver(const Job& j) {
        return j.waitingOn &&
               (j.waitingOn->complete || j.waitingOn->failed ||
                (j.waitingMain && j.waitingOn->produced.size() > j.fed) || givenUp(*j.waitingOn));
    }

    // Under mu: what the job does next, by how its slice ended
    void sliceEnded(Job& j, StepResult res) {
        if (j.cancel.cancelled() && res != StepResult::Finished) {
            abandon(j, 0, true);
            res = StepResult::Finished;
        }
        if (j.keep < j.stages.size() && res != StepResult::Finished) {
            truncate(j);
            res = StepResult::Ready;
        }
        switch (res) {
        case StepResult::Ready:
            if (j.lift && j.lift->begun) {
                const LiftJob& lj = *j.lift;
                auto& status = j.lift->status;
                status.on = true;
                status.items = lj.count;
                status.done = lj.next;
                status.reused = lj.reused;
                status.skipped = lj.skipped;
                if (status.skippedList.size() != lj.skippedList.size())
                    status.skippedList = lj.skippedList;
            }
            j.phase = Job::Phase::Ready;
            break;
        case StepResult::Waiting:
            // What it waits for may have come meanwhile
            if (waitIsOver(j)) {
                j.phase = Job::Phase::Ready;
                j.waitingOn.reset();
            } else {
                j.phase = Job::Phase::Waiting;
            }
            break;
        case StepResult::Suspended:
            j.phase = wantsMet(j) ? Job::Phase::Suspended : Job::Phase::Ready;
            break;
        case StepResult::Finished:
            j.phase = Job::Phase::Finished;
            break;
        }
    }

    size_t runSlice(size_t maxChunks) override {
        JobPtr job;
        EvaluatorHooks hooked;
        std::vector<NodeId> nodes;
        OpMemoryScope memory(
            store); // for the engine's own allocations too, an ending's most of all
        {
            std::lock_guard<std::mutex> l(mu);
            if (closing) return 0;
            for (auto& j : jobs) {
                if (j->phase != Job::Phase::Ready) continue;
                if (!job || j->priority > job->priority ||
                    (j->priority == job->priority && j->order < job->order)) {
                    job = j;
                }
            }
            if (!job) return 0;
            if (hooks.sliceStart || hooks.sliceEnd) {
                hooked = hooks;
                for (auto& st : job->stages) nodes.push_back(st->node);
            }
            job->phase = Job::Phase::Running;
            ++running;
        }
        if (hooked.sliceStart) hooked.sliceStart(nodes);
        size_t used = 0;
        StepResult res = StepResult::Finished;
        // An exception of the engine's own, around the ops: the job ends with `why`, which takes
        // memory to say, or for want of it
        auto endWith = [&](auto why) {
            std::lock_guard<std::mutex> l(mu);
            res = StepResult::Finished;
            try {
                const Failure f = why(job->stages.empty() ? NodeId() : job->stages.front()->node);
                for (auto& st : job->stages) {
                    for (auto& r : st->outs) {
                        if (!r->complete && !r->failed) failRun(r, f);
                    }
                }
            } catch (const std::bad_alloc&) {
                // What isn't failed yet is below
            }
            endForMemory(*job);
        };
        try {
            res = step(*job, std::max<size_t>(maxChunks, 1), used);
        } catch (const SourceReadError& e) {
            // A Repeat's rules read each pass's value
            endWith([&](const NodeId& head) { return Failure(e, "", head); });
        } catch (const std::bad_alloc&) {
            endWith(
                [](const NodeId& head) { return Failure(std::string(kNoMemoryError), {}, head); });
        } catch (...) {
            // A bug in the engine (an op's typed errors are handled in step): end the job
            endWith([](const NodeId& head) {
                return Failure("engine.errors.ioError", {{"what", "the engine"}}, head);
            });
        }
        if (hooked.sliceEnd) hooked.sliceEnd(nodes);
        {
            std::lock_guard<std::mutex> l(mu);
            --running;
            try {
                sliceEnded(*job, res);
            } catch (const std::bad_alloc&) {
                endForMemory(*job);
            }
            reapJobs();
            sweepFacts();
            notifyAll();
        }
        exec.wake();
        return std::max<size_t>(used, 1);
    }

    void truncate(Job& j) {
        for (size_t i = j.keep; i < j.stages.size(); ++i) {
            for (auto& r : j.stages[i]->outs) {
                auto it = runs.find(r->key);
                if (it != runs.end() && it->second == r) runs.erase(it);
                r->job.reset();
            }
        }
        j.stages.resize(j.keep);
        j.keep = SIZE_MAX;
        // It may have waited for a dropped stage's input, whose run may now wait for this one. Its
        // next step waits again for what the stages left need.
        j.waitingOn.reset();
        if (j.phase == Job::Phase::Waiting) j.phase = Job::Phase::Ready;
        if (j.flushAt >= j.stages.size()) j.flushAt = SIZE_MAX;
        if (j.endAt != SIZE_MAX && j.endAt > j.stages.size()) j.endAt = j.stages.size();
    }

    // A fused run with nothing half done: not begun, or flushed with nothing queued
    static bool settled(const Job& j) {
        if (j.kind != Job::Kind::Fused || j.stages.empty() || !j.stages[0]->begun) return true;
        return j.flushed && j.flushAt == SIZE_MAX && j.endAt == SIZE_MAX && !lastQueued(j);
    }

    // Under mu, from any thread: every unfinished output of a fused job has published what's
    // wanted of it, and at least one was wanted at all (the runs' produced pieces, which only
    // publishing changes, under mu; not the sinks a running slice writes)
    bool prefixPublished(const Job& j) const {
        bool any = false;
        for (auto& st : j.stages) {
            for (auto& out : st->outs) {
                const Run& r = *out;
                if (r.complete || r.failed) continue;
                if (r.held || r.want == kAll || r.produced.size() < r.want) return false;
                if (r.want > 0) any = true;
            }
        }
        return any;
    }

    bool wantsMet(const Job& j) const {
        // A whole op's output is published only when it ends: once begun, it runs to its end
        if (j.kind == Job::Kind::Whole && !j.stages.empty() && j.stages[0]->begun) return false;
        // So is a repeating node's run, once its first pass is planned
        if (j.kind == Job::Kind::Repeat && j.repeat->begun) return false;
        // And a node run per item's, once its items are read; and a chain's group job, once begun
        if (j.kind == Job::Kind::Lift && j.lift->begun) return false;
        if (j.kind == Job::Kind::Group && j.group->begun) return false;
        for (auto& st : j.stages) {
            for (size_t p = 0; p < st->outs.size(); ++p) {
                const Run& r = *st->outs[p];
                if (r.complete || r.failed) continue;
                // A held output is seen only at its end: it runs to it, as a whole op
                if (r.held) return false;
                uint64_t written = st->begun ? st->sinks[p].written() : r.produced.size();
                if (r.want == kAll || written < r.want) return false;
            }
        }
        return true;
    }

    // A failure of a run a stage reads, or nullopt; and the first unfinished one it needs whole
    struct Need {
        RunPtr wait;
        std::optional<Failure> failure;
    };
    Need sidesReady(Stage& st, bool withMain) {
        Need n;
        auto look = [&](const RunPtr& r, const std::string& port) {
            if (n.failure || n.wait) return;
            if (r->failed) {
                // An input that takes a failure as absence is ready
                if (!absentWhenFailed(st, port) || r->failure.closed) n.failure = r->failure;
            } else if (!r->complete) {
                n.wait = r;
            }
        };
        for (auto& [port, r] : st.sides) look(r, port);
        if (withMain && st.main) look(st.main, mainPort(st));
        return n;
    }

    static std::string mainPort(const Stage& st) {
        return st.mainIndex >= 0 ? st.spec->inputs[static_cast<size_t>(st.mainIndex)].id
                                 : std::string();
    }

    // An optional input whose source fails arrives absent (the spec's absentWhenFailed). Not the
    // list of a run per item: without it there are no items.
    static bool absentWhenFailed(const Stage& st, const std::string& port) {
        if (among(st.liftedPorts, port)) return false;
        for (const PortSpec& p : st.spec->inputs) {
            if (p.id == port) return p.absentWhenFailed;
        }
        return false;
    }

    StepResult step(Job& j, size_t maxChunks, size_t& used) {
        if (j.kind == Job::Kind::Group) return stepGroup(j, maxChunks, used);
        if (j.kind == Job::Kind::Seek) return stepSeek(j, used);
        if (j.kind == Job::Kind::Repeat) return stepRepeat(j, used);
        // A node run per item reads its lists and every other input whole
        bool whole = j.kind == Job::Kind::Whole || j.kind == Job::Kind::Lift;
        // Inputs: the other inputs (and, for a whole op, the main one) must be finished
        {
            std::lock_guard<std::mutex> l(mu);
            if (j.cancel.cancelled()) {
                abandon(j, 0, true);
                return StepResult::Finished;
            }
            // An edit between taking the job and this: a dropped stage's inputs may be gone
            if (j.keep < j.stages.size()) truncate(j);
            // Inputs another job gave up are planned again: waiting on them would never end
            for (size_t i = 0; i < j.stages.size(); ++i) {
                Stage& st = *j.stages[i];
                bool ok = i != 0 || refresh(st.main);
                for (auto& [_, r] : st.sides) ok = ok && (st.begun || refresh(r));
                if (!ok) {
                    abandon(j, 0, true); // its input left the graph: so has it, by its key
                    return StepResult::Finished;
                }
            }
            for (size_t i = 0; i < j.stages.size(); ++i) {
                Stage& st = *j.stages[i];
                if (st.begun) continue;
                Need need = sidesReady(st, whole || (i == 0 && st.main && st.main->failed));
                if (need.failure) {
                    Failure f = *need.failure;
                    failFrom(j, i, f, true);
                    return StepResult::Finished;
                }
                if (need.wait) {
                    raiseWant(need.wait, kAll, j.priority);
                    j.waitingOn = need.wait;
                    j.waitingMain = false;
                    need.wait->waiters.push_back(jobOf(j));
                    return StepResult::Waiting;
                }
            }
            if (!whole && !j.stages.empty() && j.stages[0]->main && j.stages[0]->main->failed) {
                failFrom(j, 0, j.stages[0]->main->failure, true);
                return StepResult::Finished;
            }
            // Early cutoff: a head whose inputs are all finished is looked up by their contents
            while (!j.stages.empty() && !j.stages[0]->begun) {
                Stage& head = *j.stages[0];
                if (!whole && head.main && !head.main->complete) break;
                auto ck = contentRunKey(head);
                if (!ck) break;
                std::vector<Rope> values;
                for (size_t p = 0; p < head.outs.size(); ++p) {
                    Rope v;
                    if (!head.outs[p]->absent && !cache.get(outputKey(*ck, p), v)) break;
                    values.push_back(std::move(v));
                }
                if (values.size() != head.outs.size()) break;
                countHit(head.runKey);
                if (head.alsoCount) counts[*head.alsoCount].hits++;
                if (auto it = liftFacts.find(*ck); it != liftFacts.end()) {
                    const LiftStatus facts = it->second;
                    liftFacts[head.runKey] = facts;
                }
                for (size_t p = 0; p < head.outs.size(); ++p) {
                    if (head.outs[p]->absent) continue;
                    head.outs[p]->produced = values[p];
                    finishRun(head.outs[p], head, false);
                }
                RunPtr out0 = head.outs.empty() ? nullptr : head.outs[0];
                j.stages.erase(j.stages.begin());
                if (j.stages.empty()) return StepResult::Finished;
                j.stages[0]->main = out0; // the next node reads the found value
            }
            if (j.cancel.cancelled()) {
                abandon(j, 0, true);
                return StepResult::Finished;
            }
            // Nothing asked for yet (a job planned for a value nobody wants all of): don't run. A
            // begun run first gets its prefix out (stepFused flushes it), then pauses there.
            if (wantsMet(j) && settled(j)) return StepResult::Suspended;
            int64_t timeMs = -1;
            for (auto& st : j.stages) {
                if (st->main && st->main->complete) st->mainSize = st->main->produced.size();
                if (!st->begun && st->limits.timeMs >= 0 &&
                    (timeMs < 0 || st->limits.timeMs < timeMs)) {
                    timeMs = st->limits.timeMs;
                }
            }
            // A fused run's time limit is the smallest of its nodes' (one token for the run)
            if (timeMs >= 0 && !j.stages[0]->begun) j.cancel.setDeadline(timeMs);
        }
        if (j.kind == Job::Kind::Lift) return stepLift(j, maxChunks, used);
        if (whole) return stepWhole(j, maxChunks, used);
        return stepFused(j, maxChunks, used);
    }

    std::weak_ptr<Job> jobOf(Job& j) {
        for (auto& p : jobs) {
            if (p.get() == &j) return p;
        }
        return {};
    }

    // Stage i failed: its outputs get the failure, the stages after it get it from upstream
    void failFrom(Job& j, size_t i, const Failure& f, bool upstream) {
        (void)upstream;
        for (size_t k = i; k < j.stages.size(); ++k) {
            for (auto& r : j.stages[k]->outs) {
                if (!r->complete && !r->failed) failRun(r, f);
            }
        }
        handBack(j, i);
    }

    // The unfinished outputs of the stages before `end`: made again when they're asked for, and now
    // for who asked
    void handBack(Job& j, size_t end) {
        std::vector<std::pair<uint64_t, RunPtr>> asked;
        for (size_t k = 0; k < end && k < j.stages.size(); ++k) {
            for (auto& r : j.stages[k]->outs) {
                if (r->complete || r->failed) continue;
                for (auto id : r->tickets) asked.emplace_back(id, r);
                r->tickets.clear();
            }
        }
        abandon(j, 0, false);
        for (auto& [id, r] : asked) {
            auto t = ticketOf(id);
            if (!t || t->outcome != Ticket::Outcome::Pending) continue;
            if (refresh(r, true)) {
                attachRun(t, r);
                continue;
            }
            t->outcome = Ticket::Outcome::Stale;
            t->status.state = NodeState::Stale;
            closeTicket(id);
        }
    }

    void begin(Stage& st, bool streamedMain, const CancelToken& token) {
        RunInputs given;
        for (auto& [port, r] : st.sides) {
            if (r->failed) continue; // absentWhenFailed (sidesReady let nothing else through)
            given[port] = r->produced;
        }
        StreamedInput streamed;
        if (st.mainIndex >= 0) {
            if (streamedMain) {
                streamed.index = st.mainIndex;
                streamed.sizeBound = st.mainSize != kAll ? st.mainSize : st.inputBound;
            } else if (st.main && !st.main->failed) {
                given[st.spec->inputs[st.mainIndex].id] = st.main->produced;
            }
        }
        st.pr = std::make_unique<PreparedRun>(
            prepareRun(*st.spec, st.params, given, st.limits, streamed, st.listParams));
        // A streamed main input that's already finished is checked now, before running (1.4)
        if (streamedMain && st.mainSize != kAll) {
            const PortSpec& port = st.spec->inputs[st.mainIndex];
            checkLength(port.id, port.constraint, st.mainSize);
            checkMaxInput(st, st.mainSize);
        }
        st.sinks = makeSinks(store, *st.spec, st.pr->limits);
        st.op = st.spec->make();
        st.ctx = std::make_unique<OpContext>(*st.spec, st.pr->params, st.pr->inputs, st.sinks,
                                             st.progress, token, st.pr->limits, &store, st.outTypes,
                                             st.inTypes);
        st.ctx->setAbsent(st.absent());
        // A whole op's main input is among the sides
        RunPtr main = st.main;
        if (!main && !streamedMain && st.mainIndex >= 0)
            if (auto it = st.sides.find(st.spec->inputs[st.mainIndex].id); it != st.sides.end())
                main = it->second;
        if (main) {
            // Another job may still be making it, and fails it under the lock
            std::lock_guard<std::mutex> l(mu);
            if (!main->failed) {
                st.kept =
                    std::make_unique<StageKept>(cache, *st.spec, main->key, sourcesOf(st.node));
                st.ctx->kept = st.kept.get();
            }
        }
        st.begun = true;
    }

    void checkMaxInput(const Stage& st, uint64_t n) {
        if (st.limits.maxInput >= 0 && n > static_cast<uint64_t>(st.limits.maxInput)) {
            throw LimitError(engine_errors::limitInput,
                             {{"size", byteCount(n)}, {"max", byteCount(st.limits.maxInput)}});
        }
    }

    StageError stageError(size_t i, const Stage& st, const OpError& e) {
        StageError se;
        se.index = i;
        se.failure = {e, st.spec->id, st.node};
        se.limit = e.kind() == OpError::Kind::Limit;
        se.cancelled = e.kind() == OpError::Kind::Cancelled;
        if (e.id().name == std::string("limitOutput")) {
            se.what = "outputBudget";
            se.value = e.value("budget");
        } else if (e.id().name == std::string("limitTime")) {
            se.what = "time";
            se.value = e.value("limit");
        } else if (e.id().name == std::string("limitInput")) {
            se.what = "maxInput";
            se.value = e.value("max");
        }
        return se;
    }

    void countRun(const Stage& st) {
        std::lock_guard<std::mutex> l(mu);
        counts[st.runKey].runs++;
        if (st.alsoCount) counts[*st.alsoCount].runs++;
        total.runs++;
    }

    // ---- a node run per item --------------------------------------------------------------------

    // Under mu, as the job is made: what the run needs from the graph (it runs outside the lock)
    void prepareLift(LiftJob& lj, const Node& n) {
        const Typing& ty = graph.typing(n);
        lj.ports = ty.liftedPorts;
        lj.outItems.clear();
        for (auto& t : ty.outputs) lj.outItems.push_back(t.base);
        const OpSpec& s = *n.spec;
        if (s.skipParam >= 0) {
            const ParamSpec& p = s.params[static_cast<size_t>(s.skipParam)];
            std::string v = p.type == ParamType::Bool ? (p.defaultValue.b ? "true" : "false")
                                                      : p.defaultValue.s;
            if (auto it = n.params.find(p.id); it != n.params.end()) {
                if (it->second.kind == RawParam::Kind::String) v = it->second.s;
                if (it->second.kind == RawParam::Kind::Bool) v = it->second.b ? "true" : "false";
            }
            lj.skip = v == s.skipEquals;
        }
    }

    // The run a lifted port reads: the pass before's output for a repeating node's pair, else
    // what's wired into it
    static const RunPtr& liftInput(const Stage& st, const std::string& port) {
        if (st.main && st.mainIndex >= 0 &&
            st.spec->inputs[static_cast<size_t>(st.mainIndex)].id == port)
            return st.main;
        return st.sides.at(port);
    }

    bool isLiftedPort(const LiftJob& lj, const std::string& port) const {
        return std::find(lj.ports.begin(), lj.ports.end(), port) != lj.ports.end();
    }

    // The recipe: the op's key with every lifted port keyed as "a list", so two runs of a node
    // whose lists changed share it, and an item's key is the recipe's with the item's bytes, in the
    // order of `lj.ports`
    ValueKey liftBase(const Stage& st, const LiftJob& lj) {
        static const ValueKey marker = [] {
            KeyHasher h;
            h.add(std::string("bm.lifted"));
            return h.finish();
        }();
        std::vector<KeyInput> inputs;
        const OpSpec& s = *st.spec;
        auto add = [&](const std::string& port) {
            KeyInput in;
            in.id = port;
            if (isLiftedPort(lj, port)) {
                in.present = true;
                in.key = marker;
            } else if (st.main && st.mainIndex >= 0 &&
                       s.inputs[static_cast<size_t>(st.mainIndex)].id == port) {
                in.present = !st.main->failed;
                in.key = st.main->key;
            } else if (auto it = st.sides.find(port); it != st.sides.end()) {
                in.present = !it->second->failed; // as beginItem gives it
                in.key = it->second->key;
            }
            inputs.push_back(in);
        };
        for (auto& p : s.inputs) add(p.id);
        for (auto& p : s.params) {
            if (p.wirable) add(p.id);
        }
        KeyHasher h;
        h.add(std::string("bm.lift"))
            .add(opRunKey(s, store.hasher().algo(), st.params, inputs, st.limits,
                          {st.inTypes, st.outTypes, lj.ports, st.listParams}));
        return h.finish();
    }

    // Hashes at most a slice of the item so a large item can yield between source reads.
    bool keyItem(LiftJob& lj, const NodeId& node, const CancelToken& cancel, uint64_t budget,
                 uint64_t& spent) {
        if (!lj.keyed || lj.keyReady) return true;
        if (!lj.keyWalk) lj.keyWalk.emplace(lj.base);
        auto& key = *lj.keyWalk;
        for (; key.port < lj.lists.size(); ++key.port) {
            if (!key.item) {
                key.item.emplace(lj.lists[key.port].itemRope(lj.next));
                key.hash.add(key.item->size());
            }
            for (; key.piece < key.item->pieceCount(); ++key.piece) {
                if (spent >= budget) return false;
                try {
                    cancel.check();
                } catch (const LimitError& e) {
                    throw LiftFailure{withItem(lj, {e.key(""), e.values(), node})};
                }
                const Piece& pc = key.item->piece(key.piece);
                ChunkPin pin(pc.chunk);
                key.hash.add(pin.data() + pc.offset, pc.length);
                spent += pc.length;
            }
            key.item.reset();
            key.piece = 0;
        }
        lj.itemKey = key.hash.finish();
        lj.keyWalk.reset();
        lj.keyReady = true;
        return spent < budget;
    }

    // Reads the lists, pairs them, finds the recipe's run before; nullopt when it can go on
    std::optional<StepResult> beginLift(Job& j) {
        Stage& st = *j.stages[0];
        LiftJob& lj = *j.lift;
        for (auto& port : lj.ports) lj.lists.emplace_back(liftInput(st, port)->produced);
        for (size_t k = 1; k < lj.lists.size(); ++k) {
            if (lj.lists[k].count() != lj.lists[0].count()) {
                // Two lists pair by position: their lengths must match (2.1)
                throw LiftFailure{{"engine.errors.listLengths",
                                   {{"a", lj.ports[0]},
                                    {"aCount", std::to_string(lj.lists[0].count())},
                                    {"b", lj.ports[k]},
                                    {"bCount", std::to_string(lj.lists[k].count())}},
                                   st.node}};
            }
        }
        lj.count = lj.lists.empty() ? 0 : lj.lists[0].count();
        lj.base = liftBase(st, lj);
        lj.keyed = lj.count <= kLiftMemoItems;
        size_t outs = st.spec->outputs.size();
        if (lj.keyed) {
            std::shared_ptr<const LiftMemo> prev;
            {
                std::lock_guard<std::mutex> l(mu);
                if (auto it = liftMemos.find(lj.base); it != liftMemos.end()) prev = it->second;
            }
            if (prev && prev->outs.size() == outs) {
                // Its outputs must still be in the cache: an item found is shared from them. One
                // that failed there is missed only by who asks for it
                std::vector<std::optional<list::Reader>> found(outs);
                std::vector<bool> lost(outs);
                for (size_t p = 0; p < outs && prev; ++p) {
                    if (st.outs[p]->absent) continue;
                    Rope v;
                    if (p < prev->lost.size() && prev->lost[p]) {
                        std::lock_guard<std::mutex> l(mu);
                        lost[p] = true;
                        if (st.outs[p]->want) prev.reset();
                    } else if (cache.get(prev->outs[p], v)) {
                        found[p].emplace(v);
                    } else {
                        prev.reset();
                    }
                }
                if (prev) {
                    lj.prev = prev;
                    lj.prevLists = std::move(found);
                    lj.lost = std::move(lost);
                }
            }
            lj.memo = std::make_shared<LiftMemo>();
            lj.memo->items.reserve(static_cast<size_t>(lj.count));
            lj.memo->at.reserve(static_cast<size_t>(lj.count));
        }
        lj.sinks.reserve(outs);
        for (size_t p = 0; p < outs; ++p) lj.sinks.emplace_back(store, UINT64_MAX);
        lj.lost.resize(outs);
        for (size_t p = 0; p < outs; ++p) {
            auto& builder = lj.builders.emplace_back();
            if (!st.outs[p]->absent && !lj.lost[p])
                builder = std::make_unique<list::Builder>(store, lj.sinks[p], lj.outItems.at(p));
        }
        lj.starts.assign(outs, 0);
        lj.pendFrom.assign(outs, 0);
        lj.pendTo.assign(outs, 0);
        lj.begun = true;
        {
            std::lock_guard<std::mutex> l(mu);
            st.begun = true;
        }
        st.progress.set(0, lj.count);
        countRun(st);
        return std::nullopt;
    }

    // How many items the outputs have so far
    static uint64_t itemsOut(const LiftJob& lj) {
        for (auto& b : lj.builders)
            if (b) return b->count();
        return 0;
    }

    void flushPending(LiftJob& lj) {
        if (!lj.pending) return;
        for (size_t p = 0; p < lj.sinks.size(); ++p) {
            if (lj.builders[p])
                lj.sinks[p].appendShared(
                    lj.prevLists[p]->value().slice(lj.pendFrom[p], lj.pendTo[p]));
        }
        lj.pending = false;
    }

    void remember(LiftJob& lj, uint32_t at) {
        if (!lj.memo) return;
        lj.memo->items.push_back(lj.itemKey);
        lj.memo->at.push_back(at);
    }

    // The next item, when the recipe's run before had it (by its own key): its results shared
    bool reuseItem(Job& j) {
        Stage& st = *j.stages[0];
        LiftJob& lj = *j.lift;
        uint64_t i = lj.next;
        if (!lj.prev) return false;
        const LiftMemo& prev = *lj.prev;
        uint32_t at = UINT32_MAX;
        bool found = false;
        if (i < prev.items.size() && prev.items[static_cast<size_t>(i)] == lj.itemKey) {
            at = prev.at[static_cast<size_t>(i)];
            found = true;
        } else {
            if (!lj.indexed) {
                lj.prevIndex.reserve(prev.items.size());
                for (size_t k = 0; k < prev.items.size(); ++k)
                    lj.prevIndex.emplace(prev.items[k], prev.at[k]);
                lj.indexed = true;
            }
            if (auto it = lj.prevIndex.find(lj.itemKey); it != lj.prevIndex.end()) {
                at = it->second;
                found = true;
            }
        }
        if (!found || at == UINT32_MAX) return false; // a skipped item runs again
        size_t outs = lj.sinks.size();
        std::vector<list::Item> items(outs);
        bool next = lj.pending;
        for (size_t p = 0; p < outs; ++p) {
            if (!lj.builders[p]) continue;
            items[p] = lj.prevLists[p]->item(at);
            next = next && lj.pendTo[p] == items[p].offset;
        }
        if (!next) flushPending(lj);
        for (size_t p = 0; p < outs; ++p) {
            if (!lj.builders[p]) continue;
            uint64_t base =
                lj.sinks[p].written() + (lj.pending ? lj.pendTo[p] - lj.pendFrom[p] : 0);
            if (j.group) {
                if (!addGroupItem(*j.group->program, lj, p, base, items[p].length)) continue;
            } else {
                lj.builders[p]->add(base, items[p].length);
            }
            if (!lj.pending) lj.pendFrom[p] = items[p].offset, lj.pendTo[p] = items[p].offset;
            lj.pendTo[p] += items[p].length;
        }
        lj.pending = true;
        remember(lj, static_cast<uint32_t>(j.group ? lj.next : itemsOut(lj) - 1));
        lj.keyReady = false;
        ++lj.reused;
        ++lj.next;
        st.progress.set(lj.next, lj.count);
        return true;
    }

    // An item's op, set up: the item in each lifted port, the other inputs as they are
    void beginItem(Job& j) {
        Stage& st = *j.stages[0];
        LiftJob& lj = *j.lift;
        flushPending(lj);
        uint64_t i = lj.next;
        RunInputs given;
        for (auto& [port, r] : st.sides) {
            if (!isLiftedPort(lj, port) && !r->failed) given[port] = r->produced;
        }
        if (st.main && st.mainIndex >= 0 && !st.main->failed) {
            const std::string& id = st.spec->inputs[static_cast<size_t>(st.mainIndex)].id;
            if (!isLiftedPort(lj, id)) given[id] = st.main->produced;
        }
        for (size_t k = 0; k < lj.ports.size(); ++k) given[lj.ports[k]] = lj.lists[k].itemRope(i);
        try {
            lj.pr = std::make_unique<PreparedRun>(
                prepareRun(*st.spec, st.params, given, st.limits, {}, st.listParams));
            for (size_t p = 0; p < lj.sinks.size(); ++p) {
                lj.starts[p] = lj.sinks[p].written();
                uint64_t own = lj.sinks[p].ownBytes(), b = lj.pr->limits.outputBudget;
                lj.sinks[p].setBudget(b > UINT64_MAX - own ? UINT64_MAX : own + b);
            }
            lj.ctx = std::make_unique<OpContext>(*st.spec, lj.pr->params, lj.pr->inputs, lj.sinks,
                                                 lj.progress, j.cancel, lj.pr->limits, &store,
                                                 st.outTypes, st.inTypes);
            auto absent = st.absent();
            for (size_t p = 0; p < absent.size(); ++p) absent[p] = absent[p] || lj.lost[p];
            lj.ctx->setAbsent(std::move(absent));
            lj.op = st.spec->make();
            lj.fed = 0;
            lj.inItem = true;
            if (st.spec->shape == Shape::Streaming)
                static_cast<StreamingOp*>(lj.op.get())->begin(*lj.ctx);
        } catch (const OpError& e) {
            itemError(j, e);
        }
    }

    // Feeds the item under way up to the slice's budget, including source loads.
    void advanceItem(Job& j, uint64_t budget, uint64_t& spent) {
        Stage& st = *j.stages[0];
        LiftJob& lj = *j.lift;
        spent += kLiftItemCost;
        try {
            if (st.spec->shape == Shape::Streaming) {
                auto* op = static_cast<StreamingOp*>(lj.op.get());
                const Rope* main =
                    st.mainIndex >= 0 && static_cast<size_t>(st.mainIndex) < lj.pr->inputs.size()
                        ? &lj.pr->inputs[static_cast<size_t>(st.mainIndex)].rope()
                        : nullptr;
                if (main) {
                    for (size_t k = main->findPiece(lj.fed); k < main->pieceCount(); ++k) {
                        if (spent >= budget) return;
                        lj.ctx->checkCancel();
                        const Piece& pc = main->piece(k);
                        auto skip = static_cast<size_t>(lj.fed - main->pieceStart(k));
                        ChunkPin pin(pc.chunk);
                        op->push(*lj.ctx,
                                 ByteSpan{pin.data() + pc.offset + skip, pc.length - skip});
                        lj.fed += pc.length - skip;
                        spent += pc.length - skip;
                    }
                }
                lj.ctx->checkCancel();
                op->end(*lj.ctx);
            } else {
                auto* op = dynamic_cast<WholeOp*>(lj.op.get());
                if (!op) throw std::logic_error(st.spec->id + ": a whole op must be a WholeOp");
                lj.ctx->checkCancel();
                uint64_t in = 0;
                for (auto& v : lj.pr->inputs) in += v.size();
                bool done = op->stepWithSourceCache(
                    *lj.ctx, std::max<uint64_t>(budget - std::min(budget, spent), 1));
                if (!done) {
                    spent = std::max(spent, budget);
                    return;
                }
                spent += in;
            }
        } catch (const OpError& e) {
            itemError(j, e);
            return;
        }
        if (outputsFailed(j)) return;
        // The item's results: a range of each output's payload
        for (size_t p = 0; p < lj.sinks.size(); ++p) {
            if (lj.builders[p])
                lj.builders[p]->add(lj.starts[p], lj.sinks[p].written() - lj.starts[p]);
        }
        remember(lj, static_cast<uint32_t>(itemsOut(lj) - 1));
        ++lj.ran;
        endItem(lj);
        lj.keyReady = false;
        ++lj.next;
        st.progress.set(lj.next, lj.count);
    }

    // Outputs that failed alone at this item (OpContext::failOutput) have no value, and the others
    // go on, if someone reads them. Under Skip such an item is left out of every output, as one
    // whose run failed. True when the item is done with here
    bool outputsFailed(Job& j) {
        Stage& st = *j.stages[0];
        LiftJob& lj = *j.lift;
        std::vector<std::pair<size_t, Failure>> failed;
        for (size_t p = 0; p < lj.sinks.size(); ++p)
            if (auto* f = lj.ctx->outputFailure(p))
                failed.push_back({p, {f->key, f->values, st.node}});
        if (failed.empty()) return false;
        if (j.cancel.cancelled()) throw Cancelled();
        checkStageSources(st);
        const Failure& first = failed.front().second;
        if (lj.skip && first.key.rfind(st.spec->id + ".", 0) == 0) {
            endItem(lj);
            skipItem(j, first.key, first.values);
            return true;
        }
        std::lock_guard<std::mutex> l(mu);
        if (j.cancel.cancelled()) throw Cancelled();
        bool wanted = false;
        for (auto& [p, f] : failed) {
            lj.builders[p].reset();
            lj.sinks[p].finish();
            lj.lost[p] = true;
            failRun(st.outs[p], withItem(lj, std::move(f)));
        }
        for (size_t p = 0; p < lj.builders.size(); ++p)
            wanted = wanted || (lj.builders[p] && st.outs[p]->want);
        if (wanted) return false;
        endItem(lj);
        throw NoneWanted();
    }

    // What ends a run per item whose outputs that are left nobody asked for
    struct NoneWanted {};

    void endItem(LiftJob& lj) {
        lj.ctx.reset();
        lj.op.reset();
        lj.pr.reset();
        lj.inItem = false;
    }

    // An item's error: left out under Skip (the op's own errors only), else the node's error,
    // naming the item, and where its bytes are when they're a range of a source
    void itemError(Job& j, const OpError& e) {
        Stage& st = *j.stages[0];
        LiftJob& lj = *j.lift;
        if (e.kind() == OpError::Kind::Cancelled) throw Cancelled();
        endItem(lj);
        bool own = !e.id().engine && e.kind() == OpError::Kind::Input;
        if (lj.skip && own) return skipItem(j, e.key(st.spec->id), e.values());
        throw LiftFailure{withItem(lj, {e, st.spec->id, st.node})};
    }

    void skipItem(Job& j, const std::string& key, const std::vector<ErrorValue>& values) {
        Stage& st = *j.stages[0];
        LiftJob& lj = *j.lift;
        ++lj.skipped;
        if (lj.skippedList.size() < kLiftSkipListMax)
            lj.skippedList.push_back({lj.next + 1, key, values});
        remember(lj, UINT32_MAX);
        lj.keyReady = false;
        ++lj.next;
        st.progress.set(lj.next, lj.count);
    }

    // An item's failure: the op's error with the item's number, the count, and where the item's
    // bytes are when its list is a range of a source (Split's: in its input)
    static Failure withItem(const LiftJob& lj, Failure f) {
        uint64_t i = lj.next;
        f.values.push_back({"item", std::to_string(i + 1)});
        f.values.push_back({"items", std::to_string(lj.count)});
        for (size_t k = 0; k < lj.lists.size(); ++k) {
            if (!(lj.lists[k].info().flags & list::kSource)) continue;
            list::Item it = lj.lists[k].item(i);
            f.values.push_back({"itemPort", lj.ports[k]});
            f.values.push_back({"itemOffset", std::to_string(it.offset)});
            f.values.push_back({"itemLength", std::to_string(it.length)});
            break;
        }
        return f;
    }

    StepResult finishLift(Job& j, size_t& used, uint64_t spent, size_t feed) {
        Stage& st = *j.stages[0];
        LiftJob& lj = *j.lift;
        if (j.cancel.cancelled()) throw Cancelled();
        checkStageSources(st);
        flushPending(lj);
        std::vector<Rope> outs(lj.sinks.size());
        for (size_t p = 0; p < lj.sinks.size(); ++p) {
            if (!lj.builders[p]) continue;
            lj.sinks[p].setBudget(UINT64_MAX);
            lj.builders[p]->setSkipped(lj.skipped,
                                       lj.skippedList.empty() ? 0 : lj.skippedList.front().item);
            lj.builders[p]->finish();
            outs[p] = lj.sinks[p].finish();
        }
        std::lock_guard<std::mutex> l(mu);
        if (j.cancel.cancelled()) {
            abandon(j, 0, true);
            return StepResult::Finished;
        }
        LiftStatus f;
        f.on = true;
        f.items = lj.count;
        f.done = lj.count;
        f.reused = lj.reused;
        f.skipped = lj.skipped;
        f.skippedList = lj.skippedList;
        liftFacts[st.runKey] = f;
        if (auto ck = contentRunKey(st)) liftFacts[*ck] = f;
        if (lj.memo) {
            for (auto& r : st.outs) lj.memo->outs.push_back(r->key);
            lj.memo->lost = lj.lost;
            keepMemo(lj.base, lj.memo);
        }
        for (size_t p = 0; p < st.outs.size(); ++p) {
            if (st.outs[p]->absent || st.outs[p]->failed || lj.lost[p]) continue;
            st.outs[p]->produced = std::move(outs[p]);
            finishRun(st.outs[p], st);
        }
        // What the run before had no value of, and this one didn't look for: made if it's asked for
        handBack(j, 1);
        lj.inputChunks.clear();
        used = slicesUsed(spent, feed);
        return StepResult::Finished;
    }

    // A node run per item (bitsmixer-lists.md 2.1-2.3): its lists' items one after
    // another, each the op's own run with the item in its port and the single values as they are,
    // about a slice's budget of items a slice, so a cancel or an edit lands between items. An item
    // found by its own key (unchanged since the recipe's run before) isn't run: its results are
    // shared from that run's outputs. An item's error stops the node, naming the item ("Item 7 of
    // 12: ..."), unless Skip leaves it out.
    StepResult stepLift(Job& j, size_t maxChunks, size_t& used) {
        Stage& st = *j.stages[0];
        LiftJob& lj = *j.lift;
        size_t chunk = store.config().chunkSize;
        size_t feed = exec.pieceBytes() ? std::min(exec.pieceBytes(), chunk) : chunk;
        uint64_t budget = static_cast<uint64_t>(std::max<size_t>(maxChunks, 1)) * feed;
        uint64_t spent = 0;
        try {
            if (!lj.begun) {
                if (auto r = beginLift(j)) return *r;
            }
            SourceChunkWalk::Scope inputScope(lj.inputChunks, &spent);
            while (spent < budget) {
                if (j.cancel.cancelled()) throw Cancelled();
                if (!lj.inItem) {
                    if (lj.next == lj.count) return finishLift(j, used, spent, feed);
                    if (!keyItem(lj, st.node, j.cancel, budget, spent)) break;
                    if (reuseItem(j)) {
                        spent += 64;
                        continue;
                    }
                    beginItem(j);
                    if (!lj.inItem) {
                        spent += kLiftItemCost; // it failed as it began: skipped
                        continue;
                    }
                    if (spent >= budget) break;
                }
                advanceItem(j, budget, spent);
            }
            used = slicesUsed(spent, feed);
            return StepResult::Ready;
        } catch (const Cancelled&) {
            std::lock_guard<std::mutex> l(mu);
            abandon(j, 0, true);
            return StepResult::Finished;
        } catch (const NoneWanted&) {
            std::lock_guard<std::mutex> l(mu);
            handBack(j, 1);
            return StepResult::Finished;
        } catch (const LiftFailure& f) {
            std::lock_guard<std::mutex> l(mu);
            failFrom(j, 0, f.failure, false);
            return StepResult::Finished;
        } catch (const OpError& e) {
            // Around the items: a list that can't be read, the store's budget
            std::lock_guard<std::mutex> l(mu);
            if (j.cancel.cancelled() || e.kind() == OpError::Kind::Cancelled)
                abandon(j, 0, true);
            else
                failFrom(j, 0, {e, st.spec->id, st.node}, false);
            return StepResult::Finished;
        }
    }

    // A whole op runs in steps of about the slice's chunks (WholeOp::step), so a slice stays short
    // even on a large input: between them the job goes back to the scheduler, Ready, as a fused
    // run's does between its slices (ENGINE.md, "Slices")
    StepResult stepWhole(Job& j, size_t maxChunks, size_t& used) {
        Stage& st = *j.stages[0];
        size_t chunk = store.config().chunkSize;
        size_t feed = exec.pieceBytes() ? std::min(exec.pieceBytes(), chunk) : chunk;
        bool resumed = st.begun;
        uint64_t stepped = 0;
        try {
            if (!st.begun) {
                begin(st, false, j.cancel);
                countRun(st);
            }
            auto* op = dynamic_cast<WholeOp*>(st.op.get());
            if (!op) throw std::logic_error(st.spec->id + ": a whole op must be a WholeOp");
            st.ctx->checkCancel();
            uint64_t before = 0;
            for (auto& s : st.sinks) before += s.written();
            bool done = op->stepWithSourceCache(*st.ctx, static_cast<uint64_t>(maxChunks) * feed);
            uint64_t wrote = 0;
            for (auto& s : st.sinks) wrote += s.written();
            stepped = wrote - before;
            if (!done) {
                used = st.progress.takeLong() ? kLongSliceNext : slicesUsed(stepped, feed);
                return StepResult::Ready;
            }
        } catch (const OpError& e) {
            StageError se = stageError(0, st, e);
            std::lock_guard<std::mutex> l(mu);
            if (se.cancelled)
                abandon(j, 0, true);
            else
                failFrom(j, 0, se.failure, false); // a whole op's output is no prefix: no cut
            return StepResult::Finished;
        }
        std::vector<Rope> outs;
        for (auto& s : st.sinks) outs.push_back(s.finish());
        if (resumed) {
            used = slicesUsed(stepped, feed);
        } else { // run in one step: it used its whole input
            uint64_t in = 0;
            for (auto& v : st.pr->inputs) in += v.size();
            used = static_cast<size_t>(in / chunk) + 1;
        }
        std::lock_guard<std::mutex> l(mu);
        if (st.kept) st.kept->endedWell();
        for (size_t p = 0; p < st.outs.size(); ++p) {
            if (st.outs[p]->absent) continue;
            // An output's own error: it fails, the others keep their values
            if (auto* f = st.ctx->outputFailure(p)) {
                failRun(st.outs[p], {f->key, f->values, st.node});
                continue;
            }
            st.outs[p]->produced = std::move(outs[p]);
            finishRun(st.outs[p], st);
        }
        return StepResult::Finished;
    }

    // The pieces each stage sealed since the last look: published, and queued for the next stage
    struct Pending {
        RunPtr run;
        Rope piece;
        // Not braced: GCC 11 would leak `run` when the copy of `piece` throws
        Pending(const RunPtr& r, const Rope& p) : run(r), piece(p) {}
    };

    // Stage i's sealed output (all of it, flushed first if asked): out to be published, and its
    // first output queued for the next stage
    void collect(Job& j, size_t i, bool flush, std::vector<Pending>& out) {
        Stage& st = *j.stages[i];
        for (size_t p = 0; p < st.sinks.size(); ++p) {
            if (flush && !st.ended) st.sinks[p].flush();
            Rope sealed = st.sinks[p].takeSealed();
            if (sealed.empty()) continue;
            out.emplace_back(st.outs[p], sealed);
            if (p == 0 && i + 1 < j.stages.size()) j.stages[i + 1]->inbox.append(sealed);
        }
    }

    // A slice's chunks, as the executor counts them: its bytes in pieces, at least 1
    static size_t slicesUsed(uint64_t spent, size_t feed) {
        return std::max<size_t>(1, static_cast<size_t>((spent + feed - 1) / feed));
    }

    // The last stage with queued input, 0 if none (the head has no inbox: it reads its input)
    static size_t lastQueued(const Job& j) {
        for (size_t k = j.stages.size(); k-- > 1;) {
            if (!j.stages[k]->inbox.empty()) return k;
        }
        return 0;
    }

    // Pushes up to `room` bytes of the last queued stage's input into it: the bytes pushed. The
    // last stage first, so a run's queues stay short.
    uint64_t drainOne(Job& j, uint64_t room, std::vector<Pending>& pend) {
        size_t k = lastQueued(j);
        if (!k) return 0;
        Stage& st = *j.stages[k];
        uint64_t n = std::min<uint64_t>(std::max<uint64_t>(room, 1), st.inbox.size());
        Rope part = st.inbox.slice(0, n);
        st.inbox = st.inbox.slice(n, st.inbox.size());
        uint64_t made = push(j, k, part, std::max<uint64_t>(room, 1));
        collect(j, k, false, pend);
        return std::max(n, made);
    }

    // Whether stage i has input it hasn't taken, or output it owes
    static bool owing(const Stage& st) {
        return !st.ended && st.begun &&
               (!st.rest.empty() || static_cast<const StreamingOp*>(st.op.get())->owes());
    }

    // The last stage that owes (owing), SIZE_MAX if none
    static size_t lastOwing(const Job& j) {
        for (size_t k = j.stages.size(); k-- > 0;) {
            if (owing(*j.stages[k])) return k;
        }
        return SIZE_MAX;
    }

    // Keeps the rest's first chunk pinned, or nothing once the rest is gone
    static void pinRest(Stage& st) {
        if (st.rest.empty()) {
            st.restPin.reset();
            return;
        }
        const ChunkPtr& c = st.rest.piece(0).chunk;
        if (!st.restPin || st.restPin.chunk() != c) st.restPin = ChunkPin(c);
    }

    // Stage i's own output so far, every port (what a bounded push counts)
    static uint64_t ownOutput(const Stage& st) {
        uint64_t n = 0;
        for (auto& s : st.sinks) n += s.ownBytes();
        return n;
    }

    // Feeds a rope into stage i (its main input). An op that bounds its push by its output
    // (pushSome) may stop once it has written `room` bytes: what it didn't take waits in
    // the stage's `rest`, ahead of anything pushed later, for owe() in a later slice. Without a
    // room (the run's end, a cut's stages after it) everything is taken now. Returns the output
    // bytes written, which a slice counts against its budget.
    uint64_t push(Job& j, size_t i, const Rope& data, uint64_t room = UINT64_MAX) {
        Stage& st = *j.stages[i];
        if (st.ended) return 0;
        auto* op = static_cast<StreamingOp*>(st.op.get());
        uint64_t before = ownOutput(st);
        if (owing(st)) {
            if (room != UINT64_MAX) {
                st.rest.append(data);
                pinRest(st);
                return 0;
            }
            // No room limit: what's owed first, then the new input
            owe(j, i, UINT64_MAX);
        }
        try {
            for (size_t k = 0; k < data.pieceCount(); ++k) {
                // Per piece: a cancel, and the run's time limit
                st.ctx->checkCancel();
                const Piece& pc = data.piece(k);
                ChunkPin pin(pc.chunk);
                uint64_t made = ownOutput(st) - before;
                uint64_t left = room == UINT64_MAX ? UINT64_MAX : room - std::min(room, made);
                size_t took = op->pushSome(*st.ctx, ByteSpan{pin.data() + pc.offset, pc.length},
                                           std::max<uint64_t>(left, 1));
                took = std::min<size_t>(took, pc.length);
                st.consumed += took;
                checkMaxInput(st, st.consumed);
                uint64_t of = st.mainSize != kAll     ? st.mainSize
                              : st.inputBound != kAll ? st.inputBound
                                                      : 0;
                st.progress.set(st.consumed, of);
                if (took < pc.length || op->owes()) {
                    uint64_t at = data.pieceStart(k) + took;
                    if (at < data.size()) st.rest = data.slice(at, data.size());
                    pinRest(st);
                    if (room == UINT64_MAX) owe(j, i, UINT64_MAX);
                    break;
                }
            }
        } catch (const OpError& e) {
            throw stageError(i, st, e);
        }
        return ownOutput(st) - before;
    }

    // Stage i's owed work, up to `room` bytes of output (UINT64_MAX: all of it): the output it owes
    // for input it took, then its rest. Returns the output bytes written.
    uint64_t owe(Job& j, size_t i, uint64_t room) {
        Stage& st = *j.stages[i];
        auto* op = static_cast<StreamingOp*>(st.op.get());
        uint64_t before = ownOutput(st);
        for (;;) {
            try {
                while (op->owes()) {
                    st.ctx->checkCancel();
                    uint64_t made = ownOutput(st) - before;
                    if (room != UINT64_MAX && made >= room) return made;
                    op->pushSome(
                        *st.ctx, ByteSpan{},
                        room == UINT64_MAX ? UINT64_MAX : std::max<uint64_t>(room - made, 1));
                }
            } catch (const OpError& e) {
                throw stageError(i, st, e);
            }
            uint64_t made = ownOutput(st) - before;
            if (st.rest.empty() || (room != UINT64_MAX && made >= room)) return made;
            Rope rest = std::move(st.rest);
            st.rest = Rope();
            push(j, i, rest, room == UINT64_MAX ? room : room - made);
            pinRest(st);
            if (room != UINT64_MAX || !owing(st)) return ownOutput(st) - before;
        }
    }

    void publishAll(std::vector<Pending>& pend) {
        for (auto& p : pend) publish(p.run, p.piece);
        pend.clear();
    }

    // A group or lift has complete inputs, and publishes only after all of its items finish.
    static void checkStageSources(const Stage& st) {
        if (st.main) st.main->produced.checkSources();
        for (const auto& [port, run] : st.sides) run->produced.checkSources();
    }

    // Ends stage i: its op's end, then its last output, published and queued for the next
    void endStage(Job& j, size_t i, std::vector<Pending>& pend) {
        Stage& st = *j.stages[i];
        if (!st.ended) {
            auto* op = static_cast<StreamingOp*>(st.op.get());
            // What it still owes first: a slice's end has none left; a cut's stages
            // after it may
            if (owing(st)) owe(j, i, UINT64_MAX);
            try {
                st.ctx->checkCancel();
                // The head's main input was streamed into the op and is now complete.
                if (i == 0 && st.main) st.main->produced.checkSources();
                st.ctx->checkInputSources();
                op->end(*st.ctx);
                if (st.mainIndex >= 0) {
                    const PortSpec& port = st.spec->inputs[st.mainIndex];
                    checkLength(port.id, port.constraint, st.consumed);
                }
            } catch (const OpError& e) {
                if (j.cancel.cancelled()) throw Cancelled();
                throw stageError(i, st, e);
            }
            st.ended = true;
        }
        for (size_t p = 0; p < st.sinks.size(); ++p) {
            Rope last = st.sinks[p].finish();
            if (last.empty()) continue;
            pend.emplace_back(st.outs[p], last);
            if (p == 0 && i + 1 < j.stages.size()) j.stages[i + 1]->inbox.append(last);
        }
    }

    // Ends stages [from, n) at once, each after its queued input (a cut's stages after it)
    void endFrom(Job& j, size_t from, std::vector<Pending>& pend) {
        for (size_t i = from; i < j.stages.size(); ++i) {
            Stage& st = *j.stages[i];
            if (!st.inbox.empty()) {
                Rope in = std::move(st.inbox);
                st.inbox = Rope();
                push(j, i, in);
                collect(j, i, false, pend);
            }
            endStage(j, i, pend);
        }
    }

    // A fused run, one slice. Its budget is in bytes pushed into any stage: the slice's chunks at
    // the executor's piece size (pieceBytes: 256 KiB on the web, a chunk natively), so a slice of
    // a slow fused run stays short (ENGINE.md, "Slices"). What a stage seals waits in the next
    // stage's inbox; queued input goes first, the last stage first, and the head takes new input
    // only when nothing is queued. A preview's flush and the run's end go one stage at a time.
    StepResult stepFused(Job& j, size_t maxChunks, size_t& used) {
        std::vector<Pending> pend;
        try {
            for (size_t i = 0; i < j.stages.size(); ++i) {
                Stage& st = *j.stages[i];
                if (st.begun) continue;
                try {
                    begin(st, true, j.cancel);
                    static_cast<StreamingOp*>(st.op.get())->begin(*st.ctx);
                } catch (const OpError& e) {
                    throw stageError(i, st, e);
                }
                countRun(st);
                if (j.stages.size() > 1) {
                    std::lock_guard<std::mutex> l(mu);
                    counts[st.runKey].fused++;
                    total.fused++;
                }
            }
            size_t chunk = store.config().chunkSize;
            size_t feed = exec.pieceBytes() ? std::min(exec.pieceBytes(), chunk) : chunk;
            uint64_t budget = static_cast<uint64_t>(std::max<size_t>(maxChunks, 1)) * feed;
            uint64_t spent = 0;
            size_t n = j.stages.size();
            for (;;) {
                {
                    std::lock_guard<std::mutex> l(mu);
                    publishAll(pend);
                    if (j.cancel.cancelled()) throw Cancelled();
                }
                if (spent >= budget) break;
                // Owed work first: a stage's output bounded by the slice, the last
                // stage first, as queued input is
                if (size_t k = lastOwing(j); k != SIZE_MAX) {
                    spent += std::max<uint64_t>(owe(j, k, budget - spent), 1);
                    collect(j, k, false, pend);
                    continue;
                }
                // Queued input
                if (lastQueued(j)) {
                    spent += drainOne(j, budget - spent, pend);
                    continue;
                }
                // A flush under way: the next stage's partial chunk out, once the ones before it
                // have taken their input
                if (j.flushAt != SIZE_MAX) {
                    collect(j, j.flushAt, true, pend);
                    if (++j.flushAt >= n) {
                        j.flushAt = SIZE_MAX;
                        j.flushed = true;
                    }
                    continue;
                }
                // The end under way: the next stage ends, after its queued input
                if (j.endAt != SIZE_MAX) {
                    if (j.endAt < n) {
                        endStage(j, j.endAt++, pend);
                        continue;
                    }
                    std::lock_guard<std::mutex> l(mu);
                    publishAll(pend);
                    for (auto& st : j.stages) {
                        for (auto& r : st->outs) finishRun(r, *st);
                    }
                    j.headPin.reset();
                    used = slicesUsed(spent, feed);
                    return StepResult::Finished;
                }
                Rope piece;
                bool preview = false, whole = false;
                {
                    std::lock_guard<std::mutex> l(mu);
                    preview = j.stages.back()->outs[0]->want != kAll;
                    if (wantsMet(j)) {
                        // Out with the prefix asked for, then pause
                        if (!j.flushed) {
                            j.flushAt = 0;
                            continue;
                        }
                        publishAll(pend);
                        j.headPin.reset();
                        used = slicesUsed(spent, feed);
                        return StepResult::Suspended;
                    }
                    Stage& head = *j.stages[0];
                    RunPtr src = head.main;
                    if (!src) {
                        // No main input wired (an optional one): end at once
                        piece = Rope();
                    } else if (j.fed < src->produced.size()) {
                        size_t k = src->produced.findPiece(j.fed);
                        uint64_t end =
                            std::min(src->produced.pieceStart(k) + src->produced.piece(k).length,
                                     j.fed + chunk);
                        // Cut at what's left of the budget; a preview's flush comes where the
                        // whole piece ends, as it did with a chunk a slice
                        uint64_t cut = j.fed + std::min<uint64_t>(feed, budget - spent);
                        whole = end <= cut;
                        piece = src->produced.slice(j.fed, std::min(end, cut));
                    } else if (!src->complete) {
                        // Ask upstream for the next chunk, with what's done so far out first
                        if (preview && !j.flushed) {
                            j.flushAt = 0;
                            continue;
                        }
                        publishAll(pend);
                        raiseWant(src, j.fed + chunk, j.priority);
                        j.waitingOn = src;
                        j.waitingMain = true;
                        src->waiters.push_back(jobOf(j));
                        j.headPin.reset();
                        used = slicesUsed(spent, feed);
                        return StepResult::Waiting;
                    }
                    if (piece.empty()) {
                        // The input has ended: so does every stage, in order
                        j.endAt = 0;
                    }
                }
                if (piece.empty()) continue;
                if (feed < chunk && piece.pieceCount() &&
                    (!j.headPin || j.headPin.chunk() != piece.piece(0).chunk)) {
                    j.headPin = ChunkPin(piece.piece(0).chunk);
                }
                j.fed += piece.size();
                j.flushed = false;
                uint64_t made = push(j, 0, piece, std::max<uint64_t>(budget - spent, 1));
                spent += std::max<uint64_t>(piece.size(), made);
                collect(j, 0, false, pend);
                if (preview && whole) j.flushAt = 0;
            }
            std::lock_guard<std::mutex> l(mu);
            publishAll(pend);
            used = slicesUsed(spent, feed);
            return StepResult::Ready;
        } catch (const Cancelled&) {
            std::lock_guard<std::mutex> l(mu);
            abandon(j, 0, true);
            return StepResult::Finished;
        } catch (const StageError& se) {
            std::lock_guard<std::mutex> l(mu);
            publishAll(pend);
            return stageFailed(j, se);
        } catch (const OpError& e) {
            // From the engine around the stages (the store's budget): the head's error
            std::lock_guard<std::mutex> l(mu);
            return stageFailed(j, stageError(0, *j.stages[0], e));
        }
    }

    // Under mu. A stage's error: a cut at a limit where its output is a prefix, else a failure.
    StepResult stageFailed(Job& j, const StageError& se) {
        if (se.cancelled) {
            abandon(j, 0, true);
            return StepResult::Finished;
        }
        Stage& st = *j.stages[se.index];
        // A held output is never cut: its prefix wasn't checked
        bool cut = se.limit && (se.what == "outputBudget" || se.what == "time") &&
                   st.spec->shape == Shape::Streaming && st.begun && !st.spec->holdsFor(st.params);
        if (!cut) {
            failFrom(j, se.index, se.failure, false);
            return StepResult::Finished;
        }
        // The prefix stays, marked cut; the stages after it end on it
        st.ended = true;
        std::vector<Pending> pend;
        for (size_t p = 0; p < st.sinks.size(); ++p) {
            Rope last = st.sinks[p].finish();
            if (!last.empty()) publish(st.outs[p], last);
            // After what it sealed before: endFrom pushes each stage's queue first
            if (p == 0 && se.index + 1 < j.stages.size())
                j.stages[se.index + 1]->inbox.append(last);
        }
        for (auto& r : st.outs) {
            r->cut = true;
            r->cutLimit = se.what;
            r->cutValue = se.value;
            finishRun(r, st);
        }
        try {
            endFrom(j, se.index + 1, pend);
        } catch (const StageError& next) {
            publishAll(pend);
            return stageFailedAfterCut(j, se, next);
        }
        publishAll(pend);
        for (size_t i = se.index + 1; i < j.stages.size(); ++i) {
            for (auto& r : j.stages[i]->outs) finishRun(r, *j.stages[i]);
        }
        abandon(j, 0, false); // the stages before the cut: unfinished
        return StepResult::Finished;
    }

    StepResult stageFailedAfterCut(Job& j, const StageError& cut, const StageError& next) {
        Stage& st = *j.stages[cut.index];
        for (auto& r : st.outs) {
            if (r->complete) continue;
            r->cut = true;
            r->cutLimit = cut.what;
            r->cutValue = cut.value;
            finishRun(r, st);
        }
        return stageFailed(j, next);
    }

    StepResult stepSeek(Job& j, size_t& used) {
        Stage& st = *j.stages[0];
        Rope window;
        int64_t exactSize = -1;
        uint64_t budget = UINT64_MAX;
        std::optional<Failure> failure;
        bool cancelled = false, declined = false, overLimit = false;
        // Where the window starts in the value: a whole op's offset is clamped to the value's size
        uint64_t start = j.offset;
        try {
            RunInputs given;
            for (auto& [port, r] : st.sides) given[port] = r->produced;
            PreparedRun pr = prepareRun(*st.spec, st.params, given, st.limits, {}, st.listParams);
            budget = pr.limits.outputBudget;
            std::vector<ChunkSink> sinks = makeSinks(store, *st.spec, pr.limits);
            Progress progress;
            OpContext ctx(*st.spec, pr.params, pr.inputs, sinks, progress, j.cancel, pr.limits,
                          &store, st.outTypes, st.inTypes);
            std::unique_ptr<Op> op = st.spec->make();
            {
                std::lock_guard<std::mutex> l(mu);
                counts[st.runKey].seeks++;
                total.seeks++;
            }
            if (st.spec->shape == Shape::Streaming) {
                auto* s = static_cast<StreamingOp*>(op.get());
                SeekPoint sp = s->seek(ctx, j.offset);
                s->beginAt(ctx, sp.input);
                const Rope& in = pr.inputs[static_cast<size_t>(st.mainIndex)].rope();
                uint64_t need = sp.skip + j.length;
                bool ended = true;
                for (size_t k = in.findPiece(sp.input); k < in.pieceCount(); ++k) {
                    ctx.checkCancel();
                    if (sinks[0].written() >= need) {
                        ended = false;
                        break;
                    }
                    const Piece& pc = in.piece(k);
                    uint64_t pieceStart = in.pieceStart(k);
                    auto skip =
                        static_cast<size_t>(sp.input > pieceStart ? sp.input - pieceStart : 0);
                    ChunkPin pin(pc.chunk);
                    s->push(ctx, ByteSpan{pin.data() + pc.offset + skip, pc.length - skip});
                    ++used;
                }
                if (ended) {
                    ctx.checkCancel();
                    ctx.checkInputSources();
                    s->end(ctx);
                }
                window = sinks[0].finish().slice(sp.skip, need);
            } else {
                auto* w = static_cast<WholeOp*>(op.get());
                withSourceCache(ctx, [&] {
                    // The op's own size, else outputSize of the main input (exact for a whole op
                    // without windowSize: the runner's seek check holds it to that)
                    int64_t known = w->windowSize(ctx);
                    if (known < 0 && st.mainIndex >= 0) {
                        known = st.spec->outputSize.forInput(
                            pr.inputs[static_cast<size_t>(st.mainIndex)].size());
                    }
                    uint64_t size = static_cast<uint64_t>(std::max<int64_t>(0, known));
                    uint64_t off = std::min(j.offset, size);
                    start = off;
                    uint64_t n = std::min(j.length, size - off);
                    std::vector<uint8_t> buf(static_cast<size_t>(n));
                    // A window of the whole value, from an op that can fail past what a window
                    // reads: a run costs no more, and only it says that the value is good and its
                    // size final.
                    const bool whole = known >= 0 && off == 0 && n == size;
                    // An op may decline a window for this run: the value is run instead.
                    if (whole && st.spec->failsOnInput) {
                        declined = true;
                    } else if (w->readWindow(ctx, off, buf.size(), buf.data())) {
                        sinks[0].write(buf.data(), buf.size());
                        window = sinks[0].finish();
                        exactSize = known;
                    } else {
                        declined = true;
                    }
                    used = static_cast<size_t>(n / store.config().chunkSize) + 1;
                });
            }
            // The sink counts only the window's bytes: a window that ends past the output limit
            // is one a run never gives, so it fails on the limit as the run does. The test is on
            // the window's real end. A streaming op's empty window lies past the value's end,
            // whose size the seek doesn't learn: it is an empty window, not a failure. An op that
            // holds its output fails a run over the limit rather than cutting it, so its window is
            // tested as a whole op's
            bool past = window.size() == 0 && st.spec->shape == Shape::Streaming &&
                        !st.spec->holdsFor(st.params);
            if (!declined && !past && start + window.size() > budget)
                throw LimitError(engine_errors::limitOutput, {{"budget", byteCount(budget)}});
        } catch (const Cancelled&) {
            cancelled = true;
        } catch (const OpError& e) {
            failure = Failure{e, st.spec->id, st.node};
            overLimit = e.kind() == OpError::Kind::Limit;
            // A streaming op's run keeps its prefix at the output limit, cut: the window comes
            // from that run, as a declined window does
            if (overLimit && e.id().name == std::string("limitOutput") &&
                st.spec->shape == Shape::Streaming && !st.spec->holdsFor(st.params)) {
                failure.reset();
                overLimit = false;
                declined = true;
            }
        }
        std::lock_guard<std::mutex> l(mu);
        // By the seek's own key: the node may make another value since
        const ValueKey vk = outputKey(st.runKey, 0);
        // A limit's failure is the value's, as a run's is: the node's state says it, and later
        // requests get it without running
        if (failure && overLimit && !runs.count(vk))
            runs.emplace(vk, failedRun(vk, st.node, *failure));
        auto t = ticketOf(j.ticket);
        const size_t port = t ? portOf(t->req) : 0;
        if (t && t->outcome == Ticket::Outcome::Pending && declined && !cancelled && !failure) {
            // Declined: the ticket joins a run of the value, as a request that can't seek does,
            // and the value's later windows don't seek
            declinedSeeks[vk] = true;
            ask(t->id, t->req.node, port);
            attach(t, port);
            notifyAll();
            return StepResult::Finished;
        }
        if (t && t->outcome == Ticket::Outcome::Pending) {
            if (cancelled) {
                t->outcome = Ticket::Outcome::Cancelled;
                t->status.state = NodeState::Cancelled;
            } else if (failure) {
                t->status.errorKey = failure->key;
                t->status.errorValues = failure->values;
                t->status.errorNode = failure->node;
                hideErrorOfCovered(t->status, t->req.shown);
                t->status.state = NodeState::Error;
                t->outcome = Ticket::Outcome::Error;
            } else {
                t->window = window;
                if (exactSize < 0) {
                    if (auto size = staticSize(t->req.node, port))
                        exactSize = static_cast<int64_t>(*size);
                }
                // The size a run would give: an op that can fail on its input may fail past the
                // window, and a size over the node's output limit is cut. Both are known only from
                // a run, so the size stays a lower bound
                if (st.spec->failsOnInput || static_cast<uint64_t>(exactSize) > budget)
                    exactSize = -1;
                t->size = exactSize;
                if (exactSize >= 0) exactSeeks[vk] = true;
                if (t->req.format && t->req.offset == 0) {
                    t->format = std::make_shared<FormatMemo>(false);
                    t->formatValue = window;
                }
                if (t->req.pin) {
                    for (size_t k = 0; k < window.pieceCount(); ++k) {
                        t->pins.emplace_back(window.piece(k).chunk);
                    }
                }
                t->status.state = NodeState::Done;
                t->outcome = Ticket::Outcome::Value;
            }
            closeTicket(j.ticket);
            notifyAll();
        }
        return StepResult::Finished;
    }

    // ---- requests -----------------------------------------------------------------------------

    // A window computed alone: a seekable op whose inputs are all finished now (14.5.2)
    bool trySeek(const TicketStatePtr& t, const NodeId& node, size_t port, const RunPtr& run) {
        const Node& n = *graph.node(node);
        const OpSpec& s = *n.spec;
        if (!s.seekableFor(n.params) || port != 0 || t->req.length == kAll) return false;
        if (repeating(n)) return false; // a window of one pass isn't the value
        if (lifted(n)) return false;    // nor is one item's
        // A streaming op seeks along its main input; a whole op with none (a generator) reads
        // its window from its parameters alone
        if (mainInput(s) < 0 && s.shape != Shape::Whole) return false;
        if (run && (run->complete || run->failed)) return false;
        if (auto vk = valueKey(node, port); vk && declinedSeeks.count(*vk)) return false;
        uint64_t have = run ? run->produced.size() : 0;
        if (have >= t->req.offset + t->req.length) return false;
        // A streaming op seeks only past what a prefix run would reach soon
        if (s.shape == Shape::Streaming &&
            t->req.offset < have + 4 * static_cast<uint64_t>(store.config().chunkSize)) {
            return false;
        }
        auto st = makeStage(node);
        planSides(*st, true);
        for (auto& [_, r] : st->sides) {
            if (!r->complete || r->failed) return false;
        }
        if (staticConstraint(node)) return false;
        auto job = std::make_shared<Job>();
        job->kind = Job::Kind::Seek;
        job->order = nextOrder++;
        job->priority = t->req.priority;
        job->ticket = t->id;
        job->offset = t->req.offset;
        job->length = t->req.length;
        st->outs.clear(); // a window isn't a value: nothing is registered or cached
        job->stages.push_back(std::move(st));
        jobs.push_back(job);
        return true;
    }

    // A request on an instance's output is one on its inner source (the expanded graph's); false
    // with the ticket's error when the port is unknown or gives nothing
    bool instanceRequest(Request& rq, TicketState& t) {
        auto it = instances.find(rq.node);
        if (it == instances.end()) return true;
        const ChainInstance& ci = it->second;
        if (ci.failure) return true; // its kept node answers with the reason
        const ChainDef* def = doc.chain(ci.chain);
        std::string port = rq.port;
        if (port.empty() && def && !def->outputs.empty()) port = def->outputs[0].port;
        auto o = ci.outputs.find(port);
        if (o != ci.outputs.end()) {
            rq.node = o->second.node;
            rq.port = o->second.port;
            return true;
        }
        t.outcome = Ticket::Outcome::Error;
        t.status.state = NodeState::Error;
        t.status.errorNode = it->first;
        if (def && def->output(port)) {
            // An unwired output or a pass through an input without a value
            const ChainOutput* out = def->output(port);
            t.status.errorKey = "engine.errors.inputMissing";
            t.status.errorValues = {{"name", out->from.node.empty() ? port : out->from.node}};
        } else {
            t.status.errorKey = "engine.errors.graphUnknownPort";
            t.status.errorValues = {{"node", it->first}, {"port", port}};
        }
        return false;
    }

    TicketPtr request(const Request& asked) {
        TicketPtr ticket(new Ticket(weak_from_this()));
        std::lock_guard<std::mutex> l(mu);
        try {
            answer(ticket->state_, asked);
        } catch (const std::bad_alloc&) {
            settle();
            throw;
        }
        return ticket;
    }

    // ---- the cover (cover.h) --------------------------------------------------------------------

    static std::string failureKey(const ErrorId& error) {
        return std::string("engine.errors.") + error.name;
    }

    // The ports whose lists run this node per item, on the sheet or inside a group node
    std::vector<std::string> itemPorts(const NodeId& path) const {
        const Node* n = graph.node(path);
        if (n && n->kind != Node::Kind::Chain) return graph.typing(*n).liftedPorts;
        const NodeId group = n ? path : groupOf(instances, path);
        if (group.empty() || !graph.node(group) || !keptChain(*graph.node(group))) return {};
        const auto program = programOf(group);
        if (group == path) return program->liftedPorts;
        const GroupProgram::Step* step = program->step(path);
        return step ? step->liftedPorts : std::vector<std::string>{};
    }

    static void refuseCovered(TicketState& t, const SecretIds& secrets) {
        t.window = Rope();
        t.status = NodeStatus();
        t.status.state = NodeState::Error;
        t.status.errorKey = failureKey(engine_errors::covered);
        t.status.errorNode = t.req.node;
        t.status.covered = {{t.req.port, secrets}};
        t.outcome = Ticket::Outcome::Error;
    }

    // What a request that runs a covered node learns of it
    static NodeStatus veiled(const TicketState& t) {
        NodeStatus s;
        s.state = t.status.state;
        s.errorKey = t.status.errorKey;
        s.errorValues = t.status.errorValues;
        s.errorNode = t.status.errorNode;
        hideErrorValues(s);
        if (s.errorKey.empty()) s.errorKey = failureKey(engine_errors::covered);
        s.covered = {{t.req.port, t.veil}};
        return s;
    }

    // Whether an error's values are of the graph alone, never of a value that went through it
    static bool isOfTheGraph(const std::string& key) {
        using namespace engine_errors;
        static const ErrorId* const known[] = {
            &paramUnknown,        &paramType,        &inputMissing,       &graphCycle,
            &graphTypeMismatch,   &graphUnknownNode, &graphDuplicateNode, &graphUnknownPort,
            &graphPortTaken,      &bypassNoPair,     &bypassChip,         &bypassNoValue,
            &opUnknown,           &limitUnknown,     &repeatNoPair,       &repeatChip,
            &repeatNeverFails,    &chainCycle,       &chainTooDeep,       &chainTooLarge,
            &chainUnknown,        &chainRepeat,      &chainBypass,        &chainInvalid,
            &chainDefaultInvalid, &reportGrouped,    &secretMissing};
        return std::any_of(std::begin(known), std::end(known),
                           [&](const ErrorId* e) { return key == failureKey(*e); });
    }

    // Which item or pass failed, and of how many: any error can have these, and they follow the
    // value
    static bool isOfTheRun(const std::string& name) {
        return name == "item" || name == "items" || name == "pass" || name == "passes";
    }

    static void hideErrorValues(NodeStatus& s) {
        const bool ofTheGraph = isOfTheGraph(s.errorKey);
        for (auto& value : s.errorValues)
            if (!ofTheGraph || isOfTheRun(value.name)) value.value = "\u2026";
    }

    // The values of an error that came from a covered node, for one that isn't covered itself
    void hideErrorOfCovered(NodeStatus& s, const std::vector<NodeId>& shown) const {
        if (!covers.empty() && !s.errorNode.empty() && !allShown(covers.ofNode(s.errorNode), shown))
            hideErrorValues(s);
    }

    NodeStatus statusGiven(const NodeId& id) {
        NodeStatus s = status(id);
        if (covers.empty()) return s;
        s.covered = covers.outputs(id);
        // An instance's status can be its inner node's
        if (s.covered.empty() && (s.inner.empty() || !covers.ofNode(s.inner))) {
            hideErrorOfCovered(s, {});
            return s;
        }
        NodeStatus given;
        given.state = s.state;
        given.waitingOn = std::move(s.waitingOn);
        given.inner = std::move(s.inner);
        given.innerOp = std::move(s.innerOp);
        given.covered = std::move(s.covered);
        if (s.total) {
            given.total = 100;
            given.done = static_cast<uint64_t>(100.0 * static_cast<double>(s.done) /
                                               static_cast<double>(s.total));
            given.done = std::min<uint64_t>(given.done, given.total);
        }
        given.errorKey = std::move(s.errorKey);
        given.errorValues = std::move(s.errorValues);
        given.errorNode = std::move(s.errorNode);
        hideErrorValues(given);
        return given;
    }

    void answer(const TicketStatePtr& t, const Request& asked) {
        t->id = nextTicket++;
        tickets[t->id] = t;
        t->req = asked;
        if (auto secrets = covers.of(asked.node, asked.port); !allShown(secrets, asked.shown)) {
            if (!asked.runCovered) {
                refuseCovered(*t, secrets);
                return;
            }
            t->veil = secrets;
        }
        Request rq = asked;
        bool known = instanceRequest(rq, *t);
        t->req = rq;
        if (!known) return;
        const Node* n = graph.node(rq.node);
        if (!n) {
            // Inside a group node: one item's (or pass's) run gives it
            NodeId g = groupOf(instances, rq.node);
            if (!g.empty() && graph.node(g)) {
                probeRequest(t, g);
                return;
            }
        }
        size_t port = 0;
        bool badPort = false;
        if (n && !rq.port.empty()) {
            badPort = (n->kind == Node::Kind::Op && n->spec && n->spec->outputIndex(rq.port) < 0) ||
                      (n->kind == Node::Kind::Input && rq.port != kInputPort) ||
                      (keptChain(*n) && !n->def->output(rq.port));
            if (!badPort) port = portIndex(*n, rq.port);
        }
        if (!n || badPort) {
            t->outcome = Ticket::Outcome::Error;
            t->status.state = NodeState::Error;
            t->status.errorNode = rq.node;
            if (!n) {
                t->status.errorKey = "engine.errors.graphUnknownNode";
                t->status.errorValues = {{"node", rq.node}};
            } else {
                t->status.errorKey = "engine.errors.graphUnknownPort";
                t->status.errorValues = {{"node", rq.node}, {"port", rq.port}};
            }
            return;
        }
        ask(t->id, rq.node, port);
        // A window a seekable op computes alone, without a run of the value
        {
            NodeId producer = rq.node;
            size_t pport = port;
            if (resolve(producer, pport, nullptr) && graph.node(producer)->kind == Node::Kind::Op) {
                auto vk = valueKey(producer, pport);
                RunPtr existing;
                if (vk) {
                    if (auto it = runs.find(*vk); it != runs.end()) existing = it->second;
                }
                if (vk && !cache.contains(*vk) && trySeek(t, producer, pport, existing)) {
                    unask(t->id);
                    exec.wake();
                    return;
                }
            }
        }
        attach(t, port);
    }

    // A ticket on a run of its value: planned (in progress, cached, or a new job), and its window
    // wanted from it
    void attach(const TicketStatePtr& t, size_t port) {
        attachRun(t, plan(t->req.node, port, true));
    }

    void attachRun(const TicketStatePtr& t, RunPtr run) {
        const Request& rq = t->req;
        ticketRuns[t->id] = run;
        run->tickets.push_back(t->id);
        if (run->input && !run->complete) {
            t->status.state = NodeState::Waiting;
            t->status.waitingOn = run->node;
        }
        if (run->failed) {
            failTickets(*run, &run->failure, false);
            return;
        }
        deliver(t->id);
        if (t->outcome != Ticket::Outcome::Pending) return;
        uint64_t end = rq.length == kAll ? kAll : rq.offset + rq.length;
        raiseWant(run, end, rq.priority);
        if (run->job && run->job->phase == Job::Phase::Suspended)
            run->job->phase = Job::Phase::Ready;
        exec.wake();
    }

    void dropTicket(uint64_t id, bool cancel) {
        std::lock_guard<std::mutex> l(mu);
        auto t = ticketOf(id);
        if (t && cancel && t->outcome == Ticket::Outcome::Pending) {
            t->outcome = Ticket::Outcome::Cancelled;
            t->status.state = NodeState::Cancelled;
        }
        closeTicket(id);
        tickets.erase(id);
        for (auto& j : jobs) {
            if (j->kind == Job::Kind::Seek && j->ticket == id) cancelJob(j);
        }
        dropUnneeded();
        notifyAll();
    }

    // ---- generations --------------------------------------------------------------------------

    // A repeat's passes are planned by its node, as they go. When that one left the graph or makes
    // another value now, one that makes this value takes its place.
    void rehome(Stage& st) {
        auto makes = [&](const NodeId& id) {
            const Node* n = graph.node(id);
            return n && repeating(*n) && *runKey(id) == st.runKey;
        };
        if (makes(st.node)) return;
        for (auto& r : st.outs) {
            auto of = makers.find(r->key);
            if (of == makers.end()) continue;
            for (auto& id : of->second) {
                if (!makes(id)) continue;
                st.node = id;
                return;
            }
        }
    }

    // Requests that wait for a value a secret is upstream of now: with equal bytes the value itself
    // may be the same
    void refuseNowCovered() {
        if (covers.empty()) return;
        std::vector<uint64_t> refused;
        for (auto& [id, t] : tickets) {
            if (t->outcome != Ticket::Outcome::Pending) continue;
            auto secrets = covers.of(t->req.node, t->req.port);
            const bool isShown = allShown(secrets, t->req.shown);
            if (t->req.runCovered) t->veil = isShown ? nullptr : secrets;
            if (isShown || t->req.runCovered) continue;
            refuseCovered(*t, secrets);
            refused.push_back(id);
        }
        for (auto id : refused) closeTicket(id);
        for (auto& j : jobs)
            if (j->kind == Job::Kind::Seek &&
                std::find(refused.begin(), refused.end(), j->ticket) != refused.end())
                cancelJob(j);
        if (!refused.empty()) dropUnneeded();
    }

    uint64_t setGraph(Graph g) {
        graph = std::move(g);
        ++gen;
        rebuildKeys();
        covers = Covers(doc, [this](const NodeId& path) { return itemPorts(path); });
        refuseNowCovered();
        std::unordered_map<ValueKey, bool, ValueKeyHash> live;
        for (auto& [np, k] : outKeys) live[k] = true;
        for (auto it = declinedSeeks.begin(); it != declinedSeeks.end();)
            it = live.count(it->first) ? std::next(it) : declinedSeeks.erase(it);
        for (auto it = exactSeeks.begin(); it != exactSeeks.end();)
            it = live.count(it->first) ? std::next(it) : exactSeeks.erase(it);
        // A repeating node's passes live while its value does: an edit elsewhere
        // doesn't stop them
        auto passesLive = [&](const Job& j) {
            for (auto* v : {&j.repeat->cur, &j.repeat->prev, &j.repeat->chosen}) {
                for (auto& r : *v) {
                    if (r) live[r->key] = true;
                }
            }
        };
        for (auto& j : jobs) {
            if (j->kind != Job::Kind::Repeat || j->phase == Job::Phase::Finished) continue;
            bool alive = false;
            for (auto& r : j->stages[0]->outs) alive = alive || live.count(r->key);
            if (!alive) continue;
            rehome(*j->stages[0]);
            passesLive(*j);
        }
        for (auto& j : jobs) {
            if (!j->group || !j->group->probe || j->phase == Job::Phase::Finished) continue;
            const auto& st = *j->stages[0];
            const auto& gj = *j->group;
            const Node* node = graph.node(st.node);
            if (!node || !keptChain(*node) || node->bypass ||
                groupOf(instances, gj.probeNode) != st.node)
                continue;
            auto current = programOf(st.node);
            auto port = current->probePort(gj.probeNode, gj.probePortName);
            if (!port || (gj.pass != 0) != repeating(*node)) continue;
            auto key = runKey(st.node);
            if (!key) continue;
            std::optional<ValueKey> passInput;
            ValueKey passRun = gj.pass ? baseRunKey(st.node) : *key;
            for (uint64_t k = 1; k < gj.pass; ++k) {
                passInput = outputKey(passRun, static_cast<size_t>(current->pairTo));
                passRun = opKey(st.node, &*passInput);
            }
            if (passRun != st.runKey) continue;
            auto recipes = groupProbeRecipes(st.node, *current, passInput);
            auto candidate =
                probeKey(passRun, gj.item, gj.probeNode, *port, recipes.at(gj.probeNode).at(*port));
            if (candidate != st.outs[0]->key) continue;
            live[candidate] = true;
            if (const auto& again = gj.passAgain; again && again->job) {
                live[again->key] = true;
                passesLive(*again->job);
            }
        }
        // Tickets on values that left the graph are stale (before their work is cancelled, which
        // would answer them as cancelled)
        std::vector<uint64_t> stale;
        for (auto& [id, r] : ticketRuns) {
            if (r->complete) continue;
            bool gone = !live.count(r->key);
            // Another node with the same value may keep the run, when this one has another now
            if (auto t = ticketOf(id); t && !gone) {
                const NodeId& node = t->req.node;
                if (graph.node(node)) {
                    auto k = valueKey(node, portOf(t->req));
                    gone = !k || *k != r->key;
                } else {
                    gone = groupOf(instances, node).empty();
                }
            }
            if (gone) stale.push_back(id);
        }
        for (auto& j : jobs) {
            if (j->kind != Job::Kind::Seek || j->phase == Job::Phase::Finished) continue;
            auto t = ticketOf(j->ticket);
            if (!t || t->outcome != Ticket::Outcome::Pending) continue;
            // The window is of the value as the graph had it when the seek was planned
            auto k = valueKey(t->req.node, portOf(t->req));
            if (!k || *k != outputKey(j->stages[0]->runKey, 0)) stale.push_back(j->ticket);
        }
        for (auto id : stale) {
            if (auto t = ticketOf(id)) {
                if (t->outcome == Ticket::Outcome::Pending) {
                    t->outcome = Ticket::Outcome::Stale;
                    t->status.state = NodeState::Stale;
                }
            }
            closeTicket(id);
        }
        // Work whose key left the graph is stale: cancelled by its token. A fused run whose first
        // nodes are still in the graph keeps them and drops the rest.
        for (auto& j : jobs) {
            if (j->phase == Job::Phase::Finished) continue;
            if (j->kind == Job::Kind::Seek) {
                auto t = ticketOf(j->ticket);
                if (!t || t->outcome != Ticket::Outcome::Pending) cancelJob(j);
                continue;
            }
            size_t keep = 0;
            while (keep < j->stages.size()) {
                bool any = false;
                for (auto& r : j->stages[keep]->outs) any = any || live.count(r->key);
                if (!any) break;
                ++keep;
            }
            if (keep == 0) {
                cancelJob(j);
            } else if (keep < j->stages.size()) {
                j->keep = std::min(j->keep, keep); // of two edits in one slice
                if (j->phase != Job::Phase::Running) truncate(*j);
            }
        }
        for (auto it = runs.begin(); it != runs.end();) {
            if (!live.count(it->first)) {
                failTickets(*it->second, nullptr, false);
                it = runs.erase(it);
            } else {
                ++it;
            }
        }
        reapJobs();
        notifyAll();
        exec.wake();
        return gen;
    }

    std::string opOf(const NodeId& id) const {
        const Node* n = graph.node(id);
        return n && n->kind == Node::Kind::Op ? n->op : std::string();
    }

    // An instance's state: its reason when it gives no value; else an output's error, the inner
    // node that runs (or waits), or its outputs' states together
    NodeStatus instanceStatus(const NodeId& id, const ChainInstance& ci) {
        NodeStatus s;
        if (ci.failure) {
            s.state = NodeState::Error;
            s.errorKey = std::string("engine.errors.") + ci.failure->error.name;
            s.errorValues = ci.failure->values;
            s.errorNode = id;
            return s;
        }
        if (ci.mode == ChainInstance::Mode::Bypassed) {
            s.state = NodeState::Bypassed;
            return s;
        }
        if (ci.mode == ChainInstance::Mode::Group) return groupStatus(id);
        std::vector<NodeStatus> outs;
        for (auto& [port, src] : ci.outputs) {
            NodeStatus out = status(src.node);
            const Node* node = graph.node(src.node);
            // A value an exact seek served is done while nothing ran it: a run's own state (a
            // cancel, an error, a cut) is what a run says
            if (node && out.state == NodeState::Idle) {
                auto key = valueKey(src.node, portIndex(*node, src.port));
                if (key && exactSeeks.count(*key)) out.state = NodeState::Done;
            }
            outs.push_back(std::move(out));
        }
        for (auto& o : outs) {
            if (o.state != NodeState::Error) continue;
            s = o;
            s.repeat = {};
            s.lift = {};
            s.inner = o.errorNode;
            s.innerOp = opOf(s.inner);
            return s;
        }
        // The inner node that runs: a stage of a job, under the instance's path
        std::string prefix = id + "/";
        std::optional<NodeStatus> waiting;
        for (auto& j : jobs) {
            if (j->phase == Job::Phase::Finished) continue;
            for (auto& st : j->stages) {
                if (st->node.compare(0, prefix.size(), prefix) != 0) continue;
                NodeStatus in = status(st->node);
                in.inner = st->node;
                in.innerOp = opOf(st->node);
                if (in.state == NodeState::Running) return in;
                if (in.state == NodeState::Waiting && !waiting) waiting = in;
            }
        }
        if (waiting) return *waiting;
        bool all = !outs.empty(), cut = false;
        for (auto& o : outs) {
            all = all && (o.state == NodeState::Done || o.state == NodeState::Cut);
            cut = cut || o.state == NodeState::Cut;
        }
        if (all) {
            s.state = cut ? NodeState::Cut : NodeState::Done;
            return s;
        }
        for (NodeState st : {NodeState::Running, NodeState::Waiting, NodeState::Partial,
                             NodeState::Cancelled, NodeState::Stale}) {
            for (auto& o : outs) {
                if (o.state == st) {
                    s.state = st;
                    return s;
                }
            }
        }
        return s;
    }

    NodeStatus status(const NodeId& id) {
        NodeStatus s;
        if (auto it = instances.find(id); it != instances.end())
            return instanceStatus(id, it->second);
        const Node* n = graph.node(id);
        if (!n) return s;
        if (n->kind == Node::Kind::Op && !n->spec) {
            s.state = NodeState::Opaque;
            return s;
        }
        if (n->kind == Node::Kind::Op && n->bypass) {
            int from, to;
            if (!n->spec->bypassPair(from, to)) {
                // Loaded bypassing an op that can't be: the node's error
                s.state = NodeState::Error;
                s.errorKey = "engine.errors.bypassNoPair";
                s.errorValues = {{"node", id}, {"op", n->spec->id}};
                s.errorNode = id;
                return s;
            }
            s.state = NodeState::Bypassed;
            return s;
        }
        if (n->kind == Node::Kind::Op && n->repeat) {
            int from, to;
            if (!n->spec->repeatPair(from, to)) {
                // Loaded repeating an op that can't: the node's error
                s.state = NodeState::Error;
                s.errorKey = "engine.errors.repeatNoPair";
                s.errorValues = {{"node", id}, {"op", n->spec->id}};
                s.errorNode = id;
                return s;
            }
            if (!neverFailsOk(*n)) {
                s.state = NodeState::Error;
                s.errorKey = "engine.errors.repeatNeverFails";
                s.errorValues = {{"node", id}, {"op", n->spec->id}};
                s.errorNode = id;
                return s;
            }
            s = statusOf(id, *n);
            s.repeat.on = true;
            // A value from the cache, or an error: the facts of the run that made it
            if (s.repeat.passes == 0) {
                if (auto it = repeatFacts.find(*runKey(id)); it != repeatFacts.end())
                    s.repeat = it->second;
            }
            return s;
        }
        NodeStatus st = statusOf(id, *n);
        for (size_t p = 0; n->spec && !lifted(*n) && p < n->spec->outputs.size(); ++p) {
            // An output made apart shows as the node's work while the node has none of its own
            if (partOf(*n, p) < 0 || st.state == NodeState::Running ||
                st.state == NodeState::Waiting || st.state == NodeState::Error)
                continue;
            auto k = valueKey(id, p);
            if (auto it = k ? runs.find(*k) : runs.end(); it != runs.end() && it->second->job)
                st = statusOf(id, *n, p);
        }
        if (lifted(*n)) {
            // Run per item: its items, and how far it is
            st.lift.on = true;
            auto k = valueKey(id, mainOutput(*n));
            bool live = false;
            if (k) {
                if (auto it = runs.find(*k); it != runs.end() && it->second->job &&
                                             it->second->job->kind == Job::Kind::Lift) {
                    st.lift = it->second->job->lift->status;
                    st.lift.on = true;
                    live = true;
                }
            }
            if (!live) {
                if (auto it = liftFacts.find(*runKey(id)); it != liftFacts.end())
                    st.lift = it->second;
                st.lift.on = true;
            }
        }
        return st;
    }

    NodeStatus statusOf(const NodeId& id, const Node& nd) {
        return statusOf(id, nd, mainOutput(nd));
    }

    NodeStatus statusOf(const NodeId& id, const Node& nd, size_t output) {
        NodeStatus s;
        const Node* n = &nd;
        auto k = valueKey(id, output);
        if (!k) {
            Failure why;
            NodeId from = id;
            size_t port = 0;
            const bool empty = keptChain(*n) ? !resolve(from, port, &why) : !hasValues(*n, &why);
            if (!n->bypass && empty) {
                s.state = NodeState::Error;
                s.errorKey = why.key;
                s.errorValues = why.values;
                s.errorNode = why.node;
            }
            return s;
        }
        if (n->kind == Node::Kind::Input) {
            s.state = n->value && n->value->pending ? NodeState::Waiting : NodeState::Done;
            if (n->value && n->value->failure) {
                s.state = NodeState::Error;
                s.errorKey = failureKey(n->value->failure->error);
                s.errorValues = n->value->failure->values;
                s.errorNode = id;
            }
            return s;
        }
        if (keptChain(*n)) {
            auto program = programOf(id);
            for (const auto& [port, made] : program->outputs) {
                if (auto* failed = groupSlot(*program, made, groupedReport)) {
                    s.state = NodeState::Error;
                    s.errorKey = failed->failure->key;
                    s.errorValues = failed->failure->values;
                    s.errorNode = failed->failure->node;
                    return s;
                }
            }
            if (output < program->outputs.size() &&
                groupSlot(*program, program->outputs[output].second, pendingInput)) {
                s.state = NodeState::Waiting;
                return s;
            }
        }
        if (auto it = runs.find(*k); it != runs.end()) {
            Run& r = *it->second;
            if (r.failed) {
                s.state = NodeState::Error;
                s.errorKey = r.failure.key;
                s.errorValues = r.failure.values;
                s.errorNode = failedNode(r.failure, id);
                return s;
            }
            if (r.complete) {
                s.state = r.cut ? NodeState::Cut : NodeState::Done;
                s.cutLimit = r.cutLimit;
                s.cutValue = r.cutValue;
                return s;
            }
            if (auto j = r.job; j && j->kind == Job::Kind::Repeat) {
                // A repeating node's run: "pass 3", with that pass's progress
                const RepeatJob& rr = *j->repeat;
                s.repeat = rr.facts;
                s.repeat.passes = rr.pass;
                if (!rr.begun) {
                    s.state = NodeState::Partial;
                    return s;
                }
                s.state = NodeState::Running;
                RunPtr cur = rr.cur.empty() ? nullptr : rr.cur[static_cast<size_t>(rr.to)];
                if (auto pj = cur ? cur->job : nullptr) {
                    for (auto& st : pj->stages) {
                        s.done = st->progress.done();
                        s.total = st->progress.total();
                        s.search = st->progress.search();
                    }
                    if (pj->phase == Job::Phase::Waiting && pj->waitingOn &&
                        pj->waitingOn->node != id) {
                        s.state = NodeState::Waiting;
                        s.waitingOn = pj->waitingOn->node;
                    }
                }
                return s;
            }
            if (auto j = r.job) {
                for (auto& st : j->stages) {
                    if (st->node == id) {
                        s.done = st->progress.done();
                        s.total = st->progress.total();
                        s.search = st->progress.search();
                        s.frames = st->progress.frames();
                    }
                }
                if (j->phase == Job::Phase::Waiting) {
                    s.state = NodeState::Waiting;
                    if (j->waitingOn) s.waitingOn = j->waitingOn->node;
                } else if (j->phase == Job::Phase::Suspended) {
                    s.state = NodeState::Partial;
                } else {
                    s.state = NodeState::Running;
                }
                return s;
            }
        }
        if (cache.contains(*k)) {
            s.state = NodeState::Done;
            if (auto c = cutInfo.find(*k); c != cutInfo.end()) {
                s.state = NodeState::Cut;
                s.cutLimit = c->second.first;
                s.cutValue = c->second.second;
            }
            return s;
        }
        if (cancelledKeys.count(*k)) {
            s.state = NodeState::Cancelled;
            return s;
        }
        auto last = lastValue.find(id);
        if (last != lastValue.end() && last->second != *k) s.state = NodeState::Stale;
        return s;
    }

    bool idleLocked() const {
        if (running) return false;
        for (auto& j : jobs) {
            if (j->phase == Job::Phase::Ready || j->phase == Job::Phase::Running) return false;
        }
        return true;
    }

    // ---- describe -----------------------------------------------------------------------------

    static const char* phaseName(Job::Phase p) {
        switch (p) {
        case Job::Phase::Ready:
            return "ready";
        case Job::Phase::Running:
            return "running";
        case Job::Phase::Waiting:
            return "waiting";
        case Job::Phase::Suspended:
            return "suspended";
        case Job::Phase::Finished:
            return "finished";
        }
        return "?";
    }

    static std::string runName(const Run* r) {
        if (!r) return "-";
        return "r" + std::to_string(r->serial) + " " + r->node + ":" + std::to_string(r->port);
    }

    static std::string jobName(const Job* j) {
        return j ? "j" + std::to_string(j->order) : std::string("-");
    }

    // Under mu: every job, every run a job, a ticket or the run table holds, and the tickets
    std::string describeLocked() const {
        std::string s;
        auto line = [&](const std::string& l) { s += l + "\n"; };
        size_t pending = 0;
        for (auto& [id, t] : tickets) {
            if (t->outcome == Ticket::Outcome::Pending) ++pending;
        }
        line("evaluator: generation " + std::to_string(gen) + "; " + std::to_string(jobs.size()) +
             " jobs, " + std::to_string(running) + " slices running; " +
             std::to_string(runs.size()) + " runs in the run table; " + std::to_string(pending) +
             " tickets pending" + (closing ? "; closing" : ""));
        // Every run reachable from the jobs, the run table and the tickets, and who reads it
        std::map<uint64_t, RunPtr> all;
        std::map<const Run*, std::vector<std::string>> readers;
        auto note = [&](const RunPtr& r) {
            if (r) all[r->serial] = r;
        };
        for (auto& j : jobs) {
            std::string stages;
            for (auto& st : j->stages) {
                if (!stages.empty()) stages += " > ";
                stages += st->node;
                if (st->begun) stages += st->ended ? " (ended)" : " (begun)";
                for (auto& r : st->outs) note(r);
                if (st->main) {
                    note(st->main);
                    readers[st->main.get()].push_back(jobName(j.get()) + " main");
                }
                for (auto& [port, r] : st->sides) {
                    note(r);
                    readers[r.get()].push_back(jobName(j.get()) + " " + port);
                }
            }
            const char* kind = j->kind == Job::Kind::Fused    ? "fused"
                               : j->kind == Job::Kind::Whole  ? "whole"
                               : j->kind == Job::Kind::Repeat ? "repeat"
                               : j->kind == Job::Kind::Lift   ? "lift"
                               : j->kind == Job::Kind::Group  ? "group"
                                                              : "seek";
            std::string l = "  job " + jobName(j.get()) + " " + kind + " [" + stages +
                            "]: " + phaseName(j->phase) + ", priority " +
                            std::to_string(j->priority) +
                            (j->cancel.cancelled() ? ", cancelled" : "") + ", fed " +
                            std::to_string(j->fed.load());
            if (j->waitingOn) {
                l += ", waiting on " + runName(j->waitingOn.get()) +
                     (j->waitingMain ? " (its next chunk)" : " (all of it)");
            }
            if (j->keep != SIZE_MAX) l += ", keeps " + std::to_string(j->keep) + " stages";
            if (j->kind == Job::Kind::Seek) l += ", for ticket " + std::to_string(j->ticket);
            line(l);
        }
        for (auto& [k, r] : runs) note(r);
        for (auto& [id, r] : ticketRuns) note(r);
        for (auto& [serial, r] : all) {
            const char* state = r->failed ? "failed" : r->complete ? "complete" : "in progress";
            std::string l = "  run " + runName(r.get()) + ": " + state +
                            (r->cut ? ", cut at " + r->cutLimit : "") + ", " +
                            std::to_string(r->produced.size()) + " bytes, want " +
                            (r->want == kAll ? std::string("all") : std::to_string(r->want)) +
                            "; job " + jobName(r->job.get());
            if (r->job) l += std::string(" (") + phaseName(r->job->phase) + ")";
            auto it = runs.find(r->key);
            l += it == runs.end() ? "; not in the run table"
                 : it->second.get() != r.get()
                     ? "; the run table has r" + std::to_string(it->second->serial)
                     : "";
            auto rd = readers.find(r.get());
            if (rd != readers.end()) {
                l += "; read by";
                for (auto& x : rd->second) l += " " + x;
            }
            if (!r->waiters.empty()) {
                // The same waiter many times in a row: once, with its count; the first 8 of them
                l += "; " + std::to_string(r->waiters.size()) + " waiters";
                std::string last;
                size_t times = 0, groups = 0;
                auto flush = [&] {
                    if (times && ++groups <= 8)
                        l += " " + last + (times > 1 ? " x" + std::to_string(times) : "");
                };
                for (auto& w : r->waiters) {
                    auto j = w.lock();
                    std::string name = j ? jobName(j.get()) + "(" + phaseName(j->phase) + ")"
                                         : std::string("gone");
                    if (name == last) {
                        ++times;
                        continue;
                    }
                    flush();
                    last = name;
                    times = 1;
                }
                flush();
                if (groups > 8) l += " ...";
            }
            if (!r->tickets.empty()) {
                l += "; tickets";
                for (auto id : r->tickets) l += " " + std::to_string(id);
            }
            line(l);
        }
        for (auto& [id, t] : tickets) {
            if (t->outcome != Ticket::Outcome::Pending) continue;
            auto r = ticketRuns.find(id);
            line("  ticket " + std::to_string(id) + ": " + t->req.node + " [" +
                 std::to_string(t->req.offset) + ", +" +
                 (t->req.length == kAll ? std::string("all") : std::to_string(t->req.length)) +
                 "), priority " + std::to_string(t->req.priority) + ", on " +
                 (r == ticketRuns.end() ? std::string("a seek") : runName(r->second.get())));
        }
        return s;
    }
};

// ---- Ticket -------------------------------------------------------------------------------------

Ticket::~Ticket() {
    auto core = core_.lock();
    if (!core) return;
    core->dropTicket(state_->id, false);
    // Nothing else has the state now
    if (state_->held) core->cache.release(state_->heldKey);
}

template <class Get>
auto Ticket::read(Get get) const {
    auto core = core_.lock();
    std::unique_lock<std::mutex> l;
    if (core) l = std::unique_lock<std::mutex>(core->mu);
    return get(static_cast<const State&>(*state_));
}

Ticket::Outcome Ticket::outcome() const {
    return read([](const State& s) {
        return s.veil && s.outcome == Outcome::Value ? Outcome::Error : s.outcome;
    });
}

Rope Ticket::window() const {
    return read([](const State& s) { return s.veil ? Rope() : s.window; });
}

std::shared_ptr<const detect::Result> Ticket::formats() const {
    auto core = core_.lock();
    if (!core) return {};
    std::shared_ptr<FormatMemo> memo;
    Rope value;
    {
        std::lock_guard<std::mutex> l(core->mu);
        if (state_->outcome != Outcome::Value || state_->veil) return {};
        memo = state_->format;
        value = state_->formatValue;
    }
    return memo ? memo->get(value) : nullptr;
}

int64_t Ticket::valueSize() const {
    return read([](const State& s) { return s.veil ? int64_t{-1} : s.size; });
}

NodeStatus Ticket::status() const {
    return read([](const State& s) { return s.veil ? EvalCore::veiled(s) : s.status; });
}

void Ticket::cancel() {
    if (auto core = core_.lock()) core->dropTicket(state_->id, true);
}

bool Ticket::wait(uint64_t ms) {
    auto core = core_.lock();
    if (!core) return done();
    auto deadline = Clock::now() + std::chrono::milliseconds(ms);
    if (!core->exec.threaded()) {
        auto* sliced = dynamic_cast<SlicedExecutor*>(&core->exec);
        while (!done() && Clock::now() < deadline) {
            if (!sliced || sliced->pump(16) == 0) break;
        }
        return done();
    }
    std::unique_lock<std::mutex> l(core->mu);
    return core->cv.wait_until(l, deadline, [this] { return state_->outcome != Outcome::Pending; });
}

// ---- Evaluator ----------------------------------------------------------------------------------

Evaluator::Evaluator(Store& store, Executor& executor)
    : core_(std::make_shared<EvalCore>(store, executor)) {
    executor.bind(core_.get());
}

Evaluator::~Evaluator() {
    {
        std::lock_guard<std::mutex> l(core_->mu);
        core_->closing = true;
        for (auto& j : core_->jobs) j->cancel.cancel();
    }
    core_->exec.unbind();
    std::lock_guard<std::mutex> l(core_->mu);
    for (auto& j : core_->jobs) core_->abandon(*j, 0, true);
    core_->jobs.clear();
    core_->runs.clear();
}

uint64_t Evaluator::load(const Graph& graph) {
    Graph g = graph;
    g.validate();
    Expansion x = expand(g);
    std::lock_guard<std::mutex> l(core_->mu);
    core_->doc = std::move(g);
    core_->instances = std::move(x.instances);
    return core_->setGraph(std::move(x.graph));
}

uint64_t Evaluator::edit(const std::vector<Edit>& edits) {
    std::lock_guard<std::mutex> l(core_->mu);
    auto& c = *core_;
    Graph g = c.doc.applied(edits); // throws with the graph unchanged
    // Every instance expanded again: one generation, and an inner node whose recipe didn't
    // change keeps its key, so its value
    Expansion x = expand(g);
    // maxInput isn't in the key (it never changes a value, only refuses one): forget the failed
    // runs of a node with new limits, which a limit may have decided; an instance's, its inner
    // nodes'. A node that takes the place of one with its id may bring other limits too.
    std::vector<NodeId> limited;
    for (auto& e : edits) {
        if (e.kind == Edit::Kind::SetLimits) limited.push_back(e.nodeId);
        if (e.kind == Edit::Kind::AddNode && c.doc.node(e.node.id)) limited.push_back(e.node.id);
    }
    auto forget = [&] {
        for (auto& limitedId : limited) {
            std::vector<NodeId> nodes{limitedId};
            if (auto it = c.instances.find(limitedId);
                it != c.instances.end() && it->second.mode == ChainInstance::Mode::Inlined)
                nodes = it->second.inner;
            for (auto& id : nodes) {
                const Node* n = c.graph.node(id);
                if (!n || (!n->spec && !EvalCore::keptChain(*n))) continue;
                for (size_t p = 0; p < EvalCore::outCount(*n); ++p) {
                    if (auto k = c.valueKey(id, p)) {
                        auto it = c.runs.find(*k);
                        if (it != c.runs.end() && (it->second->failed || it->second->cut))
                            c.runs.erase(it);
                    }
                }
            }
        }
    };
    forget();
    c.doc = std::move(g);
    c.instances = std::move(x.instances);
    const uint64_t gen = c.setGraph(std::move(x.graph));
    forget(); // and at the keys the other edits gave them
    return gen;
}

uint64_t Evaluator::generation() const {
    std::lock_guard<std::mutex> l(core_->mu);
    return core_->gen;
}

Graph Evaluator::graph() const {
    std::lock_guard<std::mutex> l(core_->mu);
    return core_->doc;
}

Graph Evaluator::runGraph() const {
    std::lock_guard<std::mutex> l(core_->mu);
    return core_->graph;
}

std::optional<ChainInstance> Evaluator::instance(const NodeId& path) const {
    std::lock_guard<std::mutex> l(core_->mu);
    auto it = core_->instances.find(path);
    if (it == core_->instances.end()) return std::nullopt;
    return it->second;
}

TicketPtr Evaluator::request(const Request& request) {
    return core_->request(request);
}

NodeStatus Evaluator::status(const NodeId& node) const {
    std::lock_guard<std::mutex> l(core_->mu);
    return core_->statusGiven(node);
}

EvaluatorCounters Evaluator::counters(const NodeId& node) const {
    std::lock_guard<std::mutex> l(core_->mu);
    auto it = core_->runKeys.find(node);
    if (it == core_->runKeys.end()) return {};
    auto c = core_->counts.find(it->second);
    return c == core_->counts.end() ? EvaluatorCounters{} : c->second;
}

EvaluatorCounters Evaluator::totals() const {
    std::lock_guard<std::mutex> l(core_->mu);
    return core_->total;
}

bool Evaluator::idle() const {
    std::lock_guard<std::mutex> l(core_->mu);
    return core_->idleLocked();
}

bool Evaluator::waitIdle(uint64_t ms) {
    auto deadline = Clock::now() + std::chrono::milliseconds(ms);
    if (!core_->exec.threaded()) {
        auto* sliced = dynamic_cast<SlicedExecutor*>(&core_->exec);
        while (Clock::now() < deadline) {
            if (!sliced || sliced->pump(64) == 0) return idle();
        }
        return idle();
    }
    std::unique_lock<std::mutex> l(core_->mu);
    return core_->cv.wait_until(l, deadline, [this] { return core_->idleLocked(); });
}

std::string Evaluator::describe(uint64_t ms) const {
    // A stuck slice may hold the lock: try for a while rather than hang the report
    auto deadline = Clock::now() + std::chrono::milliseconds(ms);
    std::unique_lock<std::mutex> l(core_->mu, std::defer_lock);
    while (!l.try_lock()) {
        if (Clock::now() >= deadline)
            return "evaluator: its lock is held (" + std::to_string(ms) + " ms): no description\n";
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    return core_->describeLocked();
}

void Evaluator::setHooks(EvaluatorHooks hooks) {
    std::lock_guard<std::mutex> l(core_->mu);
    core_->hooks = std::move(hooks);
}

void Evaluator::setListener(std::function<void()> onChange) {
    std::lock_guard<std::mutex> l(core_->mu);
    core_->onChange = std::move(onChange);
}

Cache& Evaluator::cache() {
    return core_->cache;
}

Store& Evaluator::store() {
    return core_->store;
}

} // namespace bineye::bitsmixer

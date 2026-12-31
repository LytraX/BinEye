#pragma once
// The evaluator: runs a graph (graph.h), pull-based and lazy (bitsmixer.md 14.2 to 14.4, and
// 14.5.2's findings). docs/en/architecture/bitsmixer/ENGINE.md describes it in full.
//
// - A request names a node's output port and a byte window ("the first 64 KB", "1 MB at 1 GB"),
//   with a priority. Only what that window needs runs: previews are prefixes, a seekable op with
//   finished inputs computes the window alone, and a request's demand reaches upstream as "this
//   many bytes", a chunk at a time.
// - Consecutive streaming nodes run as one fused run, each output teed into the cache. The run
//   is cut before and after a whole-buffer op, at a node whose output has several readers, and at
//   a node a request names (the fusion policy, ENGINE.md).
// - The cache (cache.h) holds finished values by key, in one budget with the store, spilling under
//   pressure. A request can pin its window: those chunks stay in memory while its ticket lives.
// - Every edit makes a new generation. Work whose key isn't in the new graph is cancelled by its
//   token; work whose key is still there goes on.
// - Each node has a state (running, waiting on another node, cancelled, error, cut at a limit,
//   stale, ...) and its progress in bytes (bitsmixer-nodes.md 4.4, 4.5).
// - The work runs on an executor (executor.h): a thread pool natively, slices pumped by the host in
//   WebAssembly.
//
// Thread-safe: requests, edits, status and cancels come from any thread.
#include "cache.h"
#include "chain.h"
#include "cover.h"
#include "executor.h"
#include "graph.h"

#include <condition_variable>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace bineye::bitsmixer {

enum class NodeState : uint8_t {
    Idle,      // nothing asked for it yet
    Running,   // its run is going
    Waiting,   // its run waits on another node (waitingOn)
    Partial,   // a prefix is computed, and the run is paused until more is asked for
    Done,      // its value is complete
    Cut,       // complete, but cut at a limit: the prefix is kept (cutLimit, cutValue)
    Error,     // an error (errorKey, errorValues); errorNode is where it came from
    Cancelled, // its run was cancelled before it ended
    Stale,     // it had a value, its inputs changed, and it isn't recomputed yet (lazy)
    Bypassed,  // bypassed: its main input passes through (2.10)
    Opaque,    // an op this build doesn't know (D7): no value
};
const char* nodeStateName(NodeState s);

// A repeating node's run, for the page: the passes and why they stopped
struct RepeatPass {
    uint64_t size = 0;
    std::vector<uint8_t> head; // its first bytes (up to kRepeatHead)
};
inline constexpr size_t kRepeatHead = 16;
inline constexpr size_t kRepeatListMax = 256; // the passes listed: the first 256
struct RepeatStatus {
    bool on = false;     // the node repeats (and can)
    uint64_t passes = 0; // the passes run (while it runs: the pass under way)
    uint64_t last = 0;   // the last pass that counts; 0 while it runs
    uint64_t output = 0; // the pass the node gives
    bool past = false;   // `pass` named a pass past the last: it gives the last
    // Why it stopped: "fails" (a pass's error, below), "same", "text", "count", "max", "time";
    // empty while it runs
    std::string stop;
    std::string errorKey; // the error of the pass that failed
    std::vector<ErrorValue> errorValues;
    std::vector<RepeatPass> list; // passes 1 to `passes` that gave a value
};

// A node run per item (bitsmixer-lists.md 2.3): its list's items, how far it is, the
// items found by their own key, and the ones Skip left out (Text to number's Items that don't fit)
struct LiftSkip {
    uint64_t item = 0; // from 1
    std::string errorKey;
    std::vector<ErrorValue> errorValues;
};
inline constexpr size_t kLiftSkipListMax = 16; // the skipped items listed: the first 16
struct LiftStatus {
    bool on = false;     // the node runs per item
    uint64_t items = 0;  // the list's items (0 until its lists are read)
    uint64_t done = 0;   // items run or found so far
    uint64_t reused = 0; // of them, found by their own key (unchanged since the run before)
    uint64_t skipped = 0;
    std::vector<LiftSkip> skippedList;
};

// Said where an allocation has failed: a string that takes it there has the room already
inline constexpr std::string_view kNoMemoryError = "engine.errors.limitNoMemory";

struct NodeStatus {
    NodeState state = NodeState::Idle;
    uint64_t done = 0, total = 0; // progress: bytes of its input done, of the total (0: unknown)
    Progress::Search search;      // the op searches: the progress is a share of the work
    bool frames = false;          // the progress counts an animation's frames
    NodeId waitingOn;
    std::string errorKey;
    std::vector<ErrorValue> errorValues;
    NodeId errorNode;
    // A chain instance's: the inner node its state follows (the one that runs, waits, or failed),
    // by its path id, and that node's op
    NodeId inner;
    std::string innerOp;
    std::string cutLimit, cutValue;
    RepeatStatus repeat;
    LiftStatus lift;
    // The node's covered outputs and the secrets they are made with (cover.h). A status has no more
    // than the state and the share done of such a node then, and … for each value of its error
    std::vector<std::pair<std::string, SecretIds>> covered;
};

struct Request {
    NodeId node;
    std::string port; // "" for the node's first output
    uint64_t offset = 0;
    uint64_t length = UINT64_MAX; // UINT64_MAX: to the end
    int priority = 0;             // higher runs first: a visible monitor over one off screen
    bool pin = false;             // keep the window's chunks in memory while the ticket lives
    bool format = false;          // include format evidence for the available value
    // A node inside a chain instance that runs per item or repeats (a path under its group node,
    // "n5/n2"): the item (from 1) and the pass (from 1) whose run gives its value; 0 for the first
    // item and the first pass. The group job runs that item's chain with its values kept.
    uint64_t item = 0;
    uint64_t pass = 0;
    // The secrets' nodes whose cover is lifted for this request: a value made with another one is
    // refused (engine_errors::covered), also when an edit wires it in while the request waits
    std::vector<NodeId> shown;
    // A covered node runs for this request too, instead of a refusal at once: the answer is then
    // the same refusal, with the state and the error as a status has them
    bool runCovered = false;
};

class Evaluator;
struct EvalCore;

// A request's answer, filled in by the evaluator. Keep it no longer than the evaluator.
class Ticket {
public:
    enum class Outcome : uint8_t { Pending, Value, Error, Cancelled, Stale };
    ~Ticket();
    Ticket(const Ticket&) = delete;
    Ticket& operator=(const Ticket&) = delete;

    Outcome outcome() const;
    bool done() const { return outcome() != Outcome::Pending; }
    // The window: [offset, offset + length), shorter where the value ends
    Rope window() const;
    // The value's size, once it's complete (-1 before)
    int64_t valueSize() const;
    std::shared_ptr<const detect::Result> formats() const;
    NodeStatus status() const; // the error or the cut, when there's one
    // Stops waiting; the work no other request needs is cancelled
    void cancel();
    // Natively: waits until it's done or `ms` passed. With a sliced executor it pumps meanwhile.
    bool wait(uint64_t ms);

private:
    friend class Evaluator;
    friend struct EvalCore;
    // What the evaluator fills in, under EvalCore::mu. It holds this and never the ticket: a
    // ticket's end takes `mu`, so a thread that has `mu` must not be the last to hold one
    struct State {
        State() { status.errorKey.reserve(kNoMemoryError.size()); }
        uint64_t id = 0;
        Request req;
        Outcome outcome = Outcome::Pending;
        Rope window;
        Rope formatValue;
        std::shared_ptr<FormatMemo> format;
        int64_t size = -1;
        NodeStatus status;
        std::vector<ChunkPin> pins;
        SecretIds veil;    // a covered value's, for runCovered: only its state is told
        bool held = false; // the value is held in the cache (pin)
        ValueKey heldKey;
    };
    explicit Ticket(std::weak_ptr<EvalCore> core)
        : core_(std::move(core)), state_(std::make_shared<State>()) {}
    template <class Get>
    auto read(Get get) const;

    std::weak_ptr<EvalCore> core_;
    std::shared_ptr<State> state_;
};
using TicketPtr = std::shared_ptr<Ticket>;

// For tests: called on the executor's thread as each slice of a job starts and as it ends (before
// the slice's outcome is taken in), outside the evaluator's lock, with the nodes of the job's
// stages. A test blocks in them to drive threads into an order it wants.
struct EvaluatorHooks {
    std::function<void(const std::vector<NodeId>& nodes)> sliceStart, sliceEnd;
    // The group has computed its values and is about to publish them under the evaluator lock.
    std::function<void(const NodeId& node, bool probe, bool lifted)> groupFinish;
};

struct EvaluatorCounters {
    uint64_t runs = 0;  // op runs started (a fused run counts each of its nodes)
    uint64_t hits = 0;  // values found in the cache instead of running
    uint64_t seeks = 0; // windows computed alone (seekable ops)
    uint64_t fused = 0; // runs that ran in a fused run with other nodes
};

class Evaluator {
public:
    // The store must outlive the evaluator; the cache shares the store's budget
    Evaluator(Store& store, Executor& executor);
    ~Evaluator(); // cancels the work and waits for the slices in progress

    // A new graph (checked: OpError if it's refused); returns its generation
    uint64_t load(const Graph& graph);
    // Edits, in order, as one new generation, or OpError with the graph unchanged: what the graph
    // is between two of them is never run, nor checked beyond what the next one needs of it
    uint64_t edit(const std::vector<Edit>& edits);
    uint64_t edit(const Edit& one) { return edit(std::vector<Edit>{one}); }
    uint64_t generation() const;
    // The graph as it was loaded and edited: its instances and their definitions
    Graph graph() const;
    // The graph as it runs: each instance expanded into its inner nodes (chain.h)
    Graph runGraph() const;
    // An instance by its path id ("n5", "n5/n3"), or nothing
    std::optional<ChainInstance> instance(const NodeId& path) const;

    TicketPtr request(const Request& request);
    NodeStatus status(const NodeId& node) const;

    // Counted per node of the current graph (identical nodes share their key, so their counts)
    EvaluatorCounters counters(const NodeId& node) const;
    EvaluatorCounters totals() const;

    // True when nothing runs or is ready to run
    bool idle() const;
    // Waits (or pumps) until idle; false after `ms`
    bool waitIdle(uint64_t ms);

    // Its state, for a test that failed or a bug report: every job and its phase, every run with
    // its node, job, readers, waiters and tickets, the pending tickets and the generation. Waits up
    // to `ms` for the lock (a stuck slice may hold it), then says so instead.
    std::string describe(uint64_t ms = 2000) const;
    // Tests only (EvaluatorHooks)
    void setHooks(EvaluatorHooks hooks);
    // The host's listener: called whenever a ticket's outcome may have changed or a job changed
    // state, so a host that answers tickets asynchronously (the desktop's engine process) needs
    // no thread per ticket. Called under the evaluator's lock, from any thread: it must only
    // signal (set a flag, notify its own condition variable), never call the evaluator.
    void setListener(std::function<void()> onChange);

    Cache& cache();
    Store& store();

private:
    std::shared_ptr<EvalCore> core_;
};

} // namespace bineye::bitsmixer

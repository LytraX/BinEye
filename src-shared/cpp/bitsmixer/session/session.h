#pragma once
// A host's session with the engine: the engine's side of the commands a page sends, the same for
// every host (the desktop's engine process, the web worker). The host keeps
// its own transport: the desktop frames these on a pipe with the bulk in shared memory
// (docs/en/architecture/bitsmixer/HOST.md).
//
// - A session owns one store, one executor and one evaluator.
// - Files are handed over open (a handle or descriptor, bitsmixer-sources.md 1.2): the engine
//   never resolves a path. Each comes with the host's change stamp, which keys it.
// - Commands are JSON (load, edit, status); requests are asynchronous: request() returns at once,
//   and the host collects the finished ones with takeCompletions() when its listener fires.
// - A malformed command throws FormError, a refused one OpError: the command fails, never the
//   session (HOST.md, "Hostile input").
// - Documents (DOCUMENT.md): a file the host handed over writable can be opened or
//   created as a container (docOpen, docCreate) under a document id; docSave appends a save,
//   docCompact writes the live entries into another container. An embedded source is an input
//   value { entry: { doc, name, mask? } }, read from the container in place and unmasked as it's
//   read. Embedded bytes go from the engine's own files into the container; they never cross to
//   the page.
// - A patched input (DOCUMENT.md "The patch"): { file } or { entry } with a `patch`,
//   read in place through a PatchedSource; a document's `add` takes the same forms in `from`, so
//   an edited value is written into a new entry by the engine, never by the page.
//
// Thread-safe: commands, requests and cancels come from any thread.
#include "engine/container.h"
#include "core/chunk_sink.h"
#include "engine/evaluator.h"
#include "engine/patch.h"
#include "session/document_secrets.h"
#include "session/graph_form.h"
#include "session/value_writes.h"

#include <nlohmann/json.hpp>

#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace bineye::bitsmixer {

struct SessionConfig {
    StoreConfig store;
    size_t threads = 0;     // the thread pool's size; 0: the session's default
    bool sliced = false;    // a SlicedExecutor the host pumps (WebAssembly without threads)
    size_t sliceChunks = 4; // the chunks one slice may use (the web worker: 1, ENGINE.md "Slices")
    size_t pieceBytes = 0;  // a sliced executor's piece (0: a chunk; the web worker: 256 KiB)
};

// A finished request, as the host answers it
struct Completion {
    uint64_t rid = 0;
    uint64_t tag = 0; // the host's own (the desktop: where the bytes go)
    Ticket::Outcome outcome = Ticket::Outcome::Pending;
    Rope window;
    int64_t size = -1; // the value's size once it's complete
    // A write's (Session::write): the bytes it put in the file, or why it failed there. Its window
    // stays empty
    bool isWrite = false;
    uint64_t written = 0;
    std::exception_ptr failure;
    // A secrets' command's (Session::secrets): its answer, or a failure. Its window stays empty
    std::shared_ptr<const SecretsWork> secrets;
    std::shared_ptr<const detect::Result> formats;
    NodeStatus status;
};

class Session {
public:
    explicit Session(const SessionConfig& config);
    ~Session();
    Session(const Session&) = delete;
    Session& operator=(const Session&) = delete;

    // A file the host opened: `id` names it in the graph's input values ({ "file": id }), `stamp`
    // is the host's change stamp. Replaces a file of the same id.
    void addFile(const std::string& id, std::shared_ptr<const ChunkSource> source,
                 const std::string& stamp);
    // A file handed over open as a FileSource (the hosts' files): `writable` when the host opened
    // it for writing too, so it can hold a document's container; `saveTarget` when it's a file
    // the user chose to save data into, the only kind fileWrite and write() write
    void addFile(const std::string& id, std::shared_ptr<const FileSource> file,
                 const std::string& stamp, bool writable, bool saveTarget = false);
    size_t docCount() const;
    // Its writes under way are cancelled; when it returns, none has the file open
    bool removeFile(const std::string& id);
    size_t fileCount() const;

    // { "cmd": "load", "graph": {...} } -> { "generation" }
    // { "cmd": "edit", "edit": {...} } -> { "generation" }
    // { "cmd": "edit", "edits": [...] } -> { "generation" }: all of them, or none
    // { "cmd": "status", "nodes"?: [...] } -> { "generation", "nodes": { id: status } }
    // { "cmd": "cancelNode", "node" } -> { "cancelled": n }: every pending request on the node
    //   or inside it
    // { "cmd": "stats" } -> the store's numbers
    // { "cmd": "secretsLock" }: the key of the document's secrets is wiped (document_secrets.h)
    // "secretsOpen" and "secretsSeal" too, answered once they're done: a host that answers other
    //   commands meanwhile gives them to secrets()
    nlohmann::json command(const nlohmann::json& cmd);
    static nlohmann::json formatsToJson(const detect::Result&);

    // An asynchronous window request; `rid` is the host's id for it (unique while pending)
    void request(uint64_t rid, const Request& rq, uint64_t tag);
    // A request whose window goes into a save target instead of to the host:
    // { node, port?, offset, length, priority?, item?, pass?, file, at, last? }. The bytes go at
    // `at`, where the file is cut first; `last` flushes it, and may come with no window (length 0).
    // Cancelled as a request is: its completion comes once nothing more is written
    void write(uint64_t rid, const nlohmann::json& cmd, uint64_t tag);
    // "secretsOpen" or "secretsSeal" (document_secrets.h), whose answer comes as a completion.
    // Cancelled as a request is. The texts of `cmd` are wiped
    void secrets(uint64_t rid, nlohmann::json& cmd, uint64_t tag);
    // Cancels a pending request: it completes as cancelled. False if it isn't pending.
    bool cancel(uint64_t rid);
    // Cancels every pending request on a node or inside it (a chain instance's inner nodes, by
    // their path ids): how many
    size_t cancelNode(const std::string& node);
    // The requests finished since the last call
    std::vector<Completion> takeCompletions();
    // The same into `out`, as many as it has room for: a finished request is never lost for want of
    // memory, nor left waiting for it
    void takeCompletions(std::vector<Completion>& out);
    size_t pendingCount() const;
    // Called when completions may be ready, or the evaluator's state changed; under a lock, from
    // any thread: it must only signal
    void setListener(std::function<void()> fn);

    // Every node's state and progress
    nlohmann::json statusJson();
    // Pumps a sliced executor (WebAssembly); 0 when there was nothing to run
    size_t pump(size_t chunks);

    Store& store() { return *store_; }
    Evaluator& evaluator() { return *eval_; }

    static nlohmann::json errorJson(const std::string& key, const std::vector<ErrorValue>& values,
                                    const std::string& node = {});
    static nlohmann::json statusToJson(const NodeStatus& s);
    // A repeating node's facts: { passes, list: [{ size, head }], last, output, stop,
    // past?, error? }
    static nlohmann::json repeatToJson(const RepeatStatus& r);
    // A node run per item's facts: { items, done, reused?, skipped?, skippedList?:
    // [{ item, error }] }
    static nlohmann::json liftToJson(const LiftStatus& l);

private:
    std::shared_ptr<const InputValue> resolveInput(const nlohmann::json& v, const NodeId& node);
    // Hands the writes whose window is there to the writer
    void startWrites();
    std::shared_ptr<const FileSource> saveTarget(const std::string& id) const;
    nlohmann::json docCommand(const std::string& name, const nlohmann::json& cmd);
    // An entry's bytes, unmasked as they're read, and its identity for the cache
    std::shared_ptr<const ChunkSource> entrySource(const nlohmann::json& e, std::string& identity);
    // A file's or an entry's bytes ({ file } or { entry }), and its identity for the cache
    std::shared_ptr<const ChunkSource> baseSource(const nlohmann::json& v, std::string& identity);
    // `v`'s `patch` over a base of `baseSize` bytes, checked (FormError naming the piece)
    static Patch patchOf(const nlohmann::json& v, uint64_t baseSize);

    // A document's container, by id; an embedded source reads through it, so a container opened
    // again under the same id (after a rename by the host) serves the same sources
    struct DocRef {
        std::mutex mu;
        std::shared_ptr<doc::Container> container;
        std::shared_ptr<doc::Container> get() {
            std::lock_guard<std::mutex> l(mu);
            return container;
        }
    };
    std::shared_ptr<DocRef> docRef(const std::string& id, bool create);
    std::shared_ptr<doc::Container> containerOf(const std::string& id);
    // An embedded entry's identity for the cache: the same bytes under another document id (a
    // save copies an entry from the working copy into the user's file) keep it
    std::string entryToken(const std::string& doc, const std::string& name);
    // A compaction written in steps, by the id its container opens under. Let go of by its docClose
    struct CompactRun {
        std::string from;
        std::unique_ptr<doc::Compaction> work;
        std::set<std::string> added;                              // the entries that aren't copies
        std::vector<std::pair<std::string, std::string>> inherit; // (token, entry name)
        std::mutex mu;                                            // one step at a time
    };
    std::shared_ptr<CompactRun> compactionOf(const std::string& id);
    nlohmann::json compactStep(const std::string& into, const std::shared_ptr<CompactRun>& run,
                               uint64_t most);
    void inheritTokens(const std::string& doc,
                       const std::vector<std::pair<std::string, std::string>>& inherit);
    void setContainer(const std::string& id, std::shared_ptr<doc::Container> c);
    // Forgets a document's entries; gives the identities no other document's entry has
    std::vector<std::string> takeTokens(const std::string& doc);

    std::unique_ptr<Store> store_;
    std::unique_ptr<Executor> exec_;
    std::unique_ptr<Evaluator> eval_;

    struct FileEntry {
        std::shared_ptr<const ChunkSource> source;
        std::string stamp;
        std::shared_ptr<const FileSource> file; // when it came as a host's file
        bool writable = false;
        bool saveTarget = false; // a file the user chose to save data into (fileWrite)

        FileEntry() = default;
        // Not braced: GCC 11 would leak `source` when the copy of `stamp` throws
        FileEntry(std::shared_ptr<const ChunkSource> s, const std::string& at)
            : source(std::move(s)), stamp(at) {}
    };
    mutable std::mutex filesMu_;
    std::map<std::string, FileEntry> files_;
    struct ContentEntry {
        std::string hash;
        std::unique_ptr<ChunkSink> sink;
        std::shared_ptr<const InputValue> value;
    };
    std::mutex contentMu_;
    std::map<std::string, ContentEntry> content_;
    mutable std::mutex docsMu_;
    std::map<std::string, std::shared_ptr<DocRef>> docs_;
    std::map<std::string, std::shared_ptr<CompactRun>> compactions_;
    std::map<std::string, std::string> tokens_; // (doc, name) -> an entry's identity
    uint64_t nextToken_ = 1;

    struct Pending {
        TicketPtr ticket; // none for a write without a window, and for the secrets
        uint64_t tag = 0;
        NodeId node; // the node it asked for (an instance's id stays the instance's)
        std::shared_ptr<ValueWrite> write;
        bool writing = false; // the writer has it
        std::shared_ptr<SecretsWork> secrets;
        // Room for the error that says a request's answer couldn't be built
        std::string noMemory = std::string(kNoMemoryError);

        Pending() = default;
        // Not braced: GCC 11 would leak the ticket when a later member throws
        Pending(TicketPtr t, uint64_t tag, const NodeId& node)
            : ticket(std::move(t)), tag(tag), node(node) {}
    };
    static void cancelPending(const Pending& p);
    mutable std::mutex mu_;
    std::map<uint64_t, Pending> pending_;
    std::unique_ptr<ValueWrites> writes_;
    std::unique_ptr<DocumentSecrets> secrets_;
    size_t turn_ = 0; // pump()'s
    std::function<void()> listener_;
    std::mutex listenerMu_;
};

} // namespace bineye::bitsmixer

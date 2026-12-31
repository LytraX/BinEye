#include "session.h"

#include "engine/errors.h"
#include "core/number.h"
#include "core/chunk_sink.h"

#include <blake3.h>

#include <algorithm>
#include <thread>

namespace bineye::bitsmixer {

using json = nlohmann::json;

namespace {

// The pool's default size: the hardware's threads less one for the host's own, at least 2 and at
// most 8. Fused runs of 1 MiB chunks don't use more (the engine's benchmarks), and on Linux
// every thread's stack counts against RLIMIT_DATA, which sits at the budget plus 64 MB (HOST.md).
size_t defaultThreads() {
    size_t hw = std::thread::hardware_concurrency();
    if (hw < 3) return 2;
    return std::min<size_t>(hw - 1, 8);
}

std::vector<uint8_t> hexValue(const std::string& s) {
    if (s.size() % 2) throw FormError("hex needs an even number of digits");
    std::vector<uint8_t> b;
    for (size_t i = 0; i < s.size(); i += 2) {
        auto d = [](char c) -> int {
            if (c >= '0' && c <= '9') return c - '0';
            if (c >= 'a' && c <= 'f') return c - 'a' + 10;
            if (c >= 'A' && c <= 'F') return c - 'A' + 10;
            throw FormError("not a hex digit");
        };
        b.push_back(static_cast<uint8_t>(d(s[i]) << 4 | d(s[i + 1])));
    }
    return b;
}

constexpr size_t kContentPiece = 64 * 1024;
constexpr uint64_t kMaxStretch = 64u << 20; // a write's window

std::string asHex(const std::vector<uint8_t>& bytes) {
    std::string result(bytes.size() * 2, '0');
    constexpr char digits[] = "0123456789abcdef";
    for (size_t i = 0; i < bytes.size(); ++i) {
        result[i * 2] = digits[bytes[i] >> 4];
        result[i * 2 + 1] = digits[bytes[i] & 15];
    }
    return result;
}

// A compact identifier for error replies, including stamps with long browser file names.
std::string fileStampKey(const std::string& identity) {
    blake3_hasher h;
    blake3_hasher_init(&h);
    blake3_hasher_update(&h, identity.data(), identity.size());
    std::vector<uint8_t> digest(16);
    blake3_hasher_finalize(&h, digest.data(), digest.size());
    return asHex(digest);
}

} // namespace

Session::Session(const SessionConfig& config) {
    store_ = std::make_unique<Store>(config.store);
    if (config.sliced) {
        exec_ = std::make_unique<SlicedExecutor>(config.sliceChunks, config.pieceBytes);
    } else {
        exec_ = std::make_unique<ThreadPoolExecutor>(
            config.threads ? config.threads : defaultThreads(), config.sliceChunks);
    }
    eval_ = std::make_unique<Evaluator>(*store_, *exec_);
    eval_->setListener([this] {
        std::lock_guard<std::mutex> l(listenerMu_);
        if (listener_) listener_();
    });
    const auto finished = [this] {
        std::lock_guard<std::mutex> l(listenerMu_);
        if (listener_) listener_();
    };
    writes_ = std::make_unique<ValueWrites>(!config.sliced, finished);
    secrets_ = std::make_unique<DocumentSecrets>(*store_, !config.sliced, finished);
}

Session::~Session() {
    eval_->setListener({});
    writes_.reset();
    secrets_.reset();
    {
        std::lock_guard<std::mutex> l(mu_);
        pending_.clear();
    }
    eval_.reset();
    exec_.reset();
    {
        std::lock_guard<std::mutex> l(filesMu_);
        files_.clear();
    }
    {
        std::lock_guard<std::mutex> l(docsMu_);
        compactions_.clear();
        docs_.clear();
    }
    store_.reset();
}

void Session::addFile(const std::string& id, std::shared_ptr<const ChunkSource> source,
                      const std::string& stamp) {
    std::lock_guard<std::mutex> l(filesMu_);
    files_[id] = FileEntry(std::move(source), stamp);
}

bool Session::removeFile(const std::string& id) {
    std::string stamp;
    bool another = false;
    {
        std::lock_guard<std::mutex> l(filesMu_);
        auto it = files_.find(id);
        if (it == files_.end()) return false;
        stamp = it->second.stamp;
        files_.erase(it);
        // The same file open under another id (two documents of it): its values still serve that
        for (const auto& [other, entry] : files_) another = another || entry.stamp == stamp;
    }
    {
        std::lock_guard<std::mutex> l(mu_);
        for (auto& [rid, p] : pending_)
            if (p.write && p.write->fileId == id) cancelPending(p);
    }
    writes_->cancelAndWait([&](const ValueWrite& w) { return w.fileId == id; });
    // Its values may hold chunks that read it, and a long-lived host's next file has a new stamp:
    // what was worked out from it would only fill the cache
    if (!another) eval_->cache().dropSource("bm.file:" + stamp);
    return true;
}

size_t Session::fileCount() const {
    std::lock_guard<std::mutex> l(filesMu_);
    return files_.size();
}

namespace {

// Node identity belongs to a graph input. One open file can serve several inputs.
class LinkedInputSource : public ChunkSource {
public:
    LinkedInputSource(std::shared_ptr<const ChunkSource> file, NodeId node, std::string stamp)
        : file_(std::move(file)), node_(std::move(node)), stamp_(std::move(stamp)) {}
    uint64_t size() const override { return file_->size(); }
    bool readAt(uint64_t offset, uint8_t* dst, size_t n) const override {
        return file_->readAt(offset, dst, n);
    }
    bool stillReadable() const override { return file_->stillReadable(); }
    bool open() const override { return file_->open(); }
    std::string_view inputNode() const override { return node_; }
    std::string_view inputStamp() const override { return stamp_; }

private:
    std::shared_ptr<const ChunkSource> file_;
    NodeId node_;
    std::string stamp_;
};

} // namespace

std::shared_ptr<const InputValue> Session::resolveInput(const json& v, const NodeId& node) {
    if (!v.is_object()) throw FormError("an input's value must be an object");
    ValueType type = ValueType::Bytes;
    if (v.contains("valueType")) {
        if (!v["valueType"].is_string()) throw FormError("valueType must be a string");
        auto t = v["valueType"].get<std::string>();
        if (t == "text") {
            type = ValueType::Text;
        } else if (t == "number") {
            // The Number input: its value as the page wrote it, checked below
            type = ValueType::Number;
        } else if (t == "bool") {
            type = ValueType::Bool;
        } else if (t != "bytes") {
            throw FormError("unsupported input valueType");
        }
    }
    if (v.contains("error")) {
        if (type != ValueType::Text || v.at("error") != "reportGrouped")
            throw FormError("unsupported generated input error");
        auto value = std::make_shared<InputValue>();
        KeyHasher h;
        value->key = h.add(std::string("bm.input.reportGrouped")).finish();
        value->type = type;
        value->failure = std::make_shared<const ChainFailure>(engine_errors::reportGrouped,
                                                              std::vector<ErrorValue>{});
        return value;
    }
    if (v.contains("missing")) {
        // A secret the user gave no value
        const auto name = v.at("missing").get<std::string>();
        if (name.empty() || name.size() > 64) throw FormError("a missing secret has a short name");
        auto value = std::make_shared<InputValue>();
        KeyHasher h;
        value->key = h.add(std::string("bm.input.missing")).add(name).finish();
        value->type = type;
        value->failure = std::make_shared<const ChainFailure>(
            engine_errors::secretMissing, std::vector<ErrorValue>{{"name", name}});
        return value;
    }
    if (v.contains("pending")) {
        const auto key = v.at("pending").get<std::string>();
        if (type != ValueType::Text || key.empty() || key.size() > 128)
            throw FormError("pending input needs a short text key and type text");
        auto value = std::make_shared<InputValue>();
        KeyHasher h;
        value->key = h.add(std::string("bm.input.pending")).add(key).finish();
        value->type = type;
        value->pending = true;
        return value;
    }
    if (v.contains("content")) {
        const auto& ref = v.at("content");
        const auto id = ref.at("id").get<std::string>();
        const auto hash = ref.at("hash").get<std::string>();
        std::lock_guard<std::mutex> l(contentMu_);
        auto it = content_.find(id);
        if (type != ValueType::Text || it == content_.end() || it->second.hash != hash ||
            !it->second.value)
            throw FormError("staged input content is unavailable");
        return it->second.value;
    }
    if ((type == ValueType::Number || type == ValueType::Bool) &&
        (v.contains("file") || v.contains("entry")))
        throw FormError("a scalar input must be inline");
    if (v.contains("file") || v.contains("entry")) {
        std::string identity;
        auto base = baseSource(v, identity);
        if (v.contains("file"))
            base =
                std::make_shared<LinkedInputSource>(std::move(base), node, fileStampKey(identity));
        if (!v.contains("patch")) return InputValue::source(*store_, base, identity, type);
        // A patch over it: keyed by the base's identity and the patch's hash, so the
        // same base and patch hit the cache and another patch misses it
        Patch p = patchOf(v, base->size());
        if (p.empty()) return InputValue::source(*store_, base, identity, type);
        identity += ":patch:" + patchHash(p);
        auto src = std::make_shared<PatchedSource>(std::move(base), std::move(p));
        return InputValue::source(*store_, src, identity, type);
    }
    if (v.contains("patch")) throw FormError("a patch goes over { file } or { entry }");
    std::vector<uint8_t> bytes;
    if (v.contains("text") && v["text"].is_string()) {
        auto s = v["text"].get<std::string>();
        if (type == ValueType::Number) {
            auto r = number::fromText(s, {});
            if (!r.why.empty()) throw FormError("invalid number input (" + r.why + ")");
            bytes = std::move(r.value);
        } else {
            bytes.assign(s.begin(), s.end());
        }
    } else if (v.contains("hex") && v["hex"].is_string()) {
        bytes = hexValue(v["hex"].get<std::string>());
    } else {
        throw FormError("an input value is { file }, { text } or { hex }");
    }
    if (type == ValueType::Number) {
        // A number value this build reads (a decimal kind or a later one refused, as every reader
        // refuses it): typed by the page, never from a file
        number::ReadResult r = number::read(bytes);
        if (!r.why.empty()) throw FormError("an input number isn't a number value (" + r.why + ")");
    }
    if (type == ValueType::Bool && (bytes.size() != 1 || bytes[0] > 1))
        throw FormError("a bool input is one byte, 00 or 01");
    return InputValue::bytes(*store_, bytes.data(), bytes.size(), type);
}

std::shared_ptr<const ChunkSource> Session::baseSource(const json& v, std::string& identity) {
    if (v.contains("entry")) return entrySource(v["entry"], identity);
    if (!v["file"].is_string()) throw FormError("file must be a file id");
    FileEntry f;
    {
        std::lock_guard<std::mutex> l(filesMu_);
        auto it = files_.find(v["file"].get<std::string>());
        if (it == files_.end()) throw FormError("unknown file id");
        f = it->second;
    }
    // Keyed by the host's stamp (size, mtime, the file id where the OS has one), never by hashing
    // the content first (bitsmixer-nodes.md 3.3)
    identity = "bm.file:" + f.stamp;
    return f.source;
}

Patch Session::patchOf(const json& v, uint64_t baseSize) {
    const json& p = v["patch"];
    if (!p.is_array()) throw FormError("patch: an array of { at, delete, hex }");
    Patch out;
    out.reserve(p.size());
    uint64_t bytes = 0;
    auto whole = [](const json& n) {
        return n.is_number_unsigned() || (n.is_number_integer() && n.get<int64_t>() >= 0);
    };
    for (size_t i = 0; i < p.size(); ++i) {
        const json& c = p[i];
        std::string name = "patch: piece " + std::to_string(i);
        if (!c.is_object() || !c.contains("at") || !c.contains("delete") || !c.contains("hex"))
            throw FormError(name + ": not { at, delete, hex }");
        if (!whole(c["at"])) throw FormError(name + ": at is a whole number");
        if (!whole(c["delete"])) throw FormError(name + ": delete is a whole number");
        if (!c["hex"].is_string()) throw FormError(name + ": hex is a string");
        const auto& h = c["hex"].get_ref<const std::string&>();
        // Counted before it's decoded: a patch past the limit is refused without the work
        bytes += h.size() / 2;
        if (bytes > kPatchMaxBytes) throw FormError(name + ": the patch's bytes pass 1 MiB");
        PatchPiece piece;
        piece.at = c["at"].get<uint64_t>();
        piece.del = c["delete"].get<uint64_t>();
        try {
            piece.bytes = hexValue(h);
        } catch (const FormError& e) {
            throw FormError(name + ": " + e.what());
        }
        out.push_back(std::move(piece));
    }
    std::string why = patchProblem(out, baseSize);
    if (!why.empty()) throw FormError("patch: " + why);
    return out;
}

json Session::command(const json& cmd) {
    if (!cmd.is_object() || !cmd.contains("cmd") || !cmd["cmd"].is_string()) {
        throw FormError("a command is { cmd: <name>, ... }");
    }
    auto name = cmd["cmd"].get<std::string>();
    auto inputs = [this](const json& v, const NodeId& node) { return resolveInput(v, node); };
    if (name == "stageInput") {
        const auto id = cmd.at("id").get<std::string>();
        const auto hash = cmd.at("hash").get<std::string>();
        const auto at = cmd.at("at").get<uint64_t>();
        const auto hex = cmd.at("hex").get<std::string>();
        const auto last = cmd.at("last").get<bool>();
        if (hash.size() != 64 || hash.find_first_not_of("0123456789abcdef") != std::string::npos ||
            id != "report-" + hash || hex.size() > 2 * kContentPiece)
            throw FormError("invalid staged input piece");
        auto bytes = hexValue(hex);
        std::lock_guard<std::mutex> l(contentMu_);
        auto& current = content_[id];
        if (current.value) return json::object();
        if (at == 0) {
            current.hash = hash;
            current.sink = std::make_unique<ChunkSink>(*store_);
        }
        if (!current.sink || current.hash != hash || current.sink->written() != at)
            throw FormError("staged input pieces must arrive in order");
        current.sink->write(bytes.data(), bytes.size());
        if (last) {
            current.value = InputValue::ofRope(current.sink->finish(), ValueType::Text);
            current.sink.reset();
        }
        return json::object();
    }
    if (name == "releaseInput") {
        std::lock_guard<std::mutex> l(contentMu_);
        content_.erase(cmd.at("id").get<std::string>());
        return json::object();
    }
    if (name == "readInputBytes") {
        const auto& value = cmd.at("value");
        const auto at = cmd.at("at").get<uint64_t>();
        const auto length = cmd.at("length").get<size_t>();
        if ((!value.contains("file") && !value.contains("entry")) || length > kContentPiece)
            throw FormError("readInputBytes needs a bounded file or entry window");
        std::string identity;
        auto source = baseSource(value, identity);
        if (value.contains("patch"))
            source = std::make_shared<PatchedSource>(source, patchOf(value, source->size()));
        if (at > source->size()) throw FormError("input window starts beyond its source");
        std::vector<uint8_t> bytes(std::min<uint64_t>(length, source->size() - at));
        if (!bytes.empty() && !source->readAt(at, bytes.data(), bytes.size()))
            throw FormError("input window could not be read");
        return json{{"hex", asHex(bytes)}};
    }
    if (name == "fileStamp") {
        const auto& file = cmd.at("file");
        std::string identity;
        baseSource(json{{"file", file}}, identity);
        return json{{"stamp", fileStampKey(identity)}};
    }
    if (name == "load") {
        if (!cmd.contains("graph")) throw FormError("load needs a graph");
        Graph g = readGraph(cmd["graph"], inputs);
        return json{{"generation", eval_->load(g)}};
    }
    if (name == "edit") {
        if (!cmd.contains("edits")) {
            if (!cmd.contains("edit")) throw FormError("edit needs an edit, or edits");
            return json{{"generation", eval_->edit(readEdit(cmd["edit"], inputs))}};
        }
        const json& list = cmd["edits"];
        if (!list.is_array() || list.empty() || cmd.contains("edit"))
            throw FormError("edits must be an array of edits");
        std::vector<Edit> edits;
        edits.reserve(list.size());
        for (auto& e : list) edits.push_back(readEdit(e, inputs));
        return json{{"generation", eval_->edit(edits)}};
    }
    if (name == "status") {
        if (!cmd.contains("nodes")) return statusJson();
        // Only the nodes asked: every node's status costs as much as the graph is large
        if (!cmd["nodes"].is_array()) throw FormError("nodes must be an array of node ids");
        json some = json::object();
        for (auto& n : cmd["nodes"]) {
            if (!n.is_string()) throw FormError("nodes must be an array of node ids");
            auto id = n.get<std::string>();
            some[id] = statusToJson(eval_->status(id));
        }
        return json{{"generation", eval_->generation()}, {"nodes", some}};
    }
    if (name == "cancelNode") {
        // Every pending request on a node, or on any node inside it when it's a chain instance
        if (!cmd.contains("node") || !cmd["node"].is_string())
            throw FormError("cancelNode takes a node id");
        return json{{"cancelled", cancelNode(cmd["node"].get<std::string>())}};
    }
    if (name == "stats") {
        StoreStats s = store_->stats();
        return json{{"used", s.used},
                    {"opUsed", s.opUsed},
                    {"peak", s.peak},
                    {"budget", s.budget},
                    {"spillFileBytes", s.spillFileBytes},
                    {"spillLiveBytes", s.spillLiveBytes},
                    {"evictions", s.evictions},
                    {"files", fileCount()},
                    {"pending", pendingCount()}};
    }
    if (name == "secretsLock") {
        secrets_->lock();
        return json::object();
    }
    if (name == "secretsOpen" || name == "secretsSeal") return secrets_->run(cmd);
    if (name.rfind("doc", 0) == 0 || name == "fileQuick" || name == "fileWrite")
        return docCommand(name, cmd);
    throw FormError("unknown command: " + name);
}

void Session::request(uint64_t rid, const Request& rq, uint64_t tag) {
    // The ticket may be done at once (a cached value, an unknown node): its listener call may
    // come before it's registered, so the host collects after this returns as well
    TicketPtr t = eval_->request(rq);
    {
        std::lock_guard<std::mutex> l(mu_);
        pending_[rid] = Pending(std::move(t), tag, rq.node);
    }
    std::lock_guard<std::mutex> l(listenerMu_);
    if (listener_) listener_();
}

std::shared_ptr<const FileSource> Session::saveTarget(const std::string& id) const {
    std::lock_guard<std::mutex> l(filesMu_);
    auto it = files_.find(id);
    if (it == files_.end()) throw FormError("unknown file id");
    if (!it->second.saveTarget || !it->second.file)
        throw doc::ContainerError("notSaveTarget",
                                  "a value is written only into a file opened to save into");
    return it->second.file;
}

void Session::write(uint64_t rid, const json& cmd, uint64_t tag) {
    auto count = [&](const char* name) {
        if (!cmd.contains(name) || !cmd[name].is_number_unsigned())
            throw FormError(std::string("valueWrite: ") + name + " is a number >= 0");
        return cmd[name].get<uint64_t>();
    };
    auto text = [&](const char* name) {
        if (!cmd.contains(name) || !cmd[name].is_string())
            throw FormError(std::string("valueWrite: ") + name + " is a string");
        return cmd[name].get<std::string>();
    };
    Pending p;
    p.tag = tag;
    p.write = std::make_shared<ValueWrite>();
    p.write->fileId = text("file");
    p.write->at = count("at");
    if (cmd.contains("last")) {
        if (!cmd["last"].is_boolean()) throw FormError("valueWrite: last is a bool");
        p.write->last = cmd["last"].get<bool>();
    }
    Request rq;
    rq.offset = count("offset");
    rq.length = count("length");
    if (rq.length > kMaxStretch) throw FormError("valueWrite: length is at most 64 MiB");
    if (rq.offset > UINT64_MAX - rq.length || p.write->at > UINT64_MAX - rq.length)
        throw FormError("valueWrite: a range past 2^64");
    if (rq.length) {
        rq.node = text("node");
        if (cmd.contains("port")) rq.port = text("port");
        if (cmd.contains("priority")) {
            if (!cmd["priority"].is_number_integer()) throw FormError("valueWrite: priority");
            rq.priority = cmd["priority"].get<int>();
        }
        readCoverOptions(cmd, rq);
        if (cmd.contains("item")) rq.item = count("item");
        if (cmd.contains("pass")) rq.pass = count("pass");
    }
    // Refused now, not after a value that takes minutes
    (void)saveTarget(p.write->fileId);
    {
        std::lock_guard<std::mutex> l(mu_);
        if (pending_.count(rid)) throw FormError("valueWrite: this id is pending already");
    }
    p.node = rq.node;
    if (rq.length) p.ticket = eval_->request(rq);
    {
        std::lock_guard<std::mutex> l(mu_);
        pending_[rid] = std::move(p);
    }
    std::lock_guard<std::mutex> l(listenerMu_);
    if (listener_) listener_();
}

void Session::secrets(uint64_t rid, json& cmd, uint64_t tag) {
    struct Wiped {
        json& cmd;
        ~Wiped() { wipeTexts(cmd); }
    } const wiped{cmd};
    Pending p;
    p.tag = tag;
    {
        std::lock_guard<std::mutex> l(mu_);
        if (pending_.count(rid)) throw FormError("secrets: this id is pending already");
        p.secrets = secrets_->start(cmd);
        pending_[rid] = std::move(p);
    }
    std::lock_guard<std::mutex> l(listenerMu_);
    if (listener_) listener_();
}

void Session::cancelPending(const Pending& p) {
    if (p.secrets) p.secrets->cancelled = true;
    if (p.write) p.write->cancelled = true;
    if (p.ticket) p.ticket->cancel();
}

void Session::startWrites() {
    std::lock_guard<std::mutex> l(mu_);
    for (auto& [rid, p] : pending_) {
        if (!p.write || p.writing) continue;
        if (p.ticket && p.ticket->outcome() != Ticket::Outcome::Value) continue;
        ValueWrite& w = *p.write;
        p.writing = true;
        if (w.cancelled) {
            w.finished = true;
            continue;
        }
        try {
            w.file = saveTarget(w.fileId);
            if (p.ticket) w.window = p.ticket->window();
            writes_->add(p.write);
        } catch (const std::exception&) {
            w.file.reset();
            w.failure = std::current_exception();
            w.finished = true;
        }
    }
}

bool Session::cancel(uint64_t rid) {
    Pending p;
    {
        std::lock_guard<std::mutex> l(mu_);
        auto it = pending_.find(rid);
        if (it == pending_.end()) return false;
        p = it->second;
    }
    cancelPending(p);
    std::lock_guard<std::mutex> l(listenerMu_);
    if (listener_) listener_();
    return true;
}

size_t Session::cancelNode(const std::string& node) {
    std::vector<Pending> some;
    {
        std::lock_guard<std::mutex> l(mu_);
        std::string inside = node + "/";
        for (auto& [rid, p] : pending_) {
            if (p.node == node || p.node.compare(0, inside.size(), inside) == 0) some.push_back(p);
        }
    }
    for (auto& p : some) cancelPending(p);
    std::lock_guard<std::mutex> l(listenerMu_);
    if (listener_) listener_();
    return some.size();
}

std::vector<Completion> Session::takeCompletions() {
    std::vector<Completion> out;
    out.reserve(pendingCount());
    takeCompletions(out);
    return out;
}

void Session::takeCompletions(std::vector<Completion>& out) {
    startWrites();
    std::lock_guard<std::mutex> l(mu_);
    for (auto it = pending_.begin(); it != pending_.end() && out.size() < out.capacity();) {
        const TicketPtr& t = it->second.ticket;
        const ValueWrite* w = it->second.write.get();
        const SecretsWork* s = it->second.secrets.get();
        auto outcome = t ? t->outcome() : Ticket::Outcome::Value;
        // A write whose window came just now is the next call's to start
        const bool writes = w && outcome == Ticket::Outcome::Value;
        if (outcome == Ticket::Outcome::Pending || (writes && !w->finished) ||
            (s && !s->finished)) {
            ++it;
            continue;
        }
        Completion c;
        c.rid = it->first;
        c.tag = it->second.tag;
        c.outcome = outcome;
        try {
            if (s) {
                c.secrets = it->second.secrets;
                if (s->cancelled) c.outcome = Ticket::Outcome::Cancelled;
            } else if (w) {
                c.isWrite = true;
                c.failure = w->failure;
                c.written = w->written;
                if (w->cancelled && !w->failure) c.outcome = Ticket::Outcome::Cancelled;
                if (t) c.size = t->valueSize();
            } else if (outcome == Ticket::Outcome::Value) {
                c.window = t->window();
                c.size = t->valueSize();
                try {
                    c.formats = t->formats();
                } catch (const OpError&) {
                    // A tail read can fail independently of the requested window.
                }
            }
            if (t) c.status = t->status();
        } catch (const std::bad_alloc&) {
            // Answered all the same: whoever asked waits for it
            c.outcome = Ticket::Outcome::Error;
            c.window = Rope();
            c.status = NodeStatus();
            c.status.state = NodeState::Error;
            c.status.errorKey = std::move(it->second.noMemory);
        }
        out.push_back(std::move(c));
        it = pending_.erase(it);
    }
}

size_t Session::pendingCount() const {
    std::lock_guard<std::mutex> l(mu_);
    return pending_.size();
}

void Session::setListener(std::function<void()> fn) {
    std::lock_guard<std::mutex> l(listenerMu_);
    listener_ = std::move(fn);
}

json Session::statusJson() {
    json nodes = json::object();
    Graph g = eval_->graph();
    for (auto& [id, n] : g.nodes()) nodes[id] = statusToJson(eval_->status(id));
    return json{{"generation", eval_->generation()}, {"nodes", nodes}};
}

json Session::formatsToJson(const detect::Result& result) {
    json matches = json::array();
    for (const auto& match : result.matches) {
        matches.push_back({{"id", match.id},
                           {"title", match.title},
                           {"family", detect::word(match.family)},
                           {"strength", detect::word(match.strength)},
                           {"confirmation", detect::word(match.confirmation)},
                           {"chain", match.chain},
                           {"offset", match.offset},
                           {"length", match.length}});
        if (!match.byteOrder.empty()) matches.back()["byteOrder"] = match.byteOrder;
        if (!match.objectType.empty()) matches.back()["objectType"] = match.objectType;
    }
    return {{"complete", result.complete}, {"matches", std::move(matches)}};
}

size_t Session::pump(size_t chunks) {
    auto* sliced = dynamic_cast<SlicedExecutor*>(exec_.get());
    if (!sliced) return 0;
    startWrites();
    // They take turns, so that none waits for another
    for (int looked = 0; looked < 3; ++looked) {
        const size_t turn = turn_++ % 3;
        const size_t used = turn == 0   ? size_t{writes_->step()}
                            : turn == 1 ? size_t{secrets_->step()}
                                        : sliced->pump(chunks);
        if (used) return used;
    }
    return 0;
}

json Session::errorJson(const std::string& key, const std::vector<ErrorValue>& values,
                        const std::string& node) {
    json v = json::object();
    // A value can quote a name that no UTF-8 holds (a template's lone surrogate): what isn't
    // UTF-8 is replaced, or the reply couldn't be written
    for (auto& e : values)
        v[e.name] = json::parse(json(e.value).dump(-1, ' ', false, json::error_handler_t::replace));
    json out{{"key", key}, {"values", v}};
    if (!node.empty()) out["node"] = node;
    return out;
}

json Session::statusToJson(const NodeStatus& s) {
    json out{{"state", nodeStateName(s.state)}};
    for (auto& [port, secrets] : s.covered) out["covered"][port] = *secrets;
    if (s.total || s.done) {
        out["done"] = s.done;
        out["total"] = s.total;
    }
    if (s.search.on) out["search"] = json{{"at", s.search.at}, {"of", s.search.of}};
    if (s.frames) out["frames"] = true;
    if (!s.waitingOn.empty()) out["waitingOn"] = s.waitingOn;
    if (!s.errorKey.empty()) out["error"] = errorJson(s.errorKey, s.errorValues, s.errorNode);
    if (!s.inner.empty()) {
        // A chain instance's inner node, for "Strip PEM and decode › Base64 decode: …"
        out["inner"] = s.inner;
        if (!s.innerOp.empty()) out["innerOp"] = s.innerOp;
    }
    if (!s.cutLimit.empty()) out["cut"] = json{{"limit", s.cutLimit}, {"value", s.cutValue}};
    if (s.repeat.on) out["repeat"] = repeatToJson(s.repeat);
    if (s.lift.on) out["lift"] = liftToJson(s.lift);
    return out;
}

json Session::liftToJson(const LiftStatus& l) {
    json skipped = json::array();
    for (auto& k : l.skippedList) {
        skipped.push_back(
            json{{"item", k.item}, {"error", errorJson(k.errorKey, k.errorValues, "")}});
    }
    json out{{"items", l.items}, {"done", l.done}};
    if (l.reused) out["reused"] = l.reused;
    if (l.skipped) {
        out["skipped"] = l.skipped;
        out["skippedList"] = skipped;
    }
    return out;
}

json Session::repeatToJson(const RepeatStatus& r) {
    static const char* hex = "0123456789abcdef";
    json passes = json::array();
    for (auto& p : r.list) {
        std::string h;
        for (uint8_t b : p.head) {
            h += hex[b >> 4];
            h += hex[b & 15];
        }
        passes.push_back(json{{"size", p.size}, {"head", h}});
    }
    json out{{"passes", r.passes}, {"list", passes}};
    if (r.last || !r.stop.empty()) {
        out["last"] = r.last;
        out["output"] = r.output;
        out["stop"] = r.stop;
    }
    if (r.past) out["past"] = true;
    if (!r.errorKey.empty()) out["error"] = errorJson(r.errorKey, r.errorValues, "");
    return out;
}

} // namespace bineye::bitsmixer

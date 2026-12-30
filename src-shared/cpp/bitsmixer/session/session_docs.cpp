// The session's documents (session.h; docs/en/architecture/bitsmixer/DOCUMENT.md): containers
// by document id, embedded entries as inputs, and the commands docOpen, docCreate, docSave,
// docCompact, docExport, docInfo, docCheck, docClose, fileQuick and fileWrite.
#include "session.h"

#include "core/crc32.h"
#include "engine/errors.h"

#include <blake3.h>

#include <chrono>
#include <cstring>
#include <set>

namespace bineye::bitsmixer {

using json = nlohmann::json;

namespace {

// An embedded source: an entry of a document's container, unmasked as it's read. It reads
// through the document's id, so a container opened again under it serves the same source.
class EntrySource : public ChunkSource {
public:
    EntrySource(std::function<std::shared_ptr<doc::Container>()> container, std::string name,
                uint64_t size, std::optional<MaskKey> mask)
        : container_(std::move(container)), name_(std::move(name)), size_(size), mask_(mask) {}
    uint64_t size() const override { return size_; }
    bool open() const override { return container_() != nullptr; }
    bool readAt(uint64_t offset, uint8_t* dst, size_t n) const override {
        auto c = container_();
        if (!c) return refuseClosed();
        if (!c->readEntry(name_, offset, dst, n)) return false;
        if (mask_) maskXor(*mask_, offset, dst, n);
        return true;
    }

private:
    std::function<std::shared_ptr<doc::Container>()> container_;
    std::string name_;
    uint64_t size_;
    std::optional<MaskKey> mask_;
};

std::string idString(const json& cmd, const char* field) {
    if (!cmd.contains(field) || !cmd[field].is_string()) {
        throw FormError(std::string(field) + " must be an id");
    }
    auto v = cmd[field].get<std::string>();
    if (v.empty() || v.size() > 64) throw FormError(std::string(field) + ": 1..64 characters");
    for (char c : v) {
        bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
                  c == '-' || c == '_' || c == '.';
        if (!ok) throw FormError(std::string(field) + ": letters, digits, - _ .");
    }
    return v;
}

std::optional<MaskKey> maskOf(const json& j) {
    if (!j.contains("mask") || j["mask"].is_null()) return std::nullopt;
    MaskKey k;
    if (!j["mask"].is_string() || !parseMaskKey(j["mask"].get<std::string>(), k)) {
        throw FormError("mask is 32 hex digits");
    }
    return k;
}

std::vector<uint8_t> hexBytes(const std::string& s) {
    if (s.size() % 2) throw FormError("hex needs an even number of digits");
    std::vector<uint8_t> b;
    b.reserve(s.size() / 2);
    auto d = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        throw FormError("not a hex digit");
    };
    for (size_t i = 0; i < s.size(); i += 2) {
        b.push_back(static_cast<uint8_t>(d(s[i]) << 4 | d(s[i + 1])));
    }
    return b;
}

std::string hexOf(const uint8_t* p, size_t n) {
    static const char* hx = "0123456789abcdef";
    std::string s;
    s.reserve(n * 2);
    for (size_t i = 0; i < n; ++i) {
        s.push_back(hx[p[i] >> 4]);
        s.push_back(hx[p[i] & 15]);
    }
    return s;
}

json entriesJson(const std::vector<doc::Entry>& es) {
    json out = json::array();
    for (auto& e : es) {
        out.push_back(
            json{{"name", e.name}, {"size", e.size}, {"crc", e.crc}, {"plain", e.plain()}});
    }
    return out;
}

json infoJson(const doc::Container& c) {
    return json{
        {"entries", entriesJson(c.entries())}, {"fileSize", c.fileSize()}, {"dead", c.deadBytes()}};
}

json writtenJson(const doc::SaveResult& r) {
    json es = json::array();
    for (auto& e : r.entries) {
        json j{{"name", e.name}, {"size", e.size}, {"crc", e.crc}};
        if (!e.blake3.empty()) j["blake3"] = e.blake3;
        es.push_back(j);
    }
    return json{
        {"written", r.written}, {"fileSize", r.fileSize}, {"dead", r.dead}, {"entries", es}};
}

std::string tokenKey(const std::string& docId, const std::string& name) {
    return docId + '\n' + name;
}

} // namespace

void Session::addFile(const std::string& id, std::shared_ptr<const FileSource> file,
                      const std::string& stamp, bool writable, bool saveTarget) {
    std::lock_guard<std::mutex> l(filesMu_);
    FileEntry entry(file, stamp);
    entry.file = std::move(file);
    entry.writable = writable || saveTarget;
    entry.saveTarget = saveTarget;
    files_[id] = std::move(entry);
}

size_t Session::docCount() const {
    std::lock_guard<std::mutex> l(docsMu_);
    return docs_.size();
}

std::shared_ptr<Session::DocRef> Session::docRef(const std::string& id, bool create) {
    std::lock_guard<std::mutex> l(docsMu_);
    auto it = docs_.find(id);
    if (it != docs_.end()) return it->second;
    if (!create) return nullptr;
    auto r = std::make_shared<DocRef>();
    docs_[id] = r;
    return r;
}

std::shared_ptr<doc::Container> Session::containerOf(const std::string& id) {
    auto r = docRef(id, false);
    auto c = r ? r->get() : nullptr;
    if (!c) throw FormError("no open document " + id);
    return c;
}

std::shared_ptr<Session::CompactRun> Session::compactionOf(const std::string& id) {
    std::lock_guard<std::mutex> l(docsMu_);
    auto it = compactions_.find(id);
    if (it == compactions_.end()) throw FormError("no compaction under way into " + id);
    return it->second;
}

void Session::inheritTokens(const std::string& doc,
                            const std::vector<std::pair<std::string, std::string>>& inherit) {
    std::lock_guard<std::mutex> l(docsMu_);
    for (auto& [token, entry] : inherit) tokens_[tokenKey(doc, entry)] = token;
}

void Session::setContainer(const std::string& id, std::shared_ptr<doc::Container> c) {
    auto ref = docRef(id, true);
    std::lock_guard<std::mutex> l(ref->mu);
    ref->container = std::move(c);
}

json Session::compactStep(const std::string& into, const std::shared_ptr<CompactRun>& run,
                          uint64_t most) {
    std::lock_guard<std::mutex> one(run->mu);
    doc::SaveResult r;
    std::shared_ptr<doc::Container> out;
    auto forget = [&] {
        std::lock_guard<std::mutex> l(docsMu_);
        compactions_.erase(into);
    };
    try {
        out = run->work->step(most, &r);
    } catch (...) {
        forget();
        throw;
    }
    if (!out)
        return json{{"more", true}, {"done", run->work->done()}, {"total", run->work->total()}};
    forget();
    // Every entry copied keeps its identity
    for (auto& e : out->entries()) {
        if (!run->added.count(e.name))
            run->inherit.emplace_back(entryToken(run->from, e.name), e.name);
    }
    inheritTokens(into, run->inherit);
    setContainer(into, out);
    return writtenJson(r);
}

std::string Session::entryToken(const std::string& docId, const std::string& name) {
    std::lock_guard<std::mutex> l(docsMu_);
    auto& t = tokens_[tokenKey(docId, name)];
    if (t.empty()) t = "t" + std::to_string(nextToken_++);
    return t;
}

std::vector<std::string> Session::takeTokens(const std::string& docId) {
    const std::string prefix = tokenKey(docId, "");
    std::set<std::string> own;
    for (auto it = tokens_.lower_bound(prefix);
         it != tokens_.end() && it->first.compare(0, prefix.size(), prefix) == 0;) {
        own.insert(it->second);
        it = tokens_.erase(it);
    }
    if (own.empty()) return {};
    for (const auto& [entry, token] : tokens_) own.erase(token);
    return {own.begin(), own.end()};
}

std::shared_ptr<const ChunkSource> Session::entrySource(const json& e, std::string& identity) {
    if (!e.is_object()) throw FormError("entry is { doc, name, mask? }");
    std::string docId = idString(e, "doc");
    if (!e.contains("name") || !e["name"].is_string()) throw FormError("entry: name");
    std::string name = e["name"].get<std::string>();
    auto mask = maskOf(e);
    auto c = containerOf(docId);
    auto found = c->find(name);
    if (!found) throw doc::ContainerError("entryMissing", name);
    if (!found->plain()) throw doc::ContainerError("entryUnreadable", name);
    auto ref = docRef(docId, false);
    // Keyed by the entry's identity in this session, never by its document: a save that copies
    // it into another container keeps the cache's values
    identity = "bm.embed:" + entryToken(docId, name) + ":" +
               (mask ? maskKeyHex(*mask) : std::string("plain"));
    return std::make_shared<EntrySource>([ref] { return ref->get(); }, name, found->size, mask);
}

json Session::docCommand(const std::string& name, const json& cmd) {
    using namespace std::chrono;
    auto t0 = steady_clock::now();
    auto ms = [&] { return duration<double, std::milli>(steady_clock::now() - t0).count(); };
    auto fileOf = [this](const std::string& id) {
        std::lock_guard<std::mutex> l(filesMu_);
        auto it = files_.find(id);
        if (it == files_.end()) throw FormError("unknown file id " + id);
        return it->second;
    };
    auto needFile = [](const FileEntry& f, bool write) {
        if (!f.file) throw FormError("this file can't hold a document");
        if (write && !f.writable) throw FormError("this file was handed over read-only");
    };
    using Inherit = std::vector<std::pair<std::string, std::string>>; // (token, entry name)
    // A save's or a compaction's spec. The bytes come from the engine's own files and
    // containers, or inline for small typed values: embedded data never crosses to the page.
    auto specOf = [&](const json& c, Inherit& inherit) {
        doc::SaveSpec spec;
        if (!c.contains("manifest") || !c["manifest"].is_string())
            throw FormError("a save needs its manifest as text");
        spec.manifest = c["manifest"].get<std::string>();
        if (c.contains("dosStamp")) {
            if (!c["dosStamp"].is_number_unsigned()) throw FormError("dosStamp: a number");
            spec.dosStamp = c["dosStamp"].get<uint32_t>();
        }
        if (c.contains("drop")) {
            if (!c["drop"].is_array()) throw FormError("drop: an array of entry names");
            for (auto& d : c["drop"]) {
                if (!d.is_string()) throw FormError("drop: an array of entry names");
                spec.drop.insert(d.get<std::string>());
            }
        }
        if (!c.contains("add")) return spec;
        if (!c["add"].is_array()) throw FormError("add: an array");
        for (auto& a : c["add"]) {
            if (!a.is_object() || !a.contains("name") || !a["name"].is_string() ||
                !a.contains("from") || !a["from"].is_object())
                throw FormError("add: [{ name, from, mask? }]");
            doc::NewEntry ne;
            ne.name = a["name"].get<std::string>();
            ne.mask = maskOf(a);
            const json& from = a["from"];
            if (from.contains("patch")) {
                // A patched value: { doc, entry, mask?, patch } or { file, patch }. The
                // base's unchanged stretches and the patch's bytes go into the new entry: read
                // through the base's mask, written under the new entry's own
                std::shared_ptr<const ChunkSource> base;
                if (from.contains("file")) {
                    base = fileOf(idString(from, "file")).source;
                } else if (from.contains("doc")) {
                    if (!from.contains("entry") || !from["entry"].is_string())
                        throw FormError("add: from { doc, entry, mask?, patch }");
                    json e{{"doc", from["doc"]}, {"name", from["entry"]}};
                    if (from.contains("mask")) e["mask"] = from["mask"];
                    std::string identity;
                    base = entrySource(e, identity);
                } else {
                    throw FormError("add: a patch goes over { file } or { doc, entry }");
                }
                auto src = std::make_shared<PatchedSource>(base, patchOf(from, base->size()));
                ne.size = src->size();
                ne.read = [src](uint64_t off, uint8_t* p, size_t n) {
                    return src->readAt(off, p, n);
                };
            } else if (from.contains("file")) {
                auto src = fileOf(idString(from, "file")).source;
                ne.size = src->size();
                ne.read = [src](uint64_t off, uint8_t* p, size_t n) {
                    return src->readAt(off, p, n);
                };
            } else if (from.contains("doc")) {
                std::string sd = idString(from, "doc");
                if (!from.contains("entry") || !from["entry"].is_string())
                    throw FormError("add: from { doc, entry }");
                std::string en = from["entry"].get<std::string>();
                auto sc = containerOf(sd);
                auto e = sc->find(en);
                if (!e) throw doc::ContainerError("entryMissing", en);
                // Copied as stored: masked bytes stay masked, under their own seed
                ne.size = e->size;
                ne.stored = true;
                ne.storedCrc = e->crc;
                ne.method = e->method;
                ne.flags = e->flags;
                ne.usize = e->usize;
                ne.mask.reset();
                ne.read = [sc, en](uint64_t off, uint8_t* p, size_t n) {
                    return sc->readEntry(en, off, p, n);
                };
                inherit.emplace_back(entryToken(sd, en), ne.name);
            } else if (from.contains("hex") || from.contains("text")) {
                std::vector<uint8_t> bytes;
                if (from.contains("text") && from["text"].is_string()) {
                    auto t = from["text"].get<std::string>();
                    bytes.assign(t.begin(), t.end());
                } else if (from.contains("hex") && from["hex"].is_string()) {
                    bytes = hexBytes(from["hex"].get<std::string>());
                } else {
                    throw FormError("add: from { hex } or { text }");
                }
                auto held = std::make_shared<std::vector<uint8_t>>(std::move(bytes));
                ne.size = held->size();
                ne.read = [held](uint64_t off, uint8_t* p, size_t n) {
                    std::memcpy(p, held->data() + off, n);
                    return true;
                };
            } else {
                throw FormError(
                    "add: from { file } | { doc, entry } | { hex } | { text }, "
                    "or the first two with a patch");
            }
            spec.add.push_back(std::move(ne));
        }
        return spec;
    };
    // What a step of a compaction or an export writes, or of a check reads, at most; none given:
    // all of it in one
    auto stepOf = [&]() -> uint64_t {
        if (!cmd.contains("step")) return UINT64_MAX;
        if (!cmd["step"].is_number_unsigned() || cmd["step"].get<uint64_t>() == 0)
            throw FormError("step: a number of bytes over 0");
        return cmd["step"].get<uint64_t>();
    };
    // What the answer to the step before gave; 0 for the first
    auto number = [&](const char* field) -> uint64_t {
        if (!cmd.contains(field)) return 0;
        if (!cmd[field].is_number_unsigned()) throw FormError(name + ": " + field + ": a number");
        return cmd[field].get<uint64_t>();
    };

    // A container's refusal (doc::ContainerError) is the command's error, with its code: the hosts
    // answer it as { ok: false, error: { code: "document", reason, message } } (DOCUMENT.md)
    {
        if (name == "docOpen") {
            std::string d = idString(cmd, "doc");
            auto f = fileOf(idString(cmd, "file"));
            bool writable = false;
            if (cmd.contains("writable")) {
                if (!cmd["writable"].is_boolean()) throw FormError("writable: a bool");
                writable = cmd["writable"].get<bool>();
            }
            needFile(f, writable);
            doc::OpenInfo oi;
            auto c = doc::Container::open(f.file->file(), f.file, writable, {}, &oi);
            std::string manifest = c->readManifest();
            setContainer(d, c);
            json r = infoJson(*c);
            r["manifest"] = manifest;
            r["torn"] = oi.torn;
            r["truncated"] = oi.truncated;
            r["scanned"] = oi.candidates;
            r["ms"] = ms();
            return r;
        }
        if (name == "docCreate") {
            std::string d = idString(cmd, "doc");
            auto f = fileOf(idString(cmd, "file"));
            needFile(f, true);
            setContainer(d, doc::Container::create(f.file->file(), f.file));
            return json{{"created", d}};
        }
        if (name == "docSave") {
            std::string d = idString(cmd, "doc");
            auto c = containerOf(d);
            Inherit inherit;
            auto spec = specOf(cmd, inherit);
            auto r = c->save(spec);
            inheritTokens(d, inherit);
            json out = writtenJson(r);
            out["ms"] = ms();
            return out;
        }
        if (name == "docCompact") {
            std::string d = idString(cmd, "doc");
            std::string into = idString(cmd, "into");
            auto f = fileOf(idString(cmd, "file"));
            needFile(f, true);
            const uint64_t most = stepOf();
            auto run = std::make_shared<CompactRun>();
            auto spec = specOf(cmd, run->inherit);
            for (auto& ne : spec.add) run->added.insert(ne.name);
            run->from = d;
            run->work =
                std::make_unique<doc::Compaction>(containerOf(d), f.file->file(), f.file, spec);
            {
                std::lock_guard<std::mutex> l(docsMu_);
                compactions_[into] = run;
            }
            json res = compactStep(into, run, most);
            res["ms"] = ms();
            return res;
        }
        if (name == "docCompactMore") {
            std::string into = idString(cmd, "into");
            json res = compactStep(into, compactionOf(into), stepOf());
            res["ms"] = ms();
            return res;
        }
        if (name == "docExport") {
            // Save the data as a file (bitsmixer-sources.md 3.2): an entry's bytes, unmasked, into
            // a writable file the host opened (the user chose it in a save dialog). As a check,
            // nothing is kept between two steps, and the next one may read another container
            std::string d = idString(cmd, "doc");
            if (!cmd.contains("entry") || !cmd["entry"].is_string())
                throw FormError("docExport: entry");
            std::string en = cmd["entry"].get<std::string>();
            auto mask = maskOf(cmd);
            auto f = fileOf(idString(cmd, "file"));
            needFile(f, true);
            auto c = containerOf(d);
            auto e = c->find(en);
            if (!e) throw doc::ContainerError("entryMissing", en);
            if (!e->plain()) throw doc::ContainerError("entryUnreadable", en);
            const plat::File& out = f.file->file();
            uint64_t at = number("at");
            if (at > e->size || (at != 0 && at > plat::fileLength(out)))
                throw FormError("docExport: at is what the step before answered");
            const uint64_t end = at + std::min(stepOf(), e->size - at);
            if (at == 0 && !plat::truncateFile(out, 0)) throw doc::writeError("emptying the file");
            std::vector<uint8_t> buf(static_cast<size_t>(std::min<uint64_t>(1u << 20, end - at)));
            while (at < end) {
                const auto n = static_cast<size_t>(std::min<uint64_t>(buf.size(), end - at));
                if (!c->readEntry(en, at, buf.data(), n))
                    throw doc::ContainerError("ioError", "reading " + en);
                if (mask) maskXor(*mask, at, buf.data(), n);
                if (!plat::writeAt(out, at, buf.data(), n))
                    throw doc::writeError("writing the file");
                at += n;
            }
            const bool more = at < e->size;
            if (!more && !plat::flushFile(out)) throw doc::writeError("flushing the file");
            return json{{"written", at}, {"more", more}, {"ms", ms()}};
        }
        if (name == "fileWrite") {
            // A text the page makes (a Diff's patch, a Report's page), sent here in order into the
            // file the user chose to save into; a node's value goes there by Session::write. The
            // first piece (at 0) empties the file; the last flushes it. Only a save target is
            // written, so a wrong id can never reach a document, its working copy or a picked
            // input; and a write starts at most at the file's end, so a file never gets a hole
            auto f = fileOf(idString(cmd, "file"));
            if (!f.saveTarget)
                throw doc::ContainerError("notSaveTarget",
                                          "fileWrite writes only a file opened to save into");
            needFile(f, true);
            if (!cmd.contains("at") || !cmd["at"].is_number_unsigned())
                throw FormError("fileWrite: at is an offset");
            if (!cmd.contains("hex") || !cmd["hex"].is_string())
                throw FormError("fileWrite: hex is a string");
            const uint64_t at = cmd["at"].get<uint64_t>();
            const auto bytes = hexBytes(cmd["hex"].get_ref<const std::string&>());
            const plat::File& out = f.file->file();
            if (at != 0 && at > plat::fileLength(out))
                throw doc::ContainerError("writeGap", "fileWrite past the file's end");
            if (at == 0 && !plat::truncateFile(out, 0)) throw doc::writeError("emptying the file");
            if (!bytes.empty() && !plat::writeAt(out, at, bytes.data(), bytes.size()))
                throw doc::writeError("writing the file");
            if (cmd.value("last", false) && !plat::flushFile(out))
                throw doc::writeError("flushing the file");
            return json{{"written", bytes.size()}, {"ms", ms()}};
        }
        if (name == "docInfo") return infoJson(*containerOf(idString(cmd, "doc")));
        if (name == "docCheck") {
            // Whether an entry's bytes are still those that were stored: nothing else compares
            // them with their CRC, so a value is given whatever it says. Nothing is kept between
            // two steps: `at` and `crc` are what the last one answered, and the entry may be read
            // from another container by then, which a save copied it into
            auto c = containerOf(idString(cmd, "doc"));
            if (!cmd.contains("entry") || !cmd["entry"].is_string())
                throw FormError("docCheck: entry");
            const std::string en = cmd["entry"].get<std::string>();
            auto e = c->find(en);
            if (!e) throw doc::ContainerError("entryMissing", en);
            // A compressed entry's CRC is of what it unpacks to
            if (!e->plain()) throw doc::ContainerError("entryUnreadable", en);
            uint64_t at = number("at");
            const uint64_t before = number("crc");
            if (at > e->size || before > UINT32_MAX)
                throw FormError("docCheck: at and crc are those of the step before");
            auto crc = static_cast<uint32_t>(before);
            const uint64_t end = at + std::min(stepOf(), e->size - at);
            std::vector<uint8_t> buf(static_cast<size_t>(std::min<uint64_t>(1u << 20, end - at)));
            while (at < end) {
                const auto n = static_cast<size_t>(std::min<uint64_t>(buf.size(), end - at));
                if (!c->readEntry(en, at, buf.data(), n))
                    throw doc::ContainerError("ioError", "reading " + en);
                crc = crc32Update(crc, buf.data(), n);
                at += n;
            }
            json r{{"at", at}, {"crc", crc}, {"more", at < e->size}};
            if (at == e->size) r["damaged"] = crc != e->crc;
            return r;
        }
        if (name == "docClose") {
            std::string d = idString(cmd, "doc");
            bool keep = false;
            if (cmd.contains("keep")) {
                if (!cmd["keep"].is_boolean()) throw FormError("keep: a bool");
                keep = cmd["keep"].get<bool>();
            }
            std::vector<std::string> gone;
            std::unique_lock<std::mutex> l(docsMu_);
            // Given up half way: its file is let go of, and stays as it is
            if (compactions_.erase(d)) return json{{"found", true}};
            const auto it = docs_.find(d);
            if (it == docs_.end()) return json{{"found", false}};
            // `keep`: its file is let go of and its id stays. The values worked out from its
            // entries read them through the id, so a docOpen of the same file under it serves
            // them again; till then they read nothing
            if (keep) {
                std::lock_guard<std::mutex> m(it->second->mu);
                it->second->container.reset();
            } else {
                // Let go of before and never opened again: the values worked out from its entries
                // read nothing and would only fill the cache. While its container is open they
                // still read it, and an entry copied into another document (a save) is that one's
                if (!it->second->get()) gone = takeTokens(d);
                docs_.erase(it);
            }
            l.unlock();
            for (const auto& token : gone) eval_->cache().dropSource("bm.embed:" + token);
            return json{{"found", true}};
        }
        if (name == "fileQuick") {
            // The quick fingerprint (bitsmixer-sources.md 2.2): BLAKE3 of the size (8 bytes,
            // little-endian) and the first, middle and last 64 KiB
            auto src = fileOf(idString(cmd, "file")).source;
            uint64_t size = src->size();
            blake3_hasher h;
            blake3_hasher_init(&h);
            uint8_t sz[8];
            for (int k = 0; k < 8; ++k) sz[k] = static_cast<uint8_t>(size >> (8 * k));
            blake3_hasher_update(&h, sz, 8);
            constexpr uint64_t kSample = 64u << 10;
            std::vector<uint8_t> buf(static_cast<size_t>(kSample));
            uint64_t far = size > kSample ? size - kSample : 0;
            for (uint64_t at : {uint64_t(0), far / 2, far}) {
                auto n = static_cast<size_t>(std::min(kSample, size - at));
                if (n && !src->readAt(at, buf.data(), n))
                    throw doc::ContainerError("ioError", "reading the file");
                blake3_hasher_update(&h, buf.data(), n);
            }
            uint8_t out[32];
            blake3_hasher_finalize(&h, out, 32);
            return json{{"size", size}, {"quick", "blake3:" + hexOf(out, 32)}, {"ms", ms()}};
        }
    }
    throw FormError("unknown command: " + name);
}

} // namespace bineye::bitsmixer

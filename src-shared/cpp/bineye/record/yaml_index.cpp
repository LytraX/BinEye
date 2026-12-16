#include "yaml_index.h"

#include "comments.h"
#include "core/op_memory.h"

#include "scalar_text.h"

// ryml's checks on (found by the yaml fuzz target): with them off (its release default),
// some of its parse engine's bounds are only asserts, and a hostile input writes past them (three
// anchors pending where it keeps two: `a: &x [)\x01a: &xa: &x ...`). The parse engine is a
// template instantiated here, so its checks are this file's to turn on: each then reports through
// the error callback (a refusal), and nothing ryml declares noexcept can have an exception thrown
// through it
#define RYML_USE_ASSERT 1
#include <c4/error.hpp>
#include <c4/yml/event_handler_stack.hpp>
#include <c4/yml/parse_engine.def.hpp>
#include <c4/yml/parse_engine.hpp>
#include <c4/yml/tag.hpp>

#include <algorithm>
#include <cstring>
#include <new>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace bineye::record {

namespace {

namespace ry = c4::yml;
using c4::csubstr;
using c4::substr;

// A member whose name is YAML's empty (null) key (`: v`, `? `): its name is the empty string,
// and its range one byte at its value (a name must have bytes)
constexpr uint16_t kEmptyKeyStyle = style::kEmptyKey;
// Events between two calls of the cancel check
constexpr uint64_t kCheckEvery = 4096;

// ryml's own errors: its words, and where
struct RymlFail {
    std::string msg;
    size_t offset;
};

[[noreturn]] void failBasic(csubstr msg, ry::ErrorDataBasic const& d, void*) {
    throw RymlFail{std::string(msg.str, msg.len), d.location.offset};
}
[[noreturn]] void failParse(csubstr msg, ry::ErrorDataParse const& d, void*) {
    throw RymlFail{std::string(msg.str, msg.len), d.ymlloc.offset};
}
[[noreturn]] void failVisit(csubstr msg, ry::ErrorDataVisit const&, void*) {
    throw RymlFail{std::string(msg.str, msg.len), static_cast<size_t>(-1)};
}
void* rymlAllocate(size_t len, void*, void*) {
    void* p = opAlloc(len ? len : 1);
    if (!p) throw std::bad_alloc();
    return p;
}
void rymlFree(void* mem, size_t, void*) {
    opFree(mem);
}

ry::Callbacks rymlCallbacks() {
    ry::Callbacks cb;
    cb.set_allocate(rymlAllocate);
    cb.set_free(rymlFree);
    cb.set_error_basic(failBasic);
    cb.set_error_parse(failParse);
    cb.set_error_visit(failVisit);
    return cb;
}

// c4core's own errors (its checks, under ryml's): a refusal too, never its abort
[[noreturn]] void failC4(const char* msg, size_t len) {
    throw RymlFail{std::string(msg, len), static_cast<size_t>(-1)};
}

// ryml's and c4core's process-wide callbacks, set once before the first parse (a few of ryml's
// paths use the global ones, not the handler's: without its default callbacks, which the vcpkg
// port's default feature would build, they'd be null). They're the same stateless functions as
// the handler's, so setting them once from any thread is safe
void setGlobalCallbacks() {
    static const bool once = [] {
        ry::set_callbacks(rymlCallbacks());
        c4::set_error_flags(c4::ON_ERROR_CALLBACK);
        c4::set_error_callback(failC4);
        return true;
    }();
    (void)once;
}

struct Range {
    uint64_t off = 0, len = 0;
    bool set = false;
    uint64_t end() const { return off + len; }
};

// The node being filled at one level of ryml's stack: a member (a name, then a value) or an item
struct Slot {
    uint64_t mark = 0; // where it began: a block scalar's header comes after it
    // The name
    bool hasKey = false, keyNull = false, keyComplex = false;
    uint64_t kOff = 0, kLen = 0;
    // Where the name is written: its range, but an alias's (`*a: v`) whose text is its anchor's
    uint64_t kAt = UINT64_MAX, kAtEnd = 0;
    uint16_t kStyle = 0;
    uint64_t nameAt() const { return kAt == UINT64_MAX ? kOff : kAt; }
    uint64_t nameEnd() const { return kAt == UINT64_MAX ? kOff + kLen : kAtEnd; }
    Range kAnchor, kTag;
    // The value
    enum class V : uint8_t { None, Scalar, Alias, Container } v = V::None;
    uint64_t vOff = 0, vLen = 0;
    uint16_t vStyle = 0;
    uint32_t indent = 0;
    Range vAnchor, vTag;
    uint32_t aliasCopy = 0;
    int64_t aliasAnchor = -1;
    Item done;                // a container, once closed
    int64_t valInstance = -1; // the anchor this value defines
    bool empty() const {
        return !hasKey && !keyNull && v == V::None && !vAnchor.set && !vTag.set && !kAnchor.set &&
               !kTag.set;
    }
};

// One level of ryml's stack: its slot, and, when the level holds a container's children, that
// container
struct Level {
    Slot cur;
    bool container = false, map = false, flow = false;
    bool keyOf = false;       // the container is a complex key
    int64_t keyInstance = -1; // its anchor
    uint64_t start = UINT64_MAX, end = 0;
    std::vector<Item> kids;
};

// An anchor, as its node is read: open until the node is whole, then its item's copy
struct Anchor {
    bool open = true;
    uint32_t copy = 0;
    // What an alias used as a name reads: the node's range and style
    uint64_t off = 0, len = 0;
    uint16_t style = 0;
    bool container = false;
};

struct PState : public ry::ParserState {
    ry::type_bits bits = 0;
};

} // namespace

struct YamlIndexer::Impl {
    const Rope& in;
    ChunkSink& out;
    YamlOptions opt;

    std::string buf;   // the input, copied (its BOM left out)
    uint64_t base = 0; // the BOM's bytes: buf[i] is the input's byte base + i
    uint64_t copied = 0;
    bool parsed = false;
    uint64_t events = 0;

    std::vector<Level> lv;
    std::vector<Anchor> anchors;
    std::unordered_map<std::string, uint32_t> anchorByName;

    uint64_t written = 0, items = 0;
    uint32_t deepest = 0;
    uint32_t trailerFlags = 0;
    std::vector<uint8_t> pending; // items encoded, waiting to be written
    std::vector<Item> docs;
    uint32_t documents = 0;
    bool docExplicit = false;
    bool writing = true;
    // A %TAG directive gave `!!` another prefix: !!int is not the core schema's int
    bool pendingSecondary = false, secondaryRedefined = false;
    // The comments: ryml's parse engine skips them with no event, so they're found in
    // the gaps once it's done, outside every scalar's and name's range. The ranges kept are the
    // ones with a `#` in them, all a gap needs
    struct HashRange {
        uint64_t off, len;
        bool block; // a block scalar: its header line may end in a comment
    };
    std::vector<HashRange> hashRanges;
    CommentList comments;

    Impl(const Rope& r, ChunkSink& o, YamlOptions p) : in(r), out(o), opt(p), comments(p.maxItems) {
        lv.emplace_back();
    }

    void noteRange(uint64_t off, uint64_t len, uint16_t st) {
        if (!len || src(off, len).find('#') == std::string_view::npos) return;
        hashRanges.push_back(HashRange{off, len, st == style::kLiteral || st == style::kFolded});
    }

    // A block scalar's header (`|+2 # note`): the comment after its indicators, if any
    void headerComment(const HashRange& r) {
        uint64_t i = r.off, end = r.off + r.len;
        while (i < end && byteAt(i) && std::strchr("|>+-0123456789", byteAt(i))) ++i;
        uint64_t ws = i;
        while (i < end && (byteAt(i) == ' ' || byteAt(i) == '\t')) ++i;
        if (i == ws || i >= end || byteAt(i) != '#') return;
        uint64_t e = i;
        while (e < end && byteAt(e) != '\n' && byteAt(e) != '\r') ++e;
        comments.add(i, e - i, kCommentHash);
    }

    // Every `#` at a line's start or after white space, outside the scalars and names with a `#`,
    // starts a comment, to the line's end (YAML 1.2.2 6.6)
    void findComments() {
        std::sort(hashRanges.begin(), hashRanges.end(),
                  [](const HashRange& a, const HashRange& b) { return a.off < b.off; });
        const char* d = buf.data();
        size_t n = buf.size(), i = 0, k = 0;
        uint64_t covered = 0;
        while (i < n) {
            const void* f = std::memchr(d + i, '#', n - i);
            if (!f) break;
            size_t p = static_cast<size_t>(static_cast<const char*>(f) - d);
            uint64_t off = base + p;
            for (; k < hashRanges.size() && hashRanges[k].off <= off; ++k) {
                // A name with an anchor is there twice: as the name and as the anchor's value
                const bool again = k && hashRanges[k - 1].off == hashRanges[k].off;
                if (hashRanges[k].block && !again) headerComment(hashRanges[k]);
                covered = std::max(covered, hashRanges[k].off + hashRanges[k].len);
            }
            char before = p ? d[p - 1] : '\n';
            if (off < covered ||
                !(before == ' ' || before == '\t' || before == '\n' || before == '\r')) {
                i = p + 1;
                continue;
            }
            size_t e = p;
            while (e < n && d[e] != '\n' && d[e] != '\r') ++e;
            comments.add(off, e - p, kCommentHash);
            i = e;
        }
        comments.sort();
    }

    // ---- where ------------------------------------------------------------------------------
    uint64_t at(const char* p) const { return base + static_cast<uint64_t>(p - buf.data()); }
    std::string_view src(uint64_t off, uint64_t len) const {
        if (off < base) return {};
        uint64_t i = off - base;
        if (i > buf.size()) return {};
        return std::string_view(buf).substr(static_cast<size_t>(i), static_cast<size_t>(len));
    }
    char byteAt(uint64_t off) const {
        if (off < base || off - base >= buf.size()) return '\0';
        return buf[static_cast<size_t>(off - base)];
    }
    uint64_t sourceEnd() const { return base + buf.size(); }

    void lineColumn(uint64_t at, uint64_t& line, uint64_t& column) const {
        uint64_t i = at > base ? std::min<uint64_t>(at - base, buf.size()) : 0;
        line = 1;
        uint64_t start = 0;
        for (uint64_t k = 0; k < i; ++k) {
            if (buf[static_cast<size_t>(k)] == '\n') {
                ++line;
                start = k + 1;
            }
        }
        column = 1;
        for (uint64_t k = start; k < i; ++k) {
            if ((static_cast<uint8_t>(buf[static_cast<size_t>(k)]) & 0xC0) != 0x80) ++column;
        }
    }

    [[noreturn]] void fail(const std::string& name, uint64_t where,
                           std::vector<std::pair<std::string, std::string>> more = {},
                           bool limit = false) const {
        uint64_t line, column;
        lineColumn(where, line, column);
        ParseError e;
        e.name = name;
        e.limit = limit;
        // An error about the whole input has no place (as Parse JSON's)
        if (name != "empty" && name != "notUtf8Bom" && name != "notUtf8Zeros") {
            e.values = {{"line", std::to_string(line)},
                        {"column", std::to_string(column)},
                        {"offset", std::to_string(where)}};
        }
        for (auto& v : more) e.values.push_back(std::move(v));
        throw e;
    }

    static std::string shortText(std::string_view s) {
        if (s.size() <= 40) return std::string(s);
        size_t n = 40;
        while (n > 0 && (static_cast<uint8_t>(s[n]) & 0xC0) == 0x80) --n;
        return std::string(s.substr(0, n)) + "…";
    }

    // The path of the slot being filled, normalized (RFC 9535 2.7)
    std::string pathHere() const {
        std::string p = "$";
        for (const Level& L : lv) {
            if (!L.container || L.keyOf) continue;
            if (L.map) {
                const Slot& s = L.cur;
                std::string name;
                if (s.hasKey && !s.keyComplex)
                    name = yaml::scalarText(src(s.kOff, s.kLen), s.kStyle, 0);
                p += normalizedName(name);
            } else {
                p += "[" + std::to_string(L.kids.size()) + "]";
            }
        }
        return p;
    }

    // ---- items ------------------------------------------------------------------------------
    uint32_t writeItem(const Item& it) {
        uint8_t b[kItemSize];
        encodeItem(it, b);
        pending.insert(pending.end(), b, b + kItemSize);
        if (pending.size() >= 64 * 1024) flush();
        return static_cast<uint32_t>(written++);
    }
    void flush() {
        if (pending.empty()) return;
        out.write(pending.data(), pending.size());
        pending.clear();
    }
    void countItem(uint64_t where) {
        if (!writing) return;
        if (++items > opt.maxItems) {
            fail("limitItems", where, {{"limit", std::to_string(opt.maxItems)}}, true);
        }
        if (written + 2 >= UINT32_MAX) {
            fail("limitItems", where, {{"limit", std::to_string(UINT32_MAX - 2u)}}, true);
        }
    }

    // ---- tags and kinds ---------------------------------------------------------------------
    // The core schema's tag a tag names (`!!str`, `!<tag:yaml.org,2002:str>`), or ""
    std::string standardTag(const Range& t) const {
        if (!t.set) return {};
        std::string_view s = src(t.off, t.len);
        std::string name;
        if (s.size() > 2 && s.substr(0, 2) == "!!" && !secondaryRedefined) {
            name = std::string(s.substr(2));
        } else {
            constexpr std::string_view full = "!<tag:yaml.org,2002:";
            if (s.size() > full.size() + 1 && s.substr(0, full.size()) == full && s.back() == '>') {
                name = std::string(s.substr(full.size(), s.size() - full.size() - 1));
            }
        }
        if (name == "str" || name == "int" || name == "float" || name == "bool" || name == "null" ||
            name == "map" || name == "seq") {
            return name;
        }
        return {};
    }
    bool nonSpecific(const Range& t) const { return t.set && t.len == 1 && byteAt(t.off) == '!'; }

    // A scalar's kind, by its tag and its text (the core schema, YAML 1.2.2 10.3)
    void resolveScalar(Item& it, const Range& tag, uint16_t st, std::string_view raw,
                       uint32_t indent) const {
        std::string core = standardTag(tag);
        if (tag.set && core.empty() && !nonSpecific(tag)) it.style |= style::kTagged;
        std::string text = yaml::scalarText(raw, st, indent);
        yaml::Plain p = yaml::Plain::String;
        if (!core.empty()) {
            p = yaml::resolve(text);
            bool ok = true;
            if (core == "str") {
                p = yaml::Plain::String;
            } else if (core == "int") {
                ok = p == yaml::Plain::Int;
            } else if (core == "float") {
                ok = p == yaml::Plain::Int || p == yaml::Plain::Float ||
                     p == yaml::Plain::Infinite || p == yaml::Plain::NotANumber;
                if (p == yaml::Plain::Int) p = yaml::Plain::Float;
            } else if (core == "bool") {
                ok = p == yaml::Plain::True || p == yaml::Plain::False;
            } else if (core == "null") {
                ok = p == yaml::Plain::Null;
            } else {
                ok = false; // !!map or !!seq on a scalar
            }
            if (!ok) {
                fail("tagMismatch", it.offset,
                     {{"tag", std::string(src(tag.off, tag.len))}, {"text", shortText(text)}});
            }
        } else if (st == style::kPlain && !nonSpecific(tag)) {
            p = yaml::resolve(text);
        }
        switch (p) {
        case yaml::Plain::Null:
            it.kind = Kind::Null;
            break;
        case yaml::Plain::True:
            it.kind = Kind::True;
            break;
        case yaml::Plain::False:
            it.kind = Kind::False;
            break;
        case yaml::Plain::Int:
            it.kind = Kind::Number;
            it.flags |= kInteger;
            break;
        case yaml::Plain::Float:
            it.kind = Kind::Number;
            break;
        case yaml::Plain::Infinite:
        case yaml::Plain::NotANumber:
            it.kind = Kind::Number;
            it.style |= style::kNonFinite;
            break;
        case yaml::Plain::String:
            it.kind = Kind::String;
            break;
        }
    }

    void resolveContainerTag(Item& c, const Range& tag) const {
        if (!tag.set || nonSpecific(tag)) return;
        std::string core = standardTag(tag);
        if (core.empty()) {
            c.style |= style::kTagged;
            return;
        }
        bool ok =
            (core == "map" && c.kind == Kind::Object) || (core == "seq" && c.kind == Kind::Array);
        if (!ok) {
            fail("tagMismatch", c.offset,
                 {{"tag", std::string(src(tag.off, tag.len))},
                  {"text", c.kind == Kind::Object ? "{…}" : "[…]"}});
        }
    }

    // A slot's value as an item (its name not set yet)
    Item valueItem(const Slot& s) {
        Item it;
        switch (s.v) {
        case Slot::V::None:
            it.kind = Kind::Null;
            it.offset = s.hasKey ? s.kOff + s.kLen : s.mark;
            it.length = 0;
            if (s.vTag.set) resolveScalar(it, s.vTag, style::kPlain, {}, 0);
            break;
        case Slot::V::Scalar:
            it.offset = s.vOff;
            it.length = s.vLen;
            it.style = s.vStyle;
            noteRange(s.vOff, s.vLen, s.vStyle);
            if (s.vStyle >= style::kLiteral) it.count = s.indent;
            resolveScalar(it, s.vTag, s.vStyle, src(s.vOff, s.vLen), s.indent);
            break;
        case Slot::V::Alias:
            it.kind = Kind::Alias;
            it.offset = s.vOff;
            it.length = s.vLen;
            it.first = s.aliasCopy;
            trailerFlags |= kTrailerAliases;
            break;
        case Slot::V::Container:
            it = s.done;
            break;
        }
        if (s.vAnchor.set) it.style |= style::kAnchored;
        return it;
    }

    // ---- anchors ----------------------------------------------------------------------------
    int64_t defineAnchor(const Range& name) {
        anchors.push_back(Anchor{});
        uint32_t id = static_cast<uint32_t>(anchors.size() - 1);
        anchorByName[std::string(src(name.off, name.len))] = id;
        return id;
    }

    // The anchor's node is whole: its item's copy, which aliases point at
    void completeAnchor(int64_t instance, const Item& value) {
        if (instance < 0) return;
        Anchor& a = anchors[static_cast<size_t>(instance)];
        Item c = value;
        c.keyDelta = c.keyLength = 0;
        c.flags = static_cast<uint8_t>(c.flags & ~(kDupShadowed | kKeyEscapes | kKeyLoneSurrogate));
        c.style = static_cast<uint16_t>(c.style & ~(style::kKeyMask | style::kComplexKey));
        a.copy = writing ? writeItem(c) : 0;
        a.open = false;
        a.off = value.offset;
        a.len = value.length;
        a.style = style::value(value.style);
        a.container = value.container();
    }

    // The anchor an alias names: refused when there's none, or when the alias is inside it
    const Anchor& anchorOf(csubstr ref, uint64_t where, int64_t& id) const {
        std::string name(ref.str + 1, ref.len - 1);
        auto f = anchorByName.find(name);
        if (f == anchorByName.end()) fail("aliasUnknown", where, {{"alias", "*" + name}});
        const Anchor& a = anchors[f->second];
        if (a.open) fail("aliasCycle", where, {{"alias", "*" + name}, {"path", pathHere()}});
        id = f->second;
        return a;
    }

    // ---- slots ------------------------------------------------------------------------------
    // A slot done: its item into its level's run
    void finalize(Level& L) {
        Slot& s = L.cur;
        if (s.empty()) return;
        if (s.v != Slot::V::Container) countItem(s.v == Slot::V::None ? s.mark : s.vOff);
        Item it = valueItem(s);
        if (s.v != Slot::V::Container) completeAnchor(s.valInstance, it);
        uint64_t start = it.offset;
        if (L.map && s.hasKey && !s.keyNull && !s.keyComplex) noteRange(s.kOff, s.kLen, s.kStyle);
        if (L.map) {
            if (s.keyNull || !s.hasKey) {
                it.keyDelta = 0;
                it.keyLength = 1;
                it.style = static_cast<uint16_t>(it.style | (kEmptyKeyStyle << style::kKeyShift));
            } else {
                // An empty value placed before its name goes after it
                if (s.kOff > it.offset && it.length == 0) it.offset = s.kOff + s.kLen;
                if (s.kOff <= it.offset) {
                    it.keyDelta = static_cast<uint32_t>(it.offset - s.kOff);
                    it.keyLength = static_cast<uint32_t>(std::max<uint64_t>(s.kLen, 1));
                    it.style = static_cast<uint16_t>(it.style | (s.kStyle << style::kKeyShift));
                    if (s.keyComplex) it.style |= style::kComplexKey;
                    start = std::min(start, s.nameAt());
                } else {
                    // A name after its value (an alias named as a key, read where its anchor
                    // is): the empty name's style keeps the item addressable as ""
                    it.keyDelta = 0;
                    it.keyLength = 1;
                    it.style =
                        static_cast<uint16_t>(it.style | (kEmptyKeyStyle << style::kKeyShift));
                }
            }
        }
        if (L.container) {
            L.start = std::min(L.start, start);
            L.end = std::max(L.end, it.offset + it.length);
            if (L.map && s.hasKey && !s.keyNull) L.end = std::max(L.end, s.nameEnd());
            L.kids.push_back(it);
        }
    }

    void markDuplicates(std::vector<Item>& kids) {
        if (kids.size() < 2) return;
        std::unordered_map<std::string, size_t> last;
        last.reserve(kids.size());
        for (size_t i = 0; i < kids.size(); ++i) {
            const Item& k = kids[i];
            uint16_t ks = style::key(k.style);
            std::string name;
            if (ks == kEmptyKeyStyle)
                name = "";
            else if (k.complexKey())
                name = "\x01" + std::string(src(k.keyOffset(), k.keyLength));
            else
                name = yaml::scalarText(src(k.keyOffset(), k.keyLength), ks, 0);
            auto [it, fresh] = last.emplace(std::move(name), i);
            if (!fresh) {
                kids[it->second].flags |= kDupShadowed;
                it->second = i;
                trailerFlags |= kTrailerDup;
            }
        }
    }

    // ---- block scalars ----------------------------------------------------------------------
    // A block scalar's indicator (`|`, `>`): the first after `from`, past white space, line
    // breaks, comments and the indicators `-`, `?`, `:` and `---`
    uint64_t blockHeader(uint64_t from, uint64_t content) const {
        uint64_t i = std::max(from, base);
        while (i < content) {
            char c = byteAt(i);
            if (c == '|' || c == '>') return i;
            if (c == '#') {
                while (i < content && byteAt(i) != '\n' && byteAt(i) != '\r') ++i;
                continue;
            }
            if (c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '-' || c == '?' ||
                c == ':') {
                ++i;
                continue;
            }
            break;
        }
        return UINT64_MAX;
    }

    // ---- documents --------------------------------------------------------------------------
    void beginDoc(bool expl) {
        docExplicit = expl;
        secondaryRedefined = pendingSecondary;
        pendingSecondary = false;
        anchors.clear();
        anchorByName.clear();
    }

    void endDoc() {
        Level& L = lv.back();
        Slot& s = L.cur;
        bool empty = s.empty();
        if (!empty || docExplicit) {
            ++documents;
            Item it;
            if (!empty) {
                if (s.v != Slot::V::Container) countItem(s.v == Slot::V::None ? s.mark : s.vOff);
                it = valueItem(s);
                if (s.v != Slot::V::Container) completeAnchor(s.valInstance, it);
            } else {
                it.kind = Kind::Null;
                it.offset = std::min(s.mark, sourceEnd());
            }
            if (writing) docs.push_back(it);
            if (!opt.allDocuments) writing = false;
        }
        L.cur = Slot{};
        docExplicit = false;
    }

    void finishDocs() {
        Trailer t;
        t.format = kFormatYaml;
        t.documents = documents;
        if (opt.allDocuments) {
            uint32_t first = static_cast<uint32_t>(written);
            for (const Item& d : docs) writeItem(d);
            Item root;
            root.kind = Kind::Array;
            root.flags = kSynthetic;
            root.count = static_cast<uint32_t>(docs.size());
            root.first = docs.empty() ? 0 : first;
            t.root = writeItem(root);
            deepest = std::min<uint32_t>(deepest + 1, kMaxWalkDepth);
        } else {
            if (docs.empty()) fail("empty", base);
            t.root = writeItem(docs[0]);
        }
        flush();
        // The comment table, after the items
        comments.writeTable(out);
        t.comments = comments.size();
        t.itemCount = written;
        t.itemsOffset = in.size();
        t.maxDepth = deepest;
        t.flags = trailerFlags;
        uint8_t tr[kTrailerSize];
        encodeTrailer(t, tr);
        out.write(tr, sizeof tr);
    }

    void checkEvent() {
        if (++events % kCheckEvery == 0 && opt.check) opt.check(opt.checkArg);
    }
};

namespace {

struct Handler : public ry::EventHandlerStack<Handler, PState> {
    using state = PState;
    enum { requires_strings_on_buffers = false };
    ry::id_type m_curr_doc = 0;
    ry::TagCache m_tags;
    ry::TagDirectives m_dirs;
    std::string m_arena;
    YamlIndexer::Impl* x;

    Handler(ry::Callbacks const& cb, YamlIndexer::Impl* impl) : EventHandlerStack(cb), x(impl) {
        _stack_reset_root();
        m_curr->flags |= ry::RUNK | ry::RTOP;
    }
    ry::TagDirectives& tag_directives() { return m_dirs; }
    ry::TagCache& tag_cache() { return m_tags; }

    uint64_t pos() const { return x->base + m_curr->pos.offset; }
    Level& level() { return x->lv.back(); }
    Slot& slot() { return x->lv.back().cur; }

    void start_parse(const char* fn, substr src) { _stack_start_parse(fn, src); }
    void finish_parse() {}
    void cancel_parse() {}
    void begin_stream() {}
    void end_stream() {}

    // ---- documents ----
    void begin_doc() {
        x->checkEvent();
        x->beginDoc(false);
        if (_stack_should_push_on_begin_doc()) {
            _push();
            enable_<ry::DOC>();
        }
        // An implicit document starts on its line (ryml may be past its first token)
        uint64_t m = pos();
        while (m > x->base && x->byteAt(m - 1) != '\n' && x->byteAt(m - 1) != '\r') --m;
        slot().mark = m;
    }
    void end_doc() {
        x->endDoc();
        if (_stack_should_pop_on_end_doc()) _pop();
        ++m_curr_doc;
    }
    void begin_doc_expl() {
        x->checkEvent();
        x->beginDoc(true);
        _push();
        enable_<ry::DOC>();
    }
    void end_doc_expl() {
        x->endDoc();
        if (_stack_should_pop_on_end_doc()) _pop();
        ++m_curr_doc;
    }

    // ---- containers ----
    void begin_map_key_flow() { open(true, true, true); }
    void begin_map_key_block() { open(true, false, true); }
    void begin_map_val_flow() { open(true, true, false); }
    void begin_map_val_block() { open(true, false, false); }
    void end_map_block() { close(false); }
    void end_map_flow(bool, ry::type_bits = ry::FLOW_ML1) { close(true); }
    void begin_seq_key_flow() { open(false, true, true); }
    void begin_seq_key_block() { open(false, false, true); }
    void begin_seq_val_flow() { open(false, true, false); }
    void begin_seq_val_block() { open(false, false, false); }
    void end_seq_block() { close(false); }
    void end_seq_flow(bool, ry::type_bits = ry::FLOW_ML1) { close(true); }

    void checkDepth() {
        size_t open = 0;
        for (const Level& L : x->lv) open += L.container ? 1 : 0;
        if (open >= x->opt.maxDepth || open >= kMaxWalkDepth) {
            x->fail("limitDepth", pos(), {{"limit", std::to_string(x->opt.maxDepth)}}, true);
        }
    }

    // A flow container's opening bracket: where ryml is, or a little before
    uint64_t bracketBefore(uint64_t p, char want) const {
        for (uint64_t k = 0; k < 64 && p >= x->base; ++k, --p) {
            if (x->byteAt(p) == want) return p;
            if (p == x->base) break;
        }
        return p;
    }

    void open(bool map, bool flow, bool asKey) {
        x->checkEvent();
        checkDepth();
        Slot& s = slot();
        int64_t keyInstance = -1;
        if (asKey) {
            s.hasKey = true;
            s.keyComplex = true;
            if (s.kAnchor.set) keyInstance = x->defineAnchor(s.kAnchor);
        } else {
            s.v = Slot::V::Container;
            if (s.vAnchor.set) s.valInstance = x->defineAnchor(s.vAnchor);
        }
        uint64_t p = pos();
        if (m_parent) m_parent->has_children = true;
        enable_((asKey ? ry::KEY : ry::NOTYPE) | (map ? ry::MAP : ry::SEQ));
        _push();
        Level& L = level();
        L.container = true;
        L.map = map;
        L.flow = flow;
        L.keyOf = asKey;
        L.keyInstance = keyInstance;
        L.start = flow ? bracketBefore(p, map ? '{' : '[') : p;
        L.end = flow ? L.start + 1 : p;
        L.cur.mark = p;
    }

    void close(bool flow) {
        x->checkEvent();
        Level& L = level();
        x->finalize(L);
        uint64_t p = pos();
        if (flow) {
            // Past the closing bracket
            char want = L.map ? '}' : ']';
            uint64_t e = p;
            if (x->byteAt(e - 1) != want) {
                while (e < x->sourceEnd() && x->byteAt(e) != want) ++e;
                if (e < x->sourceEnd()) ++e;
            }
            L.end = std::max(L.end, e);
        }
        size_t open = 0;
        for (const Level& M : x->lv) open += M.container ? 1 : 0;
        x->deepest = std::max<uint32_t>(x->deepest, static_cast<uint32_t>(open));
        if (L.map) x->markDuplicates(L.kids);
        uint32_t first = static_cast<uint32_t>(x->written);
        if (x->writing) {
            for (const Item& k : L.kids) x->writeItem(k);
        }
        Item c;
        c.kind = L.map ? Kind::Object : Kind::Array;
        c.offset = L.start == UINT64_MAX ? p : L.start;
        c.length = std::max(L.end, c.offset) - c.offset;
        c.count = static_cast<uint32_t>(L.kids.size());
        c.first = L.kids.empty() ? 0 : first;
        bool keyOf = L.keyOf;
        int64_t keyInstance = L.keyInstance;
        _pop();
        Slot& s = slot();
        x->countItem(c.offset);
        if (keyOf) {
            s.kOff = c.offset;
            s.kLen = std::max<uint64_t>(c.length, 1);
            x->resolveContainerTag(c, s.kTag);
            x->completeAnchor(keyInstance, c);
            return;
        }
        x->resolveContainerTag(c, s.vTag);
        if (s.vAnchor.set) c.style |= style::kAnchored;
        s.done = c;
        x->completeAnchor(s.valInstance, c);
    }

    void add_sibling() {
        x->checkEvent();
        Level& L = level();
        x->finalize(L);
        L.cur = Slot{};
        L.cur.mark = pos();
        m_curr->bits = 0;
    }

    void actually_val_is_first_key_of_new_map_flow() { valIsKey(true); }
    void actually_val_is_first_key_of_new_map_block() { valIsKey(false); }

    // The value just read is the first name of a new mapping (`[a: b]`, or `[a]: b` at the top)
    void valIsKey(bool flow) {
        x->checkEvent();
        checkDepth();
        Slot& s = slot();
        Slot k;
        k.hasKey = true;
        k.kAnchor = s.vAnchor;
        k.kTag = s.vTag;
        switch (s.v) {
        case Slot::V::Scalar:
            k.kOff = s.vOff;
            k.kLen = s.vLen;
            k.kStyle = s.vStyle;
            if (s.valInstance >= 0) {
                Item it = x->valueItem(s);
                x->completeAnchor(s.valInstance, it);
            }
            break;
        case Slot::V::Alias: {
            const Anchor& a = x->anchors[static_cast<size_t>(s.aliasAnchor)];
            k.kOff = a.off;
            k.kLen = a.len;
            k.kStyle = a.style;
            k.keyComplex = a.container;
            break;
        }
        case Slot::V::Container:
            k.kOff = s.done.offset;
            k.kLen = std::max<uint64_t>(s.done.length, 1);
            k.keyComplex = true;
            break;
        case Slot::V::None:
            k.keyNull = true;
            k.kOff = s.mark;
            break;
        }
        uint64_t start = k.kOff;
        // The slot is the new mapping
        s.v = Slot::V::Container;
        s.vAnchor = Range{};
        s.vTag = Range{};
        s.valInstance = -1;
        s.vOff = s.vLen = 0;
        m_curr->bits &= ~(ry::VAL | ry::VALANCH | ry::VALTAG | ry::VALREF | ry::VALNIL);
        enable_(ry::MAP | (flow ? ry::FLOW_SL : ry::BLOCK));
        _push();
        Level& L = level();
        L.container = true;
        L.map = true;
        L.flow = flow;
        L.start = start;
        L.end = start;
        k.mark = start;
        L.cur = k;
        enable_<ry::KEY>();
    }

    // ---- scalars ----
    // A scalar's range: a quoted one with its quotes, a block one from its indicator
    void scalarRange(csubstr sc, uint16_t st, uint64_t& off, uint64_t& len, uint32_t& indent,
                     const Slot& s, bool isKey) {
        indent = 0;
        if (st == style::kPlain) {
            off = sc.str ? x->at(sc.str) : pos();
            len = sc.len;
            // A plain scalar never ends with white space; ryml's may run to the next token
            while (len && (x->byteAt(off + len - 1) == ' ' || x->byteAt(off + len - 1) == '\t' ||
                           x->byteAt(off + len - 1) == '\n' || x->byteAt(off + len - 1) == '\r')) {
                --len;
            }
            return;
        }
        if (st == style::kSingle || st == style::kDouble) {
            off = x->at(sc.str) - 1;
            len = sc.len + 2;
            return;
        }
        uint64_t content = sc.str ? x->at(sc.str) : pos();
        uint64_t from = s.mark;
        if (isKey) {
            if (s.kAnchor.set) from = std::max(from, s.kAnchor.end());
            if (s.kTag.set) from = std::max(from, s.kTag.end());
        } else {
            if (s.hasKey) from = std::max(from, s.kOff + s.kLen);
            if (s.vAnchor.set) from = std::max(from, s.vAnchor.end());
            if (s.vTag.set) from = std::max(from, s.vTag.end());
        }
        uint64_t h = x->blockHeader(from, content);
        if (h == UINT64_MAX) {
            x->fail("syntax", content, {{"detail", "a block scalar's header wasn't found"}});
        }
        off = h;
        uint64_t end = content + sc.len;
        if (!sc.len) {
            // Nothing but the header: its line
            end = h;
            while (end < x->sourceEnd() && x->byteAt(end) != '\n' && x->byteAt(end) != '\r') ++end;
        }
        len = end - h;
        // The indentation: the header's indicator past the parent's, or the first line's
        int explicitIndent = 0;
        for (uint64_t i = h + 1; i < h + 3 && i < end; ++i) {
            char c = x->byteAt(i);
            if (c >= '1' && c <= '9') explicitIndent = c - '0';
        }
        if (explicitIndent) {
            indent = static_cast<uint32_t>(m_curr->indref + static_cast<size_t>(explicitIndent));
            return;
        }
        std::string_view body = x->src(content, sc.len);
        uint32_t most = 0;
        size_t i = 0;
        while (i < body.size()) {
            uint32_t spaces = 0;
            while (i < body.size() && body[i] == ' ') ++i, ++spaces;
            if (i < body.size() && body[i] != '\n' && body[i] != '\r') {
                indent = spaces;
                return;
            }
            most = std::max(most, spaces);
            while (i < body.size() && body[i] != '\n') ++i;
            if (i < body.size()) ++i;
        }
        indent = most; // no text: every line is empty
    }

    void keyScalar(csubstr sc, uint16_t st) {
        x->checkEvent();
        Slot& s = slot();
        uint32_t indent;
        scalarRange(sc, st, s.kOff, s.kLen, indent, s, true);
        s.hasKey = true;
        s.kStyle = st;
        enable_<ry::KEY>();
        if (s.kAnchor.set) {
            // A name with an anchor: an alias may name its value later (in this very member too)
            int64_t id = x->defineAnchor(s.kAnchor);
            Slot v;
            v.v = Slot::V::Scalar;
            v.vOff = s.kOff;
            v.vLen = s.kLen;
            v.vStyle = st;
            v.indent = indent;
            v.vTag = s.kTag;
            x->countItem(s.kOff);
            x->completeAnchor(id, x->valueItem(v));
        }
    }

    void valScalar(csubstr sc, uint16_t st) {
        x->checkEvent();
        Slot& s = slot();
        scalarRange(sc, st, s.vOff, s.vLen, s.indent, s, false);
        s.v = Slot::V::Scalar;
        s.vStyle = st;
        if (s.vAnchor.set) s.valInstance = x->defineAnchor(s.vAnchor);
        enable_<ry::VAL>();
    }

    void set_key_scalar_plain_empty() {
        x->checkEvent();
        Slot& s = slot();
        s.hasKey = true;
        s.keyNull = true;
        s.kOff = pos();
        enable_(ry::KEY | ry::KEYNIL);
    }
    void set_val_scalar_plain_empty() {
        x->checkEvent();
        Slot& s = slot();
        s.v = Slot::V::Scalar;
        s.vStyle = style::kPlain;
        // Right after its name (`a:`), or where ryml is (`- `)
        s.vOff = s.hasKey && !s.keyNull && !s.keyComplex ? s.kOff + s.kLen : pos();
        s.vOff = std::min(s.vOff, x->sourceEnd());
        s.vLen = 0;
        if (s.vAnchor.set) s.valInstance = x->defineAnchor(s.vAnchor);
        enable_(ry::VAL | ry::VALNIL);
    }
    void set_key_scalar_plain(csubstr s) { keyScalar(s, style::kPlain); }
    void set_val_scalar_plain(csubstr s) { valScalar(s, style::kPlain); }
    void set_key_scalar_dquoted(csubstr s) { keyScalar(s, style::kDouble); }
    void set_val_scalar_dquoted(csubstr s) { valScalar(s, style::kDouble); }
    void set_key_scalar_squoted(csubstr s) { keyScalar(s, style::kSingle); }
    void set_val_scalar_squoted(csubstr s) { valScalar(s, style::kSingle); }
    void set_key_scalar_literal(csubstr s) { keyScalar(s, style::kLiteral); }
    void set_val_scalar_literal(csubstr s) { valScalar(s, style::kLiteral); }
    void set_key_scalar_folded(csubstr s) { keyScalar(s, style::kFolded); }
    void set_val_scalar_folded(csubstr s) { valScalar(s, style::kFolded); }
    void mark_key_scalar_unfiltered() {}
    void mark_val_scalar_unfiltered() {}

    // ---- anchors, aliases and tags ----
    Range rangeOf(csubstr s) const { return Range{s.str ? x->at(s.str) : pos(), s.len, true}; }

    void set_key_anchor(csubstr a) {
        slot().kAnchor = rangeOf(a);
        enable_<ry::KEYANCH>();
    }
    void set_val_anchor(csubstr a) {
        slot().vAnchor = rangeOf(a);
        enable_<ry::VALANCH>();
    }
    void set_key_ref(csubstr r) {
        x->checkEvent();
        Slot& s = slot();
        int64_t id;
        const Anchor& a = x->anchorOf(r, x->at(r.str), id);
        s.hasKey = true;
        s.kOff = a.off;
        s.kLen = std::max<uint64_t>(a.len, 1);
        s.kStyle = a.style;
        s.keyComplex = a.container;
        s.kAt = x->at(r.str);
        s.kAtEnd = s.kAt + r.len;
        enable_(ry::KEY | ry::KEYREF);
    }
    void set_val_ref(csubstr r) {
        x->checkEvent();
        Slot& s = slot();
        int64_t id;
        const Anchor& a = x->anchorOf(r, x->at(r.str), id);
        s.v = Slot::V::Alias;
        s.vOff = x->at(r.str);
        s.vLen = r.len;
        s.aliasCopy = a.copy;
        s.aliasAnchor = id;
        enable_(ry::VAL | ry::VALREF);
    }
    void set_key_tag(csubstr t) {
        slot().kTag = rangeOf(t);
        enable_<ry::KEYTAG>();
    }
    void set_val_tag(csubstr t) {
        slot().vTag = rangeOf(t);
        enable_<ry::VALTAG>();
    }

    void add_directive_yaml(csubstr) {}
    void add_directive_tag(csubstr handle, csubstr prefix) {
        if (handle == "!!" && prefix != "tag:yaml.org,2002:") x->pendingSecondary = true;
        if (!m_dirs.add(handle, prefix, m_curr_doc)) {
            throw RymlFail{"too many %TAG directives", m_curr->pos.offset};
        }
    }

    substr arena() { return substr(m_arena.data(), m_arena.size()); }
    substr arena_rem() { return substr(m_arena.data() + m_arena.size(), size_t(0)); }
    substr alloc_arena(size_t len) {
        m_arena.resize(m_arena.size() + len);
        return substr(m_arena.data() + m_arena.size() - len, len);
    }

    void _push() {
        _stack_push();
        m_curr->bits = 0;
        x->lv.emplace_back();
        x->lv.back().cur.mark = pos();
    }
    void _pop() {
        _stack_pop();
        if (x->lv.size() > 1) x->lv.pop_back();
    }
    template <ry::type_bits b>
    void enable_() {
        m_curr->bits |= b;
    }
    void enable_(ry::type_bits b) { m_curr->bits |= b; }
    template <ry::type_bits b>
    void disable_() {
        m_curr->bits &= ~b;
    }
    template <ry::type_bits b>
    bool has_any_() const {
        return (m_curr->bits & b) != 0;
    }
};

// ---- the input --------------------------------------------------------------------------------

// The length of a valid UTF-8 sequence at s[i], or 0
size_t utf8Length(const std::string& s, size_t i) {
    uint8_t c = static_cast<uint8_t>(s[i]);
    if (c < 0x80) return 1;
    size_t n;
    uint8_t lo = 0x80, hi = 0xBF;
    if (c >= 0xC2 && c <= 0xDF) {
        n = 2;
    } else if (c >= 0xE0 && c <= 0xEF) {
        n = 3;
        if (c == 0xE0) lo = 0xA0;
        if (c == 0xED) hi = 0x9F;
    } else if (c >= 0xF0 && c <= 0xF4) {
        n = 4;
        if (c == 0xF0) lo = 0x90;
        if (c == 0xF4) hi = 0x8F;
    } else {
        return 0;
    }
    if (i + n > s.size()) return 0;
    for (size_t k = 1; k < n; ++k) {
        uint8_t d = static_cast<uint8_t>(s[i + k]);
        if (d < (k == 1 ? lo : 0x80) || d > (k == 1 ? hi : 0xBF)) return 0;
    }
    return n;
}

} // namespace

YamlIndexer::YamlIndexer(const Rope& input, ChunkSink& out, YamlOptions opt)
    : impl_(std::make_unique<Impl>(input, out, opt)) {}

YamlIndexer::~YamlIndexer() = default;

uint64_t YamlIndexer::position() const {
    return impl_->copied;
}
uint64_t YamlIndexer::itemCount() const {
    return impl_->written;
}
const CommentList& YamlIndexer::comments() const {
    return impl_->comments;
}

uint32_t YamlIndexer::documents() const {
    return impl_->documents;
}

bool YamlIndexer::step(uint64_t bytes) {
    Impl& x = *impl_;
    uint64_t size = x.in.size();
    if (x.copied < size) {
        if (x.copied == 0) {
            // The encoding, from the first bytes (YAML 1.2.2 5.2): UTF-8, its BOM skipped
            uint8_t head[4] = {1, 1, 1, 1};
            size_t n = static_cast<size_t>(std::min<uint64_t>(4, size));
            x.in.read(0, n, head);
            auto bom = [&](const char* name) { x.fail("notUtf8Bom", 0, {{"encoding", name}}); };
            if (n >= 4 && head[0] == 0 && head[1] == 0 && head[2] == 0xFE && head[3] == 0xFF)
                bom("UTF-32BE");
            if (n >= 4 && head[0] == 0xFF && head[1] == 0xFE && head[2] == 0 && head[3] == 0)
                bom("UTF-32LE");
            if (n >= 2 && head[0] == 0xFE && head[1] == 0xFF) bom("UTF-16BE");
            if (n >= 2 && head[0] == 0xFF && head[1] == 0xFE) bom("UTF-16LE");
            auto zeros = [&](const char* name) { x.fail("notUtf8Zeros", 0, {{"encoding", name}}); };
            if (n >= 4 && head[0] == 0 && head[1] == 0 && head[2] == 0) zeros("UTF-32BE");
            if (n >= 4 && head[1] == 0 && head[2] == 0 && head[3] == 0) zeros("UTF-32LE");
            if (n >= 2 && head[0] == 0) zeros("UTF-16BE");
            if (n >= 2 && head[1] == 0) zeros("UTF-16LE");
            if (n >= 3 && head[0] == 0xEF && head[1] == 0xBB && head[2] == 0xBF) x.base = 3;
            x.copied = x.base;
            x.buf.reserve(static_cast<size_t>(size - x.base));
        }
        uint64_t take = std::min<uint64_t>(std::max<uint64_t>(bytes, 4096), size - x.copied);
        size_t from = x.buf.size();
        x.buf.resize(from + static_cast<size_t>(take));
        x.in.read(x.copied, static_cast<size_t>(take),
                  reinterpret_cast<uint8_t*>(x.buf.data() + from));
        x.copied += take;
        if (x.copied < size) return false;
    }
    if (x.parsed) return true;
    // UTF-8, checked whole (a sequence may straddle two steps' copies)
    for (size_t i = 0; i < x.buf.size();) {
        if (static_cast<uint8_t>(x.buf[i]) < 0x80) {
            ++i;
            continue;
        }
        size_t n = utf8Length(x.buf, i);
        if (!n) x.fail("badUtf8", x.base + i);
        i += n;
    }
    if ((size == 0 || x.buf.empty()) && !x.opt.allDocuments) x.fail("empty", 0);
    // The out: the input's own chunks first (no copy), then the items as containers close
    setGlobalCallbacks();
    Handler h(rymlCallbacks(), &x);
    ry::ParseEngine<Handler> parser(&h,
                                    ry::ParserOptions().scalar_filtering(false).locations(false));
    try {
        parser.parse_in_place_ev("yaml", substr(x.buf.data(), x.buf.size()));
    } catch (const RymlFail& f) {
        uint64_t where = f.offset == static_cast<size_t>(-1) ? x.base : x.base + f.offset;
        where = std::min(where, x.sourceEnd());
        std::string msg = f.msg;
        // One of ryml's own checks (its asserts, on here): no words for the user
        if (msg.rfind("check failed", 0) == 0) x.fail("unreadable", where);
        // ryml's words, without its own "parse error: " opening; none when that's all it says
        constexpr std::string_view lead = "parse error: ";
        if (msg.compare(0, lead.size(), lead) == 0) msg = msg.substr(lead.size());
        if (msg.empty() || msg == "parse error") x.fail("invalid", where);
        x.fail("syntax", where, {{"detail", msg}});
    }
    x.parsed = true;
    x.findComments();
    return true;
}

void YamlIndexer::finish() {
    impl_->finishDocs();
}

} // namespace bineye::record

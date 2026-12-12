#include "select.h"

#include <algorithm>
#include <map>

namespace bineye::record {

namespace {

// Where a path's first character is (after white space), and the 1-based position of it
size_t firstChar(std::string_view path) {
    size_t i = 0;
    while (i < path.size() &&
           (path[i] == ' ' || path[i] == '\t' || path[i] == '\n' || path[i] == '\r'))
        ++i;
    return i;
}

} // namespace

std::shared_ptr<const jsonpath::Query> checkPath(std::string_view path) {
    // An XPath on a JSON, YAML or TOML tree: `/` is XPath's root, `$` JSONPath's
    size_t f = firstChar(path);
    if (f < path.size() && path[f] == '/') {
        throw SelectError{"pathXPathRoot",
                          {{"position", std::to_string(jsonpath::charPosition(path, f))}}};
    }
    try {
        return jsonpath::parse(path);
    } catch (const jsonpath::PathError& e) {
        SelectError s;
        s.name = e.name;
        // An empty path has no place to point at
        if (e.name != "pathEmpty") {
            s.values.push_back({"position", std::to_string(jsonpath::charPosition(path, e.pos))});
        }
        for (auto& v : e.values) s.values.push_back(v);
        throw s;
    }
}

Item selectOne(const Reader& r, std::string_view path, bool first, uint64_t& index,
               const jsonpath::EvalLimits& limits) {
    auto q = checkPath(path);
    std::vector<jsonpath::Match> found;
    try {
        found = jsonpath::evaluate(*q, r, false, limits);
    } catch (const jsonpath::PathError& e) {
        SelectError s;
        s.name = e.name;
        throw s;
    }
    if (found.empty()) throw SelectError{"notFound", {}};
    if (found.size() > 1 && !first) {
        throw SelectError{"severalMatches", {{"count", std::to_string(found.size())}}};
    }
    index = found[0].item;
    return r.item(index);
}

namespace {

struct SubWriter {
    const Reader& r;
    ChunkSink& out;
    uint64_t base;
    uint64_t written = 0;
    uint32_t deepest = 0;
    bool dup = false;

    void write(const Item& it) {
        uint8_t b[kItemSize];
        Item c = it;
        c.offset -= base;
        encodeItem(c, b);
        out.write(b, sizeof b);
        ++written;
    }

    // YAML's aliases stay aliases: each anchor's copy written once, before them
    std::map<uint64_t, uint32_t> anchors{};
    bool aliases = false;

    uint32_t anchorCopy(uint64_t old, uint32_t depth) {
        auto f = anchors.find(old);
        if (f != anchors.end()) return f->second;
        Item t = r.rawItem(old);
        if (t.container()) t = close(t, depth + 1);
        write(t);
        uint32_t at = static_cast<uint32_t>(written - 1);
        anchors[old] = at;
        return at;
    }

    // Writes a container's children (theirs first), returns its item with `first` set
    Item close(const Item& it, uint32_t depth) {
        if (depth > kMaxWalkDepth) throw SelectError{"notRecord", {}};
        deepest = std::max(deepest, depth);
        std::vector<Item> kids;
        kids.reserve(it.count);
        for (uint64_t k = 0; k < it.count; ++k) {
            Item c = r.rawItem(uint64_t{it.first} + k);
            if (c.flags & kDupShadowed) dup = true;
            if (c.kind == Kind::Alias) {
                c.first = anchorCopy(c.first, depth);
                aliases = true;
            } else if (c.container()) {
                c = close(c, depth + 1);
            }
            kids.push_back(c);
        }
        Item self = it;
        self.first = kids.empty() ? 0 : static_cast<uint32_t>(written);
        for (const Item& c : kids) write(c);
        return self;
    }
};

} // namespace

void writeSubRecord(const Reader& r, uint64_t item, ChunkSink& out) {
    Item root = r.item(item);
    // An alias: its anchor's item, as it was written
    if (root.alias) root = r.rawItem(r.rawItem(root.aliasIndex).first);
    writeSubRecord(r, root, out);
}

void writeSubRecord(const Reader& r, const Item& rootItem, ChunkSink& out) {
    Item root = rootItem;
    // A query's list of matches has no bytes of its own: its matches' are anywhere in the source,
    // so the sub-record shares all of it. So do YAML's and TOML's: an
    // alias's anchor, a TOML table's children, are anywhere in it
    bool synthetic = root.flags & kSynthetic;
    bool whole = synthetic || r.format() != kFormatJson || (r.trailer().flags & kTrailerScattered);
    // The source only: never the items or the comment table after it
    uint64_t base = whole ? 0 : root.offset;
    uint64_t length = whole ? r.trailer().itemsOffset : root.length;
    out.appendShared(r.rope().slice(base, base + length));
    SubWriter w{r, out, base};
    Item top = root.container() ? w.close(root, 1) : root;
    // The new root has no name: its bytes are the value alone. An XML node keeps its own (an
    // element's, a PI's target: they're the node's)
    if (!markupFormat(r.format()) || top.kind == Kind::Attribute) top.keyDelta = top.keyLength = 0;
    top.flags = static_cast<uint8_t>(top.flags & ~(kDupShadowed | kKeyEscapes | kKeyLoneSurrogate));
    // A name's style bits (HTML's mean other things: a comment's markers)
    if (r.format() != kFormatHtml)
        top.style = static_cast<uint16_t>(top.style & ~(style::kKeyMask | style::kComplexKey));
    w.write(top);
    Trailer t;
    t.itemCount = w.written;
    t.root = w.written - 1;
    t.itemsOffset = length;
    t.maxDepth = root.container() ? w.deepest : 0;
    t.flags = (w.dup ? kTrailerDup : 0) | (w.aliases ? kTrailerAliases : 0) |
              (r.trailer().flags & (kTrailerUtf16LE | kTrailerUtf16BE | kTrailerQuirks |
                                    kTrailerLimitedQuirks | kTrailerScattered));
    t.format = r.trailer().format;
    // A Fields record's names and tables: in the source, shared whole
    t.namesAt = r.trailer().namesAt;
    t.tablesAt = r.trailer().tablesAt;
    t.tables = r.trailer().tables;
    // JSON5's strings are read by their style, comments by theirs
    t.dialect = r.trailer().dialect;
    t.flags |= r.trailer().flags & kTrailerComments;
    uint8_t tr[kTrailerSize];
    encodeTrailer(t, tr);
    out.write(tr, sizeof tr);
}

// ---- XPath ------------------------------------------------------------------------------------

SelectError selectError(const xpath::XPathError& e, std::string_view path) {
    SelectError s;
    s.name = e.name;
    // An empty expression, and the limits, have no place to point at
    if (e.name != "xpathEmpty" && e.name != "xpathTooMany") {
        s.values.push_back({"position", std::to_string(xpath::charPosition(path, e.pos))});
    }
    for (auto& v : e.values) s.values.push_back(v);
    return s;
}

std::shared_ptr<const xpath::Expr> checkXPath(std::string_view path) {
    // A JSONPath on an XML tree: no variable is ever bound, so a `$` first is
    // JSONPath's root, which XPath writes `/`
    size_t f = firstChar(path);
    if (f < path.size() && path[f] == '$') {
        throw SelectError{"xpathJsonPathRoot",
                          {{"position", std::to_string(xpath::charPosition(path, f))}}};
    }
    try {
        return xpath::parse(path);
    } catch (const xpath::XPathError& e) {
        throw selectError(e, path);
    }
}

XmlPick selectXml(const Reader& r, std::string_view path, bool first,
                  const xpath::EvalLimits& limits) {
    auto q = checkXPath(path);
    std::unique_ptr<xpath::Evaluation> ev;
    try {
        ev = xpath::evaluate(q, r, limits);
    } catch (const xpath::XPathError& e) {
        throw selectError(e, path);
    }
    XmlPick p;
    p.type = ev->type();
    if (p.type == xpath::Type::NodeSet) {
        const auto& ns = ev->nodes();
        if (ns.empty()) throw SelectError{"notFound", {}};
        if (ns.size() > 1 && !first) {
            throw SelectError{"severalMatches", {{"count", std::to_string(ns.size())}}};
        }
        p.node = true;
        p.item = ev->matchItem(ns[0], p.declared);
        p.kind = ev->kindName(ns[0]);
        p.text = ev->stringValue(ns[0]);
        p.number = xpath::stringToNumber(p.text);
        p.boolean = true;
        return p;
    }
    p.text = ev->string();
    p.number = ev->number();
    p.boolean = ev->boolean();
    p.kind = p.type == xpath::Type::String   ? "string"
             : p.type == xpath::Type::Number ? "number"
                                             : "boolean";
    return p;
}

void xmlWrongKind(const XmlPick& p, const char* want) {
    std::string k = p.kind;
    bool vowel = !k.empty() && std::string("aeiou").find(k[0]) != std::string::npos;
    throw SelectError{"xpathWrongKind", {{"found", (vowel ? "an " : "a ") + k}, {"want", want}}};
}

// ---- CSS selectors ----------------------------------------------------------------------------

SelectError selectError(const css::CssError& e, std::string_view text) {
    SelectError s;
    s.name = e.name;
    if (e.name != "cssTooMany" && e.name != "cssMaxResults") {
        s.values.push_back({"position", std::to_string(xpath::charPosition(text, e.pos))});
    }
    for (auto& v : e.values) s.values.push_back(v);
    return s;
}

std::shared_ptr<const css::SelectorList> checkCss(std::string_view text) {
    size_t f = firstChar(text);
    if (f < text.size() && text[f] == '$') {
        throw SelectError{"xpathJsonPathRoot",
                          {{"position", std::to_string(xpath::charPosition(text, f))}}};
    }
    try {
        return css::parse(text);
    } catch (const css::CssError& e) {
        throw selectError(e, text);
    }
}

} // namespace bineye::record

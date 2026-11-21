#include "select.h"

#include <algorithm>
#include <map>

namespace bm::record {

std::shared_ptr<const jsonpath::Query> checkPath(std::string_view path) {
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

    // YAML's aliases stay aliases (task 124): each anchor's copy written once, before them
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
    // A query's list of matches has no bytes of its own: its matches' are anywhere in the source,
    // so the sub-record shares all of it (task 121). So do YAML's and TOML's (task 124): an
    // alias's anchor, a TOML table's children, are anywhere in it
    bool synthetic = root.flags & kSynthetic;
    bool whole = synthetic || r.format() != kFormatJson;
    uint64_t base = whole ? 0 : root.offset;
    uint64_t length = whole ? r.trailer().itemsOffset : root.length;
    out.appendShared(r.rope().slice(base, base + length));
    SubWriter w{r, out, base};
    Item top = root.container() ? w.close(root, 1) : root;
    // The new root has no name: its bytes are the value alone
    top.keyDelta = top.keyLength = 0;
    top.flags = static_cast<uint8_t>(top.flags & ~(kDupShadowed | kKeyEscapes | kKeyLoneSurrogate));
    top.style = static_cast<uint16_t>(top.style & ~(style::kKeyMask | style::kComplexKey));
    w.write(top);
    Trailer t;
    t.itemCount = w.written;
    t.root = w.written - 1;
    t.itemsOffset = length;
    t.maxDepth = root.container() ? w.deepest : 0;
    t.flags = (w.dup ? kTrailerDup : 0) | (w.aliases ? kTrailerAliases : 0);
    t.format = r.trailer().format;
    uint8_t tr[kTrailerSize];
    encodeTrailer(t, tr);
    out.write(tr, sizeof tr);
}

} // namespace bm::record

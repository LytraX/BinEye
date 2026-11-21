#include "select.h"

#include <algorithm>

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

    // Writes a container's children (theirs first), returns its item with `first` set
    Item close(const Item& it, uint32_t depth) {
        if (depth > kMaxWalkDepth) throw SelectError{"notRecord", {}};
        deepest = std::max(deepest, depth);
        std::vector<Item> kids;
        kids.reserve(it.count);
        for (uint64_t k = 0; k < it.count; ++k) {
            Item c = r.item(uint64_t{it.first} + k);
            if (c.flags & kDupShadowed) dup = true;
            if (c.container()) c = close(c, depth + 1);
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
    // A query's list of matches has no bytes of its own: its matches' are anywhere in the source,
    // so the sub-record shares all of it (task 121)
    bool synthetic = root.flags & kSynthetic;
    uint64_t base = synthetic ? 0 : root.offset;
    uint64_t length = synthetic ? r.trailer().itemsOffset : root.length;
    out.appendShared(r.rope().slice(base, base + length));
    SubWriter w{r, out, base};
    Item top = root.container() ? w.close(root, 1) : root;
    // The new root has no name: its bytes are the value alone
    top.keyDelta = top.keyLength = 0;
    top.flags = static_cast<uint8_t>(top.flags & ~(kDupShadowed | kKeyEscapes | kKeyLoneSurrogate));
    w.write(top);
    Trailer t;
    t.itemCount = w.written;
    t.root = w.written - 1;
    t.itemsOffset = length;
    t.maxDepth = root.container() ? w.deepest : 0;
    t.flags = w.dup ? 1 : 0;
    t.format = r.trailer().format;
    uint8_t tr[kTrailerSize];
    encodeTrailer(t, tr);
    out.write(tr, sizeof tr);
}

} // namespace bm::record

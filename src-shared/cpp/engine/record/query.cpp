#include "query.h"

#include <algorithm>

namespace bm::record {

QueryRun::QueryRun(const Reader& r, std::shared_ptr<const jsonpath::Query> q,
                   const jsonpath::EvalLimits& limits)
    : r_(r), eval_(std::move(q), r, false, limits) {}

QueryRun::~QueryRun() = default;

bool QueryRun::step(uint64_t steps, ChunkSink& out) {
    if (!evaluated_) {
        uint64_t before = eval_.steps();
        if (!eval_.step(steps)) return false;
        evaluated_ = true;
        matches_ = eval_.size();
        // An item's children are found by a 32-bit index
        if (r_.trailer().itemCount + matches_ + 1 > UINT32_MAX) {
            jsonpath::PathError e;
            e.name = "pathTooMany";
            throw e;
        }
        uint64_t used = eval_.steps() - before;
        steps = used >= steps ? 0 : steps - used;
        // The input's source and items, shared: every match's children are there already
        const Rope& in = r_.rope();
        out.appendShared(in.slice(0, in.size() - kTrailerSize));
        if (steps == 0) return false;
    }
    // The matches, a run at a time: each its own item, with no name (an array's item)
    uint8_t buf[kItemSize * 256];
    while (written_ < matches_) {
        if (steps == 0) return false;
        size_t n = static_cast<size_t>(std::min<uint64_t>({matches_ - written_, 256, steps}));
        for (size_t k = 0; k < n; ++k) {
            Item it = r_.item(eval_.item(static_cast<size_t>(written_ + k)));
            it.keyDelta = it.keyLength = 0;
            it.flags =
                static_cast<uint8_t>(it.flags & ~(kDupShadowed | kKeyEscapes | kKeyLoneSurrogate));
            encodeItem(it, buf + k * kItemSize);
        }
        out.write(buf, n * kItemSize);
        written_ += n;
        steps -= n;
    }
    // The root: an array of the matches, with no bytes of its own
    const Trailer& t = r_.trailer();
    Item root;
    root.kind = Kind::Array;
    root.flags = kSynthetic;
    root.count = static_cast<uint32_t>(matches_);
    root.first = matches_ ? static_cast<uint32_t>(t.itemCount) : 0;
    encodeItem(root, buf);
    out.write(buf, kItemSize);
    Trailer nt = t;
    nt.itemCount = t.itemCount + matches_ + 1;
    nt.root = t.itemCount + matches_;
    nt.maxDepth = std::min<uint32_t>(t.maxDepth + 1, kMaxWalkDepth);
    uint8_t tr[kTrailerSize];
    encodeTrailer(nt, tr);
    out.write(tr, sizeof tr);
    return true;
}

} // namespace bm::record

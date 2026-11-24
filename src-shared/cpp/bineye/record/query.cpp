#include "query.h"

#include <algorithm>

namespace bineye::record {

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
        // The input's source and items, shared: every match's children are there already. Not
        // its comment table (task 127): a query never sees comments
        const Rope& in = r_.rope();
        out.appendShared(in.slice(0, r_.itemsEnd()));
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
    nt.comments = 0;   // the table isn't shared (task 127)
    nt.htmlErrors = 0; // nor HTML's parse errors (task 129)
    // Nor YAML's documents (task 130): the matches are a list, never the documents of Parse
    // YAML's Document: All, whose root is a synthetic list too, its count the trailer's documents
    // (Format YAML writes those apart, `---` between them)
    nt.documents = 0;
    nt.itemCount = t.itemCount + matches_ + 1;
    nt.root = t.itemCount + matches_;
    nt.maxDepth = std::min<uint32_t>(t.maxDepth + 1, kMaxWalkDepth);
    uint8_t tr[kTrailerSize];
    encodeTrailer(nt, tr);
    out.write(tr, sizeof tr);
    return true;
}

// ---- XPath (task 125) -------------------------------------------------------------------------

XPathQueryRun::XPathQueryRun(const Reader& r, std::shared_ptr<const xpath::Expr> e,
                             const xpath::EvalLimits& limits, uint64_t maxMatches)
    : r_(r), eval_(std::move(e), r, limits), max_(maxMatches) {}

XPathQueryRun::~XPathQueryRun() = default;

void XPathQueryRun::writeValue(ChunkSink& out) {
    const Trailer& t = r_.trailer();
    std::string text;
    Item it;
    switch (eval_.type()) {
    case xpath::Type::String:
        it.kind = Kind::String;
        text = eval_.string();
        break;
    case xpath::Type::Number:
        it.kind = Kind::Number;
        text = eval_.string();
        break;
    default:
        it.kind = eval_.boolean() ? Kind::True : Kind::False;
        text = eval_.boolean() ? "true" : "false";
        break;
    }
    // The text in the source's encoding: the reader reads every source byte by it
    std::string enc;
    if (t.flags & (kTrailerUtf16LE | kTrailerUtf16BE)) {
        bool be = t.flags & kTrailerUtf16BE;
        for (size_t i = 0; i < text.size();) {
            // UTF-8 to code points to UTF-16
            unsigned char c = static_cast<unsigned char>(text[i]);
            uint32_t cp;
            size_t n = c < 0x80 ? 1 : c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : 2;
            cp = n == 1 ? c : c & (n == 2 ? 0x1F : n == 3 ? 0x0F : 0x07);
            for (size_t k = 1; k < n && i + k < text.size(); ++k)
                cp = (cp << 6) | (text[i + k] & 0x3F);
            i += n;
            auto unit = [&](uint32_t u) {
                char a = static_cast<char>(u >> 8), b = static_cast<char>(u & 0xFF);
                enc += be ? a : b;
                enc += be ? b : a;
            };
            if (cp >= 0x10000) {
                cp -= 0x10000;
                unit(0xD800 + (cp >> 10));
                unit(0xDC00 + (cp & 0x3FF));
            } else {
                unit(cp);
            }
        }
    } else {
        enc = text;
    }
    out.appendShared(r_.rope().slice(0, t.itemsOffset));
    out.write(reinterpret_cast<const uint8_t*>(enc.data()), enc.size());
    it.offset = t.itemsOffset;
    it.length = enc.size();
    uint8_t buf[kItemSize];
    encodeItem(it, buf);
    out.write(buf, kItemSize);
    Trailer nt;
    nt.format = t.format; // XML or HTML (task 129)
    nt.itemCount = 1;
    nt.root = 0;
    nt.itemsOffset = t.itemsOffset + enc.size();
    nt.maxDepth = 1;
    nt.flags =
        t.flags & (kTrailerUtf16LE | kTrailerUtf16BE | kTrailerQuirks | kTrailerLimitedQuirks);
    uint8_t tr[kTrailerSize];
    encodeTrailer(nt, tr);
    out.write(tr, sizeof tr);
}

bool XPathQueryRun::step(uint64_t steps, ChunkSink& out) {
    if (!evaluated_) {
        uint64_t before = eval_.steps();
        if (!eval_.step(steps)) return false;
        evaluated_ = true;
        if (eval_.type() != xpath::Type::NodeSet) {
            matches_ = 1;
            writeValue(out);
            return true;
        }
        matches_ = eval_.nodes().size();
        if (matches_ > max_) throw xpath::XPathError{"xpathMaxResults", 0, {}};
        if (r_.trailer().itemCount + matches_ + 1 > UINT32_MAX)
            throw xpath::XPathError{"xpathTooMany", 0, {}};
        uint64_t used = eval_.steps() - before;
        steps = used >= steps ? 0 : steps - used;
        const Rope& in = r_.rope();
        out.appendShared(in.slice(0, r_.itemsEnd()));
        if (steps == 0) return false;
    }
    uint8_t buf[kItemSize * 256];
    const auto& nodes = eval_.nodes();
    while (written_ < matches_) {
        if (steps == 0) return false;
        size_t n = static_cast<size_t>(std::min<uint64_t>({matches_ - written_, 256, steps}));
        for (size_t k = 0; k < n; ++k) {
            bool declared = true;
            Item it = eval_.matchItem(nodes[static_cast<size_t>(written_ + k)], declared);
            if (!declared) {
                // xml's own namespace node: no attribute declares it, so no bytes of its own
                it = Item{};
                it.kind = Kind::String;
            }
            encodeItem(it, buf + k * kItemSize);
        }
        out.write(buf, n * kItemSize);
        written_ += n;
        steps -= n;
    }
    const Trailer& t = r_.trailer();
    Item root;
    root.kind = Kind::Array;
    root.flags = kSynthetic;
    root.count = static_cast<uint32_t>(matches_);
    root.first = matches_ ? static_cast<uint32_t>(t.itemCount) : 0;
    encodeItem(root, buf);
    out.write(buf, kItemSize);
    Trailer nt = t;
    nt.comments = 0;   // the table isn't shared (task 127)
    nt.htmlErrors = 0; // nor HTML's parse errors (task 129)
    nt.itemCount = t.itemCount + matches_ + 1;
    nt.root = t.itemCount + matches_;
    nt.maxDepth = std::min<uint32_t>(t.maxDepth + 1, kMaxWalkDepth);
    uint8_t tr[kTrailerSize];
    encodeTrailer(nt, tr);
    out.write(tr, sizeof tr);
    return true;
}

// ---- CSS selectors (task 129) ----------------------------------------------------------------

CssQueryRun::CssQueryRun(const Reader& r, std::shared_ptr<const css::SelectorList> s,
                         const css::EvalLimits& limits)
    : r_(r), eval_(std::move(s), r, limits) {}

CssQueryRun::~CssQueryRun() = default;

bool CssQueryRun::step(uint64_t steps, ChunkSink& out) {
    if (!evaluated_) {
        uint64_t before = eval_.steps();
        if (!eval_.step(steps)) return false;
        evaluated_ = true;
        matches_ = eval_.matches().size();
        if (r_.trailer().itemCount + matches_ + 1 > UINT32_MAX)
            throw css::CssError{"cssTooMany", 0, {}};
        uint64_t used = eval_.steps() - before;
        steps = used >= steps ? 0 : steps - used;
        out.appendShared(r_.rope().slice(0, r_.itemsEnd()));
        if (steps == 0) return false;
    }
    uint8_t buf[kItemSize * 256];
    const auto& items = eval_.matches();
    while (written_ < matches_) {
        if (steps == 0) return false;
        size_t n = static_cast<size_t>(std::min<uint64_t>({matches_ - written_, 256, steps}));
        for (size_t k = 0; k < n; ++k) {
            Item it = r_.rawItem(items[static_cast<size_t>(written_ + k)]);
            encodeItem(it, buf + k * kItemSize);
        }
        out.write(buf, n * kItemSize);
        written_ += n;
        steps -= n;
    }
    const Trailer& t = r_.trailer();
    Item root;
    root.kind = Kind::Array;
    root.flags = kSynthetic;
    root.count = static_cast<uint32_t>(matches_);
    root.first = matches_ ? static_cast<uint32_t>(t.itemCount) : 0;
    encodeItem(root, buf);
    out.write(buf, kItemSize);
    Trailer nt = t;
    nt.comments = 0;
    nt.htmlErrors = 0;
    nt.declared.clear();
    nt.declaredLength = 0;
    nt.itemCount = t.itemCount + matches_ + 1;
    nt.root = t.itemCount + matches_;
    nt.maxDepth = std::min<uint32_t>(t.maxDepth + 1, kMaxWalkDepth);
    uint8_t tr[kTrailerSize];
    encodeTrailer(nt, tr);
    out.write(tr, sizeof tr);
    return true;
}

} // namespace bineye::record

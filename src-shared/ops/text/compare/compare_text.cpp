// Compare text (task 134; the Check monitor's < ≤ > ≥ = ≠ on text): two texts by code points, as
// Sort orders texts (engine/item_order.h). A text is valid UTF-8, and UTF-8's byte order is its
// code points' order, so the texts' bytes are compared as unsigned bytes: the first that differs
// decides, and a text that is the start of the other is less. Windowed: both are read a span at a
// time, side by side, stopping at the first difference; a whole op in steps. The vectors are made
// by scripts/bitsmixer/check-oracle.py (Python's comparison of str, which is by code points).
//
// Ignore case (task 141 fix 1): the code points are compared folded, by Unicode's simple case
// folding (unicode::fold, as Contains text and the regex ops), so < and > order the folded code
// points. A fold can change a character's UTF-8 length (the Kelvin sign is 3 bytes, k is 1), so
// the two texts are read side by side at their own byte positions, each through a buffer that
// keeps a whole sequence ahead of it across the chunks' edges. ASCII is compared through a table;
// anything else is decoded and folded. A byte that isn't UTF-8 compares as itself after every
// code point. Off, the bytes are compared as before.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/unicode.h"

#include <algorithm>
#include <array>
#include <cstring>
#include <memory>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_compare_compare;

// A byte that isn't UTF-8, after every code point
constexpr uint32_t kBadByte = 0x110000;

constexpr std::array<uint8_t, 128> kLowerAscii = [] {
    std::array<uint8_t, 128> t{};
    for (int c = 0; c < 128; ++c) t[c] = static_cast<uint8_t>(c >= 'A' && c <= 'Z' ? c + 32 : c);
    return t;
}();

constexpr uint64_t kHigh = 0x8080808080808080ull;

// Eight ASCII bytes with A–Z made a–z: a byte's top bit is set by + 0x3F from 'A' on and by + 0x25
// past 'Z' (no carries: every byte is under 0x80)
inline uint64_t lower8(uint64_t u) {
    uint64_t from = u + 0x3F3F3F3F3F3F3F3Full, past = u + 0x2525252525252525ull;
    return u | (((from & ~past) & kHigh) >> 2);
}

// One text read front to back, a block at a time, at least a whole UTF-8 sequence ahead
class Side {
public:
    explicit Side(const Value& v) : v_(v), size_(v.size()) {}
    bool atEnd() const { return pos_ >= size_; }
    uint64_t position() const { return pos_; }
    // Bytes buffered from the position on, refilled when fewer than 4 are left before the end
    size_t ready() {
        if (pos_ + 4 > bufStart_ + bufLen_ && bufStart_ + bufLen_ < size_) {
            constexpr uint64_t kBlock = 64 * 1024;
            auto want = static_cast<size_t>(std::min<uint64_t>(kBlock, size_ - pos_));
            if (buf_.size() < want) buf_.resize(want);
            bufStart_ = pos_;
            bufLen_ = v_.read(pos_, want, buf_.data());
        }
        return static_cast<size_t>(bufStart_ + bufLen_ - pos_);
    }
    const uint8_t* data() const { return buf_.data() + (pos_ - bufStart_); }
    void advance(uint64_t n) { pos_ += n; }
    // The next character's key, folded; the position moves past it
    uint32_t nextKey() {
        size_t n = ready();
        unicode::Decoded d = unicode::decode(data(), n);
        pos_ += static_cast<uint64_t>(d.len);
        return d.valid ? unicode::fold(d.cp) : kBadByte + d.cp;
    }

private:
    const Value& v_;
    uint64_t pos_ = 0, size_ = 0;
    std::vector<uint8_t> buf_;
    uint64_t bufStart_ = 0;
    size_t bufLen_ = 0;
};

class CompareText : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!started_) {
            fold_ = spec::readParams(ctx.params).ignoreCase;
            started_ = true;
        }
        if (fold_) return foldedStep(ctx, bytes);
        const Value& a = ctx.input(spec::inputs::a);
        const Value& b = ctx.input(spec::inputs::b);
        uint64_t common = std::min(a.size(), b.size());
        uint64_t stop = bytes >= common - pos_ ? common : pos_ + bytes;
        while (pos_ < stop) {
            ctx.checkCancel();
            SpanPin sa = a.span(pos_), sb = b.span(pos_);
            uint64_t n = std::min<uint64_t>(
                {stop - pos_, sa.start() + sa.size() - pos_, sb.start() + sb.size() - pos_});
            int c = std::memcmp(sa.data() + (pos_ - sa.start()), sb.data() + (pos_ - sb.start()),
                                static_cast<size_t>(n));
            if (c != 0) {
                finish(ctx, c < 0 ? -1 : 1);
                return true;
            }
            pos_ += n;
            ctx.progress.set(pos_, common);
        }
        if (pos_ < common) return false;
        finish(ctx, a.size() < b.size() ? -1 : a.size() > b.size() ? 1 : 0);
        return true;
    }

private:
    // Ignore case: the folded code points, side by side, about `bytes` of A a step
    bool foldedStep(OpContext& ctx, uint64_t bytes) {
        if (!sa_) {
            sa_ = std::make_unique<Side>(ctx.input(spec::inputs::a));
            sb_ = std::make_unique<Side>(ctx.input(spec::inputs::b));
        }
        Side& a = *sa_;
        Side& b = *sb_;
        uint64_t size = ctx.input(spec::inputs::a).size();
        uint64_t stop = bytes >= size - a.position() ? UINT64_MAX : a.position() + bytes;
        while (a.position() < stop) {
            ctx.checkCancel();
            if (a.atEnd() || b.atEnd()) {
                finish(ctx, a.atEnd() && b.atEnd() ? 0 : a.atEnd() ? -1 : 1);
                return true;
            }
            size_t na = a.ready(), nb = b.ready();
            const uint8_t* pa = a.data();
            const uint8_t* pb = b.data();
            // While both buffers hold a whole sequence ahead (4 bytes), decode in place
            size_t i = 0, j = 0;
            int order = 0;
            while (i + 4 <= na && j + 4 <= nb) {
                uint8_t x = pa[i], y = pb[j];
                if ((x | y) < 0x80) {
                    // An ASCII run: 8 bytes at a time, folded in a register, then byte by byte
                    size_t lim = std::min(na - i, nb - j), k = 0;
                    while (k + 8 <= lim) {
                        uint64_t u, v;
                        std::memcpy(&u, pa + i + k, 8);
                        std::memcpy(&v, pb + j + k, 8);
                        if ((u | v) & kHigh) break;
                        if (u != v && lower8(u) != lower8(v)) break;
                        k += 8;
                    }
                    while (k < lim && (pa[i + k] | pb[j + k]) < 0x80) {
                        uint8_t lx = kLowerAscii[pa[i + k]], ly = kLowerAscii[pb[j + k]];
                        if (lx != ly) {
                            order = lx < ly ? -1 : 1;
                            break;
                        }
                        ++k;
                    }
                    i += k;
                    j += k;
                    if (order != 0) break;
                    continue;
                }
                // Equal bytes past ASCII skip 16 at a time. The skip ends at a sequence's start:
                // back from a continuation byte (i and j are each at one)
                if (x == y && i + 20 <= na && j + 20 <= nb &&
                    std::memcmp(pa + i, pb + j, 16) == 0) {
                    size_t k = 16;
                    while (k > 1 && (pa[i + k] & 0xC0) == 0x80) --k;
                    i += k;
                    j += k;
                    continue;
                }
                uint32_t kx = keyAt(pa + i, na - i, i), ky = keyAt(pb + j, nb - j, j);
                if (kx != ky) {
                    order = kx < ky ? -1 : 1;
                    break;
                }
            }
            a.advance(i);
            b.advance(j);
            if (order != 0) {
                finish(ctx, order);
                return true;
            }
            if (i == 0 && j == 0) {
                // Near a buffer's or the text's end: one character each, through the refill
                uint32_t x = a.nextKey(), y = b.nextKey();
                if (x != y) {
                    finish(ctx, x < y ? -1 : 1);
                    return true;
                }
            }
            ctx.progress.set(a.position(), size);
        }
        return false;
    }

    // The folded key of the character at p (n >= 4 bytes there); `at` moves past it. Two-byte
    // sequences (Latin, Greek, Cyrillic, Armenian, Hebrew …) fold through a table made once
    uint32_t keyAt(const uint8_t* p, size_t n, size_t& at) {
        uint8_t x = p[0];
        if (x < 0x80) {
            ++at;
            return kLowerAscii[x];
        }
        if (x >= 0xC2 && x <= 0xDF && (p[1] & 0xC0) == 0x80) {
            at += 2;
            return fold2()[((x & 0x1Fu) << 6) | (p[1] & 0x3Fu)];
        }
        unicode::Decoded d = unicode::decode(p, n);
        at += static_cast<size_t>(d.len);
        return d.valid ? unicode::fold(d.cp) : kBadByte + d.cp;
    }

    static const std::vector<uint32_t>& fold2() {
        static const std::vector<uint32_t> t = [] {
            std::vector<uint32_t> v(0x800);
            for (uint32_t c = 0; c < 0x800; ++c) v[c] = unicode::fold(c);
            return v;
        }();
        return t;
    }

    void finish(OpContext& ctx, int order) {
        bool yes = false;
        switch (spec::readParams(ctx.params).operation) {
        case spec::Operation::eq:
            yes = order == 0;
            break;
        case spec::Operation::ne:
            yes = order != 0;
            break;
        case spec::Operation::lt:
            yes = order < 0;
            break;
        case spec::Operation::le:
            yes = order <= 0;
            break;
        case spec::Operation::gt:
            yes = order > 0;
            break;
        case spec::Operation::ge:
            yes = order >= 0;
            break;
        }
        ctx.out(spec::outputs::out).put(yes ? 1 : 0);
    }

    uint64_t pos_ = 0;
    bool started_ = false, fold_ = false;
    std::unique_ptr<Side> sa_, sb_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_compare_compare, CompareText)

// The small checksums of protocols: sums of the bytes, their XOR, the Internet checksum
// (RFC 1071) and Fletcher's, own code, streaming. The value is a chosen unsigned integer of the
// kind's width.
//
// - Fletcher's sums are modulo 2^k - 1 for words of k bits, and are given reduced: a sum of the
//   modulus itself is 0. Some implementations leave it as all ones.
// - A last word that is cut is filled with zero bytes, as RFC 1071 says for an odd byte.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"

#include <algorithm>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_simple_checksum;

// The most words added between two reductions: with words of 32 bits the second sum stays under
// 2^32 + 2^12 * 2^32 + 2^32 * 2^24 / 2, inside 64 bits
constexpr size_t kWords = 4096;

class Checksum : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        p_ = spec::readParams(ctx.params);
        big_ = p_.order == spec::Order::big;
        switch (p_.kind) {
        case spec::Kind::sum8:
        case spec::Kind::xor8:
            width_ = 8;
            break;
        case spec::Kind::sum16:
            width_ = 16;
            break;
        case spec::Kind::sum32:
            width_ = 32;
            break;
        case spec::Kind::internet:
            width_ = 16;
            word_ = 2;
            big_ = true;
            break;
        case spec::Kind::fletcher16:
            width_ = 16;
            break;
        case spec::Kind::fletcher32:
            width_ = 32;
            word_ = 2;
            break;
        case spec::Kind::fletcher64:
            width_ = 64;
            word_ = 4;
            break;
        }
        modulus_ = (uint64_t{1} << (8 * word_)) - 1;
    }

    void push(OpContext&, ByteSpan piece) override {
        const uint8_t* p = piece.data;
        const uint8_t* end = p + piece.size;
        switch (p_.kind) {
        case spec::Kind::sum8:
        case spec::Kind::sum16:
        case spec::Kind::sum32:
            for (; p != end; ++p) a_ += *p;
            return;
        case spec::Kind::xor8:
            for (; p != end; ++p) a_ ^= *p;
            return;
        default:
            break;
        }
        // A word cut by the piece before
        while (held_ && p != end) take(*p++);
        size_t words = static_cast<size_t>(end - p) / word_;
        while (words) {
            size_t n = std::min(words, kWords);
            words -= n;
            for (; n; --n, p += word_) add(wordAt(p));
            reduce();
        }
        while (p != end) take(*p++);
    }

    void end(OpContext& ctx) override {
        while (held_) take(0);
        uint64_t v = a_;
        switch (p_.kind) {
        case spec::Kind::sum8:
        case spec::Kind::sum16:
        case spec::Kind::sum32:
            if (p_.complement == spec::Complement::ones) v = ~v;
            if (p_.complement == spec::Complement::twos) v = 0 - v;
            break;
        case spec::Kind::xor8:
            break;
        case spec::Kind::internet:
            // One's complement has two zeros. The sum of words that aren't all zero is never
            // +0 in it, so a sum reduced to 0 is FFFF there, and its complement 0
            v = v == 0 && any_ ? 0 : ~v;
            break;
        default:
            v = b_ << (width_ / 2) | a_;
        }
        uint8_t le[8];
        for (unsigned i = 0; i < 8; ++i) le[i] = static_cast<uint8_t>(v >> (8 * i));
        auto out = number::integerAt(le, width_, false, true);
        ctx.out(spec::outputs::out).write(out.data(), out.size());
    }

private:
    uint64_t wordAt(const uint8_t* p) const {
        uint64_t w = 0;
        for (size_t i = 0; i < word_; ++i) w |= uint64_t{p[big_ ? word_ - 1 - i : i]} << (8 * i);
        return w;
    }
    void add(uint64_t word) {
        a_ += word;
        b_ += a_;
    }
    void reduce() {
        any_ = any_ || a_;
        a_ %= modulus_;
        b_ %= modulus_;
    }
    void take(uint8_t byte) {
        cut_[held_++ % sizeof cut_] = byte; // a word is as long as cut_ at most
        if (held_ < word_) return;
        add(wordAt(cut_));
        reduce();
        held_ = 0;
    }

    spec::Params p_;
    unsigned width_ = 8;
    size_t word_ = 1, held_ = 0;
    bool big_ = false, any_ = false;
    uint64_t modulus_ = 0xFF, a_ = 0, b_ = 0;
    uint8_t cut_[4] = {};
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_simple_checksum, Checksum)

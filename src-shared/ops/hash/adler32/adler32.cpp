// Adler-32 (RFC 1950 section 8.2), own code, streaming: two sums modulo 65521, the modulo taken
// once per 5552 bytes (the most that can't overflow 32 bits, zlib's NMAX). The value is an unsigned
// 32-bit integer number value, (s2 << 16) | s1.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"

#include <algorithm>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_adler32_checksum;

constexpr uint32_t kMod = 65521;
constexpr size_t kMax = 5552;

class Adler32 : public StreamingOp {
public:
    void begin(OpContext&) override { a_ = 1, b_ = 0; }
    void push(OpContext&, ByteSpan piece) override {
        const uint8_t* p = piece.data;
        size_t n = piece.size;
        while (n) {
            size_t k = std::min(n, kMax);
            n -= k;
            for (; k; --k) {
                a_ += *p++;
                b_ += a_;
            }
            a_ %= kMod;
            b_ %= kMod;
        }
    }
    void end(OpContext& ctx) override {
        uint32_t v = (b_ << 16) | a_;
        uint8_t le[4] = {uint8_t(v), uint8_t(v >> 8), uint8_t(v >> 16), uint8_t(v >> 24)};
        auto out = number::integerAt(le, 32, false, true);
        ctx.out(spec::outputs::out).write(out.data(), out.size());
    }

private:
    uint32_t a_ = 1, b_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_adler32_checksum, Adler32)

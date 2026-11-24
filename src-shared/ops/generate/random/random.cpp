// Random: xoshiro256** 1.0 (Blackman and Vigna, "Scrambled linear pseudorandom number
// generators", ACM TOMS 2021), its 256-bit state filled from the seed with SplitMix64, as its
// authors suggest for a 64-bit seed; each 64-bit output is 8 bytes, little-endian, and the last
// is cut at the size. Written from the algorithms; the vectors are their reference code's
// outputs. Not cryptographic: for test data and noise, never for keys.
//
// A whole op with no input, in steps (WholeOp::step) of about the step's budget. Seeded: its
// bytes are a function of its parameters alone (no clock, no system randomness). Not seekable: the
// output at offset X needs the generator stepped X / 8 times.
#include "bm_ops_gen.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::generate_random_bytes;

uint64_t rotl(uint64_t x, int k) {
    return (x << k) | (x >> (64 - k));
}

class Random : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!started_) {
            auto p = spec::readParams(ctx.params);
            size_ = static_cast<uint64_t>(p.size);
            // SplitMix64 from the seed, four outputs
            uint64_t x = static_cast<uint64_t>(p.seed);
            for (auto& word : s_) {
                x += 0x9e3779b97f4a7c15ull;
                uint64_t z = x;
                z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ull;
                z = (z ^ (z >> 27)) * 0x94d049bb133111ebull;
                word = z ^ (z >> 31);
            }
            started_ = true;
        }
        SinkWriter w(ctx.out(spec::outputs::out));
        uint64_t stop = size_ - done_ > bytes ? done_ + bytes : size_;
        while (done_ < stop) {
            if ((done_ & ((1u << 20) - 1)) == 0) {
                ctx.checkCancel();
                ctx.progress.set(done_, size_);
            }
            uint64_t v = next();
            for (int k = 0; k < 8 && done_ < size_; ++k, ++done_, v >>= 8) {
                w.put(static_cast<uint8_t>(v));
            }
        }
        w.flush();
        return done_ == size_;
    }

private:
    uint64_t next() {
        uint64_t result = rotl(s_[1] * 5, 7) * 9;
        uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = rotl(s_[3], 45);
        return result;
    }

    bool started_ = false;
    uint64_t s_[4]{};
    uint64_t size_ = 0, done_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(generate_random_bytes, Random)

// Entropy (task 140; ENGINE.md, "Entropy and byte frequency"): Shannon entropy in bits per byte of
// the whole value, and of each block of Block size bytes (the last one as long as it is), as a
// list of numbers. Streaming: each block's counts are kept while it fills, then its entropy goes
// to the list and its counts to the whole's. The logarithm is core/entropy.h's, the same bits on
// every platform.
#include "bm_ops_gen.h"
#include "core/entropy.h"
#include "core/number.h"
#include "engine/list.h"
#include "engine/op.h"

#include <algorithm>
#include <cstring>
#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::analyse_bytes_entropy;

class Entropy : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        block_ = static_cast<uint64_t>(p.blockSize);
        list_ = std::make_unique<list::Builder>(ctx.store(), ctx.out(spec::outputs::blocks),
                                                ValueType::Number);
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        const uint8_t* d = piece.data;
        size_t n = piece.size;
        while (n) {
            size_t take = static_cast<size_t>(std::min<uint64_t>(n, block_ - inBlock_));
            count(d, take);
            inBlock_ += take;
            d += take;
            n -= take;
            if (inBlock_ == block_) flush(ctx);
        }
    }

    void end(OpContext& ctx) override {
        if (inBlock_) flush(ctx);
        list_->finish();
        auto v = number::writeFloat(entropy::bits(total_, all_));
        ctx.out(spec::outputs::entropy).write(v.data(), v.size());
    }

private:
    // Four tables, so neighbouring equal bytes don't wait on one counter (a block is at most
    // 16 MiB: 32 bits hold its counts)
    void count(const uint8_t* d, size_t n) {
        size_t i = 0;
        for (; i + 4 <= n; i += 4) {
            ++c_[0][d[i]];
            ++c_[1][d[i + 1]];
            ++c_[2][d[i + 2]];
            ++c_[3][d[i + 3]];
        }
        for (; i < n; ++i) ++c_[0][d[i]];
    }

    // The block so far: its entropy into the list, its counts into the whole's
    void flush(OpContext& ctx) {
        uint64_t counts[256];
        for (int b = 0; b < 256; ++b) {
            counts[b] = uint64_t{c_[0][b]} + c_[1][b] + c_[2][b] + c_[3][b];
            total_[b] += counts[b];
        }
        all_ += inBlock_;
        std::memset(c_, 0, sizeof c_);
        auto v = number::writeFloat(entropy::bits(counts, inBlock_));
        ChunkSink& out = ctx.out(spec::outputs::blocks);
        out.write(v.data(), v.size());
        list_->add(written_, v.size());
        written_ += v.size();
        inBlock_ = 0;
    }

    uint64_t block_ = 4096, inBlock_ = 0, all_ = 0, written_ = 0;
    uint32_t c_[4][256] = {};
    uint64_t total_[256] = {};
    std::unique_ptr<list::Builder> list_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(analyse_bytes_entropy, Entropy)

// Byte frequency (task 140; ENGINE.md, "Entropy and byte frequency"): how many bytes of each
// value, a list of 256 numbers (0x00's count first). Streaming; an empty input gives 256 zeros.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"
#include "record/record.h"

#include <cstring>
#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::analyse_bytes_frequency;

class ByteFrequency : public StreamingOp {
public:
    void begin(OpContext& ctx) override { (void)ctx; }

    void push(OpContext& ctx, ByteSpan piece) override {
        (void)ctx;
        // Four tables, so neighbouring equal bytes don't wait on one counter; a piece is at most
        // a chunk, so 32 bits hold its counts, folded into the totals after it
        uint32_t c[4][256] = {};
        const uint8_t* d = piece.data;
        size_t n = piece.size, i = 0;
        for (; i + 4 <= n; i += 4) {
            ++c[0][d[i]];
            ++c[1][d[i + 1]];
            ++c[2][d[i + 2]];
            ++c[3][d[i + 3]];
        }
        for (; i < n; ++i) ++c[0][d[i]];
        for (int b = 0; b < 256; ++b) total_[b] += uint64_t{c[0][b]} + c[1][b] + c[2][b] + c[3][b];
    }

    void end(OpContext& ctx) override {
        ChunkSink& out = ctx.out(spec::outputs::counts);
        list::Builder list(ctx.store(), out, ValueType::Number);
        uint64_t at = 0;
        for (int b = 0; b < 256; ++b) {
            auto v = record::numberValue(std::to_string(total_[b])).value;
            out.write(v.data(), v.size());
            list.add(at, v.size());
            at += v.size();
        }
        list.finish();
    }

private:
    uint64_t total_[256] = {};
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(analyse_bytes_frequency, ByteFrequency)

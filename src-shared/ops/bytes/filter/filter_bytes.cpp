// Filter bytes: removes a class of bytes, or keeps only that class, byte by byte.
// - White space: C's isspace in the "C" locale: 20, 09, 0A, 0B, 0C, 0D;
// - Null bytes: 00;
// - Controls: ASCII's control bytes, 00 to 1F and 7F;
// - Non-ASCII: 80 to FF;
// - These bytes: the set given as the Bytes parameter (empty: Remove keeps everything, Keep only
//   keeps nothing).
// No encoding is read: a byte is in the class or it isn't, whatever comes before it. The vectors
// are made by scripts/bitsmixer/filter-ansi-ip-mime-oracle.py.
//
// Streaming, with no state between pieces: a run of kept bytes is written as one span. Not
// seekable (the output's offsets depend on the bytes removed before them).
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <array>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bytes_filter_filter;

class FilterBytes : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        std::array<bool, 256> in{};
        for (int c = 0; c < 256; ++c) {
            switch (p.what) {
            case spec::What::whiteSpace:
                in[c] = c == ' ' || (c >= 0x09 && c <= 0x0D);
                break;
            case spec::What::nul:
                in[c] = c == 0;
                break;
            case spec::What::controls:
                in[c] = c < 0x20 || c == 0x7F;
                break;
            case spec::What::nonAscii:
                in[c] = c >= 0x80;
                break;
            case spec::What::these:
                break;
            }
        }
        if (p.what == spec::What::these)
            for (uint8_t b : p.bytes) in[b] = true;
        bool keepClass = p.mode == spec::Mode::keep;
        for (int c = 0; c < 256; ++c) keep_[c] = in[c] == keepClass;
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        SinkWriter w(out);
        size_t i = 0;
        while (i < piece.size) {
            size_t from = i;
            while (i < piece.size && keep_[piece.data[i]]) ++i;
            if (i > from) w.write(piece.data + from, i - from);
            while (i < piece.size && !keep_[piece.data[i]]) ++i;
        }
        w.flush();
    }

    void end(OpContext&) override {}

private:
    std::array<bool, 256> keep_{};
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_filter_filter, FilterBytes)

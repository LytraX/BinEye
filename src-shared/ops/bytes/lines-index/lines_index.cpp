// The text monitor's line index (UI.md, "The text monitor's line index"; text/line_index.h): the
// newlines in each 64 KiB block of its input, a u32 LE per block. Internal: the page adds it for a
// text monitor, it isn't in the picker. Made, no standard: LF in the value's encoding.
//
// Encoding (wired from a Detect encoding, the Diff monitor's): a UTF-16 or UTF-32 encoding gives
// its unit, any other the byte, whatever Newline says; empty, Newline's.
//
// Streaming and seekable: output bytes [4b, 4b + 4) are block b, input [65536b, 65536b + 65536),
// so a window of counts starts at its first block's input.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/encodings.h"
#include "text/line_index.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bytes_lines_index;

class LinesIndex : public StreamingOp {
public:
    void begin(OpContext& ctx) override { beginAt(ctx, 0); }

    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        (void)ctx;
        return SeekPoint{outputOffset / 4 * text::kLineBlock, outputOffset % 4};
    }

    void beginAt(OpContext& ctx, uint64_t inputOffset) override {
        (void)inputOffset; // a block boundary: nothing carries over
        auto p = spec::readParams(ctx.params);
        text::LineUnit u = text::LineUnit::Byte;
        switch (p.unit) {
        case spec::Unit::byte:
            u = text::LineUnit::Byte;
            break;
        case spec::Unit::utf16le:
            u = text::LineUnit::Utf16le;
            break;
        case spec::Unit::utf16be:
            u = text::LineUnit::Utf16be;
            break;
        case spec::Unit::utf32le:
            u = text::LineUnit::Utf32le;
            break;
        case spec::Unit::utf32be:
            u = text::LineUnit::Utf32be;
            break;
        }
        if (!p.encoding.empty()) {
            const text::Encoding* e = text::findEncoding(p.encoding);
            const text::Kind k = e ? e->kind : text::Kind::Utf8;
            u = k == text::Kind::Utf16le   ? text::LineUnit::Utf16le
                : k == text::Kind::Utf16be ? text::LineUnit::Utf16be
                : k == text::Kind::Utf32le ? text::LineUnit::Utf32le
                : k == text::Kind::Utf32be ? text::LineUnit::Utf32be
                                           : text::LineUnit::Byte;
        }
        counter_ = text::LineCounter(u);
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        counter_.push(piece.data, piece.size, [&](uint32_t c) { put(w, c); });
        w.flush();
    }

    void end(OpContext& ctx) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        counter_.end([&](uint32_t c) { put(w, c); });
        w.flush();
    }

private:
    static void put(SinkWriter& w, uint32_t c) {
        for (int i = 0; i < 4; ++i) w.put(static_cast<uint8_t>(c >> (8 * i)));
    }

    text::LineCounter counter_{text::LineUnit::Byte};
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_lines_index, LinesIndex)

// To Charcode: each character's code point as a number in base 2, 8, 10 or 16, the numbers joined
// by a delimiter. With no delimiter each number is padded with zeros to the width of U+10FFFF in
// that base (21, 7, 7 or 6 digits), so the codes can be read back one width at a time. Hex is
// lower case, with no prefix. The input is read as UTF-8; bytes that aren't are refused at their
// first byte.
//
// Streaming: a character cut between pieces waits in the UTF-8 reader. Not seekable: an output
// offset depends on the characters before it.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/utf8_reader.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_charcode_encode;

class CharcodeEncode : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        switch (p.base) {
        case spec::Base::bin:
            base_ = 2;
            width_ = 21;
            break;
        case spec::Base::oct:
            base_ = 8;
            width_ = 7;
            break;
        case spec::Base::dec:
            base_ = 10;
            width_ = 7;
            break;
        case spec::Base::hex:
            base_ = 16;
            width_ = 6;
            break;
        }
        switch (p.delimiter) {
        case spec::Delimiter::space:
            delim_ = ' ';
            break;
        case spec::Delimiter::comma:
            delim_ = ',';
            break;
        case spec::Delimiter::semicolon:
            delim_ = ';';
            break;
        case spec::Delimiter::lineBreak:
            delim_ = '\n';
            break;
        case spec::Delimiter::none:
            delim_ = 0;
            break;
        }
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i, ++offset_) {
            auto s = utf8_.push(piece.data[i], offset_);
            if (s == text::Utf8Reader::Step::Bad) badUtf8(utf8_.start());
            if (s != text::Utf8Reader::Step::Char) continue;
            if (delim_ && !first_) w.put(static_cast<uint8_t>(delim_));
            first_ = false;
            write(w, utf8_.cp());
        }
        w.flush();
    }

    void end(OpContext& ctx) override {
        (void)ctx;
        if (utf8_.pending()) badUtf8(utf8_.start());
    }

private:
    [[noreturn]] static void badUtf8(uint64_t at) {
        throw InputError(spec::errors::badUtf8, {{"offset", std::to_string(at)}});
    }

    void write(SinkWriter& w, uint32_t cp) const {
        static const char* digits = "0123456789abcdef";
        uint8_t buf[24];
        int n = 0;
        do {
            buf[n++] = static_cast<uint8_t>(digits[cp % base_]);
            cp /= base_;
        } while (cp);
        if (!delim_) {
            while (n < width_) buf[n++] = '0';
        }
        while (n) w.put(buf[--n]);
    }

    text::Utf8Reader utf8_;
    uint32_t base_ = 10;
    int width_ = 7;
    char delim_ = ' ';
    bool first_ = true;
    uint64_t offset_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_charcode_encode, CharcodeEncode)

// Encode text: BitsMixer's text (UTF-8, bitsmixer-nodes.md 1.1) to bytes in an encoding, written
// from the WHATWG Encoding Standard's encoders (UTF-8, UTF-16 as its decoders' inverse, the
// single-byte indexes' "index pointer": the first byte for a code point) and the Unicode
// Standard's UTF-32 (3.9, D90). The codec and the tables are the engine's (text/).
//
// Streaming: the text's UTF-8 is read with the engine's UTF-8 decoder, so a character split
// between pieces waits for its last byte. A text is valid UTF-8 by its type; bytes that aren't
// (the decoder's error units) are read as U+FFFD, as WHATWG's UTF-8 decode does.
// - unencodable: error stops at the first character the encoding has no byte for, with the
//   character, its code point and its offset in the text; replace writes ? (0x3F); escape writes
//   &#N; with N in decimal, WHATWG's "html" error mode (what browsers write in a form), which
//   holds every code point and every HTML and XML reader reads back.
// - bom: the UTF encodings' U+FEFF first; the others have none.
// - The CJK encoders are WHATWG's (task 135), through text::Encoder: ISO-2022-JP writes its escape
//   sequences as it switches, and ESC ( B at the end when it isn't in ASCII. Its 0E, 0F and 1B are
//   errors (the standard's guard against escape injection): escape writes &#65533; for them, as
//   WHATWG's encoder reports U+FFFD; error names the character.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/codec.h"

#include <cstdio>
#include <optional>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_encoding_encode;

class EncodeText : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        p_ = spec::readParams(ctx.params);
        e_ = text::findEncoding(p_.encoding); // the engine checked the id
        encoder_.emplace(*e_);
        reader_ = text::Decoder(*text::findEncoding("utf-8"));
        bomDone_ = false;
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        bom(w);
        Sink sink{this, &w};
        reader_.push(piece.data, piece.size, sink);
        w.flush();
    }

    void end(OpContext& ctx) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        bom(w);
        Sink sink{this, &w};
        reader_.end(sink);
        uint8_t b[4];
        w.write(b, encoder_->finish(b));
        w.flush();
    }

private:
    struct Sink {
        EncodeText* op;
        SinkWriter* w;
        // The reader has taken the character's last byte: it started its UTF-8 length before
        void codePoint(uint32_t cp) {
            uint8_t u[4];
            op->put(*w, cp, op->reader_.offset() - text::utf8Of(cp, u));
        }
        void invalid(const uint8_t*, size_t, uint64_t start) { op->put(*w, 0xFFFD, start); }
    };

    void bom(SinkWriter& w) {
        if (bomDone_) return;
        bomDone_ = true;
        if (!p_.bom || !text::isUtf(*e_)) return;
        uint8_t b[4];
        w.write(b, text::encodeCodePoint(*e_, 0xFEFF, b));
    }

    // `start` is the character's offset in the text
    void put(SinkWriter& w, uint32_t cp, uint64_t start) {
        uint8_t b[8];
        bool ok = true;
        uint32_t reported = cp;
        size_t n = encoder_->encode(cp, b, ok, reported);
        w.write(b, n);
        if (ok) return;
        switch (p_.unencodable) {
        case spec::Unencodable::replace:
            w.put('?');
            break;
        case spec::Unencodable::escape: {
            char ref[16];
            int k = std::snprintf(ref, sizeof ref, "&#%u;", static_cast<unsigned>(reported));
            w.write(reinterpret_cast<const uint8_t*>(ref), static_cast<size_t>(k));
            break;
        }
        case spec::Unencodable::error: {
            w.flush();
            uint8_t u[4];
            size_t len = text::utf8Of(cp, u);
            char hex[12];
            std::snprintf(hex, sizeof hex, "U+%04X", static_cast<unsigned>(cp));
            throw InputError(spec::errors::unencodable,
                             {{"encoding", e_->name},
                              {"char", std::string(reinterpret_cast<const char*>(u), len)},
                              {"codePoint", hex},
                              {"offset", std::to_string(start)}});
        }
        }
    }

    spec::Params p_;
    const text::Encoding* e_ = nullptr;
    std::optional<text::Encoder> encoder_;
    text::Decoder reader_{*text::findEncoding("utf-8")};
    bool bomDone_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_encoding_encode, EncodeText)

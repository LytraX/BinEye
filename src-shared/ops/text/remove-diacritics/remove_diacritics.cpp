// Remove Diacritics: the text's canonical decomposition (NFD), every nonspacing mark (general
// category Mn) dropped, then the canonical composition (NFC), by unicode::Normalizer. A letter
// that doesn't decompose (ø, ł, ß) stays as it is: nothing is transliterated. Spacing marks (Mc)
// and enclosing marks (Me) are kept, and with Keep the Greek dialytika so is a U+0308 on a Greek
// letter. The input is read as UTF-8; bytes that aren't are refused at their first byte.
//
// Streaming: a character cut between pieces waits in the UTF-8 reader, and the code points from
// the last boundary on wait in the normaliser, so the output never depends on where the pieces
// were cut. Not seekable.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/unicode.h"
#include "text/utf8_reader.h"

#include <optional>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_unicode_remove_diacritics;

// Code points normalised at once when a piece holds more: the output of a long piece goes out as
// it is read, and what waits stays small
constexpr size_t kStep = 64 * 1024;

class RemoveDiacritics : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        nz_.emplace(unicode::Form::NFC, true, spec::readParams(ctx.params).keepDialytika);
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        for (size_t i = 0; i < piece.size; ++i, ++offset_) {
            auto s = utf8_.push(piece.data[i], offset_);
            if (s == text::Utf8Reader::Step::Bad) badUtf8(utf8_.start());
            if (s != text::Utf8Reader::Step::Char) continue;
            nz_->push(utf8_.cp());
            if (nz_->pending() >= kStep) emit(ctx, false);
        }
        emit(ctx, false);
    }

    void end(OpContext& ctx) override {
        if (utf8_.pending()) badUtf8(utf8_.start());
        emit(ctx, true);
    }

private:
    [[noreturn]] static void badUtf8(uint64_t at) {
        throw InputError(spec::errors::badUtf8, {{"offset", std::to_string(at)}});
    }

    void emit(OpContext& ctx, bool last) {
        out_.clear();
        nz_->take(out_, last);
        if (out_.empty()) return;
        SinkWriter w(ctx.out(spec::outputs::out));
        uint8_t b[4];
        for (uint32_t cp : out_) {
            int n = unicode::encode(cp, b);
            for (int k = 0; k < n; ++k) w.put(b[k]);
        }
        w.flush();
    }

    std::optional<unicode::Normalizer> nz_;
    text::Utf8Reader utf8_;
    std::vector<uint32_t> out_;
    uint64_t offset_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_unicode_remove_diacritics, RemoveDiacritics)

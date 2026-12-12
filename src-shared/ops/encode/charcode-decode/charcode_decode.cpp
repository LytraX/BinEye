// From Charcode: numbers in base 2, 8, 10 or 16, each a code point, written as UTF-8. Read with
// the delimiter To Charcode writes:
// - Space: any run of white space (space, tab, CR, LF, FF, VT) between two codes, and at either
//   end;
// - Comma, Semicolon: that character between two codes, with white space allowed around a code;
// - Line break: LF between two codes (CRLF too: CR is white space), white space allowed around a
//   code;
// - None: codes of a fixed width, U+10FFFF's in the base (21, 7, 7 or 6 digits), nothing between.
// A code is read with its leading zeros, as many as written; its value stops counting once it's
// past U+10FFFF, so no number width limits it. Hex digits are read in either case.
//
// Refused at its place (the byte offset): a character that isn't a digit of the base, or isn't a
// delimiter or white space where one may be; a code past U+10FFFF or a surrogate (U+D800 to
// U+DFFF), at its first digit; an empty code (a delimiter with no code before it, or a Comma or
// Semicolon at the end), at the delimiter or the end; two codes with no delimiter between them, at
// the second; with None, a last code cut short, at its first digit.
// White space at the very end (spaces, tabs, line breaks), as pasted text often has, is ignored
// with every delimiter: a refusal a white-space byte would cause (with None, or a second line
// break) waits until something other than white space follows it.
//
// Streaming: a code's value, where it began, and a refusal waiting on white space cross pieces.
// Not seekable.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/codec.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_charcode_decode;

constexpr uint32_t kMax = 0x10FFFF;

int digitOf(uint8_t c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return 99;
}

bool whiteSpace(uint8_t c) {
    return c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\f' || c == '\v';
}

class CharcodeDecode : public StreamingOp {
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
        delim_ = p.delimiter;
        switch (delim_) {
        case spec::Delimiter::comma:
            sep_ = ',';
            break;
        case spec::Delimiter::semicolon:
            sep_ = ';';
            break;
        case spec::Delimiter::lineBreak:
            sep_ = '\n';
            break;
        default:
            sep_ = 0;
            break;
        }
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i, ++offset_) {
            uint8_t c = piece.data[i];
            if (waiting_ != Waiting::none) {
                if (whiteSpace(c)) continue;
                refuseWaiting();
            }
            int d = digitOf(c);
            if (d < static_cast<int>(base_)) {
                if (!inCode_) {
                    // With no delimiter a code ends at its width, and the next begins there
                    if (fieldHasCode_ && delim_ != spec::Delimiter::none) {
                        throw InputError(spec::errors::noDelimiter,
                                         {{"offset", std::to_string(offset_)}});
                    }
                    startCode();
                }
                add(static_cast<uint32_t>(d));
                if (delim_ == spec::Delimiter::none && count_ == width_) endCode(w);
                continue;
            }
            if (delim_ != spec::Delimiter::none) {
                if (sep_ && c == sep_) {
                    if (inCode_) endCode(w);
                    if (!fieldHasCode_) {
                        // A line break: refused only if more than white space follows
                        if (whiteSpace(c)) {
                            wait(Waiting::emptyCode);
                            continue;
                        }
                        emptyCode(offset_);
                    }
                    fieldHasCode_ = false;
                    sawDelimiter_ = true;
                    continue;
                }
                if (whiteSpace(c)) {
                    if (inCode_) endCode(w);
                    // Space: every run of white space is a delimiter
                    if (!sep_) fieldHasCode_ = false;
                    continue;
                }
            }
            if (whiteSpace(c)) {
                wait(Waiting::badDigit);
                continue;
            }
            badDigit(offset_);
        }
        w.flush();
    }

    void end(OpContext& ctx) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        if (inCode_) {
            if (delim_ == spec::Delimiter::none) {
                throw InputError(spec::errors::cutShort, {{"offset", std::to_string(codeAt_)},
                                                          {"width", std::to_string(width_)}});
            }
            endCode(w);
        }
        // A Comma or Semicolon at the end has no code after it; a last line break is the
        // text's end
        if (sep_ && sep_ != '\n' && sawDelimiter_ && !fieldHasCode_) emptyCode(offset_);
        w.flush();
    }

private:
    enum class Waiting : uint8_t { none, badDigit, emptyCode };

    void wait(Waiting why) {
        waiting_ = why;
        waitingAt_ = offset_;
    }

    [[noreturn]] void refuseWaiting() const {
        if (waiting_ == Waiting::emptyCode) emptyCode(waitingAt_);
        badDigit(waitingAt_);
    }

    [[noreturn]] void badDigit(uint64_t at) const {
        throw InputError(spec::errors::badDigit,
                         {{"offset", std::to_string(at)}, {"base", std::to_string(base_)}});
    }

    [[noreturn]] static void emptyCode(uint64_t at) {
        throw InputError(spec::errors::emptyCode, {{"offset", std::to_string(at)}});
    }

    void startCode() {
        inCode_ = true;
        fieldHasCode_ = true;
        codeAt_ = offset_;
        value_ = 0;
        count_ = 0;
        over_ = false;
    }

    void add(uint32_t d) {
        ++count_;
        if (over_) return;
        value_ = value_ * base_ + d;
        if (value_ > kMax) over_ = true;
    }

    void endCode(SinkWriter& w) {
        inCode_ = false;
        if (over_) throw InputError(spec::errors::pastMax, {{"offset", std::to_string(codeAt_)}});
        if (value_ >= 0xD800 && value_ <= 0xDFFF) {
            throw InputError(spec::errors::surrogate, {{"offset", std::to_string(codeAt_)}});
        }
        uint8_t buf[4];
        w.write(buf, text::utf8Of(value_, buf));
    }

    uint32_t base_ = 10;
    int width_ = 7;
    spec::Delimiter delim_ = spec::Delimiter::space;
    uint8_t sep_ = 0;
    bool inCode_ = false;
    // The field since the last delimiter holds a code (for Space, the code since white space)
    bool fieldHasCode_ = false;
    bool sawDelimiter_ = false;
    bool over_ = false;
    uint32_t value_ = 0;
    int count_ = 0;
    // A refusal at white space, made only if something other than white space follows
    Waiting waiting_ = Waiting::none;
    uint64_t codeAt_ = 0, offset_ = 0, waitingAt_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_charcode_decode, CharcodeDecode)

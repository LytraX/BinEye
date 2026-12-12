#pragma once
// A strict UTF-8 reader fed one byte at a time, for ops that take text as bytes in pieces cut
// anywhere: the state crosses pieces. Its rules are the Encoding Standard's UTF-8 decoder
// (WHATWG, section 9.1.1): an overlong form, a surrogate, a code past U+10FFFF, a lone
// continuation byte and a sequence cut short are each an error at the sequence's first byte.
#include <cstdint>

namespace bineye::text {

class Utf8Reader {
public:
    enum class Step : uint8_t { More, Char, Bad };

    // Reads the byte at `offset`. Char: `cp()` is a whole code point; Bad: the bytes from
    // `start()` aren't UTF-8; More: a sequence goes on
    Step push(uint8_t b, uint64_t offset) {
        if (need_ == 0) {
            start_ = offset;
            if (b < 0x80) {
                cp_ = b;
                return Step::Char;
            }
            lower_ = 0x80;
            upper_ = 0xBF;
            if (b >= 0xC2 && b <= 0xDF) {
                need_ = 1;
                cp_ = b & 0x1Fu;
            } else if (b >= 0xE0 && b <= 0xEF) {
                if (b == 0xE0) lower_ = 0xA0;
                if (b == 0xED) upper_ = 0x9F;
                need_ = 2;
                cp_ = b & 0x0Fu;
            } else if (b >= 0xF0 && b <= 0xF4) {
                if (b == 0xF0) lower_ = 0x90;
                if (b == 0xF4) upper_ = 0x8F;
                need_ = 3;
                cp_ = b & 0x07u;
            } else {
                return Step::Bad;
            }
            return Step::More;
        }
        if (b < lower_ || b > upper_) {
            need_ = 0;
            return Step::Bad;
        }
        lower_ = 0x80;
        upper_ = 0xBF;
        cp_ = cp_ << 6 | (b & 0x3Fu);
        return --need_ == 0 ? Step::Char : Step::More;
    }

    // A sequence begun and not ended: at the end of the input, an error at `start()`
    bool pending() const { return need_ != 0; }
    uint32_t cp() const { return cp_; }
    // The offset of the last sequence's first byte
    uint64_t start() const { return start_; }

private:
    uint32_t cp_ = 0;
    int need_ = 0;
    uint8_t lower_ = 0x80, upper_ = 0xBF;
    uint64_t start_ = 0;
};

} // namespace bineye::text

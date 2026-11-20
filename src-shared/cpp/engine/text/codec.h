#pragma once
// Streaming codecs for the encodings of text/encodings.h, any piece boundaries (ENGINE.md, "Text
// encodings").
//
// - Decoder: bytes in, code points out. Its error units are WHATWG's (the Encoding Standard's
//   decoders): UTF-8's maximal subparts (one unit per byte sequence that can't start or continue a
//   character), UTF-16's lone surrogates (2 bytes) and an odd last byte, a single-byte encoding's
//   undefined byte. UTF-32 (not in WHATWG): a 4-byte unit past U+10FFFF or a surrogate, and 1 to
//   3 bytes left at the end, as Python's codecs read it. The sink gets each unit's bytes (for
//   "escape") and its offset in the input.
// - encodeCodePoint: a code point's bytes in an encoding, or 0 when it can't hold it.
// - appendUtf8: a code point as UTF-8, the `text` type's form.
//
// The sink is a template parameter: a decoder sends one call per character, so it stays inline.
#include "text/encodings.h"

#include <cstddef>
#include <cstdint>

namespace bm::text {

// A code point as UTF-8 into out (4 bytes free); the bytes written
inline size_t utf8Of(uint32_t cp, uint8_t* out) {
    if (cp < 0x80) {
        out[0] = static_cast<uint8_t>(cp);
        return 1;
    }
    if (cp < 0x800) {
        out[0] = static_cast<uint8_t>(0xC0 | (cp >> 6));
        out[1] = static_cast<uint8_t>(0x80 | (cp & 0x3F));
        return 2;
    }
    if (cp < 0x10000) {
        out[0] = static_cast<uint8_t>(0xE0 | (cp >> 12));
        out[1] = static_cast<uint8_t>(0x80 | ((cp >> 6) & 0x3F));
        out[2] = static_cast<uint8_t>(0x80 | (cp & 0x3F));
        return 3;
    }
    out[0] = static_cast<uint8_t>(0xF0 | (cp >> 18));
    out[1] = static_cast<uint8_t>(0x80 | ((cp >> 12) & 0x3F));
    out[2] = static_cast<uint8_t>(0x80 | ((cp >> 6) & 0x3F));
    out[3] = static_cast<uint8_t>(0x80 | (cp & 0x3F));
    return 4;
}

// A code point in the encoding into out (4 bytes free); 0 when the encoding can't hold it
inline size_t encodeCodePoint(const Encoding& e, uint32_t cp, uint8_t* out) {
    switch (e.kind) {
    case Kind::Utf8:
        return utf8Of(cp, out);
    case Kind::Utf16le:
    case Kind::Utf16be: {
        bool le = e.kind == Kind::Utf16le;
        auto unit = [&](uint16_t u, uint8_t* o) {
            o[le ? 0 : 1] = static_cast<uint8_t>(u & 0xFF);
            o[le ? 1 : 0] = static_cast<uint8_t>(u >> 8);
        };
        if (cp < 0x10000) {
            unit(static_cast<uint16_t>(cp), out);
            return 2;
        }
        uint32_t v = cp - 0x10000;
        unit(static_cast<uint16_t>(0xD800 + (v >> 10)), out);
        unit(static_cast<uint16_t>(0xDC00 + (v & 0x3FF)), out + 2);
        return 4;
    }
    case Kind::Utf32le:
    case Kind::Utf32be:
        for (int i = 0; i < 4; ++i) {
            int shift = e.kind == Kind::Utf32le ? 8 * i : 8 * (3 - i);
            out[i] = static_cast<uint8_t>((cp >> shift) & 0xFF);
        }
        return 4;
    case Kind::SingleByte: {
        if (cp < 0x80) {
            out[0] = static_cast<uint8_t>(cp);
            return 1;
        }
        int b = singleByteOf(e, cp);
        if (b < 0) return 0;
        out[0] = static_cast<uint8_t>(b);
        return 1;
    }
    }
    return 0;
}

// Sink: void codePoint(uint32_t cp); void invalid(const uint8_t* bytes, size_t n, uint64_t at)
class Decoder {
public:
    explicit Decoder(const Encoding& e) : e_(&e) {}

    template <class Sink>
    void push(const uint8_t* p, size_t n, Sink& sink) {
        switch (e_->kind) {
        case Kind::Utf8:
            for (size_t i = 0; i < n; ++i) utf8Byte(p[i], sink);
            break;
        case Kind::Utf16le:
        case Kind::Utf16be:
            for (size_t i = 0; i < n; ++i) utf16Byte(p[i], sink);
            break;
        case Kind::Utf32le:
        case Kind::Utf32be:
            for (size_t i = 0; i < n; ++i) utf32Byte(p[i], sink);
            break;
        case Kind::SingleByte:
            for (size_t i = 0; i < n; ++i) {
                uint8_t b = p[i];
                uint32_t cp = b < 0x80 ? b : e_->upper[b - 0x80];
                if (cp == 0xFFFD) {
                    sink.invalid(&p[i], 1, at_);
                } else {
                    sink.codePoint(cp);
                }
                ++at_;
            }
            break;
        }
    }

    // The input ended: what's held is one error unit
    template <class Sink>
    void end(Sink& sink) {
        if (held_) {
            sink.invalid(buf_, held_, at_ - held_);
            held_ = 0;
        }
        needed_ = 0;
        lower_ = 0x80;
        upper_ = 0xBF;
        lead_ = -1;
    }

    // Input bytes taken so far
    uint64_t offset() const { return at_; }

private:
    template <class Sink>
    void fail(Sink& sink, size_t n) {
        // The first n held bytes are one error unit; the rest stay held
        sink.invalid(buf_, n, at_ - held_);
        // At most 4 bytes are ever held; the bound says so to the compiler too (gcc's array bounds)
        for (size_t i = n; i < held_ && i < sizeof buf_; ++i) buf_[i - n] = buf_[i];
        held_ -= n;
    }

    // WHATWG's UTF-8 decoder: a byte outside the bounds ends the unit and is read again
    template <class Sink>
    void utf8Byte(uint8_t b, Sink& sink) {
        if (needed_ == 0) {
            ++at_;
            if (b < 0x80) {
                sink.codePoint(b);
                return;
            }
            buf_[0] = b;
            held_ = 1;
            if (b >= 0xC2 && b <= 0xDF) {
                needed_ = 1;
                cp_ = b & 0x1F;
            } else if (b >= 0xE0 && b <= 0xEF) {
                if (b == 0xE0) lower_ = 0xA0;
                if (b == 0xED) upper_ = 0x9F;
                needed_ = 2;
                cp_ = b & 0x0F;
            } else if (b >= 0xF0 && b <= 0xF4) {
                if (b == 0xF0) lower_ = 0x90;
                if (b == 0xF4) upper_ = 0x8F;
                needed_ = 3;
                cp_ = b & 0x07;
            } else {
                fail(sink, 1);
            }
            return;
        }
        if (b < lower_ || b > upper_) {
            fail(sink, held_);
            needed_ = 0;
            lower_ = 0x80;
            upper_ = 0xBF;
            utf8Byte(b, sink);
            return;
        }
        ++at_;
        lower_ = 0x80;
        upper_ = 0xBF;
        cp_ = (cp_ << 6) | (b & 0x3F);
        buf_[held_++] = b;
        if (held_ == needed_ + 1) {
            sink.codePoint(cp_);
            needed_ = 0;
            held_ = 0;
        }
    }

    // WHATWG's shared UTF-16 decoder
    template <class Sink>
    void utf16Byte(uint8_t b, Sink& sink) {
        ++at_;
        buf_[held_++] = b;
        if (held_ % 2) return; // a unit's first byte
        const uint8_t* u = &buf_[held_ - 2];
        uint32_t unit = e_->kind == Kind::Utf16le ? (u[0] | (u[1] << 8)) : ((u[0] << 8) | u[1]);
        if (lead_ >= 0) {
            uint32_t lead = static_cast<uint32_t>(lead_);
            lead_ = -1;
            if (unit >= 0xDC00 && unit <= 0xDFFF) {
                sink.codePoint(0x10000 + ((lead - 0xD800) << 10) + (unit - 0xDC00));
                held_ = 0;
                return;
            }
            // The lead surrogate alone is the unit; this unit is read again
            fail(sink, 2);
        }
        if (unit >= 0xD800 && unit <= 0xDBFF) {
            lead_ = static_cast<int32_t>(unit);
            return;
        }
        if (unit >= 0xDC00 && unit <= 0xDFFF) {
            fail(sink, 2);
            return;
        }
        sink.codePoint(unit);
        held_ = 0;
    }

    template <class Sink>
    void utf32Byte(uint8_t b, Sink& sink) {
        ++at_;
        buf_[held_++] = b;
        if (held_ < 4) return;
        uint32_t v = e_->kind == Kind::Utf32le ? (buf_[0] | (buf_[1] << 8) | (buf_[2] << 16) |
                                                  (static_cast<uint32_t>(buf_[3]) << 24))
                                               : ((static_cast<uint32_t>(buf_[0]) << 24) |
                                                  (buf_[1] << 16) | (buf_[2] << 8) | buf_[3]);
        if (v > 0x10FFFF || (v >= 0xD800 && v <= 0xDFFF)) {
            fail(sink, 4);
            return;
        }
        sink.codePoint(v);
        held_ = 0;
    }

    const Encoding* e_;
    uint64_t at_ = 0;
    uint8_t buf_[4]{};
    size_t held_ = 0;
    // UTF-8
    size_t needed_ = 0;
    uint32_t cp_ = 0;
    uint8_t lower_ = 0x80, upper_ = 0xBF;
    // UTF-16: a lead surrogate waiting for its trail, or -1
    int32_t lead_ = -1;
};

} // namespace bm::text

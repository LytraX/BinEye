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
// - The CJK decoders are WHATWG's handlers, byte by byte. An error unit is the bytes the
//   handler took for the error: the bytes it gives back to the queue ("restore") are read again
//   after it, as the standard's queue reads them. ISO-2022-JP's state crosses pieces; its escape
//   sequences take bytes and write nothing.
// - encodeCodePoint: a code point's bytes in an encoding, or 0 when it can't hold it (not for
//   ISO-2022-JP, whose encoder has a state: Encoder).
// - Encoder: any encoding, ISO-2022-JP's escape sequences included, and its return to ASCII at the
//   end (finish).
// - utf8Of: a code point as UTF-8, the `text` type's form.
//
// The sink is a template parameter: a decoder sends one call per character, so it stays inline.
#include "text/cjk.h"
#include "text/encodings.h"

#include <cstddef>
#include <cstdint>

namespace bineye::text {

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

// A two-byte code's pair from its pointer (WHATWG's encoders)
inline size_t twoBytes(uint8_t* out, uint32_t lead, uint32_t trail) {
    out[0] = static_cast<uint8_t>(lead);
    out[1] = static_cast<uint8_t>(trail);
    return 2;
}

// A code point in the encoding into out (4 bytes free); 0 when the encoding can't hold it.
// ISO-2022-JP isn't here: its encoder has a state (Encoder)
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
    case Kind::ShiftJis: {
        if (cp <= 0x80) {
            out[0] = static_cast<uint8_t>(cp);
            return 1;
        }
        if (cp == 0xA5 || cp == 0x203E) {
            out[0] = cp == 0xA5 ? 0x5C : 0x7E;
            return 1;
        }
        if (cp >= 0xFF61 && cp <= 0xFF9F) {
            out[0] = static_cast<uint8_t>(cp - 0xFF61 + 0xA1);
            return 1;
        }
        if (cp == 0x2212) cp = 0xFF0D;
        int32_t p = cjk::reverse(cjk::Back::ShiftJis).pointer(cp);
        if (p < 0) return 0;
        uint32_t lead = static_cast<uint32_t>(p) / 188;
        uint32_t trail = static_cast<uint32_t>(p) % 188;
        return twoBytes(out, lead + (lead < 0x1F ? 0x81 : 0xC1),
                        trail + (trail < 0x3F ? 0x40 : 0x41));
    }
    case Kind::EucJp: {
        if (cp < 0x80) {
            out[0] = static_cast<uint8_t>(cp);
            return 1;
        }
        if (cp == 0xA5 || cp == 0x203E) {
            out[0] = cp == 0xA5 ? 0x5C : 0x7E;
            return 1;
        }
        if (cp >= 0xFF61 && cp <= 0xFF9F) return twoBytes(out, 0x8E, cp - 0xFF61 + 0xA1);
        if (cp == 0x2212) cp = 0xFF0D;
        int32_t p = cjk::reverse(cjk::Back::Jis0208).pointer(cp);
        if (p < 0) return 0;
        return twoBytes(out, static_cast<uint32_t>(p) / 94 + 0xA1,
                        static_cast<uint32_t>(p) % 94 + 0xA1);
    }
    case Kind::Iso2022Jp:
        return 0;
    case Kind::Gbk:
    case Kind::Gb18030: {
        bool gbk = e.kind == Kind::Gbk;
        if (cp < 0x80) {
            out[0] = static_cast<uint8_t>(cp);
            return 1;
        }
        // 0xA3 0xA0 is U+3000 in the index, so U+E5E5 can't go back there
        if (cp == 0xE5E5) return 0;
        if (gbk && cp == 0x20AC) {
            out[0] = 0x80;
            return 1;
        }
        if (uint16_t side = cjk::gb18030Side(cp)) return twoBytes(out, side >> 8, side & 0xFF);
        int32_t p = cjk::reverse(cjk::Back::Gb18030).pointer(cp);
        if (p >= 0) {
            uint32_t trail = static_cast<uint32_t>(p) % 190;
            return twoBytes(out, static_cast<uint32_t>(p) / 190 + 0x81,
                            trail + (trail < 0x3F ? 0x40 : 0x41));
        }
        if (gbk) return 0;
        uint32_t q = cjk::gbRangesPointer(cp);
        out[0] = static_cast<uint8_t>(q / 12600 + 0x81);
        q %= 12600;
        out[1] = static_cast<uint8_t>(q / 1260 + 0x30);
        q %= 1260;
        out[2] = static_cast<uint8_t>(q / 10 + 0x81);
        out[3] = static_cast<uint8_t>(q % 10 + 0x30);
        return 4;
    }
    case Kind::Big5: {
        if (cp < 0x80) {
            out[0] = static_cast<uint8_t>(cp);
            return 1;
        }
        int32_t p = cjk::reverse(cjk::Back::Big5).pointer(cp);
        if (p < 0) return 0;
        uint32_t trail = static_cast<uint32_t>(p) % 157;
        return twoBytes(out, static_cast<uint32_t>(p) / 157 + 0x81,
                        trail + (trail < 0x3F ? 0x40 : 0x62));
    }
    case Kind::EucKr: {
        if (cp < 0x80) {
            out[0] = static_cast<uint8_t>(cp);
            return 1;
        }
        int32_t p = cjk::reverse(cjk::Back::EucKr).pointer(cp);
        if (p < 0) return 0;
        return twoBytes(out, static_cast<uint32_t>(p) / 190 + 0x81,
                        static_cast<uint32_t>(p) % 190 + 0x41);
    }
    }
    return 0;
}

// Any encoding's encoder, with its state: ISO-2022-JP's (WHATWG's: ASCII, Roman or jis0208, the
// escape sequences written as it switches, and back to ASCII at the end)
class Encoder {
public:
    explicit Encoder(const Encoding& e) : e_(&e) {}

    // cp's bytes into out (8 bytes free): how many. `ok` is false when the encoding can't hold
    // it; the bytes counted then are what the encoder wrote before it decided (ISO-2022-JP's
    // return to ASCII), and `errorCp` the code point WHATWG's encoder reports: cp, or U+FFFD
    // for ISO-2022-JP's 0E, 0F and 1B (the standard's guard against escape injection)
    size_t encode(uint32_t cp, uint8_t* out, bool& ok, uint32_t& errorCp) {
        ok = true;
        errorCp = cp;
        if (e_->kind != Kind::Iso2022Jp) {
            size_t n = encodeCodePoint(*e_, cp, out);
            ok = n > 0;
            return n;
        }
        size_t n = 0;
        for (;;) {
            if ((st_ == J::Ascii || st_ == J::Roman) && (cp == 0x0E || cp == 0x0F || cp == 0x1B)) {
                ok = false;
                errorCp = 0xFFFD;
                return n;
            }
            if (st_ == J::Ascii && cp < 0x80) {
                out[n++] = static_cast<uint8_t>(cp);
                return n;
            }
            if (st_ == J::Roman &&
                ((cp < 0x80 && cp != 0x5C && cp != 0x7E) || cp == 0xA5 || cp == 0x203E)) {
                out[n++] = static_cast<uint8_t>(cp == 0xA5 ? 0x5C : cp == 0x203E ? 0x7E : cp);
                return n;
            }
            if (cp < 0x80) {
                // Back to ASCII, then cp again
                n += escape(out + n, 0x28, 0x42);
                st_ = J::Ascii;
                continue;
            }
            if ((cp == 0xA5 || cp == 0x203E) && st_ != J::Roman) {
                n += escape(out + n, 0x28, 0x4A);
                st_ = J::Roman;
                continue;
            }
            uint32_t c = cp == 0x2212 ? 0xFF0D : cp;
            if (c >= 0xFF61 && c <= 0xFF9F) c = cjk::katakana(c - 0xFF61);
            int32_t p = cjk::reverse(cjk::Back::Jis0208).pointer(c);
            if (p < 0) {
                if (st_ == J::Jis) {
                    n += escape(out + n, 0x28, 0x42);
                    st_ = J::Ascii;
                    continue;
                }
                ok = false;
                return n;
            }
            if (st_ != J::Jis) {
                n += escape(out + n, 0x24, 0x42);
                st_ = J::Jis;
                continue;
            }
            out[n++] = static_cast<uint8_t>(static_cast<uint32_t>(p) / 94 + 0x21);
            out[n++] = static_cast<uint8_t>(static_cast<uint32_t>(p) % 94 + 0x21);
            return n;
        }
    }

    // The end of the text: ISO-2022-JP's ESC ( B when it isn't in ASCII (out: 3 bytes free)
    size_t finish(uint8_t* out) {
        if (e_->kind != Kind::Iso2022Jp || st_ == J::Ascii) return 0;
        st_ = J::Ascii;
        return escape(out, 0x28, 0x42);
    }

private:
    static size_t escape(uint8_t* out, uint8_t a, uint8_t b) {
        out[0] = 0x1B;
        out[1] = a;
        out[2] = b;
        return 3;
    }

    enum class J : uint8_t { Ascii, Roman, Jis };
    const Encoding* e_;
    J st_ = J::Ascii;
};

// Sink: void codePoint(uint32_t cp); void invalid(const uint8_t* bytes, size_t n, uint64_t at)
class Decoder {
public:
    explicit Decoder(const Encoding& e) : e_(&e) {
        // A CJK encoding's index, expanded on its first use in the process
        switch (e.kind) {
        case Kind::ShiftJis:
        case Kind::Iso2022Jp:
            idx_ = &cjk::table(cjk::Index::Jis0208);
            break;
        case Kind::EucJp:
            idx_ = &cjk::table(cjk::Index::Jis0208);
            idx2_ = &cjk::table(cjk::Index::Jis0212);
            break;
        case Kind::Gbk:
        case Kind::Gb18030:
            idx_ = &cjk::table(cjk::Index::Gb18030);
            break;
        case Kind::Big5:
            idx_ = &cjk::table(cjk::Index::Big5);
            break;
        case Kind::EucKr:
            idx_ = &cjk::table(cjk::Index::EucKr);
            break;
        default:
            break;
        }
    }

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
        case Kind::Iso2022Jp:
            for (size_t i = 0; i < n; ++i) cjkByte(p[i], sink);
            break;
        default:
            // The double-byte decoders: ASCII on its own is itself, the fast way
            for (size_t i = 0; i < n; ++i) {
                if (held_ == 0 && p[i] < 0x80) {
                    ++at_;
                    sink.codePoint(p[i]);
                } else {
                    cjkByte(p[i], sink);
                }
            }
            break;
        }
    }

    // The input ended: what's held is one error unit (ISO-2022-JP's half an escape sequence gives
    // its other bytes back first, as its decoder does)
    template <class Sink>
    void end(Sink& sink) {
        if (isCjk(*e_)) {
            while (held_) {
                if (e_->kind == Kind::Iso2022Jp) {
                    if (js_ == J::Esc) {
                        output_ = false;
                        js_ = jout_;
                        error(sink, 1);
                        continue;
                    }
                    if (js_ == J::Trail) js_ = J::Lead;
                    if (js_ == J::EscStart) {
                        output_ = false;
                        js_ = jout_;
                    }
                }
                error(sink, held_);
            }
            js_ = jout_ = J::Ascii;
            output_ = false;
            return;
        }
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

    // The bytes after this point were encoded on their own (MIME's next encoded word, which its
    // encoder starts afresh): an ISO-2022-JP escape sequence right here isn't an error for
    // following the previous one, as it is inside one stream. Nothing else changes; a decoder
    // reading one stream (Decode text) never calls it.
    void partBoundary() { output_ = false; }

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

    // ---- the CJK decoders (WHATWG's sections 10 to 13). held_ is the bytes of the sequence read
    // so far, this byte last

    template <class Sink>
    void emit(Sink& sink, uint32_t cp) {
        sink.codePoint(cp);
        held_ = 0;
    }

    // An error: the first k held bytes are its unit; the rest go back to the queue, read again
    template <class Sink>
    void error(Sink& sink, size_t k) {
        uint8_t rest[4];
        size_t r = held_ - k;
        for (size_t i = 0; i < r && i < 4; ++i) rest[i] = buf_[k + i];
        sink.invalid(buf_, k, at_ - held_);
        held_ = 0;
        at_ -= r;
        for (size_t i = 0; i < r && i < 4; ++i) cjkByte(rest[i], sink);
    }

    template <class Sink>
    void cjkByte(uint8_t b, Sink& sink) {
        ++at_;
        buf_[held_++] = b;
        switch (e_->kind) {
        case Kind::ShiftJis:
            shiftJis(b, sink);
            break;
        case Kind::EucJp:
            eucJp(b, sink);
            break;
        case Kind::Iso2022Jp:
            iso2022Jp(b, sink);
            break;
        case Kind::Gbk:
        case Kind::Gb18030:
            gb18030(b, sink);
            break;
        case Kind::Big5:
            big5(b, sink);
            break;
        case Kind::EucKr:
            eucKr(b, sink);
            break;
        default:
            break;
        }
    }

    // The lookup of a pointer the decoder computed (-1: none)
    static int32_t lookup(const cjk::Table* t, int64_t pointer) {
        return pointer < 0 ? -1 : t->at(static_cast<uint32_t>(pointer));
    }

    template <class Sink>
    void shiftJis(uint8_t b, Sink& sink) {
        if (held_ == 1) {
            if (b <= 0x80) return emit(sink, b);
            if (b >= 0xA1 && b <= 0xDF) return emit(sink, 0xFF61 - 0xA1 + b);
            if ((b >= 0x81 && b <= 0x9F) || (b >= 0xE0 && b <= 0xFC)) return;
            return error(sink, 1);
        }
        uint32_t lead = buf_[0];
        int64_t pointer = -1;
        if ((b >= 0x40 && b <= 0x7E) || (b >= 0x80 && b <= 0xFC)) {
            pointer = static_cast<int64_t>(lead - (lead < 0xA0 ? 0x81 : 0xC1)) * 188 + b -
                      (b < 0x7F ? 0x40 : 0x41);
        }
        // EUDC: interoperable legacy from Windows
        if (pointer >= 8836 && pointer <= 10715) {
            return emit(sink, static_cast<uint32_t>(0xE000 - 8836 + pointer));
        }
        int32_t cp = lookup(idx_, pointer);
        if (cp >= 0) return emit(sink, static_cast<uint32_t>(cp));
        return error(sink, b < 0x80 ? 1 : 2);
    }

    template <class Sink>
    void eucJp(uint8_t b, Sink& sink) {
        if (held_ == 1) {
            if (b < 0x80) return emit(sink, b);
            if (b == 0x8E || b == 0x8F || (b >= 0xA1 && b <= 0xFE)) return;
            return error(sink, 1);
        }
        if (held_ == 2 && buf_[0] == 0x8E && b >= 0xA1 && b <= 0xDF) {
            return emit(sink, 0xFF61 - 0xA1 + b);
        }
        if (held_ == 2 && buf_[0] == 0x8F && b >= 0xA1 && b <= 0xFE) return; // jis0212's lead
        uint32_t lead = buf_[held_ - 2];
        int32_t cp = -1;
        if (lead >= 0xA1 && lead <= 0xFE && b >= 0xA1 && b <= 0xFE) {
            cp = lookup(held_ == 3 ? idx2_ : idx_, (lead - 0xA1) * 94 + b - 0xA1);
        }
        if (cp >= 0) return emit(sink, static_cast<uint32_t>(cp));
        return error(sink, b < 0x80 ? held_ - 1 : held_);
    }

    template <class Sink>
    void iso2022Jp(uint8_t b, Sink& sink) {
        switch (js_) {
        case J::Ascii:
        case J::Roman:
        case J::Katakana:
        case J::Lead:
            if (b == 0x1B) {
                js_ = J::EscStart;
                return;
            }
            if (js_ == J::Ascii && b <= 0x7F && b != 0x0E && b != 0x0F) {
                output_ = false;
                return emit(sink, b);
            }
            if (js_ == J::Roman && b <= 0x7F && b != 0x0E && b != 0x0F) {
                output_ = false;
                return emit(sink, b == 0x5C ? 0xA5 : b == 0x7E ? 0x203E : b);
            }
            if (js_ == J::Katakana && b >= 0x21 && b <= 0x5F) {
                output_ = false;
                return emit(sink, 0xFF61 - 0x21 + b);
            }
            if (js_ == J::Lead && b >= 0x21 && b <= 0x7E) {
                output_ = false;
                js_ = J::Trail;
                return;
            }
            output_ = false;
            return error(sink, held_);
        case J::Trail: {
            // An escape: the lead alone is the error, and the escape is read again (from the
            // leading-byte state, it starts one)
            js_ = J::Lead;
            if (b == 0x1B) return error(sink, 1);
            if (b >= 0x21 && b <= 0x7E) {
                int32_t cp = lookup(idx_, static_cast<int64_t>(buf_[0] - 0x21) * 94 + b - 0x21);
                if (cp >= 0) return emit(sink, static_cast<uint32_t>(cp));
            }
            return error(sink, held_);
        }
        case J::EscStart:
            if (b == 0x24 || b == 0x28) {
                js_ = J::Esc;
                return;
            }
            output_ = false;
            js_ = jout_;
            return error(sink, 1);
        case J::Esc: {
            uint8_t lead = buf_[1];
            J st = J::Esc;
            if (lead == 0x28 && b == 0x42)
                st = J::Ascii;
            else if (lead == 0x28 && b == 0x4A)
                st = J::Roman;
            else if (lead == 0x28 && b == 0x49)
                st = J::Katakana;
            else if (lead == 0x24 && (b == 0x40 || b == 0x42))
                st = J::Lead;
            if (st != J::Esc) {
                js_ = jout_ = st;
                bool was = output_;
                output_ = true;
                if (was) return error(sink, held_);
                held_ = 0; // taken, nothing written
                return;
            }
            output_ = false;
            js_ = jout_;
            return error(sink, 1);
        }
        }
    }

    template <class Sink>
    void gb18030(uint8_t b, Sink& sink) {
        if (held_ == 1) {
            if (b < 0x80) return emit(sink, b);
            if (b == 0x80) return emit(sink, 0x20AC);
            if (b >= 0x81 && b <= 0xFE) return;
            return error(sink, 1);
        }
        uint32_t first = buf_[0];
        if (held_ == 2) {
            if (b >= 0x30 && b <= 0x39) return;
            int64_t pointer = -1;
            if ((b >= 0x40 && b <= 0x7E) || (b >= 0x80 && b <= 0xFE)) {
                pointer = static_cast<int64_t>(first - 0x81) * 190 + b - (b < 0x7F ? 0x40 : 0x41);
            }
            int32_t cp = lookup(idx_, pointer);
            if (cp >= 0) return emit(sink, static_cast<uint32_t>(cp));
            return error(sink, b < 0x80 ? 1 : 2);
        }
        if (held_ == 3) {
            if (b >= 0x81 && b <= 0xFE) return;
            return error(sink, 1);
        }
        if (b < 0x30 || b > 0x39) return error(sink, 1);
        uint32_t pointer =
            (first - 0x81) * 12600 + (buf_[1] - 0x30) * 1260 + (buf_[2] - 0x81) * 10 + b - 0x30;
        uint32_t cp = cjk::gbRangesCodePoint(pointer);
        if (cp == 0xFFFFFFFF) return error(sink, held_);
        return emit(sink, cp);
    }

    template <class Sink>
    void big5(uint8_t b, Sink& sink) {
        if (held_ == 1) {
            if (b < 0x80) return emit(sink, b);
            if (b >= 0x81 && b <= 0xFE) return;
            return error(sink, 1);
        }
        uint32_t lead = buf_[0];
        int64_t pointer = -1;
        if ((b >= 0x40 && b <= 0x7E) || (b >= 0xA1 && b <= 0xFE)) {
            pointer = static_cast<int64_t>(lead - 0x81) * 157 + b - (b < 0x7F ? 0x40 : 0x62);
        }
        // The four pointers that are two code points
        if (pointer == 1133 || pointer == 1135 || pointer == 1164 || pointer == 1166) {
            sink.codePoint(pointer < 1164 ? 0x00CA : 0x00EA);
            return emit(sink, pointer == 1133 || pointer == 1164 ? 0x0304 : 0x030C);
        }
        int32_t cp = lookup(idx_, pointer);
        if (cp >= 0) return emit(sink, static_cast<uint32_t>(cp));
        return error(sink, b < 0x80 ? 1 : 2);
    }

    template <class Sink>
    void eucKr(uint8_t b, Sink& sink) {
        if (held_ == 1) {
            if (b < 0x80) return emit(sink, b);
            if (b >= 0x81 && b <= 0xFE) return;
            return error(sink, 1);
        }
        int64_t pointer = -1;
        if (b >= 0x41 && b <= 0xFE) pointer = static_cast<int64_t>(buf_[0] - 0x81) * 190 + b - 0x41;
        int32_t cp = lookup(idx_, pointer);
        if (cp >= 0) return emit(sink, static_cast<uint32_t>(cp));
        return error(sink, b < 0x80 ? 1 : 2);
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
    // The CJK encodings: their indexes
    const cjk::Table* idx_ = nullptr;
    const cjk::Table* idx2_ = nullptr;
    // ISO-2022-JP: the decoder state, its output state, and its output flag
    enum class J : uint8_t { Ascii, Roman, Katakana, Lead, Trail, EscStart, Esc };
    J js_ = J::Ascii;
    J jout_ = J::Ascii;
    bool output_ = false;
};

} // namespace bineye::text

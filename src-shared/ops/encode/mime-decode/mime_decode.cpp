// MIME encoded words (RFC 2047): header text with =?charset?B?...?= and =?charset?Q?...?= words
// in it, each word written as its text in UTF-8.
// - A word is read only when it's whole and well formed (RFC 2047 section 2): "=?", a charset (a
//   token: printable ASCII but especials and "?", with "." allowed), "?", B or Q in either case,
//   "?", one or more printable ASCII characters but "?" and space, "?=". Anything else stays as
//   written, and so does everything around the words: the input is header text with words in it.
// - The charset is looked up in text/charset_names.h, after RFC 2231's "*language" is cut off: a
//   name is read as browsers read it (WHATWG), so ISO-8859-1 and US-ASCII are windows-1252. It's
//   decoded with the engine's own codecs (text/codec.h, Decode text's).
// - B is Base64 (RFC 2045 6.8): the alphabet, a length that's a multiple of 4, and at most two "="
//   at the end. Q (RFC 2047 4.2): "_" is a space, "=" and two hex digits (either case) a byte,
//   anything else itself.
// - Adjacent words (RFC 2047 section 6.2): white space between two words is dropped, a folded
//   line's break included (a line break followed by a space or a tab). Words in a row with the
//   same encoding have their bytes joined before decoding, since mailers split a character across
//   two words; each word starts afresh, so ISO-2022-JP's escape that opens a word is no error for
//   following the one that closed the word before it.
// Refused at its place (the byte offset), only in a well-formed word: an unknown charset (at the
// charset), bad Base64 (at the bad character, at the first "=" when the padding is wrong, at the
// word's closing "?" when the length isn't a multiple of 4), a bad "=XX" in Q (at the "="), bytes
// the charset can't decode (at the encoded character the bad bytes start in, a character a run of
// words leaves unfinished too).
//
// Streaming: a word being read waits until it's whole or broken, and the white space after a word
// until the next word or text decides; the run's decoder holds a character cut between words.
// Not seekable. The vectors are made by scripts/bitsmixer/filter-ansi-ip-mime-oracle.py, checked
// against Python's email.header.decode_header and make_header where Python reads the rules alike.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/charset_names.h"
#include "text/codec.h"

#include <optional>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_mime_decode;

// RFC 2047's token: printable ASCII but space and the especials, "." excepted: glibc's tools write
// ANSI_X3.4-1968, and the "?" on each side already delimits the charset
bool tokenChar(uint8_t c) {
    if (c <= 0x20 || c >= 0x7F) return false;
    switch (c) {
    case '(':
    case ')':
    case '<':
    case '>':
    case '@':
    case ',':
    case ';':
    case ':':
    case '"':
    case '/':
    case '[':
    case ']':
    case '?':
    case '=':
        return false;
    default:
        return true;
    }
}

int hexOf(uint8_t c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

int base64Of(uint8_t c) {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+') return 62;
    if (c == '/') return 63;
    return -1;
}

[[noreturn]] void refuse(const ErrorId& id, uint64_t at) {
    throw InputError(id, {{"offset", std::to_string(at)}});
}

class MimeDecode : public StreamingOp {
public:
    void begin(OpContext&) override {}

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        w_ = &w;
        size_t i = 0;
        while (i < piece.size) {
            if (st_ == St::Text) {
                // A run of plain text, written as one span
                size_t from = i;
                while (i < piece.size && piece.data[i] != '=') ++i;
                if (i > from) w.write(piece.data + from, i - from);
                offset_ += i - from;
                if (i == piece.size) break;
            }
            process(piece.data[i], offset_);
            ++i;
            ++offset_;
        }
        w.flush();
        w_ = nullptr;
    }

    void end(OpContext& ctx) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        w_ = &w;
        // A word the input ends inside is text; what it holds is read again, and may end inside
        // another
        while (st_ != St::Text && st_ != St::Gap) broken(nullptr, 0);
        if (st_ == St::Gap) endGap();
        w.flush();
        w_ = nullptr;
    }

private:
    enum class St : uint8_t {
        Text,
        Gap,     // after a word: white space, or nothing yet
        Eq,      // "="
        Charset, // "=?" and the charset so far
        Enc,     // the "?" after the charset
        EncEnd,  // the encoding's letter
        Body,    // the "?" before the encoded text, and the text so far
        BodyQ,   // a "?" after the encoded text
    };

    // The words in a row with one charset: their decoder, and the input offset of each of the
    // last bytes given to it (an error unit is never longer than a few bytes)
    struct Run {
        const text::Encoding* encoding;
        std::string name;
        text::Decoder dec;
        uint64_t fed = 0;
        uint64_t at[16] = {};
    };

    struct Sink {
        MimeDecode* op;
        void codePoint(uint32_t cp) {
            uint8_t b[4];
            size_t n = text::utf8Of(cp, b);
            op->w_->write(b, n);
        }
        // Kept, and refused once the decoder returns: the codec goes on as if it could
        void invalid(const uint8_t*, size_t, uint64_t at) {
            if (!op->bad_) op->bad_ = at;
        }
    };

    void checkBad() {
        if (!bad_) return;
        uint64_t at = *bad_;
        throw InputError(spec::errors::badBytes,
                         {{"offset", std::to_string(run_->at[at % 16])}, {"charset", run_->name}});
    }

    void process(uint8_t c, uint64_t at) {
        switch (st_) {
        case St::Text:
            if (c == '=') {
                startWord(at);
            } else {
                w_->put(c);
            }
            return;
        case St::Gap:
            gapByte(c, at);
            return;
        case St::Eq:
            if (c != '?') return broken(&c, at);
            word_.push_back('?');
            st_ = St::Charset;
            return;
        case St::Charset:
            if (tokenChar(c)) {
                word_.push_back(static_cast<char>(c));
                return;
            }
            if (c != '?' || word_.size() == 2) return broken(&c, at);
            charsetEnd_ = word_.size();
            word_.push_back('?');
            st_ = St::Enc;
            return;
        case St::Enc:
            if (c != 'B' && c != 'b' && c != 'Q' && c != 'q') return broken(&c, at);
            word_.push_back(static_cast<char>(c));
            st_ = St::EncEnd;
            return;
        case St::EncEnd:
            if (c != '?') return broken(&c, at);
            word_.push_back('?');
            bodyStart_ = word_.size();
            st_ = St::Body;
            return;
        case St::Body:
            if (c == '?') {
                if (word_.size() == bodyStart_) return broken(&c, at);
                word_.push_back('?');
                st_ = St::BodyQ;
                return;
            }
            if (c <= 0x20 || c >= 0x7F) return broken(&c, at);
            word_.push_back(static_cast<char>(c));
            return;
        case St::BodyQ:
            if (c != '=') return broken(&c, at);
            word_.push_back('=');
            whole();
            return;
        }
    }

    void startWord(uint64_t at) {
        word_.assign(1, '=');
        wordAt_ = at;
        st_ = St::Eq;
    }

    // White space after a word: SP, HT, and line breaks (CR LF or LF) each followed by SP or HT
    void gapByte(uint8_t c, uint64_t at) {
        if (c == ' ' || c == '\t') {
            if (!gapCr_) {
                gap_.push_back(static_cast<char>(c));
                gapNeedSpace_ = false;
                return;
            }
        } else if (c == '\r') {
            if (!gapCr_ && !gapNeedSpace_) {
                gap_.push_back('\r');
                gapCr_ = true;
                return;
            }
        } else if (c == '\n') {
            if (!gapNeedSpace_) {
                gap_.push_back('\n');
                gapCr_ = false;
                gapNeedSpace_ = true;
                return;
            }
        } else if (c == '=' && !gapCr_ && !gapNeedSpace_) {
            // Maybe the next word: the run stays open until it's known
            startWord(at);
            return;
        }
        endGap();
        process(c, at);
    }

    // The words' run ends: its last character must be whole; the white space after it is text
    void endGap() {
        closeRun();
        w_->write(reinterpret_cast<const uint8_t*>(gap_.data()), gap_.size());
        gap_.clear();
        gapCr_ = gapNeedSpace_ = false;
        st_ = St::Text;
    }

    void closeRun() {
        if (!run_) return;
        Sink s{this};
        run_->dec.end(s);
        checkBad();
        run_.reset();
    }

    // The word being read isn't one: its "=" is text, and the bytes after it are read again
    // (another word may start among them); then the byte that broke it, when there is one
    void broken(const uint8_t* c, uint64_t at) {
        std::string held = std::move(word_);
        word_.clear();
        uint64_t from = wordAt_;
        if (run_) {
            endGap();
        } else {
            st_ = St::Text;
        }
        w_->put('=');
        for (size_t k = 1; k < held.size(); ++k) process(static_cast<uint8_t>(held[k]), from + k);
        if (c) process(*c, at);
    }

    // A well-formed word: decoded into the run of its charset
    void whole() {
        std::string_view word(word_);
        std::string_view name = word.substr(2, charsetEnd_ - 2);
        size_t star = name.find('*');
        if (star != std::string_view::npos) name = name.substr(0, star);
        const text::Encoding* encoding = text::charsetOf(name);
        if (!encoding) {
            throw InputError(spec::errors::unknownCharset, {{"offset", std::to_string(wordAt_ + 2)},
                                                            {"charset", std::string(name)}});
        }
        char enc = word_[charsetEnd_ + 1];
        size_t n = word_.size() - 2 - bodyStart_;
        uint64_t bodyAt = wordAt_ + bodyStart_;
        bytes_.clear();
        at_.clear();
        const auto* body = reinterpret_cast<const uint8_t*>(word_.data() + bodyStart_);
        if (enc == 'B' || enc == 'b') {
            base64(body, n, bodyAt);
        } else {
            q(body, n, bodyAt);
        }
        if (run_ && run_->encoding != encoding) closeRun();
        gap_.clear();
        gapCr_ = gapNeedSpace_ = false;
        if (run_) {
            // Each word was encoded on its own: ISO-2022-JP's mailers end a word with ESC ( B and
            // start the next with ESC $ B, two escapes side by side once joined
            run_->dec.partBoundary();
        } else {
            run_.emplace(Run{encoding, std::string(name), text::Decoder(*encoding)});
        }
        Sink s{this};
        for (size_t k = 0; k < bytes_.size(); ++k) {
            uint8_t b = bytes_[k];
            run_->at[run_->fed % 16] = at_[k];
            ++run_->fed;
            run_->dec.push(&b, 1, s);
            checkBad();
        }
        word_.clear();
        st_ = St::Gap;
    }

    void base64(const uint8_t* p, size_t n, uint64_t at) {
        size_t pad = n;
        for (size_t i = 0; i < n; ++i) {
            if (p[i] == '=') {
                if (pad == n) pad = i;
            } else if (base64Of(p[i]) < 0) {
                refuse(spec::errors::badBase64, at + i);
            } else if (pad != n) {
                // Data after the padding
                refuse(spec::errors::badBase64, at + pad);
            }
        }
        if (n % 4) refuse(spec::errors::badBase64, at + n);
        if (pad != n && (n - pad > 2 || pad % 4 < 2)) refuse(spec::errors::badBase64, at + pad);
        uint32_t acc = 0;
        int bits = 0;
        for (size_t i = 0; i < pad; ++i) {
            acc = (acc << 6) | static_cast<uint32_t>(base64Of(p[i]));
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                bytes_.push_back(static_cast<uint8_t>((acc >> bits) & 0xFF));
                // A byte's first bits are in the character before the one that ends it
                at_.push_back(at + i - 1);
            }
        }
    }

    void q(const uint8_t* p, size_t n, uint64_t at) {
        for (size_t i = 0; i < n; ++i) {
            if (p[i] == '_') {
                bytes_.push_back(0x20);
            } else if (p[i] == '=') {
                int hi = i + 2 < n ? hexOf(p[i + 1]) : -1;
                int lo = i + 2 < n ? hexOf(p[i + 2]) : -1;
                if (hi < 0 || lo < 0) refuse(spec::errors::badQ, at + i);
                bytes_.push_back(static_cast<uint8_t>(hi * 16 + lo));
                at_.push_back(at + i);
                i += 2;
                continue;
            } else {
                bytes_.push_back(p[i]);
            }
            at_.push_back(at + i);
        }
    }

    SinkWriter* w_ = nullptr;
    St st_ = St::Text;
    std::string word_, gap_;
    size_t charsetEnd_ = 0, bodyStart_ = 0;
    uint64_t wordAt_ = 0, offset_ = 0;
    bool gapCr_ = false, gapNeedSpace_ = false;
    std::optional<Run> run_;
    std::optional<uint64_t> bad_; // a decoder's error unit, by its index in the run's bytes
    std::vector<uint8_t> bytes_;
    std::vector<uint64_t> at_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_mime_decode, MimeDecode)

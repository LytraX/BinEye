// Change IP format: IPv4 addresses, one a line, from one form to another:
// - Dotted: four decimal parts 0-255 (192.168.1.1);
// - Decimal: the 32-bit value (3232235777);
// - Hex: 0x and eight hex digits, lower case (0xc0a80101); read with or without 0x, either case;
// - Octal: a leading 0, then the value in octal (030052000401); read with or without the 0.
// Detect follows the C convention (inet_aton's reading of one number), with no guessing: a dot
// means dotted, 0x hex, a leading 0 octal, and anything else decimal; hex without 0x needs From
// Hex.
//
// Line breaks (LF and CR LF) and blank lines are kept as they are; spaces and tabs around an
// address are dropped. A CR not before an LF is a byte like any other.
//
// Refused at its place (the byte offset): a dotted part with a leading zero (010 is 8 to some
// readers and 10 to others), at the zero; a part past 255, or a value past 2^32 - 1, at the digit
// that takes it past; three parts or fewer, at the address's end, and five or more, at the fourth
// dot; a byte that isn't a digit of the form (a hex letter where decimal is read, its own refusal
// that points at From Hex); no digits where some must be (0x alone, an empty dotted part);
// anything after an address but spaces.
//
// Streaming with no buffer: a line is read byte by byte. Under Detect the dotted reading and the
// one-number reading run side by side until a dot or the address's end decides between them, each
// keeping its first refusal. Not seekable. The vectors are made by
// scripts/bitsmixer/filter-ansi-ip-mime-oracle.py (Python's ipaddress for the dotted form, int for
// the others).
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <cstdio>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_ip_convert;

constexpr uint64_t kMax = 0xFFFFFFFFull;

enum class Form : uint8_t { Dotted, Decimal, Hex, Octal };

const char* formName(Form f) {
    switch (f) {
    case Form::Dotted:
        return "dotted";
    case Form::Decimal:
        return "decimal";
    case Form::Hex:
        return "hex";
    case Form::Octal:
        return "octal";
    }
    return "";
}

int digitOf(uint8_t c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return 99;
}

// A refusal held until the reading it belongs to is the one taken
struct Refusal {
    const ErrorId* key = nullptr;
    uint64_t offset = 0;
    std::string name, value; // one more value, when the error has one

    void set(const ErrorId& k, uint64_t at, const char* n = nullptr, std::string v = {}) {
        if (key) return;
        key = &k;
        offset = at;
        if (n) {
            name = n;
            value = std::move(v);
        }
    }
    [[noreturn]] void raise() const {
        std::vector<ErrorValue> values{{"offset", std::to_string(offset)}};
        if (!name.empty()) values.push_back({name, value});
        throw InputError(*key, std::move(values));
    }
};

// The dotted reading: parts of decimal digits between dots
struct Dotted {
    uint32_t value = 0;
    uint32_t part = 0;
    int parts = 0;  // dots seen
    int digits = 0; // in the part being read
    bool zeroFirst = false;
    Refusal err;

    void byte(uint8_t c, uint64_t at) {
        if (c >= '0' && c <= '9') {
            if (digits == 1 && zeroFirst) err.set(spec::errors::leadingZero, at - 1);
            if (digits == 0) zeroFirst = c == '0';
            ++digits;
            if (part <= 255) {
                part = part * 10 + static_cast<uint32_t>(c - '0');
                if (part > 255) err.set(spec::errors::partPast255, at);
            }
            return;
        }
        if (c == '.') {
            if (digits == 0) err.set(spec::errors::noDigits, at);
            ++parts;
            if (parts == 4) err.set(spec::errors::tooManyParts, at);
            value = (value << 8) | (part & 0xFF);
            part = 0;
            digits = 0;
            return;
        }
        err.set(spec::errors::notDigit, at, "form", formName(Form::Dotted));
    }

    void finish(uint64_t at) {
        if (digits == 0) err.set(spec::errors::noDigits, at);
        if (parts < 3) err.set(spec::errors::tooFewParts, at, "parts", std::to_string(parts + 1));
        value = (value << 8) | (part & 0xFF);
    }
};

// One number: decimal, hex (0x optional) or octal; under Detect its first bytes pick the form
struct Number {
    Form form = Form::Decimal;
    bool detect = false;
    uint64_t value = 0;
    uint64_t count = 0; // bytes read
    int digits = 0;
    bool firstZero = false;
    Refusal err;

    void byte(uint8_t c, uint64_t at) {
        ++count;
        if (detect && count <= 2) {
            // The first byte: 0 is octal (or hex's 0x); the second: x after 0 is hex
            if (count == 1) form = c == '0' ? Form::Octal : Form::Decimal;
            if (count == 2 && firstZero && (c == 'x' || c == 'X')) {
                form = Form::Hex;
                value = 0;
                digits = 0;
                return;
            }
        } else if (form == Form::Hex && count == 2 && firstZero && (c == 'x' || c == 'X')) {
            // 0x before hex digits
            value = 0;
            digits = 0;
            return;
        }
        int d = digitOf(c);
        unsigned base = form == Form::Hex ? 16 : form == Form::Octal ? 8 : 10;
        if (d >= static_cast<int>(base)) {
            // A hex letter read as decimal: hex written without 0x, which only From Hex reads
            if (form == Form::Decimal && d < 16) {
                err.set(spec::errors::hexWithout0x, at);
            } else {
                err.set(spec::errors::notDigit, at, "form", formName(form));
            }
            return;
        }
        if (count == 1) firstZero = d == 0;
        ++digits;
        if (value <= kMax) {
            value = value * base + static_cast<unsigned>(d);
            if (value > kMax) err.set(spec::errors::pastMax, at);
        }
    }

    void finish(uint64_t at) {
        if (digits == 0) err.set(spec::errors::noDigits, at);
    }
};

class ChangeIpFormat : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        switch (p.from) {
        case spec::From::detect:
            detect_ = true;
            break;
        case spec::From::dotted:
            from_ = Form::Dotted;
            break;
        case spec::From::decimal:
            from_ = Form::Decimal;
            break;
        case spec::From::hex:
            from_ = Form::Hex;
            break;
        case spec::From::octal:
            from_ = Form::Octal;
            break;
        }
        switch (p.to) {
        case spec::To::dotted:
            to_ = Form::Dotted;
            break;
        case spec::To::decimal:
            to_ = Form::Decimal;
            break;
        case spec::To::hex:
            to_ = Form::Hex;
            break;
        case spec::To::octal:
            to_ = Form::Octal;
            break;
        }
        startLine();
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i, ++offset_) {
            uint8_t c = piece.data[i];
            if (cr_) {
                cr_ = false;
                if (c == '\n') {
                    endLine(w, crAt_);
                    w.put('\r');
                    w.put('\n');
                    continue;
                }
                byte('\r', crAt_);
            }
            if (c == '\r') {
                cr_ = true;
                crAt_ = offset_;
                continue;
            }
            if (c == '\n') {
                endLine(w, offset_);
                w.put('\n');
                continue;
            }
            byte(c, offset_);
        }
        w.flush();
    }

    void end(OpContext& ctx) override {
        SinkWriter w(ctx.out(spec::outputs::out));
        if (cr_) {
            cr_ = false;
            byte('\r', crAt_);
        }
        endLine(w, offset_);
        w.flush();
    }

private:
    enum class Phase : uint8_t { Lead, Address, Trail };

    void startLine() {
        phase_ = Phase::Lead;
        dotted_ = Dotted{};
        number_ = Number{};
        number_.detect = detect_;
        number_.form = detect_ ? Form::Decimal : from_;
        sawDot_ = false;
    }

    void byte(uint8_t c, uint64_t at) {
        bool space = c == ' ' || c == '\t';
        if (phase_ == Phase::Lead) {
            if (space) return;
            phase_ = Phase::Address;
        } else if (phase_ == Phase::Address) {
            if (space) {
                finishAddress(at);
                phase_ = Phase::Trail;
                return;
            }
        } else {
            if (space) return;
            throw InputError(spec::errors::moreOnLine, {{"offset", std::to_string(at)}});
        }
        if (c == '.') sawDot_ = true;
        if (detect_ || from_ == Form::Dotted) dotted_.byte(c, at);
        if (detect_ ? !sawDot_ : from_ != Form::Dotted) number_.byte(c, at);
    }

    // The address ended at `at` (a space, a line break or the input's end): its value, or its
    // refusal
    void finishAddress(uint64_t at) {
        bool dotted = detect_ ? sawDot_ : from_ == Form::Dotted;
        if (dotted) {
            dotted_.finish(at);
            if (dotted_.err.key) dotted_.err.raise();
            value_ = dotted_.value;
        } else {
            number_.finish(at);
            if (number_.err.key) number_.err.raise();
            value_ = static_cast<uint32_t>(number_.value);
        }
        have_ = true;
    }

    void endLine(SinkWriter& w, uint64_t at) {
        if (phase_ == Phase::Address) finishAddress(at);
        if (have_) write(w);
        have_ = false;
        startLine();
    }

    void write(SinkWriter& w) {
        char buf[24];
        int n = 0;
        switch (to_) {
        case Form::Dotted:
            n = std::snprintf(buf, sizeof buf, "%u.%u.%u.%u", value_ >> 24, (value_ >> 16) & 0xFF,
                              (value_ >> 8) & 0xFF, value_ & 0xFF);
            break;
        case Form::Decimal:
            n = std::snprintf(buf, sizeof buf, "%u", value_);
            break;
        case Form::Hex:
            n = std::snprintf(buf, sizeof buf, "0x%08x", value_);
            break;
        case Form::Octal:
            n = value_ ? std::snprintf(buf, sizeof buf, "0%o", value_)
                       : std::snprintf(buf, sizeof buf, "0");
            break;
        }
        w.write(reinterpret_cast<const uint8_t*>(buf), static_cast<size_t>(n));
    }

    bool detect_ = false;
    Form from_ = Form::Dotted, to_ = Form::Dotted;
    Phase phase_ = Phase::Lead;
    Dotted dotted_;
    Number number_;
    bool sawDot_ = false, have_ = false, cr_ = false;
    uint32_t value_ = 0;
    uint64_t offset_ = 0, crAt_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_ip_convert, ChangeIpFormat)

// Template (ENGINE.md, "Template"): a text's slots filled with the values wired into them, one
// input per distinct name in the order of first appearance. The slots are read by the engine's one
// parser of text with slots (record/text_slots.h), the Tree node's too, in the syntax the node
// chooses (`${name}` by default, or `$name`, `{name}`, `{{name}}`, `%name%`).
//
// - The parameters: the template, its syntax, and each slot's rules in the template's order as
//   canonical JSON
//   (`[{"name":"id","escape":"json"}, ...]`, a rule at its default left out), so the cache key is
//   the template and the rules and nothing else. A rules list that doesn't name the template's
//   slots in their order is refused: the page writes both from one edit.
// - A value becomes text first: a text as it is, a number as Number to text writes it by default
//   (an integer's every digit, a float's shortest round-trip digits), a bool `true` or `false`,
//   bytes by the slot's bytes rule (Base64, Hex, UTF-8 text, or detected per value: text when the
//   first 64 KiB are readable UTF-8, else Base64). Then the slot's escaping applies to that text
//   alone, never to the template's own: JSON (for inside a string, without the quotes: Format
//   JSON's escapes), XML text (`&`, `<`, `>`, and CR as `&#13;` so a reader keeps it), XML
//   attribute (those, `"` and `'`, and TAB, LF and CR as character references, so a reader keeps
//   them in a value of either quote; the rule a document's older `xml` reads as), URL (every byte
//   but RFC 3986's unreserved characters percent-encoded, upper-case hex), or none. A character
//   XML 1.0 can't hold is refused by both XML rules, as Format XML refuses it.
// - A slot whose input gives no value fails the run naming it, or is written as nothing.
// - A list arrives one item at a time: the slots take single values, so the evaluator runs the op
//   per item (the lifting rule) and the output is a list of texts.
// - In steps: about 64 KiB of the template's text or of a value a step, so a long template or a
//   1 GiB value never holds a slice for long. A small value is made once and copied at each use;
//   a long text escaped by none is shared, not copied, and counted against the output budget all
//   the same.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "core/number_text.h"
#include "engine/op.h"
#include "engine/tree_value.h"
#include "record/json_value.h"
#include "record/text_slots.h"
#include "text/detect.h"

#include <algorithm>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_template_fill;

// The template's text, checked before it's read
constexpr size_t kMaxTemplateBytes = size_t{1} << 20;
constexpr size_t kMaxSlots = 256;
// About this much of a text or a value is read, converted and written a step
constexpr size_t kPiece = 64 * 1024;
// What a piece costs at least, against a step's budget
constexpr uint64_t kPieceCost = 64;

enum class Escape : uint8_t { None, Json, XmlText, XmlAttribute, Url };
enum class Missing : uint8_t { Fail, Empty };

struct Rules {
    Escape escape = Escape::None;
    tree::BytesRule bytes = tree::BytesRule::Base64;
    Missing missing = Missing::Fail;
};

const char* escapeWord(Escape e) {
    switch (e) {
    case Escape::Json:
        return "JSON";
    case Escape::XmlText:
    case Escape::XmlAttribute:
        return "XML";
    case Escape::Url:
        return "URL";
    default:
        return "";
    }
}

bool isXml(Escape e) {
    return e == Escape::XmlText || e == Escape::XmlAttribute;
}

// A byte offset in the template as a character's place, from 1, as the page counts characters
std::string characterAt(const std::string& text, size_t offset) {
    size_t count = 0;
    for (size_t i = 0; i < offset && i < text.size(); ++i) {
        if ((static_cast<uint8_t>(text[i]) & 0xC0) != 0x80) ++count;
    }
    return std::to_string(count + 1);
}

[[noreturn]] void badRules(const std::string& reason) {
    throw InputError(spec::errors::templateSlots, {{"reason", reason}});
}

// The slots' rules, read from their canonical JSON and checked against the template's slots
std::vector<Rules> readRules(const std::string& text, const std::vector<std::string>& names,
                             record::SlotSyntax syntax) {
    record::JsonValue v;
    try {
        v = record::parseJsonValue(text, 4);
    } catch (const record::JsonValueError& e) {
        badRules(e.reason + " at byte " + std::to_string(e.offset));
    }
    if (!v.isArray()) badRules("not an array");
    if (v.items.size() != names.size())
        badRules(std::to_string(v.items.size()) + " rules for " + std::to_string(names.size()) +
                 " slots");
    std::vector<Rules> out(names.size());
    for (size_t k = 0; k < names.size(); ++k) {
        const record::JsonValue& r = v.items[k];
        const std::string where = "rule " + std::to_string(k + 1);
        if (!r.isObject()) badRules(where + " isn't an object");
        const record::JsonValue* name = r.find("name");
        if (!name || !name->isString() || name->text != names[k])
            badRules(where + " isn't for " + record::slotWord(names[k], syntax));
        for (const auto& [field, value] : r.members) {
            if (field == "name") continue;
            const std::string& t = value.text;
            if (!value.isString()) badRules(where + ": " + field + " isn't a word");
            if (field == "escape") {
                if (t == "none")
                    out[k].escape = Escape::None;
                else if (t == "json")
                    out[k].escape = Escape::Json;
                else if (t == "xmlText")
                    out[k].escape = Escape::XmlText;
                // The one XML rule there was: the attribute's escapes are a superset of it
                else if (t == "xmlAttribute" || t == "xml")
                    out[k].escape = Escape::XmlAttribute;
                else if (t == "url")
                    out[k].escape = Escape::Url;
                else
                    badRules(where + ": no escaping " + t);
            } else if (field == "bytes") {
                if (t == "base64")
                    out[k].bytes = tree::BytesRule::Base64;
                else if (t == "hex")
                    out[k].bytes = tree::BytesRule::Hex;
                else if (t == "text")
                    out[k].bytes = tree::BytesRule::Text;
                else if (t == "detect")
                    out[k].bytes = tree::BytesRule::Detect;
                else
                    badRules(where + ": no bytes rule " + t);
            } else if (field == "missing") {
                if (t == "fail")
                    out[k].missing = Missing::Fail;
                else if (t == "empty")
                    out[k].missing = Missing::Empty;
                else
                    badRules(where + ": no missing rule " + t);
            } else {
                badRules(where + ": an unknown field " + field);
            }
        }
    }
    return out;
}

// Bytes read as text when the first 64 KiB are readable UTF-8 (Detect encoding's check), else
// as Base64: the Tree node's rule, per value
tree::BytesRule detected(const Rope& v) {
    const auto size = static_cast<size_t>(std::min<uint64_t>(text::detect::kWindow, v.size()));
    std::vector<uint8_t> sample(size);
    if (size) v.read(0, size, sample.data());
    return text::detect::isPlainUtf8(sample.data(), size, v.size() > size)
               ? tree::BytesRule::Text
               : tree::BytesRule::Base64;
}

// "U+0001": a code point in an error's words
std::string codePoint(uint32_t cp) {
    static const char* hex = "0123456789ABCDEF";
    std::string digits;
    for (int shift = cp > 0xFFFF ? 20 : 12; shift >= 0; shift -= 4)
        digits += hex[(cp >> shift) & 15];
    return "U+" + digits;
}

// A code point XML 1.0 holds (its Char production)
bool xmlChar(uint32_t cp) {
    return cp == 0x9 || cp == 0xA || cp == 0xD || (cp >= 0x20 && cp <= 0xD7FF) ||
           (cp >= 0xE000 && cp <= 0xFFFD) || (cp >= 0x10000 && cp <= 0x10FFFF);
}

// The bytes an escaping stops at: everything else is copied as it is, a run at a time
struct Stops {
    bool at[256] = {};
};

bool unreserved(uint8_t c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' ||
           c == '.' || c == '_' || c == '~';
}

Stops makeStops(Escape e, bool validate) {
    Stops s;
    for (int c = 0; c < 256; ++c) {
        bool stop = validate && c >= 0x80;
        switch (e) {
        case Escape::None:
            break;
        case Escape::Json:
            stop = stop || c == '"' || c == '\\' || c < 0x20;
            break;
        case Escape::XmlText:
            stop = stop || c == '&' || c == '<' || c == '>' || c < 0x20;
            break;
        case Escape::XmlAttribute:
            stop = stop || c == '&' || c == '<' || c == '>' || c == '"' || c == '\'' || c < 0x20;
            break;
        case Escape::Url:
            stop = !unreserved(static_cast<uint8_t>(c));
            break;
        }
        s.at[c] = stop;
    }
    return s;
}

const Stops& stopsFor(Escape e, bool validate) {
    static const Stops table[5][2] = {
        {makeStops(Escape::None, false), makeStops(Escape::None, true)},
        {makeStops(Escape::Json, false), makeStops(Escape::Json, true)},
        {makeStops(Escape::XmlText, false), makeStops(Escape::XmlText, true)},
        {makeStops(Escape::XmlAttribute, false), makeStops(Escape::XmlAttribute, true)},
        {makeStops(Escape::Url, false), makeStops(Escape::Url, true)},
    };
    return table[static_cast<int>(e)][validate ? 1 : 0];
}

// One slot's value as text, in pieces: its text made (a value's own text, or its bytes as Base64,
// Hex or UTF-8), then escaped by the slot's rule. A UTF-8 sequence cut by a piece's end is carried
// into the next, so every check sees whole characters.
class ValueWriter {
public:
    ValueWriter(const std::string& name, const Rules& rules, ValueType type, const Rope& value,
                tree::BytesRule bytes)
        : word_(name), escape_(rules.escape), value_(value), bytes_(bytes) {
        if (type == ValueType::Number) {
            std::vector<uint8_t> b(static_cast<size_t>(value.size()));
            if (!b.empty()) value.read(0, b.size(), b.data());
            number::ReadResult r = number::read(b);
            if (r.why == "numberKind")
                throw InputError(engine_errors::numberKind, {{"kind", std::to_string(r.kind)}});
            if (!r.why.empty()) throw InputError(engine_errors::numberInvalid, {});
            std::string why = number::toText(r.value, number::TextOptions{}, small_);
            if (!why.empty()) throw std::logic_error("a number's decimal text: " + why);
            fromSmall_ = true;
        } else if (type == ValueType::Bool) {
            uint8_t b = 0;
            if (value.size() == 1) value.read(0, 1, &b);
            small_ = b ? "true" : "false";
            fromSmall_ = true;
        } else if (type != ValueType::Text && type != ValueType::Bytes) {
            throw std::logic_error("a slot takes a text, a number, a bool or bytes");
        }
        encoded_ = type == ValueType::Bytes && bytes_ != tree::BytesRule::Text;
        // Text the slot's own reading must find valid: bytes read as UTF-8, and any text JSON or
        // XML has to hold
        const bool asText = type == ValueType::Bytes && bytes_ == tree::BytesRule::Text;
        validate_ = asText || escape_ == Escape::Json || isXml(escape_);
        utf8Error_ = asText ? &spec::errors::slotBytesNotUtf8 : &spec::errors::slotNotUtf8;
        stops_ = &stopsFor(escape_, validate_);
    }

    // Whether the value goes in as it is: a text with nothing to check or escape
    bool asIs() const { return !fromSmall_ && !encoded_ && !validate_ && escape_ == Escape::None; }
    // Whether the whole value is made in one piece (and so can be kept for the slot's next use)
    bool small() const { return fromSmall_ || value_.size() <= kPiece; }

    // Appends about `n` bytes' worth of the value to `dst`, `work` the bytes it read; true when
    // it's all made
    bool step(std::string& dst, size_t n, uint64_t& work) {
        if (fromSmall_) {
            convert(reinterpret_cast<const uint8_t*>(small_.data()), small_.size(), true, dst);
            work = small_.size();
            return true;
        }
        const uint64_t size = value_.size();
        size_t take = static_cast<size_t>(std::min<uint64_t>(std::max<size_t>(n, 3), size - at_));
        // Base64 a whole group of three at a time but at the value's end
        if (encoded_ && bytes_ == tree::BytesRule::Base64 && at_ + take < size) take -= take % 3;
        raw_.resize(take);
        if (take) value_.read(at_, take, raw_.data());
        at_ += take;
        work = take;
        const bool last = at_ == size;
        if (!encoded_) {
            convert(raw_.data(), raw_.size(), last, dst);
            return last;
        }
        // Base64 and Hex are ASCII that only URL escaping changes
        std::string& text = escape_ == Escape::Url ? text_ : dst;
        if (escape_ == Escape::Url) text_.clear();
        if (bytes_ == tree::BytesRule::Hex)
            hexInto(text, raw_.data(), raw_.size());
        else
            base64Into(text, raw_.data(), raw_.size(), last);
        if (escape_ == Escape::Url)
            convert(reinterpret_cast<const uint8_t*>(text_.data()), text_.size(), last, dst);
        return last;
    }

private:
    static void hexInto(std::string& out, const uint8_t* p, size_t n) {
        static const char* hex = "0123456789abcdef";
        size_t at = out.size();
        out.resize(at + 2 * n);
        char* o = out.data() + at;
        for (size_t i = 0; i < n; ++i) {
            *o++ = hex[p[i] >> 4];
            *o++ = hex[p[i] & 15];
        }
    }

    static void base64Into(std::string& out, const uint8_t* p, size_t n, bool last) {
        static const char* abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        const size_t whole = n / 3, rest = n % 3;
        const size_t at = out.size();
        out.resize(at + 4 * whole + (last && rest ? 4 : 0));
        char* o = out.data() + at;
        size_t i = 0;
        for (; i + 3 <= n; i += 3) {
            uint32_t x = (uint32_t{p[i]} << 16) | (uint32_t{p[i + 1]} << 8) | p[i + 2];
            *o++ = abc[x >> 18];
            *o++ = abc[(x >> 12) & 63];
            *o++ = abc[(x >> 6) & 63];
            *o++ = abc[x & 63];
        }
        if (!last || i == n) return;
        uint32_t x = uint32_t{p[i]} << 16;
        if (i + 1 < n) x |= uint32_t{p[i + 1]} << 8;
        *o++ = abc[x >> 18];
        *o++ = abc[(x >> 12) & 63];
        *o++ = i + 1 < n ? abc[(x >> 6) & 63] : '=';
        *o++ = '=';
    }

    [[noreturn]] void notUtf8() const {
        std::vector<ErrorValue> values{{"slot", word_}};
        if (utf8Error_ == &spec::errors::slotNotUtf8)
            values.push_back({"escape", escapeWord(escape_)});
        throw InputError(*utf8Error_, std::move(values));
    }

    [[noreturn]] void notXml(uint32_t cp) const {
        throw InputError(spec::errors::slotXmlChar, {{"slot", word_}, {"char", codePoint(cp)}});
    }

    static void percent(uint8_t c, std::string& dst) {
        static const char* hex = "0123456789ABCDEF";
        const char e[3] = {'%', hex[c >> 4], hex[c & 15]};
        dst.append(e, 3);
    }

    // One whole character, its bytes `p[0..n)`, checked and escaped
    void character(const uint8_t* p, size_t n, uint32_t cp, std::string& dst) const {
        if (isXml(escape_) && !xmlChar(cp)) notXml(cp);
        if (escape_ == Escape::Url) {
            for (size_t i = 0; i < n; ++i) percent(p[i], dst);
            return;
        }
        dst.append(reinterpret_cast<const char*>(p), n);
    }

    // A byte the slot's escaping stops at, but for a character past ASCII when it's checked
    void escaped(uint8_t c, std::string& dst) const {
        switch (escape_) {
        case Escape::None:
            dst += static_cast<char>(c);
            return;
        case Escape::Json:
            switch (c) {
            case '"':
                dst.append("\\\"", 2);
                return;
            case '\\':
                dst.append("\\\\", 2);
                return;
            case '\b':
                dst.append("\\b", 2);
                return;
            case '\f':
                dst.append("\\f", 2);
                return;
            case '\n':
                dst.append("\\n", 2);
                return;
            case '\r':
                dst.append("\\r", 2);
                return;
            case '\t':
                dst.append("\\t", 2);
                return;
            default: {
                static const char* hex = "0123456789abcdef";
                const char e[6] = {'\\', 'u', '0', '0', hex[c >> 4], hex[c & 15]};
                dst.append(e, 6);
                return;
            }
            }
        case Escape::XmlText:
        case Escape::XmlAttribute:
            switch (c) {
            case '&':
                dst.append("&amp;", 5);
                return;
            case '<':
                dst.append("&lt;", 4);
                return;
            case '>':
                dst.append("&gt;", 4);
                return;
            // A CR a reader would fold into the line's end, kept by its reference
            case '\r':
                dst.append("&#13;", 5);
                return;
            default:
                break;
            }
            if (escape_ == Escape::XmlAttribute) {
                // A reader turns a TAB or LF in an attribute into a space: kept by its reference
                switch (c) {
                case '"':
                    dst.append("&quot;", 6);
                    return;
                case '\'':
                    dst.append("&apos;", 6);
                    return;
                case '\t':
                    dst.append("&#9;", 4);
                    return;
                case '\n':
                    dst.append("&#10;", 5);
                    return;
                default:
                    break;
                }
            }
            if (!xmlChar(c)) notXml(c);
            dst += static_cast<char>(c);
            return;
        case Escape::Url:
            percent(c, dst);
            return;
        }
    }

    // Bytes percent-encoded but for the unreserved ones, with nothing to check: written straight
    // into room made for the longest result
    static void urlInto(const uint8_t* p, size_t n, std::string& dst) {
        static const char* hex = "0123456789ABCDEF";
        const bool* stop = stopsFor(Escape::Url, false).at;
        const size_t at = dst.size();
        dst.resize(at + 3 * n);
        char* o = dst.data() + at;
        for (size_t i = 0; i < n; ++i) {
            const uint8_t c = p[i];
            if (!stop[c]) {
                *o++ = static_cast<char>(c);
            } else {
                *o++ = '%';
                *o++ = hex[c >> 4];
                *o++ = hex[c & 15];
            }
        }
        dst.resize(static_cast<size_t>(o - dst.data()));
    }

    // A piece of the value's text: checked as UTF-8 where the slot needs it, escaped, appended
    void convert(const uint8_t* p, size_t n, bool last, std::string& dst) {
        if (escape_ == Escape::Url && !validate_) {
            urlInto(p, n, dst);
            return;
        }
        size_t i = 0;
        // A character the last piece cut: completed from this one's first bytes
        while (carried_.size() && i < n) {
            carried_.push_back(p[i++]);
            if (whole(carried_.data(), carried_.size(), dst)) carried_.clear();
        }
        const bool* stop = stops_->at;
        while (i < n) {
            size_t j = i;
            while (j < n && !stop[p[j]]) ++j;
            if (j > i) dst.append(reinterpret_cast<const char*>(p + i), j - i);
            i = j;
            if (i == n) break;
            const uint8_t c = p[i];
            if (c < 0x80 || !validate_) {
                escaped(c, dst);
                ++i;
                continue;
            }
            const size_t len = c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : c >= 0xC0 ? 2 : 1;
            if (i + len > n) {
                // Cut by the piece's end: kept for the next one
                carried_.assign(p + i, p + n);
                if (!sequencePrefix(carried_.data(), carried_.size())) notUtf8();
                break;
            }
            if (!whole(p + i, len, dst)) notUtf8();
            i += len;
        }
        if (last && !carried_.empty()) notUtf8();
    }

    // The decoded code point of a whole UTF-8 sequence `p[0..n)`, escaped into `dst`; false when
    // it isn't one yet (a prefix), and a refusal when it can't become one
    bool whole(const uint8_t* p, size_t n, std::string& dst) const {
        const size_t len = p[0] >= 0xF0 ? 4 : p[0] >= 0xE0 ? 3 : p[0] >= 0xC0 ? 2 : 1;
        if (!sequencePrefix(p, std::min(n, len))) notUtf8();
        if (n < len) return false;
        uint32_t cp = len == 2 ? p[0] & 0x1F : len == 3 ? p[0] & 0x0F : p[0] & 0x07;
        for (size_t k = 1; k < len; ++k) cp = (cp << 6) | (p[k] & 0x3F);
        character(p, len, cp, dst);
        return true;
    }

    // Whether `p[0..n)` starts a well-formed UTF-8 sequence (RFC 3629's table: no overlong forms,
    // no surrogates, nothing past U+10FFFF)
    static bool sequencePrefix(const uint8_t* p, size_t n) {
        const uint8_t a = p[0];
        if (a < 0xC2 || a > 0xF4) return false;
        if (n < 2) return true;
        const uint8_t b = p[1];
        uint8_t lo = 0x80, hi = 0xBF;
        if (a == 0xE0) lo = 0xA0;
        if (a == 0xED) hi = 0x9F;
        if (a == 0xF0) lo = 0x90;
        if (a == 0xF4) hi = 0x8F;
        if (b < lo || b > hi) return false;
        for (size_t k = 2; k < n; ++k) {
            if ((p[k] & 0xC0) != 0x80) return false;
        }
        return true;
    }

    std::string word_; // the slot as its errors write it
    Escape escape_;
    Rope value_;
    tree::BytesRule bytes_;
    bool fromSmall_ = false, encoded_ = false, validate_ = false;
    const ErrorId* utf8Error_ = nullptr;
    const Stops* stops_ = nullptr;
    std::string small_;
    uint64_t at_ = 0;
    std::vector<uint8_t> raw_;
    std::string text_;
    std::vector<uint8_t> carried_;
};

class Fill : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx.checkCancel();
        if (!started_) start(ctx);
        ChunkSink& out = ctx.out(spec::outputs::out);
        uint64_t budget = bytes;
        while (piece_ < slots_.pieces.size()) {
            if (!budget) return false;
            ctx.checkCancel();
            const size_t n = static_cast<size_t>(std::min<uint64_t>(budget, kPiece));
            // The bytes read and written count against the budget, and a piece at least a little,
            // so a template of many short pieces still takes few steps and none takes long
            uint64_t work = 0;
            const auto& piece = slots_.pieces[piece_];
            if (!piece.slot) {
                const size_t take = std::min(n, piece.text.size() - at_);
                out.write(reinterpret_cast<const uint8_t*>(piece.text.data()) + at_, take);
                at_ += take;
                work = take;
                if (at_ == piece.text.size()) next();
            } else if (!values_[piece.index].present) {
                next();
            } else {
                work = value(out, piece.index, n);
            }
            budget -= std::min<uint64_t>(budget, std::max<uint64_t>(work, kPieceCost));
            // The budget holds the whole text, a shared value's bytes too: a slot used a million
            // times is a million copies to whatever reads the text
            if (out.written() > out.budget())
                throw LimitError(engine_errors::limitOutput, {{"budget", byteCount(out.budget())}});
        }
        return true;
    }

private:
    struct Slot {
        bool present = false;
        ValueType type = ValueType::Bytes;
        Rope value;
        tree::BytesRule bytes = tree::BytesRule::Base64; // the rule, detected where it's Detect
        // A small value's text, made at its first use and copied at every use after it
        bool made = false;
        std::string text;
    };

    // Writes about `n` bytes of slot k's value; the work it took
    uint64_t value(ChunkSink& out, size_t k, size_t n) {
        Slot& s = values_[k];
        uint64_t work = 0;
        if (s.made) {
            out.write(reinterpret_cast<const uint8_t*>(s.text.data()), s.text.size());
            next();
            return s.text.size();
        }
        if (!writer_)
            writer_ = std::make_unique<ValueWriter>(record::slotWord(slots_.names[k], syntax_),
                                                    rules_[k], s.type, s.value, s.bytes);
        if (writer_->small()) {
            writer_->step(s.text, SIZE_MAX, work);
            s.made = true;
            out.write(reinterpret_cast<const uint8_t*>(s.text.data()), s.text.size());
            next();
            return work + s.text.size();
        }
        if (writer_->asIs()) {
            // A long text as it is: shared with the input, not copied
            out.appendShared(s.value);
            next();
            return 0;
        }
        buf_.clear();
        const bool done = writer_->step(buf_, n, work);
        out.write(reinterpret_cast<const uint8_t*>(buf_.data()), buf_.size());
        if (done) next();
        return work + buf_.size();
    }

    void start(OpContext& ctx) {
        started_ = true;
        auto p = spec::readParams(ctx.params);
        if (p.template_.size() > kMaxTemplateBytes)
            throw LimitError(spec::errors::templateSize, {{"limit", byteCount(kMaxTemplateBytes)}});
        syntax_ = syntaxOf(p.syntax);
        try {
            slots_ = record::parseTextSlots(p.template_, syntax_, true);
        } catch (const record::SlotError& e) {
            refuse(e, characterAt(p.template_, e.offset));
        }
        if (slots_.names.size() > kMaxSlots)
            throw LimitError(spec::errors::templateSlotsMax,
                             {{"limit", std::to_string(kMaxSlots)}});
        rules_ = readRules(p.slots, slots_.names, syntax_);
        values_.resize(slots_.names.size());
        for (size_t k = 0; k < slots_.names.size(); ++k) {
            Slot& s = values_[k];
            const Value& v = ctx.input(spec::inputs::slot1 + k);
            s.present = v.present();
            if (!s.present) {
                if (rules_[k].missing == Missing::Fail)
                    throw InputError(spec::errors::slotMissing,
                                     {{"slot", record::slotWord(slots_.names[k], syntax_)}});
                continue;
            }
            s.type = ctx.inputType(spec::inputs::slot1 + k);
            s.value = v.rope();
            s.bytes = rules_[k].bytes;
            if (s.type == ValueType::Bytes && s.bytes == tree::BytesRule::Detect)
                s.bytes = detected(s.value);
        }
    }

    static record::SlotSyntax syntaxOf(spec::Syntax s) {
        switch (s) {
        case spec::Syntax::shell:
            return record::SlotSyntax::Shell;
        case spec::Syntax::brace:
            return record::SlotSyntax::Brace;
        case spec::Syntax::mustache:
            return record::SlotSyntax::Mustache;
        case spec::Syntax::percent:
            return record::SlotSyntax::Percent;
        default:
            return record::SlotSyntax::Dollar;
        }
    }

    // A template the syntax refuses, in words naming the syntax's own marks
    [[noreturn]] void refuse(const record::SlotError& e, const std::string& position) const {
        using namespace spec::errors;
        const record::SlotMarks m = record::slotMarks(syntax_);
        if (e.name == "slotUnclosed" && m.escape.empty())
            throw InputError(slotUnclosedTag,
                             {{"position", position}, {"close", std::string(m.close)}});
        if (e.name == "slotUnclosed")
            throw InputError(slotUnclosed, {{"position", position},
                                            {"open", std::string(m.open)},
                                            {"close", std::string(m.close)},
                                            {"escape", std::string(m.escape)}});
        if (e.name == "slotStray")
            throw InputError(slotStray, {{"position", position}, {"char", "}"}, {"escape", "}}"}});
        if (e.name == "slotTag") throw InputError(slotTag, {{"position", position}});
        throw InputError(slotName, {{"position", position}});
    }

    void next() {
        ++piece_;
        at_ = 0;
        writer_.reset();
    }

    bool started_ = false;
    record::SlotSyntax syntax_ = record::SlotSyntax::Dollar;
    record::TextSlots slots_;
    std::vector<Rules> rules_;
    std::vector<Slot> values_;
    size_t piece_ = 0, at_ = 0;
    std::unique_ptr<ValueWriter> writer_;
    std::string buf_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_template_fill, Fill)

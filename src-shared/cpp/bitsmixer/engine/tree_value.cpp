#include "tree_value.h"

#include "engine/list.h"

#include "core/floats.h"
#include "core/number.h"
#include "record/convert.h"
#include "record/edit.h"
#include "record/format.h"
#include "record/record.h"
#include "record/tree_record.h"
#include "text/detect.h"

#include <algorithm>
#include <cmath>

namespace bineye::bitsmixer::tree {

namespace {

// A value read a piece at a time
constexpr size_t kPiece = 64 * 1024;

// JSON's escapes of a string's characters (Format JSON's), without the quotes
void escapeInto(std::string& out, std::string_view s) {
    static const char* hex = "0123456789abcdef";
    for (unsigned char c : s) {
        switch (c) {
        case '"':
            out += "\\\"";
            break;
        case '\\':
            out += "\\\\";
            break;
        case '\b':
            out += "\\b";
            break;
        case '\f':
            out += "\\f";
            break;
        case '\n':
            out += "\\n";
            break;
        case '\r':
            out += "\\r";
            break;
        case '\t':
            out += "\\t";
            break;
        default:
            if (c < 0x20) {
                out += "\\u00";
                out += hex[c >> 4];
                out += hex[c & 15];
            } else {
                out += static_cast<char>(c);
            }
        }
    }
}

std::string readAll(const Rope& v) {
    std::string s(static_cast<size_t>(v.size()), '\0');
    if (!s.empty()) v.read(0, s.size(), reinterpret_cast<uint8_t*>(s.data()));
    return s;
}

void base64Into(std::string& out, const uint8_t* p, size_t n, bool last) {
    static const char* abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    size_t i = 0;
    for (; i + 3 <= n; i += 3) {
        uint32_t x = (uint32_t{p[i]} << 16) | (uint32_t{p[i + 1]} << 8) | p[i + 2];
        out += abc[x >> 18];
        out += abc[(x >> 12) & 63];
        out += abc[(x >> 6) & 63];
        out += abc[x & 63];
    }
    if (!last || i == n) return;
    uint32_t x = uint32_t{p[i]} << 16;
    if (i + 1 < n) x |= uint32_t{p[i + 1]} << 8;
    out += abc[x >> 18];
    out += abc[(x >> 12) & 63];
    out += i + 1 < n ? abc[(x >> 6) & 63] : '=';
    out += '=';
}

void hexInto(std::string& out, const uint8_t* p, size_t n) {
    static const char* hex = "0123456789abcdef";
    for (size_t i = 0; i < n; ++i) {
        out += hex[p[i] >> 4];
        out += hex[p[i] & 15];
    }
}

// A number value's text as JSON writes it: an integer's decimal digits, exactly; a float the
// shortest text that reads back to it, with `.0` when it has neither a fraction nor an exponent
// (it stays a float), refused when it's infinite or NaN
std::string numberText(const Rope& v) {
    std::string bytes = readAll(v);
    std::vector<uint8_t> b(bytes.begin(), bytes.end());
    number::ReadResult r = number::read(b);
    if (!r.why.empty()) throw Refusal{"treeSlotType", {{"type", "number"}}};
    if (r.value.kind == number::Kind::Float) {
        if (!std::isfinite(r.value.f)) throw Refusal{"treeNonFinite"};
        char buf[40];
        char* end = floats::shortest(buf, buf + sizeof buf, r.value.f);
        std::string t(buf, end);
        if (t.find_first_of(".eE") == std::string::npos) t += ".0";
        return t;
    }
    return number::text(b);
}

BytesRule resolveBytesRule(const Rope& v, BytesRule rule) {
    if (rule != BytesRule::Detect) return rule;
    const auto size = static_cast<size_t>(std::min<uint64_t>(text::detect::kWindow, v.size()));
    std::vector<uint8_t> sample(size);
    if (size) v.read(0, size, sample.data());
    return text::detect::isPlainUtf8(sample.data(), size, v.size() > size) ? BytesRule::Text
                                                                           : BytesRule::Base64;
}

// Bytes as text by the rule
std::string bytesText(const Rope& v, BytesRule rule) {
    rule = resolveBytesRule(v, rule);
    std::string s = readAll(v);
    if (rule == BytesRule::Text) {
        if (!record::validUtf8(s)) throw Refusal{"treeNotUtf8"};
        return s;
    }
    std::string out;
    const auto* p = reinterpret_cast<const uint8_t*>(s.data());
    if (rule == BytesRule::Hex)
        hexInto(out, p, s.size());
    else
        base64Into(out, p, s.size(), true);
    return out;
}

} // namespace

std::string typeWord(ValueType t, const Rope& v) {
    if (t == ValueType::List) {
        if (auto info = list::readInfo(v))
            return "list<" + std::string(valueTypeName(info->item)) + ">";
        return "list";
    }
    return valueTypeName(t);
}

std::string scalarText(const Rope& v, ValueType t, BytesRule rule) {
    switch (t) {
    case ValueType::Text: {
        std::string s = readAll(v);
        if (!record::validUtf8(s)) throw Refusal{"treeNotUtf8"};
        return s;
    }
    case ValueType::Number:
        return numberText(v);
    case ValueType::Bool: {
        uint8_t b = 0;
        if (v.size() == 1) v.read(0, 1, &b);
        return b ? "true" : "false";
    }
    case ValueType::Bytes:
        return bytesText(v, rule);
    default:
        throw Refusal{"treeSlotType", {{"type", typeWord(t, v)}}};
    }
}

std::string scalarJson(const Rope& v, ValueType t, BytesRule rule) {
    switch (t) {
    case ValueType::Number:
    case ValueType::Bool:
        return scalarText(v, t, rule);
    case ValueType::Text:
    case ValueType::Bytes: {
        std::string out = "\"";
        escapeInto(out, scalarText(v, t, rule));
        out += '"';
        return out;
    }
    default:
        throw Refusal{"treeSlotType", {{"type", typeWord(t, v)}}};
    }
}

// ---- ValueJson --------------------------------------------------------------------------------

struct ValueJson::Impl {
    Rope v;
    ValueType t;
    BytesRule rule;
    bool minify;
    std::string buf;
    // A string a piece at a time: its next byte, and whether the quote is open
    uint64_t at = 0;
    bool open = false;
    // A record
    std::unique_ptr<record::Reader> reader;
    std::unique_ptr<record::ItemText> item;
    std::unique_ptr<record::XmlJsonRun> xml;
    // A list
    std::unique_ptr<list::Reader> items;
    uint64_t next = 0;

    Impl(Rope value, ValueType type, BytesRule r, bool m)
        : v(std::move(value)), t(type), rule(r), minify(m) {}

    // One piece of a long string (a text, or bytes by their rule); true at its end
    bool piece() {
        if (!open) {
            if (t == ValueType::Bytes) rule = resolveBytesRule(v, rule);
            buf += '"';
            open = true;
        }
        uint64_t size = v.size();
        size_t n = static_cast<size_t>(std::min<uint64_t>(kPiece, size - at));
        bool textual = t == ValueType::Text || rule == BytesRule::Text;
        if (rule == BytesRule::Base64 && t == ValueType::Bytes && at + n < size)
            n -= n % 3; // whole groups until the last piece
        std::string p(n, '\0');
        if (n) v.read(at, n, reinterpret_cast<uint8_t*>(p.data()));
        if (textual) {
            // A character cut at the piece's end waits for the next piece
            if (at + n < size) {
                size_t cut = n;
                for (size_t k = 1; k <= 3 && k <= n; ++k) {
                    auto c = static_cast<unsigned char>(p[n - k]);
                    if ((c & 0xC0) == 0x80) continue;
                    size_t len = c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : c >= 0xC0 ? 2 : 1;
                    if (len > k) cut = n - k;
                    break;
                }
                p.resize(cut);
                n = cut;
            }
            if (!record::validUtf8(p)) throw Refusal{"treeNotUtf8"};
            escapeInto(buf, p);
        } else if (rule == BytesRule::Hex) {
            hexInto(buf, reinterpret_cast<const uint8_t*>(p.data()), n);
        } else {
            base64Into(buf, reinterpret_cast<const uint8_t*>(p.data()), n, at + n == size);
        }
        at += n;
        if (at < size) return false;
        buf += '"';
        return true;
    }

    bool step(uint64_t steps, ChunkSink& out) {
        switch (t) {
        case ValueType::Text:
        case ValueType::Bytes:
            while (steps--) {
                bool done = piece();
                record::flushText(buf, out);
                if (done) return true;
            }
            return false;
        case ValueType::Record:
            return recordStep(steps, out);
        case ValueType::List:
            return listStep(steps, out);
        default:
            buf += scalarJson(v, t, rule);
            record::flushText(buf, out);
            return true;
        }
    }

    bool recordStep(uint64_t steps, ChunkSink& out) {
        try {
            if (!reader) {
                reader = std::make_unique<record::Reader>(v);
                if (!reader->valid()) throw Refusal{"notRecord"};
                if (record::markupFormat(reader->format())) {
                    // XML and HTML by XML to JSON's default convention, so the subtree is
                    // JSON-shaped (spec 4.2)
                    record::XmlJsonOptions o;
                    o.pretty = false;
                    xml = std::make_unique<record::XmlJsonRun>(*reader, o);
                } else {
                    item = std::make_unique<record::ItemText>(*reader, reader->root(), "$", minify);
                }
            }
            if (xml) return xml->step(steps, out);
            bool done = item->step(steps, buf, out);
            record::flushText(buf, out);
            return done;
        } catch (const record::FormatError& e) {
            if (e.name == "tooDeep") throw Refusal{"treeDepth"};
            throw Refusal{e.name, {{"path", e.path}, {"text", e.text}}};
        } catch (const record::ConvertError& e) {
            if (e.name == "tooDeep") throw Refusal{"treeDepth"};
            throw Refusal{e.name, {{"path", e.path}, {"text", e.text}}};
        }
    }

    bool listStep(uint64_t steps, ChunkSink& out) {
        if (!items) {
            items = std::make_unique<list::Reader>(v);
            buf += '[';
        }
        ValueType it = items->itemType();
        while (steps--) {
            if (next == items->count()) {
                buf += ']';
                record::flushText(buf, out);
                return true;
            }
            if (next) buf += ',';
            buf += scalarJson(items->itemRope(next), it, rule);
            ++next;
            if (buf.size() >= kPiece) record::flushText(buf, out);
        }
        record::flushText(buf, out);
        return false;
    }
};

ValueJson::ValueJson(Rope v, ValueType t, BytesRule rule, bool minify)
    : impl_(std::make_unique<Impl>(std::move(v), t, rule, minify)) {}

ValueJson::~ValueJson() = default;

bool ValueJson::step(uint64_t steps, ChunkSink& out) {
    return impl_->step(steps, out);
}

} // namespace bineye::bitsmixer::tree

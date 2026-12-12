#include "xml_text.h"

#include "record.h"
#include "scalar_text.h"

#include <algorithm>

namespace bineye::record::xml {

namespace {

// A reference at raw[i] (raw[i] == '&'): its character(s) appended, the index after its `;`
// returned. One the parser didn't leave (never, in a record it wrote) is kept as written
size_t reference(std::string_view raw, size_t i, std::string& out) {
    size_t semi = raw.find(';', i + 1);
    if (semi == std::string_view::npos) {
        out += '&';
        return i + 1;
    }
    std::string_view body = raw.substr(i + 1, semi - i - 1);
    if (!body.empty() && body[0] == '#') {
        uint32_t cp = 0;
        bool hex = body.size() > 1 && body[1] == 'x';
        size_t k = hex ? 2 : 1;
        if (k >= body.size()) {
            out.append(raw.substr(i, semi + 1 - i));
            return semi + 1;
        }
        for (; k < body.size(); ++k) {
            char c = body[k];
            uint32_t d;
            if (c >= '0' && c <= '9')
                d = static_cast<uint32_t>(c - '0');
            else if (hex && c >= 'a' && c <= 'f')
                d = static_cast<uint32_t>(c - 'a' + 10);
            else if (hex && c >= 'A' && c <= 'F')
                d = static_cast<uint32_t>(c - 'A' + 10);
            else {
                out.append(raw.substr(i, semi + 1 - i));
                return semi + 1;
            }
            cp = cp * (hex ? 16 : 10) + d;
            if (cp > 0x10FFFF) cp = 0x110000; // stays past the range
        }
        appendUtf8(out, cp);
        return semi + 1;
    }
    char c = predefined(body);
    if (c) {
        out += c;
    } else {
        out.append(raw.substr(i, semi + 1 - i));
    }
    return semi + 1;
}

// Line ends as LF (2.11): CR LF and a lone CR
void newline(std::string_view raw, size_t& i, std::string& out) {
    out += '\n';
    if (raw[i] == '\r' && i + 1 < raw.size() && raw[i + 1] == '\n') ++i;
    ++i;
}

std::string lineEnds(std::string_view raw) {
    std::string out;
    out.reserve(raw.size());
    for (size_t i = 0; i < raw.size();) {
        if (raw[i] == '\r') {
            newline(raw, i, out);
        } else {
            out += raw[i++];
        }
    }
    return out;
}

constexpr std::string_view kCdataOpen = "<![CDATA[";
constexpr std::string_view kCdataClose = "]]>";

} // namespace

char predefined(std::string_view name) {
    if (name == "lt") return '<';
    if (name == "gt") return '>';
    if (name == "amp") return '&';
    if (name == "apos") return '\'';
    if (name == "quot") return '"';
    return 0;
}

std::string fromUtf16(std::string_view raw, bool be) {
    std::string out;
    out.reserve(raw.size());
    auto unit = [&](size_t i) -> uint32_t {
        uint8_t a = static_cast<uint8_t>(raw[i]), b = static_cast<uint8_t>(raw[i + 1]);
        return be ? (uint32_t{a} << 8) | b : (uint32_t{b} << 8) | a;
    };
    for (size_t i = 0; i + 1 < raw.size();) {
        uint32_t u = unit(i);
        i += 2;
        if (u >= 0xD800 && u <= 0xDBFF && i + 1 < raw.size()) {
            uint32_t lo = unit(i);
            if (lo >= 0xDC00 && lo <= 0xDFFF) {
                i += 2;
                appendUtf8(out, 0x10000 + ((u - 0xD800) << 10) + (lo - 0xDC00));
                continue;
            }
        }
        appendUtf8(out, u); // a lone surrogate: U+FFFD
    }
    return out;
}

std::string charData(std::string_view raw) {
    std::string out;
    out.reserve(raw.size());
    for (size_t i = 0; i < raw.size();) {
        char c = raw[i];
        if (c == '&') {
            i = reference(raw, i, out);
        } else if (c == '\r') {
            newline(raw, i, out);
        } else if (c == '<' && raw.substr(i, kCdataOpen.size()) == kCdataOpen) {
            size_t from = i + kCdataOpen.size();
            size_t end = raw.find(kCdataClose, from);
            if (end == std::string_view::npos) end = raw.size();
            out += lineEnds(raw.substr(from, end - from));
            i = std::min(raw.size(), end + kCdataClose.size());
        } else {
            out += c;
            ++i;
        }
    }
    return out;
}

std::string attributeValue(std::string_view quoted, bool tokens) {
    std::string out;
    if (quoted.size() < 2) return out;
    std::string_view raw = quoted.substr(1, quoted.size() - 2);
    out.reserve(raw.size());
    for (size_t i = 0; i < raw.size();) {
        char c = raw[i];
        if (c == '&') {
            i = reference(raw, i, out);
        } else if (c == '\r') {
            // A line end is one space (CR LF too)
            if (i + 1 < raw.size() && raw[i + 1] == '\n') ++i;
            ++i;
            out += ' ';
        } else if (c == '\n' || c == '\t') {
            out += ' ';
            ++i;
        } else {
            out += c;
            ++i;
        }
    }
    if (!tokens) return out;
    // Not CDATA: no space at either end, one between tokens (#x20 only, a reference's too)
    std::string t;
    t.reserve(out.size());
    for (char c : out) {
        if (c == ' ' && (t.empty() || t.back() == ' ')) continue;
        t += c;
    }
    if (!t.empty() && t.back() == ' ') t.pop_back();
    return t;
}

std::string commentText(std::string_view raw) {
    if (raw.size() < 7) return {};
    return lineEnds(raw.substr(4, raw.size() - 7));
}

std::string piData(std::string_view raw) {
    if (raw.size() < 4) return {};
    std::string_view body = raw.substr(2, raw.size() - 4);
    // The target ends at the first white space; the data starts after the white space after it
    size_t i = 0;
    while (i < body.size() && body[i] != ' ' && body[i] != '\t' && body[i] != '\n' &&
           body[i] != '\r')
        ++i;
    while (i < body.size() &&
           (body[i] == ' ' || body[i] == '\t' || body[i] == '\n' || body[i] == '\r'))
        ++i;
    return lineEnds(body.substr(i));
}

std::string itemText(uint8_t kind, uint16_t style, uint8_t flags, std::string_view raw) {
    switch (static_cast<Kind>(kind)) {
    case Kind::Text:
        // No reference and no CR: the text is its bytes
        if (!(flags & kValueEscapes) && !(style & style::kXmlMixed)) return std::string(raw);
        return charData(raw);
    case Kind::CData:
        return charData(raw);
    case Kind::Attribute:
        return attributeValue(raw, (style & style::kXmlTokens) != 0);
    case Kind::Comment:
        return commentText(raw);
    case Kind::PI:
        return piData(raw);
    default:
        // An element, the document, the doctype; an XPath value's text (a query's one-item
        // result) as it is
        return std::string(raw);
    }
}

} // namespace bineye::record::xml

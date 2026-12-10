#include "record.h"
#include "core/floats.h"

#include "fields.h"
#include "html_text.h"
#include "scalar_text.h"
#include "xml_text.h"

#include "core/errors.h"

#include <algorithm>
#include <cctype>
#include <charconv>
#include <cmath>
#include <cstring>
#include <system_error>

namespace bineye::record {

namespace {

void put16(uint8_t* p, uint64_t v) {
    p[0] = static_cast<uint8_t>(v);
    p[1] = static_cast<uint8_t>(v >> 8);
}
void put32(uint8_t* p, uint64_t v) {
    for (int i = 0; i < 4; ++i) p[i] = static_cast<uint8_t>(v >> (8 * i));
}
void put48(uint8_t* p, uint64_t v) {
    for (int i = 0; i < 6; ++i) p[i] = static_cast<uint8_t>(v >> (8 * i));
}
void put64(uint8_t* p, uint64_t v) {
    for (int i = 0; i < 8; ++i) p[i] = static_cast<uint8_t>(v >> (8 * i));
}
uint64_t get(const uint8_t* p, int n) {
    uint64_t v = 0;
    for (int i = n - 1; i >= 0; --i) v = (v << 8) | p[i];
    return v;
}

void putUtf8(std::string& out, uint32_t cp) {
    if (cp < 0x80) {
        out += static_cast<char>(cp);
    } else if (cp < 0x800) {
        out += static_cast<char>(0xC0 | (cp >> 6));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else if (cp < 0x10000) {
        out += static_cast<char>(0xE0 | (cp >> 12));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else {
        out += static_cast<char>(0xF0 | (cp >> 18));
        out += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    }
}

int hexValue(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

// Four hex digits at raw[i]; -1 when they aren't (the parser checked them already)
int32_t hex4(std::string_view raw, size_t i) {
    if (i + 4 > raw.size()) return -1;
    int32_t v = 0;
    for (size_t k = 0; k < 4; ++k) {
        int h = hexValue(raw[i + k]);
        if (h < 0) return -1;
        v = (v << 4) | h;
    }
    return v;
}

} // namespace

void encodeItem(const Item& it, uint8_t* p) {
    std::memset(p, 0, kItemSize);
    p[0] = static_cast<uint8_t>(it.kind);
    p[1] = it.flags;
    put48(p + 2, it.offset);
    put48(p + 8, it.length);
    put16(p + 14, it.style);
    // A Fields record's leaf keeps its table there (Item::table)
    put32(p + 16, !it.container() && it.table ? it.table : it.count);
    put32(p + 20, it.first);
    // XML's (record.h): an element's attributes, the doctype's name's distance; a PI's target is
    // always at offset + 2
    put32(p + 24, it.kind == Kind::Element   ? it.attrs
                  : it.kind == Kind::Doctype ? it.keyAhead
                  : it.kind == Kind::PI      ? 0
                                             : it.keyDelta);
    put32(p + 28, it.keyLength);
}

Item decodeItem(const uint8_t* p) {
    Item it;
    it.kind = static_cast<Kind>(p[0] <= kLastKind ? p[0] : 0);
    it.flags = p[1];
    it.offset = get(p + 2, 6);
    it.length = get(p + 8, 6);
    it.style = static_cast<uint16_t>(get(p + 14, 2));
    it.count = static_cast<uint32_t>(get(p + 16, 4));
    it.first = static_cast<uint32_t>(get(p + 20, 4));
    it.keyDelta = static_cast<uint32_t>(get(p + 24, 4));
    it.keyLength = static_cast<uint32_t>(get(p + 28, 4));
    return it;
}

void encodeComment(const Comment& c, uint8_t* p) {
    std::memset(p, 0, kCommentSize);
    put48(p, c.offset);
    put48(p + 6, c.length);
    p[12] = c.kind;
    p[13] = c.head;
    p[14] = c.tail;
}

Comment decodeComment(const uint8_t* p) {
    Comment c;
    c.offset = get(p, 6);
    c.length = get(p + 6, 6);
    c.kind = p[12];
    c.head = p[13];
    c.tail = p[14];
    if (uint64_t{c.head} + c.tail > c.length) c.head = c.tail = 0;
    return c;
}

void encodeTrailer(const Trailer& t, uint8_t* p) {
    std::memset(p, 0, kTrailerSize);
    std::memcpy(p, "BMR1", 4);
    put16(p + 4, t.versionOf());
    put16(p + 6, t.format);
    put64(p + 8, t.itemCount);
    put64(p + 16, t.root);
    put64(p + 24, t.itemsOffset);
    put32(p + 32, t.maxDepth);
    put32(p + 36, t.flags);
    // YAML's documents; 0 in the other formats, whose trailers are as they were
    if (t.format == kFormatYaml) put32(p + 40, t.documents);
    // HTML's parse errors
    if (t.format == kFormatHtml) put32(p + 40, t.htmlErrors);
    // XML's and HTML's declared encoding, read as UTF-8
    if (markupFormat(t.format) && t.declaredLength) {
        p[44] = static_cast<uint8_t>(std::min<uint32_t>(t.declaredLength, 255));
        std::memcpy(p + 45, t.declared.data(), std::min<size_t>(t.declared.size(), 19));
    }
    // JSON's dialect, and the comment table's entries (XML has none)
    if (t.format == kFormatJson) p[40] = t.dialect;
    if (t.format == kFormatFields) {
        // The block's names and tables (a Fields record has no comments)
        put64(p + 40, t.namesAt);
        put64(p + 48, t.tablesAt);
        put32(p + 56, t.tables);
    } else if (!markupFormat(t.format)) {
        put64(p + 48, t.comments);
    }
}

bool decodeTrailer(const uint8_t* p, Trailer& t) {
    if (std::memcmp(p, "BMR1", 4) != 0) return false;
    t.format = static_cast<uint16_t>(get(p + 6, 2));
    if (t.format < kFormatJson || t.format > kFormatFields) return false;
    t.itemCount = get(p + 8, 8);
    t.root = get(p + 16, 8);
    t.itemsOffset = get(p + 24, 8);
    t.maxDepth = static_cast<uint32_t>(get(p + 32, 4));
    t.flags = static_cast<uint32_t>(get(p + 36, 4));
    t.documents = t.format == kFormatYaml ? static_cast<uint32_t>(get(p + 40, 4)) : 1;
    if (t.format == kFormatHtml) t.htmlErrors = static_cast<uint32_t>(get(p + 40, 4));
    if (markupFormat(t.format) && p[44]) {
        t.declaredLength = p[44];
        t.declared.assign(reinterpret_cast<const char*>(p + 45), std::min<size_t>(p[44], 19));
    }
    t.dialect = t.format == kFormatJson ? p[40] : kDialectJson;
    if (t.dialect > kDialectJson5) return false;
    // Each record has its layout's version (record.h): JSON and JSONC 1, JSON5 and the other
    // formats 2; 3 with comments. Anything else is refused, never misread
    t.version = static_cast<uint16_t>(get(p + 4, 2));
    if (t.format == kFormatFields) {
        // Its block's names and tables, in order, before the items
        t.namesAt = get(p + 40, 8);
        t.tablesAt = get(p + 48, 8);
        t.tables = static_cast<uint32_t>(get(p + 56, 4));
        t.comments = 0;
        t.flags &= ~kTrailerComments;
        if (t.version != kLayoutVersion2 || t.namesAt > t.tablesAt || t.tablesAt > t.itemsOffset)
            return false;
    } else if (t.version == kLayoutVersion3) {
        if (markupFormat(t.format)) return false;
        t.comments = get(p + 48, 8);
        if (!t.comments && !(t.flags & kTrailerComments)) return false;
    } else {
        if (t.version != layoutVersionOf(t.format, t.dialect)) return false;
        t.comments = 0;
        t.flags &= ~kTrailerComments;
    }
    return t.itemCount > 0 && t.root < t.itemCount;
}

const char* kindName(Kind k) {
    switch (k) {
    case Kind::Null:
        return "null";
    case Kind::False:
    case Kind::True:
        return "bool";
    case Kind::Number:
        return "number";
    case Kind::String:
        return "string";
    case Kind::Array:
        return "array";
    case Kind::Object:
        return "object";
    case Kind::Alias:
        return "alias";
    case Kind::Element:
        return "element";
    case Kind::Attribute:
        return "attribute";
    case Kind::Text:
        return "text";
    case Kind::CData:
        return "CDATA section";
    case Kind::Comment:
        return "comment";
    case Kind::PI:
        return "processing instruction";
    case Kind::Doctype:
        return "doctype";
    case Kind::Document:
        return "document";
    }
    return "?";
}

Reader::Reader(const Rope& rope) : rope_(rope) {
    uint64_t size = rope.size();
    if (size < kTrailerSize) return;
    uint8_t buf[kTrailerSize];
    rope.read(size - kTrailerSize, kTrailerSize, buf);
    if (!decodeTrailer(buf, t_)) return;
    // The items, then the comment table, fill the space between the source and the
    // trailer exactly
    if (t_.itemsOffset > size - kTrailerSize) return;
    uint64_t room = size - kTrailerSize - t_.itemsOffset;
    if (t_.comments > room / kCommentSize) return;
    room -= t_.comments * kCommentSize;
    // HTML's parse errors
    if (t_.htmlErrorsKept() > room / kHtmlErrorSize) return;
    room -= t_.htmlErrorsKept() * kHtmlErrorSize;
    if (room / kItemSize != t_.itemCount || room % kItemSize) return;
    valid_ = true;
    if (t_.itemCount <= (UINT64_MAX / kAliasVisitsPerItem)) {
        visitLimit_ = std::max(kMinAliasVisits, t_.itemCount * kAliasVisitsPerItem);
    }
}

void Reader::readAt(SpanPin& span, uint64_t offset, size_t n, uint8_t* dst) const {
    auto inside = [&] {
        return span.data() && offset >= span.start() && offset + n <= span.start() + span.size();
    };
    if (!inside()) span = SpanPin(rope_, offset);
    if (inside()) {
        std::memcpy(dst, span.data() + (offset - span.start()), n);
        return;
    }
    rope_.read(offset, n, dst); // across two pieces
}

Item Reader::rawItem(uint64_t index) const {
    uint8_t buf[kItemSize];
    if (index >= t_.itemCount) return Item{};
    readAt(items_, t_.itemsOffset + index * kItemSize, kItemSize, buf);
    Item it = decodeItem(buf);
    // A value that isn't a record parsed here can't send a read past the source
    if (it.offset > t_.itemsOffset || it.length > t_.itemsOffset - it.offset) return Item{};
    // XML's kinds only in XML. An XML record has no JSON container, alias or null,
    // but a query's results: an XPath string, number or bool (a one-item record), or the synthetic
    // array of its matches
    bool xmlKind = static_cast<uint8_t>(it.kind) >= static_cast<uint8_t>(Kind::Element);
    if (markupFormat(t_.format)) {
        bool value = it.kind == Kind::String || it.kind == Kind::Number || it.kind == Kind::True ||
                     it.kind == Kind::False;
        bool matches = it.kind == Kind::Array && (it.flags & kSynthetic);
        if (!xmlKind && !value && !matches) return Item{};
        // An element's name is after its `<`, a PI's target after its `<?`: a character each, two
        // bytes in UTF-16
        uint32_t unit = (t_.flags & (kTrailerUtf16LE | kTrailerUtf16BE)) ? 2 : 1;
        switch (it.kind) {
        case Kind::Element:
            it.attrs = it.keyDelta;
            it.keyDelta = 0;
            // HTML's implied element has no bytes, so no name in them
            it.keyAhead = it.keyLength ? unit : 0;
            break;
        case Kind::PI:
            it.keyDelta = 0;
            it.keyAhead = 2 * unit;
            break;
        case Kind::Doctype:
            it.keyAhead = it.keyDelta;
            it.keyDelta = 0;
            break;
        default:
            break;
        }
        // A name after the start stays inside the item
        if (it.keyAhead && uint64_t{it.keyAhead} + it.keyLength > it.length) {
            it.keyAhead = 0;
            it.keyLength = 0;
        }
    } else if (xmlKind) {
        return Item{};
    }
    if (t_.format == kFormatFields) {
        // JSON's kinds: a struct, an array, a number, a string (text or bytes), a missing value
        if (it.kind != Kind::Null && it.kind != Kind::Number && it.kind != Kind::String &&
            !it.container())
            return Item{};
        // The name is in the names table, at keyDelta bytes from its start
        uint64_t at = t_.namesAt + it.keyDelta;
        if (it.keyLength && (at > t_.tablesAt || it.keyLength > t_.tablesAt - at))
            it.keyDelta = it.keyLength = 0;
        it.keyAbs = true;
        it.keyBase = t_.namesAt;
        // A leaf's type agrees with its kind; a container has none
        uint8_t type = it.style & style::kFieldTypeMask;
        bool ok = it.kind == Kind::Number   ? field::isInteger(type) || field::isFloat(type)
                  : it.kind == Kind::String ? field::isText(type) || type == field::kBytes
                                            : type == field::kNone;
        if (!ok) it.style &= static_cast<uint16_t>(~style::kFieldTypeMask);
        if (it.kind == Kind::Number && !ok) it.kind = Kind::Null;
        if (it.kind == Kind::String && !ok) it.style |= field::kBytes;
        it.style &= static_cast<uint16_t>(style::kFieldTypeMask | style::kFieldMarks);
        // A number's bytes are its width (a computed one's are its eight in the block); a
        // LEB128's 1 to 10
        bool leb = field::isLeb(type);
        if (it.kind == Kind::Number &&
            (leb ? it.length < 1 || it.length > 10 : it.length != field::width(type))) {
            it.kind = Kind::Null;
            it.style &= static_cast<uint16_t>(~style::kFieldTypeMask);
        }
        // A bit field's bits are inside its bytes' unsigned integer
        if (it.style & style::kFieldBits) {
            uint8_t t = it.style & style::kFieldTypeMask;
            unsigned shift = it.first & 0xFF, count = (it.first >> 8) & 0xFF;
            if (it.kind == Kind::Number && field::isInteger(t) && !leb && !field::isSigned(t) &&
                count >= 1 && shift + count <= 8u * field::width(t)) {
                it.bitShift = static_cast<uint8_t>(shift);
                it.bitWidth = static_cast<uint8_t>(count);
            } else {
                it.style &= static_cast<uint16_t>(~style::kFieldBits);
            }
        }
        if (!it.container()) {
            it.table = it.count <= t_.tables ? it.count : 0;
            it.count = it.first = 0;
        }
        // A name's flags (its JSON text), an integer's, and a query's list of matches; a value's
        // escapes never: a field's value is its bytes, not JSON text
        it.flags &= kFieldsFlags;
    }
    if (!it.keyAbs && it.keyDelta > it.offset) it.keyDelta = it.keyLength = 0;
    // The styles a record of its kind can have: JSON's only in JSON5, a comment's only
    // where the trailer says there are comment strings, and only on a string
    if (t_.format == kFormatJson) {
        uint16_t keep = 0;
        if (t_.dialect == kDialectJson5) {
            keep |= style::kValueMask | style::kKeyMask | style::kNonFinite;
        }
        if (t_.flags & kTrailerComments) keep |= style::kComment | style::kCommentMask;
        it.style &= keep;
    } else if (t_.format == kFormatPlist) {
        // A date's or data's kind on a string, and a number that isn't finite: nothing else
        uint16_t keep = it.kind == Kind::String   ? style::kDateMask
                        : it.kind == Kind::Number ? style::kNonFinite
                                                  : 0;
        it.style &= keep;
    } else if (t_.format == kFormatFields) {
        // Kept above
    } else if (!(t_.flags & kTrailerComments) && !markupFormat(t_.format)) {
        it.style &= static_cast<uint16_t>(~(style::kComment | style::kCommentMask));
    }
    if (it.kind != Kind::String && !markupFormat(t_.format)) {
        it.style &= static_cast<uint16_t>(~(style::kComment | style::kCommentMask));
    }
    // A container's children always come before it (they're written as it closes): a value that
    // says otherwise has no children here, so no walk of it can loop. An alias's anchor comes
    // before it the same way
    if (it.container() && uint64_t{it.first} + it.count > index) it.count = it.first = 0;
    it.attrs = std::min(it.attrs, it.count);
    if (it.kind == Kind::Alias) {
        if (t_.format != kFormatYaml || it.first >= index) return Item{};
        it.count = 0;
    } else if (!it.container()) {
        // A YAML block scalar keeps its indentation in `count`
        bool block = t_.format == kFormatYaml && it.kind == Kind::String &&
                     style::value(it.style) >= style::kLiteral;
        if (!block) it.count = 0;
        it.first = 0;
    }
    return it;
}

Item Reader::item(uint64_t index) const {
    Item a = rawItem(index);
    if (a.kind != Kind::Alias) return a;
    if (++visits_ > visitLimit_) {
        throw LimitError(engine_errors::limitVisits, {{"limit", std::to_string(visitLimit_)}});
    }
    // The anchor's item is never an alias itself (an anchor names a node, not an alias)
    Item t = rawItem(a.first);
    if (t.kind == Kind::Alias) return Item{};
    t.alias = true;
    t.aliasOffset = a.offset;
    t.aliasLength = a.length;
    t.aliasIndex = index;
    t.keyDelta = a.keyDelta;
    t.keyLength = a.keyLength;
    // The name is the alias's: its flags and style, the value's the anchor's
    constexpr uint8_t keyFlags = kDupShadowed | kKeyEscapes | kKeyLoneSurrogate;
    t.flags = static_cast<uint8_t>((t.flags & ~keyFlags) | (a.flags & keyFlags));
    t.style = static_cast<uint16_t>((t.style & ~(style::kKeyMask | style::kComplexKey)) |
                                    (a.style & (style::kKeyMask | style::kComplexKey)));
    return t;
}

std::string Reader::bytes(uint64_t offset, uint64_t n) const {
    std::string s;
    bytesTo(offset, n, s);
    return s;
}

void Reader::bytesTo(uint64_t offset, uint64_t n, std::string& out) const {
    out.clear();
    if (offset > t_.itemsOffset) return;
    n = std::min(n, t_.itemsOffset - offset);
    out.resize(static_cast<size_t>(n));
    if (n) readAt(source_, offset, out.size(), reinterpret_cast<uint8_t*>(out.data()));
}

std::string Reader::source(const std::string& raw) const {
    if (t_.flags & kTrailerUtf16LE) return xml::fromUtf16(raw, false);
    if (t_.flags & kTrailerUtf16BE) return xml::fromUtf16(raw, true);
    return raw;
}

std::string Reader::key(const Item& it) const {
    // HTML's implied element: a name with no bytes
    if (t_.format == kFormatHtml && it.kind == Kind::Element && (it.style & style::kHtmlImplied))
        return htmlKey(it, {});
    if (!it.hasKey()) return {};
    std::string r = bytes(it.keyOffset(), it.keyLength);
    switch (t_.format) {
    case kFormatXml:
        // A name is its characters (XML names have no escapes)
        return source(r);
    case kFormatHtml:
        return htmlKey(it, source(r));
    case kFormatYaml:
        if (it.complexKey()) return r;
        // YAML's empty (null) name (`: v`): its byte is only a place
        if (style::key(it.style) == style::kEmptyKey) return {};
        return yaml::scalarText(r, style::key(it.style), 0);
    case kFormatToml:
        return toml::stringText(r, style::key(it.style));
    case kFormatCsv:
        return csvText(r, style::key(it.style));
    default:
        // JSON5's names: an identifier, or a string in either quotes
        if (t_.dialect == kDialectJson5) return json5::keyText(r, style::key(it.style));
        return unescapeQuoted(r);
    }
}

const char* htmlImpliedName(uint8_t code) {
    static const char* const names[] = {"", "html", "head", "body", "tbody", "tr", "colgroup", "p"};
    return code < 8 ? names[code] : "";
}

void encodeHtmlError(const HtmlError& e, uint8_t* p) {
    std::memset(p, 0, kHtmlErrorSize);
    put48(p, e.offset);
    put16(p + 6, e.code);
    put32(p + 8, e.line);
    put32(p + 12, e.column);
}

HtmlError decodeHtmlError(const uint8_t* p) {
    HtmlError e;
    e.offset = get(p, 6);
    e.code = static_cast<uint16_t>(get(p + 6, 2));
    e.line = static_cast<uint32_t>(get(p + 8, 4));
    e.column = static_cast<uint32_t>(get(p + 12, 4));
    return e;
}

HtmlError Reader::htmlError(uint64_t index) const {
    if (index >= t_.htmlErrorsKept()) return HtmlError{};
    uint8_t buf[kHtmlErrorSize];
    readAt(items_, t_.htmlErrorsOffset() + index * kHtmlErrorSize, kHtmlErrorSize, buf);
    HtmlError e = decodeHtmlError(buf);
    if (e.offset > t_.itemsOffset) e.offset = t_.itemsOffset;
    return e;
}

// HTML's names: the bytes lowercased, then SVG's and MathML's case fixed; an implied
// element's from its code; a processing instruction's target as written
std::string htmlKey(const Item& it, const std::string& src) {
    switch (it.kind) {
    case Kind::Element: {
        if (it.style & style::kHtmlImplied) {
            return htmlImpliedName(static_cast<uint8_t>((it.style & style::kHtmlImpliedMask) >>
                                                        style::kHtmlImpliedShift));
        }
        std::string n = html::lowerName(src);
        uint8_t ns = style::htmlNs(it.style);
        if (ns == html::kNsSvg) {
            std::string_view f = html::svgElementName(n);
            if (!f.empty()) return std::string(f);
        } else if (ns == html::kNsHtml && n == "image") {
            // 13.2.6.4.7: an image start tag is an img element
            return "img";
        }
        return n;
    }
    case Kind::Attribute: {
        std::string n = html::lowerName(src);
        auto c = static_cast<uint16_t>((it.style & style::kHtmlCaseMask) >> style::kHtmlCaseShift);
        std::string_view f = c == 1   ? html::svgAttributeName(n)
                             : c == 2 ? html::mathAttributeName(n)
                                      : std::string_view();
        return f.empty() ? n : std::string(f);
    }
    case Kind::Doctype:
        return html::lowerName(src);
    default:
        return src;
    }
}

// HTML's texts, from an item's bytes (html_text.h)
std::string htmlText(const Item& it, const std::string& src) {
    switch (it.kind) {
    case Kind::Text:
        return html::textOf(src, (it.style & style::kHtmlRaw) != 0);
    case Kind::CData: {
        // `<![CDATA[`, the characters, then `]]>` when it was closed; NUL kept as U+FFFD (the
        // tree's foreign content replaces it)
        std::string_view v = src;
        v = v.size() >= 9 ? v.substr(9) : std::string_view();
        if (v.size() >= 3 && v.substr(v.size() - 3) == "]]>") v.remove_suffix(3);
        return html::normalized(v);
    }
    case Kind::Attribute:
        return html::attrValueOf(src);
    case Kind::Comment: {
        size_t head = it.style & style::kHtmlHeadMask;
        size_t tail = (it.style & style::kHtmlTailMask) >> style::kHtmlTailShift;
        if (head + tail > src.size()) return {};
        return html::normalized(std::string_view(src).substr(head, src.size() - head - tail));
    }
    case Kind::PI: {
        // `<?`, the target, white space, the data, then `?>` or `>`
        std::string_view v = src;
        // The target is ASCII letters, digits, `-` and `_` (13.2.5.73)
        size_t i = std::min<size_t>(2, v.size());
        while (i < v.size() &&
               (std::isalnum(static_cast<unsigned char>(v[i])) || v[i] == '-' || v[i] == '_'))
            ++i;
        while (i < v.size() && html::isSpace(static_cast<uint8_t>(v[i]))) ++i;
        size_t e = v.size();
        if (e > i && v[e - 1] == '>') --e;
        if (e > i && v[e - 1] == '?') --e;
        return html::normalized(v.substr(i, e - i));
    }
    default:
        return src;
    }
}

Comment Reader::comment(uint64_t index) const {
    if (index >= t_.comments) return Comment{};
    uint8_t buf[kCommentSize];
    readAt(items_, t_.commentsOffset() + index * kCommentSize, kCommentSize, buf);
    Comment c = decodeComment(buf);
    // A value that isn't a record parsed here can't send a read past the source
    if (c.offset > t_.itemsOffset || c.length > t_.itemsOffset - c.offset) return Comment{};
    return c;
}

std::string Reader::text(const Item& it) const {
    std::string r = raw(it);
    // A comment (a Comments output's): its text less its markers
    if (it.kind == Kind::String && (it.style & style::kComment) && !markupFormat(t_.format)) {
        auto kind =
            static_cast<uint8_t>(((it.style & style::kCommentMask) >> style::kCommentShift) + 1);
        return commentText(r, commentHead(kind), commentTail(kind));
    }
    switch (t_.format) {
    case kFormatFields:
        return fieldText(it, r);
    case kFormatXml:
        return xml::itemText(it.kind, it.style, it.flags, source(r));
    case kFormatHtml:
        return htmlText(it, source(r));
    case kFormatYaml:
        // Any scalar's text as YAML reads it (a quoted 12 is a string; `!!int "12"` a number)
        if (it.container()) return r;
        return yaml::scalarText(r, style::value(it.style), it.count);
    case kFormatToml:
        return it.kind == Kind::String ? toml::stringText(r, style::value(it.style)) : r;
    case kFormatCsv:
        return it.kind == Kind::String ? csvText(r, style::value(it.style)) : r;
    default:
        if (it.kind != Kind::String) return r;
        return t_.dialect == kDialectJson5 ? json5::stringText(r) : unescapeQuoted(r);
    }
}

std::string Reader::numberText(const Item& it) const {
    if (it.kind != Kind::Number) return {};
    switch (t_.format) {
    case kFormatYaml:
        return yaml::jsonNumber(text(it));
    case kFormatToml:
        return toml::jsonNumber(raw(it));
    case kFormatPlist:
        // NaN and the infinities (`.nan`, `.inf`, `-.inf`): JSON has none
        return it.style & style::kNonFinite ? std::string() : raw(it);
    case kFormatFields:
        // Decoded from its bytes by its type; NaN and the infinities have no JSON
        return fieldNumberText(it, raw(it));
    default:
        // JSON5's: hex, a sign, a leading or trailing dot, Infinity and NaN
        return t_.dialect == kDialectJson5 ? json5::jsonNumber(raw(it)) : raw(it);
    }
}

Reader::NonFinite Reader::nonFinite(const Item& it) const {
    NonFinite out;
    uint8_t type = it.style & style::kFieldTypeMask;
    if (t_.format == kFormatFields && field::isFloat(type)) {
        double d = fieldFloat(type, raw(it));
        out.nan = std::isnan(d);
        out.negative = std::signbit(d);
        return out;
    }
    std::string t = raw(it);
    for (size_t i = 0; i + 2 < t.size() && !out.nan; ++i) {
        out.nan = (t[i] | 0x20) == 'n' && (t[i + 1] | 0x20) == 'a' && (t[i + 2] | 0x20) == 'n';
    }
    out.negative = !t.empty() && t[0] == '-';
    return out;
}

std::string Reader::nonFiniteText(const Item& it) const {
    if (t_.format != kFormatFields) return raw(it);
    NonFinite n = nonFinite(it);
    return n.nan ? ".nan" : n.negative ? "-.inf" : ".inf";
}

std::string csvText(std::string_view raw, uint16_t fieldStyle) {
    if (fieldStyle != style::kDouble || raw.empty() || raw.front() != '"') return std::string(raw);
    // Inside the quotes (a field cut short may have lost its closing one); "" is one quote
    raw.remove_prefix(1);
    if (!raw.empty() && raw.back() == '"') raw.remove_suffix(1);
    std::string out;
    out.reserve(raw.size());
    for (size_t i = 0; i < raw.size(); ++i) {
        out += raw[i];
        if (raw[i] == '"' && i + 1 < raw.size() && raw[i + 1] == '"') ++i;
    }
    return out;
}

std::string unescape(std::string_view raw, bool keepSurrogates) {
    std::string out;
    out.reserve(raw.size());
    for (size_t i = 0; i < raw.size(); ++i) {
        char c = raw[i];
        if (c != '\\' || i + 1 >= raw.size()) {
            out += c;
            continue;
        }
        char e = raw[++i];
        switch (e) {
        case 'b':
            out += '\b';
            break;
        case 'f':
            out += '\f';
            break;
        case 'n':
            out += '\n';
            break;
        case 'r':
            out += '\r';
            break;
        case 't':
            out += '\t';
            break;
        case 'u': {
            int32_t u = hex4(raw, i + 1);
            if (u < 0) {
                out += "\xEF\xBF\xBD";
                break;
            }
            i += 4;
            uint32_t cp = static_cast<uint32_t>(u);
            if (cp >= 0xD800 && cp <= 0xDBFF) {
                // A pair when a low surrogate follows at once
                if (i + 6 < raw.size() && raw[i + 1] == '\\' && raw[i + 2] == 'u') {
                    int32_t lo = hex4(raw, i + 3);
                    if (lo >= 0xDC00 && lo <= 0xDFFF) {
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (static_cast<uint32_t>(lo) - 0xDC00);
                        i += 6;
                        putUtf8(out, cp);
                        break;
                    }
                }
                if (keepSurrogates)
                    putUtf8(out, cp);
                else
                    out += "\xEF\xBF\xBD";
            } else if (cp >= 0xDC00 && cp <= 0xDFFF) {
                if (keepSurrogates)
                    putUtf8(out, cp);
                else
                    out += "\xEF\xBF\xBD";
            } else {
                putUtf8(out, cp);
            }
            break;
        }
        default: // " \ /
            out += e;
        }
    }
    return out;
}

std::string unescapeQuoted(std::string_view quoted, bool keepSurrogates) {
    if (quoted.size() < 2) return {};
    return unescape(quoted.substr(1, quoted.size() - 2), keepSurrogates);
}

void appendNormalizedName(std::string& out, std::string_view s) {
    static const char* hex = "0123456789abcdef";
    out += "['";
    for (unsigned char c : s) {
        switch (c) {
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
        case '\'':
            out += "\\'";
            break;
        case '\\':
            out += "\\\\";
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
    out += "']";
}

uint64_t normalizedNameChars(std::string_view s) {
    uint64_t n = 0;
    for (const unsigned char c : s) {
        if (c == '\b' || c == '\f' || c == '\n' || c == '\r' || c == '\t' || c == '\'' || c == '\\')
            n += 2;
        else if (c < 0x20)
            n += 6;
        else
            n += (c & 0xC0) != 0x80;
    }
    return n;
}

std::string normalizedName(std::string_view s) {
    std::string out;
    appendNormalizedName(out, s);
    return out;
}

// ---- the number value ---------------------------------------------------------------------------

namespace {

constexpr int kWidths[] = {8, 16, 32, 64, 128, 256, 512, 1024};

// A non-negative integer in 32-bit limbs, little-endian
using Limbs = std::vector<uint32_t>;

void mulAdd(Limbs& n, uint32_t mul, uint32_t add) {
    uint64_t carry = add;
    for (auto& l : n) {
        uint64_t v = uint64_t{l} * mul + carry;
        l = static_cast<uint32_t>(v);
        carry = v >> 32;
    }
    if (carry) n.push_back(static_cast<uint32_t>(carry));
}

int bitLength(const Limbs& n) {
    for (size_t i = n.size(); i-- > 0;) {
        if (n[i]) {
            int b = 32;
            while (!(n[i] >> (b - 1))) --b;
            return static_cast<int>(i * 32) + b;
        }
    }
    return 0;
}

// The digits past which an integer's bits aren't worked out exactly (they're far past 1024)
constexpr size_t kMaxExactDigits = 2000;

} // namespace

NumberResult numberValue(std::string_view text) {
    NumberResult r;
    bool negative = !text.empty() && text[0] == '-';
    std::string_view digits = negative ? text.substr(1) : text;
    bool integer = !digits.empty() && std::all_of(digits.begin(), digits.end(),
                                                  [](char c) { return c >= '0' && c <= '9'; });
    if (integer) {
        if (digits.size() > kMaxExactDigits) {
            r.why = "integerTooWide";
            r.detail = "> " + std::to_string(kMaxExactDigits * 3);
            return r;
        }
        Limbs n;
        for (char c : digits) mulAdd(n, 10, static_cast<uint32_t>(c - '0'));
        while (!n.empty() && !n.back()) n.pop_back();
        int bits = bitLength(n);
        if (bits == 0) negative = false; // -0 is the integer 0
        // The bits it needs: a non-negative n its own; -m needs bitLength(m - 1) + 1, since
        // w bits signed hold down to -2^(w-1)
        int need = bits;
        if (negative) {
            Limbs m1 = n;
            for (auto& l : m1) {
                if (l--) break; // borrow until a limb that wasn't 0
            }
            need = bitLength(m1) + 1;
        }
        int width = 0;
        for (int w : kWidths) {
            if (need <= w) {
                width = w;
                break;
            }
        }
        if (!width) {
            r.why = "integerTooWide";
            r.detail = std::to_string(need);
            return r;
        }
        size_t bytes = static_cast<size_t>(width / 8);
        std::vector<uint8_t> mag(bytes, 0);
        for (size_t i = 0; i < bytes; ++i) {
            size_t limb = i / 4;
            mag[i] = limb < n.size() ? static_cast<uint8_t>(n[limb] >> (8 * (i % 4))) : 0;
        }
        if (negative) {
            // Two's complement within the width
            unsigned carry = 1;
            for (auto& b : mag) {
                unsigned v = static_cast<uint8_t>(~b) + carry;
                b = static_cast<uint8_t>(v);
                carry = v >> 8;
            }
        }
        r.value = {0, static_cast<uint8_t>(negative ? 1 : 0), static_cast<uint8_t>(width & 0xFF),
                   static_cast<uint8_t>(width >> 8)};
        r.value.insert(r.value.end(), mag.begin(), mag.end());
        return r;
    }
    double d = 0;
    auto res = floats::parse(text.data(), text.data() + text.size(), d);
    if (res.ec == std::errc::result_out_of_range) {
        // Past the range (1e400), or under it (1e-400): the first is refused, the second rounds
        // to zero, as every binary64 reader does
        size_t e = text.find_first_of("eE");
        std::string_view mant = text.substr(0, e);
        long long exp10 = 0;
        if (e != std::string_view::npos) {
            std::string_view ex = text.substr(e + 1);
            bool neg = !ex.empty() && ex[0] == '-';
            if (!ex.empty() && (ex[0] == '-' || ex[0] == '+')) ex.remove_prefix(1);
            for (char c : ex) {
                exp10 = std::min<long long>(exp10 * 10 + (c - '0'), 1000000000LL);
            }
            if (neg) exp10 = -exp10;
        }
        // The decimal magnitude: where the first non-zero digit sits
        long long lead = 0;
        bool seenDot = false, seenDigit = false;
        long long intDigits = 0, zerosAfterDot = 0;
        for (char c : mant) {
            if (c == '-') continue;
            if (c == '.') {
                seenDot = true;
                continue;
            }
            if (!seenDot) {
                if (c != '0' || seenDigit) {
                    seenDigit = true;
                    ++intDigits;
                }
            } else if (!seenDigit) {
                if (c == '0')
                    ++zerosAfterDot;
                else
                    seenDigit = true;
            }
        }
        lead = intDigits > 0 ? intDigits + exp10 : exp10 - zerosAfterDot;
        if (lead > 0) {
            r.why = "floatOverflow";
            return r;
        }
        d = negative ? -0.0 : 0.0;
    } else if (res.ec != std::errc()) {
        r.why = "floatOverflow";
        return r;
    }
    uint64_t bits;
    std::memcpy(&bits, &d, 8);
    r.value = {1, 1, 64, 0};
    for (int i = 0; i < 8; ++i) r.value.push_back(static_cast<uint8_t>(bits >> (8 * i)));
    return r;
}

std::string numberValueText(const std::vector<uint8_t>& v) {
    if (v.size() < 4) return "?";
    size_t width = v[2] | (size_t{v[3]} << 8);
    if (v.size() != 4 + width / 8) return "?";
    if (v[0] == 1) {
        uint64_t bits = 0;
        for (int i = 0; i < 8; ++i) bits |= uint64_t{v[4 + i]} << (8 * i);
        double d;
        std::memcpy(&d, &bits, 8);
        char buf[40];
        return std::string(buf, floats::shortest(buf, buf + sizeof buf, d));
    }
    // An integer: its magnitude in decimal
    std::vector<uint8_t> mag(v.begin() + 4, v.end());
    bool negative = v[1] == 1 && !mag.empty() && (mag.back() & 0x80);
    if (negative) {
        unsigned carry = 1;
        for (auto& b : mag) {
            unsigned x = static_cast<uint8_t>(~b) + carry;
            b = static_cast<uint8_t>(x);
            carry = x >> 8;
        }
    }
    std::string digits;
    while (std::any_of(mag.begin(), mag.end(), [](uint8_t b) { return b != 0; })) {
        unsigned rem = 0;
        for (size_t i = mag.size(); i-- > 0;) {
            unsigned cur = (rem << 8) | mag[i];
            mag[i] = static_cast<uint8_t>(cur / 10);
            rem = cur % 10;
        }
        digits += static_cast<char>('0' + rem);
    }
    if (digits.empty()) digits = "0";
    std::reverse(digits.begin(), digits.end());
    return negative ? "-" + digits : digits;
}

} // namespace bineye::record

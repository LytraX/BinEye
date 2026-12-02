#include "convert_internal.h"

#include "xml_chars.h"

#include <algorithm>
#include <array>
#include <unordered_set>
#include <utility>

namespace bineye::record {
namespace {

constexpr std::string_view kDeclaration = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>";
constexpr size_t kPiece = 4096;
// Content items an element's layout check reads in one step
constexpr uint64_t kScanBudget = 256;
// Attribute names compared one by one up to this many, then hashed
constexpr size_t kLinearAttributes = 32;

bool xmlSpace(char c) {
    return c == ' ' || c == '\r' || c == '\n' || c == '\t';
}

// The bytes the escaper stops at: markup characters, controls (checked against XML's characters)
// and every byte of a multi-byte sequence (decoded and checked). A run of other bytes is copied
// whole
struct EscapeStops {
    std::array<bool, 256> text{}, attribute{};
};
constexpr EscapeStops makeStops() {
    EscapeStops s;
    for (int c = 0; c < 256; ++c) {
        const bool other = c < 0x20 || c >= 0x80 || c == '&' || c == '<';
        s.text[c] = other || c == '>';
        s.attribute[c] = other || c == '"';
    }
    return s;
}
constexpr EscapeStops kStops = makeStops();

bool validName(std::string_view name) {
    if (name.empty()) return false;
    size_t n;
    for (size_t i = 0; i < name.size(); i += n) {
        const auto c = static_cast<unsigned char>(name[i]);
        if (c < 0x80) {
            n = 1;
            if (!(i == 0 ? xml::nameStart(c) : xml::nameChar(c))) return false;
            continue;
        }
        uint32_t cp = convert::decodeAt(name, i, n);
        if (n == 1) return false;
        if (!(i == 0 ? xml::nameStart(cp) : xml::nameChar(cp))) return false;
    }
    return true;
}

std::string charHex(uint32_t cp) {
    static constexpr char digits[] = "0123456789ABCDEF";
    std::string s;
    do {
        s += digits[cp & 15];
        cp >>= 4;
    } while (cp);
    while (s.size() < 4) s += '0';
    s += "+U";
    std::reverse(s.begin(), s.end());
    return s;
}

void appendIndex(std::string& out, uint64_t i) {
    char digits[24];
    size_t n = 0;
    do {
        digits[n++] = static_cast<char>('0' + i % 10);
        i /= 10;
    } while (i);
    out += '[';
    while (n) out += digits[--n];
    out += ']';
}

enum class Phase : uint8_t { Open, Attributes, Content, Namespaces, Repeat, Close };

// An element being written from a data record. Frames are kept for reuse, so their strings keep
// their capacity from one element to the next
struct Frame {
    Item value;
    Item group;
    Item elementText;
    std::string name;
    // A repeat's element name; BadgerFish's `@xmlns` member for its namespaces
    std::string groupName;
    // The length of the run's path that is this element's
    size_t pathLen = 0;
    uint64_t next = 0;
    uint64_t textScan = 0;
    uint64_t groupNext = 0;
    Phase phase = Phase::Open;
    bool wrapper = false;
    bool inlineContent = false;
    bool openContent = false;
    bool blockChild = false;
    bool hasText = false;
};

// An element of a parsed XML record being laid out
struct Node {
    Item element;
    uint64_t next = 0;
    bool scanning = true;
    bool markup = false;
};

struct Piece {
    enum class Mode : uint8_t { Raw, Text, Attribute };
    // A nonempty range reads from the source. Otherwise the piece owns its decoded bytes.
    uint64_t from = 0, to = 0;
    std::string bytes;
    size_t next = 0;
    Mode mode = Mode::Raw;
    bool jsonEscapes = false;
    bool endAttribute = false;

    bool active() const { return from < to || next < bytes.size() || endAttribute; }
    // Empties the piece and keeps its buffer's capacity
    void reset(Mode m = Mode::Raw) {
        from = to = 0;
        bytes.clear();
        next = 0;
        mode = m;
        jsonEscapes = false;
        endAttribute = false;
    }
};

// A UTF-8 scalar or a JSON escape can straddle the last few bytes of a source piece.
size_t jsonPrefix(std::string_view source, size_t limit, bool escapes) {
    if (!escapes) {
        while (limit < source.size() && (static_cast<unsigned char>(source[limit]) & 0xC0) == 0x80)
            ++limit;
        return limit;
    }
    size_t i = 0;
    while (i < limit) {
        size_t n;
        if (source[i] == '\\' && i + 1 < source.size()) {
            n = source[i + 1] == 'u' ? 6 : 2;
            if (n == 6 && i + 12 <= source.size() && (source[i + 2] | 0x20) == 'd' &&
                std::string_view("89abAB").find(source[i + 3]) != std::string_view::npos &&
                source.substr(i + 6, 2) == "\\u") {
                n = 12;
            }
        } else {
            convert::decodeAt(source, i, n);
        }
        i += std::min(n, source.size() - i);
    }
    return i;
}

} // namespace

struct XmlWriteRun::Impl {
    const Reader& r;
    XmlWriteOptions opt;
    // The data record's open elements: the first `top` of `stack`
    std::vector<Frame> stack;
    size_t top = 0;
    // The normalized path of what is being written: the top element's, then while a step runs the
    // member or item it is on. A refusal reads it; nothing builds a path otherwise
    std::string where = "$";
    // The current element's attribute names, for duplicates
    std::vector<std::string> attributeNames;
    std::unordered_set<std::string> attributeSet;
    std::vector<Node> nodes;
    std::string buffer;
    std::string source;
    std::string peek;
    Piece piece;
    Item document;
    uint64_t docNext = 0;
    uint64_t declarationCursor = 0;
    std::string declaration;
    bool scanningDeclaration = false;
    bool started = false;
    bool markup = false;
    bool wroteTop = false;
    bool done = false;
    // JSON's own text (not JSON5): a name without escapes is its bytes between the quotes
    bool jsonText = false;

    Impl(const Reader& reader, XmlWriteOptions options) : r(reader), opt(std::move(options)) {
        buffer.reserve(convert::kFlushAt + kPiece);
        stack.reserve(16);
        jsonText = r.format() == kFormatJson && r.dialect() != kDialectJson5;
    }

    bool pretty() const { return opt.layout == XmlLayout::Pretty; }
    bool badger() const { return opt.convention == XmlConvention::BadgerFish; }
    bool jsonml() const { return opt.convention == XmlConvention::JsonML; }

    [[noreturn]] void fail(const char* name, std::string text = {}) const {
        throw ConvertError{name, where, std::move(text)};
    }
    // The path back to the top element's
    void here() { where.resize(top ? stack[top - 1].pathLen : 1); }
    void member(std::string_view name) { appendNormalizedName(where, name); }
    void index(uint64_t i) { appendIndex(where, i); }
    void requireName(std::string_view name) const {
        if (!validName(name)) fail("xmlName", std::string(name));
    }

    void flush(ChunkSink& out) {
        if (buffer.empty()) return;
        out.write(reinterpret_cast<const uint8_t*>(buffer.data()), buffer.size());
        buffer.clear();
    }

    void line(size_t depth) {
        buffer += '\n';
        for (size_t i = 0; i < depth; ++i) buffer += opt.indent;
    }

    void raw(uint64_t from, uint64_t to) {
        piece.reset();
        piece.from = from;
        piece.to = std::min(to, r.trailer().itemsOffset);
    }

    bool utf16() const { return (r.trailer().flags & (kTrailerUtf16LE | kTrailerUtf16BE)) != 0; }

    void writePiece() {
        std::string_view bytes;
        if (piece.from < piece.to) {
            uint64_t n = std::min<uint64_t>(piece.to - piece.from, kPiece);
            if (piece.mode == Piece::Mode::Raw) {
                r.bytesTo(piece.from, n, source);
                if (utf16() && source.size() >= 2 && piece.to - piece.from > n) {
                    const size_t high =
                        source.size() - ((r.trailer().flags & kTrailerUtf16LE) ? 1 : 2);
                    const auto b = static_cast<unsigned char>(source[high]);
                    if (b >= 0xD8 && b <= 0xDB) source.resize(source.size() - 2);
                }
                piece.from += source.size();
                if (utf16()) source = r.source(source);
            } else {
                r.bytesTo(piece.from, std::min<uint64_t>(piece.to - piece.from, n + 12), source);
                n = jsonPrefix(source, std::min<size_t>(source.size(), static_cast<size_t>(n)),
                               piece.jsonEscapes);
                source.resize(static_cast<size_t>(n));
                piece.from += n;
                if (piece.jsonEscapes) source = unescape(source, true);
            }
            // Every range was bounded against the source before it was queued.
            bytes = source;
        } else {
            bytes = std::string_view(piece.bytes).substr(piece.next);
            bytes = bytes.substr(0, jsonPrefix(bytes, std::min(bytes.size(), kPiece), false));
            piece.next += bytes.size();
        }

        if (piece.mode == Piece::Mode::Raw) {
            buffer += bytes;
        } else {
            escape(bytes);
        }
        if (piece.endAttribute && piece.from >= piece.to && piece.next == piece.bytes.size()) {
            buffer += '"';
            piece.endAttribute = false;
        }
    }

    void escape(std::string_view bytes) {
        const bool attr = piece.mode == Piece::Mode::Attribute;
        const std::array<bool, 256>& stops = attr ? kStops.attribute : kStops.text;
        const auto* p = reinterpret_cast<const unsigned char*>(bytes.data());
        const size_t size = bytes.size();
        size_t start = 0;
        for (size_t i = 0;;) {
            while (i < size && !stops[p[i]]) ++i;
            if (i == size) break;
            size_t n = 1;
            const unsigned char c = p[i];
            std::string_view replacement;
            switch (c) {
            case '&':
                replacement = "&amp;";
                break;
            case '<':
                replacement = "&lt;";
                break;
            case '>':
                replacement = "&gt;";
                break;
            case '"':
                replacement = "&quot;";
                break;
            case '\r':
                replacement = "&#13;";
                break;
            case '\n':
                if (attr) replacement = "&#10;";
                break;
            case '\t':
                if (attr) replacement = "&#9;";
                break;
            default: {
                uint32_t cp = convert::decodeAt(bytes, i, n);
                if (!xml::isChar(cp) || (c >= 0x80 && n == 1)) fail("xmlChar", charHex(cp));
                break;
            }
            }
            if (!replacement.empty()) {
                buffer.append(bytes.substr(start, i - start));
                buffer += replacement;
                start = i + n;
            }
            i += n;
        }
        buffer.append(bytes.substr(start));
    }

    // A member's name; `where` is its parent's path
    std::string key(const Item& it) {
        if (it.complexKey()) {
            where += "['']";
            fail("complexKey", convert::refusedText(r, it, true));
        }
        std::string name = r.key(it);
        if (it.flags & kKeyLoneSurrogate) {
            member(name);
            fail("xmlChar", "unpaired surrogate");
        }
        return name;
    }

    // A member whose name can't be an attribute or an element's text: in JSON, a name without
    // escapes is known from its first byte
    bool plainMember(const Item& it) {
        if (!jsonText || (it.flags & kKeyEscapes) || it.keyLength < 3) return false;
        r.bytesTo(it.keyOffset() + 1, 1, peek);
        return !peek.empty() && peek[0] != '@' && peek[0] != '#' && peek[0] != '$';
    }

    // A scalar as text or an attribute's value; `where` is its path until it is written
    void scalar(const Item& it, bool attribute) {
        piece.reset(attribute ? Piece::Mode::Attribute : Piece::Mode::Text);
        piece.endAttribute = attribute;
        switch (it.kind) {
        case Kind::Null:
            break;
        case Kind::True:
            piece.bytes = "true";
            break;
        case Kind::False:
            piece.bytes = "false";
            break;
        case Kind::Number:
            if (jsonText) {
                piece.from = it.offset;
                piece.to = std::min(it.offset + it.length, r.trailer().itemsOffset);
            } else {
                piece.bytes = r.numberText(it);
                if (piece.bytes.empty()) fail("nonFinite", convert::refusedText(r, it));
            }
            break;
        case Kind::String:
            if (it.flags & kLoneSurrogate) fail("xmlChar", "unpaired surrogate");
            if (jsonText && !(it.style & style::kComment) && it.length >= 2) {
                piece.from = it.offset + 1;
                piece.to = std::min(it.offset + it.length - 1, r.trailer().itemsOffset);
                piece.jsonEscapes = (it.flags & kValueEscapes) != 0;
            } else {
                piece.bytes = r.text(it);
            }
            break;
        default:
            fail(attribute ? "xmlAttribute" : "xmlText");
        }
    }

    // A new attribute name of the current element
    bool newAttribute(std::string_view name) {
        if (attributeSet.empty()) {
            for (const std::string& seen : attributeNames)
                if (seen == name) return false;
            attributeNames.emplace_back(name);
            if (attributeNames.size() > kLinearAttributes)
                attributeSet.insert(attributeNames.begin(), attributeNames.end());
            return true;
        }
        return attributeSet.emplace(name).second;
    }

    // `where` is the attribute's path
    void attribute(std::string_view name, const Item& it) {
        requireName(name);
        if (!newAttribute(name)) fail("xmlDuplicateAttribute", std::string(name));
        buffer += ' ';
        buffer += name;
        buffer += "=\"";
        scalar(it, true);
    }

    // An element; `where` is its path
    void push(Item value, std::string_view name, bool wrapper = false, bool inlineContent = false) {
        if (top >= kMaxWalkDepth) throw ConvertError{"tooDeep"};
        if (!jsonml()) {
            requireName(name);
            if (badger() && !wrapper && value.kind != Kind::Object) fail("xmlBadgerFish");
        }
        if (top == stack.size()) {
            // The name may be a frame's own string, which growing the stack moves
            std::string copy(name);
            stack.emplace_back().name = std::move(copy);
        } else {
            stack[top].name.assign(name);
        }
        Frame& f = stack[top++];
        f.value = value;
        f.group = Item{};
        f.elementText = Item{};
        f.groupName.clear();
        f.pathLen = where.size();
        f.next = f.textScan = f.groupNext = 0;
        f.phase = Phase::Open;
        f.wrapper = wrapper;
        f.inlineContent = inlineContent;
        f.openContent = f.blockChild = f.hasText = false;
    }

    void startData(Item root) {
        if (opt.layout == XmlLayout::AsWritten) throw ConvertError{"xmlStyle"};
        if (opt.declaration) {
            buffer += kDeclaration;
            if (pretty()) line(0);
        }
        if (jsonml()) {
            push(root, {});
        } else if (root.kind != Kind::Object && root.kind != Kind::Array) {
            fail("xmlRoot");
        } else if (root.kind == Kind::Object && root.count == 1) {
            Item child = r.child(root, 0);
            std::string name = key(child);
            member(name);
            requireName(name);
            if (child.kind != Kind::Array) {
                push(child, name);
            } else if (child.count == 1) {
                Item item = r.child(child, 0);
                index(0);
                if (item.kind == Kind::Array) fail("xmlArray");
                push(item, name);
            } else {
                where = "$";
                push(root, opt.rootName, true);
            }
        } else {
            push(root, opt.rootName, true);
        }
    }

    void startMarkup(Item root) {
        if (root.kind != Kind::Document && root.kind != Kind::Element) fail("xmlDocument");
        document = root;
        if (opt.layout == XmlLayout::AsWritten && opt.declaration && !utf16()) {
            raw(root.kind == Kind::Document ? 0 : root.offset, root.offset + root.length);
            done = true;
            return;
        }
        const uint64_t probe = std::min<uint64_t>(root.length, utf16() ? 12 : 6);
        std::string head = r.sourceBytes(root.offset, probe);
        scanningDeclaration = head.size() == 6 && head.starts_with("<?xml") && xmlSpace(head[5]);
        if (scanningDeclaration) {
            declarationCursor = root.offset;
        } else if (opt.declaration && opt.layout != XmlLayout::AsWritten) {
            buffer += kDeclaration;
            wroteTop = true;
        } else if (opt.layout == XmlLayout::AsWritten && !utf16() && root.kind == Kind::Document) {
            raw(0, root.offset + root.length);
            done = true;
        }
    }

    void scanDeclaration() {
        const uint64_t end = document.offset + document.length;
        const uint64_t n = std::min<uint64_t>(end - declarationCursor, kPiece);
        if (!n) fail("xmlDocument");
        const size_t width = utf16() ? 2 : 1;
        std::string s = r.sourceBytes(declarationCursor, n);
        const size_t from = declaration.empty() ? 0 : declaration.size() - 1;
        declaration += s;
        const size_t close = declaration.find("?>", from);
        declarationCursor += n;
        if (close == std::string::npos) return;

        declaration.resize(close + 2);
        const uint64_t after = document.offset + declaration.size() * width;
        if (after > end) fail("xmlDocument");
        scanningDeclaration = false;

        if (opt.declaration) {
            if (utf16()) {
                // A text port is UTF-8 even when the parsed source was UTF-16.
                const size_t encoding = declaration.find("encoding");
                if (encoding != std::string::npos) {
                    const size_t quote = declaration.find_first_of("\"'", encoding);
                    if (quote != std::string::npos) {
                        const size_t endQuote = declaration.find(declaration[quote], quote + 1);
                        if (endQuote != std::string::npos)
                            declaration.replace(quote + 1, endQuote - quote - 1, "UTF-8");
                    }
                }
            }
            piece.bytes = std::move(declaration);
            wroteTop = true;
        } else if (opt.layout == XmlLayout::AsWritten && !utf16() && document.offset) {
            raw(0, document.offset);
        }
        if (opt.layout == XmlLayout::AsWritten) {
            document.offset = after;
            document.length = end - after;
        }
    }

    void markupNext() {
        if (!nodes.empty()) {
            elementStep();
        } else if (opt.layout == XmlLayout::AsWritten) {
            if (pretty() && wroteTop) line(0);
            raw(document.offset, document.offset + document.length);
            done = true;
        } else if (document.kind == Kind::Element) {
            if (docNext++) {
                done = true;
                return;
            }
            if (pretty() && wroteTop) line(0);
            nodes.push_back({document});
        } else if (docNext < document.count) {
            Item node = r.child(document, docNext++);
            if (node.kind == Kind::Text) return;
            if (pretty() && wroteTop) line(0);
            if (node.kind == Kind::Element)
                nodes.push_back({node});
            else
                raw(node.offset, node.offset + node.length);
            wroteTop = true;
        } else {
            done = true;
        }
    }

    // xml:space="preserve" on the element itself, written or supplied by the DTD's default
    bool preserves(const Item& e) const {
        for (uint64_t k = 0; k < e.attrs; ++k) {
            Item a = r.child(e, k);
            if (a.keyLength == 9 && r.key(a) == "xml:space") return r.text(a) == "preserve";
        }
        return false;
    }

    // Pretty and Minified lay out only element content: an element whose content is elements,
    // comments, processing instructions and white-space-only texts, at least one of them markup.
    // That white space is the layout's to replace. Any other element (a text with other than white
    // space, a CDATA section, an empty or white-space-only content, xml:space="preserve") is
    // written as parsed with everything inside it, as its white space may be data.
    void elementStep() {
        Node& n = nodes.back();
        const Item& e = n.element;
        if (n.scanning) {
            if (n.next == 0) {
                n.next = e.attrs;
                if (e.count == e.attrs || preserves(e)) n.next = UINT64_MAX;
            }
            bool layout = n.next != UINT64_MAX;
            for (uint64_t budget = kScanBudget; layout && n.next < e.count && budget; --budget) {
                Item c = r.child(e, n.next++);
                if (c.kind == Kind::Element || c.kind == Kind::Comment || c.kind == Kind::PI)
                    n.markup = true;
                else if (c.kind != Kind::Text || !(c.style & style::kXmlSpace))
                    layout = false;
            }
            if (layout && n.next < e.count) return;
            if (!layout || !n.markup) {
                raw(e.offset, e.offset + e.length);
                nodes.pop_back();
                return;
            }
            n.scanning = false;
            n.next = e.attrs;
            raw(e.offset, r.child(e, e.attrs).offset);
            return;
        }
        const size_t depth = nodes.size();
        if (n.next == e.count) {
            if (pretty()) line(depth - 1);
            Item last = r.child(e, e.count - 1);
            raw(last.offset + last.length, e.offset + e.length);
            nodes.pop_back();
            return;
        }
        Item c = r.child(e, n.next++);
        if (c.kind == Kind::Text) return;
        if (pretty()) line(depth);
        if (c.kind == Kind::Element)
            nodes.push_back({c});
        else
            raw(c.offset, c.offset + c.length);
    }

    void open(Frame& f) {
        attributeNames.clear();
        if (!attributeSet.empty()) attributeSet.clear();
        if (jsonml()) {
            if (f.value.kind != Kind::Array || !f.value.count) fail("xmlJsonML");
            Item tag = r.child(f.value, 0);
            index(0);
            if (tag.kind != Kind::String) fail("xmlJsonML");
            if (tag.flags & kLoneSurrogate) fail("xmlChar", "unpaired surrogate");
            f.name = r.text(tag);
            requireName(f.name);
        }
        buffer += '<';
        buffer += f.name;
        if (jsonml()) {
            f.next = 1;
            if (f.value.count > 1) {
                f.group = r.child(f.value, 1);
                if (f.group.kind == Kind::Object) {
                    f.next = 2;
                    f.phase = Phase::Namespaces;
                    return;
                }
            }
        } else if (!f.wrapper && f.value.kind == Kind::Object) {
            f.phase = Phase::Attributes;
            return;
        }
        f.phase = Phase::Content;
    }

    void scanAttribute(Frame& f) {
        if (f.next == f.value.count) {
            f.next = 0;
            f.phase = Phase::Content;
            if (badger() && f.hasText) textContent(f, f.elementText, true);
            return;
        }
        Item child = r.child(f.value, f.next++);
        if (plainMember(child)) return;
        std::string name = key(child);
        member(name);
        if (name == (badger() ? "$" : "#text")) {
            if (f.hasText) fail("xmlText");
            f.hasText = true;
            f.inlineContent |= child.kind != Kind::Null;
            f.elementText = child;
        } else if (badger() && name == "@xmlns") {
            if (child.kind != Kind::Object) fail("xmlAttribute");
            f.group = child;
            f.groupName = std::move(name);
            f.groupNext = 0;
            f.phase = Phase::Namespaces;
        } else if (name.starts_with('@')) {
            attribute(std::string_view(name).substr(1), child);
        }
    }

    // The group's own path: BadgerFish's `@xmlns` member, JsonML's attributes item
    void groupPath(const Frame& f) {
        if (jsonml())
            index(1);
        else
            member(f.groupName);
    }

    void groupedAttributes(Frame& f) {
        if (f.groupNext == f.group.count) {
            f.phase = jsonml() ? Phase::Content : Phase::Attributes;
            return;
        }
        Item child = r.child(f.group, f.groupNext++);
        groupPath(f);
        std::string name = key(child);
        member(name);
        if (jsonml()) {
            attribute(name, child);
        } else {
            if (name != "$") requireName(name);
            attribute(name == "$" ? "xmlns" : "xmlns:" + name, child);
        }
    }

    void beginContent(Frame& f) {
        if (!f.openContent) buffer += '>';
        f.openContent = true;
    }

    // `where` is the child's path
    void elementChild(Frame& f, Item it, std::string_view name) {
        beginContent(f);
        const bool inlineContent = f.inlineContent;
        if (pretty() && !inlineContent) {
            line(top);
            f.blockChild = true;
        }
        push(it, name, false, inlineContent);
    }

    void jsonmlContent(Frame& f) {
        // The whole content must be classified before adding any indentation.
        if (pretty() && !f.inlineContent && f.textScan < f.value.count) {
            f.textScan = std::max(f.textScan, f.next);
            if (f.textScan < f.value.count)
                f.inlineContent = r.child(f.value, f.textScan++).kind == Kind::String;
            return;
        }
        if (f.next == f.value.count) {
            f.phase = Phase::Close;
            return;
        }
        const uint64_t i = f.next++;
        Item child = r.child(f.value, i);
        index(i);
        if (child.kind == Kind::Array) {
            elementChild(f, child, {});
        } else if (child.kind == Kind::String) {
            beginContent(f);
            scalar(child, false);
        } else {
            fail("xmlJsonML");
        }
    }

    // The element's text: its value, or its text member's
    void textContent(Frame& f, const Item& text, bool textMember) {
        if (text.kind == Kind::Null) return;
        if (textMember) member(badger() ? "$" : "#text");
        beginContent(f);
        scalar(text, false);
    }

    void dictContent(Frame& f) {
        if (!f.wrapper && f.value.kind != Kind::Object) {
            textContent(f, f.value, false);
            f.phase = Phase::Close;
            return;
        }
        if (f.next == f.value.count) {
            if (!badger() && f.hasText) textContent(f, f.elementText, true);
            f.phase = Phase::Close;
            return;
        }
        const uint64_t i = f.next++;
        Item child = r.child(f.value, i);
        if (f.value.kind == Kind::Array) {
            index(i);
            if (child.kind == Kind::Array) fail("xmlArray");
            elementChild(f, child, "item");
            return;
        }
        std::string name = key(child);
        if (!f.wrapper && name.starts_with('@')) return;
        if (!f.wrapper && name == (badger() ? "$" : "#text")) return;
        member(name);
        requireName(name);
        if (child.kind != Kind::Array) {
            elementChild(f, child, name);
        } else {
            f.group = child;
            f.groupName = std::move(name);
            f.groupNext = 0;
            f.phase = Phase::Repeat;
        }
    }

    void repeat(Frame& f) {
        if (f.groupNext == f.group.count) {
            f.phase = Phase::Content;
            return;
        }
        const uint64_t i = f.groupNext++;
        Item child = r.child(f.group, i);
        member(f.groupName);
        index(i);
        if (child.kind == Kind::Array) fail("xmlArray");
        elementChild(f, child, f.groupName);
    }

    void advance() {
        if (!started) {
            started = true;
            Item root = r.root();
            markup = r.format() == kFormatXml;
            if (r.format() == kFormatHtml) throw ConvertError{"htmlTree"};
            if (markup)
                startMarkup(root);
            else
                startData(root);
            return;
        }

        if (markup) {
            if (scanningDeclaration)
                scanDeclaration();
            else
                markupNext();
            return;
        }
        if (!top) {
            done = true;
            return;
        }
        here();
        Frame& f = stack[top - 1];
        switch (f.phase) {
        case Phase::Open:
            open(f);
            break;
        case Phase::Attributes:
            scanAttribute(f);
            break;
        case Phase::Namespaces:
            groupedAttributes(f);
            break;
        case Phase::Content:
            if (jsonml())
                jsonmlContent(f);
            else
                dictContent(f);
            break;
        case Phase::Repeat:
            repeat(f);
            break;
        case Phase::Close:
            if (f.openContent) {
                if (f.blockChild) line(top - 1);
                buffer += "</";
                buffer += f.name;
                buffer += '>';
            } else {
                buffer += "/>";
            }
            --top;
            break;
        }
    }

    bool step(uint64_t steps, ChunkSink& out) {
        while (steps-- && (!done || piece.active())) {
            if (piece.active())
                writePiece();
            else
                advance();
            if (buffer.size() >= convert::kFlushAt) flush(out);
        }
        if (!done || piece.active()) return false;
        flush(out);
        return true;
    }
};

XmlWriteRun::XmlWriteRun(const Reader& r, XmlWriteOptions options)
    : impl_(std::make_unique<Impl>(r, std::move(options))) {}
XmlWriteRun::~XmlWriteRun() = default;
bool XmlWriteRun::step(uint64_t steps, ChunkSink& out) {
    return impl_->step(std::max<uint64_t>(steps, 1), out);
}

} // namespace bineye::record

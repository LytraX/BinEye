#include "convert_internal.h"

#include "xml_chars.h"

#include <algorithm>
#include <unordered_set>
#include <utility>

namespace bineye::record {
namespace {

constexpr std::string_view kDeclaration = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>";
constexpr size_t kPiece = 4096;

bool xmlSpace(char c) {
    return c == ' ' || c == '\r' || c == '\n' || c == '\t';
}

bool validName(std::string_view name) {
    if (name.empty()) return false;
    size_t n;
    for (size_t i = 0; i < name.size(); i += n) {
        uint32_t cp = convert::decodeAt(name, i, n);
        if (n == 1 && static_cast<unsigned char>(name[i]) >= 0x80) return false;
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

std::string subscript(uint64_t i) {
    return "[" + std::to_string(i) + "]";
}

void requireName(std::string_view name, const std::string& path) {
    if (!validName(name)) throw ConvertError{"xmlName", path, std::string(name)};
}

enum class Phase : uint8_t { Open, Attributes, Content, Namespaces, Repeat, Close };

struct Frame {
    Item value;
    std::string name;
    std::string path;
    Phase phase = Phase::Open;
    uint64_t next = 0;
    Item group;
    Item elementText;
    std::string elementTextPath;
    uint64_t textScan = 0;
    std::string groupName;
    std::string groupPath;
    uint64_t groupNext = 0;
    std::unordered_set<std::string> attributes;
    bool wrapper = false;
    bool inlineContent = false;
    bool openContent = false;
    bool blockChild = false;
    bool hasText = false;
};

struct Piece {
    enum class Mode : uint8_t { Raw, Text, Attribute };
    // A nonempty range reads from the source. Otherwise the piece owns its decoded bytes.
    uint64_t from = 0, to = 0;
    std::string bytes;
    size_t next = 0;
    std::string path;
    Mode mode = Mode::Raw;
    bool jsonEscapes = false;
    bool endAttribute = false;

    bool active() const { return from < to || next < bytes.size() || endAttribute; }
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
    std::vector<Frame> stack;
    std::string buffer;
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

    Impl(const Reader& reader, XmlWriteOptions options) : r(reader), opt(std::move(options)) {
        buffer.reserve(convert::kFlushAt + kPiece);
        stack.reserve(16);
    }

    bool pretty() const { return opt.layout == XmlLayout::Pretty; }
    bool badger() const { return opt.convention == XmlConvention::BadgerFish; }
    bool jsonml() const { return opt.convention == XmlConvention::JsonML; }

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
        piece = {};
        piece.from = from;
        piece.to = std::min(to, r.trailer().itemsOffset);
    }

    bool utf16() const { return (r.trailer().flags & (kTrailerUtf16LE | kTrailerUtf16BE)) != 0; }

    void writePiece() {
        std::string source;
        std::string_view bytes;
        if (piece.from < piece.to) {
            uint64_t n = std::min<uint64_t>(piece.to - piece.from, kPiece);
            if (piece.mode == Piece::Mode::Raw) {
                source = r.bytes(piece.from, n);
                if (utf16() && source.size() >= 2 && piece.to - piece.from > n) {
                    const size_t high =
                        source.size() - ((r.trailer().flags & kTrailerUtf16LE) ? 1 : 2);
                    const auto b = static_cast<unsigned char>(source[high]);
                    if (b >= 0xD8 && b <= 0xDB) source.resize(source.size() - 2);
                }
                piece.from += source.size();
                if (utf16()) source = r.source(source);
            } else {
                source = r.bytes(piece.from, std::min<uint64_t>(piece.to - piece.from, n + 12));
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
        bool attr = piece.mode == Piece::Mode::Attribute;
        size_t start = 0;
        for (size_t i = 0; i < bytes.size();) {
            size_t n = 1;
            const auto c = static_cast<unsigned char>(bytes[i]);
            std::string_view replacement;
            switch (c) {
            case '&':
                replacement = "&amp;";
                break;
            case '<':
                replacement = "&lt;";
                break;
            case '>':
                if (!attr) replacement = "&gt;";
                break;
            case '"':
                if (attr) replacement = "&quot;";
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
            default:
                if (c < 0x20 || c >= 0x80) {
                    uint32_t cp = convert::decodeAt(bytes, i, n);
                    if (!xml::isChar(cp) || (c >= 0x80 && n == 1)) {
                        throw ConvertError{"xmlChar", piece.path, charHex(cp)};
                    }
                }
                break;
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

    std::string key(const Item& it, const std::string& parent) const {
        if (it.complexKey())
            throw ConvertError{"complexKey", parent + "['']", convert::refusedText(r, it, true)};
        std::string name = r.key(it);
        if (it.flags & kKeyLoneSurrogate)
            throw ConvertError{"xmlChar", parent + normalizedName(name), "unpaired surrogate"};
        return name;
    }

    void scalar(const Item& it, const std::string& path, bool attribute) {
        piece = {};
        piece.path = path;
        piece.mode = attribute ? Piece::Mode::Attribute : Piece::Mode::Text;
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
            if (r.format() == kFormatJson && r.dialect() != kDialectJson5) {
                piece.from = it.offset;
                piece.to = std::min(it.offset + it.length, r.trailer().itemsOffset);
            } else {
                piece.bytes = r.numberText(it);
                if (piece.bytes.empty())
                    throw ConvertError{"nonFinite", path, convert::refusedText(r, it)};
            }
            break;
        case Kind::String:
            if (it.flags & kLoneSurrogate)
                throw ConvertError{"xmlChar", path, "unpaired surrogate"};
            if (r.format() == kFormatJson && r.dialect() != kDialectJson5 &&
                !(it.style & style::kComment) && it.length >= 2) {
                piece.from = it.offset + 1;
                piece.to = std::min(it.offset + it.length - 1, r.trailer().itemsOffset);
                piece.jsonEscapes = (it.flags & kValueEscapes) != 0;
            } else {
                piece.bytes = r.text(it);
            }
            break;
        default:
            throw ConvertError{attribute ? "xmlAttribute" : "xmlText", path};
        }
    }

    void attribute(Frame& f, std::string_view name, const Item& it, const std::string& path) {
        requireName(name, path);
        if (!f.attributes.emplace(name).second)
            throw ConvertError{"xmlDuplicateAttribute", path, std::string(name)};
        buffer += ' ';
        buffer += name;
        buffer += "=\"";
        scalar(it, path, true);
    }

    void push(Item value, std::string name, std::string path, bool wrapper = false,
              bool inlineContent = false) {
        if (stack.size() >= kMaxWalkDepth) throw ConvertError{"tooDeep"};
        if (!jsonml()) {
            requireName(name, path);
            if (badger() && !wrapper && value.kind != Kind::Object)
                throw ConvertError{"xmlBadgerFish", path};
        }
        Frame& f = stack.emplace_back();
        f.value = value;
        f.name = std::move(name);
        f.path = std::move(path);
        f.wrapper = wrapper;
        f.inlineContent = inlineContent;
    }

    void startData(Item root) {
        if (opt.layout == XmlLayout::AsWritten) throw ConvertError{"xmlStyle"};
        if (opt.declaration) {
            buffer += kDeclaration;
            if (pretty()) line(0);
        }
        if (jsonml()) {
            push(root, {}, "$");
        } else if (root.kind != Kind::Object && root.kind != Kind::Array) {
            throw ConvertError{"xmlRoot", "$"};
        } else if (root.kind == Kind::Object && root.count == 1) {
            Item child = r.child(root, 0);
            std::string name = key(child, "$");
            std::string path = "$" + normalizedName(name);
            requireName(name, path);
            if (child.kind != Kind::Array) {
                push(child, std::move(name), std::move(path));
            } else if (child.count == 1) {
                Item item = r.child(child, 0);
                if (item.kind == Kind::Array) throw ConvertError{"xmlArray", path + "[0]"};
                push(item, std::move(name), path + "[0]");
            } else {
                push(root, opt.rootName, "$", true);
            }
        } else {
            push(root, opt.rootName, "$", true);
        }
    }

    void startMarkup(Item root) {
        if (root.kind != Kind::Document && root.kind != Kind::Element)
            throw ConvertError{"xmlDocument", "$"};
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
        if (!n) throw ConvertError{"xmlDocument", "$"};
        const size_t width = utf16() ? 2 : 1;
        std::string s = r.sourceBytes(declarationCursor, n);
        const size_t from = declaration.empty() ? 0 : declaration.size() - 1;
        declaration += s;
        const size_t close = declaration.find("?>", from);
        declarationCursor += n;
        if (close == std::string::npos) return;

        declaration.resize(close + 2);
        const uint64_t after = document.offset + declaration.size() * width;
        if (after > end) throw ConvertError{"xmlDocument", "$"};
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
        if (opt.layout == XmlLayout::AsWritten || document.kind == Kind::Element) {
            if (pretty() && wroteTop) line(0);
            raw(document.offset, document.offset + document.length);
            done = true;
        } else if (docNext < document.count) {
            Item node = r.child(document, docNext++);
            if (node.kind == Kind::Text) return;
            if (pretty() && wroteTop) line(0);
            raw(node.offset, node.offset + node.length);
            wroteTop = true;
        } else {
            done = true;
        }
    }

    void open(Frame& f) {
        if (jsonml()) {
            if (f.value.kind != Kind::Array || !f.value.count)
                throw ConvertError{"xmlJsonML", f.path};
            Item tag = r.child(f.value, 0);
            std::string path = f.path + "[0]";
            if (tag.kind != Kind::String) throw ConvertError{"xmlJsonML", path};
            if (tag.flags & kLoneSurrogate)
                throw ConvertError{"xmlChar", path, "unpaired surrogate"};
            f.name = r.text(tag);
            requireName(f.name, path);
        }
        buffer += '<';
        buffer += f.name;
        if (jsonml()) {
            f.next = 1;
            if (f.value.count > 1) {
                f.group = r.child(f.value, 1);
                if (f.group.kind == Kind::Object) {
                    f.groupPath = f.path + "[1]";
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
            if (badger() && f.hasText) textContent(f, f.elementText, f.elementTextPath);
            return;
        }
        Item child = r.child(f.value, f.next++);
        std::string name = key(child, f.path);
        std::string path = f.path + normalizedName(name);
        if (name == (badger() ? "$" : "#text")) {
            if (f.hasText) throw ConvertError{"xmlText", path};
            f.hasText = true;
            f.inlineContent |= child.kind != Kind::Null;
            f.elementText = child;
            f.elementTextPath = std::move(path);
        } else if (badger() && name == "@xmlns") {
            if (child.kind != Kind::Object) throw ConvertError{"xmlAttribute", path};
            f.group = child;
            f.groupPath = std::move(path);
            f.groupNext = 0;
            f.phase = Phase::Namespaces;
        } else if (name.starts_with('@')) {
            attribute(f, std::string_view(name).substr(1), child, path);
        }
    }

    void groupedAttributes(Frame& f) {
        if (f.groupNext == f.group.count) {
            f.phase = jsonml() ? Phase::Content : Phase::Attributes;
            return;
        }
        Item child = r.child(f.group, f.groupNext++);
        std::string name = key(child, f.groupPath);
        std::string path = f.groupPath + normalizedName(name);
        if (jsonml()) {
            attribute(f, name, child, path);
        } else {
            if (name != "$") requireName(name, path);
            attribute(f, name == "$" ? "xmlns" : "xmlns:" + name, child, path);
        }
    }

    void beginContent(Frame& f) {
        if (!f.openContent) buffer += '>';
        f.openContent = true;
    }

    void elementChild(Frame& f, Item it, std::string name, std::string path) {
        beginContent(f);
        const bool inlineContent = f.inlineContent;
        if (pretty() && !inlineContent) {
            line(stack.size());
            f.blockChild = true;
        }
        push(it, std::move(name), std::move(path), false, inlineContent);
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
        std::string path = f.path + subscript(i);
        if (child.kind == Kind::Array) {
            elementChild(f, child, {}, std::move(path));
        } else if (child.kind == Kind::String) {
            beginContent(f);
            scalar(child, path, false);
        } else {
            throw ConvertError{"xmlJsonML", path};
        }
    }

    void textContent(Frame& f, const Item& text, const std::string& path) {
        if (text.kind == Kind::Null) return;
        beginContent(f);
        scalar(text, path, false);
    }

    void dictContent(Frame& f) {
        if (!f.wrapper && f.value.kind != Kind::Object) {
            textContent(f, f.value, f.path);
            f.phase = Phase::Close;
            return;
        }
        if (f.next == f.value.count) {
            if (!badger() && f.hasText) textContent(f, f.elementText, f.elementTextPath);
            f.phase = Phase::Close;
            return;
        }
        const uint64_t i = f.next++;
        Item child = r.child(f.value, i);
        if (f.value.kind == Kind::Array) {
            const std::string path = f.path + subscript(i);
            if (child.kind == Kind::Array) throw ConvertError{"xmlArray", path};
            elementChild(f, child, "item", path);
            return;
        }
        std::string name = key(child, f.path);
        std::string path = f.path + normalizedName(name);
        if (!f.wrapper && name.starts_with('@')) return;
        if (!f.wrapper && name == (badger() ? "$" : "#text")) return;
        requireName(name, path);
        if (child.kind != Kind::Array) {
            elementChild(f, child, std::move(name), std::move(path));
        } else {
            f.group = child;
            f.groupName = std::move(name);
            f.groupPath = std::move(path);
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
        std::string path = f.groupPath + subscript(i);
        if (child.kind == Kind::Array) throw ConvertError{"xmlArray", path};
        elementChild(f, child, f.groupName, std::move(path));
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
        if (stack.empty()) {
            done = true;
            return;
        }
        Frame& f = stack.back();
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
                if (f.blockChild) line(stack.size() - 1);
                buffer += "</";
                buffer += f.name;
                buffer += '>';
            } else {
                buffer += "/>";
            }
            stack.pop_back();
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

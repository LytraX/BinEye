#include "html_index.h"

#include "html_text.h"
#include "html_tokenizer.h"
#include "xml_text.h"

#include <algorithm>
#include <cstring>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace bineye::record {

namespace {

using html::Err;
using html::TK;
using html::Token;

// The tag names the tree construction looks at (13.2.6), interned to these ids; any other name gets
// an id after them
#define BINEYE_HTML_TAGS(X)             \
    X(a, "a")                           \
    X(address, "address")               \
    X(annotation_xml, "annotation-xml") \
    X(applet, "applet")                 \
    X(area, "area")                     \
    X(article, "article")               \
    X(aside, "aside")                   \
    X(b, "b")                           \
    X(base, "base")                     \
    X(basefont, "basefont")             \
    X(bgsound, "bgsound")               \
    X(big, "big")                       \
    X(blockquote, "blockquote")         \
    X(body, "body")                     \
    X(br, "br")                         \
    X(button, "button")                 \
    X(caption, "caption")               \
    X(center, "center")                 \
    X(code, "code")                     \
    X(col, "col")                       \
    X(colgroup, "colgroup")             \
    X(dd, "dd")                         \
    X(desc, "desc")                     \
    X(details, "details")               \
    X(dialog, "dialog")                 \
    X(dir, "dir")                       \
    X(div, "div")                       \
    X(dl, "dl")                         \
    X(dt, "dt")                         \
    X(em, "em")                         \
    X(embed, "embed")                   \
    X(fieldset, "fieldset")             \
    X(figcaption, "figcaption")         \
    X(figure, "figure")                 \
    X(font, "font")                     \
    X(footer, "footer")                 \
    X(foreignObject, "foreignObject")   \
    X(form, "form")                     \
    X(frame, "frame")                   \
    X(frameset, "frameset")             \
    X(h1, "h1")                         \
    X(h2, "h2")                         \
    X(h3, "h3")                         \
    X(h4, "h4")                         \
    X(h5, "h5")                         \
    X(h6, "h6")                         \
    X(head, "head")                     \
    X(header, "header")                 \
    X(hgroup, "hgroup")                 \
    X(hr, "hr")                         \
    X(html, "html")                     \
    X(i, "i")                           \
    X(iframe, "iframe")                 \
    X(image, "image")                   \
    X(img, "img")                       \
    X(input, "input")                   \
    X(keygen, "keygen")                 \
    X(li, "li")                         \
    X(link, "link")                     \
    X(listing, "listing")               \
    X(main, "main")                     \
    X(malignmark, "malignmark")         \
    X(marquee, "marquee")               \
    X(math, "math")                     \
    X(menu, "menu")                     \
    X(meta, "meta")                     \
    X(mglyph, "mglyph")                 \
    X(mi, "mi")                         \
    X(mn, "mn")                         \
    X(mo, "mo")                         \
    X(ms, "ms")                         \
    X(mtext, "mtext")                   \
    X(nav, "nav")                       \
    X(nobr, "nobr")                     \
    X(noembed, "noembed")               \
    X(noframes, "noframes")             \
    X(noscript, "noscript")             \
    X(object, "object")                 \
    X(ol, "ol")                         \
    X(optgroup, "optgroup")             \
    X(option, "option")                 \
    X(p, "p")                           \
    X(param, "param")                   \
    X(plaintext, "plaintext")           \
    X(pre, "pre")                       \
    X(rb, "rb")                         \
    X(rp, "rp")                         \
    X(rt, "rt")                         \
    X(rtc, "rtc")                       \
    X(ruby, "ruby")                     \
    X(s, "s")                           \
    X(script, "script")                 \
    X(search, "search")                 \
    X(section, "section")               \
    X(select, "select")                 \
    X(small, "small")                   \
    X(source, "source")                 \
    X(span, "span")                     \
    X(strike, "strike")                 \
    X(strong, "strong")                 \
    X(style, "style")                   \
    X(sub, "sub")                       \
    X(summary, "summary")               \
    X(sup, "sup")                       \
    X(svg, "svg")                       \
    X(table, "table")                   \
    X(tbody, "tbody")                   \
    X(td, "td")                         \
    X(template_, "template")            \
    X(textarea, "textarea")             \
    X(tfoot, "tfoot")                   \
    X(th, "th")                         \
    X(thead, "thead")                   \
    X(title, "title")                   \
    X(tr, "tr")                         \
    X(track, "track")                   \
    X(tt, "tt")                         \
    X(u, "u")                           \
    X(ul, "ul")                         \
    X(var, "var")                       \
    X(wbr, "wbr")                       \
    X(xmp, "xmp")

namespace T {
enum : uint16_t {
    none = 0,
#define BINEYE_TAG_ENUM(id, s) id,
    BINEYE_HTML_TAGS(BINEYE_TAG_ENUM)
#undef BINEYE_TAG_ENUM
        count
};
} // namespace T

constexpr uint32_t kNo = UINT32_MAX;
constexpr uint32_t kMarker = UINT32_MAX - 1;

enum class Mode : uint8_t {
    Initial,
    BeforeHtml,
    BeforeHead,
    InHead,
    InHeadNoscript,
    AfterHead,
    InBody,
    Text,
    InTable,
    InTableText,
    InCaption,
    InColumnGroup,
    InTableBody,
    InRow,
    InCell,
    InTemplate,
    AfterBody,
    InFrameset,
    AfterFrameset,
    AfterAfterBody,
    AfterAfterFrameset,
};

struct NAttr {
    size_t nameAt = 0, nameEnd = 0, valAt = 0, valEnd = 0;
    uint16_t style = 0;
    std::string name; // as the token wrote it (lowercased): Noah's Ark, the merges
};

struct Node {
    Kind kind = Kind::Element;
    uint8_t ns = html::kNsHtml;
    uint16_t style = 0;
    uint16_t tag = 0;
    uint32_t parent = kNo, first = kNo, last = kNo, prev = kNo, next = kNo;
    size_t start = 0, end = 0, tagEnd = 0;
    size_t nameAt = 0;
    uint32_t nameLen = 0;
    uint32_t attrFrom = 0, attrCount = 0;
    bool ended = false;
    bool htmlPoint = false; // annotation-xml with an HTML encoding: an HTML integration point
};

struct Loc {
    uint32_t parent = kNo, before = kNo;
    bool fostered = false;
};

// The writer's frame: a container whose children are being written
struct WFrame {
    uint32_t node;
    uint32_t child; // the next child (kNo: its attributes first)
    bool attrsDone;
    size_t kidsFrom;
    uint32_t kidCount;
    uint32_t depth;
};

bool isWs(char c) {
    return c == '\t' || c == '\n' || c == '\f' || c == '\r' || c == ' ';
}

bool ieq(std::string_view a, std::string_view b) {
    if (a.size() != b.size()) return false;
    for (size_t i = 0; i < a.size(); ++i) {
        char x = a[i], y = b[i];
        if (x >= 'A' && x <= 'Z') x = static_cast<char>(x + 0x20);
        if (y >= 'A' && y <= 'Z') y = static_cast<char>(y + 0x20);
        if (x != y) return false;
    }
    return true;
}

std::string trimmed(std::string_view s) {
    size_t a = 0, b = s.size();
    while (a < b && isWs(s[a])) ++a;
    while (b > a && isWs(s[b - 1])) --b;
    return std::string(s.substr(a, b - a));
}

size_t utf8Len(const std::string& s, size_t i) {
    auto c = static_cast<uint8_t>(s[i]);
    if (c < 0x80) return 1;
    size_t n;
    uint8_t lo = 0x80, hi = 0xBF;
    if (c >= 0xC2 && c <= 0xDF) {
        n = 2;
    } else if (c >= 0xE0 && c <= 0xEF) {
        n = 3;
        if (c == 0xE0) lo = 0xA0;
        if (c == 0xED) hi = 0x9F;
    } else if (c >= 0xF0 && c <= 0xF4) {
        n = 4;
        if (c == 0xF0) lo = 0x90;
        if (c == 0xF4) hi = 0x8F;
    } else {
        return 0;
    }
    if (i + n > s.size()) return 0;
    for (size_t k = 1; k < n; ++k) {
        auto d = static_cast<uint8_t>(s[i + k]);
        if (d < (k == 1 ? lo : 0x80) || d > (k == 1 ? hi : 0xBF)) return 0;
    }
    return n;
}

} // namespace

struct HtmlIndexer::Impl {
    const Rope& in;
    ChunkSink& out;
    HtmlOptions opt;
    CommentList comments;

    enum class Phase : uint8_t { Copy, Check, Parse, Write, Done } phase = Phase::Copy;
    enum class Enc : uint8_t { Utf8, Utf16LE, Utf16BE } enc = Enc::Utf8;
    std::string raw; // UTF-16 input's bytes
    std::string buf; // the text, UTF-8
    uint64_t base = 0;
    uint64_t copied = 0;
    size_t checked = 0;
    std::vector<std::pair<size_t, uint64_t>> marks; // UTF-16: buf's offsets in the input
    std::vector<html::ErrorAt> errors;
    std::string declared; // a <meta charset> naming another encoding, read as UTF-8

    // ---- the tree ---------------------------------------------------------------------------
    std::vector<Node> nodes;
    std::vector<NAttr> attrs;
    std::unordered_map<std::string, uint16_t> tagIds;
    std::vector<std::string> tagNames;
    std::unique_ptr<html::Tokenizer> tok;
    Mode mode = Mode::Initial, original = Mode::Initial;
    std::vector<uint32_t> open;   // the stack of open elements
    std::vector<uint32_t> active; // the list of active formatting elements (kMarker: a marker)
    std::vector<Mode> templateModes;
    uint32_t headPtr = kNo, formPtr = kNo;
    bool framesetOk = true;
    bool foster = false;
    bool skipLf = false;
    html::Quirks quirks = html::Quirks::No;
    std::vector<Token> pendingTable;
    // The token being processed, what of it an element popped by it needs (where it ends); the
    // token outlives its processing, so its name is a view of it
    struct Cur {
        TK kind = TK::Eof;
        size_t start = 0, end = 0;
        std::string_view name;
        Cur& operator=(const Token& t) {
            kind = t.kind;
            start = t.start;
            end = t.end;
            name = t.name;
            return *this;
        }
    } cur;
    bool parsed = false;
    uint64_t made = 0; // nodes and attributes, for maxItems

    // ---- <selectedcontent> ------------------------------------------------------------------
    // A select's selectedcontent holds a copy of its selected option's content (the forms
    // chapter's "update a select's selectedcontent", 4.10.7): the last option with a selected
    // attribute, else the first. The copies are flagged as copies, with their originals' bytes
    uint32_t deepCopy(uint32_t n) {
        const Node& o = nodes[n];
        uint32_t c;
        if (o.kind == Kind::Element) {
            c = copyOf(n);
        } else {
            c = newNode(o.kind);
            Node& x = nodes[c];
            const Node& src = nodes[n];
            x.start = src.start;
            x.end = src.end;
            x.style = static_cast<uint16_t>(src.style | style::kHtmlCopy);
            x.nameAt = src.nameAt;
            x.nameLen = src.nameLen;
        }
        for (uint32_t k = nodes[n].first; k != kNo; k = nodes[k].next)
            insertAt(deepCopy(k), c, kNo);
        return c;
    }
    void selectedContent() {
        for (uint32_t s = 0; s < nodes.size(); ++s) {
            if (!isEl(s, T::select)) continue;
            uint32_t content = kNo, firstOption = kNo, chosen = kNo;
            // The select's descendants, not those of a select inside it
            std::vector<uint32_t> walk;
            for (uint32_t k = nodes[s].last; k != kNo; k = nodes[k].prev) walk.push_back(k);
            while (!walk.empty()) {
                uint32_t n = walk.back();
                walk.pop_back();
                if (isEl(n, T::select)) continue;
                if (nodes[n].kind == Kind::Element && nodes[n].ns == html::kNsHtml &&
                    tagNames[nodes[n].tag] == "selectedcontent" && content == kNo)
                    content = n;
                if (isEl(n, T::option)) {
                    if (firstOption == kNo) firstOption = n;
                    for (uint32_t a = 0; a < nodes[n].attrCount; ++a) {
                        if (attrs[nodes[n].attrFrom + a].name == "selected") chosen = n;
                    }
                }
                for (uint32_t k = nodes[n].last; k != kNo; k = nodes[k].prev) walk.push_back(k);
            }
            if (chosen == kNo) chosen = firstOption;
            if (content == kNo || chosen == kNo) continue;
            while (nodes[content].first != kNo) unlink(nodes[content].first);
            for (uint32_t k = nodes[chosen].first; k != kNo; k = nodes[k].next)
                insertAt(deepCopy(k), content, kNo);
        }
    }

    // ---- the writer -------------------------------------------------------------------------
    std::vector<WFrame> frames;
    std::vector<uint8_t> kids;
    std::vector<uint8_t> pending;
    uint64_t written = 0;
    uint64_t rootIndex = 0;
    uint32_t deepest = 0;

    Impl(const Rope& r, ChunkSink& o, HtmlOptions p) : in(r), out(o), opt(p) {
        tagNames.push_back("");
#define BINEYE_TAG_NAME(id, s) tagNames.push_back(s);
        BINEYE_HTML_TAGS(BINEYE_TAG_NAME)
#undef BINEYE_TAG_NAME
        for (uint16_t k = 1; k < tagNames.size(); ++k) tagIds.emplace(tagNames[k], k);
        // SVG's foreignObject is found by its token's lowercase name too
        tagIds.emplace("foreignobject", T::foreignObject);
    }

    uint16_t intern(const std::string& n) {
        auto f = tagIds.find(n);
        if (f != tagIds.end()) return f->second;
        auto id = static_cast<uint16_t>(std::min<size_t>(tagNames.size(), 65535));
        if (tagNames.size() < 65535) {
            tagNames.push_back(n);
            tagIds.emplace(n, id);
        }
        return id;
    }

    // ---- where --------------------------------------------------------------------------------
    uint64_t at(size_t i) const {
        if (enc == Enc::Utf8) return base + i;
        if (marks.empty()) return base;
        size_t k = std::min(i / 64, marks.size() - 1);
        auto [u8, src] = marks[k];
        while (u8 < i && u8 < buf.size()) {
            size_t n = utf8Len(buf, u8);
            if (!n) n = 1;
            src += n == 4 ? 4 : 2;
            u8 += n;
        }
        return src;
    }

    void lineColumn(size_t i, uint64_t& line, uint64_t& column) const {
        i = std::min(i, buf.size());
        line = 1;
        size_t start = 0;
        for (size_t k = 0; k < i; ++k) {
            if (buf[k] == '\n' || (buf[k] == '\r' && (k + 1 >= buf.size() || buf[k + 1] != '\n'))) {
                ++line;
                start = k + 1;
            }
        }
        column = 1;
        for (size_t k = start; k < i; ++k) {
            if ((static_cast<uint8_t>(buf[k]) & 0xC0) != 0x80) ++column;
        }
    }

    using Values = std::vector<std::pair<std::string, std::string>>;
    [[noreturn]] void fail(const std::string& name, size_t i, Values more = {},
                           bool limit = false) const {
        ParseError e;
        e.name = name;
        e.limit = limit;
        if (name != "empty" && name != "notUtf8Bom" && name != "notUtf8Zeros") {
            uint64_t line, column;
            lineColumn(i, line, column);
            e.values = {{"line", std::to_string(line)},
                        {"column", std::to_string(column)},
                        {"offset", std::to_string(at(std::min(i, buf.size())))}};
        }
        for (auto& v : more) e.values.push_back(std::move(v));
        throw e;
    }

    void error(Err e, size_t i) { errors.push_back({e, i}); }
    void error(Err e) { errors.push_back({e, cur.start}); }

    // ---- nodes --------------------------------------------------------------------------------
    uint32_t newNode(Kind k) {
        if (++made > opt.maxItems) {
            fail("limitItems", cur.start, {{"limit", std::to_string(opt.maxItems)}}, true);
        }
        if (nodes.size() >= UINT32_MAX - 2)
            fail("limitItems", cur.start, {{"limit", std::to_string(UINT32_MAX - 2)}}, true);
        Node n;
        n.kind = k;
        nodes.push_back(n);
        return static_cast<uint32_t>(nodes.size() - 1);
    }
    bool isEl(uint32_t n, uint16_t tag) const {
        return n != kNo && nodes[n].kind == Kind::Element && nodes[n].ns == html::kNsHtml &&
               nodes[n].tag == tag;
    }
    bool isHtmlEl(uint32_t n) const {
        return n != kNo && nodes[n].kind == Kind::Element && nodes[n].ns == html::kNsHtml;
    }
    uint32_t current() const { return open.empty() ? kNo : open.back(); }
    const std::string& nameOf(uint32_t n) const { return tagNames[nodes[n].tag]; }

    void unlink(uint32_t n) {
        Node& x = nodes[n];
        if (x.parent == kNo) return;
        Node& p = nodes[x.parent];
        if (x.prev != kNo) {
            nodes[x.prev].next = x.next;
        } else {
            p.first = x.next;
        }
        if (x.next != kNo) {
            nodes[x.next].prev = x.prev;
        } else {
            p.last = x.prev;
        }
        x.parent = x.prev = x.next = kNo;
    }
    // Inserts n into parent before `before` (kNo: at the end), taking it from where it was
    void insertAt(uint32_t n, uint32_t parent, uint32_t before) {
        // Never under itself (the adoption agency's moves can try it)
        for (uint32_t a = parent; a != kNo; a = nodes[a].parent) {
            if (a == n) return;
        }
        unlink(n);
        Node& x = nodes[n];
        Node& p = nodes[parent];
        x.parent = parent;
        if (before == kNo) {
            x.prev = p.last;
            x.next = kNo;
            if (p.last != kNo) {
                nodes[p.last].next = n;
            } else {
                p.first = n;
            }
            p.last = n;
        } else {
            Node& b = nodes[before];
            x.prev = b.prev;
            x.next = before;
            if (b.prev != kNo) {
                nodes[b.prev].next = n;
            } else {
                p.first = n;
            }
            b.prev = n;
        }
    }
    bool hasElementChild(uint32_t parent) const {
        for (uint32_t c = nodes[parent].first; c != kNo; c = nodes[c].next) {
            if (nodes[c].kind == Kind::Element) return true;
        }
        return false;
    }

    // 13.2.6.1: the appropriate place for inserting a node
    Loc place(uint32_t override = kNo) {
        Loc l;
        uint32_t target = override != kNo ? override : current();
        l.parent = target;
        if (foster && (isEl(target, T::table) || isEl(target, T::tbody) || isEl(target, T::tfoot) ||
                       isEl(target, T::thead) || isEl(target, T::tr))) {
            int lastTemplate = -1, lastTable = -1;
            for (int k = static_cast<int>(open.size()) - 1; k >= 0; --k) {
                if (lastTemplate < 0 && isEl(open[k], T::template_)) lastTemplate = k;
                if (lastTable < 0 && isEl(open[k], T::table)) lastTable = k;
            }
            l.fostered = true;
            if (lastTemplate >= 0 && (lastTable < 0 || lastTemplate > lastTable)) {
                l.parent = open[lastTemplate];
                l.before = kNo;
            } else if (lastTable < 0) {
                l.parent = open[0];
                l.before = kNo;
            } else if (nodes[open[lastTable]].parent != kNo) {
                l.parent = nodes[open[lastTable]].parent;
                l.before = open[lastTable];
            } else {
                l.parent = open[lastTable - 1];
                l.before = kNo;
            }
        }
        // A template's contents are its children here
        return l;
    }

    // An element from a token (13.2.6.1 "create an element for a token"); not inserted
    uint32_t createElement(const Token& t, uint8_t ns, uint16_t extraStyle = 0) {
        uint32_t n = newNode(Kind::Element);
        Node& e = nodes[n];
        e.ns = ns;
        e.style = static_cast<uint16_t>((ns << style::kHtmlNsShift) | extraStyle);
        std::string name = t.name;
        if (ns == html::kNsSvg) {
            std::string_view f = html::svgElementName(name);
            if (!f.empty()) name = std::string(f);
        }
        e.tag = intern(name);
        e.start = t.start;
        e.tagEnd = e.end = t.end;
        if (t.kind == TK::EndTag) {
            // `</br>` as a br: its name follows the `/`
            e.start = t.nameAt - 1;
        }
        e.nameAt = t.nameAt;
        e.nameLen = static_cast<uint32_t>(t.nameEnd - t.nameAt);
        e.attrFrom = static_cast<uint32_t>(attrs.size());
        uint16_t caseTable = ns == html::kNsSvg ? 1 : ns == html::kNsMath ? 2 : 0;
        for (const html::TAttr& a : t.attrs) {
            if (a.dup) continue;
            if (++made > opt.maxItems) {
                fail("limitItems", t.start, {{"limit", std::to_string(opt.maxItems)}}, true);
            }
            NAttr na;
            na.nameAt = a.nameAt;
            na.nameEnd = a.nameEnd;
            na.valAt = a.valAt;
            na.valEnd = a.valEnd;
            na.name = a.name;
            uint16_t st = 0;
            if (ns != html::kNsHtml) {
                st |= static_cast<uint16_t>(html::foreignAttribute(a.name) << style::kHtmlNsShift);
                st |= static_cast<uint16_t>(caseTable << style::kHtmlCaseShift);
            }
            if (a.name == "id") st |= style::kXmlId;
            na.style = st;
            attrs.push_back(std::move(na));
            ++nodes[n].attrCount;
        }
        if (ns == html::kNsMath && nodes[n].tag == T::annotation_xml) {
            if (const html::TAttr* encAttr = t.attr("encoding")) {
                std::string v = attrValue(*encAttr);
                nodes[n].htmlPoint = ieq(v, "text/html") || ieq(v, "application/xhtml+xml");
            }
        }
        // 13.2.6.1: an xmlns attribute that isn't the element's namespace
        if (ns != html::kNsHtml) {
            for (const html::TAttr& a : t.attrs) {
                if (a.dup) continue;
                if (a.name == "xmlns" && attrValue(a) != html::elementNamespaceUri(ns))
                    error(Err::XmlnsMismatch, a.nameAt);
                if (a.name == "xmlns:xlink" &&
                    attrValue(a) != html::attributeNamespaceUri(html::kNsXlink))
                    error(Err::XmlnsMismatch, a.nameAt);
            }
        }
        return n;
    }
    std::string attrValue(const html::TAttr& a) const {
        return html::attrValueOf(std::string_view(buf).substr(a.valAt, a.valEnd - a.valAt));
    }
    std::string nodeAttrValue(const NAttr& a) const {
        return html::attrValueOf(std::string_view(buf).substr(a.valAt, a.valEnd - a.valAt));
    }

    void insertElementAt(uint32_t n, Loc l) {
        if (l.parent == kNo) return;
        if (nodes[l.parent].kind == Kind::Document && hasElementChild(l.parent)) return;
        if (l.fostered) nodes[n].style |= style::kHtmlMoved;
        insertAt(n, l.parent, l.before);
    }
    uint32_t insertForeign(const Token& t, uint8_t ns) {
        uint32_t n = createElement(t, ns);
        insertElementAt(n, place());
        open.push_back(n);
        return n;
    }
    uint32_t insertHtml(const Token& t) { return insertForeign(t, html::kNsHtml); }
    // An element the source doesn't write: html, head, body, tbody, tr, colgroup, p
    uint32_t insertImplied(uint16_t tag, uint8_t code, bool atDocument = false) {
        uint32_t n = newNode(Kind::Element);
        Node& e = nodes[n];
        e.tag = tag;
        e.style = static_cast<uint16_t>(style::kHtmlImplied | (code << style::kHtmlImpliedShift));
        e.start = e.end = e.tagEnd = cur.start;
        e.attrFrom = static_cast<uint32_t>(attrs.size());
        if (atDocument) {
            insertAt(n, 0, kNo);
        } else {
            insertElementAt(n, place());
        }
        open.push_back(n);
        return n;
    }

    // Where an element closed by the current token ends
    void ended(uint32_t n) {
        Node& e = nodes[n];
        if (e.ended) return;
        e.ended = true;
        if (e.style & (style::kHtmlImplied | style::kHtmlCopy)) return;
        size_t end = cur.start;
        if (cur.kind == TK::EndTag) {
            std::string lower = nameOf(n);
            for (char& c : lower) {
                if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + 0x20);
            }
            if (lower == cur.name) end = cur.end;
        } else if (cur.kind == TK::Eof) {
            end = buf.size();
        }
        e.end = std::max(end, e.tagEnd);
    }
    void pop() {
        uint32_t n = open.back();
        open.pop_back();
        ended(n);
    }
    void removeFromStack(uint32_t n) {
        for (size_t k = open.size(); k-- > 0;) {
            if (open[k] == n) {
                open.erase(open.begin() + static_cast<ptrdiff_t>(k));
                ended(n);
                return;
            }
        }
    }
    bool onStack(uint32_t n) const { return std::find(open.begin(), open.end(), n) != open.end(); }
    void popUntilTag(uint16_t tag) {
        while (!open.empty()) {
            uint32_t n = open.back();
            pop();
            if (isEl(n, tag)) return;
        }
    }
    void popUntilNode(uint32_t node) {
        while (!open.empty()) {
            uint32_t n = open.back();
            pop();
            if (n == node) return;
        }
    }
    bool isHeading(uint32_t n) const {
        return isEl(n, T::h1) || isEl(n, T::h2) || isEl(n, T::h3) || isEl(n, T::h4) ||
               isEl(n, T::h5) || isEl(n, T::h6);
    }

    // ---- categories and scopes (13.2.4.2) ---------------------------------------------------
    bool special(uint32_t n) const {
        const Node& e = nodes[n];
        if (e.ns == html::kNsMath) {
            return e.tag == T::mi || e.tag == T::mo || e.tag == T::mn || e.tag == T::ms ||
                   e.tag == T::mtext || e.tag == T::annotation_xml;
        }
        if (e.ns == html::kNsSvg) {
            return e.tag == T::foreignObject || e.tag == T::desc || e.tag == T::title;
        }
        switch (e.tag) {
        case T::address:
        case T::applet:
        case T::area:
        case T::article:
        case T::aside:
        case T::base:
        case T::basefont:
        case T::bgsound:
        case T::blockquote:
        case T::body:
        case T::br:
        case T::button:
        case T::caption:
        case T::center:
        case T::col:
        case T::colgroup:
        case T::dd:
        case T::details:
        case T::dir:
        case T::div:
        case T::dl:
        case T::dt:
        case T::embed:
        case T::fieldset:
        case T::figcaption:
        case T::figure:
        case T::footer:
        case T::form:
        case T::frame:
        case T::frameset:
        case T::h1:
        case T::h2:
        case T::h3:
        case T::h4:
        case T::h5:
        case T::h6:
        case T::head:
        case T::header:
        case T::hgroup:
        case T::hr:
        case T::html:
        case T::iframe:
        case T::img:
        case T::input:
        case T::keygen:
        case T::li:
        case T::link:
        case T::listing:
        case T::main:
        case T::marquee:
        case T::menu:
        case T::meta:
        case T::nav:
        case T::noembed:
        case T::noframes:
        case T::noscript:
        case T::object:
        case T::ol:
        case T::p:
        case T::param:
        case T::plaintext:
        case T::pre:
        case T::script:
        case T::search:
        case T::section:
        case T::select:
        case T::source:
        case T::style:
        case T::summary:
        case T::table:
        case T::tbody:
        case T::td:
        case T::template_:
        case T::textarea:
        case T::tfoot:
        case T::th:
        case T::thead:
        case T::title:
        case T::tr:
        case T::track:
        case T::ul:
        case T::wbr:
        case T::xmp:
            return true;
        default:
            return false;
        }
    }
    enum class Scope : uint8_t { Default, ListItem, Button, Table };
    bool scopeEdge(uint32_t n, Scope s) const {
        const Node& e = nodes[n];
        if (s == Scope::Table) {
            return isEl(n, T::html) || isEl(n, T::table) || isEl(n, T::template_);
        }
        if (e.ns == html::kNsHtml) {
            switch (e.tag) {
            case T::applet:
            case T::caption:
            case T::html:
            case T::table:
            case T::td:
            case T::th:
            case T::marquee:
            case T::object:
            case T::select:
            case T::template_:
                return true;
            case T::ol:
            case T::ul:
                return s == Scope::ListItem;
            case T::button:
                return s == Scope::Button;
            default:
                return false;
            }
        }
        if (e.ns == html::kNsMath) {
            return e.tag == T::mi || e.tag == T::mo || e.tag == T::mn || e.tag == T::ms ||
                   e.tag == T::mtext || e.tag == T::annotation_xml;
        }
        return e.tag == T::foreignObject || e.tag == T::desc || e.tag == T::title;
    }
    // An HTML element named `tag` in the scope
    bool inScope(uint16_t tag, Scope s = Scope::Default) const {
        for (size_t k = open.size(); k-- > 0;) {
            uint32_t n = open[k];
            if (isEl(n, tag)) return true;
            if (scopeEdge(n, s)) return false;
        }
        return false;
    }
    bool nodeInScope(uint32_t node, Scope s = Scope::Default) const {
        for (size_t k = open.size(); k-- > 0;) {
            uint32_t n = open[k];
            if (n == node) return true;
            if (scopeEdge(n, s)) return false;
        }
        return false;
    }
    bool headingInScope() const {
        for (size_t k = open.size(); k-- > 0;) {
            uint32_t n = open[k];
            if (isHeading(n)) return true;
            if (scopeEdge(n, Scope::Default)) return false;
        }
        return false;
    }

    // 13.2.6.3
    bool impliedEnd(uint32_t n, bool thorough) const {
        if (!isHtmlEl(n)) return false;
        switch (nodes[n].tag) {
        case T::dd:
        case T::dt:
        case T::li:
        case T::optgroup:
        case T::option:
        case T::p:
        case T::rb:
        case T::rp:
        case T::rt:
        case T::rtc:
            return true;
        case T::caption:
        case T::colgroup:
        case T::tbody:
        case T::td:
        case T::tfoot:
        case T::th:
        case T::thead:
        case T::tr:
            return thorough;
        default:
            return false;
        }
    }
    void generateImpliedEnd(uint16_t except = T::none) {
        while (!open.empty() && impliedEnd(current(), false) && !isEl(current(), except)) pop();
    }
    void generateImpliedEndThoroughly() {
        while (!open.empty() && impliedEnd(current(), true)) pop();
    }
    void closeP() {
        generateImpliedEnd(T::p);
        if (!isEl(current(), T::p)) error(Err::EndTagWithOpenElements);
        popUntilTag(T::p);
    }
    void closePInButtonScope() {
        if (inScope(T::p, Scope::Button)) closeP();
    }

    // ---- the list of active formatting elements (13.2.4.3) -----------------------------------
    bool sameAttrs(uint32_t a, uint32_t b) const {
        const Node& x = nodes[a];
        const Node& y = nodes[b];
        if (x.attrCount != y.attrCount) return false;
        for (uint32_t i = 0; i < x.attrCount; ++i) {
            const NAttr& p = attrs[x.attrFrom + i];
            bool found = false;
            for (uint32_t j = 0; j < y.attrCount; ++j) {
                const NAttr& q = attrs[y.attrFrom + j];
                if (p.name == q.name && nodeAttrValue(p) == nodeAttrValue(q)) {
                    found = true;
                    break;
                }
            }
            if (!found) return false;
        }
        return true;
    }
    void pushActive(uint32_t n) {
        // Noah's Ark: three of a kind at most since the last marker
        int same = 0, earliest = -1;
        for (int k = static_cast<int>(active.size()) - 1; k >= 0; --k) {
            uint32_t e = active[k];
            if (e == kMarker) break;
            if (nodes[e].tag == nodes[n].tag && nodes[e].ns == nodes[n].ns && sameAttrs(e, n)) {
                ++same;
                earliest = k;
            }
        }
        if (same >= 3) active.erase(active.begin() + earliest);
        active.push_back(n);
    }
    void reconstruct() {
        if (active.empty()) return;
        uint32_t last = active.back();
        if (last == kMarker || onStack(last)) return;
        size_t k = active.size() - 1;
        while (k > 0) {
            uint32_t e = active[k - 1];
            if (e == kMarker || onStack(e)) break;
            --k;
        }
        for (; k < active.size(); ++k) {
            uint32_t copy = copyOf(active[k]);
            insertElementAt(copy, place());
            open.push_back(copy);
            active[k] = copy;
        }
    }
    // A new element for the token a formatting element was made for (its bytes: that start tag)
    uint32_t copyOf(uint32_t n) {
        uint32_t c = newNode(Kind::Element);
        Node& e = nodes[c];
        const Node& o = nodes[n];
        e.ns = o.ns;
        e.tag = o.tag;
        e.style = static_cast<uint16_t>((o.style & style::kHtmlNsMask) | style::kHtmlCopy);
        e.start = o.start;
        e.tagEnd = e.end = o.tagEnd;
        e.nameAt = o.nameAt;
        e.nameLen = o.nameLen;
        e.attrFrom = o.attrFrom;
        e.attrCount = o.attrCount;
        made += o.attrCount;
        return c;
    }
    void clearActiveToMarker() {
        while (!active.empty()) {
            uint32_t e = active.back();
            active.pop_back();
            if (e == kMarker) return;
        }
    }
    int activeIndex(uint32_t n) const {
        for (size_t k = active.size(); k-- > 0;) {
            if (active[k] == n) return static_cast<int>(k);
        }
        return -1;
    }

    // ---- text, comments --------------------------------------------------------------------
    bool wsOnly(const Token& t) const {
        switch (t.kind) {
        case TK::Chars: {
            size_t a = t.cdata ? t.dataAt : t.start, b = t.cdata ? t.dataEnd : t.end;
            for (size_t i = a; i < b; ++i) {
                if (!isWs(buf[i])) return false;
            }
            return true;
        }
        case TK::Ref:
            return t.n == 1 && html::isSpace(t.cp[0]);
        default:
            return false;
        }
    }
    // Characters that set frameset-ok to "not ok": any but white space, and in a CDATA section
    // (foreign content) any but white space and NUL, which becomes U+FFFD without setting it
    bool setsNotOk(const Token& t) const {
        if (t.kind == TK::Chars && t.cdata) {
            for (size_t i = t.dataAt; i < t.dataEnd; ++i) {
                if (!isWs(buf[i]) && buf[i] != '\0') return true;
            }
            return false;
        }
        return !wsOnly(t);
    }
    void insertText(const Token& t, Loc l) {
        if (l.parent == kNo || nodes[l.parent].kind == Kind::Document) return;
        if (t.kind == TK::Chars && t.cdata) {
            if (t.dataAt == t.dataEnd) return;
            uint32_t n = newNode(Kind::CData);
            nodes[n].start = t.start;
            nodes[n].end = t.end;
            if (l.fostered) nodes[n].style |= style::kHtmlMoved;
            insertAt(n, l.parent, l.before);
            return;
        }
        if (t.start >= t.end) return;
        bool rawText = t.kind == TK::Chars && t.raw;
        uint32_t prev = l.before != kNo ? nodes[l.before].prev : nodes[l.parent].last;
        if (prev != kNo && nodes[prev].kind == Kind::Text && nodes[prev].end == t.start &&
            ((nodes[prev].style & style::kHtmlRaw) != 0) == rawText) {
            nodes[prev].end = t.end;
            return;
        }
        uint32_t n = newNode(Kind::Text);
        nodes[n].start = t.start;
        nodes[n].end = t.end;
        nodes[n].style = static_cast<uint16_t>((rawText ? style::kHtmlRaw : 0) |
                                               (l.fostered ? style::kHtmlMoved : 0));
        insertAt(n, l.parent, l.before);
    }
    void insertChars(const Token& t) { insertText(t, place()); }
    void insertComment(const Token& t, Loc l) {
        if (l.parent == kNo) return;
        uint32_t n = newNode(t.kind == TK::PI ? Kind::PI : Kind::Comment);
        Node& c = nodes[n];
        c.start = t.start;
        c.end = t.end;
        if (t.kind == TK::PI) {
            c.nameAt = t.start + 2;
            c.nameLen = static_cast<uint32_t>(t.nameEnd - t.start - 2);
        } else {
            size_t head = std::min<size_t>(t.dataAt - t.start, 7);
            size_t tail = std::min<size_t>(t.end - t.dataEnd, 7);
            c.style = static_cast<uint16_t>(head | (tail << style::kHtmlTailShift));
            // Its markers in characters (they're ASCII): the Comments output's style
            comments.add(at(t.start), at(t.end) - at(t.start), kCommentXml,
                         static_cast<uint8_t>(head), static_cast<uint8_t>(tail));
        }
        if (l.fostered) c.style |= style::kHtmlMoved;
        insertAt(n, l.parent, l.before);
    }
    void insertComment(const Token& t) { insertComment(t, place()); }

    // ---- the dispatcher (13.2.6) ------------------------------------------------------------
    bool mathText(uint32_t n) const {
        const Node& e = nodes[n];
        return e.ns == html::kNsMath && (e.tag == T::mi || e.tag == T::mo || e.tag == T::mn ||
                                         e.tag == T::ms || e.tag == T::mtext);
    }
    bool htmlPoint(uint32_t n) const {
        const Node& e = nodes[n];
        if (e.ns == html::kNsMath) return e.tag == T::annotation_xml && e.htmlPoint;
        if (e.ns == html::kNsSvg)
            return e.tag == T::foreignObject || e.tag == T::desc || e.tag == T::title;
        return false;
    }
    bool chars(const Token& t) const {
        return t.kind == TK::Chars || t.kind == TK::Ref || t.kind == TK::Null;
    }
    bool htmlContent(const Token& t) const {
        if (open.empty()) return true;
        uint32_t n = current();
        const Node& e = nodes[n];
        if (e.ns == html::kNsHtml) return true;
        if (mathText(n)) {
            if (t.kind == TK::StartTag && t.tag != T::mglyph && t.tag != T::malignmark) return true;
            if (chars(t)) return true;
        }
        if (e.ns == html::kNsMath && e.tag == T::annotation_xml && t.kind == TK::StartTag &&
            t.tag == T::svg)
            return true;
        if (htmlPoint(n) && (t.kind == TK::StartTag || chars(t))) return true;
        return t.kind == TK::Eof;
    }

    void dispatch(Token& t) {
        for (int guard = 0; guard < (1 << 20); ++guard) {
            bool again = htmlContent(t) ? inMode(mode, t) : foreign(t);
            if (!again) return;
        }
    }

    // One token from the tokenizer: characters in pieces all white space or none
    void process(Token& t) {
        cur = t;
        if (t.kind == TK::StartTag || t.kind == TK::EndTag) t.tag = intern(t.name);
        if (skipLf) {
            skipLf = false;
            if (t.kind == TK::Chars && !t.cdata && t.start < t.end &&
                (buf[t.start] == '\n' || buf[t.start] == '\r')) {
                t.start +=
                    buf[t.start] == '\r' && t.start + 1 < t.end && buf[t.start + 1] == '\n' ? 2 : 1;
                if (t.start >= t.end) return;
            } else if (t.kind == TK::Ref && t.n == 1 && t.cp[0] == 0x0A) {
                return;
            }
        }
        if (t.kind == TK::Chars && !t.cdata) {
            // White space and the rest apart: several modes treat them apart
            while (t.start < t.end) {
                Token piece = t;
                size_t e = t.start;
                bool ws = isWs(buf[e]);
                while (e < t.end && isWs(buf[e]) == ws) ++e;
                piece.end = e;
                t.start = e;
                cur = piece;
                dispatch(piece);
            }
            return;
        }
        if (t.kind == TK::Chars && t.cdata && htmlContent(t) &&
            std::memchr(buf.data() + t.dataAt, 0, t.dataEnd - t.dataAt)) {
            // A CDATA section at an integration point with a NUL: the HTML rules drop the NUL,
            // so its characters are raw texts around it (its markers belong to no item)
            size_t i = t.dataAt;
            while (i < t.dataEnd) {
                Token piece;
                piece.kind = buf[i] == '\0' ? TK::Null : TK::Chars;
                piece.raw = true;
                piece.start = i;
                size_t e = i;
                while (e < t.dataEnd && (buf[e] == '\0') == (piece.kind == TK::Null)) ++e;
                piece.end = piece.kind == TK::Null ? i + 1 : e;
                i = piece.end;
                cur = piece;
                dispatch(piece);
            }
            return;
        }
        dispatch(t);
        if (t.kind == TK::StartTag && t.selfClosing && !t.ack)
            error(Err::NonVoidHtmlElementStartTagWithTrailingSolidus, t.start);
    }

    // ---- the insertion modes (13.2.6.4) -------------------------------------------------------
    // Each returns true when the token is to be reprocessed
    bool inMode(Mode m, Token& t) {
        switch (m) {
        case Mode::Initial:
            return initial(t);
        case Mode::BeforeHtml:
            return beforeHtml(t);
        case Mode::BeforeHead:
            return beforeHead(t);
        case Mode::InHead:
            return inHead(t);
        case Mode::InHeadNoscript:
            return inHeadNoscript(t);
        case Mode::AfterHead:
            return afterHead(t);
        case Mode::InBody:
            return inBody(t);
        case Mode::Text:
            return text(t);
        case Mode::InTable:
            return inTable(t);
        case Mode::InTableText:
            return inTableText(t);
        case Mode::InCaption:
            return inCaption(t);
        case Mode::InColumnGroup:
            return inColumnGroup(t);
        case Mode::InTableBody:
            return inTableBody(t);
        case Mode::InRow:
            return inRow(t);
        case Mode::InCell:
            return inCell(t);
        case Mode::InTemplate:
            return inTemplate(t);
        case Mode::AfterBody:
            return afterBody(t);
        case Mode::InFrameset:
            return inFrameset(t);
        case Mode::AfterFrameset:
            return afterFrameset(t);
        case Mode::AfterAfterBody:
            return afterAfterBody(t);
        case Mode::AfterAfterFrameset:
            return afterAfterFrameset(t);
        }
        return false;
    }
    bool start(const Token& t, uint16_t a) const { return t.kind == TK::StartTag && t.tag == a; }
    bool end(const Token& t, uint16_t a) const { return t.kind == TK::EndTag && t.tag == a; }
    template <typename... Ts>
    bool startAny(const Token& t, Ts... a) const {
        return t.kind == TK::StartTag && ((t.tag == a) || ...);
    }
    template <typename... Ts>
    bool endAny(const Token& t, Ts... a) const {
        return t.kind == TK::EndTag && ((t.tag == a) || ...);
    }

    bool initial(Token& t) {
        if (chars(t) && wsOnly(t)) return false;
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t, {0, kNo});
            return false;
        }
        if (t.kind == TK::Doctype) {
            bool ok = t.name == "html" && !t.hasPublic &&
                      (!t.hasSystem || t.systemId == "about:legacy-compat");
            if (!ok) error(Err::NonConformingDoctype);
            uint32_t n = newNode(Kind::Doctype);
            nodes[n].start = t.start;
            nodes[n].end = t.end;
            nodes[n].nameAt = t.hasName ? t.nameAt : t.start;
            nodes[n].nameLen = t.hasName ? static_cast<uint32_t>(t.nameEnd - t.nameAt) : 0;
            insertAt(n, 0, kNo);
            quirks = html::doctypeQuirks(t);
            mode = Mode::BeforeHtml;
            return false;
        }
        error(Err::MissingDoctype);
        quirks = html::Quirks::Quirks;
        mode = Mode::BeforeHtml;
        return true;
    }

    bool beforeHtml(Token& t) {
        if (t.kind == TK::Doctype) {
            error(Err::UnexpectedDoctype);
            return false;
        }
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t, {0, kNo});
            return false;
        }
        if (chars(t) && wsOnly(t)) return false;
        if (start(t, T::html)) {
            uint32_t n = createElement(t, html::kNsHtml);
            insertAt(n, 0, kNo);
            open.push_back(n);
            mode = Mode::BeforeHead;
            return false;
        }
        if (t.kind == TK::EndTag && !endAny(t, T::head, T::body, T::html, T::br)) {
            error(Err::UnexpectedEndTag);
            return false;
        }
        insertImplied(T::html, 1, true);
        mode = Mode::BeforeHead;
        return true;
    }

    bool beforeHead(Token& t) {
        if (chars(t) && wsOnly(t)) return false;
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t);
            return false;
        }
        if (t.kind == TK::Doctype) {
            error(Err::UnexpectedDoctype);
            return false;
        }
        if (start(t, T::html)) return inBody(t);
        if (start(t, T::head)) {
            headPtr = insertHtml(t);
            mode = Mode::InHead;
            return false;
        }
        if (t.kind == TK::EndTag && !endAny(t, T::head, T::body, T::html, T::br)) {
            error(Err::UnexpectedEndTag);
            return false;
        }
        headPtr = insertImplied(T::head, 2);
        mode = Mode::InHead;
        return true;
    }

    void metaCharset(const Token& t) {
        // A <meta> declaring an encoding (13.2.6.4.4): kept for the note when it isn't UTF-8 (the
        // bytes are read as UTF-8 anyway, and UTF-16 is read as it is)
        if (!declared.empty() || this->enc != Enc::Utf8) return;
        std::string name;
        if (const html::TAttr* c = t.attr("charset")) {
            name = trimmed(attrValue(*c));
        } else if (const html::TAttr* h = t.attr("http-equiv")) {
            const html::TAttr* c2 = t.attr("content");
            if (c2 && ieq(trimmed(attrValue(*h)), "content-type")) name = charsetOf(attrValue(*c2));
        }
        if (!name.empty() && !utf8Label(name)) declared = name;
    }
    // 2.6.? "extracting a character encoding from a meta element": `charset=` in a content value
    static std::string charsetOf(const std::string& v) {
        size_t i = 0;
        for (;;) {
            size_t k = std::string::npos;
            for (size_t j = i; j + 7 <= v.size(); ++j) {
                if (ieq(std::string_view(v).substr(j, 7), "charset")) {
                    k = j;
                    break;
                }
            }
            if (k == std::string::npos) return {};
            size_t j = k + 7;
            while (j < v.size() && isWs(v[j])) ++j;
            if (j >= v.size() || v[j] != '=') {
                i = k + 7;
                continue;
            }
            ++j;
            while (j < v.size() && isWs(v[j])) ++j;
            if (j >= v.size()) return {};
            if (v[j] == '"' || v[j] == '\'') {
                size_t e = v.find(v[j], j + 1);
                if (e == std::string::npos) return {};
                return v.substr(j + 1, e - j - 1);
            }
            size_t e = j;
            while (e < v.size() && !isWs(v[e]) && v[e] != ';') ++e;
            return v.substr(j, e - j);
        }
    }
    static std::string prescanCharset(const std::string& b);
    // UTF-8's labels (Encoding 4.2), and UTF-16's (a declaration of UTF-16 is read as UTF-8,
    // 13.2.3.4); x-user-defined isn't one of them
    static bool utf8Label(const std::string& n) {
        static const char* const labels[] = {"unicode-1-1-utf-8",
                                             "unicode11utf8",
                                             "unicode20utf8",
                                             "utf-8",
                                             "utf8",
                                             "x-unicode20utf8",
                                             "unicodefffe",
                                             "utf-16be",
                                             "csunicode",
                                             "iso-10646-ucs-2",
                                             "ucs-2",
                                             "unicode",
                                             "unicodefeff",
                                             "utf-16",
                                             "utf-16le"};
        for (const char* l : labels) {
            if (ieq(n, l)) return true;
        }
        return false;
    }

    void rawText(Token& t, html::TState s) {
        insertHtml(t);
        tok->setState(s);
        original = mode;
        mode = Mode::Text;
    }

    bool inHead(Token& t) {
        if (chars(t) && wsOnly(t)) {
            insertChars(t);
            return false;
        }
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t);
            return false;
        }
        if (t.kind == TK::Doctype) {
            error(Err::UnexpectedDoctype);
            return false;
        }
        if (start(t, T::html)) return inBody(t);
        if (startAny(t, T::base, T::basefont, T::bgsound, T::link)) {
            insertHtml(t);
            pop();
            t.ack = true;
            return false;
        }
        if (start(t, T::meta)) {
            insertHtml(t);
            pop();
            t.ack = true;
            metaCharset(t);
            return false;
        }
        if (start(t, T::title)) {
            rawText(t, html::TState::Rcdata);
            return false;
        }
        if (startAny(t, T::noframes, T::style)) {
            rawText(t, html::TState::Rawtext);
            return false;
        }
        if (start(t, T::noscript)) {
            // The scripting flag is off: its content is markup
            insertHtml(t);
            mode = Mode::InHeadNoscript;
            return false;
        }
        if (start(t, T::script)) {
            uint32_t n = createElement(t, html::kNsHtml);
            insertElementAt(n, place());
            open.push_back(n);
            tok->setState(html::TState::ScriptData);
            original = mode;
            mode = Mode::Text;
            return false;
        }
        if (end(t, T::head)) {
            pop();
            mode = Mode::AfterHead;
            return false;
        }
        if (start(t, T::template_)) {
            active.push_back(kMarker);
            framesetOk = false;
            mode = Mode::InTemplate;
            templateModes.push_back(Mode::InTemplate);
            insertHtml(t);
            return false;
        }
        if (end(t, T::template_)) {
            bool any = false;
            for (uint32_t n : open) any = any || isEl(n, T::template_);
            if (!any) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            generateImpliedEndThoroughly();
            if (!isEl(current(), T::template_)) error(Err::EndTagWithOpenElements);
            popUntilTag(T::template_);
            clearActiveToMarker();
            templateModes.pop_back();
            resetMode();
            return false;
        }
        if (start(t, T::head) || (t.kind == TK::EndTag && !endAny(t, T::body, T::html, T::br))) {
            error(t.kind == TK::StartTag ? Err::UnexpectedStartTag : Err::UnexpectedEndTag);
            return false;
        }
        pop();
        mode = Mode::AfterHead;
        return true;
    }

    bool inHeadNoscript(Token& t) {
        if (t.kind == TK::Doctype) {
            error(Err::UnexpectedDoctype);
            return false;
        }
        if (start(t, T::html)) return inBody(t);
        if (end(t, T::noscript)) {
            pop();
            mode = Mode::InHead;
            return false;
        }
        if ((chars(t) && wsOnly(t)) || t.kind == TK::Comment || t.kind == TK::PI ||
            startAny(t, T::basefont, T::bgsound, T::link, T::meta, T::noframes, T::style))
            return inHead(t);
        if (startAny(t, T::head, T::noscript) || (t.kind == TK::EndTag && !end(t, T::br))) {
            error(t.kind == TK::StartTag ? Err::UnexpectedStartTag : Err::UnexpectedEndTag);
            return false;
        }
        error(chars(t) ? Err::UnexpectedCharacter : Err::UnexpectedStartTag);
        pop();
        mode = Mode::InHead;
        return true;
    }

    bool afterHead(Token& t) {
        if (chars(t) && wsOnly(t)) {
            insertChars(t);
            return false;
        }
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t);
            return false;
        }
        if (t.kind == TK::Doctype) {
            error(Err::UnexpectedDoctype);
            return false;
        }
        if (start(t, T::html)) return inBody(t);
        if (start(t, T::body)) {
            insertHtml(t);
            framesetOk = false;
            mode = Mode::InBody;
            return false;
        }
        if (start(t, T::frameset)) {
            insertHtml(t);
            mode = Mode::InFrameset;
            return false;
        }
        if (startAny(t, T::base, T::basefont, T::bgsound, T::link, T::meta, T::noframes, T::script,
                     T::style, T::template_, T::title)) {
            error(Err::UnexpectedStartTag);
            open.push_back(headPtr);
            bool again = inHead(t);
            for (size_t k = open.size(); k-- > 0;) {
                if (open[k] == headPtr) {
                    open.erase(open.begin() + static_cast<ptrdiff_t>(k));
                    break;
                }
            }
            return again;
        }
        if (end(t, T::template_)) return inHead(t);
        if (start(t, T::head) || (t.kind == TK::EndTag && !endAny(t, T::body, T::html, T::br))) {
            error(t.kind == TK::StartTag ? Err::UnexpectedStartTag : Err::UnexpectedEndTag);
            return false;
        }
        insertImplied(T::body, 3);
        framesetOk = true;
        mode = Mode::InBody;
        return true;
    }

    // An element in the stack that may be left open at the end (13.2.6.4.7, EOF and </body>)
    bool mayStayOpen(uint32_t n) const {
        if (!isHtmlEl(n)) return false;
        switch (nodes[n].tag) {
        case T::dd:
        case T::dt:
        case T::li:
        case T::optgroup:
        case T::option:
        case T::p:
        case T::rb:
        case T::rp:
        case T::rt:
        case T::rtc:
        case T::tbody:
        case T::td:
        case T::tfoot:
        case T::th:
        case T::thead:
        case T::tr:
        case T::body:
        case T::html:
            return true;
        default:
            return false;
        }
    }
    void checkOpenAtEnd(Err e) {
        for (uint32_t n : open) {
            if (!mayStayOpen(n)) {
                error(e);
                return;
            }
        }
    }
    void mergeAttrs(uint32_t n, const Token& t) {
        // Copies the element's attributes to the pool's end, then the token's new ones
        Node& e = nodes[n];
        uint32_t from = static_cast<uint32_t>(attrs.size());
        std::vector<NAttr> mine(attrs.begin() + e.attrFrom,
                                attrs.begin() + e.attrFrom + e.attrCount);
        bool added = false;
        for (const html::TAttr& a : t.attrs) {
            if (a.dup) continue;
            bool has = false;
            for (const NAttr& m : mine) has = has || m.name == a.name;
            if (has) continue;
            NAttr na;
            na.nameAt = a.nameAt;
            na.nameEnd = a.nameEnd;
            na.valAt = a.valAt;
            na.valEnd = a.valEnd;
            na.name = a.name;
            na.style =
                static_cast<uint16_t>(style::kHtmlMoved | (a.name == "id" ? style::kXmlId : 0));
            mine.push_back(std::move(na));
            ++made;
            added = true;
        }
        if (!added) return;
        for (NAttr& m : mine) attrs.push_back(std::move(m));
        nodes[n].attrFrom = from;
        nodes[n].attrCount = static_cast<uint32_t>(attrs.size() - from);
    }

    void anyOtherEndTag(Token& t) {
        for (size_t k = open.size(); k-- > 0;) {
            uint32_t n = open[k];
            if (isHtmlEl(n) && nodes[n].tag == t.tag) {
                generateImpliedEnd(t.tag);
                if (n != current()) error(Err::EndTagWithOpenElements);
                popUntilNode(n);
                return;
            }
            if (special(n)) {
                error(Err::UnexpectedEndTag);
                return;
            }
        }
    }

    // A node the adoption agency takes from its parent (a copy is marked as a copy only)
    void moved(uint32_t n) {
        if (!(nodes[n].style & style::kHtmlCopy)) nodes[n].style |= style::kHtmlMoved;
    }
    // 13.2.6.4.7: the adoption agency algorithm; false: act as "any other end tag"
    bool adoption(Token& t) {
        uint16_t subject = t.tag;
        uint32_t c = current();
        if (isEl(c, subject) && activeIndex(c) < 0) {
            pop();
            return true;
        }
        for (int outer = 0; outer < 8; ++outer) {
            int fi = -1;
            for (int k = static_cast<int>(active.size()) - 1; k >= 0; --k) {
                uint32_t e = active[k];
                if (e == kMarker) break;
                if (isEl(e, subject)) {
                    fi = k;
                    break;
                }
            }
            if (fi < 0) return false;
            uint32_t formatting = active[fi];
            if (!onStack(formatting)) {
                error(Err::MisnestedFormattingElement);
                active.erase(active.begin() + fi);
                return true;
            }
            if (!nodeInScope(formatting)) {
                error(Err::MisnestedFormattingElement);
                return true;
            }
            if (formatting != current()) error(Err::MisnestedFormattingElement);
            size_t fpos = std::find(open.begin(), open.end(), formatting) - open.begin();
            uint32_t furthest = kNo;
            size_t furthestPos = 0;
            for (size_t k = fpos + 1; k < open.size(); ++k) {
                if (special(open[k])) {
                    furthest = open[k];
                    furthestPos = k;
                    break;
                }
            }
            if (furthest == kNo) {
                popUntilNode(formatting);
                int k = activeIndex(formatting);
                if (k >= 0) active.erase(active.begin() + k);
                return true;
            }
            uint32_t common = open[fpos - 1];
            // The bookmark: where the formatting element is in the list
            size_t bookmark = static_cast<size_t>(fi);
            uint32_t node = furthest, lastNode = furthest;
            size_t nodePos = furthestPos;
            for (int inner = 1;; ++inner) {
                // The element above node in the stack (as it was, if node was removed)
                --nodePos;
                node = open[nodePos];
                if (node == formatting) break;
                int ai = activeIndex(node);
                if (inner > 3 && ai >= 0) {
                    active.erase(active.begin() + ai);
                    if (static_cast<size_t>(ai) < bookmark) --bookmark;
                    ai = -1;
                }
                if (ai < 0) {
                    open.erase(open.begin() + static_cast<ptrdiff_t>(nodePos));
                    ended(node);
                    continue;
                }
                uint32_t copy = copyOf(node);
                active[ai] = copy;
                open[nodePos] = copy;
                ended(node);
                node = copy;
                if (lastNode == furthest) bookmark = static_cast<size_t>(ai) + 1;
                moved(lastNode);
                insertAt(lastNode, node, kNo);
                lastNode = node;
            }
            Loc l = place(common);
            moved(lastNode);
            unlink(lastNode);
            if (!(nodes[l.parent].kind == Kind::Document && hasElementChild(l.parent)))
                insertAt(lastNode, l.parent, l.before);
            uint32_t ne = copyOf(formatting);
            // Its children to the new element
            while (nodes[furthest].first != kNo) {
                uint32_t ch = nodes[furthest].first;
                moved(ch);
                insertAt(ch, ne, kNo);
            }
            insertAt(ne, furthest, kNo);
            // The list: the new element at the bookmark, the old one out
            int oldK = activeIndex(formatting);
            active.insert(
                active.begin() + static_cast<ptrdiff_t>(std::min(bookmark, active.size())), ne);
            oldK = -1;
            for (size_t k = 0; k < active.size(); ++k) {
                if (active[k] == formatting) {
                    oldK = static_cast<int>(k);
                    break;
                }
            }
            if (oldK >= 0) active.erase(active.begin() + oldK);
            // The stack: the old one out, the new one below the furthest block
            removeFromStack(formatting);
            size_t fb = std::find(open.begin(), open.end(), furthest) - open.begin();
            open.insert(open.begin() + static_cast<ptrdiff_t>(fb) + 1, ne);
        }
        return true;
    }

    bool inBody(Token& t) {
        if (t.kind == TK::Null) {
            error(Err::UnexpectedNullCharacter, t.start);
            return false;
        }
        if (chars(t)) {
            reconstruct();
            insertChars(t);
            if (setsNotOk(t)) framesetOk = false;
            return false;
        }
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t);
            return false;
        }
        if (t.kind == TK::Doctype) {
            error(Err::UnexpectedDoctype);
            return false;
        }
        if (t.kind == TK::Eof) {
            if (!templateModes.empty()) return inTemplate(t);
            checkOpenAtEnd(Err::EofWithOpenElements);
            parsed = true;
            return false;
        }
        if (t.kind == TK::StartTag) return inBodyStart(t);
        return inBodyEnd(t);
    }

    bool inBodyStart(Token& t) {
        switch (t.tag) {
        case T::html: {
            error(Err::UnexpectedStartTag);
            for (uint32_t n : open) {
                if (isEl(n, T::template_)) return false;
            }
            mergeAttrs(open[0], t);
            return false;
        }
        case T::base:
        case T::basefont:
        case T::bgsound:
        case T::link:
        case T::meta:
        case T::noframes:
        case T::script:
        case T::style:
        case T::template_:
        case T::title:
            return inHead(t);
        case T::body: {
            error(Err::UnexpectedStartTag);
            bool tmpl = false;
            for (uint32_t n : open) tmpl = tmpl || isEl(n, T::template_);
            if (open.size() < 2 || !isEl(open[1], T::body) || tmpl) return false;
            framesetOk = false;
            mergeAttrs(open[1], t);
            return false;
        }
        case T::frameset: {
            error(Err::UnexpectedStartTag);
            if (open.size() < 2 || !isEl(open[1], T::body)) return false;
            if (!framesetOk) return false;
            unlink(open[1]);
            while (open.size() > 1) pop();
            insertHtml(t);
            mode = Mode::InFrameset;
            return false;
        }
        case T::address:
        case T::article:
        case T::aside:
        case T::blockquote:
        case T::center:
        case T::details:
        case T::dialog:
        case T::dir:
        case T::div:
        case T::dl:
        case T::fieldset:
        case T::figcaption:
        case T::figure:
        case T::footer:
        case T::header:
        case T::hgroup:
        case T::main:
        case T::menu:
        case T::nav:
        case T::ol:
        case T::p:
        case T::search:
        case T::section:
        case T::summary:
        case T::ul:
            closePInButtonScope();
            insertHtml(t);
            return false;
        case T::h1:
        case T::h2:
        case T::h3:
        case T::h4:
        case T::h5:
        case T::h6:
            closePInButtonScope();
            if (isHeading(current())) {
                error(Err::UnexpectedStartTag);
                pop();
            }
            insertHtml(t);
            return false;
        case T::pre:
        case T::listing:
            closePInButtonScope();
            insertHtml(t);
            skipLf = true;
            framesetOk = false;
            return false;
        case T::form: {
            bool tmpl = false;
            for (uint32_t n : open) tmpl = tmpl || isEl(n, T::template_);
            if (formPtr != kNo && !tmpl) {
                error(Err::UnexpectedStartTag);
                return false;
            }
            closePInButtonScope();
            uint32_t n = insertHtml(t);
            if (!tmpl) formPtr = n;
            return false;
        }
        case T::li:
        case T::dd:
        case T::dt: {
            framesetOk = false;
            for (size_t k = open.size(); k-- > 0;) {
                uint32_t n = open[k];
                bool hit = t.tag == T::li ? isEl(n, T::li) : (isEl(n, T::dd) || isEl(n, T::dt));
                if (hit) {
                    uint16_t tag = nodes[n].tag;
                    generateImpliedEnd(tag);
                    if (!isEl(current(), tag)) error(Err::EndTagWithOpenElements);
                    popUntilTag(tag);
                    break;
                }
                if (special(n) && !isEl(n, T::address) && !isEl(n, T::div) && !isEl(n, T::p)) break;
            }
            closePInButtonScope();
            insertHtml(t);
            return false;
        }
        case T::plaintext:
            closePInButtonScope();
            insertHtml(t);
            tok->setState(html::TState::Plaintext);
            return false;
        case T::button:
            if (inScope(T::button)) {
                error(Err::UnexpectedStartTag);
                generateImpliedEnd();
                popUntilTag(T::button);
            }
            reconstruct();
            insertHtml(t);
            framesetOk = false;
            return false;
        case T::a: {
            for (size_t k = active.size(); k-- > 0;) {
                uint32_t e = active[k];
                if (e == kMarker) break;
                if (isEl(e, T::a)) {
                    error(Err::MisnestedFormattingElement);
                    Token fake = t;
                    fake.kind = TK::EndTag;
                    if (!adoption(fake)) anyOtherEndTag(fake);
                    int ai = activeIndex(e);
                    if (ai >= 0) active.erase(active.begin() + ai);
                    removeFromStack(e);
                    break;
                }
            }
            reconstruct();
            pushActive(insertHtml(t));
            return false;
        }
        case T::b:
        case T::big:
        case T::code:
        case T::em:
        case T::font:
        case T::i:
        case T::s:
        case T::small:
        case T::strike:
        case T::strong:
        case T::tt:
        case T::u:
            reconstruct();
            pushActive(insertHtml(t));
            return false;
        case T::nobr:
            reconstruct();
            if (inScope(T::nobr)) {
                error(Err::MisnestedFormattingElement);
                Token fake = t;
                fake.kind = TK::EndTag;
                if (!adoption(fake)) anyOtherEndTag(fake);
                reconstruct();
            }
            pushActive(insertHtml(t));
            return false;
        case T::applet:
        case T::marquee:
        case T::object:
            reconstruct();
            insertHtml(t);
            active.push_back(kMarker);
            framesetOk = false;
            return false;
        case T::table:
            if (quirks != html::Quirks::Quirks) closePInButtonScope();
            insertHtml(t);
            framesetOk = false;
            mode = Mode::InTable;
            return false;
        case T::area:
        case T::br:
        case T::embed:
        case T::img:
        case T::keygen:
        case T::wbr:
            reconstruct();
            insertHtml(t);
            pop();
            t.ack = true;
            framesetOk = false;
            return false;
        case T::input: {
            if (inScope(T::select)) {
                error(Err::UnexpectedStartTag);
                popUntilTag(T::select);
            }
            reconstruct();
            insertHtml(t);
            pop();
            t.ack = true;
            const html::TAttr* ty = t.attr("type");
            if (!ty || !ieq(attrValue(*ty), "hidden")) framesetOk = false;
            return false;
        }
        case T::param:
        case T::source:
        case T::track:
            insertHtml(t);
            pop();
            t.ack = true;
            return false;
        case T::hr:
            closePInButtonScope();
            if (inScope(T::select)) {
                generateImpliedEnd();
                if (inScope(T::option) || inScope(T::optgroup)) error(Err::UnexpectedStartTag);
            }
            insertHtml(t);
            pop();
            t.ack = true;
            framesetOk = false;
            return false;
        case T::image:
            error(Err::UnexpectedStartTag);
            t.name = "img";
            t.tag = T::img;
            return true;
        case T::textarea:
            insertHtml(t);
            skipLf = true;
            tok->setState(html::TState::Rcdata);
            original = mode;
            framesetOk = false;
            mode = Mode::Text;
            return false;
        case T::xmp:
            closePInButtonScope();
            reconstruct();
            framesetOk = false;
            rawText(t, html::TState::Rawtext);
            return false;
        case T::iframe:
            framesetOk = false;
            rawText(t, html::TState::Rawtext);
            return false;
        case T::noembed:
            rawText(t, html::TState::Rawtext);
            return false;
        case T::select:
            if (inScope(T::select)) {
                error(Err::UnexpectedStartTag);
                popUntilTag(T::select);
            } else {
                reconstruct();
                insertHtml(t);
                framesetOk = false;
            }
            return false;
        case T::option:
            if (inScope(T::select)) {
                generateImpliedEnd(T::optgroup);
                if (inScope(T::option)) error(Err::UnexpectedStartTag);
            } else if (isEl(current(), T::option)) {
                pop();
            }
            reconstruct();
            insertHtml(t);
            return false;
        case T::optgroup:
            if (inScope(T::select)) {
                generateImpliedEnd();
                if (inScope(T::option) || inScope(T::optgroup)) error(Err::UnexpectedStartTag);
            } else if (isEl(current(), T::option)) {
                pop();
            }
            reconstruct();
            insertHtml(t);
            return false;
        case T::rb:
        case T::rtc:
            if (inScope(T::ruby)) {
                generateImpliedEnd();
                if (!isEl(current(), T::ruby)) error(Err::UnexpectedStartTag);
            }
            insertHtml(t);
            return false;
        case T::rp:
        case T::rt:
            if (inScope(T::ruby)) {
                generateImpliedEnd(T::rtc);
                if (!isEl(current(), T::rtc) && !isEl(current(), T::ruby))
                    error(Err::UnexpectedStartTag);
            }
            insertHtml(t);
            return false;
        case T::math:
        case T::svg: {
            reconstruct();
            insertForeign(t, t.tag == T::math ? html::kNsMath : html::kNsSvg);
            if (t.selfClosing) {
                pop();
                t.ack = true;
            }
            return false;
        }
        case T::caption:
        case T::col:
        case T::colgroup:
        case T::frame:
        case T::head:
        case T::tbody:
        case T::td:
        case T::tfoot:
        case T::th:
        case T::thead:
        case T::tr:
            error(Err::UnexpectedStartTag);
            return false;
        default:
            reconstruct();
            insertHtml(t);
            return false;
        }
    }

    bool inBodyEnd(Token& t) {
        switch (t.tag) {
        case T::template_:
            return inHead(t);
        case T::body:
        case T::html: {
            if (!inScope(T::body)) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            checkOpenAtEnd(Err::EndTagWithOpenElements);
            if (t.tag == T::body && open.size() >= 2 && isEl(open[1], T::body)) {
                // The body's bytes end with its end tag (it stays open: nothing pops it)
                Node& b = nodes[open[1]];
                if (!(b.style & style::kHtmlImplied)) b.end = std::max(t.end, b.tagEnd);
            }
            mode = Mode::AfterBody;
            return t.tag == T::html;
        }
        case T::address:
        case T::article:
        case T::aside:
        case T::blockquote:
        case T::button:
        case T::center:
        case T::details:
        case T::dialog:
        case T::dir:
        case T::div:
        case T::dl:
        case T::fieldset:
        case T::figcaption:
        case T::figure:
        case T::footer:
        case T::header:
        case T::hgroup:
        case T::listing:
        case T::main:
        case T::menu:
        case T::nav:
        case T::ol:
        case T::pre:
        case T::search:
        case T::section:
        case T::select:
        case T::summary:
        case T::ul:
            if (!inScope(t.tag)) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            generateImpliedEnd();
            if (!isEl(current(), t.tag)) error(Err::EndTagWithOpenElements);
            popUntilTag(t.tag);
            return false;
        case T::form: {
            bool tmpl = false;
            for (uint32_t n : open) tmpl = tmpl || isEl(n, T::template_);
            if (!tmpl) {
                uint32_t node = formPtr;
                formPtr = kNo;
                if (node == kNo || !nodeInScope(node)) {
                    error(Err::UnexpectedEndTag);
                    return false;
                }
                generateImpliedEnd();
                if (current() != node) error(Err::EndTagWithOpenElements);
                removeFromStack(node);
            } else {
                if (!inScope(T::form)) {
                    error(Err::UnexpectedEndTag);
                    return false;
                }
                generateImpliedEnd();
                if (!isEl(current(), T::form)) error(Err::EndTagWithOpenElements);
                popUntilTag(T::form);
            }
            return false;
        }
        case T::p:
            if (!inScope(T::p, Scope::Button)) {
                error(Err::UnexpectedEndTag);
                insertImplied(T::p, 7);
            }
            closeP();
            return false;
        case T::li:
            if (!inScope(T::li, Scope::ListItem)) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            generateImpliedEnd(T::li);
            if (!isEl(current(), T::li)) error(Err::EndTagWithOpenElements);
            popUntilTag(T::li);
            return false;
        case T::dd:
        case T::dt:
            if (!inScope(t.tag)) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            generateImpliedEnd(t.tag);
            if (!isEl(current(), t.tag)) error(Err::EndTagWithOpenElements);
            popUntilTag(t.tag);
            return false;
        case T::h1:
        case T::h2:
        case T::h3:
        case T::h4:
        case T::h5:
        case T::h6:
            if (!headingInScope()) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            generateImpliedEnd();
            if (!isEl(current(), t.tag)) error(Err::EndTagWithOpenElements);
            while (!open.empty()) {
                uint32_t n = open.back();
                pop();
                if (isHeading(n)) break;
            }
            return false;
        case T::a:
        case T::b:
        case T::big:
        case T::code:
        case T::em:
        case T::font:
        case T::i:
        case T::nobr:
        case T::s:
        case T::small:
        case T::strike:
        case T::strong:
        case T::tt:
        case T::u:
            if (!adoption(t)) anyOtherEndTag(t);
            return false;
        case T::applet:
        case T::marquee:
        case T::object:
            if (!inScope(t.tag)) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            generateImpliedEnd();
            if (!isEl(current(), t.tag)) error(Err::EndTagWithOpenElements);
            popUntilTag(t.tag);
            clearActiveToMarker();
            return false;
        case T::br: {
            error(Err::UnexpectedEndTag);
            Token br = t;
            br.attrs.clear();
            br.selfClosing = false;
            reconstruct();
            insertHtml(br);
            pop();
            framesetOk = false;
            return false;
        }
        default:
            anyOtherEndTag(t);
            return false;
        }
    }

    bool text(Token& t) {
        if (chars(t)) {
            insertChars(t);
            return false;
        }
        if (t.kind == TK::Eof) {
            error(Err::EofWithOpenElements);
            pop();
            mode = original;
            return true;
        }
        if (t.kind == TK::EndTag) {
            pop();
            mode = original;
        }
        return false;
    }

    void clearToTableContext() {
        while (!isEl(current(), T::table) && !isEl(current(), T::template_) &&
               !isEl(current(), T::html))
            pop();
    }
    void clearToTableBodyContext() {
        while (!isEl(current(), T::tbody) && !isEl(current(), T::tfoot) &&
               !isEl(current(), T::thead) && !isEl(current(), T::template_) &&
               !isEl(current(), T::html))
            pop();
    }
    void clearToTableRowContext() {
        while (!isEl(current(), T::tr) && !isEl(current(), T::template_) &&
               !isEl(current(), T::html))
            pop();
    }

    bool inTable(Token& t) {
        uint32_t c = current();
        if (chars(t) && (isEl(c, T::table) || isEl(c, T::tbody) || isEl(c, T::template_) ||
                         isEl(c, T::tfoot) || isEl(c, T::thead) || isEl(c, T::tr))) {
            pendingTable.clear();
            original = mode;
            mode = Mode::InTableText;
            return true;
        }
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t);
            return false;
        }
        if (t.kind == TK::Doctype) {
            error(Err::UnexpectedDoctype);
            return false;
        }
        if (start(t, T::caption)) {
            clearToTableContext();
            active.push_back(kMarker);
            insertHtml(t);
            mode = Mode::InCaption;
            return false;
        }
        if (start(t, T::colgroup)) {
            clearToTableContext();
            insertHtml(t);
            mode = Mode::InColumnGroup;
            return false;
        }
        if (start(t, T::col)) {
            clearToTableContext();
            insertImplied(T::colgroup, 6);
            mode = Mode::InColumnGroup;
            return true;
        }
        if (startAny(t, T::tbody, T::tfoot, T::thead)) {
            clearToTableContext();
            insertHtml(t);
            mode = Mode::InTableBody;
            return false;
        }
        if (startAny(t, T::td, T::th, T::tr)) {
            clearToTableContext();
            insertImplied(T::tbody, 4);
            mode = Mode::InTableBody;
            return true;
        }
        if (start(t, T::table)) {
            error(Err::UnexpectedStartTag);
            if (!inScope(T::table, Scope::Table)) return false;
            popUntilTag(T::table);
            resetMode();
            return true;
        }
        if (end(t, T::table)) {
            if (!inScope(T::table, Scope::Table)) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            popUntilTag(T::table);
            resetMode();
            return false;
        }
        if (endAny(t, T::body, T::caption, T::col, T::colgroup, T::html, T::tbody, T::td, T::tfoot,
                   T::th, T::thead, T::tr)) {
            error(Err::UnexpectedEndTag);
            return false;
        }
        if (startAny(t, T::style, T::script, T::template_) || end(t, T::template_))
            return inHead(t);
        if (start(t, T::input)) {
            const html::TAttr* ty = t.attr("type");
            if (ty && ieq(attrValue(*ty), "hidden")) {
                error(Err::UnexpectedStartTag);
                insertHtml(t);
                pop();
                t.ack = true;
                return false;
            }
        }
        if (start(t, T::form)) {
            error(Err::UnexpectedStartTag);
            bool tmpl = false;
            for (uint32_t n : open) tmpl = tmpl || isEl(n, T::template_);
            if (formPtr != kNo && !tmpl) return false;
            uint32_t n = insertHtml(t);
            if (!tmpl) formPtr = n;
            pop();
            return false;
        }
        if (t.kind == TK::Eof) return inBody(t);
        error(t.kind == TK::EndTag ? Err::UnexpectedEndTag : Err::FosterParented);
        foster = true;
        bool again = inBody(t);
        foster = false;
        return again;
    }

    bool inTableText(Token& t) {
        if (t.kind == TK::Null) {
            error(Err::UnexpectedNullCharacter, t.start);
            return false;
        }
        if (chars(t)) {
            pendingTable.push_back(t);
            return false;
        }
        bool nonWs = false;
        for (const Token& p : pendingTable) nonWs = nonWs || !wsOnly(p);
        std::vector<Token> list;
        list.swap(pendingTable);
        if (nonWs) {
            error(Err::FosterParented, list.front().start);
            for (Token& p : list) {
                foster = true;
                Cur saved = cur;
                cur = p;
                inBody(p);
                cur = saved;
                foster = false;
            }
        } else {
            for (const Token& p : list) insertChars(p);
        }
        mode = original;
        return true;
    }

    bool inCaption(Token& t) {
        bool closeAndReprocess = startAny(t, T::caption, T::col, T::colgroup, T::tbody, T::td,
                                          T::tfoot, T::th, T::thead, T::tr) ||
                                 end(t, T::table);
        if (end(t, T::caption) || closeAndReprocess) {
            if (!inScope(T::caption, Scope::Table)) {
                error(t.kind == TK::StartTag ? Err::UnexpectedStartTag : Err::UnexpectedEndTag);
                return false;
            }
            generateImpliedEnd();
            if (!isEl(current(), T::caption)) error(Err::EndTagWithOpenElements);
            popUntilTag(T::caption);
            clearActiveToMarker();
            mode = Mode::InTable;
            return closeAndReprocess;
        }
        if (endAny(t, T::body, T::col, T::colgroup, T::html, T::tbody, T::td, T::tfoot, T::th,
                   T::thead, T::tr)) {
            error(Err::UnexpectedEndTag);
            return false;
        }
        return inBody(t);
    }

    bool inColumnGroup(Token& t) {
        if (chars(t) && wsOnly(t)) {
            insertChars(t);
            return false;
        }
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t);
            return false;
        }
        if (t.kind == TK::Doctype) {
            error(Err::UnexpectedDoctype);
            return false;
        }
        if (start(t, T::html)) return inBody(t);
        if (start(t, T::col)) {
            insertHtml(t);
            pop();
            t.ack = true;
            return false;
        }
        if (end(t, T::colgroup)) {
            if (!isEl(current(), T::colgroup)) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            pop();
            mode = Mode::InTable;
            return false;
        }
        if (end(t, T::col)) {
            error(Err::UnexpectedEndTag);
            return false;
        }
        if (start(t, T::template_) || end(t, T::template_)) return inHead(t);
        if (t.kind == TK::Eof) return inBody(t);
        if (!isEl(current(), T::colgroup)) {
            error(chars(t)                 ? Err::UnexpectedCharacter
                  : t.kind == TK::StartTag ? Err::UnexpectedStartTag
                                           : Err::UnexpectedEndTag);
            return false;
        }
        pop();
        mode = Mode::InTable;
        return true;
    }

    bool inTableBody(Token& t) {
        if (start(t, T::tr)) {
            clearToTableBodyContext();
            insertHtml(t);
            mode = Mode::InRow;
            return false;
        }
        if (startAny(t, T::th, T::td)) {
            error(Err::UnexpectedStartTag);
            clearToTableBodyContext();
            insertImplied(T::tr, 5);
            mode = Mode::InRow;
            return true;
        }
        if (endAny(t, T::tbody, T::tfoot, T::thead)) {
            if (!inScope(t.tag, Scope::Table)) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            clearToTableBodyContext();
            pop();
            mode = Mode::InTable;
            return false;
        }
        if (startAny(t, T::caption, T::col, T::colgroup, T::tbody, T::tfoot, T::thead) ||
            end(t, T::table)) {
            if (!inScope(T::tbody, Scope::Table) && !inScope(T::thead, Scope::Table) &&
                !inScope(T::tfoot, Scope::Table)) {
                error(t.kind == TK::StartTag ? Err::UnexpectedStartTag : Err::UnexpectedEndTag);
                return false;
            }
            clearToTableBodyContext();
            pop();
            mode = Mode::InTable;
            return true;
        }
        if (endAny(t, T::body, T::caption, T::col, T::colgroup, T::html, T::td, T::th, T::tr)) {
            error(Err::UnexpectedEndTag);
            return false;
        }
        return inTable(t);
    }

    bool inRow(Token& t) {
        if (startAny(t, T::th, T::td)) {
            clearToTableRowContext();
            insertHtml(t);
            mode = Mode::InCell;
            active.push_back(kMarker);
            return false;
        }
        if (end(t, T::tr)) {
            if (!inScope(T::tr, Scope::Table)) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            clearToTableRowContext();
            pop();
            mode = Mode::InTableBody;
            return false;
        }
        if (startAny(t, T::caption, T::col, T::colgroup, T::tbody, T::tfoot, T::thead, T::tr) ||
            end(t, T::table)) {
            if (!inScope(T::tr, Scope::Table)) {
                error(t.kind == TK::StartTag ? Err::UnexpectedStartTag : Err::UnexpectedEndTag);
                return false;
            }
            clearToTableRowContext();
            pop();
            mode = Mode::InTableBody;
            return true;
        }
        if (endAny(t, T::tbody, T::tfoot, T::thead)) {
            if (!inScope(t.tag, Scope::Table)) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            if (!inScope(T::tr, Scope::Table)) return false;
            clearToTableRowContext();
            pop();
            mode = Mode::InTableBody;
            return true;
        }
        if (endAny(t, T::body, T::caption, T::col, T::colgroup, T::html, T::td, T::th)) {
            error(Err::UnexpectedEndTag);
            return false;
        }
        return inTable(t);
    }

    void closeCell() {
        generateImpliedEnd();
        if (!isEl(current(), T::td) && !isEl(current(), T::th)) error(Err::EndTagWithOpenElements);
        while (!open.empty()) {
            uint32_t n = open.back();
            pop();
            if (isEl(n, T::td) || isEl(n, T::th)) break;
        }
        clearActiveToMarker();
        mode = Mode::InRow;
    }

    bool inCell(Token& t) {
        if (endAny(t, T::td, T::th)) {
            if (!inScope(t.tag, Scope::Table)) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            generateImpliedEnd();
            if (!isEl(current(), t.tag)) error(Err::EndTagWithOpenElements);
            popUntilTag(t.tag);
            clearActiveToMarker();
            mode = Mode::InRow;
            return false;
        }
        if (startAny(t, T::caption, T::col, T::colgroup, T::tbody, T::td, T::tfoot, T::th, T::thead,
                     T::tr)) {
            if (!inScope(T::td, Scope::Table) && !inScope(T::th, Scope::Table)) {
                // The spec asserts a cell is open; a fragment's case, never a document's
                error(Err::UnexpectedStartTag);
                return false;
            }
            closeCell();
            return true;
        }
        if (endAny(t, T::body, T::caption, T::col, T::colgroup, T::html)) {
            error(Err::UnexpectedEndTag);
            return false;
        }
        if (endAny(t, T::table, T::tbody, T::tfoot, T::thead, T::tr)) {
            if (!inScope(t.tag, Scope::Table)) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            closeCell();
            return true;
        }
        return inBody(t);
    }

    bool inTemplate(Token& t) {
        if (chars(t) || t.kind == TK::Comment || t.kind == TK::PI || t.kind == TK::Doctype)
            return inBody(t);
        if (startAny(t, T::base, T::basefont, T::bgsound, T::link, T::meta, T::noframes, T::script,
                     T::style, T::template_, T::title) ||
            end(t, T::template_))
            return inHead(t);
        auto switchTo = [&](Mode m) {
            templateModes.pop_back();
            templateModes.push_back(m);
            mode = m;
            return true;
        };
        if (startAny(t, T::caption, T::colgroup, T::tbody, T::tfoot, T::thead))
            return switchTo(Mode::InTable);
        if (start(t, T::col)) return switchTo(Mode::InColumnGroup);
        if (start(t, T::tr)) return switchTo(Mode::InTableBody);
        if (startAny(t, T::td, T::th)) return switchTo(Mode::InRow);
        if (t.kind == TK::StartTag) return switchTo(Mode::InBody);
        if (t.kind == TK::EndTag) {
            error(Err::UnexpectedEndTag);
            return false;
        }
        // The end
        bool any = false;
        for (uint32_t n : open) any = any || isEl(n, T::template_);
        if (!any) {
            parsed = true;
            return false;
        }
        error(Err::EofWithOpenElements);
        popUntilTag(T::template_);
        clearActiveToMarker();
        templateModes.pop_back();
        resetMode();
        return true;
    }

    bool afterBody(Token& t) {
        if (chars(t) && wsOnly(t)) return inBody(t);
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t, {open[0], kNo});
            return false;
        }
        if (t.kind == TK::Doctype) {
            error(Err::UnexpectedDoctype);
            return false;
        }
        if (start(t, T::html)) return inBody(t);
        if (end(t, T::html)) {
            Node& h = nodes[open[0]];
            if (!(h.style & style::kHtmlImplied)) h.end = std::max(t.end, h.tagEnd);
            mode = Mode::AfterAfterBody;
            return false;
        }
        if (t.kind == TK::Eof) {
            parsed = true;
            return false;
        }
        error(chars(t)                 ? Err::UnexpectedCharacter
              : t.kind == TK::StartTag ? Err::UnexpectedStartTag
                                       : Err::UnexpectedEndTag);
        mode = Mode::InBody;
        return true;
    }

    bool inFrameset(Token& t) {
        if (chars(t) && wsOnly(t)) {
            insertChars(t);
            return false;
        }
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t);
            return false;
        }
        if (t.kind == TK::Doctype) {
            error(Err::UnexpectedDoctype);
            return false;
        }
        if (start(t, T::html)) return inBody(t);
        if (start(t, T::frameset)) {
            insertHtml(t);
            return false;
        }
        if (end(t, T::frameset)) {
            if (current() == open[0]) {
                error(Err::UnexpectedEndTag);
                return false;
            }
            pop();
            if (!isEl(current(), T::frameset)) mode = Mode::AfterFrameset;
            return false;
        }
        if (start(t, T::frame)) {
            insertHtml(t);
            pop();
            t.ack = true;
            return false;
        }
        if (start(t, T::noframes)) return inHead(t);
        if (t.kind == TK::Eof) {
            if (current() != open[0]) error(Err::EofWithOpenElements);
            parsed = true;
            return false;
        }
        error(chars(t)                 ? Err::UnexpectedCharacter
              : t.kind == TK::StartTag ? Err::UnexpectedStartTag
                                       : Err::UnexpectedEndTag);
        return false;
    }

    bool afterFrameset(Token& t) {
        if (chars(t) && wsOnly(t)) {
            insertChars(t);
            return false;
        }
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t);
            return false;
        }
        if (t.kind == TK::Doctype) {
            error(Err::UnexpectedDoctype);
            return false;
        }
        if (start(t, T::html)) return inBody(t);
        if (end(t, T::html)) {
            mode = Mode::AfterAfterFrameset;
            return false;
        }
        if (start(t, T::noframes)) return inHead(t);
        if (t.kind == TK::Eof) {
            parsed = true;
            return false;
        }
        error(chars(t)                 ? Err::UnexpectedCharacter
              : t.kind == TK::StartTag ? Err::UnexpectedStartTag
                                       : Err::UnexpectedEndTag);
        return false;
    }

    bool afterAfterBody(Token& t) {
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t, {0, kNo});
            return false;
        }
        if (t.kind == TK::Doctype || (chars(t) && wsOnly(t)) || start(t, T::html)) return inBody(t);
        if (t.kind == TK::Eof) {
            parsed = true;
            return false;
        }
        error(chars(t)                 ? Err::UnexpectedCharacter
              : t.kind == TK::StartTag ? Err::UnexpectedStartTag
                                       : Err::UnexpectedEndTag);
        mode = Mode::InBody;
        return true;
    }

    bool afterAfterFrameset(Token& t) {
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t, {0, kNo});
            return false;
        }
        if (t.kind == TK::Doctype || (chars(t) && wsOnly(t)) || start(t, T::html)) return inBody(t);
        if (t.kind == TK::Eof) {
            parsed = true;
            return false;
        }
        if (start(t, T::noframes)) return inHead(t);
        error(chars(t)                 ? Err::UnexpectedCharacter
              : t.kind == TK::StartTag ? Err::UnexpectedStartTag
                                       : Err::UnexpectedEndTag);
        return false;
    }

    // 13.2.4.1: reset the insertion mode appropriately
    void resetMode() {
        for (size_t k = open.size(); k-- > 0;) {
            uint32_t n = open[k];
            bool last = k == 0;
            if (!isHtmlEl(n)) continue;
            switch (nodes[n].tag) {
            case T::td:
            case T::th:
                if (!last) {
                    mode = Mode::InCell;
                    return;
                }
                break;
            case T::tr:
                mode = Mode::InRow;
                return;
            case T::tbody:
            case T::thead:
            case T::tfoot:
                mode = Mode::InTableBody;
                return;
            case T::caption:
                mode = Mode::InCaption;
                return;
            case T::colgroup:
                mode = Mode::InColumnGroup;
                return;
            case T::table:
                mode = Mode::InTable;
                return;
            case T::template_:
                mode = templateModes.empty() ? Mode::InBody : templateModes.back();
                return;
            case T::head:
                if (!last) {
                    mode = Mode::InHead;
                    return;
                }
                break;
            case T::body:
                mode = Mode::InBody;
                return;
            case T::frameset:
                mode = Mode::InFrameset;
                return;
            case T::html:
                mode = headPtr == kNo ? Mode::BeforeHead : Mode::AfterHead;
                return;
            default:
                break;
            }
            if (last) {
                mode = Mode::InBody;
                return;
            }
        }
        mode = Mode::InBody;
    }

    // ---- foreign content (13.2.6.5) ---------------------------------------------------------
    bool breakout(const Token& t) const {
        if (t.kind == TK::EndTag) return t.tag == T::br || t.tag == T::p;
        if (t.kind != TK::StartTag) return false;
        switch (t.tag) {
        case T::b:
        case T::big:
        case T::blockquote:
        case T::body:
        case T::br:
        case T::center:
        case T::code:
        case T::dd:
        case T::div:
        case T::dl:
        case T::dt:
        case T::em:
        case T::embed:
        case T::h1:
        case T::h2:
        case T::h3:
        case T::h4:
        case T::h5:
        case T::h6:
        case T::head:
        case T::hr:
        case T::i:
        case T::img:
        case T::li:
        case T::listing:
        case T::menu:
        case T::meta:
        case T::nobr:
        case T::ol:
        case T::p:
        case T::pre:
        case T::ruby:
        case T::s:
        case T::small:
        case T::span:
        case T::strong:
        case T::strike:
        case T::sub:
        case T::sup:
        case T::table:
        case T::tt:
        case T::u:
        case T::ul:
        case T::var:
            return true;
        case T::font:
            return t.attr("color") || t.attr("face") || t.attr("size");
        default:
            return false;
        }
    }

    bool foreign(Token& t) {
        if (t.kind == TK::Null) {
            error(Err::UnexpectedNullCharacter, t.start);
            insertChars(t);
            return false;
        }
        if (chars(t)) {
            insertChars(t);
            if (setsNotOk(t)) framesetOk = false;
            return false;
        }
        if (t.kind == TK::Comment || t.kind == TK::PI) {
            insertComment(t);
            return false;
        }
        if (t.kind == TK::Doctype) {
            error(Err::UnexpectedDoctype);
            return false;
        }
        if (breakout(t)) {
            error(Err::UnexpectedInForeignContent);
            while (!open.empty() && !mathText(current()) && !htmlPoint(current()) &&
                   !isHtmlEl(current()))
                pop();
            return inMode(mode, t);
        }
        if (t.kind == TK::StartTag) {
            uint8_t ns = nodes[current()].ns;
            insertForeign(t, ns);
            if (t.selfClosing) {
                pop();
                t.ack = true;
            }
            return false;
        }
        // An end tag
        if (t.kind == TK::EndTag && t.tag == T::script && nodes[current()].ns == html::kNsSvg &&
            nodes[current()].tag == T::script) {
            pop();
            return false;
        }
        auto lower = [&](uint32_t n) {
            std::string s = nameOf(n);
            for (char& c : s) {
                if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + 0x20);
            }
            return s;
        };
        size_t k = open.size() - 1;
        uint32_t node = open[k];
        if (lower(node) != t.name) error(Err::UnexpectedEndTag);
        for (;;) {
            if (k == 0) return false;
            if (lower(node) == t.name) {
                popUntilNode(node);
                return false;
            }
            --k;
            node = open[k];
            if (!isHtmlEl(node)) continue;
            return inMode(mode, t);
        }
    }

    // ---- the parse, in steps ----------------------------------------------------------------
    // About `bytes` of the input's tokens; true once the tree is built
    bool parse(uint64_t bytes) {
        if (!tok) {
            tok = std::make_unique<html::Tokenizer>(buf, errors);
            newNode(Kind::Document); // node 0
            nodes[0].start = 0;
            nodes[0].end = buf.size();
        }
        size_t stop = tok->position() + static_cast<size_t>(std::min<uint64_t>(bytes, buf.size()));
        while (!parsed) {
            uint32_t c = current();
            tok->setCdataAllowed(c != kNo && nodes[c].ns != html::kNsHtml);
            Token t;
            tok->next(t);
            if (t.kind == TK::Eof) cur = t;
            process(t);
            if (t.kind == TK::Eof) {
                // Every insertion mode stops at the end, after its own steps
                parsed = true;
            }
            if (!parsed && tok->position() >= stop) return false;
        }
        selectedContent();
        // Elements still open end with the input
        cur = Cur();
        cur.kind = TK::Eof;
        cur.start = cur.end = buf.size();
        while (!open.empty()) pop();
        return true;
    }

    // ---- the writer -------------------------------------------------------------------------
    void flush() {
        if (pending.empty()) return;
        out.write(pending.data(), pending.size());
        pending.clear();
    }
    Item itemOf(uint32_t n) const {
        const Node& x = nodes[n];
        Item it;
        it.kind = x.kind;
        it.style = x.style;
        it.offset = at(x.start);
        it.length = at(x.end) - it.offset;
        switch (x.kind) {
        case Kind::Element:
            if (!(x.style & style::kHtmlImplied)) {
                it.keyLength = static_cast<uint32_t>(at(x.nameAt + x.nameLen) - at(x.nameAt));
            }
            it.attrs = x.attrCount;
            break;
        case Kind::Doctype:
            it.keyAhead = static_cast<uint32_t>(at(x.nameAt) - it.offset);
            it.keyLength = static_cast<uint32_t>(at(x.nameAt + x.nameLen) - at(x.nameAt));
            break;
        case Kind::PI:
            it.keyLength = static_cast<uint32_t>(at(x.nameAt + x.nameLen) - at(x.nameAt));
            break;
        case Kind::Text: {
            bool ws = true;
            for (size_t i = x.start; i < x.end && ws; ++i) ws = isWs(buf[i]);
            if (ws) it.style |= style::kXmlSpace;
            break;
        }
        default:
            break;
        }
        return it;
    }
    Item attrItem(const NAttr& a) const {
        Item it;
        it.kind = Kind::Attribute;
        it.style = a.style;
        it.offset = at(a.valAt);
        it.length = at(a.valEnd) - it.offset;
        it.keyDelta = static_cast<uint32_t>(it.offset - at(a.nameAt));
        it.keyLength = static_cast<uint32_t>(at(a.nameEnd) - at(a.nameAt));
        return it;
    }
    void pushKid(const Item& it) {
        size_t at0 = kids.size();
        kids.resize(at0 + kItemSize);
        encodeItem(it, kids.data() + at0);
        ++frames.back().kidCount;
    }
    uint32_t writeKids(const WFrame& f) {
        auto first = static_cast<uint32_t>(written);
        size_t n = kids.size() - f.kidsFrom;
        pending.insert(pending.end(), kids.begin() + static_cast<ptrdiff_t>(f.kidsFrom),
                       kids.end());
        written += n / kItemSize;
        kids.resize(f.kidsFrom);
        if (pending.size() >= 64 * 1024) flush();
        if (written > UINT32_MAX - 1)
            fail("limitItems", 0, {{"limit", std::to_string(UINT32_MAX)}}, true);
        return f.kidCount ? first : 0;
    }
    // About `n` nodes written; true once the document is
    bool write(uint64_t n) {
        if (frames.empty() && written == 0 && kids.empty()) {
            frames.push_back({0, nodes[0].first, true, 0, 0, 0});
        }
        while (!frames.empty()) {
            if (n-- == 0) return false;
            WFrame& f = frames.back();
            if (!f.attrsDone) {
                const Node& e = nodes[f.node];
                for (uint32_t k = 0; k < e.attrCount; ++k) pushKid(attrItem(attrs[e.attrFrom + k]));
                f.attrsDone = true;
                continue;
            }
            if (f.child == kNo) {
                // The container's children are written: its run, then its own item
                WFrame done = f;
                frames.pop_back();
                uint32_t first = writeKids(done);
                Item it = itemOf(done.node);
                it.count = done.kidCount;
                it.first = first;
                if (frames.empty()) {
                    uint8_t b[kItemSize];
                    encodeItem(it, b);
                    pending.insert(pending.end(), b, b + kItemSize);
                    rootIndex = written++;
                    flush();
                    return true;
                }
                pushKid(it);
                continue;
            }
            uint32_t c = f.child;
            f.child = nodes[c].next;
            if (nodes[c].kind == Kind::Element) {
                uint32_t depth = f.depth + 1;
                if (depth > opt.maxDepth) {
                    fail("limitDepth", nodes[c].start, {{"limit", std::to_string(opt.maxDepth)}},
                         true);
                }
                deepest = std::max(deepest, depth);
                frames.push_back({c, nodes[c].first, false, kids.size(), 0, depth});
            } else {
                pushKid(itemOf(c));
            }
        }
        return true;
    }

    void writeErrors() {
        std::stable_sort(
            errors.begin(), errors.end(),
            [](const html::ErrorAt& a, const html::ErrorAt& b) { return a.at < b.at; });
        size_t kept = std::min<size_t>(errors.size(), kMaxHtmlErrors);
        // Lines and columns in one pass over the text
        uint64_t line = 1, column = 1;
        size_t pos = 0;
        std::vector<uint8_t> table(kept * kHtmlErrorSize);
        for (size_t k = 0; k < kept; ++k) {
            size_t target = std::min(errors[k].at, buf.size());
            while (pos < target) {
                char c = buf[pos];
                if (c == '\n' || (c == '\r' && (pos + 1 >= buf.size() || buf[pos + 1] != '\n'))) {
                    ++line;
                    column = 1;
                } else if ((static_cast<uint8_t>(c) & 0xC0) != 0x80 && c != '\r') {
                    ++column;
                }
                ++pos;
            }
            HtmlError e;
            e.offset = at(target);
            e.code = static_cast<uint16_t>(errors[k].err);
            e.line = static_cast<uint32_t>(std::min<uint64_t>(line, UINT32_MAX));
            e.column = static_cast<uint32_t>(std::min<uint64_t>(column, UINT32_MAX));
            encodeHtmlError(e, table.data() + k * kHtmlErrorSize);
        }
        if (!table.empty()) out.write(table.data(), table.size());
    }
};

HtmlIndexer::HtmlIndexer(const Rope& input, ChunkSink& out, HtmlOptions opt)
    : impl_(std::make_unique<Impl>(input, out, opt)) {}

HtmlIndexer::~HtmlIndexer() = default;

uint64_t HtmlIndexer::items() const {
    return impl_->written;
}

uint32_t HtmlIndexer::errors() const {
    return static_cast<uint32_t>(std::min<size_t>(impl_->errors.size(), UINT32_MAX));
}

uint64_t HtmlIndexer::position() const {
    const Impl& x = *impl_;
    uint64_t size = x.in.size();
    switch (x.phase) {
    case Impl::Phase::Copy:
        return x.copied / 4;
    case Impl::Phase::Check:
        return size / 4 + (x.buf.empty() ? 0 : (size / 4) * x.checked / x.buf.size());
    case Impl::Phase::Parse:
        return size / 2 +
               (x.buf.empty() || !x.tok ? 0 : (size / 4) * x.tok->position() / x.buf.size());
    case Impl::Phase::Write:
        return 3 * (size / 4) + (x.nodes.empty()
                                     ? 0
                                     : (size / 4) * std::min<uint64_t>(x.written, x.nodes.size()) /
                                           (x.nodes.size() + x.attrs.size() + 1));
    default:
        return size;
    }
}

bool HtmlIndexer::step(uint64_t bytes) {
    Impl& x = *impl_;
    uint64_t size = x.in.size();
    if (x.phase == Impl::Phase::Copy) {
        if (x.copied == 0) {
            uint8_t head[4] = {1, 1, 1, 1};
            size_t n = static_cast<size_t>(std::min<uint64_t>(4, size));
            if (n) x.in.read(0, n, head);
            auto bom = [&](const char* name) { x.fail("notUtf8Bom", 0, {{"encoding", name}}); };
            if (n >= 4 && head[0] == 0 && head[1] == 0 && head[2] == 0xFE && head[3] == 0xFF)
                bom("UTF-32BE");
            if (n >= 4 && head[0] == 0xFF && head[1] == 0xFE && head[2] == 0 && head[3] == 0)
                bom("UTF-32LE");
            if (n >= 2 && head[0] == 0xFE && head[1] == 0xFF) {
                x.enc = Impl::Enc::Utf16BE;
                x.base = 2;
            } else if (n >= 2 && head[0] == 0xFF && head[1] == 0xFE) {
                x.enc = Impl::Enc::Utf16LE;
                x.base = 2;
            } else if (n >= 3 && head[0] == 0xEF && head[1] == 0xBB && head[2] == 0xBF) {
                x.base = 3;
            } else {
                // UTF-16 or UTF-32 with no BOM: a page in them starts with a zero byte in its first
                // two (its first character is ASCII)
                auto zeros = [&](const char* name) {
                    x.fail("notUtf8Zeros", 0, {{"encoding", name}});
                };
                if (n >= 4 && head[0] == 0 && head[1] == 0 && head[2] == 0) zeros("UTF-32BE");
                if (n >= 4 && head[1] == 0 && head[2] == 0 && head[3] == 0) zeros("UTF-32LE");
                if (n >= 2 && head[0] == 0) zeros("UTF-16BE");
                if (n >= 2 && head[1] == 0) zeros("UTF-16LE");
            }
            x.copied = x.base;
            std::string& dst = x.enc == Impl::Enc::Utf8 ? x.buf : x.raw;
            dst.reserve(static_cast<size_t>(size - x.base));
        }
        if (x.copied < size) {
            uint64_t take = std::min<uint64_t>(std::max<uint64_t>(bytes, 4096), size - x.copied);
            std::string& dst = x.enc == Impl::Enc::Utf8 ? x.buf : x.raw;
            size_t from = dst.size();
            dst.resize(from + static_cast<size_t>(take));
            x.in.read(x.copied, static_cast<size_t>(take),
                      reinterpret_cast<uint8_t*>(dst.data() + from));
            x.copied += take;
            if (x.copied < size) return false;
        }
        if (x.enc != Impl::Enc::Utf8) {
            bool be = x.enc == Impl::Enc::Utf16BE;
            const std::string& r = x.raw;
            auto badAt = [&](uint64_t offset) {
                ParseError e;
                e.name = "badUtf16";
                e.values = {{"offset", std::to_string(offset)}};
                throw e;
            };
            if (r.size() % 2) badAt(x.base + r.size() - 1);
            x.buf.reserve(r.size());
            auto unit = [&](size_t i) -> uint32_t {
                auto a = static_cast<uint8_t>(r[i]), b = static_cast<uint8_t>(r[i + 1]);
                return be ? (uint32_t{a} << 8) | b : (uint32_t{b} << 8) | a;
            };
            for (size_t i = 0; i < r.size();) {
                if (x.buf.size() / 64 >= x.marks.size())
                    x.marks.push_back({x.buf.size(), x.base + i});
                uint32_t u = unit(i), cp = u;
                size_t n = 2;
                if (u >= 0xD800 && u <= 0xDBFF) {
                    uint32_t lo = i + 3 < r.size() ? unit(i + 2) : 0;
                    if (lo < 0xDC00 || lo > 0xDFFF) badAt(x.base + i);
                    cp = 0x10000 + ((u - 0xD800) << 10) + (lo - 0xDC00);
                    n = 4;
                } else if (u >= 0xDC00 && u <= 0xDFFF) {
                    badAt(x.base + i);
                }
                html::appendUtf8(x.buf, cp);
                i += n;
            }
            while (x.buf.size() / 64 >= x.marks.size())
                x.marks.push_back({x.buf.size(), x.base + r.size()});
            std::string().swap(x.raw);
        }
        x.phase = Impl::Phase::Check;
        return false;
    }
    if (x.phase == Impl::Phase::Check) {
        // UTF-8, and the input stream's errors (13.2.3.5)
        size_t stop =
            std::min(x.buf.size(), x.checked + static_cast<size_t>(std::min<uint64_t>(
                                                   std::max<uint64_t>(bytes, 4096), x.buf.size())));
        const std::string& b = x.buf;
        size_t i = x.checked;
        size_t from = i;
        while (i < stop) {
            auto c = static_cast<uint8_t>(b[i]);
            if (c < 0x80) {
                ++i;
                continue;
            }
            size_t n = utf8Len(b, i);
            if (!n) {
                // Not UTF-8: a <meta> declaring another encoding says how to read it
                std::string decl = Impl::prescanCharset(b);
                if (!decl.empty() && !Impl::utf8Label(decl)) {
                    x.fail("encodingOther", i, {{"encoding", decl}});
                }
                x.fail("badUtf8", i);
            }
            i += n;
        }
        html::inputStreamErrors(b, from, i, x.errors);
        x.checked = i;
        if (x.checked < x.buf.size()) return false;
        x.phase = Impl::Phase::Parse;
        return false;
    }
    if (x.phase == Impl::Phase::Parse) {
        if (!x.parse(std::max<uint64_t>(bytes, 1))) return false;
        x.phase = Impl::Phase::Write;
        return false;
    }
    if (x.phase == Impl::Phase::Write) {
        // About a node a hundred bytes
        if (!x.write(std::max<uint64_t>(bytes / 100, 64))) return false;
        x.phase = Impl::Phase::Done;
    }
    return true;
}

// A <meta> declaring an encoding in bytes that aren't UTF-8 (the spec's prescan, 13.2.3.2, in
// its simplest form: the first <meta charset> or http-equiv Content-Type in the first 1024 bytes)
std::string HtmlIndexer::Impl::prescanCharset(const std::string& b) {
    std::string head = b.substr(0, std::min<size_t>(b.size(), 1024));
    std::vector<html::ErrorAt> ignored;
    html::Tokenizer tk(head, ignored);
    for (;;) {
        Token t;
        tk.next(t);
        if (t.kind == TK::Eof) return {};
        if (t.kind != TK::StartTag || t.name != "meta") continue;
        auto value = [&](const html::TAttr& a) {
            return html::attrValueOf(std::string_view(head).substr(a.valAt, a.valEnd - a.valAt));
        };
        if (const html::TAttr* c = t.attr("charset")) return trimmed(value(*c));
        const html::TAttr* h = t.attr("http-equiv");
        const html::TAttr* c2 = t.attr("content");
        if (h && c2 && ieq(trimmed(value(*h)), "content-type")) {
            std::string v = charsetOf(value(*c2));
            if (!v.empty()) return v;
        }
    }
}

void HtmlIndexer::finish() {
    Impl& x = *impl_;
    while (x.phase != Impl::Phase::Done) step(UINT64_MAX);
    x.writeErrors();
    Trailer t;
    t.format = kFormatHtml;
    t.itemCount = x.written;
    t.root = x.rootIndex;
    t.itemsOffset = x.in.size();
    t.maxDepth = x.deepest;
    t.declared = x.declared.substr(0, 19);
    t.declaredLength = static_cast<uint32_t>(x.declared.size());
    t.htmlErrors = static_cast<uint32_t>(std::min<size_t>(x.errors.size(), UINT32_MAX));
    if (x.enc == Impl::Enc::Utf16LE) t.flags |= kTrailerUtf16LE;
    if (x.enc == Impl::Enc::Utf16BE) t.flags |= kTrailerUtf16BE;
    if (x.quirks == html::Quirks::Quirks) t.flags |= kTrailerQuirks;
    if (x.quirks == html::Quirks::Limited) t.flags |= kTrailerLimitedQuirks;
    uint8_t tr[kTrailerSize];
    encodeTrailer(t, tr);
    x.out.write(tr, sizeof tr);
}

const CommentList& HtmlIndexer::comments() const {
    return impl_->comments;
}

uint32_t HtmlIndexer::trailerFlags() const {
    const Impl& x = *impl_;
    return x.enc == Impl::Enc::Utf16LE   ? kTrailerUtf16LE
           : x.enc == Impl::Enc::Utf16BE ? kTrailerUtf16BE
                                         : 0;
}

} // namespace bineye::record

#include "xml_index.h"

#include "comments.h"

#include "scalar_text.h"
#include "xml_chars.h"
#include "xml_text.h"

#include <algorithm>
#include <cstring>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace bineye::record {

namespace {

constexpr std::string_view kXmlNs = "http://www.w3.org/XML/1998/namespace";
constexpr std::string_view kXmlnsNs = "http://www.w3.org/2000/xmlns/";

bool isS(char c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r';
}
bool isDigit(char c) {
    return c >= '0' && c <= '9';
}
bool isHex(char c) {
    return isDigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}

using xml::isChar;
using xml::nameChar;
using xml::nameStart;

// 2.3 [13]
bool isPubid(char c) {
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || isDigit(c)) return true;
    return std::strchr(" \r\n-'()+,./:=?;!*#@$_%", c) != nullptr && c != '\0';
}

size_t utf8Length(const std::string& s, size_t i) {
    uint8_t c = static_cast<uint8_t>(s[i]);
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
        uint8_t d = static_cast<uint8_t>(s[i + k]);
        if (d < (k == 1 ? lo : 0x80) || d > (k == 1 ? hi : 0xBF)) return 0;
    }
    return n;
}

std::string lower(std::string_view s) {
    std::string r(s);
    for (char& c : r) {
        if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
    }
    return r;
}

// An attribute's type and default in the internal subset's ATTLIST (the first declaration of it
// counts, 3.3)
struct AttDecl {
    std::string name;
    bool cdata = true;
    bool id = false;
    bool hasDefault = false;
    size_t nameAt = 0, nameEnd = 0;   // the attribute's name in the subset
    size_t valueAt = 0, valueEnd = 0; // its default's literal, with its quotes
    bool escapes = false;
};

enum class EntityKind : uint8_t { Internal, External, Unparsed };

// An open element (or the document, frames[0])
struct Frame {
    size_t start = 0;
    size_t nameAt = 0, nameEnd = 0;
    std::string qname;
    size_t kidsFrom = 0; // its children's items in kids (32 bytes each)
    uint32_t kidCount = 0;
    uint32_t attrs = 0;
    size_t nsFrom = 0;
};

struct Binding {
    std::string prefix;
    std::string uri;
};

} // namespace

struct XmlIndexer::Impl {
    const Rope& in;
    ChunkSink& out;
    XmlOptions opt;
    // The comment nodes, for the Comments output; no table: they're nodes already
    CommentList comments;

    enum class Phase : uint8_t { Copy, Check, Parse, Done } phase = Phase::Copy;
    enum class Enc : uint8_t { Utf8, Utf16LE, Utf16BE } enc = Enc::Utf8;
    std::string raw;   // UTF-16 input's bytes (UTF-8 is read straight into buf)
    std::string buf;   // the text, UTF-8
    uint64_t base = 0; // the BOM's bytes
    uint64_t copied = 0;
    size_t checked = 0;
    // UTF-16: where buf's bytes are in the input, every 64 bytes of buf (at a character's start)
    std::vector<std::pair<size_t, uint64_t>> marks;

    // The parse
    enum class Where : uint8_t { Start, Prolog, Content, Epilog } where = Where::Start;
    size_t pos = 0;
    std::vector<Frame> frames;
    std::vector<uint8_t> kids; // the open frames' children, encoded, as a stack
    std::vector<Binding> ns;   // the namespaces in scope, innermost last
    uint64_t items = 0;        // items made, for maxItems
    uint64_t written = 0;
    uint32_t deepest = 0;
    std::vector<uint8_t> pending;
    bool sawRoot = false;
    bool sawDoctype = false;
    // The encoding the declaration names, when the bytes are read as UTF-8 all the same
    std::string declared;

    // The DTD
    bool hasDtd = false, externalSubset = false, peSeen = false, standalone = false;
    std::unordered_map<std::string, EntityKind> entities;
    std::unordered_map<std::string, std::string> plain; // as text in a tag or between tags
    std::string whole;                                  // up to `replaced` in buf
    size_t replaced = 0;
    uint64_t entityBytes = 0;
    std::unordered_map<std::string, std::vector<AttDecl>> attlists;
    std::unordered_set<std::string> declaredAtts; // "element attribute", first declaration wins

    Impl(const Rope& r, ChunkSink& o, XmlOptions p) : in(r), out(o), opt(p) {}

    // ---- where ------------------------------------------------------------------------------
    uint64_t at(size_t i) const {
        if (enc == Enc::Utf8) return base + i;
        if (marks.empty()) return base;
        size_t k = std::min(i / 64, marks.size() - 1);
        auto [u8, src] = marks[k];
        while (u8 < i && u8 < buf.size()) {
            size_t n = utf8Length(buf, u8);
            if (!n) n = 1;
            src += n == 4 ? 4 : 2;
            u8 += n;
        }
        return src;
    }
    char peek(size_t k = 0) const { return pos + k < buf.size() ? buf[pos + k] : '\0'; }
    bool lit(size_t i, std::string_view s) const {
        return i <= buf.size() && buf.size() - i >= s.size() && buf.compare(i, s.size(), s) == 0;
    }
    uint32_t cpAt(size_t i, size_t& n) const {
        uint8_t c = static_cast<uint8_t>(buf[i]);
        if (c < 0x80) {
            n = 1;
            return c;
        }
        n = utf8Length(buf, i);
        if (!n) {
            n = 1;
            return 0xFFFD;
        }
        uint32_t cp = c & (n == 2 ? 0x1F : n == 3 ? 0x0F : 0x07);
        for (size_t k = 1; k < n; ++k) cp = (cp << 6) | (static_cast<uint8_t>(buf[i + k]) & 0x3F);
        return cp;
    }

    void lineColumn(size_t i, uint64_t& line, uint64_t& column) const {
        i = std::min(i, buf.size());
        line = 1;
        size_t start = 0;
        for (size_t k = 0; k < i; ++k) {
            // A line ends at LF, CR LF or a lone CR (2.11)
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
    // The same at a byte of the input (before the text is decoded)
    [[noreturn]] void failAtByte(const std::string& name, uint64_t offset, Values more) const {
        ParseError e;
        e.name = name;
        // The line and column of a byte the text doesn't hold yet: counted over the bytes, each
        // byte under 0x80 or a lead byte a character
        uint64_t line = 1, column = 1;
        size_t upto =
            static_cast<size_t>(std::min<uint64_t>(offset - std::min(offset, base), buf.size()));
        for (size_t k = 0; k < upto; ++k) {
            char c = buf[k];
            if (c == '\n') {
                ++line;
                column = 1;
            } else if ((static_cast<uint8_t>(c) & 0xC0) != 0x80) {
                ++column;
            }
        }
        e.values = {{"line", std::to_string(line)},
                    {"column", std::to_string(column)},
                    {"offset", std::to_string(offset)}};
        for (auto& v : more) e.values.push_back(std::move(v));
        throw e;
    }

    std::string found(size_t i) const {
        static const char* hex = "0123456789ABCDEF";
        if (i >= buf.size()) return "the end";
        unsigned char c = static_cast<unsigned char>(buf[i]);
        if (c == '\n' || c == '\r') return "the end of the line";
        if (c >= 0x21 && c <= 0x7E) {
            if (c == '`') return "a backtick";
            return std::string("`") + static_cast<char>(c) + "`";
        }
        if (c == ' ') return "a space";
        if (c == '\t') return "a tab";
        if (c >= 0x80) {
            size_t n = utf8Length(buf, i);
            return "`" + buf.substr(i, n ? n : 1) + "`";
        }
        return std::string("0x") + hex[c >> 4] + hex[c & 15];
    }
    [[noreturn]] void expected(const std::string& what, size_t i) const {
        fail("expected", i, {{"expected", what}, {"found", found(i)}});
    }

    // ---- lexing -----------------------------------------------------------------------------
    size_t skipS(size_t i) const {
        while (i < buf.size() && isS(buf[i])) ++i;
        return i;
    }
    // A Name's end at i (i itself when there's none)
    size_t name(size_t i) const {
        size_t n;
        if (i >= buf.size() || !nameStart(cpAt(i, n))) return i;
        i += n;
        while (i < buf.size() && nameChar(cpAt(i, n))) i += n;
        return i;
    }
    size_t nmtoken(size_t i) const {
        size_t n;
        while (i < buf.size() && nameChar(cpAt(i, n))) i += n;
        return i;
    }
    size_t needName(size_t i, const char* what) const {
        size_t e = name(i);
        if (e == i) expected(what, i);
        return e;
    }
    size_t needS(size_t i, const char* what) const {
        if (i >= buf.size() || !isS(buf[i])) expected(what, i);
        return skipS(i);
    }
    void need(size_t i, std::string_view s, const char* what) const {
        if (!lit(i, s)) expected(what, i);
    }
    // Namespaces 3: a QName's colon, or none; refuses one that isn't a QName (a colon at either
    // end, two colons)
    // The first `:` in [from, to), or npos (searched in the name only: a find to the end of the
    // text, for every name, would make a large document's parse quadratic)
    size_t colonIn(size_t from, size_t to) const {
        const char* p = static_cast<const char*>(std::memchr(buf.data() + from, ':', to - from));
        return p ? static_cast<size_t>(p - buf.data()) : std::string::npos;
    }
    size_t qnameColon(size_t from, size_t to) const {
        size_t c = colonIn(from, to);
        if (c == std::string::npos) return std::string::npos;
        size_t n;
        bool ok = c > from && c + 1 < to && colonIn(c + 1, to) == std::string::npos &&
                  nameStart(cpAt(c + 1, n));
        if (!ok) fail("nsQName", from, {{"name", buf.substr(from, to - from)}});
        return c;
    }
    // Namespaces 3: entity names, PI targets and notation names have no colon
    void noColon(size_t from, size_t to) const {
        if (colonIn(from, to) != std::string::npos) {
            fail("nsColon", from, {{"name", buf.substr(from, to - from)}});
        }
    }

    // ---- items ------------------------------------------------------------------------------
    Item make(Kind k, size_t from, size_t to) const {
        Item it;
        it.kind = k;
        it.offset = at(from);
        it.length = at(to) - it.offset;
        return it;
    }
    uint64_t unit() const { return enc == Enc::Utf8 ? 1 : 2; }
    void counted() {
        if (++items > opt.maxItems) {
            fail("limitItems", pos, {{"limit", std::to_string(opt.maxItems)}}, true);
        }
    }
    void push(const Item& it) {
        counted();
        size_t at0 = kids.size();
        kids.resize(at0 + kItemSize);
        encodeItem(it, kids.data() + at0);
        ++frames.back().kidCount;
    }
    void flush() {
        if (pending.empty()) return;
        out.write(pending.data(), pending.size());
        pending.clear();
    }
    // Writes a frame's children as one run; returns the run's first index
    uint32_t writeKids(const Frame& f) {
        uint32_t first = static_cast<uint32_t>(written);
        size_t n = kids.size() - f.kidsFrom;
        pending.insert(pending.end(), kids.begin() + static_cast<ptrdiff_t>(f.kidsFrom),
                       kids.end());
        written += n / kItemSize;
        kids.resize(f.kidsFrom);
        if (pending.size() >= 64 * 1024) flush();
        if (written > UINT32_MAX)
            fail("limitItems", pos, {{"limit", std::to_string(UINT32_MAX)}}, true);
        return f.kidCount ? first : 0;
    }

    // ---- references ---------------------------------------------------------------------------
    // A reference at i (buf[i] == '&'): checked, its end returned. `inAttr`: in an attribute
    // value (an external entity is refused there, 3.1 WFC No External Entity References);
    // `entityValue`: in an entity's literal, where a general entity isn't looked at (4.4.7)
    size_t reference(size_t i, bool inAttr, bool entityValue = false) {
        if (lit(i, "&#")) {
            bool hex = lit(i, "&#x");
            size_t k = i + (hex ? 3 : 2), from = k;
            uint64_t cp = 0;
            while (k < buf.size() && (hex ? isHex(buf[k]) : isDigit(buf[k]))) {
                char c = buf[k];
                uint32_t d = isDigit(c) ? static_cast<uint32_t>(c - '0')
                                        : static_cast<uint32_t>((c | 0x20) - 'a' + 10);
                cp = std::min<uint64_t>(cp * (hex ? 16 : 10) + d, 0x110000);
                ++k;
            }
            if (k == from) expected(hex ? "hex digits after `&#x`" : "digits after `&#`", k);
            if (k >= buf.size() || buf[k] != ';') expected("`;` to end the character reference", k);
            // 4.1 WFC: Legal Character
            if (!isChar(static_cast<uint32_t>(cp))) {
                fail("badCharRef", i, {{"text", buf.substr(i, k + 1 - i)}});
            }
            return k + 1;
        }
        size_t e = name(i + 1);
        if (e == i + 1) expected("a name or `#` after `&`", i + 1);
        if (e >= buf.size() || buf[e] != ';') expected("`;` to end the entity reference", e);
        noColon(i + 1, e);
        if (entityValue) return e + 1;
        std::string n = buf.substr(i + 1, e - i - 1);
        if (xml::predefined(n)) return e + 1;
        auto f = entities.find(n);
        if (f != entities.end()) {
            if (const auto p = plain.find(n); p != plain.end()) {
                entityBytes += p->second.size();
                if (entityBytes > opt.entityText) fail("limitItems", i, {}, true);
                // The declaration's encoding is the file's, not this text's
                if (whole.empty() && lit(0, "<?xml")) replaced = buf.find("?>") + 2;
                whole.append(buf, replaced, i - replaced).append(p->second);
                replaced = e + 1;
                return e + 1;
            }
            // 4.4.4 Forbidden: a reference to an unparsed entity
            if (f->second == EntityKind::Unparsed) fail("unparsedEntity", i, {{"name", n}});
            if (f->second == EntityKind::External && inAttr)
                fail("externalInAttribute", i, {{"name", n}});
            fail("entityNotExpanded", i, {{"name", n}});
        }
        // 4.1 WFC: Entity Declared, where it applies; else it may be declared where this
        // processor doesn't read (the external subset, a parameter entity), which isn't an error
        // of the document but one we can't go past
        bool mustDeclare = !hasDtd || standalone || (!externalSubset && !peSeen);
        fail(mustDeclare ? "undeclaredEntity" : "entityUnread", i, {{"name", n}});
    }

    // A quoted attribute value at i: its end (after the closing quote); `escapes` set when it
    // has a reference or a white space that isn't a space
    size_t attValue(size_t i, bool& escapes) {
        char q = i < buf.size() ? buf[i] : '\0';
        if (q != '"' && q != '\'') expected("a quoted value", i);
        size_t k = i + 1;
        escapes = false;
        while (true) {
            if (k >= buf.size()) fail("unterminated", i, {{"what", "attribute value"}});
            char c = buf[k];
            if (c == q) return k + 1;
            if (c == '<') fail("ltInAttribute", k); // 3.1 WFC: No < in Attribute Values
            if (c == '&') {
                k = reference(k, true);
                escapes = true;
                continue;
            }
            if (c == '\t' || c == '\n' || c == '\r') escapes = true;
            ++k;
        }
    }

    // ---- the document -------------------------------------------------------------------------
    bool parse(uint64_t budget) {
        size_t stop = pos + static_cast<size_t>(std::min<uint64_t>(budget, buf.size()));
        while (pos < stop || pos == 0) {
            if (where == Where::Start) {
                // 2.8: the XML declaration only at the very start
                if (lit(0, "<?xml") && (buf.size() == 5 || isS(buf[5]) || lit(5, "?>"))) {
                    xmlDecl();
                }
                where = Where::Prolog;
                continue;
            }
            if (pos >= buf.size()) break;
            if (where == Where::Content) {
                content();
            } else {
                misc();
            }
        }
        if (pos < buf.size()) return false;
        if (where == Where::Content) {
            const Frame& f = frames.back();
            fail("unclosed", f.start, {{"name", f.qname}});
        }
        if (!sawRoot) fail("empty", 0);
        return true;
    }

    void xmlDecl() {
        // [23] XMLDecl ::= '<?xml' VersionInfo EncodingDecl? SDDecl? S? '?>'
        size_t i = 5;
        auto attr = [&](const char* nm, size_t& vFrom, size_t& vTo) -> bool {
            size_t k = skipS(i);
            if (k == i || !lit(k, nm)) return false;
            k += std::strlen(nm);
            k = skipS(k);
            need(k, "=", "`=`");
            k = skipS(k + 1);
            char q = k < buf.size() ? buf[k] : '\0';
            if (q != '"' && q != '\'') expected("a quoted value", k);
            size_t e = buf.find(q, k + 1);
            if (e == std::string::npos) fail("unterminated", k, {{"what", "XML declaration"}});
            vFrom = k + 1;
            vTo = e;
            i = e + 1;
            return true;
        };
        size_t vf, vt;
        if (!attr("version", vf, vt)) expected("`version` in the XML declaration", skipS(i));
        std::string version = buf.substr(vf, vt - vf);
        // [26] VersionNum ::= '1.' [0-9]+ (fifth edition: any 1.x is read as 1.0, 2.8)
        bool ok = version.size() > 2 && version.compare(0, 2, "1.") == 0 &&
                  std::all_of(version.begin() + 2, version.end(), isDigit);
        if (!ok) fail("badVersion", vf, {{"version", version}});
        if (version == "1.1") fail("xml11", vf);
        if (attr("encoding", vf, vt)) {
            std::string e = buf.substr(vf, vt - vf);
            // [81] EncName ::= [A-Za-z] ([A-Za-z0-9._] | '-')*
            bool good = !e.empty() && ((e[0] | 0x20) >= 'a' && (e[0] | 0x20) <= 'z');
            for (char c : e) {
                if (!(isDigit(c) || ((c | 0x20) >= 'a' && (c | 0x20) <= 'z') || c == '.' ||
                      c == '_' || c == '-'))
                    good = false;
            }
            if (!good) fail("badEncodingName", vf, {{"encoding", e}});
            std::string l = lower(e);
            bool utf16 = l == "utf-16" || l == "utf-16le" || l == "utf-16be";
            bool utf8 = l == "utf-8" || l == "utf8";
            // A BOM says what the bytes are; the declaration must agree (4.3.3)
            if (enc != Enc::Utf8 && !utf16) {
                fail("encodingMismatch", vf, {{"encoding", e}, {"actual", "UTF-16"}});
            }
            if (enc == Enc::Utf8 && base == 3 && !utf8) {
                fail("encodingMismatch", vf, {{"encoding", e}, {"actual", "UTF-8"}});
            }
            // Anything else on UTF-8 bytes with no BOM: read as UTF-8 (xml_index.h), and the
            // trailer says so, for the op's note ("Declared ISO-8859-1, read as UTF-8")
            if (enc == Enc::Utf8 && base == 0 && !utf8) declared = e;
        }
        if (attr("standalone", vf, vt)) {
            std::string s = buf.substr(vf, vt - vf);
            if (s != "yes" && s != "no") fail("badStandalone", vf, {{"value", s}});
            standalone = s == "yes";
        }
        i = skipS(i);
        need(i, "?>", "`?>` to end the XML declaration");
        pos = i + 2;
    }

    // Outside the root element: comments, PIs, the doctype (before it), white space
    void misc() {
        if (isS(buf[pos])) {
            pos = skipS(pos);
            return;
        }
        if (lit(pos, "<!--")) return comment();
        if (lit(pos, "<?")) return pi();
        if (lit(pos, "<!DOCTYPE")) {
            if (where != Where::Prolog || sawDoctype) fail("doctypePlace", pos);
            return doctype();
        }
        if (buf[pos] == '<' && where == Where::Prolog) {
            size_t n;
            if (pos + 1 < buf.size() && nameStart(cpAt(pos + 1, n))) {
                where = Where::Content;
                sawRoot = true;
                return startTag();
            }
        }
        // 2.1: one root element, and nothing but comments, PIs and white space around it
        fail(where == Where::Epilog ? "afterRoot" : "beforeRoot", pos, {{"found", found(pos)}});
    }

    void content() {
        if (buf[pos] != '<') return text();
        if (lit(pos, "</")) return endTag();
        if (lit(pos, "<!--")) return comment();
        if (lit(pos, "<![CDATA[")) return cdata();
        if (lit(pos, "<?")) return pi();
        if (lit(pos, "<!")) expected("an element, a comment, a CDATA section or `</`", pos + 1);
        startTag();
    }

    void comment() {
        // [15] Comment ::= '<!--' ((Char - '-') | ('-' (Char - '-')))* '-->'
        size_t from = pos, k = pos + 4;
        size_t dd = buf.find("--", k);
        if (dd == std::string::npos) fail("unterminated", from, {{"what", "comment"}});
        if (dd + 2 >= buf.size() || buf[dd + 2] != '>') fail("doubleHyphen", dd);
        pos = dd + 3;
        if (dtdDepth) return; // a comment in the internal subset isn't a node
        Item c = make(Kind::Comment, from, pos);
        push(c);
        // For the Comments output, in document order as they're read
        comments.add(c.offset, c.length, kCommentXml);
    }

    void pi() {
        // [16] PI ::= '<?' PITarget (S (Char* - (Char* '?>' Char*)))? '?>'
        size_t from = pos, t = pos + 2;
        size_t te = needName(t, "a processing instruction's target");
        std::string target = buf.substr(t, te - t);
        // [17] PITarget ::= Name - (('X' | 'x') ('M' | 'm') ('L' | 'l'))
        if (lower(target) == "xml") fail("piReserved", from);
        noColon(t, te);
        size_t k = te;
        if (!lit(k, "?>")) {
            if (!isS(buf[k])) expected("white space or `?>` after the target", k);
            size_t e = buf.find("?>", k);
            if (e == std::string::npos)
                fail("unterminated", from, {{"what", "processing instruction"}});
            k = e;
        }
        pos = k + 2;
        if (dtdDepth) return;
        Item it = make(Kind::PI, from, pos);
        it.keyLength = static_cast<uint32_t>(at(te) - at(t));
        it.keyAhead = static_cast<uint32_t>(2 * unit());
        push(it);
    }

    void cdata() {
        // [18] CDSect ::= '<![CDATA[' (Char* - (Char* ']]>' Char*)) ']]>'
        size_t from = pos;
        size_t e = buf.find("]]>", pos + 9);
        if (e == std::string::npos) fail("unterminated", from, {{"what", "CDATA section"}});
        pos = e + 3;
        push(make(Kind::CData, from, pos));
    }

    void text() {
        // [14] CharData ::= [^<&]* - ([^<&]* ']]>' [^<&]*), with references between
        size_t from = pos, k = pos;
        bool space = true, escapes = false;
        while (k < buf.size() && buf[k] != '<') {
            char c = buf[k];
            if (c == '&') {
                k = reference(k, false);
                space = false;
                escapes = true;
                continue;
            }
            if (c == '>' && k >= 2 && buf[k - 1] == ']' && buf[k - 2] == ']' && k - 2 >= from) {
                fail("cdataEnd", k - 2);
            }
            if (c == '\r') escapes = true;
            if (!isS(c)) space = false;
            ++k;
        }
        pos = k;
        Item it = make(Kind::Text, from, k);
        if (escapes) it.flags |= kValueEscapes;
        if (space) it.style |= style::kXmlSpace;
        push(it);
    }

    // ---- elements -----------------------------------------------------------------------------
    struct Att {
        size_t nameAt, nameEnd, valueAt, valueEnd;
        bool escapes;
        bool defaulted;
        const AttDecl* decl;
    };
    std::vector<Att> atts;

    void startTag() {
        // [40] STag ::= '<' Name (S Attribute)* S? '>'; [44] EmptyElemTag ::= '<' Name (S
        // Attribute)* S? '/>'
        size_t from = pos;
        size_t nameAt = pos + 1, nameEnd = needName(nameAt, "an element's name");
        if (frames.size() > opt.maxDepth) {
            fail("limitDepth", from, {{"limit", std::to_string(opt.maxDepth)}}, true);
        }
        Frame f;
        f.start = from;
        f.nameAt = nameAt;
        f.nameEnd = nameEnd;
        f.qname = buf.substr(nameAt, nameEnd - nameAt);
        f.kidsFrom = kids.size();
        f.nsFrom = ns.size();
        frames.push_back(std::move(f));
        deepest = std::max(deepest, static_cast<uint32_t>(frames.size()));
        atts.clear();
        size_t k = nameEnd;
        bool empty = false;
        while (true) {
            size_t s = skipS(k);
            if (lit(s, "/>")) {
                empty = true;
                k = s + 2;
                break;
            }
            if (s < buf.size() && buf[s] == '>') {
                k = s + 1;
                break;
            }
            if (s == k) {
                if (s >= buf.size()) fail("unclosedTag", from, {{"name", frames.back().qname}});
                expected("white space, `>` or `/>`", s);
            }
            // [41] Attribute ::= Name Eq AttValue
            size_t an = s, ae = name(s);
            if (ae == s) expected("an attribute's name, `>` or `/>`", s);
            size_t e = skipS(ae);
            need(e, "=", "`=` after the attribute's name");
            size_t v = skipS(e + 1);
            Att a{an, ae, v, 0, false, false, nullptr};
            a.valueEnd = attValue(v, a.escapes);
            // 3.1 WFC: Unique Att Spec
            for (const Att& o : atts) {
                if (o.nameEnd - o.nameAt == ae - an &&
                    buf.compare(o.nameAt, ae - an, buf, an, ae - an) == 0) {
                    fail("attributeTwice", an, {{"name", buf.substr(an, ae - an)}});
                }
            }
            atts.push_back(a);
            k = a.valueEnd;
        }
        size_t specified = atts.size();
        // The DTD's defaults and types (3.3.2, 3.3.3)
        if (!attlists.empty()) {
            auto d = attlists.find(frames.back().qname);
            if (d != attlists.end()) {
                for (const AttDecl& ad : d->second) {
                    bool given = false;
                    for (size_t x = 0; x < specified; ++x) {
                        Att& a = atts[x];
                        if (a.nameEnd - a.nameAt == ad.name.size() &&
                            buf.compare(a.nameAt, ad.name.size(), ad.name) == 0) {
                            a.decl = &ad;
                            given = true;
                        }
                    }
                    if (!given && ad.hasDefault) {
                        atts.push_back({ad.nameAt, ad.nameEnd, ad.valueAt, ad.valueEnd, ad.escapes,
                                        true, &ad});
                    }
                }
            }
        }
        namespaces();
        for (const Att& a : atts) {
            Item it = make(Kind::Attribute, a.valueAt, a.valueEnd);
            it.keyDelta = static_cast<uint32_t>(it.offset - at(a.nameAt));
            it.keyLength = static_cast<uint32_t>(at(a.nameEnd) - at(a.nameAt));
            if (a.escapes) it.flags |= kValueEscapes;
            if (a.defaulted) it.style |= style::kXmlDefaulted;
            if (a.decl && !a.decl->cdata) it.style |= style::kXmlTokens;
            if (a.decl && a.decl->id) it.style |= style::kXmlId;
            if (isNsDecl(a)) it.style |= style::kXmlNsDecl;
            push(it);
        }
        frames.back().attrs = static_cast<uint32_t>(atts.size());
        pos = k;
        if (empty) closeElement(k);
    }

    bool isNsDecl(const Att& a) const {
        size_t n = a.nameEnd - a.nameAt;
        return (n == 5 && lit(a.nameAt, "xmlns")) || (n > 6 && lit(a.nameAt, "xmlns:"));
    }
    std::string value(const Att& a) const {
        return xml::attributeValue(std::string_view(buf).substr(a.valueAt, a.valueEnd - a.valueAt),
                                   a.decl && !a.decl->cdata);
    }
    const std::string* lookup(std::string_view prefix) const {
        for (size_t i = ns.size(); i-- > 0;) {
            if (ns[i].prefix == prefix) return &ns[i].uri;
        }
        return nullptr;
    }

    // Namespaces in XML 1.0: the declarations, then every name's prefix bound, then no two
    // attributes with one expanded name
    void namespaces() {
        Frame& f = frames.back();
        for (const Att& a : atts) {
            if (!isNsDecl(a)) continue;
            size_t n = a.nameEnd - a.nameAt;
            std::string uri = value(a);
            std::string prefix = n == 5 ? "" : buf.substr(a.nameAt + 6, n - 6);
            if (!prefix.empty()) {
                size_t pn = 0;
                if (prefix.find(':') != std::string::npos || !nameStart(cpAt(a.nameAt + 6, pn))) {
                    fail("nsQName", a.nameAt, {{"name", buf.substr(a.nameAt, n)}});
                }
            }
            // 3 NSC: Reserved Prefixes and Namespace Names
            if (prefix == "xmlns") fail("nsReserved", a.nameAt, {{"name", "xmlns"}});
            if (prefix == "xml" && uri != kXmlNs) fail("nsReserved", a.nameAt, {{"name", "xml"}});
            if (prefix != "xml" && (uri == kXmlNs || uri == kXmlnsNs)) {
                fail("nsReservedName", a.valueAt, {{"uri", uri}});
            }
            // 5 NSC: No Prefix Undeclaring (1.0)
            if (!prefix.empty() && uri.empty()) fail("nsUndeclare", a.nameAt, {{"prefix", prefix}});
            ns.push_back({prefix, uri});
        }
        // The element's prefix
        size_t c = qnameColon(f.nameAt, f.nameEnd);
        if (c != std::string::npos) {
            std::string prefix = buf.substr(f.nameAt, c - f.nameAt);
            if (prefix == "xmlns") fail("nsReserved", f.nameAt, {{"name", "xmlns"}});
            if (prefix != "xml" && !lookup(prefix))
                fail("nsUnbound", f.nameAt, {{"prefix", prefix}});
        }
        // The attributes': prefixed ones are unique by namespace and local name (NSC: Attributes
        // Unique); unprefixed ones are in no namespace, and their names were unique already
        std::vector<std::pair<std::string, std::string>> expanded;
        for (const Att& a : atts) {
            if (isNsDecl(a)) continue;
            size_t ac = qnameColon(a.nameAt, a.nameEnd);
            if (ac == std::string::npos) continue;
            std::string prefix = buf.substr(a.nameAt, ac - a.nameAt);
            std::string uri;
            if (prefix == "xml") {
                uri = kXmlNs;
            } else {
                const std::string* u = lookup(prefix);
                if (!u) fail("nsUnbound", a.nameAt, {{"prefix", prefix}});
                uri = *u;
            }
            std::string local = buf.substr(ac + 1, a.nameEnd - ac - 1);
            for (auto& [eu, el] : expanded) {
                if (eu == uri && el == local) {
                    fail("nsAttributeTwice", a.nameAt,
                         {{"name", buf.substr(a.nameAt, a.nameEnd - a.nameAt)}});
                }
            }
            expanded.push_back({uri, local});
        }
    }

    void endTag() {
        // [42] ETag ::= '</' Name S? '>'; 3 WFC: Element Type Match
        size_t from = pos, n = pos + 2, ne = needName(n, "the element's name after `</`");
        size_t k = skipS(ne);
        need(k, ">", "`>` to end the end tag");
        Frame& f = frames.back();
        if (ne - n != f.qname.size() || buf.compare(n, ne - n, f.qname) != 0) {
            uint64_t line, column;
            lineColumn(f.start, line, column);
            fail("tagMismatch", from,
                 {{"name", buf.substr(n, ne - n)},
                  {"open", f.qname},
                  {"openLine", std::to_string(line)},
                  {"openColumn", std::to_string(column)}});
        }
        closeElement(k + 1);
    }

    void closeElement(size_t end) {
        Frame f = std::move(frames.back());
        frames.pop_back();
        uint32_t first = writeKids(f);
        Item it = make(Kind::Element, f.start, end);
        it.count = f.kidCount;
        it.first = first;
        it.attrs = f.attrs;
        it.keyLength = static_cast<uint32_t>(at(f.nameEnd) - at(f.nameAt));
        ns.resize(f.nsFrom);
        push(it);
        pos = end;
        if (frames.size() == 1) where = Where::Epilog;
    }

    // ---- the DTD (2.8, 3.2, 3.3, 4.2, 4.7) ------------------------------------------------------
    int dtdDepth = 0;

    void doctype() {
        // [28] doctypedecl ::= '<!DOCTYPE' S Name (S ExternalID)? S? ('[' intSubset ']' S?)? '>'
        size_t from = pos;
        size_t k = needS(pos + 9, "white space after `<!DOCTYPE`");
        size_t nameAt = k, nameEnd = needName(k, "the doctype's name");
        qnameColon(nameAt, nameEnd);
        hasDtd = true;
        sawDoctype = true;
        k = nameEnd;
        size_t s = skipS(k);
        if (s > k && (lit(s, "SYSTEM") || lit(s, "PUBLIC"))) {
            k = externalId(s, false);
            externalSubset = true;
            s = skipS(k);
        }
        k = s;
        if (k < buf.size() && buf[k] == '[') {
            ++dtdDepth;
            k = internalSubset(k + 1);
            --dtdDepth;
            k = skipS(k);
        }
        need(k, ">", "`>` to end the doctype");
        pos = k + 1;
        Item it = make(Kind::Doctype, from, pos);
        it.keyAhead = static_cast<uint32_t>(at(nameAt) - at(from));
        it.keyLength = static_cast<uint32_t>(at(nameEnd) - at(nameAt));
        push(it);
    }

    size_t quoted(size_t i, const char* what) const {
        char q = i < buf.size() ? buf[i] : '\0';
        if (q != '"' && q != '\'') expected(std::string("a quoted ") + what, i);
        size_t e = buf.find(q, i + 1);
        if (e == std::string::npos) fail("unterminated", i, {{"what", what}});
        return e + 1;
    }
    size_t pubid(size_t i) const {
        size_t e = quoted(i, "public identifier");
        for (size_t k = i + 1; k + 1 < e; ++k) {
            if (!isPubid(buf[k])) fail("badPubid", k, {{"char", found(k)}});
        }
        return e;
    }
    // [75] ExternalID ::= 'SYSTEM' S SystemLiteral | 'PUBLIC' S PubidLiteral S SystemLiteral;
    // `notation`: [83] PublicID ::= 'PUBLIC' S PubidLiteral may stand alone
    size_t externalId(size_t i, bool notation) const {
        if (lit(i, "SYSTEM")) {
            size_t k = needS(i + 6, "white space after SYSTEM");
            return quoted(k, "system identifier");
        }
        size_t k = needS(i + 6, "white space after PUBLIC");
        k = pubid(k);
        size_t s = skipS(k);
        if (s < buf.size() && (buf[s] == '"' || buf[s] == '\'')) {
            if (s == k) expected("white space before the system identifier", s);
            return quoted(s, "system identifier");
        }
        if (!notation) expected("a system identifier after the public one", s);
        return k;
    }

    // [28b] intSubset ::= (markupdecl | DeclSep)*: returns the index after its `]`
    size_t internalSubset(size_t k) {
        while (true) {
            k = skipS(k);
            if (k >= buf.size()) fail("unterminated", k, {{"what", "internal subset"}});
            if (buf[k] == ']') return k + 1;
            if (buf[k] == '%') {
                // [28a] DeclSep: a parameter entity's reference. Not read (no entity is
                // expanded), so later declarations aren't processed (5.1), only checked
                size_t e = needName(k + 1, "a name after `%`");
                if (e >= buf.size() || buf[e] != ';') expected("`;` to end the reference", e);
                peSeen = true;
                k = e + 1;
                continue;
            }
            size_t save = pos;
            pos = k;
            if (lit(k, "<!--")) {
                comment();
            } else if (lit(k, "<?")) {
                pi();
            } else if (lit(k, "<!ELEMENT")) {
                pos = elementDecl(k);
            } else if (lit(k, "<!ATTLIST")) {
                pos = attlistDecl(k);
            } else if (lit(k, "<!ENTITY")) {
                pos = entityDecl(k);
            } else if (lit(k, "<!NOTATION")) {
                pos = notationDecl(k);
            } else if (lit(k, "<![")) {
                fail("conditionalSection", k);
            } else {
                expected("a markup declaration or `]`", k);
            }
            k = pos;
            pos = save;
        }
    }

    // Inside a declaration: white space; a parameter entity's reference there is refused (2.8
    // WFC: PEs in Internal Subset)
    size_t ds(size_t i) const {
        i = skipS(i);
        if (i < buf.size() && buf[i] == '%') fail("peInMarkup", i);
        return i;
    }
    size_t dsNeed(size_t i, const char* what) const {
        if (i < buf.size() && buf[i] == '%') fail("peInMarkup", i);
        if (i >= buf.size() || !isS(buf[i])) expected(what, i);
        return ds(i);
    }
    size_t declEnd(size_t i, const char* what) const {
        i = ds(i);
        if (i >= buf.size() || buf[i] != '>') expected(std::string("`>` to end the ") + what, i);
        return i + 1;
    }

    size_t elementDecl(size_t i) {
        // [45] elementdecl ::= '<!ELEMENT' S Name S contentspec S? '>'
        size_t k = dsNeed(i + 9, "white space after `<!ELEMENT`");
        size_t e = needName(k, "the element's name");
        qnameColon(k, e);
        k = dsNeed(e, "white space after the element's name");
        // [46] contentspec ::= 'EMPTY' | 'ANY' | Mixed | children
        if (lit(k, "EMPTY")) {
            k += 5;
        } else if (lit(k, "ANY")) {
            k += 3;
        } else if (k < buf.size() && buf[k] == '(') {
            size_t s = ds(k + 1);
            if (lit(s, "#PCDATA")) {
                k = mixed(s + 7);
            } else {
                k = group(k, 0);
                if (k < buf.size() && (buf[k] == '?' || buf[k] == '*' || buf[k] == '+')) ++k;
            }
        } else {
            expected("EMPTY, ANY or `(`", k);
        }
        return declEnd(k, "element declaration");
    }
    // [51] Mixed ::= '(' S? '#PCDATA' (S? '|' S? Name)* S? ')*' | '(' S? '#PCDATA' S? ')'
    size_t mixed(size_t k) {
        bool names = false;
        while (true) {
            k = ds(k);
            if (k < buf.size() && buf[k] == ')') {
                ++k;
                if (k < buf.size() && buf[k] == '*') return k + 1;
                if (names) expected("`)*` after a mixed content's names", k);
                return k;
            }
            if (k >= buf.size() || buf[k] != '|') expected("`|` or `)`", k);
            k = ds(k + 1);
            size_t e = needName(k, "an element's name");
            qnameColon(k, e);
            k = e;
            names = true;
        }
    }
    // [49] choice, [50] seq: from the `(`, the index after its `)`
    size_t group(size_t k, int depth) {
        if (depth > 64) fail("limitDepth", k, {{"limit", "64"}}, true);
        k = ds(k + 1);
        char sep = 0;
        while (true) {
            // [48] cp ::= (Name | choice | seq) ('?' | '*' | '+')?
            if (k < buf.size() && buf[k] == '(') {
                k = group(k, depth + 1);
            } else {
                size_t e = needName(k, "an element's name or `(`");
                qnameColon(k, e);
                k = e;
            }
            if (k < buf.size() && (buf[k] == '?' || buf[k] == '*' || buf[k] == '+')) ++k;
            k = ds(k);
            if (k < buf.size() && buf[k] == ')') return k + 1;
            char c = k < buf.size() ? buf[k] : '\0';
            if (c != '|' && c != ',') expected("`|`, `,` or `)`", k);
            if (sep && c != sep)
                expected(std::string("`") + sep + "` or `)` (a group is a choice or a sequence)",
                         k);
            sep = c;
            k = ds(k + 1);
        }
    }

    size_t attlistDecl(size_t i) {
        // [52] AttlistDecl ::= '<!ATTLIST' S Name AttDef* S? '>'
        size_t k = dsNeed(i + 9, "white space after `<!ATTLIST`");
        size_t ee = needName(k, "the element's name");
        qnameColon(k, ee);
        std::string element = buf.substr(k, ee - k);
        k = ee;
        while (true) {
            size_t s = ds(k);
            if (s < buf.size() && buf[s] == '>') return s + 1;
            if (s == k) expected("white space or `>`", s);
            // [53] AttDef ::= S Name S AttType S DefaultDecl
            size_t an = s, ae = needName(s, "an attribute's name or `>`");
            qnameColon(an, ae);
            k = dsNeed(ae, "white space after the attribute's name");
            bool cdata = false, isId = false;
            if (k < buf.size() && buf[k] == '(') {
                k = enumeration(k, false);
            } else {
                size_t te = name(k);
                std::string type = buf.substr(k, te - k);
                if (type == "CDATA") {
                    cdata = true;
                } else if (type == "ID") {
                    isId = true;
                } else if (type == "NOTATION") {
                    k = dsNeed(te, "white space after NOTATION");
                    te = enumeration(k, true);
                } else if (!(type == "ID" || type == "IDREF" || type == "IDREFS" ||
                             type == "ENTITY" || type == "ENTITIES" || type == "NMTOKEN" ||
                             type == "NMTOKENS")) {
                    expected("an attribute type (CDATA, ID, NMTOKEN, ... or `(`)", k);
                }
                k = te;
            }
            k = dsNeed(k, "white space after the attribute's type");
            AttDecl d;
            d.name = buf.substr(an, ae - an);
            d.cdata = cdata;
            d.id = isId;
            d.nameAt = an;
            d.nameEnd = ae;
            // [60] DefaultDecl ::= '#REQUIRED' | '#IMPLIED' | (('#FIXED' S)? AttValue)
            if (lit(k, "#REQUIRED")) {
                k += 9;
            } else if (lit(k, "#IMPLIED")) {
                k += 8;
            } else {
                if (lit(k, "#FIXED")) k = dsNeed(k + 6, "white space after #FIXED");
                d.valueAt = k;
                // Its references are checked as an element's are, if this declaration is read
                if (peSeen) {
                    d.valueEnd = literalNoLt(k);
                } else {
                    d.valueEnd = attValue(k, d.escapes);
                }
                d.hasDefault = true;
                k = d.valueEnd;
            }
            // Declarations after a parameter entity that wasn't read aren't processed (5.1)
            if (!peSeen && declaredAtts.insert(element + ' ' + d.name).second) {
                attlists[element].push_back(std::move(d));
            }
        }
    }
    // An attribute value not processed: only its form (no `<`, references well formed)
    size_t literalNoLt(size_t i) {
        char q = i < buf.size() ? buf[i] : '\0';
        if (q != '"' && q != '\'') expected("a quoted value", i);
        size_t k = i + 1;
        while (true) {
            if (k >= buf.size()) fail("unterminated", i, {{"what", "attribute value"}});
            if (buf[k] == q) return k + 1;
            if (buf[k] == '<') fail("ltInAttribute", k);
            if (buf[k] == '&') {
                k = reference(k, true, true);
                continue;
            }
            ++k;
        }
    }
    // [58] NotationType's names, [59] Enumeration's tokens: from the `(`
    size_t enumeration(size_t k, bool names) {
        if (k >= buf.size() || buf[k] != '(') expected("`(`", k);
        k = ds(k + 1);
        while (true) {
            size_t e = names ? needName(k, "a notation's name") : nmtoken(k);
            if (e == k) expected("a name token", k);
            if (names) noColon(k, e);
            k = ds(e);
            if (k < buf.size() && buf[k] == ')') return k + 1;
            if (k >= buf.size() || buf[k] != '|') expected("`|` or `)`", k);
            k = ds(k + 1);
        }
    }

    size_t entityDecl(size_t i) {
        // [70] EntityDecl ::= GEDecl | PEDecl
        // The `%` of a parameter entity's declaration, not a reference
        size_t k = needS(i + 8, "white space after `<!ENTITY`");
        bool pe = false;
        if (k < buf.size() && buf[k] == '%') {
            pe = true;
            k = needS(k + 1, "white space after `%`");
        }
        size_t ne = needName(k, "the entity's name");
        noColon(k, ne);
        std::string n = buf.substr(k, ne - k);
        k = dsNeed(ne, "white space after the entity's name");
        EntityKind kind;
        const size_t from = k;
        if (k < buf.size() && (buf[k] == '"' || buf[k] == '\'')) {
            // [9] EntityValue ::= '"' ([^%&"] | PEReference | Reference)* '"'
            char q = buf[k];
            size_t v = k + 1;
            while (true) {
                if (v >= buf.size()) fail("unterminated", k, {{"what", "entity value"}});
                char c = buf[v];
                if (c == q) break;
                if (c == '%') fail("peInMarkup", v);
                if (c == '&') {
                    v = reference(v, false, true);
                    continue;
                }
                ++v;
            }
            k = v + 1;
            kind = EntityKind::Internal;
        } else if (lit(k, "SYSTEM") || lit(k, "PUBLIC")) {
            k = externalId(k, false);
            kind = EntityKind::External;
            size_t s = ds(k);
            if (!pe && s > k && lit(s, "NDATA")) {
                // [76] NDataDecl ::= S 'NDATA' S Name
                size_t nn = dsNeed(s + 5, "white space after NDATA");
                size_t nne = needName(nn, "a notation's name");
                noColon(nn, nne);
                k = nne;
                kind = EntityKind::Unparsed;
            }
        } else {
            expected("a quoted value, SYSTEM or PUBLIC", k);
        }
        // The first declaration of a name binds it (4.2); none after an unread parameter entity
        if (!pe && !peSeen && entities.emplace(n, kind).second && opt.entityText &&
            kind == EntityKind::Internal) {
            std::string text;
            bool all = true;
            for (size_t v = from + 1; v + 1 < k; ++v) {
                const char c = buf[v];
                all = all && c != '&' && c != '<';
                // What would end the value or the text it's put in
                if (c == '"' || c == '\'' || c == '>') {
                    text += c == '"' ? "&quot;" : c == '>' ? "&gt;" : "&apos;";
                } else {
                    text += c;
                }
            }
            if (all) plain.emplace(n, std::move(text));
        }
        return declEnd(k, "entity declaration");
    }

    size_t notationDecl(size_t i) {
        // [82] NotationDecl ::= '<!NOTATION' S Name S (ExternalID | PublicID) S? '>'
        size_t k = dsNeed(i + 10, "white space after `<!NOTATION`");
        size_t ne = needName(k, "the notation's name");
        noColon(k, ne);
        k = dsNeed(ne, "white space after the notation's name");
        if (!lit(k, "SYSTEM") && !lit(k, "PUBLIC")) expected("SYSTEM or PUBLIC", k);
        k = externalId(k, true);
        return declEnd(k, "notation declaration");
    }

    // ---- the end ------------------------------------------------------------------------------
    uint64_t rootIndex = 0;
    void writeDocument() {
        Frame& d = frames[0];
        uint32_t first = writeKids(d);
        Item it;
        it.kind = Kind::Document;
        it.offset = at(0);
        it.length = at(buf.size()) - it.offset;
        it.count = d.kidCount;
        it.first = first;
        uint8_t b[kItemSize];
        encodeItem(it, b);
        pending.insert(pending.end(), b, b + kItemSize);
        rootIndex = written++;
        flush();
    }
};

XmlIndexer::XmlIndexer(const Rope& input, ChunkSink& out, XmlOptions opt)
    : impl_(std::make_unique<Impl>(input, out, opt)) {}

XmlIndexer::~XmlIndexer() = default;

uint64_t XmlIndexer::items() const {
    return impl_->written;
}

uint64_t XmlIndexer::position() const {
    const Impl& x = *impl_;
    uint64_t size = x.in.size();
    switch (x.phase) {
    case Impl::Phase::Copy:
        return x.copied / 3;
    case Impl::Phase::Check:
        return size / 3 + (x.buf.empty() ? 0 : (size / 3) * x.checked / x.buf.size());
    case Impl::Phase::Parse:
        return 2 * (size / 3) + (x.buf.empty() ? 0 : (size / 3) * x.pos / x.buf.size());
    default:
        return size;
    }
}

bool XmlIndexer::step(uint64_t bytes) {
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
                // UTF-16 or UTF-32 with no BOM (F.1): XML needs one for UTF-16
                auto zeros = [&](const char* name) {
                    x.fail("notUtf8Zeros", 0, {{"encoding", name}});
                };
                if (n >= 4 && head[0] == 0 && head[1] == 0 && head[2] == 0) zeros("UTF-32BE");
                if (n >= 4 && head[1] == 0 && head[2] == 0 && head[3] == 0) zeros("UTF-32LE");
                if (n >= 2 && head[0] == 0) zeros("UTF-16BE");
                if (n >= 2 && head[1] == 0) zeros("UTF-16LE");
            }
            x.copied = x.base;
            if (x.enc == Impl::Enc::Utf8) {
                x.buf.reserve(static_cast<size_t>(size - x.base));
            } else {
                x.raw.reserve(static_cast<size_t>(size - x.base));
            }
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
            // UTF-16 to UTF-8, with a mark every 64 bytes of it
            bool be = x.enc == Impl::Enc::Utf16BE;
            const std::string& r = x.raw;
            if (r.size() % 2) x.failAtByte("badUtf16", x.base + r.size() - 1, {});
            x.buf.reserve(r.size());
            auto unit = [&](size_t i) -> uint32_t {
                uint8_t a = static_cast<uint8_t>(r[i]), b = static_cast<uint8_t>(r[i + 1]);
                return be ? (uint32_t{a} << 8) | b : (uint32_t{b} << 8) | a;
            };
            for (size_t i = 0; i < r.size();) {
                if (x.buf.size() / 64 >= x.marks.size())
                    x.marks.push_back({x.buf.size(), x.base + i});
                uint32_t u = unit(i), cp = u;
                size_t n = 2;
                if (u >= 0xD800 && u <= 0xDBFF) {
                    uint32_t lo = i + 3 < r.size() ? unit(i + 2) : 0;
                    if (lo < 0xDC00 || lo > 0xDFFF) x.failAtByte("badUtf16", x.base + i, {});
                    cp = 0x10000 + ((u - 0xD800) << 10) + (lo - 0xDC00);
                    n = 4;
                } else if (u >= 0xDC00 && u <= 0xDFFF) {
                    x.failAtByte("badUtf16", x.base + i, {});
                }
                appendUtf8(x.buf, cp);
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
        // UTF-8, and only XML's characters (2.2)
        size_t stop = x.checked + static_cast<size_t>(std::min<uint64_t>(
                                      std::max<uint64_t>(bytes, 4096), x.buf.size()));
        stop = std::min(stop, x.buf.size());
        const std::string& b = x.buf;
        size_t i = x.checked;
        while (i < stop) {
            uint8_t c = static_cast<uint8_t>(b[i]);
            if (c >= 0x20 && c < 0x80) {
                ++i;
                continue;
            }
            if (c < 0x80) {
                if (c != 0x9 && c != 0xA && c != 0xD) {
                    x.fail("notChar", i, {{"char", x.found(i)}});
                }
                ++i;
                continue;
            }
            size_t n = utf8Length(b, i);
            if (!n) {
                // Bytes that aren't UTF-8: a declaration of another encoding says how to read them
                std::string declared;
                if (b.compare(0, 5, "<?xml") == 0) {
                    size_t e = b.find("?>");
                    size_t k = b.find("encoding", 0);
                    if (k != std::string::npos && k < e) {
                        size_t q = b.find_first_of("\"'", k);
                        if (q != std::string::npos && q < e) {
                            size_t qe = b.find(b[q], q + 1);
                            if (qe != std::string::npos && qe < e)
                                declared = b.substr(q + 1, qe - q - 1);
                        }
                    }
                }
                std::string l = lower(declared);
                if (!declared.empty() && l != "utf-8" && l != "utf8") {
                    x.fail("encodingOther", i, {{"encoding", declared}});
                }
                x.fail("badUtf8", i);
            }
            size_t ignored;
            uint32_t cp = x.cpAt(i, ignored);
            if (!isChar(cp))
                x.fail("notChar", i, {{"char", "U+" + [&] {
                                           static const char* h = "0123456789ABCDEF";
                                           std::string s;
                                           for (int sh = 12; sh >= 0; sh -= 4)
                                               s += h[(cp >> sh) & 15];
                                           return s;
                                       }()}});
            i += n;
        }
        x.checked = i;
        if (x.checked < x.buf.size()) return false;
        Frame d;
        d.kidsFrom = 0;
        x.frames.push_back(std::move(d));
        x.phase = Impl::Phase::Parse;
        return false;
    }
    if (x.phase == Impl::Phase::Parse) {
        if (!x.parse(std::max<uint64_t>(bytes, 1))) return false;
        x.writeDocument();
        x.phase = Impl::Phase::Done;
    }
    return true;
}

void XmlIndexer::finish() {
    Impl& x = *impl_;
    while (x.phase != Impl::Phase::Done) step(UINT64_MAX);
    Trailer t;
    t.format = kFormatXml;
    t.itemCount = x.written;
    t.root = x.rootIndex;
    t.itemsOffset = x.in.size();
    t.maxDepth = x.deepest;
    t.declared = x.declared.substr(0, 19);
    t.declaredLength = static_cast<uint32_t>(x.declared.size());
    if (x.enc == Impl::Enc::Utf16LE) t.flags |= kTrailerUtf16LE;
    if (x.enc == Impl::Enc::Utf16BE) t.flags |= kTrailerUtf16BE;
    uint8_t tr[kTrailerSize];
    encodeTrailer(t, tr);
    x.out.write(tr, sizeof tr);
}

const CommentList& XmlIndexer::comments() const {
    return impl_->comments;
}

std::string XmlIndexer::takeExpanded() {
    Impl& x = *impl_;
    if (!x.replaced) return {};
    x.whole.append(x.buf, x.replaced);
    x.replaced = 0;
    return std::move(x.whole);
}

uint32_t XmlIndexer::trailerFlags() const {
    const Impl& x = *impl_;
    return x.enc == Impl::Enc::Utf16LE   ? kTrailerUtf16LE
           : x.enc == Impl::Enc::Utf16BE ? kTrailerUtf16BE
                                         : 0;
}

} // namespace bineye::record

// Format YAML (task 130; convert.h, ENGINE.md "Format YAML"): a data record as YAML 1.2, block
// style.
//
// - **A mapping** is `name: value` a line, **a sequence** `- item` a line, each level indented by
//   the step (2 or 4). A collection inside a sequence starts on its dash's line (`- a: 1`, the
//   rest under `a`); one inside a mapping starts on the next line, a step in (a sequence too).
//   With a step of 4 a dash is followed by 3 spaces, so every level is 4 columns.
// - **Empty collections** are `{}` and `[]`.
// - **A string is plain** when it reads back as that string (convert::yamlPlain), else in double
//   quotes. **A string of several lines** is a literal block (`|`), its chomping from its last line
//   breaks (none `|-`, one `|`, more `|+`), with an indentation indicator when its first line
//   starts with a space; double quotes instead when it holds what a block can't (a CR, a control),
//   has no line but empty ones, or would need an indicator at the root.
// - **Names** follow the same rule, on one line; a name longer than YAML's 1024 characters for an
//   implicit key is written as an explicit one (`? name` then `: value`).
// - **Numbers** as JSON writes them (Reader::numberText: `1.50` stays `1.50`, JSON5's `0x1F` is
//   31); `.inf`, `-.inf` and `.nan` for the ones JSON can't hold. null, true, false. A TOML
//   date-time is a string.
// - **Several documents** (Parse YAML's Document: All: a synthetic root, its count the trailer's
//   documents) are written one after another, `---` between them.
// - Tags, anchors and comments aren't written: an alias is its anchor's value.
#include "convert_internal.h"
#include "scalar_text.h"

#include <algorithm>

namespace bineye::record {

using namespace convert;

namespace {

enum class Ctx : uint8_t { Root, Map, Seq };

} // namespace

struct YamlRun::Impl {
    struct Frame {
        Item it;
        uint64_t k = 0;           // the next child
        uint32_t col = 0;         // the column of its entries
        bool inlineFirst = false; // its first entry goes on the line already written
    };

    const Reader& r;
    uint32_t step;
    std::vector<Frame> st;
    std::string buf;
    bool started = false;
    // Several documents: the synthetic root, the next document
    bool docs = false;
    Item docsRoot;
    uint64_t doc = 0;
    bool rootDone = false;

    Impl(const Reader& reader, YamlWriteOptions o) : r(reader), step(o.indent == 4 ? 4 : 2) {}

    // The path of the value being written, for a refusal: the frames' children so far
    [[noreturn]] void refuse(const char* name, const Item& it) {
        std::string path = "$";
        if (docs) path += "[" + std::to_string(doc - 1) + "]";
        for (const Frame& f : st) {
            if (f.k) path += segment(r, f.it, f.k - 1);
        }
        throw ConvertError{name, path, refusedText(r, it, std::string_view(name) == "complexKey")};
    }

    void spaces(uint32_t n) { buf.append(n, ' '); }

    // A number as YAML writes it
    std::string number(const Item& v) {
        std::string n = r.numberText(v);
        if (!n.empty()) return n;
        int s = nonFiniteSign(r.raw(v));
        return s == 0 ? ".nan" : s < 0 ? "-.inf" : ".inf";
    }

    // A multi-line string as a literal block: its header (`|`, `|-`, `|+`, `|2-`) and its lines
    // at `col`; false when it can't be one
    bool literal(const std::string& s, uint32_t col, bool root) {
        bool content = false;
        for (size_t i = 0; i < s.size();) {
            size_t n;
            uint32_t cp = decodeAt(s, i, n);
            if (cp != '\n' && cp != '\t' &&
                (cp < 0x20 || (cp >= 0x7F && cp <= 0x9F) || cp == 0xFEFF || cp == 0xFFFE ||
                 cp == 0xFFFF || cp == 0x2028 || cp == 0x2029 || (cp == 0xFFFD && n == 1))) {
                return false;
            }
            if (cp != '\n') content = true;
            i += n;
        }
        if (!content) return false;
        // The first line with anything on it: a space first makes the reader's guess of the
        // indentation wrong, so the indentation is given (relative to the parent's, a step)
        bool indicator = false;
        for (size_t i = 0; i < s.size();) {
            size_t e = s.find('\n', i);
            if (e == std::string::npos) e = s.size();
            if (e > i) {
                indicator = s[i] == ' ';
                break;
            }
            i = e + 1;
        }
        if (indicator && root) return false;
        size_t breaks = 0;
        while (breaks < s.size() && s[s.size() - 1 - breaks] == '\n') ++breaks;
        buf += '|';
        if (indicator) buf += std::to_string(step);
        buf += breaks == 0 ? "-" : breaks == 1 ? "" : "+";
        // Each line on its own, an empty one with no indentation; the last line break is the
        // next entry's (or the document's end)
        size_t end = breaks ? s.size() - 1 : s.size();
        size_t i = 0;
        for (;;) {
            size_t e = s.find('\n', i);
            if (e == std::string::npos || e > end) e = end;
            buf += '\n';
            if (e > i) {
                spaces(col);
                buf.append(s, i, e - i);
            }
            if (e >= end) break;
            i = e + 1;
        }
        return true;
    }

    // A value that isn't a collection with entries, after a name's `:` (Map), a dash (Seq) or at
    // a document's start (Root); `col` is its collection's column (a literal's lines go a step in)
    void scalar(const Item& v, Ctx ctx, uint32_t col) {
        if (ctx == Ctx::Map) buf += ' ';
        switch (v.kind) {
        case Kind::Null:
            buf += "null";
            return;
        case Kind::True:
            buf += "true";
            return;
        case Kind::False:
            buf += "false";
            return;
        case Kind::Number:
            buf += number(v);
            return;
        case Kind::Array:
            buf += "[]";
            return;
        case Kind::Object:
            buf += "{}";
            return;
        default:
            break;
        }
        if (const char* why = valueRefusal(v)) refuse(why, v);
        std::string s = r.text(v);
        if (s.find('\n') != std::string::npos &&
            literal(s, ctx == Ctx::Root ? step : col + step, ctx == Ctx::Root)) {
            return;
        }
        buf += yamlPlain(s) ? s : yamlQuoted(s);
    }

    // A value: a scalar written, or a collection's frame pushed
    void value(const Item& v, Ctx ctx, uint32_t col) {
        bool collection = (v.kind == Kind::Array || v.kind == Kind::Object) && v.count > 0;
        if (!collection) {
            scalar(v, ctx, col);
            if (ctx == Ctx::Root) buf += '\n';
            return;
        }
        if (st.size() >= kMaxWalkDepth) throw ConvertError{"tooDeep"};
        // A collection: at the root at column 0; in a sequence on its dash's line; in a mapping
        // on the next line, a step in
        uint32_t at = ctx == Ctx::Root ? 0 : col + step;
        st.push_back(Frame{v, 0, at, ctx != Ctx::Map});
    }

    void start() {
        started = true;
        Item root = r.root();
        const Trailer& t = r.trailer();
        // Parse YAML's Document: All (a Query's matches say no documents: query.cpp). A stream
        // with none is a record of its root alone (a Query's carries its source's items too): it's
        // written as no text at all
        docs = r.format() == kFormatYaml && (root.flags & kSynthetic) &&
               !(t.flags & kTrailerComments) && t.documents == root.count &&
               (t.documents >= 1 || t.itemCount == 1);
        docsRoot = root;
    }

    // The next document's root written or pushed; false when there are no more
    bool nextDocument() {
        if (docs) {
            if (doc == docsRoot.count) return false;
            if (doc > 0) buf += "---\n";
            Item d = r.child(docsRoot, doc++);
            value(d, Ctx::Root, 0);
            return true;
        }
        if (rootDone) return false;
        rootDone = true;
        value(r.root(), Ctx::Root, 0);
        return true;
    }

    void flush(ChunkSink& out) {
        if (buf.empty()) return;
        out.write(reinterpret_cast<const uint8_t*>(buf.data()), buf.size());
        buf.clear();
    }

    bool run(uint64_t steps, ChunkSink& out) {
        if (!started) start();
        while (steps--) {
            if (st.empty()) {
                if (!nextDocument()) {
                    flush(out);
                    return true;
                }
                continue;
            }
            Frame& f = st.back();
            if (f.k == f.it.count) {
                st.pop_back();
                if (st.empty()) buf += '\n'; // the document's last line
                continue;
            }
            Item c = r.child(f.it, f.k);
            if (f.k > 0 || !f.inlineFirst) {
                buf += '\n';
                spaces(f.col);
            }
            ++f.k;
            uint32_t col = f.col;
            if (f.it.kind == Kind::Object) {
                if (const char* why = memberRefusal(c)) refuse(why, c);
                std::string name = r.key(c);
                std::string form = yamlPlain(name) ? name : yamlQuoted(name);
                // An implicit key is at most 1024 characters (7.4.2, 8.2.2)
                if (form.size() > 1000) {
                    buf += "? ";
                    buf += form;
                    buf += '\n';
                    spaces(col);
                    buf += ':';
                } else {
                    buf += form;
                    buf += ':';
                }
                value(c, Ctx::Map, col); // f may be gone from here (a frame pushed)
            } else {
                buf += '-';
                spaces(step - 1);
                value(c, Ctx::Seq, col);
            }
            if (buf.size() >= kFlushAt) flush(out);
        }
        flush(out);
        return false;
    }
};

YamlRun::YamlRun(const Reader& r, YamlWriteOptions options)
    : impl_(std::make_unique<Impl>(r, options)) {
    if (markupFormat(r.format())) throw ConvertError{"markupTree"};
}

YamlRun::~YamlRun() = default;

bool YamlRun::step(uint64_t steps, ChunkSink& out) {
    return impl_->run(steps, out);
}

} // namespace bineye::record

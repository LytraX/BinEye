// XML to JSON (task 130; convert.h, ENGINE.md "XML to JSON"): an XML or HTML record written as
// JSON by one of three published conventions, which the user picks. XML has no single JSON form,
// so nothing converts it implicitly (Format JSON refuses it).
//
// - **xmltodict-style** (xmltodict's README): the document is an object holding its root
//   element. An element is an object: its attributes `@name`, then its child elements by name
//   (in the order each name first appears; a name seen once a value, repeated an array), then its
//   text `#text`. An element with neither attributes nor child elements is its text (a string),
//   or null when it has none.
// - **BadgerFish** (badgerfish.ning.com's rules): every element is an object; its text is `$`,
//   its attributes `@name`; the namespaces it declares go in `@xmlns` (the default one as `$`, a
//   prefix by its name), only on the element that declares them; child elements by name, as
//   xmltodict-style's.
// - **JsonML** (jsonml.org): an element is an array, `["tag", {attributes}, ...children]`, the
//   attributes' object only when there are some; its children in order, texts as strings. The
//   document is its root element.
//
// What all three share: names as written (prefixes kept, `dc:title`; HTML's as the parser named
// them); a text is its characters (references read, CDATA sections as they are, adjacent texts
// and CDATA sections one); a text of white space only is dropped; comments, processing
// instructions and the doctype aren't written. *Always arrays for* (xmltodict-style and
// BadgerFish) writes those names as arrays even when they appear once; *Guess numbers and bools*
// writes a text that is exactly a JSON number, true or false as one (JsonML: an attribute's value
// only, as its grammar has it); *Trim text* trims each text of XML's white space. The layout is
// Format JSON's (pretty or minified, the indent).
//
// A Query's matches (an XPath's) are an array of each match: an element as the document's root
// element would be, an attribute as an object of it, a text as a string, an XPath value as itself.
#include "convert_internal.h"
#include "format.h"

#include <algorithm>
#include <unordered_map>

namespace bineye::record {

using namespace convert;

namespace {

bool xmlSpace(char c) {
    return c == ' ' || c == '\t' || c == '\r' || c == '\n';
}

std::string trimmed(std::string s) {
    size_t b = 0, e = s.size();
    while (b < e && xmlSpace(s[b])) ++b;
    while (e > b && xmlSpace(s[e - 1])) --e;
    return s.substr(b, e - b);
}

bool isDecl(std::string_view name) {
    return name == "xmlns" || name.substr(0, 6) == "xmlns:";
}

} // namespace

struct XmlJsonRun::Impl {
    struct Group {
        std::string name;
        std::vector<uint64_t> items; // the elements' item indices
    };
    enum class F : uint8_t { Dict, Badger, Ml, List };
    struct Frame {
        F kind = F::Dict;
        Item it;
        uint8_t phase = 0;
        uint64_t k = 0; // an attribute's or a child's index
        std::vector<Group> groups;
        size_t g = 0;
        uint64_t gi = 0;
        bool named = false; // the group's name is written
        std::string text;   // Dict, Badger: the element's text; Ml: the run of text so far
    };
    struct Level {
        bool object;
        uint64_t n = 0;
    };
    static Frame frame(F kind, const Item& it) {
        Frame f;
        f.kind = kind;
        f.it = it;
        return f;
    }

    const Reader& r;
    XmlJsonOptions o;
    std::vector<Frame> st;
    std::vector<Level> js;
    bool afterKey = false;
    bool started = false;
    std::string buf;

    Impl(const Reader& reader, XmlJsonOptions options) : r(reader), o(std::move(options)) {}

    // ---- JSON, laid out as Format JSON's
    void newline() {
        if (!o.pretty) return;
        buf += '\n';
        for (size_t i = 0; i < js.size(); ++i) buf += o.indent;
    }
    void pre() {
        if (afterKey) {
            afterKey = false;
            return;
        }
        if (js.empty()) return;
        if (js.back().n++) buf += ',';
        newline();
    }
    void key(std::string_view k) {
        if (js.back().n++) buf += ',';
        newline();
        buf += jsonQuoted(k);
        buf += o.pretty ? ": " : ":";
        afterKey = true;
    }
    void open(bool object) {
        pre();
        buf += object ? '{' : '[';
        js.push_back(Level{object, 0});
    }
    void close() {
        Level l = js.back();
        js.pop_back();
        if (l.n) newline();
        buf += l.object ? '}' : ']';
    }
    void raw(std::string_view v) {
        pre();
        buf += v;
    }
    void str(std::string_view v) { raw(jsonQuoted(v)); }

    // A text (or an attribute's value) by the parameters
    void textValue(std::string s, bool guessable = true) {
        if (o.trim) s = trimmed(std::move(s));
        if (guessable && o.guess && (isJsonNumber(s) || s == "true" || s == "false")) {
            raw(s);
            return;
        }
        str(s);
    }

    bool alwaysArray(const std::string& name) const {
        return std::find(o.alwaysArrays.begin(), o.alwaysArrays.end(), name) !=
               o.alwaysArrays.end();
    }

    void push(Frame f) {
        if (st.size() >= kMaxWalkDepth) throw ConvertError{"tooDeep"};
        st.push_back(std::move(f));
    }

    // An element's child elements by name, and its text (xmltodict-style, BadgerFish)
    void scan(const Item& e, Frame& f) {
        std::unordered_map<std::string, size_t> at;
        for (uint64_t k = e.attrs; k < e.count; ++k) {
            uint64_t index = uint64_t{e.first} + k;
            Item c = r.item(index);
            if (c.kind == Kind::Element) {
                std::string name = r.key(c);
                auto [it, fresh] = at.emplace(name, f.groups.size());
                if (fresh) f.groups.push_back(Group{name, {}});
                f.groups[it->second].items.push_back(index);
            } else if ((c.kind == Kind::Text && !(c.style & style::kXmlSpace)) ||
                       c.kind == Kind::CData) {
                f.text += r.text(c);
            }
        }
        if (o.trim) f.text = trimmed(std::move(f.text));
    }

    // An element as a value (after its name, or in an array)
    void element(const Item& e) {
        switch (o.convention) {
        case XmlConvention::XmlToDict: {
            Frame f = frame(F::Dict, e);
            scan(e, f);
            if (e.attrs == 0 && f.groups.empty()) {
                // Its text, or null
                if (f.text.empty())
                    raw("null");
                else
                    textValue(std::move(f.text));
                return;
            }
            open(true);
            push(std::move(f));
            return;
        }
        case XmlConvention::BadgerFish: {
            Frame f = frame(F::Badger, e);
            scan(e, f);
            open(true);
            push(std::move(f));
            return;
        }
        case XmlConvention::JsonML: {
            open(false);
            str(r.key(e));
            if (e.attrs) {
                open(true);
                for (uint64_t k = 0; k < e.attrs; ++k) {
                    Item a = r.child(e, k);
                    key(r.key(a));
                    textValue(r.text(a));
                }
                close();
            }
            Frame f = frame(F::Ml, e);
            f.k = e.attrs;
            push(std::move(f));
            return;
        }
        }
    }

    // An object holding elements under their names (the document's root element; a match): the
    // groups phase of an element's frame, with no attributes or text of its own
    void holder(std::vector<Group> groups) {
        Frame f = frame(o.convention == XmlConvention::BadgerFish ? F::Badger : F::Dict, Item{});
        f.phase = f.kind == F::Badger ? 3 : 1;
        f.groups = std::move(groups);
        open(true);
        push(std::move(f));
    }

    // The document: its root element
    void document(const Item& d) {
        std::vector<Group> groups;
        for (uint64_t k = 0; k < d.count; ++k) {
            uint64_t index = uint64_t{d.first} + k;
            Item c = r.item(index);
            if (c.kind != Kind::Element) continue;
            if (o.convention == XmlConvention::JsonML) {
                element(c);
                return;
            }
            groups.push_back(Group{r.key(c), {index}});
            break;
        }
        if (o.convention == XmlConvention::JsonML) {
            raw("null");
            return;
        }
        holder(std::move(groups));
    }

    // A value at the root, or a Query's match; false for what isn't written (a comment, a PI)
    void node(const Item& v, uint64_t index) {
        switch (v.kind) {
        case Kind::Document:
            document(v);
            return;
        case Kind::Element:
            if (o.convention == XmlConvention::JsonML)
                element(v);
            else
                holder({Group{r.key(v), {index}}});
            return;
        case Kind::Attribute:
            open(true);
            key(o.convention == XmlConvention::JsonML ? r.key(v) : "@" + r.key(v));
            textValue(r.text(v));
            close();
            return;
        case Kind::Text:
        case Kind::CData:
            textValue(r.text(v), o.convention != XmlConvention::JsonML);
            return;
        case Kind::String:
            str(r.text(v));
            return;
        case Kind::Number: {
            // An XPath number (task 125): NaN and the infinities aren't JSON's
            std::string n = r.text(v);
            if (!isJsonNumber(n)) throw ConvertError{"nonFinite", "$", n};
            raw(n);
            return;
        }
        case Kind::True:
            raw("true");
            return;
        case Kind::False:
            raw("false");
            return;
        case Kind::Array:
            // A Query's matches
            open(false);
            push(frame(F::List, v));
            return;
        default:
            // A comment, a PI, the doctype at the root
            raw("null");
            return;
        }
    }

    // The groups phase of xmltodict-style's and BadgerFish's frames: true when it's done
    bool groupsStep(Frame& f) {
        if (f.g == f.groups.size()) return true;
        Group& g = f.groups[f.g];
        bool array = g.items.size() > 1 || alwaysArray(g.name);
        // The name, before its first element
        if (!f.named) {
            key(g.name);
            if (array) open(false);
            f.named = true;
        }
        if (f.gi < g.items.size()) {
            Item e = r.item(g.items[f.gi++]);
            element(e); // f may be gone from here (a frame pushed)
            return false;
        }
        if (array) close();
        ++f.g;
        f.gi = 0;
        f.named = false;
        return false;
    }

    void frameStep() {
        Frame& f = st.back();
        switch (f.kind) {
        case F::Dict:
            if (f.phase == 0) {
                if (f.k < f.it.attrs) {
                    Item a = r.child(f.it, f.k++);
                    key("@" + r.key(a));
                    textValue(r.text(a));
                    return;
                }
                f.phase = 1;
                return;
            }
            if (f.phase == 1) {
                if (groupsStep(f)) st.back().phase = 2;
                return;
            }
            if (f.phase == 2) {
                if (!f.text.empty()) {
                    key("#text");
                    textValue(std::move(f.text));
                }
                f.phase = 3;
                return;
            }
            close();
            st.pop_back();
            return;
        case F::Badger:
            if (f.phase == 0) {
                // The namespaces it declares, in one object
                bool any = false;
                for (uint64_t k = 0; k < f.it.attrs; ++k) {
                    Item a = r.child(f.it, k);
                    std::string name = r.key(a);
                    if (!isDecl(name)) continue;
                    if (!any) {
                        key("@xmlns");
                        open(true);
                        any = true;
                    }
                    key(name == "xmlns" ? std::string("$") : name.substr(6));
                    str(r.text(a));
                }
                if (any) close();
                f.phase = 1;
                return;
            }
            if (f.phase == 1) {
                while (f.k < f.it.attrs) {
                    Item a = r.child(f.it, f.k++);
                    std::string name = r.key(a);
                    if (isDecl(name)) continue;
                    key("@" + name);
                    textValue(r.text(a));
                    return;
                }
                f.phase = 2;
                return;
            }
            if (f.phase == 2) {
                if (!f.text.empty()) {
                    key("$");
                    textValue(std::move(f.text));
                }
                f.phase = 3;
                return;
            }
            if (f.phase == 3) {
                if (groupsStep(f)) st.back().phase = 4;
                return;
            }
            close();
            st.pop_back();
            return;
        case F::Ml:
            while (f.k < f.it.count) {
                Item c = r.child(f.it, f.k++);
                if (c.kind == Kind::Element) {
                    flushText(f);
                    element(c); // f may be gone from here
                    return;
                }
                if ((c.kind == Kind::Text && !(c.style & style::kXmlSpace)) ||
                    c.kind == Kind::CData) {
                    f.text += r.text(c);
                }
            }
            flushText(f);
            close();
            st.pop_back();
            return;
        case F::List:
            while (f.k < f.it.count) {
                uint64_t index = uint64_t{f.it.first} + f.k++;
                Item c = r.item(index);
                if (c.kind == Kind::Comment || c.kind == Kind::PI || c.kind == Kind::Doctype)
                    continue;
                node(c, index); // f may be gone from here
                return;
            }
            close();
            st.pop_back();
            return;
        }
    }

    // JsonML: the run of text before a child element, or at the element's end, as one string
    void flushText(Frame& f) {
        std::string t = o.trim ? trimmed(std::move(f.text)) : std::move(f.text);
        f.text.clear();
        if (!t.empty()) str(t);
    }

    void flush(ChunkSink& out) {
        if (buf.empty()) return;
        out.write(reinterpret_cast<const uint8_t*>(buf.data()), buf.size());
        buf.clear();
    }

    bool run(uint64_t steps, ChunkSink& out) {
        if (!started) {
            started = true;
            node(r.root(), r.trailer().root);
        }
        while (steps--) {
            if (st.empty()) {
                flush(out);
                return true;
            }
            frameStep();
            if (buf.size() >= kFlushAt) flush(out);
        }
        flush(out);
        return false;
    }
};

XmlJsonRun::XmlJsonRun(const Reader& r, XmlJsonOptions options)
    : impl_(std::make_unique<Impl>(r, std::move(options))) {
    if (!markupFormat(r.format())) throw ConvertError{"notMarkup"};
}

XmlJsonRun::~XmlJsonRun() = default;

bool XmlJsonRun::step(uint64_t steps, ChunkSink& out) {
    return impl_->run(steps, out);
}

} // namespace bineye::record

#include "image/svg.h"

#include "core/errors.h"
#include "record/css_select.h"
#include "record/record.h"
#include "record/xml_index.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <optional>
#include <string>
#include <unordered_map>

namespace bineye::image::svg {
namespace {
using record::Item;
using record::Kind;

constexpr uint32_t kMostDepth = 512;
// What a drawing may take: the parts of it that are gone over (an element, a path's command, a
// dash), and the pixels and edges its rows come to
constexpr uint64_t kMostParts = 60'000'000;
constexpr uint64_t kMostWork = 8'000'000'000;
// The selectors tried for one element, or for a clip path or a gradient with all it's in
constexpr uint64_t kMostTried = 500'000;
constexpr int kMostClips = 16; // one in another
constexpr uint64_t kHead = 65536;

enum class Tag : uint8_t {
    Foreign, // of another vocabulary
    Hidden,  // drawn only where something refers to it, or never
    Group,
    Switch,
    Svg,
    Symbol,
    Use,
    Path,
    Rect,
    Circle,
    Ellipse,
    Line,
    Polyline,
    Polygon,
    Linear,
    Radial,
    Stop,
    ClipPath,
    Pattern,
    Style,
    Text,
    Image,
    Html,
    Script,
    Animation,
};
constexpr std::pair<std::string_view, Tag> kTags[] = {
    {"a", Tag::Group},
    {"animate", Tag::Animation},
    {"animateColor", Tag::Animation},
    {"animateMotion", Tag::Animation},
    {"animateTransform", Tag::Animation},
    {"circle", Tag::Circle},
    {"clipPath", Tag::ClipPath},
    {"cursor", Tag::Hidden},
    {"defs", Tag::Hidden},
    {"desc", Tag::Hidden},
    {"ellipse", Tag::Ellipse},
    {"filter", Tag::Hidden},
    {"font", Tag::Hidden},
    {"font-face", Tag::Hidden},
    {"flowRoot", Tag::Text}, // Inkscape's
    {"foreignObject", Tag::Html},
    {"g", Tag::Group},
    {"image", Tag::Image},
    {"line", Tag::Line},
    {"linearGradient", Tag::Linear},
    {"marker", Tag::Hidden},
    {"mask", Tag::Hidden},
    {"metadata", Tag::Hidden},
    {"path", Tag::Path},
    {"pattern", Tag::Pattern},
    {"polygon", Tag::Polygon},
    {"polyline", Tag::Polyline},
    {"radialGradient", Tag::Radial},
    {"rect", Tag::Rect},
    {"script", Tag::Script},
    {"set", Tag::Animation},
    {"stop", Tag::Stop},
    {"style", Tag::Style},
    {"svg", Tag::Svg},
    {"switch", Tag::Switch},
    {"symbol", Tag::Symbol},
    {"text", Tag::Text},
    {"title", Tag::Hidden},
    {"use", Tag::Use},
    {"view", Tag::Hidden},
};
Tag tagNamed(std::string_view name) {
    const auto* p = std::lower_bound(std::begin(kTags), std::end(kTags), name,
                                     [](const auto& a, std::string_view b) { return a.first < b; });
    return p != std::end(kTags) && p->first == name ? p->second : Tag::Hidden;
}
bool isShape(Tag t) {
    return t >= Tag::Path && t <= Tag::Polygon;
}

struct Node {
    uint32_t item, parent, first, next;
    Tag tag;
};

uint32_t part(double of1) {
    return static_cast<uint32_t>(std::floor(std::clamp(of1, 0.0, 1.0) * Canvas::kOne + 0.5));
}
std::string_view localName(std::string_view name) {
    return name.substr(name.find(':') + 1);
}

// Four numbers; false when they aren't, or a side is negative
bool readBox(const std::string& text, double (&v)[4]) {
    Scan in(text);
    in.spaces();
    for (double& n : v) {
        if (!in.number(n)) return false;
        in.separator();
    }
    return in.done() && v[2] >= 0 && v[3] >= 0;
}

// A viewBox into a viewport of w by h (SVG 1.1, 7.8)
Matrix fitted(const double (&box)[4], std::string_view aspect, double w, double h) {
    double kx = w / box[2], ky = h / box[3];
    aspect = trimmed(aspect);
    if (aspect.starts_with("defer")) aspect = trimmed(aspect.substr(5));
    if (aspect.starts_with("none")) return scaled(kx, ky) * moved(-box[0], -box[1]);
    const bool slice = aspect.find("slice") != aspect.npos;
    kx = ky = slice ? std::max(kx, ky) : std::min(kx, ky);
    const auto place = [&](std::string_view low, std::string_view high, double left) {
        if (aspect.find(low) != aspect.npos) return 0.0;
        return aspect.find(high) != aspect.npos ? left : left / 2;
    };
    return moved(place("xMin", "xMax", w - box[2] * kx), place("YMin", "YMax", h - box[3] * ky)) *
           scaled(kx, ky) * moved(-box[0], -box[1]);
}
} // namespace

bool isSvg(const Rope& file) {
    std::string s(static_cast<size_t>(std::min(file.size(), kHead)), '\0');
    file.read(0, s.size(), reinterpret_cast<uint8_t*>(s.data()));
    size_t at = s.starts_with("\xEF\xBB\xBF") ? 3 : 0;
    const auto zeroIn = [&](size_t from) {
        return std::string_view(s).substr(from, 4).find('\0') != s.npos;
    };
    const bool little = s.starts_with("\xFF\xFE");
    if (const bool marked = little || s.starts_with("\xFE\xFF");
        marked && s.compare(2, 2, "\0\0", 2)) {
        // UTF-16: what's looked for has no other character than ASCII's
        size_t n = 0;
        for (size_t i = 2; i + 1 < s.size(); i += 2)
            s[n++] = s[little ? i + 1 : i] ? '?' : s[little ? i : i + 1];
        s.resize(n);
    } else if (zeroIn(0)) {
        // UTF-16 without its mark, or UTF-32: it isn't read, but it's an SVG
        std::erase_if(s, [](char c) { return !c || c == '\xFE' || c == '\xFF'; });
    }
    const auto past = [&](const char* what, size_t from) {
        const size_t e = s.find(what, from);
        at = e == s.npos ? e : e + std::strlen(what);
        return e != s.npos;
    };
    for (;;) {
        at = s.find_first_not_of(" \t\r\n", at);
        if (at == s.npos) return false;
        if (s.compare(at, 2, "<?") == 0) {
            if (!past("?>", at + 2)) return false;
        } else if (s.compare(at, 4, "<!--") == 0) {
            if (!past("-->", at + 4)) return false;
        } else if (s.compare(at, 9, "<!DOCTYPE") == 0) {
            // Its end, past its declarations with their values and comments
            for (bool inside = false; at < s.size() && (inside || s[at] != '>');) {
                const char c = s[at];
                if (s.compare(at, 4, "<!--") == 0) {
                    if (!past("-->", at + 4)) return false;
                } else if (c == '"' || c == '\'') {
                    if (!past(c == '"' ? "\"" : "'", at + 1)) return false;
                } else {
                    inside = c == '[' || (inside && c != ']');
                    ++at;
                }
            }
            if (++at > s.size()) return false;
        } else {
            break;
        }
    }
    return s.compare(at, 4, "<svg") == 0 &&
           (at + 4 == s.size() || std::strchr(" \t\r\n>/", s[at + 4]) != nullptr);
}

struct Drawing::State final : PieceTaker {
    enum class Phase : uint8_t {
        Xml,
        Index,
        Rules,
        Match,
        Begin,
        Walk,
        Outline,
        Clip,
        ClipOutline,
        ClipEdges,
        ClipEnd,
        Open,
        Fill,
        FillEnd,
        Stroke,
        StrokeEnd,
        Rows,
        Done,
    };
    // An element whose children are being drawn
    struct Frame {
        uint32_t node = kNoNode, child = kNoNode;
        bool only = false;  // that child, and none after it
        bool group = false; // to be closed at its end
        svg::Style style;
        Matrix at;
        double width = 0, height = 0; // what a percentage is of
    };
    // What a shape's inside or its stroke is painted with
    struct Fill {
        enum class Kind : uint8_t { None, Plain, Gradient } kind = Kind::None;
        Colour colour;
        Paint paint;
    };

    State(const Rope& f, Store& st, const Options& o, std::function<void()> c)
        : file(f), store(st), options(o), check(std::move(c)), find([this](std::string_view id) {
              return named(id);
          }) {
        // What entities give counts as any other part of the drawing
        read(file, kMostParts);
    }

    void read(const Rope& text, uint64_t entities) {
        sink.emplace(store);
        sink->appendShared(text);
        record::XmlOptions xo;
        xo.maxDepth = kMostDepth;
        xo.entityText = entities;
        xml = std::make_unique<record::XmlIndexer>(text, *sink, xo);
    }

    // ---- its elements -----------------------------------------------------------------------

    [[noreturn]] void refuse(const record::ParseError& e) const {
        if (!isSvg(file)) throw Fault{"notSvg", {}};
        if (e.name == "limitDepth") throw Fault{"tooDeep", {{"limit", std::to_string(kMostDepth)}}};
        if (e.name == "limitItems") throw Fault{"tooMuch", {}};
        const auto is = [&](std::initializer_list<std::string_view> names) {
            return std::find(names.begin(), names.end(), e.name) != names.end();
        };
        Fault f{"badXml", {}};
        if (is({"entityNotExpanded", "externalInAttribute", "unparsedEntity", "entityUnread"}))
            f.id = "entity";
        if (is({"encodingOther", "notUtf8Zeros", "notUtf8Bom"})) f.id = "encoding";
        if (is({"badUtf8"})) f.id = "notUtf8";
        const std::string_view id = f.id;
        for (const auto& [name, value] : e.values)
            if ((name == "line" && (id == "badXml" || id == "entity")) ||
                (name == "column" && id == "badXml") || (name == "encoding" && id == "encoding"))
                f.values.emplace_back(name, value);
        throw f;
    }

    struct Climb {
        uint32_t node, k, last;
        size_t scopes;
    };
    // The namespace a prefix stands for here: SVG's, or none said, which is taken as SVG's
    bool svgPrefix(const std::string& prefix) const {
        const auto f = prefixes.find(prefix);
        return f == prefixes.end() || f->second.empty() ? prefix.empty() : f->second.back() != 0;
    }

    uint32_t addNode(uint32_t item, uint32_t parent) {
        const Item it = reader->rawItem(item);
        const size_t before = scopes.size();
        for (uint32_t k = 0; k < it.attrs; ++k) {
            const Item a = reader->rawItem(uint64_t{it.first} + k);
            const std::string name = reader->key(a);
            if (name == "id") {
                ids.try_emplace(reader->text(a), static_cast<uint32_t>(nodes.size()));
            } else if (name.starts_with("xmlns")) {
                if (name.size() > 5 && name[5] != ':') continue;
                const std::string prefix = name.size() > 5 ? name.substr(6) : std::string();
                const std::string to = reader->text(a);
                prefixes[prefix].push_back(to == "http://www.w3.org/2000/svg" ||
                                           (to.empty() && prefix.empty()));
                scopes.push_back(prefix);
            }
        }
        const std::string name = reader->key(it);
        const auto local = localName(name);
        const std::string prefix = local.size() == name.size()
                                       ? std::string()
                                       : name.substr(0, name.size() - local.size() - 1);
        const auto n = static_cast<uint32_t>(nodes.size());
        nodes.push_back(
            {item, parent, kNoNode, kNoNode, svgPrefix(prefix) ? tagNamed(local) : Tag::Foreign});
        climbs.push_back({n, it.attrs, kNoNode, before});
        parts += it.attrs;
        return n;
    }

    bool index(uint64_t count) {
        if (nodes.empty()) {
            const Item doc = reader->root();
            for (uint32_t k = 0; k < doc.count; ++k)
                if (reader->child(doc, k).kind == Kind::Element) addNode(doc.first + k, kNoNode);
            if (nodes.empty() || nodes[0].tag != Tag::Svg) throw Fault{"notSvg", {}};
        }
        for (; count && !climbs.empty(); --count) {
            Climb& c = climbs.back();
            const Item it = reader->rawItem(nodes[c.node].item);
            if (c.k == it.count) {
                if (nodes[c.node].tag == Tag::Style) endSheet(c.node);
                for (; scopes.size() > c.scopes; scopes.pop_back())
                    prefixes[scopes.back()].pop_back();
                climbs.pop_back();
                continue;
            }
            const uint32_t child = it.first + c.k++;
            const Item ci = reader->rawItem(child);
            if (ci.kind == Kind::Element) {
                const auto n = static_cast<uint32_t>(nodes.size());
                (c.last == kNoNode ? nodes[c.node].first : nodes[c.last].next) = n;
                c.last = n;
                addNode(child, c.node);
            } else if (nodes[c.node].tag == Tag::Style &&
                       (ci.kind == Kind::Text || ci.kind == Kind::CData)) {
                sheet += reader->text(ci);
            }
        }
        return climbs.empty();
    }

    void endSheet(uint32_t node) {
        const std::string text = std::exchange(sheet, {});
        if (text.empty()) return;
        std::string type = written(node, "type");
        for (char& c : type)
            if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + 32);
        if (!type.empty() && type != "text/css") return;
        bool known = false;
        if (shows(written(node, "media"), known)) {
            sheets.add(text);
        } else if (!known) {
            missing.add(Missing::Style);
        }
    }

    // An element's attribute as the file has it, whatever a style sheet says
    std::string written(uint32_t node, std::string_view name) const {
        const Item it = reader->rawItem(nodes[node].item);
        for (uint32_t k = 0; k < it.attrs; ++k) {
            const Item x = reader->rawItem(uint64_t{it.first} + k);
            if (reader->key(x) == name) return reader->text(x);
        }
        return {};
    }

    uint32_t named(std::string_view id) const {
        const auto f = ids.find(std::string(id));
        return f == ids.end() ? kNoNode : f->second;
    }
    // What an href points to
    uint32_t target(const Attributes& a) {
        const auto to = trimmed(a[Attr::Href]);
        if (to.empty()) return kNoNode;
        if (to[0] == '#') return named(to.substr(1));
        missing.add(Missing::Outside);
        return kNoNode;
    }

    // ---- an element's style -----------------------------------------------------------------

    void compute(uint32_t node, const svg::Style& parent, svg::Style& out, Attributes& a) {
        a.clear();
        out = parent.inherited();
        Misses own;
        Setter to(out, parent, a, find, own);
        to.root = !node;
        const Item it = reader->rawItem(nodes[node].item);
        parts += 1 + it.attrs;
        for (uint32_t k = 0; k < it.attrs; ++k) {
            const Item x = reader->rawItem(uint64_t{it.first} + k);
            const std::string name = reader->key(x);
            parts += x.length / 8;
            Attr which{};
            if (attributeNamed(name, which)) {
                a.set(which, reader->text(x));
            } else if (name.ends_with(":href")) {
                if (!a.has(Attr::Href)) a.set(Attr::Href, reader->text(x));
            } else if (name.find(':') == name.npos) {
                to.attribute(name, reader->text(x));
            }
        }
        const auto apply = [&](const std::vector<Declaration>& list, bool important) {
            parts += list.size();
            for (const Declaration& d : list)
                if (d.important == important) to.set(d.property, d.value);
        };
        entries.clear();
        if (matcher) match(node, a);
        for (const auto& e : entries) apply(sheets.rule(e.rule).declarations, false);
        declarations.clear();
        if (a.has(Attr::Style)) readDeclarations(a[Attr::Style], declarations, own);
        apply(declarations, false);
        for (const auto& e : entries) apply(sheets.rule(e.rule).declarations, true);
        apply(declarations, true);
        // A child inherits what a length comes to here
        for (Length* l : {&out.width, &out.dashOffset})
            if (l->unit == Length::Unit::Em || l->unit == Length::Unit::Ex)
                *l = {l->in(0, out.fontSize), Length::Unit::Pixels};
        if (out.display && !quiet)
            for (size_t i = 0; i < static_cast<size_t>(Missing::Count); ++i)
                for (uint64_t n = own[i]; n; --n) missing.add(static_cast<Missing>(i));
    }

    void match(uint32_t node, const Attributes& a) {
        const auto collect = [&](const std::string& key) {
            const auto* list = sheets.find(key);
            if (!list) return;
            parts += list->size() * 3;
            for (const auto& e : *list) {
                // A selector that has no more to it than its key could go without this
                if (matcher->matches(*sheets.rule(e.rule).selectors, e.which, node))
                    entries.push_back(e);
            }
        };
        const uint64_t before = matcher->steps();
        if (a.has(Attr::Id)) collect("#" + a[Attr::Id]);
        std::vector<std::string_view> seen;
        for (std::string_view c = trimmed(a[Attr::Class]); !c.empty();) {
            const size_t e = std::min(c.find_first_of(" \t\r\n\f"), c.size());
            const auto one = c.substr(0, e);
            c = trimmed(c.substr(e));
            if (std::find(seen.begin(), seen.end(), one) != seen.end()) continue;
            if (seen.size() < 256) seen.push_back(one);
            collect("." + std::string(one));
        }
        const std::string name = reader->key(reader->rawItem(nodes[node].item));
        collect("e" + std::string(localName(name)));
        collect("");
        parts += matcher->steps() - before;
        std::sort(entries.begin(), entries.end(), [](const auto& x, const auto& y) {
            return x.specificity != y.specificity ? x.specificity < y.specificity : x.rule < y.rule;
        });
    }

    // The style of an element that's drawn from elsewhere, from its own place in the file
    svg::Style styleOf(uint32_t node) {
        std::vector<uint32_t> way;
        for (uint32_t n = node; n != kNoNode; n = nodes[n].parent) way.push_back(n);
        svg::Style s;
        Attributes a;
        // What they leave out was said where they stand
        quiet = true;
        for (size_t i = way.size(); i--;) {
            svg::Style own;
            compute(way[i], s, own, a);
            own.display = true;
            s = own;
        }
        quiet = false;
        return s;
    }

    // ---- the drawing's size -----------------------------------------------------------------

    double length(const Attributes& a, Attr which, double whole, double otherwise,
                  double font = 16) {
        if (!a.has(which)) return otherwise;
        if (Length l; readLength(a[which], l)) return l.in(whole, font);
        if (otherLength(a[which])) missing.add(Missing::Style);
        return otherwise;
    }

    void begin() {
        svg::Style style;
        compute(0, {}, style, attributes);
        double box[4] = {};
        const bool boxed = attributes.has(Attr::ViewBox) && readBox(attributes[Attr::ViewBox], box);
        // A size that depends on the page it's on is none
        const auto side = [&](const std::string& text) {
            Length l;
            const bool own = readLength(text, l) && l.unit != Length::Unit::Percent;
            // `vw` and its kind are the page's too
            if (!own && otherLength(text) && text.find_first_of("%vV") == text.npos)
                missing.add(Missing::Style);
            return own ? l.in(0, style.fontSize) : -1;
        };
        // A picture's size is its attributes', a style's only when there's nothing else
        double w = side(written(0, "width")), h = side(written(0, "height"));
        if (w < 0 && h < 0 && !boxed)
            w = side(attributes[Attr::Width]), h = side(attributes[Attr::Height]);
        if (boxed && box[2] > 0 && box[3] > 0) {
            if (w < 0 && h < 0) {
                // Without a size it has the one asked for, as in a page. It matters only for the
                // root's own transform, which the viewBox doesn't scale
                const double fit = options.size / std::max(box[2], box[3]);
                w = box[2] * fit, h = box[3] * fit;
            } else if (w < 0) {
                w = h * box[2] / box[3];
            } else if (h < 0) {
                h = w * box[3] / box[2];
            }
        }
        if (w < 0) w = 300;
        if (h < 0) h = 150;
        if (!(w > 0 && h > 0) || !(w < 1e15 && h < 1e15) || (boxed && !(box[2] > 0 && box[3] > 0)))
            throw Fault{"noSize", {}};
        const double k = options.size / std::max(w, h);
        width = static_cast<uint32_t>(std::max(1.0, std::floor(w * k + 0.5)));
        height = static_cast<uint32_t>(std::max(1.0, std::floor(h * k + 0.5)));
        checkSize(width, height);
        canvas.emplace(width, height, options.ground);
        // From the drawing's own unit to pixels
        const Matrix pixels = scaled(width / w, height / h);
        if (style.otherGround) missing.add(Missing::Style);
        if (style.ground.kind != Ink::Kind::None) {
            // The picture's, whatever else is said of the root
            const Point corners[4] = {{0, 0}, {w, 0}, {w, h}, {0, h}};
            fillWith(corners, pixels);
            canvas->paint(
                canvas->fill(),
                style.ground.kind == Ink::Kind::Current ? style.colour : style.ground.colour,
                Canvas::kOne);
        }

        Frame f;
        f.node = 0;
        f.child = nodes[0].first;
        // Its transform turns it about its middle
        const Matrix placed =
            pixels * moved(w / 2, h / 2) * style.transform * moved(-w / 2, -h / 2);
        if (Matrix back; !placed.finite() || !placed.inverse(back)) return;
        f.at = boxed ? placed * fitted(box, attributes[Attr::Aspect], w, h) : placed;
        f.width = boxed ? box[2] : w;
        f.height = boxed ? box[3] : h;
        f.style = style;
        if (!f.at.finite()) throw Fault{"noSize", {}};
        // `display:none` hides a drawing in a page, not the file
        start(std::move(f), true);
    }

    void fillWith(const Point (&corners)[4], const Matrix& at) {
        canvas->beginFill();
        canvas->part(false);
        for (int i = 0; i < 4; ++i) canvas->edge(at(corners[i]), at(corners[(i + 1) % 4]));
        canvas->endFill(SIZE_MAX);
    }

    // ---- the walk ---------------------------------------------------------------------------

    static double across(const Frame& f) {
        return std::sqrt((f.width * f.width + f.height * f.height) / 2);
    }

    void walk() {
        Frame& f = frames.back();
        if (f.child == kNoNode) {
            if (f.group) canvas->close();
            frames.pop_back();
            return;
        }
        const uint32_t n = f.child;
        f.child = f.only ? kNoNode : nodes[n].next;
        ++parts;
        visit(n, f, nodes[f.node].tag == Tag::Use);
    }

    // What an element is that can't be drawn; false when it can
    bool skipped(Tag tag) {
        switch (tag) {
        case Tag::Text:
            missing.add(Missing::Text);
            return true;
        case Tag::Image:
            missing.add(Missing::Image);
            return true;
        case Tag::Html:
            missing.add(Missing::Html);
            return true;
        case Tag::Script:
            missing.add(Missing::Script);
            return true;
        case Tag::Animation:
            missing.add(Missing::Animation);
            return true;
        default:
            return !isShape(tag) && tag != Tag::Group && tag != Tag::Switch && tag != Tag::Svg &&
                   tag != Tag::Symbol && tag != Tag::Use;
        }
    }

    // `used`: a `use` draws it
    void visit(uint32_t n, const Frame& parent, bool used) {
        const Tag tag = nodes[n].tag;
        if (tag == Tag::Foreign || (tag == Tag::Symbol && !used)) return;
        if (tag == Tag::Text || tag == Tag::Image || tag == Tag::Html) {
            svg::Style s;
            compute(n, parent.style, s, attributes);
            if (s.display && s.visible) skipped(tag);
            return;
        }
        if (skipped(tag)) return;
        Frame f;
        f.node = n;
        f.width = parent.width;
        f.height = parent.height;
        compute(n, parent.style, f.style, attributes);
        if (!f.style.display) return;
        f.at = parent.at * f.style.transform;
        if (Matrix back; !f.at.finite() || !f.at.inverse(back)) return;
        const auto font = f.style.fontSize;
        if (isShape(tag)) {
            for (uint32_t c = nodes[n].first; c != kNoNode; c = nodes[c].next, ++parts)
                if (nodes[c].tag == Tag::Animation) missing.add(Missing::Animation);
            if (!f.style.visible) return;
            const double half =
                f.style.stroke.kind == Ink::Kind::None && f.style.stroke.server == kNoNode
                    ? 0
                    : f.style.width.in(across(f), font) / 2 *
                          (f.style.fixedStroke ? 1 : f.at.most());
            outline.begin(f.at, half);
            read(tag, attributes, f, outline);
            shape = std::move(f);
            phase = Phase::Outline;
            return;
        }
        f.child = nodes[n].first;
        clips.clear();
        if (tag == Tag::Switch) {
            f.only = true;
            Attributes a;
            for (; f.child != kNoNode; f.child = nodes[f.child].next) {
                svg::Style s;
                const Tag t = nodes[f.child].tag;
                if (t == Tag::Foreign || t == Tag::Hidden || t == Tag::Animation) continue;
                compute(f.child, f.style, s, a);
                const auto speaks = trimmed(a[Attr::Language]);
                if (!trimmed(a[Attr::Extensions]).empty()) continue;
                if (a.has(Attr::Language) && !speaks.starts_with("en")) continue;
                break;
            }
        }
        if (tag == Tag::Use) {
            const uint32_t to = target(attributes);
            if (to == kNoNode || nodes[to].tag == Tag::Foreign) return;
            bool loop = to == n;
            for (const Frame& up : frames) loop |= up.node == to;
            if (loop) {
                missing.add(Missing::Itself);
                return;
            }
            f.at = f.at * moved(length(attributes, Attr::X, f.width, 0, font),
                                length(attributes, Attr::Y, f.height, 0, font));
            f.only = true;
            f.child = to;
            useWidth = attributes[Attr::Width];
            useHeight = attributes[Attr::Height];
        }
        if ((tag == Tag::Svg || tag == Tag::Symbol) && !viewport(f, tag, used)) return;
        start(std::move(f), false);
    }

    // An `svg` inside the drawing, or a symbol: a place with a size of its own; false when it has
    // none
    bool viewport(Frame& f, Tag tag, bool used) {
        const auto font = f.style.fontSize;
        if (tag == Tag::Svg)
            f.at = f.at * moved(length(attributes, Attr::X, f.width, 0, font),
                                length(attributes, Attr::Y, f.height, 0, font));
        if (used && !useWidth.empty()) attributes.set(Attr::Width, useWidth);
        if (used && !useHeight.empty()) attributes.set(Attr::Height, useHeight);
        const double w = length(attributes, Attr::Width, f.width, f.width, font);
        const double h = length(attributes, Attr::Height, f.height, f.height, font);
        if (!(w > 0 && h > 0)) return false;
        const Matrix outer = f.at;
        double box[4] = {};
        f.width = w, f.height = h;
        if (attributes.has(Attr::ViewBox) && readBox(attributes[Attr::ViewBox], box)) {
            if (!(box[2] > 0 && box[3] > 0)) return false;
            f.at = f.at * fitted(box, attributes[Attr::Aspect], w, h);
            f.width = box[2], f.height = box[3];
        }
        if (!f.at.finite()) return false;
        if (f.style.overflow) return true;
        const Point corners[4] = {{0, 0}, {w, 0}, {w, h}, {0, h}};
        fillWith(corners, outer);
        clips.push_back(canvas->fill());
        return true;
    }

    // An element with children: its clip path first
    void start(Frame&& f, bool root) {
        if (frames.size() >= kMostDepth)
            throw Fault{"tooDeep", {{"limit", std::to_string(kMostDepth)}}};
        if (root) clips.clear();
        container = true;
        shape = std::move(f);
        clipNode = shape.style.clip;
        clipDepth = 0;
        phase = Phase::Clip;
    }

    // A shape's outline, or a reader of it
    void read(Tag tag, const Attributes& a, const Frame& f, Outline& to) {
        const auto font = f.style.fontSize;
        const double w = f.width, h = f.height, d = across(f);
        pathReader.reset();
        const auto x = [&](Attr which, double other = 0) {
            return length(a, which, w, other, font);
        };
        const auto y = [&](Attr which, double other = 0) {
            return length(a, which, h, other, font);
        };
        switch (tag) {
        case Tag::Path:
        case Tag::Polyline:
        case Tag::Polygon: {
            const Attr from = tag == Tag::Path ? Attr::Path : Attr::Points;
            pathText = a[from];
            const auto kind = tag == Tag::Path      ? PathReader::Kind::Path
                              : tag == Tag::Polygon ? PathReader::Kind::Polygon
                                                    : PathReader::Kind::Polyline;
            const auto text = trimmed(pathText);
            pathReader.emplace(text == "none" ? std::string_view{} : text, kind, to);
            break;
        }
        case Tag::Rect: {
            const double wide = x(Attr::Width), high = y(Attr::Height);
            if (!(wide > 0 && high > 0)) break;
            // One that's missing is as the other
            double rx = x(Attr::Rx, -1), ry = y(Attr::Ry, -1);
            if (rx < 0) rx = ry;
            if (ry < 0) ry = rx;
            rx = std::min(std::max(rx, 0.0), wide / 2);
            ry = std::min(std::max(ry, 0.0), high / 2);
            if (rx == 0 || ry == 0) rx = ry = 0;
            to.rect(x(Attr::X), y(Attr::Y), wide, high, rx, ry);
            break;
        }
        case Tag::Circle:
        case Tag::Ellipse: {
            double rx = 0, ry = 0;
            if (tag == Tag::Circle) {
                rx = ry = length(a, Attr::R, d, 0, font);
            } else {
                rx = x(Attr::Rx, -1), ry = y(Attr::Ry, -1);
                if (rx < 0) rx = ry;
                if (ry < 0) ry = rx;
            }
            if (rx > 0 && ry > 0) to.ellipse(x(Attr::Cx), y(Attr::Cy), rx, ry);
            break;
        }
        default:
            to.moveTo({x(Attr::X1), y(Attr::Y1)});
            to.lineTo({x(Attr::X2), y(Attr::Y2)});
        }
    }
    // Some more of a path; true once it's all read
    bool readOn(Outline& to, size_t& count) {
        if (pathReader && !pathReader->step(count)) return false;
        if ((pathReader && pathReader->damaged()) || to.broken()) missing.add(Missing::Damaged);
        pathReader.reset();
        return true;
    }

    // An outline as the edges of a part of the canvas's fill; true once all are there
    bool edges(const Outline& from, const Matrix& at, size_t& count) {
        for (; line < from.lines.size(); ++line, point = 0) {
            const Line& l = from.lines[line];
            const uint32_t n = l.to - l.from;
            if (n < 2) continue;
            if (!point) last = at(from.points[l.to - 1].at);
            for (; point < n; ++point) {
                if (!count) return false;
                --count;
                const Point p = at(from.points[l.from + point].at);
                canvas->edge(last, p);
                last = p;
            }
        }
        line = 0;
        return true;
    }

    // ---- clip paths -------------------------------------------------------------------------

    // The next of the element's clip paths: its own, then that one's
    void clip() {
        const bool more = clipNode != kNoNode && nodes[clipNode].tag == Tag::ClipPath;
        if (more && clipDepth == kMostClips) missing.add(Missing::Clip);
        if (!more || clipDepth == kMostClips) {
            phase = Phase::Open;
            return;
        }
        ++clipDepth;
        Attributes a;
        const uint32_t up = nodes[clipNode].parent;
        const svg::Style above = up == kNoNode ? svg::Style{} : styleOf(up);
        compute(clipNode, above, clipFrame.style, a);
        clipFrame.at = shape.at;
        clipFrame.width = shape.width;
        clipFrame.height = shape.height;
        if (a[Attr::ClipUnits] == "objectBoundingBox") {
            if (container) {
                missing.add(Missing::Clip);
                clipNode = clipFrame.style.clip;
                return;
            }
            clipFrame.at = clipFrame.at * boxed();
            clipFrame.width = clipFrame.height = 1;
        }
        clipFrame.at = clipFrame.at * clipFrame.style.transform;
        clipFrame.child = nodes[clipNode].first;
        canvas->beginFill();
        phase = Phase::ClipOutline;
        clipReady = false;
    }

    // From the shape's box, 1 by 1, to where it is
    Matrix boxed() const {
        const Point low = outline.low, high = outline.high;
        return moved(low.x, low.y) * scaled(high.x - low.x, high.y - low.y);
    }

    void clipOutline(size_t& count) {
        if (clipReady) {
            if (!readOn(clipShape, count)) return;
            clipReady = false;
            canvas->part(clipOdd);
            phase = Phase::ClipEdges;
            return;
        }
        if (clipFrame.child == kNoNode) {
            phase = Phase::ClipEnd;
            return;
        }
        uint32_t n = clipFrame.child;
        clipFrame.child = nodes[n].next;
        ++parts;
        Frame f;
        f.width = clipFrame.width;
        f.height = clipFrame.height;
        const svg::Style* up = &clipFrame.style;
        f.at = clipFrame.at;
        svg::Style used;
        if (nodes[n].tag == Tag::Use) {
            compute(n, *up, used, attributes);
            const uint32_t to = target(attributes);
            if (!used.display || to == kNoNode) return;
            f.at = f.at * used.transform *
                   moved(length(attributes, Attr::X, f.width, 0, used.fontSize),
                         length(attributes, Attr::Y, f.height, 0, used.fontSize));
            if (used.clip != kNoNode) missing.add(Missing::Clip);
            up = &used;
            n = to;
        }
        const Tag tag = nodes[n].tag;
        if (!isShape(tag)) {
            if (tag == Tag::Text || nodes[n].parent != clipNode) missing.add(Missing::Clip);
            return;
        }
        compute(n, *up, f.style, attributes);
        if (!f.style.display || !f.style.visible) return;
        if (f.style.clip != kNoNode) missing.add(Missing::Clip);
        f.at = f.at * f.style.transform;
        if (!f.at.finite()) return;
        clipOdd = f.style.clipEvenOdd;
        clipAt = f.at;
        clipShape.begin(f.at, 0);
        read(tag, attributes, f, clipShape);
        clipReady = true;
    }

    // ---- paint ------------------------------------------------------------------------------

    struct Stops {
        size_t from = 0, count = 0;
    };
    Stops stopsOf(uint32_t node) {
        const auto [f, fresh] = stops.try_emplace(node);
        if (!fresh) return f->second;
        const svg::Style above = styleOf(node);
        if (const Matrix& m = above.transform;
            above.linearLight || m.a != 1 || m.b || m.c || m.d != 1 || m.e || m.f)
            missing.add(Missing::Style);
        Attributes a;
        uint32_t before = 0;
        Stops s;
        for (uint32_t c = nodes[node].first; c != kNoNode; c = nodes[c].next) {
            if (nodes[c].tag != Tag::Stop) continue;
            if (!(s.count & 1023)) check();
            if (matcher) matcher->allow(kMostTried);
            svg::Style own;
            compute(c, above, own, a);
            double at = 0;
            if (a.has(Attr::Offset)) readPart(a[Attr::Offset], at);
            svg::Stop stop;
            before = stop.at = std::max(before, part(at));
            stop.colour = own.stop.kind == Ink::Kind::Current ? own.colour : own.stop.colour;
            stop.colour.a = static_cast<uint8_t>(stop.colour.a * own.stopOpacity + 0.5);
            const size_t i = canvas->addStop(stop);
            if (!s.count++) s.from = i;
        }
        return stops[node] = s;
    }

    Fill gradient(uint32_t node, const Frame& f) {
        Attributes a, own;
        Stops s;
        const bool radial = nodes[node].tag == Tag::Radial;
        std::vector<uint32_t> way;
        for (uint32_t n = node; n != kNoNode && way.size() < 64;) {
            const Tag t = nodes[n].tag;
            if (t != Tag::Linear && t != Tag::Radial) break;
            if (std::find(way.begin(), way.end(), n) != way.end()) break;
            way.push_back(n);
            const Item it = reader->rawItem(nodes[n].item);
            own.clear();
            for (uint32_t k = 0; k < it.attrs; ++k, ++parts) {
                const Item x = reader->rawItem(uint64_t{it.first} + k);
                const std::string name = reader->key(x);
                parts += x.length / 8;
                Attr which{};
                if (attributeNamed(name, which)) {
                    own.set(which, reader->text(x));
                } else if (name.ends_with(":href") && !own.has(Attr::Href)) {
                    own.set(Attr::Href, reader->text(x));
                }
            }
            for (int i = 0; i < static_cast<int>(Attr::Count); ++i) {
                const auto which = static_cast<Attr>(i);
                if (which != Attr::Href && own.has(which) && !a.has(which))
                    a.set(which, own[which]);
            }
            if (!s.count) s = stopsOf(n);
            n = target(own);
        }
        Fill out;
        if (!s.count) return out;
        const bool user = a[Attr::GradientUnits] == "userSpaceOnUse";
        const double w = user ? f.width : 1, h = user ? f.height : 1, d = user ? across(f) : 1;
        const double font = user ? f.style.fontSize : 0;
        Paint& p = out.paint;
        p.stops = s.from;
        p.stopCount = s.count;
        p.radial = radial;
        bool flat = s.count == 1;
        if (radial) {
            p.to = {length(a, Attr::Cx, w, w / 2, font), length(a, Attr::Cy, h, h / 2, font)};
            p.toRadius = length(a, Attr::R, d, d / 2, font);
            p.from = {length(a, Attr::Fx, w, p.to.x, font), length(a, Attr::Fy, h, p.to.y, font)};
            p.fromRadius = std::max(0.0, length(a, Attr::Fr, d, 0, font));
            flat = flat || !(p.toRadius > 0);
        } else {
            p.from = {length(a, Attr::X1, w, 0, font), length(a, Attr::Y1, h, 0, font)};
            p.to = {length(a, Attr::X2, w, w, font), length(a, Attr::Y2, h, 0, font)};
            const Point off{p.to.x - p.from.x, p.to.y - p.from.y};
            flat = flat || !(off.x * off.x + off.y * off.y > 0);
        }
        if (flat) {
            out.kind = Fill::Kind::Plain;
            out.colour = canvas->stop(s.from + s.count - 1).colour;
            return out;
        }
        Matrix own2;
        if (a.has(Attr::GradientTransform) && !readTransform(a[Attr::GradientTransform], own2))
            missing.add(Missing::Damaged);
        if (a[Attr::Spread] == "reflect") p.spread = Spread::Reflect;
        if (a[Attr::Spread] == "repeat") p.spread = Spread::Repeat;
        const Matrix all = f.at * (user ? Matrix{} : boxed()) * own2;
        // A shape with no width or no height has no box to fit it in
        if (all.finite() && all.inverse(p.toOwn)) out.kind = Fill::Kind::Gradient;
        return out;
    }

    Fill inkOf(const Ink& ink, const Frame& f) {
        if (ink.server != kNoNode) {
            const Tag t = nodes[ink.server].tag;
            if (t == Tag::Linear || t == Tag::Radial) return gradient(ink.server, f);
            if (t == Tag::Pattern) missing.add(Missing::Pattern);
        }
        Fill out;
        if (ink.kind == Ink::Kind::None) return out;
        out.kind = Fill::Kind::Plain;
        out.colour = ink.kind == Ink::Kind::Current ? f.style.colour : ink.colour;
        return out;
    }

    void paint(const Fill& with, double opacity) {
        const uint32_t all = part(opacity * shapeOpacity);
        if (with.kind == Fill::Kind::Gradient) {
            canvas->paint(canvas->fill(), with.paint, all);
        } else {
            canvas->paint(canvas->fill(), with.colour, all);
        }
    }

    // Once a shape's outline and its clips are there
    void open() {
        const svg::Style& s = shape.style;
        if (container) {
            shape.group = !clips.empty() || s.opacity < 1;
            if (shape.group) canvas->open(part(s.opacity), clips);
            if (canvas->hidden()) {
                if (shape.group) canvas->close();
            } else {
                frames.push_back(std::move(shape));
            }
            phase = Phase::Walk;
            return;
        }
        const Tag tag = nodes[shape.node].tag;
        if (s.marker && tag != Tag::Rect && tag != Tag::Circle && tag != Tag::Ellipse &&
            !outline.empty())
            missing.add(Missing::Marker);
        fill = tag == Tag::Line ? Fill{} : inkOf(s.fill, shape);
        pen = {};
        pen.width = s.width.in(across(shape), s.fontSize);
        stroke = pen.width > 0 ? inkOf(s.stroke, shape) : Fill{};
        const bool inside = fill.kind != Fill::Kind::None, around = stroke.kind != Fill::Kind::None;
        if (outline.empty() || (!inside && !around)) {
            phase = Phase::Walk;
            return;
        }
        shape.group = !clips.empty() || (s.opacity < 1 && inside && around);
        shapeOpacity = shape.group ? 1 : s.opacity;
        if (shape.group) canvas->open(part(s.opacity), clips);
        turn = 0;
        next();
    }

    // The shape's inside, then its stroke; or the other way round
    void next() {
        const bool hidden = canvas->hidden();
        for (; turn < 2 && !hidden; ++turn) {
            const bool inside = (turn == 0) != shape.style.strokeFirst;
            if ((inside ? fill : stroke).kind == Fill::Kind::None) continue;
            ++turn;
            canvas->beginFill();
            if (inside) {
                canvas->part(shape.style.evenOdd);
                phase = Phase::Fill;
            } else {
                canvas->part(false);
                beginStroke();
                phase = Phase::Stroke;
            }
            return;
        }
        if (shape.group) canvas->close();
        phase = Phase::Walk;
    }

    void beginStroke() {
        const svg::Style& s = shape.style;
        pen.cap = s.cap;
        pen.join = s.join;
        pen.miter = s.miter;
        const double d = across(shape);
        double k = 1;
        if (s.dashes) {
            // The attributes at hand are another element's by now
            const double said = length(written(shape.node, "pathLength"), d);
            if (said > 0) {
                double whole = 0;
                for (size_t i = 0; i < outline.lines.size(); ++i) {
                    const Line& l = outline.lines[i];
                    for (uint32_t j = l.from + (l.closed ? 0 : 1); j < l.to; ++j) {
                        const Point a = outline.points[j == l.from ? l.to - 1 : j - 1].at;
                        const Point b = outline.points[j].at;
                        whole += std::sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
                    }
                }
                k = whole / said;
            }
            double sum = 0;
            for (const Length& l : *s.dashes) {
                pen.dashes.push_back(l.in(d, s.fontSize) * k);
                sum += pen.dashes.back();
            }
            if (pen.dashes.size() % 2) {
                const std::vector<double> once = pen.dashes;
                pen.dashes.insert(pen.dashes.end(), once.begin(), once.end());
            }
            pen.offset = s.dashOffset.in(d, s.fontSize) * k;
            if (!(sum > 0) || !(sum < 1e30) || !std::isfinite(pen.offset)) pen.dashes.clear();
        }
        // A pen that keeps its width draws in pixels of the picture
        const Matrix none;
        stroker.emplace(outline, pen, s.fixedStroke ? shape.at : none,
                        s.fixedStroke ? none : shape.at, *this);
    }
    static double length(const std::string& text, double whole) {
        Length l;
        return readLength(text, l) ? l.in(whole, 16) : 0;
    }

    void piece(const Point* p, size_t n) override {
        for (size_t i = 0; i < n; ++i) canvas->edge(p[i], p[(i + 1) % n]);
    }

    // ---- the steps --------------------------------------------------------------------------

    void step(uint64_t bytes, ChunkSink& out) {
        // An element or a path's command takes about as long as this many bytes of a value
        const uint64_t count = bytes / 64 + 1;
        const auto many = static_cast<size_t>(std::min<uint64_t>(count, 1 << 20));
        switch (phase) {
        case Phase::Xml:
            try {
                if (!xml->step(bytes)) return;
                xml->finish();
            } catch (const record::ParseError& e) {
                refuse(e);
            }
            if (const std::string text = xml->takeExpanded(); !text.empty()) {
                parts += text.size() / 8;
                ChunkSink to(store);
                to.write(reinterpret_cast<const uint8_t*>(text.data()), text.size());
                expanded = to.finish();
                read(expanded, 0);
                return;
            }
            xml.reset();
            record = sink->finish();
            sink.reset();
            reader.emplace(record);
            phase = Phase::Index;
            break;
        case Phase::Index:
            if (index(many)) phase = Phase::Rules;
            break;
        case Phase::Rules:
            if (!sheets.step(many, missing)) return;
            phase = Phase::Begin;
            if (sheets.empty()) return;
            {
                css::EvalLimits limits;
                limits.check = [](void* s) { static_cast<State*>(s)->check(); };
                limits.checkArg = this;
                matcher = std::make_unique<css::Matcher>(*reader, limits);
            }
            phase = Phase::Match;
            break;
        case Phase::Match:
            if (matcher->step(many)) phase = Phase::Begin;
            break;
        case Phase::Begin:
            if (matcher) matcher->allow(kMostTried);
            phase = Phase::Walk;
            begin();
            break;
        case Phase::Rows:
            if (canvas->step(bytes, out, check)) phase = Phase::Done;
            break;
        case Phase::Done:
            break;
        default:
            build(count);
        }
    }

    void build(uint64_t count) {
        for (uint64_t left = count; left && phase != Phase::Rows;) {
            const uint64_t before = parts;
            one(static_cast<size_t>(std::min<uint64_t>(left, 1 << 16)));
            ++parts;
            if (parts > kMostParts || (canvas && canvas->work() > kMostWork))
                throw Fault{"tooMuch", {}};
            left -= std::min(left, parts - before);
            if (!(++turns & 63)) check();
        }
    }

    void one(size_t many) {
        if (matcher) matcher->allow(kMostTried);
        const size_t given = many;
        const auto count = [&] { parts += given - many; };
        switch (phase) {
        case Phase::Walk:
            if (frames.empty()) {
                phase = Phase::Rows;
            } else {
                walk();
            }
            break;
        case Phase::Outline:
            if (const bool read = readOn(outline, many); count(), !read) break;
            clips.clear();
            container = false;
            clipNode = shape.style.clip;
            clipDepth = 0;
            phase = outline.empty() ? Phase::Walk : Phase::Clip;
            break;
        case Phase::Clip:
            clip();
            break;
        case Phase::ClipOutline:
            clipOutline(many);
            count();
            break;
        case Phase::ClipEdges:
            if (edges(clipShape, clipAt, many)) phase = Phase::ClipOutline;
            count();
            break;
        case Phase::ClipEnd:
            if (!canvas->endFill(many)) break;
            clips.push_back(canvas->fill());
            clipNode = clipFrame.style.clip;
            phase = Phase::Clip;
            break;
        case Phase::Open:
            open();
            break;
        case Phase::Fill:
            if (edges(outline, shape.at, many)) phase = Phase::FillEnd;
            count();
            break;
        case Phase::Stroke:
            if (const bool drawn = stroker->step(many); count(), !drawn) break;
            stroker.reset();
            phase = Phase::StrokeEnd;
            break;
        case Phase::FillEnd:
        case Phase::StrokeEnd:
            if (!canvas->endFill(many)) break;
            if (phase == Phase::FillEnd) {
                paint(fill, shape.style.fillOpacity);
            } else {
                paint(stroke, shape.style.strokeOpacity);
            }
            next();
            break;
        default:
            break;
        }
    }

    const Rope& file;
    Store& store;
    Rope expanded; // the file with its entities' texts, when it has some
    Options options;
    std::function<void()> check;
    std::optional<ChunkSink> sink; // the record's
    Setter::Find find;
    Phase phase = Phase::Xml;
    std::unique_ptr<record::XmlIndexer> xml;
    Rope record;
    std::optional<record::Reader> reader;
    Misses missing;
    uint64_t parts = 0, turns = 0;

    Blocks<Node> nodes;
    std::unordered_map<std::string, uint32_t> ids;
    std::unordered_map<std::string, std::vector<uint8_t>> prefixes;
    std::vector<std::string> scopes;
    std::vector<Climb> climbs;
    std::string sheet;
    Sheets sheets;
    std::unique_ptr<css::Matcher> matcher;
    std::vector<Sheets::Entry> entries;
    std::vector<Declaration> declarations;
    Attributes attributes;
    bool quiet = false;

    uint32_t width = 0, height = 0;
    std::optional<Canvas> canvas;
    std::vector<Frame> frames;
    std::string useWidth, useHeight;

    // The element that's being made ready, a shape or one with children
    Frame shape;
    bool container = false;
    Outline outline;
    std::string pathText;
    std::optional<PathReader> pathReader;
    size_t line = 0;
    uint32_t point = 0;
    Point last;
    Fill fill, stroke;
    Pen pen;
    std::optional<Stroker> stroker;
    double shapeOpacity = 1;
    int turn = 0;

    std::vector<size_t> clips;
    uint32_t clipNode = kNoNode;
    int clipDepth = 0;
    Frame clipFrame;
    Outline clipShape;
    Matrix clipAt;
    bool clipReady = false, clipOdd = false;

    std::unordered_map<uint32_t, Stops> stops;
};

Drawing::Drawing(const Rope& file, Store& store, const Options& options,
                 std::function<void()> check)
    : s_(std::make_unique<State>(file, store, options, std::move(check))) {}
Drawing::~Drawing() = default;

bool Drawing::step(uint64_t bytes, ChunkSink& out) {
    try {
        s_->check();
        s_->step(std::max<uint64_t>(bytes, 1), out);
    } catch (const css::CssError&) {
        throw Fault{"tooMuch", {}};
    } catch (const LimitError& e) {
        // The store's. What it's short of is this drawing's
        if (!std::strcmp(e.id().name, engine_errors::outOfMemory.name)) throw std::bad_alloc();
        throw;
    }
    return s_->phase == State::Phase::Done;
}

uint64_t Drawing::done() const {
    const State& s = *s_;
    if (s.phase < State::Phase::Rows) return 0;
    return uint64_t{s.phase == State::Phase::Done ? s.height : s.canvas->row()} * s.width * 4;
}
uint64_t Drawing::total() const {
    return done() ? uint64_t{s_->width} * s_->height * 4 : 0;
}
uint32_t Drawing::width() const {
    return s_->width;
}
uint32_t Drawing::height() const {
    return s_->height;
}

std::string Drawing::facts() const {
    const State& s = *s_;
    std::string out =
        "\"width\":" + std::to_string(s.width) + ",\"height\":" + std::to_string(s.height);
    std::string list;
    for (size_t i = 0; i < static_cast<size_t>(Missing::Count); ++i)
        if (s.missing[i])
            list += std::string(list.empty() ? "" : ",") + '"' + kMissingNames[i] +
                    "\":" + std::to_string(s.missing[i]);
    if (!list.empty()) out += ",\"missing\":{" + list + "}";
    if (s.canvas->blank()) out += ",\"blank\":true";
    return out;
}

} // namespace bineye::image::svg

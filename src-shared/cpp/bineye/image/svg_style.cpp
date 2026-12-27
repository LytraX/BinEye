#include "image/svg_style.h"

#include <algorithm>
#include <cmath>
#include <iterator>

namespace bineye::image::svg {

const char* const kMissingNames[] = {
    "text", "image",     "html",   "mask",  "filter", "pattern", "marker", "blend",
    "clip", "animation", "script", "style", "colour", "outside", "itself", "damaged",
};
static_assert(std::size(kMissingNames) == static_cast<size_t>(Missing::Count));

namespace {

std::string lower(std::string_view s) {
    std::string o(s);
    for (char& c : o)
        if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + 32);
    return o;
}

// ---- colours --------------------------------------------------------------------------------

// CSS Color 4, 6.1, in the order of their names
struct Named {
    const char* name;
    uint32_t rgb;
};
constexpr Named kNames[] = {
    {"aliceblue", 0xF0F8FF},
    {"antiquewhite", 0xFAEBD7},
    {"aqua", 0x00FFFF},
    {"aquamarine", 0x7FFFD4},
    {"azure", 0xF0FFFF},
    {"beige", 0xF5F5DC},
    {"bisque", 0xFFE4C4},
    {"black", 0x000000},
    {"blanchedalmond", 0xFFEBCD},
    {"blue", 0x0000FF},
    {"blueviolet", 0x8A2BE2},
    {"brown", 0xA52A2A},
    {"burlywood", 0xDEB887},
    {"cadetblue", 0x5F9EA0},
    {"chartreuse", 0x7FFF00},
    {"chocolate", 0xD2691E},
    {"coral", 0xFF7F50},
    {"cornflowerblue", 0x6495ED},
    {"cornsilk", 0xFFF8DC},
    {"crimson", 0xDC143C},
    {"cyan", 0x00FFFF},
    {"darkblue", 0x00008B},
    {"darkcyan", 0x008B8B},
    {"darkgoldenrod", 0xB8860B},
    {"darkgray", 0xA9A9A9},
    {"darkgreen", 0x006400},
    {"darkgrey", 0xA9A9A9},
    {"darkkhaki", 0xBDB76B},
    {"darkmagenta", 0x8B008B},
    {"darkolivegreen", 0x556B2F},
    {"darkorange", 0xFF8C00},
    {"darkorchid", 0x9932CC},
    {"darkred", 0x8B0000},
    {"darksalmon", 0xE9967A},
    {"darkseagreen", 0x8FBC8F},
    {"darkslateblue", 0x483D8B},
    {"darkslategray", 0x2F4F4F},
    {"darkslategrey", 0x2F4F4F},
    {"darkturquoise", 0x00CED1},
    {"darkviolet", 0x9400D3},
    {"deeppink", 0xFF1493},
    {"deepskyblue", 0x00BFFF},
    {"dimgray", 0x696969},
    {"dimgrey", 0x696969},
    {"dodgerblue", 0x1E90FF},
    {"firebrick", 0xB22222},
    {"floralwhite", 0xFFFAF0},
    {"forestgreen", 0x228B22},
    {"fuchsia", 0xFF00FF},
    {"gainsboro", 0xDCDCDC},
    {"ghostwhite", 0xF8F8FF},
    {"gold", 0xFFD700},
    {"goldenrod", 0xDAA520},
    {"gray", 0x808080},
    {"green", 0x008000},
    {"greenyellow", 0xADFF2F},
    {"grey", 0x808080},
    {"honeydew", 0xF0FFF0},
    {"hotpink", 0xFF69B4},
    {"indianred", 0xCD5C5C},
    {"indigo", 0x4B0082},
    {"ivory", 0xFFFFF0},
    {"khaki", 0xF0E68C},
    {"lavender", 0xE6E6FA},
    {"lavenderblush", 0xFFF0F5},
    {"lawngreen", 0x7CFC00},
    {"lemonchiffon", 0xFFFACD},
    {"lightblue", 0xADD8E6},
    {"lightcoral", 0xF08080},
    {"lightcyan", 0xE0FFFF},
    {"lightgoldenrodyellow", 0xFAFAD2},
    {"lightgray", 0xD3D3D3},
    {"lightgreen", 0x90EE90},
    {"lightgrey", 0xD3D3D3},
    {"lightpink", 0xFFB6C1},
    {"lightsalmon", 0xFFA07A},
    {"lightseagreen", 0x20B2AA},
    {"lightskyblue", 0x87CEFA},
    {"lightslategray", 0x778899},
    {"lightslategrey", 0x778899},
    {"lightsteelblue", 0xB0C4DE},
    {"lightyellow", 0xFFFFE0},
    {"lime", 0x00FF00},
    {"limegreen", 0x32CD32},
    {"linen", 0xFAF0E6},
    {"magenta", 0xFF00FF},
    {"maroon", 0x800000},
    {"mediumaquamarine", 0x66CDAA},
    {"mediumblue", 0x0000CD},
    {"mediumorchid", 0xBA55D3},
    {"mediumpurple", 0x9370DB},
    {"mediumseagreen", 0x3CB371},
    {"mediumslateblue", 0x7B68EE},
    {"mediumspringgreen", 0x00FA9A},
    {"mediumturquoise", 0x48D1CC},
    {"mediumvioletred", 0xC71585},
    {"midnightblue", 0x191970},
    {"mintcream", 0xF5FFFA},
    {"mistyrose", 0xFFE4E1},
    {"moccasin", 0xFFE4B5},
    {"navajowhite", 0xFFDEAD},
    {"navy", 0x000080},
    {"oldlace", 0xFDF5E6},
    {"olive", 0x808000},
    {"olivedrab", 0x6B8E23},
    {"orange", 0xFFA500},
    {"orangered", 0xFF4500},
    {"orchid", 0xDA70D6},
    {"palegoldenrod", 0xEEE8AA},
    {"palegreen", 0x98FB98},
    {"paleturquoise", 0xAFEEEE},
    {"palevioletred", 0xDB7093},
    {"papayawhip", 0xFFEFD5},
    {"peachpuff", 0xFFDAB9},
    {"peru", 0xCD853F},
    {"pink", 0xFFC0CB},
    {"plum", 0xDDA0DD},
    {"powderblue", 0xB0E0E6},
    {"purple", 0x800080},
    {"rebeccapurple", 0x663399},
    {"red", 0xFF0000},
    {"rosybrown", 0xBC8F8F},
    {"royalblue", 0x4169E1},
    {"saddlebrown", 0x8B4513},
    {"salmon", 0xFA8072},
    {"sandybrown", 0xF4A460},
    {"seagreen", 0x2E8B57},
    {"seashell", 0xFFF5EE},
    {"sienna", 0xA0522D},
    {"silver", 0xC0C0C0},
    {"skyblue", 0x87CEEB},
    {"slateblue", 0x6A5ACD},
    {"slategray", 0x708090},
    {"slategrey", 0x708090},
    {"snow", 0xFFFAFA},
    {"springgreen", 0x00FF7F},
    {"steelblue", 0x4682B4},
    {"tan", 0xD2B48C},
    {"teal", 0x008080},
    {"thistle", 0xD8BFD8},
    {"tomato", 0xFF6347},
    {"turquoise", 0x40E0D0},
    {"violet", 0xEE82EE},
    {"wheat", 0xF5DEB3},
    {"white", 0xFFFFFF},
    {"whitesmoke", 0xF5F5F5},
    {"yellow", 0xFFFF00},
    {"yellowgreen", 0x9ACD32},
};

int hex(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    c = static_cast<char>(c | 32);
    return c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
}

bool hexColour(std::string_view s, Colour& out) {
    int d[8] = {};
    if (s.size() != 3 && s.size() != 4 && s.size() != 6 && s.size() != 8) return false;
    for (size_t i = 0; i < s.size(); ++i)
        if ((d[i] = hex(s[i])) < 0) return false;
    uint8_t v[4] = {0, 0, 0, 255};
    const size_t each = s.size() > 4 ? 2 : 1;
    for (size_t i = 0; i < s.size() / each; ++i)
        v[i] = static_cast<uint8_t>(d[i * each] * 16 + d[i * each + each - 1]);
    out = {v[0], v[1], v[2], v[3]};
    return true;
}

uint8_t channel(double of255) {
    return static_cast<uint8_t>(std::floor(std::clamp(of255, 0.0, 255.0) + 0.5));
}

// rgb() and hsl() with their arguments, commas or not
bool functionColour(std::string_view s, Colour& out) {
    const size_t open = s.find('(');
    if (open == s.npos || s.back() != ')') return false;
    const auto name = s.substr(0, open);
    const bool hsl = name == "hsl" || name == "hsla";
    if (!hsl && name != "rgb" && name != "rgba") return false;
    Scan in(s.substr(open + 1, s.size() - open - 2));
    double v[4] = {0, 0, 0, 1};
    size_t n = 0;
    for (in.spaces(); !in.done(); ++n) {
        if (n == 4 || !in.number(v[n])) return false;
        if (hsl && !n) {
            const auto rest = in.rest();
            for (const std::string_view u : {"deg", "turn"}) {
                if (!rest.starts_with(u)) continue;
                for (size_t i = 0; i < u.size(); ++i) in.skip();
                if (u == "turn") v[0] *= 360;
            }
        } else if (in.peek() == '%') {
            in.skip();
            v[n] *= n == 3 ? 0.01 : hsl ? 1 : 2.55;
        }
        in.separator();
        if (n == 2 && in.peek() == '/') in.skip(), in.spaces();
    }
    if (n < 3) return false;
    const uint8_t a = channel(v[3] * 255);
    if (!hsl) {
        out = {channel(v[0]), channel(v[1]), channel(v[2]), a};
        return true;
    }
    double turn = std::fmod(v[0], 360.0);
    if (turn < 0) turn += 360;
    const double sat = std::clamp(v[1] / 100, 0.0, 1.0), light = std::clamp(v[2] / 100, 0.0, 1.0);
    const double wide = sat * std::min(light, 1 - light);
    const auto at = [&](double k) {
        k = std::fmod(k + turn / 30, 12.0);
        return channel(255 * (light - wide * std::max(-1.0, std::min({k - 3, 9 - k, 1.0}))));
    };
    out = {at(0), at(8), at(4), a};
    return true;
}

// ---- properties -----------------------------------------------------------------------------

enum Property : uint8_t {
    kClipPath,
    kClipRule,
    kColour,
    kDisplay,
    kFill,
    kFillOpacity,
    kFillRule,
    kFilter,
    kFontSize,
    kMarker,
    kMask,
    kBlend,
    kOpacity,
    kOverflow,
    kPaintOrder,
    kStopColour,
    kStopOpacity,
    kStroke,
    kDashes,
    kDashOffset,
    kCap,
    kJoin,
    kMiter,
    kStrokeOpacity,
    kStrokeWidth,
    kTransform,
    kVectorEffect,
    kVisibility,
    kAnimation,
    kGround,
    kGroundColour,
    kGroundImage,
    kInterpolation,
    kOrigin,
    // The attributes of Attr that CSS sets too, from here on
    kGeometry,
};
struct PropertyName {
    std::string_view name;
    uint8_t property;
    bool attribute; // it's one too
};
constexpr PropertyName kProperties[] = {
    {"animation", kAnimation, false},
    {"animation-name", kAnimation, false},
    {"background", kGround, false},
    {"background-color", kGroundColour, false},
    {"background-image", kGroundImage, false},
    {"clip-path", kClipPath, true},
    {"clip-rule", kClipRule, true},
    {"color", kColour, true},
    {"color-interpolation", kInterpolation, true},
    {"cx", kGeometry + static_cast<int>(Attr::Cx), false},
    {"cy", kGeometry + static_cast<int>(Attr::Cy), false},
    {"display", kDisplay, true},
    {"fill", kFill, true},
    {"fill-opacity", kFillOpacity, true},
    {"fill-rule", kFillRule, true},
    {"filter", kFilter, true},
    {"font-size", kFontSize, true},
    {"height", kGeometry + static_cast<int>(Attr::Height), false},
    {"marker", kMarker, false},
    {"marker-end", kMarker, true},
    {"marker-mid", kMarker, true},
    {"marker-start", kMarker, true},
    {"mask", kMask, true},
    {"mask-image", kMask, false},
    {"mix-blend-mode", kBlend, true},
    {"opacity", kOpacity, true},
    {"overflow", kOverflow, true},
    {"paint-order", kPaintOrder, true},
    {"r", kGeometry + static_cast<int>(Attr::R), false},
    {"rx", kGeometry + static_cast<int>(Attr::Rx), false},
    {"ry", kGeometry + static_cast<int>(Attr::Ry), false},
    {"stop-color", kStopColour, true},
    {"stop-opacity", kStopOpacity, true},
    {"stroke", kStroke, true},
    {"stroke-dasharray", kDashes, true},
    {"stroke-dashoffset", kDashOffset, true},
    {"stroke-linecap", kCap, true},
    {"stroke-linejoin", kJoin, true},
    {"stroke-miterlimit", kMiter, true},
    {"stroke-opacity", kStrokeOpacity, true},
    {"stroke-width", kStrokeWidth, true},
    {"transform", kTransform, true},
    {"transform-origin", kOrigin, true},
    {"vector-effect", kVectorEffect, true},
    {"visibility", kVisibility, true},
    {"width", kGeometry + static_cast<int>(Attr::Width), false},
    {"x", kGeometry + static_cast<int>(Attr::X), false},
    {"y", kGeometry + static_cast<int>(Attr::Y), false},
};
const PropertyName* property(std::string_view name) {
    const auto* p =
        std::lower_bound(std::begin(kProperties), std::end(kProperties), name,
                         [](const PropertyName& a, std::string_view b) { return a.name < b; });
    return p != std::end(kProperties) && p->name == name ? p : nullptr;
}

constexpr std::pair<std::string_view, Attr> kAttributes[] = {
    {"class", Attr::Class},
    {"clipPathUnits", Attr::ClipUnits},
    {"cx", Attr::Cx},
    {"cy", Attr::Cy},
    {"d", Attr::Path},
    {"fr", Attr::Fr},
    {"fx", Attr::Fx},
    {"fy", Attr::Fy},
    {"gradientTransform", Attr::GradientTransform},
    {"gradientUnits", Attr::GradientUnits},
    {"height", Attr::Height},
    {"href", Attr::Href},
    {"id", Attr::Id},
    {"offset", Attr::Offset},
    {"points", Attr::Points},
    {"preserveAspectRatio", Attr::Aspect},
    {"r", Attr::R},
    {"requiredExtensions", Attr::Extensions},
    {"rx", Attr::Rx},
    {"ry", Attr::Ry},
    {"spreadMethod", Attr::Spread},
    {"style", Attr::Style},
    {"systemLanguage", Attr::Language},
    {"viewBox", Attr::ViewBox},
    {"width", Attr::Width},
    {"x", Attr::X},
    {"x1", Attr::X1},
    {"x2", Attr::X2},
    {"y", Attr::Y},
    {"y1", Attr::Y1},
    {"y2", Attr::Y2},
};

// Where a `"` or a `'` that opens at i closes; a string that doesn't goes to the end
size_t pastString(std::string_view s, size_t i) {
    const char q = s[i++];
    while (i < s.size() && s[i] != q) i += s[i] == '\\' ? 2 : 1;
    return std::min(i + 1, s.size());
}

// The next of `ends` in s from i on that's in no string and no brackets
size_t findOutside(std::string_view s, size_t i, std::string_view ends) {
    int depth = 0;
    while (i < s.size()) {
        const char c = s[i];
        if (c == '"' || c == '\'') {
            i = pastString(s, i);
            continue;
        }
        if (!depth && ends.find(c) != ends.npos) return i;
        if (c == '(' || c == '[') ++depth;
        if ((c == ')' || c == ']') && depth) --depth;
        i += c == '\\' ? 2 : 1;
    }
    return s.size();
}

std::string withoutComments(std::string_view s) {
    std::string out;
    out.reserve(s.size());
    for (size_t i = 0; i < s.size();) {
        if (s[i] == '"' || s[i] == '\'') {
            const size_t e = pastString(s, i);
            out.append(s.substr(i, e - i));
            i = e;
        } else if (s.compare(i, 2, "/*") == 0) {
            const size_t e = s.find("*/", i + 2);
            out += ' ';
            i = e == s.npos ? s.size() : e + 2;
        } else {
            out += s[i++];
        }
    }
    return out;
}

// CSS Transforms 1, 11: `transform` in a style sheet or a `style`, which has units and commas
bool cssTransform(std::string_view text, double font, Matrix& out) {
    out = {};
    for (text = trimmed(text); !text.empty();) {
        const size_t open = text.find('('), close = text.find(')');
        if (open == text.npos || close == text.npos || close < open) return false;
        const std::string name = lower(text.substr(0, open));
        std::string_view args[6];
        size_t n = 0;
        for (size_t at = open + 1; at <= close; ++n) {
            const size_t e = std::min(text.find(',', at), close);
            if (n == 6) return false;
            args[n] = trimmed(text.substr(at, e - at));
            at = e + 1;
        }
        text = trimmed(text.substr(close + 1));
        const auto length = [&](size_t i, double& v) {
            Length l;
            // Without a unit only 0 is one
            if (!readLength(args[i], l) || l.unit == Length::Unit::Percent) return false;
            const char last = args[i].back();
            if (l.v != 0 && ((last >= '0' && last <= '9') || last == '.')) return false;
            v = l.in(0, font);
            return true;
        };
        const auto number = [&](size_t i, double& v, bool percent) {
            Scan in(args[i]);
            if (!in.number(v)) return false;
            if (percent && in.peek() == '%') in.skip(), v /= 100;
            return in.done();
        };
        const auto angle = [&](size_t i, double& v) {
            Scan in(args[i]);
            if (!in.number(v)) return false;
            const std::string unit = lower(in.rest());
            if (unit == "grad") v *= 0.9;
            if (unit == "turn") v *= 360;
            if (unit == "rad") v *= 57.295779513082320877;
            return unit == "deg" || unit == "grad" || unit == "turn" || unit == "rad" ||
                   (unit.empty() && v == 0);
        };
        double v[6] = {};
        Matrix m;
        if (name == "translate" && n < 3) {
            if (!length(0, v[0]) || (n == 2 && !length(1, v[1]))) return false;
            m = moved(v[0], v[1]);
        } else if ((name == "translatex" || name == "translatey") && n == 1) {
            if (!length(0, v[0])) return false;
            m = name.back() == 'x' ? moved(v[0], 0) : moved(0, v[0]);
        } else if (name == "scale" && n < 3) {
            if (!number(0, v[0], true) || (n == 2 && !number(1, v[1], true))) return false;
            m = scaled(v[0], v[n - 1]);
        } else if ((name == "scalex" || name == "scaley") && n == 1) {
            if (!number(0, v[0], true)) return false;
            m = name.back() == 'x' ? scaled(v[0], 1) : scaled(1, v[0]);
        } else if ((name == "rotate" || name == "rotatez") && n == 1) {
            if (!angle(0, v[0])) return false;
            m = turned(v[0]);
        } else if (name == "skew" && n < 3) {
            if (!angle(0, v[0]) || (n == 2 && !angle(1, v[1]))) return false;
            m = slanted(v[0], v[1]);
        } else if ((name == "skewx" || name == "skewy") && n == 1) {
            if (!angle(0, v[0])) return false;
            m = name.back() == 'x' ? slanted(v[0], 0) : slanted(0, v[0]);
        } else if (name == "matrix" && n == 6) {
            for (size_t i = 0; i < 6; ++i)
                if (!number(i, v[i], false)) return false;
            m = {v[0], v[1], v[2], v[3], v[4], v[5]};
        } else {
            return false;
        }
        out = out * m;
    }
    return out.finite();
}
} // namespace

double Length::in(double whole, double font) const {
    switch (unit) {
    case Unit::Percent:
        return v / 100 * whole;
    case Unit::Em:
        return v * font;
    case Unit::Ex:
        return v * font / 2;
    default:
        return v;
    }
}

bool readLength(std::string_view text, Length& out) {
    Scan in(trimmed(text));
    Length l;
    if (!in.number(l.v)) return false;
    const std::string unit = lower(in.rest());
    constexpr std::pair<const char*, double> kUnits[] = {
        {"", 1},           {"px", 1},         {"pt", 4.0 / 3},   {"pc", 16},  {"in", 96},
        {"cm", 96 / 2.54}, {"mm", 96 / 25.4}, {"q", 96 / 101.6}, {"rem", 16},
    };
    for (const auto& [name, pixels] : kUnits) {
        if (unit != name) continue;
        l.v *= pixels;
        out = l;
        return true;
    }
    if (unit == "%") {
        l.unit = Length::Unit::Percent;
    } else if (unit == "em") {
        l.unit = Length::Unit::Em;
    } else if (unit == "ex" || unit == "ch") {
        l.unit = Length::Unit::Ex;
    } else {
        return false;
    }
    out = l;
    return true;
}

bool otherLength(std::string_view text) {
    const auto s = trimmed(text);
    Scan in(s);
    double v = 0;
    if (!in.number(v)) return s.ends_with(')');
    const auto unit = in.rest();
    return !unit.empty() && lower(unit.substr(0, 1)) >= "a" && lower(unit.substr(0, 1)) <= "z";
}

bool readPart(std::string_view text, double& out) {
    Scan in(trimmed(text));
    double v = 0;
    if (!in.number(v)) return false;
    if (in.peek() == '%') in.skip(), v /= 100;
    if (!in.done()) return false;
    out = std::clamp(v, 0.0, 1.0);
    return true;
}

ColourRead readColour(std::string_view text, Colour& out) {
    const std::string s = lower(trimmed(text));
    if (s.empty()) return ColourRead::No;
    if (s == "currentcolor") return ColourRead::Current;
    if (s == "transparent") {
        out = {0, 0, 0, 0};
        return ColourRead::Yes;
    }
    if (s[0] == '#')
        return hexColour(std::string_view(s).substr(1), out) ? ColourRead::Yes : ColourRead::No;
    const auto* n =
        std::lower_bound(std::begin(kNames), std::end(kNames), s,
                         [](const Named& a, const std::string& b) { return a.name < b; });
    if (n != std::end(kNames) && s == n->name) {
        out = {static_cast<uint8_t>(n->rgb >> 16), static_cast<uint8_t>(n->rgb >> 8),
               static_cast<uint8_t>(n->rgb), 255};
        return ColourRead::Yes;
    }
    return functionColour(s, out) ? ColourRead::Yes : ColourRead::No;
}

Style Style::inherited() const {
    static const Style kFirst;
    Style s = *this;
    s.opacity = s.stopOpacity = 1;
    s.clip = kNoNode;
    s.display = true;
    s.fixedStroke = s.overflow = false;
    s.stop = kFirst.stop;
    s.transform = {};
    s.ground = kFirst.ground;
    s.otherGround = false;
    return s;
}

bool attributeNamed(std::string_view name, Attr& out) {
    const auto* p = std::lower_bound(std::begin(kAttributes), std::end(kAttributes), name,
                                     [](const auto& a, std::string_view b) { return a.first < b; });
    if (p == std::end(kAttributes) || p->first != name) return false;
    out = p->second;
    return true;
}

// ---- setting --------------------------------------------------------------------------------

bool Setter::attribute(std::string_view name, std::string_view value) {
    const PropertyName* p = property(name);
    if (!p || !p->attribute) return false;
    set(p->property, value, true);
    return true;
}

// url(#id) at the front of a value, taken off it; kNoNode when it names nothing here
uint32_t Setter::reference(std::string_view& value) {
    const size_t close = findOutside(value, 4, ")");
    auto to = trimmed(value.substr(4, close - 4));
    value = close < value.size() ? trimmed(value.substr(close + 1)) : std::string_view{};
    if (to.size() > 1 && (to[0] == '"' || to[0] == '\'')) to = trimmed(to.substr(1, to.size() - 2));
    if (!to.starts_with('#')) {
        missing_.add(Missing::Outside);
        return kNoNode;
    }
    return find_(to.substr(1));
}

bool Setter::ink(std::string_view value, Ink& out) {
    Ink ink;
    if (lower(value.substr(0, 4)) == "url(") {
        ink.server = reference(value);
        if (value.empty()) {
            out = ink;
            return true;
        }
    }
    if (lower(value) != "none") {
        switch (readColour(value, ink.colour)) {
        case ColourRead::Yes:
            ink.kind = Ink::Kind::Plain;
            break;
        case ColourRead::Current:
            ink.kind = Ink::Kind::Current;
            break;
        case ColourRead::No:
            missing_.add(Missing::Colour);
            return false;
        }
    }
    out = ink;
    return true;
}

// `background`, or its colour alone
void Setter::ground(std::string_view value, bool only) {
    s_.ground = {};
    if (!only) s_.otherGround = false;
    while (!value.empty()) {
        const size_t e = only ? value.size() : findOutside(value, 0, " \t\r\n\f,");
        const std::string one = lower(value.substr(0, e));
        value = trimmed(value.substr(std::min(e + 1, value.size())));
        Colour c;
        const auto r = readColour(one, c);
        if (r == ColourRead::No) {
            s_.otherGround |= one != "none";
        } else {
            s_.ground.kind = r == ColourRead::Yes ? Ink::Kind::Plain : Ink::Kind::Current;
            s_.ground.colour = c;
        }
    }
}

// A value that isn't followed. What no browser reads either is no loss
void Setter::unread(std::string_view value) {
    if (otherLength(value)) missing_.add(Missing::Style);
}

bool Setter::dashes(std::string_view value) {
    if (value == "none") {
        s_.dashes = nullptr;
        return true;
    }
    auto list = std::make_shared<std::vector<Length>>();
    double sum = 0;
    while (!value.empty()) {
        const size_t e = findOutside(value, 0, " ,\t\r\n\f");
        Length l;
        if (!readLength(value.substr(0, e), l)) {
            unread(value.substr(0, e));
            return false;
        }
        if (l.v < 0) return false;
        sum += l.v;
        list->push_back(l);
        value = trimmed(value.substr(e));
        if (value.starts_with(',')) value = trimmed(value.substr(1));
    }
    s_.dashes = sum > 0 ? std::move(list) : nullptr;
    return true;
}

void Setter::set(uint8_t property, std::string_view value, bool written) {
    const std::string_view own = trimmed(value);
    // CSS's own words can have capitals; an id can't change its
    const std::string low = lower(own);
    value = low;
    static const Style kFirst;
    Style plain;
    // From the parent, or as at first, whatever the property
    const Style* from = nullptr;
    if (value == "inherit") from = &parent_;
    if (value == "initial") from = &kFirst;
    if (value == "unset" || value == "revert" || value == "revert-layer")
        plain = parent_.inherited(), from = &plain;
    if (value.find("var(") != value.npos) {
        missing_.add(Missing::Style);
        return;
    }
    const auto length = [&](Length& to, const Length& same, bool negative) {
        Length l;
        if (from) {
            to = same;
        } else if (!readLength(value, l)) {
            unread(value);
        } else if (negative || l.v >= 0) {
            to = l;
        }
    };
    const auto part = [&](double& to, double same) {
        if (from) {
            to = same;
        } else if (!readPart(value, to)) {
            unread(value);
        }
    };
    const auto rule = [&](bool& to, bool same) {
        if (from) {
            to = same;
        } else if (value == "evenodd" || value == "nonzero") {
            to = value == "evenodd";
        }
    };
    const auto named = [&](Missing m) {
        if (!from && value != "none" && value != "normal" && !value.empty()) missing_.add(m);
    };
    switch (property) {
    case kFill:
        from ? void(s_.fill = from->fill) : void(ink(own, s_.fill));
        break;
    case kStroke:
        from ? void(s_.stroke = from->stroke) : void(ink(own, s_.stroke));
        break;
    case kStopColour:
        from ? void(s_.stop = from->stop) : void(ink(own, s_.stop));
        break;
    case kColour: {
        Colour c;
        if (from) {
            s_.colour = from->colour;
        } else if (const auto r = readColour(value, c); r == ColourRead::Yes) {
            s_.colour = c;
        } else if (r == ColourRead::No) {
            missing_.add(Missing::Colour);
        }
        break;
    }
    case kFillOpacity:
        part(s_.fillOpacity, from ? from->fillOpacity : 1);
        break;
    case kStrokeOpacity:
        part(s_.strokeOpacity, from ? from->strokeOpacity : 1);
        break;
    case kStopOpacity:
        part(s_.stopOpacity, from ? from->stopOpacity : 1);
        break;
    case kOpacity:
        part(s_.opacity, from ? from->opacity : 1);
        break;
    case kFillRule:
        rule(s_.evenOdd, from && from->evenOdd);
        break;
    case kClipRule:
        rule(s_.clipEvenOdd, from && from->clipEvenOdd);
        break;
    case kStrokeWidth:
        length(s_.width, from ? from->width : Length{}, false);
        break;
    case kDashOffset:
        length(s_.dashOffset, from ? from->dashOffset : Length{}, true);
        break;
    case kDashes:
        from ? void(s_.dashes = from->dashes) : void(dashes(value));
        break;
    case kFontSize: {
        constexpr std::pair<std::string_view, double> kSizes[] = {
            {"xx-small", 9}, {"x-small", 10}, {"small", 13},    {"medium", 16},
            {"large", 18},   {"x-large", 24}, {"xx-large", 32}, {"xxx-large", 48},
        };
        Length l;
        if (from) {
            s_.fontSize = from->fontSize;
        } else if (value == "larger" || value == "smaller") {
            s_.fontSize = value == "larger" ? parent_.fontSize * 1.2 : parent_.fontSize / 1.2;
        } else if (const auto* k = std::find_if(std::begin(kSizes), std::end(kSizes),
                                                [&](const auto& n) { return n.first == value; });
                   k != std::end(kSizes)) {
            s_.fontSize = k->second;
        } else if (!readLength(value, l)) {
            unread(value);
        } else if (l.v >= 0) {
            s_.fontSize = l.in(parent_.fontSize, parent_.fontSize);
        }
        break;
    }
    case kCap:
        if (from) s_.cap = from->cap;
        if (value == "butt") s_.cap = Cap::Butt;
        if (value == "round") s_.cap = Cap::Round;
        if (value == "square") s_.cap = Cap::Square;
        break;
    case kJoin:
        if (from) s_.join = from->join;
        if (value == "miter" || value == "miter-clip" || value == "arcs") s_.join = Join::Miter;
        if (value == "round") s_.join = Join::Round;
        if (value == "bevel") s_.join = Join::Bevel;
        break;
    case kMiter: {
        double v = 0;
        Scan in(value);
        if (from) {
            s_.miter = from->miter;
        } else if (!in.number(v) || !in.done()) {
            unread(value);
        } else if (v >= 1) {
            s_.miter = v;
        }
        break;
    }
    case kVisibility:
        if (from) s_.visible = from->visible;
        if (value == "visible") s_.visible = true;
        if (value == "hidden" || value == "collapse") s_.visible = false;
        break;
    case kDisplay:
        s_.display = from ? from->display : value != "none";
        break;
    case kPaintOrder:
        s_.strokeFirst =
            from ? from->strokeFirst
                 : value.starts_with("stroke") || (value.starts_with("markers") &&
                                                   trimmed(value.substr(7)).starts_with("stroke"));
        break;
    case kVectorEffect:
        s_.fixedStroke = from ? from->fixedStroke : value == "non-scaling-stroke";
        break;
    case kOverflow:
        s_.overflow = from ? from->overflow : value == "visible" || value == "auto";
        break;
    case kTransform:
        if (from) {
            s_.transform = from->transform;
        } else if (Matrix m; value == "none" || (written ? readTransform(own, m)
                                                         : cssTransform(own, s_.fontSize, m))) {
            s_.transform = m;
        } else {
            missing_.add(written ? Missing::Damaged : Missing::Style);
        }
        break;
    case kOrigin:
        if (!value.empty()) missing_.add(Missing::Style);
        break;
    case kInterpolation:
        if (from) s_.linearLight = from->linearLight;
        if (value == "srgb" || value == "auto") s_.linearLight = false;
        if (value == "linearrgb") s_.linearLight = true;
        break;
    case kGround:
    case kGroundColour:
        from ? void(s_.ground = from->ground) : ground(value, property == kGroundColour);
        break;
    case kGroundImage:
        s_.otherGround = from ? from->otherGround : value != "none";
        break;
    case kClipPath:
        if (from) {
            s_.clip = from->clip;
        } else if (value.starts_with("url(")) {
            value = own;
            s_.clip = reference(value);
        } else {
            s_.clip = kNoNode;
            named(Missing::Clip);
        }
        break;
    case kMarker:
        s_.marker = from ? from->marker : value != "none" && !value.empty();
        break;
    case kMask:
        named(Missing::Mask);
        break;
    case kFilter:
        named(Missing::Filter);
        break;
    case kBlend:
        named(Missing::Blend);
        break;
    case kAnimation:
        named(Missing::Animation);
        break;
    default: {
        if (from || value == "auto") break;
        const auto which = static_cast<Attr>(property - kGeometry);
        const bool place =
            which == Attr::X || which == Attr::Y || which == Attr::Cx || which == Attr::Cy;
        Length l;
        const bool known = readLength(value, l);
        if (root || (known && (place || l.v >= 0))) {
            attributes_.set(which, std::string(value));
        } else if (!known) {
            unread(value);
        }
    }
    }
}

// ---- style sheets ---------------------------------------------------------------------------

void readDeclarations(std::string_view text, std::vector<Declaration>& out, Misses& missing) {
    const std::string clean = withoutComments(text);
    const std::string_view s = clean;
    for (size_t i = 0; i < s.size();) {
        const size_t end = findOutside(s, i, ";");
        const auto one = s.substr(i, end - i);
        i = end + 1;
        const size_t colon = one.find(':');
        if (colon == one.npos) continue;
        const std::string name = lower(trimmed(one.substr(0, colon)));
        auto value = trimmed(one.substr(colon + 1));
        const PropertyName* p = property(name);
        if (!p) {
            // Another of the ways to place or turn an element
            for (const std::string_view other :
                 {"rotate", "scale", "translate", "transform-box", "d", "zoom", "offset-path"})
                if (name == other) missing.add(Missing::Style);
            continue;
        }
        bool important = false;
        if (const size_t mark = value.rfind('!');
            mark != value.npos && lower(trimmed(value.substr(mark + 1))) == "important") {
            important = true;
            value = trimmed(value.substr(0, mark));
        }
        out.push_back({p->property, important, std::string(value)});
    }
}

bool shows(std::string_view query, bool& known) {
    std::string q;
    for (const char c : lower(query))
        if (!space(c)) q += c;
    known = true;
    if (q.empty()) return true;
    for (std::string_view rest = q; !rest.empty();) {
        auto one = rest.substr(0, findOutside(rest, 0, ","));
        rest = rest.substr(std::min(one.size() + 1, rest.size()));
        const bool against = one.starts_with("not");
        if (against) one = one.substr(3);
        if (one.starts_with("only")) one = one.substr(4);
        bool all = true, sure = true;
        while (!one.empty()) {
            const auto part = one.substr(0, one.find("and("));
            one = one.substr(std::min(part.size() + 3, one.size()));
            bool is = false, isnt = false;
            for (const std::string_view w : {"all", "screen", "(prefers-color-scheme:light)",
                                             "(prefers-reduced-motion:no-preference)"})
                is |= part == w;
            for (const std::string_view w : {"print", "speech", "(prefers-color-scheme:dark)",
                                             "(prefers-reduced-motion:reduce)"})
                isnt |= part == w;
            if (isnt) all = false;
            if (!is && !isnt) sure = false;
        }
        // One part that isn't so is enough
        if (all && !sure) {
            known = false;
        } else if (all != against) {
            return known = true;
        }
    }
    return false;
}

const std::vector<Sheets::Entry>* Sheets::find(const std::string& key) const {
    const auto f = byKey_.find(key);
    return f == byKey_.end() ? nullptr : &f->second;
}

void Sheets::read(std::string_view selector, std::string_view block, Misses& missing) {
    if (block.find('{') != block.npos) {
        missing.add(Missing::Style); // a rule in a rule
        return;
    }
    Rule rule;
    try {
        rule.selectors = css::parse(selector, true);
    } catch (const css::CssError&) {
        missing.add(Missing::Style);
        return;
    }
    readDeclarations(block, rule.declarations, missing);
    if (rule.declarations.empty()) return;
    const auto weights = css::weigh(*rule.selectors);
    for (size_t i = 0; i < weights.size(); ++i) {
        const auto& w = weights[i];
        if (w.compounds > 64) {
            missing.add(Missing::Style);
            continue;
        }
        const std::string key = w.kind ? w.kind + w.name : std::string();
        byKey_[key].push_back(
            {static_cast<uint32_t>(rules_.size()), static_cast<uint32_t>(i), w.specificity});
    }
    rules_.push_back(std::move(rule));
}

bool Sheets::step(size_t rules, Misses& missing) {
    for (; text_ < texts_.size(); ++text_, pos_ = 0) {
        std::string& own = texts_[text_];
        if (!pos_) own = withoutComments(own);
        const std::string_view s = own;
        for (; rules; --rules) {
            pos_ = std::min(pos_, s.size()); // past the end after a rule that has none
            while (pos_ < s.size() && (space(s[pos_]) || s[pos_] == '}')) ++pos_;
            for (const std::string_view mark : {"<!--", "-->"})
                if (s.substr(pos_).starts_with(mark)) pos_ += mark.size();
            while (pos_ < s.size() && space(s[pos_])) ++pos_;
            if (pos_ >= s.size()) break;
            const bool at = s[pos_] == '@';
            const size_t head = findOutside(s, pos_, at ? ";{" : "{");
            const auto before = trimmed(s.substr(pos_, head - pos_));
            if (head >= s.size() || s[head] == ';') {
                pos_ = head + 1;
                if (before.starts_with("@import")) missing.add(Missing::Outside);
                continue;
            }
            const auto close = [&] {
                size_t i = head + 1;
                for (int depth = 1; i < s.size(); ++i) {
                    i = findOutside(s, i, "{}");
                    if (i >= s.size()) break;
                    depth += s[i] == '{' ? 1 : -1;
                    if (!depth) break;
                }
                return std::min(i, s.size());
            };
            if (!at) {
                const size_t end = close();
                read(before, s.substr(head + 1, end - head - 1), missing);
                pos_ = end + 1;
                continue;
            }
            const std::string name = lower(before);
            bool known = false;
            // Its rules are read as if it weren't there
            if (name.starts_with("@media") && shows(std::string_view(name).substr(6), known)) {
                pos_ = head + 1;
                continue;
            }
            if (name.starts_with("@keyframes") || name.starts_with("@-webkit-keyframes")) {
                missing.add(Missing::Animation);
            } else if (!known && !name.starts_with("@font-face")) {
                missing.add(Missing::Style);
            }
            pos_ = close() + 1;
        }
        if (!rules) return false;
    }
    return true;
}

} // namespace bineye::image::svg

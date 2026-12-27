#pragma once
// How an SVG's element looks: its properties, from its attributes, the style sheets and its
// `style`, in the order CSS gives them (CSS Cascading 4; SVG 1.1, 6.4). A value that can't be read
// leaves the one before it, as in CSS.
#include "image/svg_canvas.h"
#include "record/css_select.h"

#include <array>
#include <functional>
#include <memory>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace bineye::image::svg {

// What a drawing has and this one shows nothing of. The names are the page's keys
enum class Missing : uint8_t {
    Text,
    Image,
    Html,
    Mask,
    Filter,
    Pattern,
    Marker,
    Blend,
    Clip,
    Animation,
    Script,
    Style,
    Colour,
    Outside,
    Itself,
    Damaged,
    Count,
};
extern const char* const kMissingNames[static_cast<size_t>(Missing::Count)];
class Misses {
public:
    void add(Missing m) { ++counts_[static_cast<size_t>(m)]; }
    uint64_t operator[](size_t i) const { return counts_[i]; }

private:
    std::array<uint64_t, static_cast<size_t>(Missing::Count)> counts_{};
};

struct Length {
    enum class Unit : uint8_t { Pixels, Percent, Em, Ex };
    double v = 0;
    Unit unit = Unit::Pixels;
    // In pixels: `whole` is what 100% is
    double in(double whole, double font) const;
};
bool readLength(std::string_view text, Length& out);
// Whether what readLength() refuses can be a length for a browser: calc() and its kind, or one in
// another unit
bool otherLength(std::string_view text);
// A number, or a percentage as a part of 1; held to 0 to 1
bool readPart(std::string_view text, double& out);

enum class ColourRead : uint8_t { Yes, Current, No };
ColourRead readColour(std::string_view text, Colour& out);

inline constexpr uint32_t kNoNode = UINT32_MAX;

struct Ink {
    enum class Kind : uint8_t { None, Plain, Current };
    Kind kind = Kind::None; // or what's used when `server` can't be
    Colour colour{};
    uint32_t server = kNoNode; // a gradient's element
};

struct Style {
    // Inherited
    Ink fill{Ink::Kind::Plain, {}, kNoNode}, stroke;
    double fillOpacity = 1, strokeOpacity = 1;
    bool evenOdd = false, clipEvenOdd = false, visible = true, strokeFirst = false, marker = false;
    bool linearLight = false; // `color-interpolation`
    Cap cap = Cap::Butt;
    Join join = Join::Miter;
    double miter = 4, fontSize = 16;
    Length width{1}, dashOffset;
    std::shared_ptr<const std::vector<Length>> dashes;
    Colour colour{};
    // The element's own
    double opacity = 1, stopOpacity = 1;
    uint32_t clip = kNoNode;
    bool display = true, fixedStroke = false, overflow = false;
    Ink stop{Ink::Kind::Plain, {}, kNoNode};
    Matrix transform;
    // The whole drawing's, which only its root has. `otherGround`: it's no colour, or not only one
    Ink ground;
    bool otherGround = false;

    // What a child begins with
    Style inherited() const;
};

// The attributes that aren't properties
enum class Attr : uint8_t {
    // These a style sheet can set too
    X,
    Y,
    Width,
    Height,
    Cx,
    Cy,
    R,
    Rx,
    Ry,
    Path,
    Points,
    X1,
    Y1,
    X2,
    Y2,
    Fx,
    Fy,
    Fr,
    Offset,
    ViewBox,
    Aspect,
    Href,
    Style,
    Class,
    Id,
    GradientUnits,
    GradientTransform,
    Spread,
    ClipUnits,
    Extensions,
    Language,
    Count,
};
class Attributes {
public:
    bool has(Attr a) const { return set_ >> static_cast<int>(a) & 1; }
    // Empty when it isn't there
    const std::string& operator[](Attr a) const {
        static const std::string kEmpty;
        return has(a) ? values_[static_cast<size_t>(a)] : kEmpty;
    }
    void set(Attr a, std::string v) {
        values_[static_cast<size_t>(a)] = std::move(v);
        set_ |= uint64_t{1} << static_cast<int>(a);
    }
    void clear() { set_ = 0; }

private:
    uint64_t set_ = 0;
    std::array<std::string, static_cast<size_t>(Attr::Count)> values_;
};
bool attributeNamed(std::string_view name, Attr& out);

struct Declaration {
    uint8_t property;
    bool important;
    std::string value;
};
// Of a `style`, or of a rule: what isn't known here is left out
void readDeclarations(std::string_view text, std::vector<Declaration>& out, Misses& missing);

// What a media query says of a still picture on a light page; `known`: whether that's sure
bool shows(std::string_view query, bool& known);

// The style sheets' rules, found by what an element has
class Sheets {
public:
    void add(std::string text) { texts_.push_back(std::move(text)); }
    // Some rules more; true once all are read
    bool step(size_t rules, Misses& missing);
    bool empty() const { return rules_.empty(); }

    struct Rule {
        std::shared_ptr<const css::SelectorList> selectors;
        std::vector<Declaration> declarations;
    };
    struct Entry {
        uint32_t rule, which, specificity;
    };
    const Rule& rule(size_t i) const { return rules_[i]; }
    // The entries whose key it is ("#id", ".class", "ename", ""); null when none
    const std::vector<Entry>* find(const std::string& key) const;

private:
    void read(std::string_view selector, std::string_view block, Misses& missing);

    std::vector<std::string> texts_;
    size_t text_ = 0, pos_ = 0;
    std::vector<Rule> rules_;
    std::unordered_map<std::string, std::vector<Entry>> byKey_;
};

// Sets a style from declarations, the weakest first
class Setter {
public:
    using Find = std::function<uint32_t(std::string_view id)>;
    Setter(Style& s, const Style& parent, Attributes& attributes, const Find& find, Misses& missing)
        : s_(s), parent_(parent), attributes_(attributes), find_(find), missing_(missing) {}

    // The drawing's root: a size that can't be read is kept, for its reader to say
    bool root = false;

    // An attribute that is a property; false when it's none
    bool attribute(std::string_view name, std::string_view value);
    void set(uint8_t property, std::string_view value) { set(property, value, false); }

private:
    // `written`: as an attribute, where a transform has no units
    void set(uint8_t property, std::string_view value, bool written);
    void ground(std::string_view value, bool only);
    void unread(std::string_view value);
    bool ink(std::string_view value, Ink& out);
    bool dashes(std::string_view value);
    uint32_t reference(std::string_view& value);

    Style& s_;
    const Style& parent_;
    Attributes& attributes_;
    const Find& find_;
    Misses& missing_;
};

} // namespace bineye::image::svg

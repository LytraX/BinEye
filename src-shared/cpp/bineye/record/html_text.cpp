#include "html_text.h"

#include <algorithm>
#include <cstring>

namespace bineye::html {

namespace {

struct HtmlEntity {
    uint16_t at;
    uint8_t len;
    uint8_t legacy;
    uint32_t cp1;
    uint16_t cp2;
};
#include "html_entities.inc"

bool alnum(char c) {
    return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
}
bool digit(char c) {
    return c >= '0' && c <= '9';
}
bool hexDigit(char c) {
    return digit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}

std::string_view entityName(uint32_t k) {
    return {kHtmlEntityNames + kHtmlEntities[k].at, kHtmlEntities[k].len};
}
// The entry named exactly `n`, or -1
int findEntity(std::string_view n) {
    uint32_t lo = 0, hi = kHtmlEntityCount;
    while (lo < hi) {
        uint32_t mid = (lo + hi) / 2;
        int c = entityName(mid).compare(n);
        if (c == 0) return static_cast<int>(mid);
        if (c < 0) {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    return -1;
}

// 13.2.5.84: the numbers 0x80 .. 0x9F a reference names, as windows-1252 has them (0: kept)
constexpr uint16_t kC1[32] = {0x20AC, 0,      0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021,
                              0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0,      0x017D, 0,
                              0,      0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014,
                              0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0,      0x017E, 0x0178};

bool noncharacter(uint32_t c) {
    return (c >= 0xFDD0 && c <= 0xFDEF) || (c & 0xFFFE) == 0xFFFE;
}

struct Pair {
    const char* from;
    const char* to;
};

constexpr Pair kSvgElements[] = {
    {"altglyph", "altGlyph"},
    {"altglyphdef", "altGlyphDef"},
    {"altglyphitem", "altGlyphItem"},
    {"animatecolor", "animateColor"},
    {"animatemotion", "animateMotion"},
    {"animatetransform", "animateTransform"},
    {"clippath", "clipPath"},
    {"feblend", "feBlend"},
    {"fecolormatrix", "feColorMatrix"},
    {"fecomponenttransfer", "feComponentTransfer"},
    {"fecomposite", "feComposite"},
    {"feconvolvematrix", "feConvolveMatrix"},
    {"fediffuselighting", "feDiffuseLighting"},
    {"fedisplacementmap", "feDisplacementMap"},
    {"fedistantlight", "feDistantLight"},
    {"fedropshadow", "feDropShadow"},
    {"feflood", "feFlood"},
    {"fefunca", "feFuncA"},
    {"fefuncb", "feFuncB"},
    {"fefuncg", "feFuncG"},
    {"fefuncr", "feFuncR"},
    {"fegaussianblur", "feGaussianBlur"},
    {"feimage", "feImage"},
    {"femerge", "feMerge"},
    {"femergenode", "feMergeNode"},
    {"femorphology", "feMorphology"},
    {"feoffset", "feOffset"},
    {"fepointlight", "fePointLight"},
    {"fespecularlighting", "feSpecularLighting"},
    {"fespotlight", "feSpotLight"},
    {"fetile", "feTile"},
    {"feturbulence", "feTurbulence"},
    {"foreignobject", "foreignObject"},
    {"glyphref", "glyphRef"},
    {"lineargradient", "linearGradient"},
    {"radialgradient", "radialGradient"},
    {"textpath", "textPath"},
};

constexpr Pair kSvgAttributes[] = {
    {"attributename", "attributeName"},
    {"attributetype", "attributeType"},
    {"basefrequency", "baseFrequency"},
    {"baseprofile", "baseProfile"},
    {"calcmode", "calcMode"},
    {"clippathunits", "clipPathUnits"},
    {"diffuseconstant", "diffuseConstant"},
    {"edgemode", "edgeMode"},
    {"filterunits", "filterUnits"},
    {"glyphref", "glyphRef"},
    {"gradienttransform", "gradientTransform"},
    {"gradientunits", "gradientUnits"},
    {"kernelmatrix", "kernelMatrix"},
    {"kernelunitlength", "kernelUnitLength"},
    {"keypoints", "keyPoints"},
    {"keysplines", "keySplines"},
    {"keytimes", "keyTimes"},
    {"lengthadjust", "lengthAdjust"},
    {"limitingconeangle", "limitingConeAngle"},
    {"markerheight", "markerHeight"},
    {"markerunits", "markerUnits"},
    {"markerwidth", "markerWidth"},
    {"maskcontentunits", "maskContentUnits"},
    {"maskunits", "maskUnits"},
    {"numoctaves", "numOctaves"},
    {"pathlength", "pathLength"},
    {"patterncontentunits", "patternContentUnits"},
    {"patterntransform", "patternTransform"},
    {"patternunits", "patternUnits"},
    {"pointsatx", "pointsAtX"},
    {"pointsaty", "pointsAtY"},
    {"pointsatz", "pointsAtZ"},
    {"preservealpha", "preserveAlpha"},
    {"preserveaspectratio", "preserveAspectRatio"},
    {"primitiveunits", "primitiveUnits"},
    {"refx", "refX"},
    {"refy", "refY"},
    {"repeatcount", "repeatCount"},
    {"repeatdur", "repeatDur"},
    {"requiredextensions", "requiredExtensions"},
    {"requiredfeatures", "requiredFeatures"},
    {"specularconstant", "specularConstant"},
    {"specularexponent", "specularExponent"},
    {"spreadmethod", "spreadMethod"},
    {"startoffset", "startOffset"},
    {"stddeviation", "stdDeviation"},
    {"stitchtiles", "stitchTiles"},
    {"surfacescale", "surfaceScale"},
    {"systemlanguage", "systemLanguage"},
    {"tablevalues", "tableValues"},
    {"targetx", "targetX"},
    {"targety", "targetY"},
    {"textlength", "textLength"},
    {"viewbox", "viewBox"},
    {"viewtarget", "viewTarget"},
    {"xchannelselector", "xChannelSelector"},
    {"ychannelselector", "yChannelSelector"},
    {"zoomandpan", "zoomAndPan"},
};

template <size_t N>
std::string_view lookup(const Pair (&t)[N], std::string_view k) {
    for (const Pair& p : t) {
        if (k == p.from) return p.to;
    }
    return {};
}

const char* const kNames[] = {
    "",
    "abrupt-closing-of-empty-comment",
    "abrupt-doctype-public-identifier",
    "abrupt-doctype-system-identifier",
    "absence-of-digits-in-numeric-character-reference",
    "cdata-in-html-content",
    "character-reference-outside-unicode-range",
    "control-character-in-input-stream",
    "control-character-reference",
    "disallowed-processing-instruction-target",
    "duplicate-attribute",
    "end-tag-with-attributes",
    "end-tag-with-trailing-solidus",
    "eof-before-tag-name",
    "eof-in-cdata",
    "eof-in-comment",
    "eof-in-doctype",
    "eof-in-processing-instruction",
    "eof-in-script-html-comment-like-text",
    "eof-in-tag",
    "incorrectly-closed-comment",
    "incorrectly-opened-comment",
    "invalid-character-sequence-after-doctype-name",
    "invalid-first-character-of-processing-instruction-target",
    "invalid-first-character-of-tag-name",
    "invalid-processing-instruction-target",
    "missing-attribute-value",
    "missing-doctype-name",
    "missing-doctype-public-identifier",
    "missing-doctype-system-identifier",
    "missing-end-tag-name",
    "missing-quote-before-doctype-public-identifier",
    "missing-quote-before-doctype-system-identifier",
    "missing-semicolon-after-character-reference",
    "missing-whitespace-after-doctype-public-keyword",
    "missing-whitespace-after-doctype-system-keyword",
    "missing-whitespace-before-doctype-name",
    "missing-whitespace-between-attributes",
    "missing-whitespace-between-doctype-public-and-system-identifiers",
    "nested-comment",
    "non-void-html-element-start-tag-with-trailing-solidus",
    "noncharacter-character-reference",
    "noncharacter-in-input-stream",
    "null-character-reference",
    "surrogate-character-reference",
    "surrogate-in-input-stream",
    "unexpected-character-after-doctype-system-identifier",
    "unexpected-character-in-attribute-name",
    "unexpected-character-in-unquoted-attribute-value",
    "unexpected-equals-sign-before-attribute-name",
    "unexpected-null-character",
    "unexpected-solidus-in-tag",
    "unknown-named-character-reference",
    "missing-doctype",
    "non-conforming-doctype",
    "unexpected-doctype",
    "unexpected-start-tag",
    "unexpected-end-tag",
    "unexpected-character",
    "foster-parented",
    "end-tag-with-open-elements",
    "eof-with-open-elements",
    "misnested-formatting-element",
    "unexpected-in-foreign-content",
    "xmlns-mismatch",
};
static_assert(sizeof kNames / sizeof kNames[0] == static_cast<size_t>(Err::Count));

} // namespace

const char* errName(Err e) {
    auto k = static_cast<size_t>(e);
    return k < static_cast<size_t>(Err::Count) ? kNames[k] : "";
}

void appendUtf8(std::string& out, uint32_t cp) {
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

size_t namedRef(std::string_view s, size_t i, uint32_t cp[2], uint8_t& n, bool& semicolon) {
    size_t e = i;
    while (e < s.size() && e - i <= kHtmlEntityLongest && alnum(s[e])) ++e;
    size_t run = e - i;
    n = 0;
    semicolon = false;
    if (!run) return 0;
    // The longest identifier: the whole run with its `;`, else the longest legacy name that
    // starts it (a name without `;` is a legacy one)
    if (e < s.size() && s[e] == ';' && run <= kHtmlEntityLongest) {
        int k = findEntity(s.substr(i, run));
        if (k >= 0) {
            cp[0] = kHtmlEntities[k].cp1;
            cp[1] = kHtmlEntities[k].cp2;
            n = cp[1] ? 2 : 1;
            semicolon = true;
            return run + 1;
        }
    }
    for (size_t len = std::min<size_t>(run, kHtmlLegacyLongest); len > 0; --len) {
        int k = findEntity(s.substr(i, len));
        if (k >= 0 && kHtmlEntities[k].legacy) {
            cp[0] = kHtmlEntities[k].cp1;
            cp[1] = kHtmlEntities[k].cp2;
            n = cp[1] ? 2 : 1;
            return len;
        }
    }
    return 0;
}

Ref charRef(std::string_view s, size_t i, bool inAttr) {
    Ref r;
    r.end = i + 1;
    size_t k = i + 1;
    auto error = [&](Err e, size_t at) {
        int slot = r.err[0] == Err::None ? 0 : 1;
        r.err[slot] = e;
        r.errAt[slot] = at;
    };
    if (k < s.size() && alnum(s[k])) {
        uint8_t n;
        bool semi;
        uint32_t cp[2];
        size_t len = namedRef(s, k, cp, n, semi);
        if (len) {
            size_t after = k + len;
            if (inAttr && !semi && after < s.size() && (s[after] == '=' || alnum(s[after]))) {
                // 13.2.5.78: "for historical reasons", no reference in an attribute
                r.end = after;
                return r;
            }
            if (!semi) error(Err::MissingSemicolonAfterCharacterReference, after);
            r.decoded = true;
            r.end = after;
            r.cp[0] = cp[0];
            r.cp[1] = cp[1];
            r.n = n;
            return r;
        }
        // The ambiguous ampersand state (13.2.5.79): the letters and digits stay characters, and
        // a `;` after them is an error
        size_t e = k;
        while (e < s.size() && alnum(s[e])) ++e;
        if (e < s.size() && s[e] == ';') error(Err::UnknownNamedCharacterReference, e);
        r.end = i + 1;
        return r;
    }
    if (k < s.size() && s[k] == '#') {
        ++k;
        bool hex = k < s.size() && (s[k] == 'x' || s[k] == 'X');
        size_t from = hex ? k + 1 : k;
        size_t d = from;
        uint32_t code = 0;
        while (d < s.size() && (hex ? hexDigit(s[d]) : digit(s[d]))) {
            char c = s[d];
            uint32_t v = digit(c) ? static_cast<uint32_t>(c - '0')
                                  : static_cast<uint32_t>((c | 0x20) - 'a' + 10);
            code = std::min<uint32_t>(code * (hex ? 16 : 10) + v, 0x110000);
            ++d;
        }
        if (d == from) {
            // No digits: `&#` or `&#x` stays as it is
            error(Err::AbsenceOfDigitsInNumericCharacterReference, from);
            r.end = i + 1;
            return r;
        }
        if (d < s.size() && s[d] == ';') {
            r.end = d + 1;
        } else {
            error(Err::MissingSemicolonAfterCharacterReference, d);
            r.end = d;
        }
        size_t at = r.end;
        if (code == 0) {
            error(Err::NullCharacterReference, at);
            code = 0xFFFD;
        } else if (code > 0x10FFFF) {
            error(Err::CharacterReferenceOutsideUnicodeRange, at);
            code = 0xFFFD;
        } else if (code >= 0xD800 && code <= 0xDFFF) {
            error(Err::SurrogateCharacterReference, at);
            code = 0xFFFD;
        } else if (noncharacter(code)) {
            error(Err::NoncharacterCharacterReference, at);
        } else if (code == 0x0D ||
                   ((code < 0x20 || (code >= 0x7F && code <= 0x9F)) && !isSpace(code))) {
            error(Err::ControlCharacterReference, at);
            if (code >= 0x80 && code <= 0x9F && kC1[code - 0x80]) code = kC1[code - 0x80];
        }
        r.decoded = true;
        r.cp[0] = code;
        r.n = 1;
        return r;
    }
    return r;
}

namespace {

// The text with line ends as LF and NUL as U+FFFD; references read when `refs`
std::string decode(std::string_view raw, bool refs, bool inAttr) {
    std::string out;
    out.reserve(raw.size());
    for (size_t i = 0; i < raw.size();) {
        char c = raw[i];
        if (c == '\r') {
            out += '\n';
            i += i + 1 < raw.size() && raw[i + 1] == '\n' ? 2 : 1;
        } else if (c == '\0') {
            out += "\xEF\xBF\xBD";
            ++i;
        } else if (c == '&' && refs) {
            Ref r = charRef(raw, i, inAttr);
            if (r.decoded) {
                for (uint8_t k = 0; k < r.n; ++k) appendUtf8(out, r.cp[k]);
            } else {
                out.append(raw.substr(i, r.end - i));
            }
            i = r.end;
        } else {
            out += c;
            ++i;
        }
    }
    return out;
}

} // namespace

std::string textOf(std::string_view raw, bool rawText) {
    return decode(raw, !rawText, false);
}

std::string attrValueOf(std::string_view raw) {
    if (!raw.empty() && (raw[0] == '"' || raw[0] == '\'')) {
        raw = raw.substr(1, raw.size() >= 2 ? raw.size() - 2 : 0);
    }
    return decode(raw, true, true);
}

std::string normalized(std::string_view raw) {
    return decode(raw, false, false);
}

std::string lowerName(std::string_view raw) {
    std::string out;
    out.reserve(raw.size());
    for (size_t i = 0; i < raw.size();) {
        char c = raw[i];
        if (c >= 'A' && c <= 'Z') {
            out += static_cast<char>(c + 0x20);
            ++i;
        } else if (c == '\0') {
            out += "\xEF\xBF\xBD";
            ++i;
        } else if (c == '\r') {
            // Only a doctype's name can hold a line end (none: white space ends a name)
            out += '\n';
            i += i + 1 < raw.size() && raw[i + 1] == '\n' ? 2 : 1;
        } else {
            out += c;
            ++i;
        }
    }
    return out;
}

std::string_view svgElementName(std::string_view lower) {
    return lookup(kSvgElements, lower);
}
std::string_view svgAttributeName(std::string_view lower) {
    return lookup(kSvgAttributes, lower);
}
std::string_view mathAttributeName(std::string_view lower) {
    return lower == "definitionurl" ? std::string_view("definitionURL") : std::string_view();
}

uint8_t foreignAttribute(std::string_view n) {
    if (n.substr(0, 6) == "xlink:") {
        std::string_view l = n.substr(6);
        if (l == "actuate" || l == "arcrole" || l == "href" || l == "role" || l == "show" ||
            l == "title" || l == "type")
            return kNsXlink;
        return kNsNone;
    }
    if (n == "xml:lang" || n == "xml:space") return kNsXml;
    if (n == "xmlns" || n == "xmlns:xlink") return kNsXmlns;
    return kNsNone;
}

std::string_view elementNamespaceUri(uint8_t ns) {
    switch (ns) {
    case kNsSvg:
        return "http://www.w3.org/2000/svg";
    case kNsMath:
        return "http://www.w3.org/1998/Math/MathML";
    default:
        return "http://www.w3.org/1999/xhtml";
    }
}

std::string_view attributeNamespaceUri(uint8_t ns) {
    switch (ns) {
    case kNsXlink:
        return "http://www.w3.org/1999/xlink";
    case kNsXml:
        return "http://www.w3.org/XML/1998/namespace";
    case kNsXmlns:
        return "http://www.w3.org/2000/xmlns/";
    default:
        return "";
    }
}

} // namespace bineye::html

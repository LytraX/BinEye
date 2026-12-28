// Draw SVG: a libFuzzer target. The first bytes choose the size, the ground, how the file is cut
// and how long a step is. The rest is an SVG as it is, or picks the pieces one is made of: elements
// and their ends, attributes, numbers from nothing to infinity, style sheets, references to what's
// there, to what isn't and to themselves. Some have small whole numbers only and dashes in each
// shape, so that dashes begin and end where the line turns. The rules: no crash, no leak, no hang;
// a drawing or an error, the same in steps and pieces; the drawing has the size it was asked for;
// Decode image draws the same file the same way; a stopped run holds no memory.
#include "core/errors.h"
#include "core/store.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "image/pixels.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "svg: %s\n", what);
    std::abort();
}

Store* gStore = nullptr;
void closeStore() {
    if (gStore && gStore->stats().chunksLive == 0) {
        delete gStore;
        gStore = nullptr;
    }
}
Store& store() {
    static Store* s = [] {
        StoreConfig c;
        c.memoryBudget = 256u << 20;
        c.chunkSize = 4u << 10;
        c.spillLimit = 64u << 20;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

struct Out {
    std::vector<uint8_t> value;
    std::string facts, error;
    bool operator==(const Out&) const = default;
};

Out run(const char* id, const RawParams& params, const std::string& svg, size_t cut, uint64_t step,
        CancelToken* cancel = nullptr, int after = 0) {
    std::vector<size_t> cuts;
    if (cut && cut < svg.size()) cuts.push_back(cut);
    RunOptions o;
    o.stepBytes = step;
    o.memoryLimit = 64u << 20;
    o.cancel = cancel;
    o.afterStep = [&] {
        if (cancel && !after--) cancel->cancel();
    };
    Out r;
    try {
        const RunResult all =
            runOp(store(), *findOp(id), params,
                  {{"in", ropeFromBytesCut(store(), reinterpret_cast<const uint8_t*>(svg.data()),
                                           svg.size(), cuts)}},
                  o);
        r.value.resize(static_cast<size_t>(all.outputs[0].size()));
        if (!r.value.empty()) all.outputs[0].read(0, r.value.size(), r.value.data());
        const Rope& facts = all.outputs.back();
        r.facts.resize(static_cast<size_t>(facts.size()));
        facts.read(0, r.facts.size(), reinterpret_cast<uint8_t*>(r.facts.data()));
    } catch (const OpError& e) {
        r.error = e.id().name;
        for (auto& v : e.values()) r.error += " " + v.name + "=" + v.value;
    }
    return r;
}

const char* const kNumbers[] = {"0",   "1",    "-1",  "5",    "10",     "3.5",   "-7",  "40",
                                ".25", "1e-9", "1e9", "1e30", "-1e308", "1e999", "50%", "2em",
                                "1cm", "NaN",  "",    "100",  "33",     "-.5"};
const char* const kElements[] = {"g",
                                 "rect",
                                 "circle",
                                 "ellipse",
                                 "path",
                                 "line",
                                 "polygon",
                                 "polyline",
                                 "use",
                                 "symbol",
                                 "defs",
                                 "clipPath",
                                 "linearGradient",
                                 "radialGradient",
                                 "stop",
                                 "svg",
                                 "style",
                                 "text",
                                 "switch",
                                 "a",
                                 "image",
                                 "mask",
                                 "pattern",
                                 "marker"};
const char* const kNumeric[] = {"x",
                                "y",
                                "width",
                                "height",
                                "rx",
                                "ry",
                                "cx",
                                "cy",
                                "r",
                                "x1",
                                "y1",
                                "x2",
                                "y2",
                                "fx",
                                "fy",
                                "fr",
                                "offset",
                                "opacity",
                                "stroke-width",
                                "stroke-miterlimit",
                                "stroke-dashoffset",
                                "pathLength",
                                "fill-opacity",
                                "stroke-opacity",
                                "stop-opacity",
                                "font-size"};
const char* const kWords[] = {"fill='red'",
                              "fill='url(#a)'",
                              "fill='url(#b) lime'",
                              "fill='none'",
                              "fill='currentColor'",
                              "stroke='#00f'",
                              "stroke='url(#c)'",
                              "stroke='inherit'",
                              "href='#a'",
                              "href='#b'",
                              "href='#c'",
                              "href='#d'",
                              "href='x.svg#a'",
                              "clip-path='url(#c)'",
                              "clip-path='url(#d)'",
                              "mask='url(#a)'",
                              "filter='url(#b)'",
                              "display='none'",
                              "visibility='hidden'",
                              "visibility='visible'",
                              "fill-rule='evenodd'",
                              "clip-rule='evenodd'",
                              "stroke-linecap='round'",
                              "stroke-linecap='square'",
                              "stroke-linejoin='round'",
                              "stroke-linejoin='bevel'",
                              "gradientUnits='userSpaceOnUse'",
                              "clipPathUnits='objectBoundingBox'",
                              "spreadMethod='reflect'",
                              "spreadMethod='repeat'",
                              "preserveAspectRatio='none'",
                              "preserveAspectRatio='xMinYMax slice'",
                              "overflow='visible'",
                              "vector-effect='non-scaling-stroke'",
                              "stop-color='#0f08'",
                              "class='a b'",
                              "class='b'",
                              "color='blue'",
                              "style='fill:lime!important;stroke:red'",
                              "style='opacity:.5;clip-path:url(#d)'",
                              "style='transform:rotate(.2turn) translate(1em,2px)'",
                              "style='FILL:Unset;background:lime'",
                              "fill='&e;'",
                              "stroke='&f;'",
                              "fill='&h;'",
                              "color-interpolation='linearRGB'"};
const char* const kSheets[] = {"a{fill:red}",
                               ".a{stroke:blue}",
                               "#b>*{opacity:.5}",
                               "g rect,path:first-child{fill:url(#a)}",
                               "@media print{",
                               "@media screen{",
                               "}",
                               "/*",
                               "*/",
                               "*{stroke-dasharray:3 1}",
                               ":not(.b){stroke-width:4!important}",
                               "@import url(a);",
                               "rect:nth-child(2n+1){clip-path:url(#c)}",
                               "\\\"",
                               "'",
                               "{",
                               ";",
                               "<!--",
                               "svg{background:red;transform:scale(.5)}",
                               ".b,.b:hover,a::before{fill:blue}",
                               "g:has(> path) *{fill:lime}",
                               "@media not print{"};

class Maker {
public:
    Maker(const uint8_t* from, size_t n) : at_(from), end_(from + n) {}

    std::string svg() {
        const uint8_t how = next();
        small_ = how & 16;
        std::string s;
        if (how & 8) s = "<!DOCTYPE svg [<!ENTITY e 'red'><!ENTITY f '&e;'><!ENTITY g \"'>'\">]>";
        s += "<svg xmlns='http://www.w3.org/2000/svg'";
        if (how & 1) s += " viewBox='0 0 40 30'";
        if (how & 2) s += " width='" + number() + "' height='" + number() + "'";
        if (how & 4) s += " viewBox='" + numbers(4) + "'";
        s += ">";
        std::vector<std::string> open;
        while (at_ < end_ && s.size() < 20000) {
            const uint8_t pick = next();
            if (pick < 60 && !open.empty()) {
                s += "</" + open.back() + ">";
                open.pop_back();
                continue;
            }
            const std::string name = kElements[pick % std::size(kElements)];
            s += "<" + name;
            if (name == "path") s += " d='" + path() + "'";
            if (name == "polygon" || name == "polyline")
                s += " points='" + numbers(next() % 12) + "'";
            if (small_ && name != "g" && name != "style") {
                static const char* const kEnds[] = {"butt", "round", "square"};
                static const char* const kJoins[] = {"miter", "round", "bevel"};
                const uint8_t how2 = next();
                s += std::string(" fill='none' stroke='red' stroke-linecap='") + kEnds[how2 % 3] +
                     "' stroke-linejoin='" + kJoins[how2 / 3 % 3] + "' stroke-dasharray='" +
                     numbers(1 + how2 / 9 % 3) + "'";
            }
            for (int i = next() % 6; i > 0; --i) attribute(s);
            if (name == "style") {
                s += "><![CDATA[";
                for (int i = next() % 8; i > 0; --i) s += kSheets[next() % std::size(kSheets)];
                s += "]]></style>";
                continue;
            }
            s += ">";
            if (how & 8 && next() < 20) s += "&g;";
            open.push_back(name);
        }
        for (; !open.empty(); open.pop_back()) s += "</" + open.back() + ">";
        return s + "</svg>";
    }

private:
    uint8_t next() { return at_ < end_ ? *at_++ : 0; }
    std::string number() {
        const uint8_t n = next();
        if (small_) return std::to_string(n % 13);
        return n < 128 ? kNumbers[n % std::size(kNumbers)] : std::to_string(n - 160);
    }
    std::string numbers(int n) {
        std::string s;
        for (; n > 0; --n) s += number() + (n > 1 ? " " : "");
        return s;
    }
    std::string path() {
        std::string s = "M" + numbers(2);
        for (int i = next() % 9; i > 0; --i) {
            const uint8_t c = next();
            const char kind = "MLHVZCSQTA"[c % 10];
            s += c & 64 ? static_cast<char>(kind | 32) : kind;
            constexpr int kCounts[] = {2, 2, 1, 1, 0, 6, 4, 4, 2, 0};
            s += numbers(kCounts[c % 10]);
            if (kind == 'A')
                s += numbers(3) + (c & 32 ? " 1" : " 0") + (c & 16 ? "1 " : "0 ") + numbers(2);
        }
        return s;
    }
    void attribute(std::string& s) {
        const uint8_t pick = next();
        std::string own;
        if (pick < 30) {
            static const char* const kIds[] = {"id='a'", "id='b'", "id='c'", "id='d'"};
            own = kIds[pick % 4];
        } else if (pick < 60) {
            static const char* const kHow[] = {"translate", "scale", "rotate", "skewX", "matrix"};
            const int which = pick % 5;
            own = std::string(pick & 32 ? "transform" : "gradientTransform") + "='" + kHow[which] +
                  "(" +
                  numbers(which == 4   ? 6
                          : which == 3 ? 1
                                       : 1 + pick % 2) +
                  ")'";
        } else if (pick < 70) {
            own = "stroke-dasharray='" + numbers(1 + pick % 3) + "'";
        } else if (pick < 150) {
            own = std::string(kNumeric[pick % std::size(kNumeric)]) + "='" + number() + "'";
        } else {
            own = kWords[next() % std::size(kWords)];
        }
        // A name twice is no XML
        const std::string name = " " + own.substr(0, own.find('=') + 1);
        if (s.find(name, s.rfind('<')) == s.npos) s += " " + own;
    }

    const uint8_t* at_;
    const uint8_t* end_;
    bool small_ = false;
};

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    constexpr size_t kChoices = 6;
    if (size < kChoices) return 0;
    const uint8_t* c = data;
    const std::string svg = c[0] & 1 ? Maker(data + kChoices, size - kChoices).svg()
                                     : std::string(data + kChoices, data + size);
    static const char* const kGrounds[] = {"white", "black", "nothing"};
    const RawParams params{{"size", RawParam::ofInt(1 + c[1] % 100)},
                           {"on", RawParam::ofString(kGrounds[c[2] % 3])}};
    const size_t cut = c[3] | size_t{c[4]} << 8;
    const Out whole = run("image.svg.draw", params, svg, 0, 0);
    // A step does at least one element's work, so small steps of a whole drawing are still few
    const Out pieces = run("image.svg.draw", params, svg, cut, 1 + c[5] * uint64_t{37});
    if (!(whole == pieces)) {
        std::fprintf(stderr, "whole: '%s' %s; in steps and pieces: '%s' %s\n%s\n",
                     whole.error.c_str(), whole.facts.c_str(), pieces.error.c_str(),
                     pieces.facts.c_str(), svg.c_str());
        fail("in steps and pieces, another result");
    }
    if (whole.error.empty()) {
        const auto info =
            image::readInfo(ropeFromBytesCut(store(), whole.value.data(), whole.value.size(), {}));
        if (!info) fail("Draw SVG made something else");
        if (std::max(info->width, info->height) != 1u + c[1] % 100)
            fail("not the size that was asked for");
    }
    CancelToken cancel;
    run("image.svg.draw", params, svg, 0, 1 + c[4], &cancel, c[3]);
    if (store().opUsed()) fail("a stopped drawing holds memory");
    if (c[0] & 30) return 0; // now and then: this one is 1,000 pixels wide
    const Out decoded = run("image.file.decode", {}, svg, cut, 0);
    if (decoded.error == "otherKind" || decoded.error == "notPicture" ||
        !decoded.facts.starts_with("{\"frames\":1,\"first\":1,\"svg\""))
        return 0;
    const Out drawn = run("image.svg.draw", {}, svg, 0, 0);
    if (drawn.value != decoded.value) fail("Decode image drew another picture");
    return 0;
}

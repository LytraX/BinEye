// Draw SVG beside itself and beside shapes known by their formula: steps and pieces of any size
// give the same picture, a file cut at any byte is refused or drawn, a stop and a missing memory
// leave nothing behind, a small file that would draw for hours is refused, and each pixel of a
// circle or a curve is covered as the points that lie in it say. The drawings themselves are the
// vectors'.
#include "check.h"
#include "core/errors.h"
#include "core/op_memory.h"
#include "core/store.h"
#include "engine/run.h"
#include "image/pixels.h"
#include "vectors.h"

#include <algorithm>
#include <cmath>
#include <functional>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {
namespace {

using Bytes = std::vector<uint8_t>;

RawParams sized(int64_t size) {
    return {{"size", RawParam::ofInt(size)}};
}

struct Drawn {
    Bytes image; // its value
    std::string facts, error;
    bool operator==(const Drawn&) const = default;
};

Drawn draw(Store& store, const std::string& svg, const RawParams& params, const RunOptions& o = {},
           size_t piece = 0) {
    const auto* data = reinterpret_cast<const uint8_t*>(svg.data());
    std::vector<size_t> cuts;
    for (size_t at = piece; piece && at < svg.size(); at += piece) cuts.push_back(at);
    Drawn d;
    try {
        const RunResult r = runOp(store, *findOp("image.svg.draw"), params,
                                  {{"in", ropeFromBytesCut(store, data, svg.size(), cuts)}}, o);
        d.image = readRope(r.outputs[0]);
        const Bytes facts = readRope(r.outputs[1]);
        d.facts.assign(facts.begin(), facts.end());
    } catch (const Cancelled&) {
        throw;
    } catch (const OpError& e) {
        d.error = e.id().name;
        for (const auto& v : e.values()) d.error += " " + v.name + "=" + v.value;
    }
    return d;
}

const std::string kNs = "<svg xmlns=\"http://www.w3.org/2000/svg\" ";

// Something of each kind, in a file of a kilobyte
std::string everything() {
    return kNs + R"svg(viewBox="0 0 60 40"><!-- a --><defs>
<linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="#00f" stop-opacity=".5"/>
</linearGradient><radialGradient id="r" href="#g" fx=".3"/>
<clipPath id="c"><circle cx="20" cy="20" r="14"/></clipPath>
<symbol id="s" viewBox="0 0 4 4"><path d="M0 0L4 2 0 4z"/></symbol></defs>
<style>.a{fill:url(#r)}#b>rect,rect:first-child{stroke:lime;stroke-width:1.5}</style>
<g id="b" opacity=".7" clip-path="url(#c)"><rect class="a" x="3" y="4" width="30" height="25" rx="5"/>
<ellipse cx="25" cy="25" rx="15" ry="9" fill="url(#g)"/></g>
<use href="#s" x="30" y="5" width="20" height="20" transform="rotate(20 40 15)" fill="#c60"/>
<path d="M5 35C15 20 25 45 35 30S50 38 55 25" fill="none" stroke="#063" stroke-width="2.5"
stroke-dasharray="6 2.5" stroke-linecap="round" stroke-linejoin="round"/><text>a &amp; b</text></svg>)svg";
}

void anyStep(Tally& t, Store& store, const std::string& opsDir) {
    std::vector<std::pair<std::string, std::string>> files{{"everything", everything()}};
    std::vector<RawParams> params{sized(90)};
    for (const auto& v : loadVectors(opsDir, "image/svg-draw"))
        for (const auto& one : v.cases) {
            const Bytes& b = one.inputs.at("in").bytes;
            files.emplace_back(one.name, std::string(b.begin(), b.end()));
            params.push_back(one.params);
        }
    t.check(files.size() > 150, "Draw SVG's vectors are there");
    for (size_t i = 0; i < files.size(); ++i) {
        const auto& [name, svg] = files[i];
        const Drawn whole = draw(store, svg, params[i]);
        for (const uint64_t step : {uint64_t{1}, uint64_t{700}, uint64_t{1} << 20}) {
            RunOptions o;
            o.stepBytes = step;
            const Drawn d = draw(store, svg, params[i], o, 1 + step % 97);
            t.check(d == whole, name + " in steps of " + std::to_string(step) + ": " + d.error +
                                    d.facts + ", not " + whole.error + whole.facts);
        }
    }
}

void cutAnywhere(Tally& t, Store& store) {
    const std::string svg = everything();
    int drawn = 0;
    for (size_t n = 0; n <= svg.size(); ++n) {
        const Drawn d = draw(store, svg.substr(0, n), sized(40));
        drawn += d.error.empty();
        const bool known = d.error.empty() || d.error == "notSvg" || d.error.starts_with("badXml ");
        t.check(known, "cut at " + std::to_string(n) + ": " + d.error);
    }
    t.check(drawn == 1, "only the whole file is a drawing: " + std::to_string(drawn));
    // A byte of it changed: a picture or a refusal, and no more
    for (size_t at = 0; at < svg.size(); ++at)
        for (const char c : {'\0', '"', '9', '<', '\xFF'}) {
            std::string other = svg;
            other[at] = c;
            draw(store, other, sized(30));
        }
}

void stopsAndMemory(Tally& t, Store& store) {
    const std::string svg = everything();
    const Drawn whole = draw(store, svg, sized(300));
    int stopped = 0;
    for (int after = 0;; ++after) {
        CancelToken cancel;
        RunOptions o;
        o.cancel = &cancel;
        o.stepBytes = 3000;
        int left = after;
        o.afterStep = [&] {
            if (!left--) cancel.cancel();
        };
        bool over = false;
        try {
            draw(store, svg, sized(300), o);
            over = true;
        } catch (const Cancelled&) {
            ++stopped;
        }
        if (!t.check(store.opUsed() == 0,
                     "a stop after step " + std::to_string(after) + " leaves memory"))
            break;
        if (over) break;
    }
    t.check(stopped > 20, "stopped at " + std::to_string(stopped) + " places");
    int refused = 0;
    bool drawn = false;
    for (uint64_t most = 1u << 14; most <= 1u << 26 && !drawn; most += most / 4) {
        setOpMemoryCeiling(most);
        const Drawn d = draw(store, svg, sized(300));
        setOpMemoryCeiling(0);
        drawn = d.error.empty();
        refused += d.error.starts_with("memory");
        t.check(drawn ? d == whole : d.error.starts_with("memory"),
                std::to_string(most) + " bytes for it: " + d.error);
        t.check(store.opUsed() == 0, "with too little memory some is left");
    }
    t.check(drawn && refused > 3, "refused " + std::to_string(refused) + " times for its memory");
}

std::string many(const std::string& s, int n) {
    std::string out;
    out.reserve(s.size() * static_cast<size_t>(n));
    for (int i = 0; i < n; ++i) out += s;
    return out;
}

// Files that say much work in few bytes. Counted in work and not by the clock, so the limits are
// where they are on every computer
void tooMuch(Tally& t, Store& store) {
    std::string twice = "<defs><rect id=\"a0\" x=\"999\" width=\"1\" height=\"1\"/>";
    for (int i = 0; i < 60; ++i) {
        const std::string own = std::to_string(i), next = std::to_string(i + 1);
        twice += "<g id=\"a" + next + "\"><use href=\"#a" + own + "\"/><use href=\"#a" + own +
                 "\"/></g>";
    }
    const std::string box = kNs + "viewBox=\"0 0 100 100\">";
    const std::string full = "<rect width=\"100\" height=\"100\" fill-opacity=\".5\"/>";
    const std::pair<const char*, std::string> files[] = {
        {"a use of two uses, 60 times", twice + "</defs><use href=\"#a60\"/>"},
        {"a square on a square, 300 times", many(full, 300)},
        {"50 squares of a round gradient",
         "<radialGradient id=\"g\"><stop/><stop offset=\"1\" stop-color=\"red\"/>"
         "</radialGradient>" +
             many("<rect width=\"100\" height=\"100\" fill=\"url(#g)\"/>", 50)},
        {"dashes of nearly nothing",
         "<path d=\"M0 0H100\" stroke=\"red\" stroke-dasharray=\"1e-9\"/>"},
        {"a group in a group with an opacity, again and again",
         many(many("<g opacity=\".9\">", 500) + full + many("</g>", 500), 100)},
    };
    for (const auto& [name, inside] : files) {
        const Drawn d = draw(store, box + inside + "</svg>", sized(4000));
        t.check(d.error == "tooMuch", std::string(name) + ": " + d.error + d.facts);
    }
    // An entity's text counts wherever it's used
    const Drawn d = draw(store,
                         "<!DOCTYPE svg [<!ENTITY e \"" + many(" ", 60000) + "\">]>" + box +
                             many("<g class=\"&e;\"/>", 5000) + "</svg>",
                         sized(40));
    t.check(d.error == "tooMuch", "an entity of 60 KB used 5,000 times: " + d.error + d.facts);
}

// Work that a selector or a long attribute makes is counted, and cut into steps
void countedWork(Tally& t, Store& store) {
    const std::string box = kNs + "viewBox=\"0 0 100 100\">";
    const std::string rect = "<rect width=\"1\" height=\"1\"/>";
    const auto nested = [&](int groups, int rects) {
        return many("<g>", groups) + many(rect, rects) + many("</g>", groups) + "</svg>";
    };
    std::string rules;
    for (int i = 0; i < 50; ++i) rules += "g:has(.z" + std::to_string(i) + ") rect{fill:red}";
    const std::string longGradient =
        "<linearGradient id=\"g\" gradientTransform=\"" + many("scale(1) ", 100000) +
        "\"><stop/><stop offset=\"1\"/></linearGradient>" +
        many("<path d=\"M0 0h1v1z\" fill=\"url(#g)\"/>", 20000) + "</svg>";
    const std::pair<const char*, std::string> files[] = {
        {"50 rules with :has on 400 groups",
         box + "<style>" + rules + "</style>" + nested(400, 4000)},
        {"a gradientTransform of 900 KB used 20,000 times", box + longGradient},
    };
    for (const auto& [name, svg] : files) {
        RunOptions o;
        o.stepBytes = 1u << 16;
        int steps = 0;
        o.afterStep = [&] { ++steps; };
        const Drawn d = draw(store, svg, sized(100), o);
        t.check(d.error == "tooMuch", std::string(name) + ": " + d.error + d.facts);
        t.check(steps > 20, std::string(name) + " in " + std::to_string(steps) + " steps");
    }
    // One element's selectors aren't cut into steps, so they have a limit of their own
    const Drawn one =
        draw(store, box + "<style>" + rules + "</style>" + nested(1, 20000), sized(9));
    t.check(one.error == "tooMuch", "50 rules with :has on 20,000 elements: " + one.error);
    // What a :has() found is found once, so a drawing of ordinary size isn't refused for it
    const Drawn d = draw(store, box + "<style>g:has(.zz) rect{fill:red}</style>" + nested(30, 3000),
                         sized(100));
    t.check(d.error.empty(), "one rule with :has on 30 groups: " + d.error);
}

// Its progress is the bytes written of all of them, and nothing before the first row
void progress(Tally& t, Store& store) {
    Progress said;
    RunOptions o;
    o.progress = &said;
    o.stepBytes = 1000;
    int before = 0, after = 0;
    uint64_t last = 0;
    constexpr uint64_t kAll = uint64_t{300} * 200 * 4;
    o.afterStep = [&] {
        const uint64_t done = said.done(), total = said.total();
        if (!total) {
            t.check(!done && !after, std::to_string(done) + " done of no total");
            ++before;
            return;
        }
        ++after;
        t.check(total == kAll && done && done >= last && done <= total && done % (300 * 4) == 0,
                "progress " + std::to_string(done) + " of " + std::to_string(total));
        last = done;
    };
    const Drawn d = draw(store, everything(), sized(300), o);
    t.check(d.error.empty() && before > 3 && after > 20,
            "steps before the first row and after: " + std::to_string(before) + ", " +
                std::to_string(after) + d.error);
}

// When the system refuses the store a chunk, the sentence is the op's own
void refusedChunk(Tally& t) {
    if constexpr (sizeof(size_t) == 8) {
        StoreConfig c;
        c.memoryBudget = uint64_t{1} << 62;
        c.chunkSize = size_t{1} << 50;
        Store huge(c);
        const Drawn d = draw(huge, everything(), sized(1200));
        t.check(d.error == "memory", "a chunk that no computer has: " + d.error);
    }
}

// A pair for Bypass needs one input and one output that the node shows, of one type
void bypassed(Tally& t) {
    const auto port = [](ValueType type, bool internal = false) {
        PortSpec p;
        p.type = type;
        p.internal = internal;
        return p;
    };
    const auto pair = [](std::vector<PortSpec> in, std::vector<PortSpec> out) {
        OpSpec s;
        s.inputs = std::move(in);
        s.outputs = std::move(out);
        int from = -1, to = -1;
        return s.bypassPair(from, to) ? from * 10 + to : -1;
    };
    const auto bytes = port(ValueType::Bytes), image = port(ValueType::Image),
               hidden = port(ValueType::Bytes, true);
    t.check(pair({bytes}, {bytes}) == 0, "bytes in, bytes out is a pair");
    t.check(pair({bytes}, {bytes, hidden}) == 0, "an internal output isn't counted");
    t.check(pair({bytes}, {hidden, bytes}) == 1, "nor before the one shown");
    t.check(pair({bytes}, {bytes, bytes}) == -1, "two outputs are no pair");
    t.check(pair({bytes}, {hidden}) == -1, "an internal output alone is none");
    t.check(pair({bytes}, {image, hidden}) == -1, "nor two types");
    t.check(pair({bytes, bytes}, {bytes}) == -1, "nor two inputs");
}

// Places so far away that a square of them is no number: refused or left out, never read as less
// than nothing
void farAway(Tally& t, Store& store) {
    for (const std::string far : {"1e29", "1e30", "1e31", "1e200", "1e308", "1e999"})
        for (const std::string dashes :
             {"", " stroke-dasharray='3'", " pathLength='5' stroke-dasharray='1'"}) {
            const std::string pen =
                " stroke='red' stroke-width='3' stroke-linecap='round'" + dashes + "/>";
            std::string inside;
            for (const std::string path : {"M-F 0LF 9", "M0 0LF F", "M0 0CF 0 9 F 9 9",
                                           "M0 0AF F 0 0 1 9 9", "MF Fz", "MF FL9 9z"}) {
                std::string own;
                for (const char c : path) own += c == 'F' ? far : std::string(1, c);
                inside += "<path d='" + own + "'" + pen;
            }
            inside += "<circle r='" + far + "'" + pen + "<rect width='" + far +
                      "' height='9' rx='" + far + "'" + pen + "<g transform='scale(" + far +
                      ")'><rect width='1' height='1'" + pen + "</g>";
            const Drawn d =
                draw(store, kNs + "viewBox='0 0 90 90'>" + inside + "</svg>", sized(90));
            t.check(d.error.empty() || d.error == "tooMuch", far + dashes + ": " + d.error);
        }
}

// A line of a million points, each beside the last, is the shape it goes around
void millionPoints(Tally& t, Store& store) {
    const std::string box = kNs + "viewBox=\"0 0 100 100\">";
    const Drawn d =
        draw(store, box + "<path d=\"M0 10H100V60" + many("h-.0001", 1000000) + "V60H0z\"/></svg>",
             sized(200));
    t.check(
        d == draw(store, box + "<rect y=\"10\" width=\"100\" height=\"50\"/></svg>", sized(200)),
        "a path of a million points: " + d.error + d.facts);
}

// Black on white, each pixel beside the part of 32 x 32 points in it that `inside` takes. Returns
// the largest difference, of 255
int against(Store& store, const std::string& shape,
            const std::function<bool(double, double)>& inside) {
    constexpr int kSide = 40, kPoints = 32;
    const Drawn d = draw(store, kNs + "viewBox=\"0 0 40 40\">" + shape + "</svg>", sized(kSide));
    if (d.image.size() != size_t{kSide} * kSide * 4 + image::kTrailer) return 999;
    int worst = 0;
    for (int y = 0; y < kSide; ++y)
        for (int x = 0; x < kSide; ++x) {
            int in = 0;
            for (int j = 0; j < kPoints; ++j)
                for (int i = 0; i < kPoints; ++i)
                    in += inside(x + (i + 0.5) / kPoints, y + (j + 0.5) / kPoints);
            const int want = 255 - (in * 255 + kPoints * kPoints / 2) / (kPoints * kPoints);
            const int got = d.image[static_cast<size_t>((y * kSide + x) * 4)];
            worst = std::max(worst, std::abs(got - want));
        }
    return worst;
}

void curves(Tally& t, Store& store) {
    const auto round = [](double cx, double cy, double rx, double ry) {
        return [=](double x, double y) {
            return (x - cx) * (x - cx) / (rx * rx) + (y - cy) * (y - cy) / (ry * ry) <= 1;
        };
    };
    struct Shape {
        const char* name;
        std::string svg;
        std::function<bool(double, double)> inside;
    };
    const double pi = std::acos(-1.0);
    const std::string pen = " fill='none' stroke='#000' stroke-width='";
    const Shape shapes[] = {
        {"a circle", "<circle cx='20' cy='20.3' r='15.4'/>", round(20, 20.3, 15.4, 15.4)},
        {"a small one", "<circle cx='20.2' cy='20.3' r='.9'/>", round(20.2, 20.3, .9, .9)},
        {"an ellipse", "<ellipse cx='19' cy='21' rx='17.5' ry='6.2'/>", round(19, 21, 17.5, 6.2)},
        {"a turned ellipse, as two arcs",
         "<path d='M7.00961894 12.5A15 6 30 0 1 32.99038106 27.5 15 6 30 0 1 7.00961894 12.5z'/>",
         [&](double x, double y) {
             const double c = std::cos(pi / 6), s = std::sin(pi / 6), u = x - 20, v = y - 20;
             return std::pow((u * c + v * s) / 15, 2) + std::pow((v * c - u * s) / 6, 2) <= 1;
         }},
        // (40t, 80t(1 - t))
        {"a quadratic curve", "<path d='M0 0Q20 40 40 0z'/>",
         [](double x, double y) { return y <= x * (40 - x) / 20; }},
        // (40t, 40t^3)
        {"a cubic curve", "<path d='M0 0C13.333333333333334 0 26.666666666666668 0 40 40H0z'/>",
         [](double x, double y) { return y >= x * x * x / 1600; }},
        {"a ring drawn as a stroke", "<circle cx='20' cy='20' r='12'" + pen + "5'/>",
         [&](double x, double y) {
             return round(20, 20, 14.5, 14.5)(x, y) && !round(20, 20, 9.5, 9.5)(x, y);
         }},
        {"round ends", "<path d='M10 20H30' stroke-linecap='round'" + pen + "11'/>",
         [](double x, double y) {
             return std::hypot(x - std::clamp(x, 10.0, 30.0), y - 20) <= 5.5;
         }},
        {"a round corner", "<path d='M0 30H25V0' stroke-linejoin='round'" + pen + "12'/>",
         [](double x, double y) {
             return (y >= 24 && y <= 36 && x <= 25) || (x >= 19 && x <= 31 && y <= 30) ||
                    std::hypot(x - 25, y - 30) <= 6;
         }},
        {"a rectangle's round corners", "<rect x='5' y='7' width='30' height='24' rx='8' ry='5'/>",
         [](double x, double y) {
             if (x < 5 || x > 35 || y < 7 || y > 31) return false;
             const double u = (x - std::clamp(x, 13.0, 27.0)) / 8;
             const double v = (y - std::clamp(y, 12.0, 26.0)) / 5;
             return u * u + v * v <= 1;
         }},
        {"a circle that a transform draws out",
         "<circle r='1' transform='translate(20 20) scale(18 3)'/>", round(20, 20, 18, 3)},
        {"a tiny circle under a wide pen that isn't scaled",
         "<circle r='20' transform='translate(20 20) scale(.03)' "
         "vector-effect='non-scaling-stroke'" +
             pen + "20'/>",
         round(20, 20, 10.6, 10.6)},
    };
    for (const Shape& s : shapes) {
        const int worst = against(store, s.svg, s.inside);
        t.check(worst <= 6, std::string(s.name) + ": a pixel is " + std::to_string(worst) +
                                " of 255 beside its cover");
    }
    // The measure itself: a circle a tenth of a pixel larger isn't this one
    const int other = against(store, shapes[0].svg, round(20, 20.3, 15.5, 15.5));
    t.check(other > 15, "a circle a tenth of a pixel larger differs by " + std::to_string(other));
}

} // namespace

void runSvgTests(Tally& t, const std::string& opsDir) {
    StoreConfig c;
    c.memoryBudget = 512u << 20;
    c.chunkSize = 4096;
    c.spillLimit = 0;
    Store store(c);
    curves(t, store);
    anyStep(t, store, opsDir);
    cutAnywhere(t, store);
    stopsAndMemory(t, store);
    c.chunkSize = 1u << 20;
    Store large(c);
    tooMuch(t, large);
    countedWork(t, large);
    progress(t, large);
    refusedChunk(t);
    bypassed(t);
    farAway(t, large);
    millionPoints(t, large);
}

} // namespace bineye::bitsmixer::test

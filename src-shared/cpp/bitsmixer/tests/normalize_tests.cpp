// Unicode normalisation against the UCD's own conformance file (ENGINE.md, "Normalisation"):
// src-shared/unicode/ucd/NormalizationTest.txt, read at test time, never turned into vectors.
// - Every line of every part: its five columns under NFC, NFD, NFKC and NFKD, the file's
//   invariants (c2 == toNFC(c1) == toNFC(c2) == toNFC(c3), and so on), by unicode::normalize on
//   the whole column and by a Normalizer fed one code point a step.
// - Every code point the file's Part 1 doesn't list (all of them but the surrogates, assigned or
//   not): its own normal form in all four, the file's second rule.
// - Normalise Unicode itself on each part: each column's lines joined by line breaks (a boundary in
//   every form), run whole, in 7-byte pieces and in random pieces, against the expected column
//   joined the same way.
// - Remove Diacritics, with Keep the Greek dialytika off and on, in steps of one code point and of
//   random sizes against the text removed whole.
// Each part and form is a report line (op "normalization-test"), compared between native and
// WebAssembly.
#include "check.h"
#include "core/rope.h"
#include "core/store.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "text/unicode.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

using Cps = std::vector<uint32_t>;

const char* const kFormIds[] = {"nfc", "nfd", "nfkc", "nfkd"};
const unicode::Form kForms[] = {unicode::Form::NFC, unicode::Form::NFD, unicode::Form::NFKC,
                                unicode::Form::NFKD};

struct Line {
    Cps c[5];
};

struct Part {
    std::string name;
    std::vector<Line> lines;
};

Cps column(const std::string& s) {
    Cps out;
    std::istringstream in(s);
    std::string h;
    while (in >> h) out.push_back(static_cast<uint32_t>(std::stoul(h, nullptr, 16)));
    return out;
}

std::string hexOf(const Cps& cps) {
    std::string s;
    char b[12];
    for (uint32_t c : cps) {
        std::snprintf(b, sizeof b, "%s%04X", s.empty() ? "" : " ", c);
        s += b;
    }
    return s;
}

std::string utf8Of(const Cps& cps) {
    std::string s;
    for (uint32_t c : cps) unicode::append(s, c);
    return s;
}

// The file's invariants: the column each column normalises to, by form
int expectedColumn(int form, int col) {
    switch (form) {
    case 0: // NFC: c2 for c1..c3, c4 for c4 and c5
        return col < 3 ? 1 : 3;
    case 1: // NFD: c3 for c1..c3, c5 for c4 and c5
        return col < 3 ? 2 : 4;
    case 2: // NFKC: c4
        return 3;
    default: // NFKD: c5
        return 4;
    }
}

std::string fnv(const std::string& s) {
    uint64_t h = 1469598103934665603ull;
    for (unsigned char c : s) {
        h ^= c;
        h *= 1099511628211ull;
    }
    char buf[17];
    std::snprintf(buf, sizeof buf, "%016llx", static_cast<unsigned long long>(h));
    return buf;
}

std::string readAll(const Rope& r) {
    std::string s(static_cast<size_t>(r.size()), '\0');
    if (!s.empty()) r.read(0, s.size(), reinterpret_cast<uint8_t*>(s.data()));
    return s;
}

} // namespace

void runNormalizationTests(Tally& t, const std::string& opsDir, std::ofstream* report) {
    const std::string path = opsDir + "/../unicode/ucd/NormalizationTest.txt";
    std::ifstream f(path, std::ios::binary);
    if (!t.check(f.good(), "normalization: the file is there (" + path + ")")) return;
    std::string first;
    std::getline(f, first);
    t.check(first.find(unicode::version()) != std::string::npos,
            "normalization: the file is the tables' version (" + first + ")");

    std::vector<Part> parts;
    std::set<uint32_t> part1;
    for (std::string line; std::getline(f, line);) {
        auto hash = line.find('#');
        if (hash != std::string::npos) line.resize(hash);
        if (line.find_first_not_of(" \t\r") == std::string::npos) continue;
        if (line[0] == '@') {
            parts.push_back({line.substr(1, line.find_first_of(" \t\r") - 1), {}});
            continue;
        }
        if (parts.empty()) continue;
        Line l;
        size_t at = 0;
        for (int k = 0; k < 5; ++k) {
            size_t semi = line.find(';', at);
            l.c[k] = column(line.substr(at, semi - at));
            at = semi + 1;
        }
        if (parts.back().name == "Part1" && l.c[0].size() == 1) part1.insert(l.c[0][0]);
        parts.back().lines.push_back(std::move(l));
    }
    t.check(parts.size() >= 4, "normalization: the file has its parts 0 to 3");

    StoreConfig sc;
    sc.spill = false;
    Store store(sc);
    const OpSpec* op = findOp("text.unicode.normalize");
    t.check(op != nullptr, "normalization: Normalise Unicode is in the table");

    size_t lines = 0;
    for (const Part& part : parts) {
        for (int fi = 0; fi < 4; ++fi) {
            int bad = 0;
            std::string outputs;
            unicode::Normalizer stepped(kForms[fi]);
            for (const Line& l : part.lines) {
                for (int col = 0; col < 5; ++col) {
                    const Cps& want = l.c[expectedColumn(fi, col)];
                    Cps whole = unicode::normalize(l.c[col], kForms[fi]);
                    Cps steps;
                    for (uint32_t c : l.c[col]) {
                        stepped.push(c);
                        stepped.take(steps, false);
                    }
                    stepped.take(steps, true);
                    if (whole != want || steps != want) {
                        if (++bad <= 5) {
                            std::printf("  %s %s of %s: %s (in steps %s), not %s\n",
                                        part.name.c_str(), kFormIds[fi], hexOf(l.c[col]).c_str(),
                                        hexOf(whole).c_str(), hexOf(steps).c_str(),
                                        hexOf(want).c_str());
                        }
                    }
                    outputs += hexOf(whole) + ";";
                }
            }
            std::string what = std::string("normalization: ") + part.name + ", " + kFormIds[fi];
            t.check(bad == 0, what + ": " + std::to_string(bad) + " lines differ");

            // The op on each column's lines joined by line breaks, whole and in pieces
            int opBad = 0;
            if (op) {
                for (int col = 0; col < 5; ++col) {
                    std::string in, want;
                    for (const Line& l : part.lines) {
                        in += utf8Of(l.c[col]) + "\n";
                        want += utf8Of(l.c[expectedColumn(fi, col)]) + "\n";
                    }
                    RunInputs ins;
                    ins["in"] = ropeFromBytes(store, reinterpret_cast<const uint8_t*>(in.data()),
                                              in.size());
                    RawParams params{{"form", RawParam::ofString(kFormIds[fi])}};
                    for (int feed = 0; feed < 3; ++feed) {
                        RunOptions o;
                        if (feed == 1) o.feed = {FeedPlan::Kind::Fixed, 7, 0};
                        if (feed == 2) o.feed = {FeedPlan::Kind::Random, 4096, 77u + col};
                        std::string got = readAll(runOp(store, *op, params, ins, o).outputs.at(0));
                        if (got != want) ++opBad;
                    }
                }
            }
            t.check(opBad == 0, what + ": Normalise Unicode on the part's columns, " +
                                    std::to_string(opBad) + " runs differ");
            if (report && report->is_open()) {
                *report << json{{"op", "normalization-test"},
                                {"file", "unicode/ucd/NormalizationTest.txt"},
                                {"case", part.name + ", " + kFormIds[fi]},
                                {"result",
                                 {{"lines", part.lines.size()}, {"outputs", fnv(outputs)}}}}
                               .dump()
                        << "\n";
            }
        }
        lines += part.lines.size();
    }

    // The file's second rule, for every code point Part 1 doesn't list
    size_t single = 0;
    for (int fi = 0; fi < 4; ++fi) {
        unicode::Normalizer nz(kForms[fi]);
        Cps out;
        int bad = 0;
        for (uint32_t cp = 0; cp <= 0x10FFFF; ++cp) {
            if ((cp >= 0xD800 && cp <= 0xDFFF) || part1.count(cp)) continue;
            out.clear();
            nz.push(cp);
            nz.take(out, true);
            if (out.size() != 1 || out[0] != cp) {
                if (++bad <= 5) std::printf("  U+%04X isn't its own %s\n", cp, kFormIds[fi]);
            }
            if (fi == 0) ++single;
        }
        t.check(bad == 0, std::string("normalization: every code point not in Part 1 is its own ") +
                              kFormIds[fi] + ", " + std::to_string(bad) + " aren't");
    }
    if (report && report->is_open()) {
        *report << json{{"op", "normalization-test"},
                        {"file", "unicode/ucd/NormalizationTest.txt"},
                        {"case", "the code points not in Part 1"},
                        {"result", {{"codePoints", single}}}}
                       .dump()
                << "\n";
    }
    // Remove Diacritics in steps, with Keep the Greek dialytika off and on: steps of one code
    // point and of random sizes give the text removed whole. The texts: each part's columns joined
    // by line breaks, the vectors' long text, and a dropped mark of class 0 between two code
    // points that compose (a Hangul leading consonant and a vowel, Tamil's two halves of a vowel
    // sign), which must not cut the text, or the pair would compose in one run and not the other
    {
        std::vector<std::pair<std::string, Cps>> texts = {
            {"L U+0941 V", {0x1100, 0x0941, 0x1161}},
            {"Tamil", {0x0B95, 0x0BC6, 0x0941, 0x0BBE}},
            {"Tibetan", {0x0061, 0x0F76, 0x0308, 0x0062}},
            {"marks", {0x0065, 0x0301, 0x0941, 0x0941, 0x0300}},
            {"Greek", {0x03B9, 0x0344, 0x0020, 0x1FD2, 0x03CA, 0x0301, 0x0020, 0x0399, 0x0308}}};
        for (const Part& part : parts) {
            for (int col = 0; col < 5; ++col) {
                Cps joined;
                for (const Line& l : part.lines) {
                    joined.insert(joined.end(), l.c[col].begin(), l.c[col].end());
                    joined.push_back(0x0A);
                }
                texts.push_back({part.name + " c" + std::to_string(col + 1), std::move(joined)});
            }
        }
        {
            const std::string longPath =
                opsDir + "/text/remove-diacritics/vectors/vietnamese-typed.txt";
            std::ifstream lf(longPath, std::ios::binary);
            std::string bytes((std::istreambuf_iterator<char>(lf)),
                              std::istreambuf_iterator<char>());
            Cps cps = unicode::codePoints(bytes);
            t.check(cps.size() > 65536,
                    "normalization: the vectors' long text is there (" + longPath + ")");
            texts.push_back({"the long text", std::move(cps)});
        }
        uint64_t rng = 0x9E3779B97F4A7C15ull;
        auto next = [&rng](uint32_t n) {
            rng = rng * 6364136223846793005ull + 1442695040888963407ull;
            return static_cast<uint32_t>(rng >> 33) % n;
        };
        int bad = 0;
        size_t runs = 0;
        for (bool keep : {false, true}) {
            for (const auto& [name, text] : texts) {
                Cps whole = unicode::normalize(text, unicode::Form::NFC, true, keep);
                for (int random = 0; random < 2; ++random) {
                    unicode::Normalizer nz(unicode::Form::NFC, true, keep);
                    Cps steps;
                    for (size_t i = 0; i < text.size();) {
                        size_t n = random ? 1 + next(64) : 1;
                        for (size_t e = std::min(text.size(), i + n); i < e; ++i) nz.push(text[i]);
                        nz.take(steps, false);
                    }
                    nz.take(steps, true);
                    ++runs;
                    if (steps != whole && ++bad <= 5) {
                        std::printf(
                            "  Remove Diacritics (dialytika %s) of %s, %s steps: differs "
                            "from whole\n",
                            keep ? "kept" : "dropped", name.c_str(),
                            random ? "random" : "one-code-point");
                    }
                }
            }
        }
        t.check(bad == 0,
                "normalization: Remove Diacritics in steps of one code point and of "
                "random sizes is the same as whole, with the dialytika kept and "
                "dropped, " +
                    std::to_string(bad) + " of " + std::to_string(runs) + " runs differ");
    }
    std::printf("normalization: %zu lines in %zu parts, %zu code points not in Part 1\n", lines,
                parts.size(), single);
}

} // namespace bineye::bitsmixer::test

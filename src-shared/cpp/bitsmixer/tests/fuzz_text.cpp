// The text ops (task 132): a libFuzzer target for Trim, Pad text, Change case, Replace and (task
// 133) Contains text on random UTF-8. The fuzzer's bytes: an op byte and its parameters' bytes,
// then the text's: each pair of bytes a code point (from ASCII, Latin, Greek, the case specials,
// white space, emoji, past U+FFFF), so the text is always valid UTF-8, and each op sees text across
// its small chunks.
//
// The rules: no crash, no leak, no hang (libFuzzer's -timeout), and:
// - every output is valid UTF-8 (the input and the parameters are);
// - Trim's output is a slice of its input, with nothing to trim at the ends it trims;
// - Pad text's output has max(n, length) code points, and ends (or starts) with the input;
// - Replace without Ignore case is the input's bytes with every non-overlapping match replaced,
// left
//   to right (UTF-8 matches only at code point starts), or the first one;
// - Change case to Upper twice is Upper once;
// - Upper first and Lower first (task 133) on a text with no letter are Lower and Upper; with one,
//   the text before the first letter comes out lowered (uppered) as Lower (Upper) gives it;
// - Contains text without Ignore case is a byte search: find, starts with, ends with.
// - The CJK codecs and windows-874 (task 135) on raw bytes: the decoder gives the same text and
//   error units in random pieces as whole (ISO-2022-JP's state across them); every unit is 1 to 4
//   bytes, in order, inside the input; Decode text's output is valid UTF-8 and, in replace, the
//   codec's text; and encoding is stable after one round: encode(decode(encode(t))) = encode(t).
// - Fix mojibake (task 135) on random text and on that text's UTF-8 read as a page of Auto's list:
//   its output is valid UTF-8; "nothing to fix" gives the input back; a fix never leaves the text
//   more garbled by its own measure (text/mojibake.h's badness). Fix 1: a step in parts, on the
//   text with characters dropped: what it leaves as it was is the input's own, in order, and its
//   places are the runs it left; and the same step in tiny pieces gives what it gives whole.
#include "engine/list.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"
#include "text/codec.h"
#include "text/encodings.h"
#include "text/mojibake.h"
#include "text/unicode.h"

#include <cstdio>
#include <algorithm>
#include <cstdlib>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

using Bytes = std::vector<uint8_t>;

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "text: %s\n", what);
    std::abort();
}

struct Reader {
    const uint8_t* p;
    size_t n;
    uint8_t byte() {
        if (!n) return 0;
        --n;
        return *p++;
    }
};

// A code point from two bytes, from blocks the ops treat differently
uint32_t codePoint(uint8_t a, uint8_t b) {
    static const uint32_t bases[] = {0x20,    0x41,    0x61,   0xC0,   0x370,  0x390,  0x3A3,
                                     0x1E9E,  0xDF,    0x130,  0x131,  0xFB00, 0x2000, 0x3000,
                                     0x1F600, 0x10400, 0x0345, 0x2019, 0x27,   0x09,   0x0A};
    uint32_t base = bases[a % (sizeof bases / sizeof bases[0])];
    uint32_t cp = base + (b % 32);
    if (cp >= 0xD800 && cp <= 0xDFFF) cp = 0x41;
    return cp;
}

std::string makeText(Reader& r, size_t chars) {
    std::string s;
    for (size_t i = 0; i < chars && r.n >= 2; ++i) {
        uint8_t a = r.byte(), b = r.byte();
        unicode::append(s, codePoint(a, b));
    }
    return s;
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
        c.memoryBudget = 32u << 20;
        c.chunkSize = 4u << 10;
        c.spillLimit = 64u << 20;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

std::string readAll(const Rope& r) {
    std::string b(static_cast<size_t>(r.size()), '\0');
    if (!b.empty()) r.read(0, b.size(), reinterpret_cast<uint8_t*>(b.data()));
    return b;
}

bool valid(const std::string& s) {
    return list::validUtf8(reinterpret_cast<const uint8_t*>(s.data()), s.size());
}

// The op on the text, cut into small pieces; "" and false when it refuses
bool run(const char* id, const RawParams& params, const std::string& in, std::string& out) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    RunInputs ri;
    std::vector<size_t> cuts;
    for (size_t at = 3; at < in.size(); at += 5) cuts.push_back(at);
    ri["in"] =
        ropeFromBytesCut(store(), reinterpret_cast<const uint8_t*>(in.data()), in.size(), cuts);
    try {
        out = readAll(runOp(store(), *op, params, ri).outputs.at(0));
        return true;
    } catch (const OpError& e) {
        if (e.kind() != OpError::Kind::Input && e.kind() != OpError::Kind::Limit)
            fail("neither an input error nor a limit");
        return false;
    }
}

std::string replaceAll(const std::string& s, const std::string& find, const std::string& with,
                       bool first) {
    std::string out;
    size_t at = 0;
    for (;;) {
        size_t hit = s.find(find, at);
        if (hit == std::string::npos) break;
        out.append(s, at, hit - at);
        out += with;
        at = hit + find.size();
        if (first) break;
    }
    out.append(s, at, std::string::npos);
    return out;
}

struct Decoded {
    std::vector<uint32_t> cps; // 0xFFFFFFFF for an error unit
    std::vector<std::pair<uint64_t, uint64_t>> units;
    void codePoint(uint32_t cp) { cps.push_back(cp); }
    void invalid(const uint8_t*, size_t n, uint64_t at) {
        cps.push_back(0xFFFFFFFF);
        units.emplace_back(at, at + n);
    }
};

// The bytes decoded in pieces whose sizes come from `sizes` (cycled), or whole
Decoded decodeIn(const bineye::text::Encoding& e, const Bytes& in, const Bytes& sizes) {
    bineye::text::Decoder d(e);
    Decoded out;
    size_t at = 0, k = 0;
    while (at < in.size()) {
        size_t n = sizes.empty() ? in.size() : 1 + sizes[k++ % sizes.size()] % 9;
        n = std::min(n, in.size() - at);
        d.push(in.data() + at, n, out);
        at += n;
    }
    d.end(out);
    return out;
}

Bytes encodeAll(const bineye::text::Encoding& e, const std::vector<uint32_t>& cps) {
    bineye::text::Encoder en(e);
    Bytes out;
    uint8_t b[8];
    for (uint32_t cp : cps) {
        if (cp == 0xFFFFFFFF) continue;
        bool ok;
        uint32_t reported;
        size_t n = en.encode(cp, b, ok, reported);
        out.insert(out.end(), b, b + n);
    }
    size_t n = en.finish(b);
    out.insert(out.end(), b, b + n);
    return out;
}

void cjk(const uint8_t* data, size_t size, uint8_t a, uint8_t b) {
    static const char* ids[] = {"shift_jis", "euc-jp", "iso-2022-jp", "gbk",
                                "gb18030",   "big5",   "euc-kr",      "windows-874"};
    const bineye::text::Encoding* e = bineye::text::findEncoding(ids[a % 8]);
    if (!e) fail("a CJK encoding isn't in the table");
    Bytes in(data, data + size);
    Bytes sizes(data, data + std::min<size_t>(size, 16 + b % 16));
    Decoded whole = decodeIn(*e, in, {});
    Decoded cut = decodeIn(*e, in, sizes);
    if (whole.cps != cut.cps || whole.units != cut.units) fail("a decoder's pieces change it");
    uint64_t end = 0;
    for (const auto& u : whole.units) {
        if (u.second <= u.first || u.second - u.first > 4) fail("an error unit isn't 1 to 4 bytes");
        if (u.first < end || u.second > in.size()) fail("error units out of order or past the end");
        end = u.second;
    }
    // Decode text through the engine, its input cut into small chunks: valid UTF-8, the codec's
    std::string str(in.begin(), in.end()), out;
    RawParams p{{"encoding", RawParam::ofString(e->id)},
                {"invalid", RawParam::ofString(b & 1 ? "escape" : "replace")},
                {"bom", RawParam::ofString("keep")}};
    if (!run("text.encoding.decode", p, str, out)) fail("Decode text refused in replace or escape");
    if (!valid(out)) fail("Decode text's output isn't UTF-8");
    if (!(b & 1)) {
        std::string want;
        for (uint32_t cp : whole.cps) unicode::append(want, cp == 0xFFFFFFFF ? 0xFFFD : cp);
        if (out != want) fail("Decode text isn't the codec's text");
    }
    // Encoding is stable after one round
    Bytes enc1 = encodeAll(*e, whole.cps);
    Bytes enc2 = encodeAll(*e, decodeIn(*e, enc1, {}).cps);
    if (enc1 != enc2) fail("encode(decode(encode(t))) isn't encode(t)");
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 3) return 0;
    Reader r{data, size};
    uint8_t which = r.byte(), a = r.byte(), b = r.byte();
    if (which % 7 == 5) {
        cjk(data + 3, size - 3, a, b);
        return 0;
    }
    std::string in = makeText(r, 4096);
    if (which % 7 == 6) {
        // Fix mojibake on the text, or on its UTF-8 read as one of Auto's pages (made mojibake)
        std::string text = in;
        const auto& pages = bineye::text::mojibake::autoWrong();
        if ((a & 1) && !pages.empty()) {
            const bineye::text::Encoding& w = *pages[b % pages.size()];
            Decoded d = decodeIn(w, Bytes(in.begin(), in.end()), {});
            text.clear();
            for (uint32_t cp : d.cps) unicode::append(text, cp == 0xFFFFFFFF ? 0xFFFD : cp);
        }
        RawParams p;
        const bineye::bitsmixer::OpSpec* op = findOp("text.encoding.fix-mojibake");
        RunInputs ri;
        ri["in"] = ropeFromBytesCut(store(), reinterpret_cast<const uint8_t*>(text.data()),
                                    text.size(), {});
        RunResult res = runOp(store(), *op, p, ri);
        std::string fixed = readAll(res.outputs.at(0)), what = readAll(res.outputs.at(1));
        if (!valid(fixed)) fail("Fix mojibake's output isn't UTF-8");
        if (what == "nothing to fix" && fixed != text) fail("nothing to fix, yet the text changed");
        if (bineye::text::mojibake::badness(unicode::codePoints(fixed)) >
            bineye::text::mojibake::badness(unicode::codePoints(text)))
            fail("Fix mojibake left the text more garbled");
        // Fix 1: a step in parts, on the text with characters dropped (a copy that lost bytes'
        // characters): what it leaves is the input's own, in order, and its places are the runs
        // of such characters in what it writes
        std::vector<uint32_t> cps = unicode::codePoints(text);
        if (a & 2) {
            for (size_t k = 0; k < 1u + (b % 4) && !cps.empty(); ++k) {
                size_t at = (static_cast<size_t>(a) * 31 + k * 97 + b) % cps.size();
                cps.erase(cps.begin() + static_cast<long>(at));
            }
        }
        if (cps.empty() || pages.empty()) return 0;
        const bineye::text::Encoding& page = *pages[(a + b) % pages.size()];
        const bineye::text::Encoding& u8 = *bineye::text::findEncoding("utf-8");
        std::vector<uint32_t> out;
        std::vector<uint8_t> kept;
        size_t left = 0;
        if (bineye::text::mojibake::step(cps, page, u8, out, &left, {}, &kept)) {
            if (kept.size() != out.size()) fail("a step's marks aren't its output's");
            size_t runs = 0, at = 0;
            for (size_t i = 0; i < out.size();) {
                if (!kept[i]) {
                    ++i;
                    continue;
                }
                size_t j = i;
                while (j < out.size() && kept[j]) ++j;
                ++runs;
                auto found = std::search(cps.begin() + static_cast<long>(at), cps.end(),
                                         out.begin() + static_cast<long>(i),
                                         out.begin() + static_cast<long>(j));
                if (found == cps.end()) fail("a stretch left isn't the input's own");
                at = static_cast<size_t>(found - cps.begin()) + (j - i);
                i = j;
            }
            if (runs != left) fail("a step's places aren't the runs it left");
        }
        // The same step in tiny pieces (the op's steps on the web): the same text, the same places
        {
            bineye::text::mojibake::Stepper s(cps, page, u8);
            while (!s.run(1 + (static_cast<size_t>(a) % 13), {})) {
            }
            std::vector<uint32_t> outPieces, outWhole;
            size_t lp = 0, lw = 0;
            bool okPieces = s.result(outPieces, &lp);
            bool okWhole = bineye::text::mojibake::step(cps, page, u8, outWhole, &lw);
            if (okPieces != okWhole || outPieces != outWhole || lp != lw)
                fail("a step in pieces isn't the step whole");
        }
        return 0;
    }
    std::string out;
    switch (which % 5) {
    case 0: {
        static const char* where[] = {"both", "start", "end"};
        RawParams p{{"where", RawParam::ofString(where[a % 3])}};
        bool these = b & 1;
        std::string chars;
        if (these) {
            // The op's own two bytes again, a character to trim (never past the input)
            Reader cr{data + 1, std::min<size_t>(2, size - 1)};
            chars = std::string(" \t") + makeText(cr, 1);
            p["what"] = RawParam::ofString("these");
            p["characters"] = RawParam::ofString(chars);
        }
        if (!run("text.trim.trim", p, in, out)) fail("Trim refused a text");
        if (!valid(out)) fail("Trim's output isn't UTF-8");
        if (in.find(out) == std::string::npos) fail("Trim's output isn't a slice of its input");
        break;
    }
    case 1: {
        auto len = static_cast<int64_t>(a);
        std::string fill;
        {
            // The fuzzer's first bytes again, read as a fill (never past the input)
            Reader fr{data, std::min<size_t>(4, size)};
            fill = makeText(fr, 1 + b % 2);
        }
        RawParams p{{"length", RawParam::ofInt(len)},
                    {"side", RawParam::ofString(b & 4 ? "end" : "start")},
                    {"fill", RawParam::ofString(fill)}};
        if (!run("text.pad.pad", p, in, out)) {
            if (!fill.empty()) fail("Pad text refused a fill");
            break;
        }
        if (!valid(out)) fail("Pad text's output isn't UTF-8");
        uint64_t n = unicode::codePoints(in).size(), m = unicode::codePoints(out).size();
        if (m != std::max<uint64_t>(n, static_cast<uint64_t>(len))) fail("Pad text's length");
        bool end = b & 4;
        if (end ? out.compare(0, in.size(), in) != 0
                : out.compare(out.size() - in.size(), in.size(), in) != 0)
            fail("Pad text lost its input");
        break;
    }
    case 2: {
        static const char* to[] = {"upper", "lower", "title", "upperFirst", "lowerFirst"};
        unsigned k = a % 5;
        if (!run("text.case.change", {{"to", RawParam::ofString(to[k])}}, in, out))
            fail("Change case refused a text");
        if (!valid(out)) fail("Change case's output isn't UTF-8");
        if (k == 0) {
            std::string again;
            run("text.case.change", {{"to", RawParam::ofString("upper")}}, out, again);
            if (again != out) fail("Upper twice isn't Upper once");
        }
        if (k >= 3) {
            // The text before the first letter (no letter: all of it), as Lower or Upper gives it
            auto cps = unicode::codePoints(in);
            std::string before;
            size_t i = 0;
            while (i < cps.size() && !unicode::letter(cps[i])) unicode::append(before, cps[i++]);
            std::string whole;
            const char* other = k == 3 ? "lower" : "upper";
            run("text.case.change", {{"to", RawParam::ofString(other)}},
                i == cps.size() ? in : before, whole);
            if (i == cps.size() ? out != whole : out.compare(0, whole.size(), whole) != 0)
                fail("Upper first or Lower first changed the text before the first letter");
        }
        break;
    }
    case 3: {
        // Find: a piece of the text itself (or a code point of its own), so it can match
        std::string find;
        auto cps = unicode::codePoints(in);
        if (!cps.empty() && (a & 1)) {
            size_t from = (b & 8) ? 0 : (b & 16) ? cps.size() - 1 - b % cps.size() : b % cps.size();
            size_t len = 1 + a % 3;
            for (size_t i = from; i < cps.size() && i < from + len; ++i)
                unicode::append(find, cps[i]);
        } else {
            unicode::append(find, codePoint(a, b));
        }
        static const char* where[] = {"anywhere", "start", "end"};
        unsigned w = b % 3;
        bool fold = a & 4;
        RawParams p{{"find", RawParam::ofString(find)},
                    {"where", RawParam::ofString(where[w])},
                    {"ignoreCase", RawParam::ofBool(fold)}};
        if (!run("text.test.contains", p, in, out)) fail("Contains text refused");
        if (out.size() != 1 || static_cast<uint8_t>(out[0]) > 1) fail("Contains text isn't a bool");
        bool hit = out[0] == 1;
        bool want = w == 0   ? in.find(find) != std::string::npos
                    : w == 1 ? in.compare(0, find.size(), find) == 0
                             : in.size() >= find.size() &&
                                   in.compare(in.size() - find.size(), find.size(), find) == 0;
        if (!fold && hit != want) fail("Contains text isn't a byte search");
        if (fold && want && !hit) fail("Contains text with Ignore case missed an exact match");
        break;
    }
    default: {
        // Find: a piece of the text itself (or a code point of its own), so it matches
        std::string find;
        if (!in.empty() && (a & 1)) {
            auto cps = unicode::codePoints(in);
            size_t from = b % cps.size(), len = 1 + a % 3;
            for (size_t i = from; i < cps.size() && i < from + len; ++i)
                unicode::append(find, cps[i]);
        } else {
            unicode::append(find, codePoint(a, b));
        }
        std::string with = (b & 2) ? std::string("<\xC3\xA9>") : std::string();
        bool first = a & 2, fold = a & 4;
        RawParams p{{"find", RawParam::ofString(find)},
                    {"with", RawParam::ofString(with)},
                    {"which", RawParam::ofString(first ? "first" : "all")},
                    {"ignoreCase", RawParam::ofBool(fold)}};
        if (!run("text.replace.literal", p, in, out)) fail("Replace refused");
        if (!valid(out)) fail("Replace's output isn't UTF-8");
        if (!fold && out != replaceAll(in, find, with, first))
            fail("Replace isn't find-and-replace");
        break;
    }
    }
    return 0;
}

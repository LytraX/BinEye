// The text ops' speed numbers (never in CI): `--bench-text <out.json>` in the test runner, natively
// and in WebAssembly, each op run whole by runOp on values made in memory:
// - Decode text and Encode text on 100 MB of Japanese (the corpus's ja.txt repeated) in Shift_JIS
//   and in gb18030;
// - Find all with a bytes pattern (\x89PNG) on 100 MB of random bytes with PNG signatures planted;
// - Detect encoding on 64 KiB of the Japanese in Shift_JIS (the median of 21 runs);
// - Fix mojibake on 10 MB of the corpus's French read as Windows-1252.
// Times are wall clock, the median of 3 runs (21 for Detect), in ms, with MB/s.
#include "check.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"
#include "text/codec.h"
#include "text/encodings.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cstring>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <random>
#include <sstream>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

using Bytes = std::vector<uint8_t>;
using Clock = std::chrono::steady_clock;

std::string readFile(const std::filesystem::path& p) {
    std::ifstream f(p, std::ios::binary);
    std::stringstream ss;
    ss << f.rdbuf();
    return ss.str();
}

std::vector<uint32_t> codePointsOf(const std::string& s) {
    struct C {
        std::vector<uint32_t> v;
        void codePoint(uint32_t cp) { v.push_back(cp); }
        void invalid(const uint8_t*, size_t, uint64_t) { v.push_back(0xFFFD); }
    } c;
    text::Decoder d(*text::findEncoding("utf-8"));
    d.push(reinterpret_cast<const uint8_t*>(s.data()), s.size(), c);
    d.end(c);
    return c.v;
}

Bytes encodeAll(const char* id, const std::vector<uint32_t>& cps) {
    text::Encoder e(*text::findEncoding(id));
    Bytes out;
    uint8_t b[8];
    for (uint32_t cp : cps) {
        bool ok = true;
        uint32_t r = 0;
        size_t n = e.encode(cp, b, ok, r);
        out.insert(out.end(), b, b + n);
    }
    size_t n = e.finish(b);
    out.insert(out.end(), b, b + n);
    return out;
}

// `unit` repeated to about `size` bytes
Bytes repeated(const Bytes& unit, size_t size) {
    Bytes out;
    out.reserve(size + unit.size());
    while (out.size() < size) out.insert(out.end(), unit.begin(), unit.end());
    return out;
}

double ms(Clock::time_point a, Clock::time_point b) {
    return std::chrono::duration<double, std::milli>(b - a).count();
}

// The op on the bytes (its input typed `type`), whole: the median of `runs` times, its first
// output's size
json timeOp(Store& store, const char* opId, const RawParams& params, const Bytes& in,
            ValueType type, int runs) {
    const OpSpec* op = findOp(opId);
    std::vector<double> t;
    uint64_t outSize = 0;
    for (int k = 0; k < runs; ++k) {
        RunInputs ri;
        ri["in"] = ropeFromBytes(store, in.data(), in.size());
        RunOptions o;
        o.inputTypes["in"] = VType(type);
        auto a = Clock::now();
        RunResult r = runOp(store, *op, params, ri, o);
        auto b = Clock::now();
        t.push_back(ms(a, b));
        outSize = r.outputs.at(0).size();
    }
    std::sort(t.begin(), t.end());
    double med = t[t.size() / 2];
    return {{"op", opId},
            {"inBytes", in.size()},
            {"outBytes", outSize},
            {"ms", med},
            {"MBps", med > 0 ? (in.size() / 1e6) / (med / 1000) : 0}};
}

} // namespace

void runTextBench(const std::string& opsDir, const std::string& path) {
    StoreConfig c;
    c.memoryBudget = 3ull << 30;
    c.spillLimit = 0;
    Store store(c);
    std::filesystem::path corpus = std::filesystem::path(opsDir) / ".." / "encodings" / "corpus";
    auto ja = codePointsOf(readFile(corpus / "ja.txt"));
    auto fr = readFile(corpus / "fr.txt");
    json results = json::array();
    const size_t big = 100u * 1000 * 1000;
    for (const char* id : {"shift_jis", "gb18030"}) {
        Bytes bytes = repeated(encodeAll(id, ja), big);
        // The same text as UTF-8, for Encode text
        Bytes utf8 = repeated(encodeAll("utf-8", ja), big);
        RawParams p{{"encoding", RawParam::ofString(id)}};
        json d = timeOp(store, "text.encoding.decode", p, bytes, ValueType::Bytes, 3);
        d["case"] = std::string("decode 100 MB of Japanese, ") + id;
        results.push_back(d);
        json e = timeOp(store, "text.encoding.encode", p, utf8, ValueType::Text, 3);
        e["case"] = std::string("encode 100 MB of Japanese, ") + id;
        results.push_back(e);
        std::printf("%s: decode %.0f ms, encode %.0f ms\n", id, d["ms"].get<double>(),
                    e["ms"].get<double>());
    }
    {
        // Random bytes with a PNG signature every 64 KiB or so
        Bytes bin(big);
        std::mt19937_64 rng(135);
        for (size_t i = 0; i + 8 <= bin.size(); i += 8) {
            uint64_t v = rng();
            std::memcpy(&bin[i], &v, 8);
        }
        const uint8_t png[8] = {0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};
        size_t planted = 0;
        for (size_t at = 1000; at + 8 < bin.size(); at += 65537, ++planted)
            std::memcpy(&bin[at], png, 8);
        RawParams p{{"pattern", RawParam::ofString("\\x89PNG")}};
        json f = timeOp(store, "text.regex.find", p, bin, ValueType::Bytes, 3);
        f["case"] = "Find all \\x89PNG on 100 MB of bytes, " + std::to_string(planted) + " planted";
        results.push_back(f);
        std::printf("find all: %.0f ms\n", f["ms"].get<double>());
    }
    {
        Bytes sjis = encodeAll("shift_jis", ja);
        Bytes sample = repeated(sjis, 64 * 1024);
        sample.resize(64 * 1024);
        json d = timeOp(store, "text.encoding.detect", {}, sample, ValueType::Bytes, 21);
        d["case"] = "Detect encoding on 64 KiB of Japanese in Shift_JIS";
        results.push_back(d);
        std::printf("detect: %.2f ms\n", d["ms"].get<double>());
    }
    {
        // French read as Windows-1252: each byte of its UTF-8 the character Windows-1252 has
        auto frCps = codePointsOf(fr);
        Bytes u8 = encodeAll("utf-8", frCps);
        const text::Encoding& w = *text::findEncoding("windows-1252");
        std::string moji;
        for (uint8_t b : u8) {
            uint32_t cp = b < 0x80 ? b : w.upper[b - 0x80];
            uint8_t o[4];
            moji.append(reinterpret_cast<const char*>(o), text::utf8Of(cp, o));
        }
        Bytes unit(moji.begin(), moji.end());
        Bytes ten = repeated(unit, 10u * 1000 * 1000);
        json m = timeOp(store, "text.encoding.fix-mojibake", {}, ten, ValueType::Text, 3);
        m["case"] = "Fix mojibake on 10 MB of French read as Windows-1252";
        results.push_back(m);
        std::printf("fix mojibake: %.0f ms\n", m["ms"].get<double>());
    }
    std::ofstream out(path, std::ios::binary);
    out << results.dump(1) << "\n";
}

} // namespace bineye::bitsmixer::test

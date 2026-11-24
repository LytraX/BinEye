// Doubles as text and back (task 137 fix 1; bineye/core/floats.h):
// - floats-vectors.json (scripts/bitsmixer/floats-oracle.py, Python's repr() and float()): every
//   machine, the Mac too;
// - where std::to_chars and std::from_chars build (Windows, Linux, WebAssembly; not Apple's below
//   macOS 26), floats.h against them: the vectors, 10^7 random doubles' bit patterns (shortest and
//   scientific) and 10^6 random strings (the value, the error, how much was read);
// - --bench-floats <out.json>: MB/s of each, floats.h and std's (never in CI).
#include "check.h"
#include "core/floats.h"

#include <nlohmann/json.hpp>

#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>

#if !defined(__APPLE__)
#define BINEYE_FLOATS_STD 1
#endif

namespace bineye::bitsmixer::test {

namespace {

using json = nlohmann::json;

double ofBits(uint64_t b) {
    double d;
    std::memcpy(&d, &b, 8);
    return d;
}

uint64_t bitsOf(double d) {
    uint64_t b;
    std::memcpy(&b, &d, 8);
    return b;
}

// xorshift64*: the same numbers on every machine
struct Rng {
    uint64_t s;
    uint64_t next() {
        s ^= s >> 12;
        s ^= s << 25;
        s ^= s >> 27;
        return s * 0x2545F4914F6CDD1DULL;
    }
    unsigned below(unsigned n) { return static_cast<unsigned>(next() % n); }
};

std::string hex16(uint64_t b) {
    char buf[20];
    std::snprintf(buf, sizeof buf, "%016llx", static_cast<unsigned long long>(b));
    return buf;
}

#ifdef BINEYE_FLOATS_STD
// A random string of the shapes from_chars meets: digits, a point, an exponent, a sign, now and
// then a character after them
std::string randomText(Rng& r) {
    std::string s;
    if (r.below(10) < 3) s += '-';
    unsigned n = 1 + r.below(25), cut = r.below(n + 1);
    std::string ds;
    for (unsigned k = 0; k < n; ++k) ds += static_cast<char>('0' + r.below(10));
    s += ds.substr(0, cut);
    if (r.below(10) < 6) s += '.';
    s += ds.substr(cut);
    if (r.below(2)) {
        s += r.below(2) ? 'e' : 'E';
        unsigned sign = r.below(3);
        if (sign == 1) s += '+';
        if (sign == 2) s += '-';
        s += std::to_string(r.below(340));
    }
    if (r.below(10) == 0) s += "x .e+"[r.below(5)];
    return s;
}

std::string stdShortest(double d) {
    char buf[64];
    auto r = std::to_chars(buf, buf + sizeof buf, d);
    return std::string(buf, r.ptr);
}
std::string stdScientific(double d) {
    char buf[64];
    auto r = std::to_chars(buf, buf + sizeof buf, d, std::chars_format::scientific);
    return std::string(buf, r.ptr);
}

// The same reading: the error, how much was read, the value (NaN: its sign only)
bool sameParse(const std::string& s, std::string* why) {
    double a = 7, b = 7;
    auto ra = floats::parse(s.data(), s.data() + s.size(), a);
    auto rb = std::from_chars(s.data(), s.data() + s.size(), b);
    bool same = ra.ec == rb.ec && ra.ptr == rb.ptr;
    if (same && ra.ec == std::errc())
        same = std::isnan(a) ? std::isnan(b) && std::signbit(a) == std::signbit(b)
                             : bitsOf(a) == bitsOf(b);
    // Out of range, the value isn't compared: floats.h leaves it as it was (the standard's
    // words), MSVC's from_chars writes the infinity or the zero, and no caller reads it then
    if (!same && why)
        *why = "\"" + s + "\": floats " + std::to_string(static_cast<int>(ra.ec)) + " " +
               std::to_string(ra.ptr - s.data()) + " " + hex16(bitsOf(a)) + ", std " +
               std::to_string(static_cast<int>(rb.ec)) + " " + std::to_string(rb.ptr - s.data()) +
               " " + hex16(bitsOf(b));
    return same;
}
#endif

} // namespace

void runFloatsTests(Tally& t, const std::string& opsDir) {
    std::string path = opsDir + "/../cpp/bitsmixer/tests/floats-vectors.json";
    std::ifstream f(path, std::ios::binary);
    if (!t.check(f.good(), "floats: " + path + " opens")) return;
    std::stringstream ss;
    ss << f.rdbuf();
    json v = json::parse(ss.str());

    // ---- the vectors (Python's repr() and float()), on every machine
    int fmtBad = 0, parseBad = 0;
    std::vector<double> edges;
    for (auto& c : v["format"]) {
        double d = ofBits(std::stoull(c["bits"].get<std::string>(), nullptr, 16));
        edges.push_back(d);
        std::string sh = floats::shortest(d), sc = floats::scientific(d);
        if (sh != c["shortest"].get<std::string>() || sc != c["scientific"].get<std::string>()) {
            if (++fmtBad <= 5)
                std::printf("  floats: %s gives %s and %s, not %s and %s\n",
                            c["bits"].get<std::string>().c_str(), sh.c_str(), sc.c_str(),
                            c["shortest"].get<std::string>().c_str(),
                            c["scientific"].get<std::string>().c_str());
        }
    }
    std::vector<std::string> texts;
    for (auto& c : v["parse"]) {
        std::string s = c["text"];
        texts.push_back(s);
        double d = 7;
        auto r = floats::parse(s.data(), s.data() + s.size(), d);
        std::string st = r.ec == std::errc()                      ? "ok"
                         : r.ec == std::errc::result_out_of_range ? "range"
                                                                  : "invalid";
        size_t used = st == "invalid" ? 0 : static_cast<size_t>(r.ptr - s.data());
        bool ok = st == c["status"].get<std::string>() && used == c["used"].get<size_t>();
        if (ok && st == "ok") {
            std::string want = c["bits"];
            ok = want == "nan" || want == "-nan"
                     ? std::isnan(d) && std::signbit(d) == (want == "-nan")
                     : bitsOf(d) == std::stoull(want, nullptr, 16);
        }
        if (ok && st != "ok") ok = d == 7; // left as it was
        if (!ok && ++parseBad <= 5)
            std::printf("  floats: \"%s\" reads as %s, %zu, %s\n", s.c_str(), st.c_str(), used,
                        hex16(bitsOf(d)).c_str());
    }
    t.check(fmtBad == 0, "floats: " + std::to_string(v["format"].size()) +
                             " doubles written as the vectors say (" + std::to_string(fmtBad) +
                             " different)");
    t.check(parseBad == 0, "floats: " + std::to_string(v["parse"].size()) +
                               " texts read as the vectors say (" + std::to_string(parseBad) +
                               " different)");
    std::printf("floats: %zu doubles and %zu texts against Python, %d different\n",
                v["format"].size(), v["parse"].size(), fmtBad + parseBad);

#ifdef BINEYE_FLOATS_STD
    // ---- against std::to_chars and std::from_chars
    auto sameFormat = [&](double d, int& bad) {
        std::string a = floats::shortest(d), b = stdShortest(d);
        std::string c = floats::scientific(d), e = stdScientific(d);
        if (a == b && c == e) return;
        if (++bad <= 5)
            std::printf("  floats: %s is %s / %s, std's %s / %s\n", hex16(bitsOf(d)).c_str(),
                        a.c_str(), c.c_str(), b.c_str(), e.c_str());
    };
    int edgeBad = 0, randBad = 0, nans = 0, strBad = 0;
    for (double d : edges) sameFormat(d, edgeBad);
    for (const std::string& s : texts) {
        std::string why;
        if (!sameParse(s, &why) && ++edgeBad <= 10) std::printf("  floats: %s\n", why.c_str());
    }
    Rng r{0x137F1};
    const int kDoubles = 10000000, kTexts = 1000000;
    for (int k = 0; k < kDoubles; ++k) {
        double d = ofBits(r.next());
        if (std::isnan(d)) {
            // A NaN's payload isn't written by either (std's: nan or -nan, MSVC's -nan(ind)
            // for one pattern); its sign is
            ++nans;
            continue;
        }
        sameFormat(d, randBad);
    }
    for (int k = 0; k < kTexts; ++k) {
        std::string why;
        if (!sameParse(randomText(r), &why) && ++strBad <= 5)
            std::printf("  floats: %s\n", why.c_str());
    }
    t.check(edgeBad == 0, "floats: the vectors' doubles and texts as std's (" +
                              std::to_string(edgeBad) + " different)");
    t.check(randBad == 0, "floats: 10^7 random doubles written as std::to_chars (" +
                              std::to_string(randBad) + " different, " + std::to_string(nans) +
                              " NaNs left out)");
    t.check(strBad == 0, "floats: 10^6 random texts read as std::from_chars (" +
                             std::to_string(strBad) + " different)");
    std::printf(
        "floats: against std: %zu doubles, %zu texts, %d random doubles (%d NaNs left "
        "out), %d random texts; %d different\n",
        edges.size(), texts.size(), kDoubles - nans, nans, kTexts, edgeBad + randBad + strBad);
#endif
}

void runFloatsBench(const std::string& path) {
    using Clock = std::chrono::steady_clock;
    auto ms = [](Clock::time_point a) {
        return std::chrono::duration<double, std::milli>(Clock::now() - a).count();
    };
    const int n = 5000000;
    Rng r{42};
    std::vector<double> ds;
    ds.reserve(n);
    while (ds.size() < static_cast<size_t>(n)) {
        double d = ofBits(r.next());
        if (std::isfinite(d)) ds.push_back(d);
    }
    // Typical numbers too: a few digits at a scale (prices, counts)
    std::vector<double> nice;
    for (int k = 0; k < n; ++k)
        nice.push_back(static_cast<double>(r.below(1000000)) / std::pow(10.0, r.below(7)));
    json out = json::array();
    char buf[64];
    for (auto* set : {&ds, &nice}) {
        const char* name = set == &ds ? "random bits" : "short decimals";
        std::vector<std::string> texts;
        texts.reserve(set->size());
        size_t bytes = 0;
        auto a = Clock::now();
        for (double d : *set) {
            char* e = floats::shortest(buf, buf + sizeof buf, d);
            bytes += static_cast<size_t>(e - buf);
        }
        double tf = ms(a);
        for (double d : *set) texts.push_back(floats::shortest(d));
        double sink = 0;
        a = Clock::now();
        for (auto& s : texts) {
            double d = 0;
            floats::parse(s.data(), s.data() + s.size(), d);
            sink += d;
        }
        double tp = ms(a);
        json j = {{"set", name},
                  {"count", set->size()},
                  {"textBytes", bytes},
                  {"formatMs", tf},
                  {"formatMBps", bytes / 1e6 / (tf / 1000)},
                  {"parseMs", tp},
                  {"parseMBps", bytes / 1e6 / (tp / 1000)}};
#ifdef BINEYE_FLOATS_STD
        a = Clock::now();
        for (double d : *set) std::to_chars(buf, buf + sizeof buf, d);
        double sf = ms(a);
        a = Clock::now();
        for (auto& s : texts) {
            double d = 0;
            std::from_chars(s.data(), s.data() + s.size(), d);
            sink += d;
        }
        double sp = ms(a);
        j["stdFormatMBps"] = bytes / 1e6 / (sf / 1000);
        j["stdParseMBps"] = bytes / 1e6 / (sp / 1000);
#endif
        j["sink"] = sink != 0;
        out.push_back(j);
        std::printf("%s\n", j.dump().c_str());
    }
    std::ofstream o(path, std::ios::binary);
    o << out.dump(1) << "\n";
}

} // namespace bineye::bitsmixer::test

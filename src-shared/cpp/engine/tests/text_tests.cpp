// The text codecs (text/encodings.h, text/codec.h; ENGINE.md, "Text encodings"):
// - src-shared/encodings/vectors.json, the page's vectors too (encodings/vectors.test.ts): every
//   case decoded whole and in 1-byte, 7-byte and 3-byte pieces, its text (one U+FFFD per error
//   unit) and its error units; every encode case's bytes and the code points it can't hold;
// - the table: every encoding of the file is in it, and every encoding in it has cases.
// Each case is a report line (op "text-codec"), compared between native and WebAssembly.
#include "check.h"
#include "text/codec.h"
#include "text/encodings.h"

#include <nlohmann/json.hpp>

#include <fstream>
#include <set>
#include <sstream>
#include <string>
#include <vector>

namespace bm::test {

using json = nlohmann::json;

namespace {

std::vector<uint8_t> fromHex(const std::string& s) {
    std::vector<uint8_t> b;
    for (size_t i = 0; i + 1 < s.size(); i += 2) {
        b.push_back(static_cast<uint8_t>(std::stoi(s.substr(i, 2), nullptr, 16)));
    }
    return b;
}

std::string toHex(const uint8_t* p, size_t n) {
    static const char* hx = "0123456789abcdef";
    std::string s;
    for (size_t i = 0; i < n; ++i) {
        s.push_back(hx[p[i] >> 4]);
        s.push_back(hx[p[i] & 15]);
    }
    return s;
}

// FNV-1a 64, for the report: enough to tell two outputs apart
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

struct Collect {
    std::string text; // UTF-8, U+FFFD per error unit
    std::vector<std::pair<uint64_t, uint64_t>> bad;
    void codePoint(uint32_t cp) {
        uint8_t b[4];
        text.append(reinterpret_cast<const char*>(b), text::utf8Of(cp, b));
    }
    void invalid(const uint8_t* bytes, size_t n, uint64_t at) {
        (void)bytes;
        codePoint(0xFFFD);
        bad.emplace_back(at, at + n);
    }
};

Collect decodeIn(const text::Encoding& e, const std::vector<uint8_t>& in, size_t piece) {
    text::Decoder d(e);
    Collect c;
    for (size_t o = 0; o < in.size(); o += piece) {
        d.push(in.data() + o, std::min(piece, in.size() - o), c);
    }
    d.end(c);
    return c;
}

// The code points of a UTF-8 string from the vectors (valid: Python wrote it)
std::vector<uint32_t> codePoints(const std::string& s) {
    struct Cps {
        std::vector<uint32_t> v;
        void codePoint(uint32_t cp) { v.push_back(cp); }
        void invalid(const uint8_t*, size_t, uint64_t) { v.push_back(0xFFFFFFFF); }
    } c;
    text::Decoder d(*text::findEncoding("utf-8"));
    d.push(reinterpret_cast<const uint8_t*>(s.data()), s.size(), c);
    d.end(c);
    return c.v;
}

} // namespace

void runTextTests(Tally& t, const std::string& opsDir, std::ofstream* report) {
    std::string path = opsDir + "/../encodings/vectors.json";
    std::ifstream f(path, std::ios::binary);
    if (!t.check(f.good(), "text: the vectors file is there (" + path + ")")) return;
    std::stringstream ss;
    ss << f.rdbuf();
    json all = json::parse(ss.str());

    std::set<std::string> covered;
    int n = 0;
    for (const json& c : all["cases"]) {
        std::string id = c["encoding"];
        std::string name = id + ": " + c["name"].get<std::string>();
        const text::Encoding* e = text::findEncoding(id);
        if (!t.check(e != nullptr, "text: " + id + " is in the table")) continue;
        covered.insert(id);
        ++n;
        json result;
        if (c.contains("decode")) {
            const json& d = c["decode"];
            auto in = fromHex(d["hex"]);
            std::string want = d["text"];
            std::vector<std::pair<uint64_t, uint64_t>> wantBad;
            for (const json& u : d["bad"]) wantBad.emplace_back(u[0], u[1]);
            for (size_t piece : {in.size() + 1, size_t{1}, size_t{7}, size_t{3}}) {
                Collect got = decodeIn(*e, in, piece);
                std::string how = name + " (decode, pieces of " +
                                  (piece > in.size() ? std::string("all") : std::to_string(piece)) +
                                  ")";
                t.check(got.text == want, "text: " + how + ": the text");
                t.check(got.bad == wantBad, "text: " + how + ": the error units");
                if (piece > in.size()) {
                    result = json{{"decode", fnv(got.text)}, {"bad", got.bad.size()}};
                }
            }
        } else {
            const json& en = c["encode"];
            std::string wantHex = en["hex"];
            std::vector<std::string> wantBad;
            if (en.contains("unencodable")) {
                for (const json& u : en["unencodable"]) wantBad.push_back(u);
            }
            std::vector<uint8_t> out;
            std::vector<std::string> bad;
            for (uint32_t cp : codePoints(en["text"])) {
                uint8_t b[4];
                size_t k = text::encodeCodePoint(*e, cp, b);
                if (k == 0) {
                    char buf[9];
                    std::snprintf(buf, sizeof buf, "%04x", cp);
                    bad.push_back(buf);
                } else {
                    out.insert(out.end(), b, b + k);
                }
            }
            std::string gotHex = toHex(out.data(), out.size());
            t.check(gotHex == wantHex, "text: " + name + " (encode): the bytes");
            t.check(bad == wantBad, "text: " + name + " (encode): the code points it can't hold");
            result = json{{"encode", fnv(gotHex)}, {"unencodable", bad.size()}};
        }
        if (report && report->is_open()) {
            *report << json{{"op", "text-codec"},
                            {"file", "encodings/vectors.json"},
                            {"case", name + (c.contains("decode") ? " (decode)" : " (encode)")},
                            {"result", result}}
                           .dump()
                    << "\n";
        }
    }
    for (size_t i = 0; i < text::encodingCount(); ++i) {
        std::string id = text::encodingAt(i).id;
        t.check(covered.count(id) == 1, "text: " + id + " has vectors");
    }
    std::printf("text codecs: %d cases, %zu encodings\n", n, text::encodingCount());
}

} // namespace bm::test

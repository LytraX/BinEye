// The text codecs (text/encodings.h, text/codec.h; ENGINE.md, "Text encodings"):
// - src-shared/encodings/vectors.json, the page's vectors too (encodings/vectors.test.ts): every
//   case decoded whole and in 1-byte, 7-byte and 3-byte pieces, its text (one U+FFFD per error
//   unit) and its error units; every encode case's bytes and the code points it can't hold;
// - the generated cases: an input made from the case's "gen" (every byte pair, every
//   code point, ...), its text, units, bytes and the code points it can't hold checked by SHA-256
//   against what the oracle (scripts/bitsmixer/encoding-oracle.py) gave; every code point an
//   encoding holds decoded back to itself;
// - the table: every encoding of the file is in it, and every encoding in it has cases;
// - the charset names (text/charset_names.h): each name's encoding is in the table.
// Each case is a report line (op "text-codec"), compared between native and WebAssembly.
#include "check.h"
#include "text/charset_names.h"
#include "text/codec.h"
#include "text/encodings.h"
#include "vectors.h"

#include <nlohmann/json.hpp>

#include <fstream>
#include <set>
#include <sstream>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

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

// A generated input (the vectors' "gen"): prefix, then every tuple of the positions' ranges, the
// first position slowest, each followed by sep
std::vector<uint8_t> genBytes(const json& g) {
    std::vector<uint8_t> out = fromHex(g.value("prefix", std::string()));
    std::vector<uint8_t> sep = fromHex(g.value("sep", std::string()));
    std::vector<std::vector<uint8_t>> pos;
    for (const json& p : g["seq"]) {
        std::vector<uint8_t> v;
        for (const json& r : p) {
            for (int b = r[0].get<int>(); b <= r[1].get<int>(); ++b)
                v.push_back(static_cast<uint8_t>(b));
        }
        pos.push_back(std::move(v));
    }
    std::vector<size_t> at(pos.size(), 0);
    for (;;) {
        for (size_t i = 0; i < pos.size(); ++i) out.push_back(pos[i][at[i]]);
        out.insert(out.end(), sep.begin(), sep.end());
        size_t k = pos.size();
        while (k > 0) {
            --k;
            if (++at[k] < pos[k].size()) break;
            at[k] = 0;
            if (k == 0) return out;
        }
        if (pos.empty()) return out;
    }
}

std::vector<uint32_t> genCodePoints(const json& g) {
    std::vector<uint32_t> out;
    for (const json& r : g["codePoints"]) {
        for (uint32_t c = r[0].get<uint32_t>(); c <= r[1].get<uint32_t>(); ++c) out.push_back(c);
    }
    return out;
}

std::string sha(const std::string& s) {
    return sha256Hex(reinterpret_cast<const uint8_t*>(s.data()), s.size());
}

std::string unitsText(const std::vector<std::pair<uint64_t, uint64_t>>& bad) {
    std::string s;
    for (const auto& u : bad) s += std::to_string(u.first) + "-" + std::to_string(u.second) + ",";
    return s;
}

// The encoder over code points: the bytes, and the code points it can't hold (as %04x)
struct Encoded {
    std::vector<uint8_t> bytes;
    std::vector<std::string> bad;
};

Encoded encodeAll(const text::Encoding& e, const std::vector<uint32_t>& cps) {
    Encoded r;
    text::Encoder enc(e);
    uint8_t b[8];
    for (uint32_t cp : cps) {
        bool ok = true;
        uint32_t reported = cp;
        size_t k = enc.encode(cp, b, ok, reported);
        r.bytes.insert(r.bytes.end(), b, b + k);
        if (!ok) {
            char buf[9];
            std::snprintf(buf, sizeof buf, "%04x", cp);
            r.bad.push_back(buf);
        }
    }
    size_t k = enc.finish(b);
    r.bytes.insert(r.bytes.end(), b, b + k);
    return r;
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
        if (c.contains("decode") && c["decode"].contains("gen")) {
            // A generated input: its text and units by SHA-256, whole and in pieces
            const json& d = c["decode"];
            auto in = genBytes(d["gen"]);
            t.check(in.size() == d["bytes"].get<size_t>(), "text: " + name + ": the input's size");
            for (size_t piece : {in.size() + 1, size_t{1}, size_t{7}, size_t{3}}) {
                Collect got = decodeIn(*e, in, piece);
                std::string how = name + " (decode, pieces of " +
                                  (piece > in.size() ? std::string("all") : std::to_string(piece)) +
                                  ")";
                t.check(sha(got.text) == d["sha256"].get<std::string>(),
                        "text: " + how + ": the text");
                t.check(got.bad.size() == d["units"].get<size_t>() &&
                            sha(unitsText(got.bad)) == d["unitsSha256"].get<std::string>(),
                        "text: " + how + ": the error units");
                if (piece > in.size()) {
                    result = json{{"decode", fnv(got.text)}, {"bad", got.bad.size()}};
                }
            }
        } else if (c.contains("encode") && c["encode"].contains("gen")) {
            const json& en = c["encode"];
            auto cps = genCodePoints(en["gen"]);
            Encoded got = encodeAll(*e, cps);
            std::string bad;
            for (const auto& b : got.bad) bad += b + ",";
            t.check(
                sha256Hex(got.bytes.data(), got.bytes.size()) == en["sha256"].get<std::string>() &&
                    got.bytes.size() == en["bytes"].get<size_t>(),
                "text: " + name + " (encode): the bytes");
            t.check(got.bad.size() == en["unencodable"].get<size_t>() &&
                        sha(bad) == en["unencodableSha256"].get<std::string>(),
                    "text: " + name + " (encode): the code points it can't hold");
            // Every code point it holds decodes back to itself, one at a time, but the standard's
            // one-way mappings (the oracle's list: Shift_JIS's U+00A5 is 5C, which is U+005C)
            std::vector<std::string> oneWay;
            for (uint32_t cp : cps) {
                Encoded one = encodeAll(*e, {cp});
                if (!one.bad.empty()) continue;
                Collect back = decodeIn(*e, one.bytes, one.bytes.size() + 1);
                std::vector<uint32_t> again = codePoints(back.text);
                if (!back.bad.empty() || again.size() != 1 || again[0] != cp) {
                    char buf[9];
                    std::snprintf(buf, sizeof buf, "%04x", cp);
                    oneWay.push_back(buf);
                }
            }
            std::vector<std::string> wantOneWay;
            for (const json& u : en["oneWay"]) wantOneWay.push_back(u);
            t.check(oneWay == wantOneWay, "text: " + name +
                                              ": every code point it holds decodes back, but the " +
                                              std::to_string(wantOneWay.size()) + " one-way (" +
                                              std::to_string(oneWay.size()) + " don't)");
            result = json{{"encode", fnv(toHex(got.bytes.data(), got.bytes.size()))},
                          {"unencodable", got.bad.size()}};
        } else if (c.contains("decode")) {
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
            Encoded got = encodeAll(*e, codePoints(en["text"]));
            const std::vector<uint8_t>& out = got.bytes;
            const std::vector<std::string>& bad = got.bad;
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

    // The charset names (text/charset_names.h): each once, its encoding in the table, and found by
    // its name in either case
    std::set<std::string> names;
    for (size_t i = 0; i < text::charsetNameCount(); ++i) {
        std::string name(text::charsetNameAt(i)), id(text::charsetEncodingIdAt(i)), upper = name;
        for (char& c : upper) c = (c >= 'a' && c <= 'z') ? static_cast<char>(c - 32) : c;
        const text::Encoding* e = text::findEncoding(id);
        t.check(names.insert(name).second, "charset names: " + name + " once");
        t.check(e != nullptr, "charset names: " + name + "'s encoding " + id + " is in the table");
        t.check(text::charsetOf(name) == e && text::charsetOf(upper) == e,
                "charset names: " + name + " finds " + id);
    }
    t.check(text::charsetOf("x-unknown-charset") == nullptr, "charset names: an unknown name");
    std::printf("charset names: %zu\n", text::charsetNameCount());
}

} // namespace bineye::bitsmixer::test

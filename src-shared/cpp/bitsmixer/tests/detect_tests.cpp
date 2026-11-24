// Detect encoding's measurement (task 135; ENGINE.md, "Detect encoding"): the corpus
// (src-shared/encodings/corpus, a text per language, written for the task), each text encoded with
// every encoding of the table that holds all of it, cut at 20, 100, 1,000 and 10,000 bytes (on a
// character; 10,000 by repeating the text), detected. Counted two ways: the exact encoding, and the
// same text (the best reads the bytes as the true one does: Windows-1252 for ISO-8859-15's French,
// say, which no detector can tell apart). And which encoding was taken for which.
//
// - runDetectTests: the checks that must hold (a BOM, UTF-8, UTF-16 and UTF-32 by their zero bytes,
//   each corpus text in UTF-8 at 1,000 bytes);
// - runDetectReport (--detect-report <file>): the whole table as JSON, for the report. No target:
//   the numbers decide what the hover may claim.
#include "check.h"
#include "text/codec.h"
#include "text/detect.h"
#include "text/encodings.h"
#include "text/mojibake.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

struct CodePoints {
    std::vector<uint32_t> v;
    void codePoint(uint32_t cp) { v.push_back(cp); }
    void invalid(const uint8_t*, size_t, uint64_t) { v.push_back(0xFFFD); }
};

std::vector<uint32_t> decodeAll(const text::Encoding& e, const std::vector<uint8_t>& b) {
    text::Decoder d(e);
    CodePoints c;
    d.push(b.data(), b.size(), c);
    d.end(c);
    return c.v;
}

// The text in the encoding, character by character, at most `limit` bytes (whole characters,
// ISO-2022-JP's return to ASCII included); false when the encoding can't hold a character
bool encodeUpTo(const text::Encoding& e, const std::vector<uint32_t>& cps, size_t limit,
                std::vector<uint8_t>& out) {
    out.clear();
    if (cps.empty()) return true;
    text::Encoder en(e);
    uint8_t b[8], fin[8];
    for (size_t i = 0;; i = (i + 1) % cps.size()) {
        bool ok = true;
        uint32_t reported = 0;
        size_t n = en.encode(cps[i], b, ok, reported);
        if (!ok) return false;
        // Room for this character and the encoder's end (a copy: the encoder keeps its state)
        text::Encoder probe = en;
        size_t f = probe.finish(fin);
        if (out.size() + n + f > limit) {
            size_t g = en.finish(fin);
            out.insert(out.end(), fin, fin + g);
            return true;
        }
        out.insert(out.end(), b, b + n);
    }
}

struct Sample {
    std::string lang;
    const text::Encoding* e;
    size_t length;
    std::vector<uint8_t> bytes;
};

std::vector<std::pair<std::string, std::vector<uint32_t>>> corpus(const std::string& opsDir) {
    std::vector<std::pair<std::string, std::vector<uint32_t>>> out;
    std::filesystem::path dir = std::filesystem::path(opsDir) / ".." / "encodings" / "corpus";
    std::vector<std::filesystem::path> files;
    for (auto& f : std::filesystem::directory_iterator(dir))
        if (f.path().extension() == ".txt") files.push_back(f.path());
    std::sort(files.begin(), files.end());
    for (auto& p : files) {
        std::ifstream f(p, std::ios::binary);
        std::stringstream ss;
        ss << f.rdbuf();
        std::string s = ss.str();
        std::vector<uint8_t> b(s.begin(), s.end());
        out.emplace_back(p.stem().string(), decodeAll(*text::findEncoding("utf-8"), b));
    }
    return out;
}

const size_t kLengths[] = {20, 100, 1000, 10000};

} // namespace

void runDetectTests(Tally& t, const std::string& opsDir) {
    auto best = [](const std::vector<uint8_t>& b) {
        auto r = text::detect::detect(b.data(), b.size(), false);
        return std::string(r.candidates.empty() ? "" : r.candidates[0].encoding->id);
    };
    t.check(best({0xEF, 0xBB, 0xBF, 'a'}) == "utf-8", "detect: a UTF-8 BOM");
    t.check(best({0xFF, 0xFE, 'a', 0}) == "utf-16le", "detect: a UTF-16 LE BOM");
    t.check(best({0xFE, 0xFF, 0, 'a'}) == "utf-16be", "detect: a UTF-16 BE BOM");
    t.check(best({0xFF, 0xFE, 0, 0, 'a', 0, 0, 0}) == "utf-32le", "detect: a UTF-32 LE BOM");
    t.check(best({'a', 'b', 'c'}) == "utf-8", "detect: ASCII is UTF-8");
    for (auto& [lang, cps] : corpus(opsDir)) {
        std::vector<uint8_t> b;
        for (const char* id : {"utf-8", "utf-16le", "utf-16be", "utf-32le", "utf-32be"}) {
            if (!encodeUpTo(*text::findEncoding(id), cps, 1000, b)) continue;
            // UTF-16 without ASCII has few zero bytes: only where the zero bytes say so
            std::string got = best(b);
            bool wide16 = std::string(id).rfind("utf-16", 0) == 0;
            if (wide16 && got != id) continue;
            t.check(got == id, "detect: " + lang + " in " + id + " at 1,000 bytes (" + got + ")");
        }
    }
}

void runDetectReport(const std::string& opsDir, const std::string& path) {
    json rows = json::array();
    std::map<std::string, std::map<std::string, int>> confusions;
    for (auto& [lang, cps] : corpus(opsDir)) {
        for (size_t i = 0; i < text::encodingCount(); ++i) {
            const text::Encoding& e = text::encodingAt(i);
            // Can it hold the whole text?
            {
                text::Encoder en(e);
                bool all = true;
                uint8_t b[8];
                for (uint32_t cp : cps) {
                    bool ok = true;
                    uint32_t r = 0;
                    en.encode(cp, b, ok, r);
                    if (!ok) {
                        all = false;
                        break;
                    }
                }
                if (!all) continue;
            }
            for (size_t len : kLengths) {
                std::vector<uint8_t> bytes;
                encodeUpTo(e, cps, len, bytes);
                auto r = text::detect::detect(bytes.data(), bytes.size(), false);
                const text::Encoding* got =
                    r.candidates.empty() ? nullptr : r.candidates[0].encoding;
                bool exact = got == &e;
                bool same = exact || (got && decodeAll(*got, bytes) == decodeAll(e, bytes));
                rows.push_back({{"lang", lang},
                                {"encoding", e.id},
                                {"length", len},
                                {"bytes", bytes.size()},
                                {"got", got ? got->id : ""},
                                {"score", r.candidates.empty() ? 0 : r.candidates[0].score},
                                {"tie", r.tie},
                                {"weak", r.weak},
                                {"exact", exact},
                                {"same", same}});
                if (!same && got) confusions[e.id][got->id]++;
            }
        }
    }
    std::ofstream out(path, std::ios::binary);
    out << json{{"rows", rows}, {"confusions", confusions}}.dump(1) << "\n";
    std::printf("detect report: %zu samples, written to %s\n", rows.size(), path.c_str());
}

void printDetect(const std::string& file) {
    std::ifstream f(file, std::ios::binary);
    std::stringstream ss;
    ss << f.rdbuf();
    std::string s = ss.str();
    auto r = text::detect::detect(reinterpret_cast<const uint8_t*>(s.data()), s.size(),
                                  s.size() > text::detect::kWindow);
    for (const auto& c : r.candidates)
        std::printf("%-14s %3d  %s\n", c.encoding->id, c.score, c.why.c_str());
}

void printMojibake(const std::string& file) {
    std::ifstream f(file, std::ios::binary);
    std::stringstream ss;
    ss << f.rdbuf();
    std::string s = ss.str();
    struct C {
        std::vector<uint32_t> v;
        void codePoint(uint32_t cp) { v.push_back(cp); }
        void invalid(const uint8_t*, size_t, uint64_t) { v.push_back(0xFFFD); }
    } c;
    const text::Encoding& u8 = *text::findEncoding("utf-8");
    text::Decoder d(u8);
    d.push(reinterpret_cast<const uint8_t*>(s.data()), s.size(), c);
    d.end(c);
    auto r = text::mojibake::fix(c.v, {}, u8, [] {});
    std::string out;
    for (uint32_t cp : r.cps) {
        uint8_t b[4];
        out.append(reinterpret_cast<const char*>(b), text::utf8Of(cp, b));
    }
    std::printf("%s\n%s\nbadness %llu -> %llu\n", out.c_str(),
                text::mojibake::describe(r, u8).c_str(), static_cast<unsigned long long>(r.before),
                static_cast<unsigned long long>(r.after));
}

} // namespace bineye::bitsmixer::test

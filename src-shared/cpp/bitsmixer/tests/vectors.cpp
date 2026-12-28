#include "vectors.h"

#include "engine/list.h"
#include "core/chunk_sink.h"
#include "core/number.h"
#include "record/format.h"
#include "record/record.h"

#include <nlohmann/json.hpp>
#include <openssl/evp.h>

#include <algorithm>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <stdexcept>

namespace bineye::bitsmixer::test {

namespace fs = std::filesystem;
using json = nlohmann::json;

json readJson(const fs::path& p) {
    std::ifstream f(p, std::ios::binary);
    if (!f) throw std::runtime_error("cannot read " + p.string());
    try {
        return json::parse(f);
    } catch (const std::exception& e) {
        throw std::runtime_error(p.string() + ": " + e.what());
    }
}

static std::vector<uint8_t> fromHex(const std::string& s) {
    if (s.size() % 2) throw std::runtime_error("odd hex: " + s);
    auto nibble = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        throw std::runtime_error(std::string("not hex: ") + c);
    };
    std::vector<uint8_t> out(s.size() / 2);
    for (size_t i = 0; i < out.size(); ++i) {
        out[i] = static_cast<uint8_t>(nibble(s[2 * i]) << 4 | nibble(s[2 * i + 1]));
    }
    return out;
}

// The vectors' own base64 literals (a test helper, not the op under test)
static std::vector<uint8_t> fromBase64(const std::string& s) {
    static const std::string a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::vector<uint8_t> out;
    uint32_t acc = 0;
    int bits = 0;
    for (char c : s) {
        if (c == '=') break;
        auto i = a.find(c);
        if (i == std::string::npos) throw std::runtime_error("not base64: " + s);
        acc = (acc << 6) | static_cast<uint32_t>(i);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push_back(static_cast<uint8_t>(acc >> bits));
        }
    }
    return out;
}

static std::string base64Of(const std::vector<uint8_t>& b) {
    static const char* a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    out.reserve((b.size() + 2) / 3 * 4);
    size_t i = 0;
    for (; i + 3 <= b.size(); i += 3) {
        uint32_t v = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
        out += a[v >> 18];
        out += a[(v >> 12) & 63];
        out += a[(v >> 6) & 63];
        out += a[v & 63];
    }
    if (b.size() - i == 1) {
        uint32_t v = b[i] << 16;
        out += a[v >> 18];
        out += a[(v >> 12) & 63];
        out += "==";
    } else if (b.size() - i == 2) {
        uint32_t v = (b[i] << 16) | (b[i + 1] << 8);
        out += a[v >> 18];
        out += a[(v >> 12) & 63];
        out += a[(v >> 6) & 63];
        out += '=';
    }
    return out;
}

std::vector<uint8_t> generate(const std::string& pattern, uint64_t size, uint64_t seed,
                              uint64_t lineLength) {
    if (pattern == "random") {
        std::vector<uint8_t> out(static_cast<size_t>(size));
        uint64_t x = seed * 0x9E3779B97F4A7C15ull + 1;
        for (size_t i = 0; i < out.size(); i += 8) {
            x ^= x >> 12;
            x ^= x << 25;
            x ^= x >> 27;
            uint64_t v = x * 0x2545F4914F6CDD1Dull;
            for (size_t k = 0; k < 8 && i + k < out.size(); ++k, v >>= 8) {
                out[i + k] = static_cast<uint8_t>(v);
            }
        }
        return out;
    }
    if (pattern == "counter") {
        std::vector<uint8_t> out(static_cast<size_t>(size));
        for (size_t i = 0; i < out.size(); ++i) out[i] = static_cast<uint8_t>(i);
        return out;
    }
    if (pattern == "xxhsanity") {
        // xxHash's sanity buffer (its tests/sanity_test_vectors_generator.c,
        // fillTestBuffer): byte i is the top byte of PRIME32 * PRIME64^i, modulo 2^64
        std::vector<uint8_t> out(static_cast<size_t>(size));
        uint64_t g = 2654435761u;
        for (size_t i = 0; i < out.size(); ++i) {
            out[i] = static_cast<uint8_t>(g >> 56);
            g *= 11400714785074694797ull;
        }
        return out;
    }
    if (pattern == "words") {
        // Text-like bytes (the compressors): words of a fixed list, picked by `random`'s
        // bytes two at a time (the word, and a line break when the second is under 20)
        static const char* const words[] = {
            "the",   "of",      "and",     "to",     "in",     "is",       "was",        "that",
            "for",   "on",      "with",    "as",     "by",     "at",       "from",       "it",
            "an",    "be",      "this",    "are",    "or",     "which",    "have",       "not",
            "had",   "one",     "were",    "all",    "but",    "they",     "their",      "has",
            "been",  "more",    "when",    "there",  "can",    "compress", "decompress", "stream",
            "block", "window",  "frame",   "member", "header", "check",    "deflate",    "data",
            "file",  "bytes",   "text",    "value",  "sheet",  "node",     "wire",       "output",
            "input", "entropy", "strings", "offset", "chunk",  "piece",    "run",        "slice"};
        constexpr size_t kWords = sizeof words / sizeof words[0];
        std::vector<uint8_t> r = generate("random", size, seed, 0), out;
        out.reserve(static_cast<size_t>(size) + 16);
        for (size_t i = 0; out.size() < size; i += 2) {
            const char* w = words[r[i % r.size()] % kWords];
            out.insert(out.end(), w, w + std::strlen(w));
            out.push_back(r[(i + 1) % r.size()] < 20 ? '\n' : ' ');
        }
        out.resize(static_cast<size_t>(size));
        return out;
    }
    if (pattern == "base64") {
        std::string text = base64Of(generate("random", size, seed, 0));
        std::string lined;
        if (lineLength) {
            for (size_t i = 0; i < text.size(); i += lineLength) {
                if (i) lined += '\n';
                lined += text.substr(i, lineLength);
            }
        } else {
            lined = text;
        }
        return std::vector<uint8_t>(lined.begin(), lined.end());
    }
    if (pattern == "hex") {
        std::vector<uint8_t> raw = generate("random", size, seed, 0);
        std::string text = hexOf(raw.data(), raw.size());
        std::string lined;
        if (lineLength) {
            for (size_t i = 0; i < text.size(); i += lineLength) {
                if (i) lined += '\n';
                lined += text.substr(i, lineLength);
            }
        } else {
            lined = text;
        }
        return std::vector<uint8_t>(lined.begin(), lined.end());
    }
    throw std::runtime_error("unknown pattern " + pattern);
}

VType parseType(const std::string& name) {
    auto base = [](const std::string& n) {
        if (n == "bytes") return ValueType::Bytes;
        if (n == "text") return ValueType::Text;
        if (n == "number") return ValueType::Number;
        if (n == "bool") return ValueType::Bool;
        if (n == "record") return ValueType::Record;
        if (n == "image") return ValueType::Image;
        throw std::runtime_error("unknown type " + n);
    };
    if (name.rfind("list<", 0) == 0 && name.back() == '>')
        return VType::listOf(base(name.substr(5, name.size() - 6)));
    return base(name);
}

std::vector<uint8_t> listBytes(ValueType item, const std::vector<std::vector<uint8_t>>& items) {
    std::vector<uint8_t> out, index;
    for (auto& it : items) {
        uint64_t off = out.size(), len = it.size();
        out.insert(out.end(), it.begin(), it.end());
        for (int i = 0; i < 8; ++i) index.push_back(static_cast<uint8_t>(off >> (8 * i)));
        for (int i = 0; i < 8; ++i) index.push_back(static_cast<uint8_t>(len >> (8 * i)));
    }
    list::Info info;
    info.item = item;
    info.count = items.size();
    info.indexOffset = out.size();
    out.insert(out.end(), index.begin(), index.end());
    uint8_t t[list::kTrailer];
    list::writeTrailer(t, info);
    out.insert(out.end(), t, t + sizeof t);
    return out;
}

// A uuencoded file's bytes (POSIX's uuencode: a "begin" line, lines of a length
// character and groups of four characters for three bytes, an "end" line). A group cut short, as
// an editor that drops trailing spaces leaves it, reads its missing characters as spaces (0)
static std::vector<uint8_t> uudecode(const std::vector<uint8_t>& in, const std::string& name) {
    std::vector<uint8_t> out;
    size_t i = 0, n = in.size();
    bool begun = false;
    while (i < n) {
        size_t a = i;
        while (i < n && in[i] != '\n') ++i;
        size_t b = i;
        if (i < n) ++i;
        if (b > a && in[b - 1] == '\r') --b;
        std::string l(reinterpret_cast<const char*>(in.data() + a), b - a);
        if (!begun) {
            begun = l.rfind("begin ", 0) == 0;
            continue;
        }
        if (l == "end") return out;
        if (l.empty()) continue;
        auto six = [&](size_t k) -> uint32_t {
            return k < l.size() ? (static_cast<uint32_t>(static_cast<uint8_t>(l[k])) - 32) & 63 : 0;
        };
        uint32_t len = six(0);
        for (size_t k = 1, got = 0; got < len; k += 4) {
            uint32_t c0 = six(k), c1 = six(k + 1), c2 = six(k + 2), c3 = six(k + 3);
            uint8_t bytes[3] = {static_cast<uint8_t>((c0 << 2) | (c1 >> 4)),
                                static_cast<uint8_t>(((c1 & 15) << 4) | (c2 >> 2)),
                                static_cast<uint8_t>(((c2 & 3) << 6) | c3)};
            for (int j = 0; j < 3 && got < len; ++j, ++got) out.push_back(bytes[j]);
        }
    }
    throw std::runtime_error("uudecode: no begin or end line in " + name);
}

// A number item, typed in the vectors as decimal digits (an input's convenience)
static std::vector<uint8_t> intItem(const std::string& digits) {
    number::Options o;
    o.as = number::As::Integer;
    auto r = number::fromText(digits, o);
    if (!r.why.empty()) throw std::runtime_error("not an int: " + digits);
    return r.value;
}

static VectorValue readValue(const json& v, const fs::path& dir) {
    VectorValue out;
    if (v.contains("list")) {
        const json& l = v["list"];
        out.list = true;
        out.itemType = parseType(l.at("type").get<std::string>()).base;
        if (l.contains("ints")) {
            // Many of them, with spaces between
            std::istringstream ints(l["ints"].get<std::string>());
            for (std::string digits; ints >> digits;) out.items.push_back(intItem(digits));
        }
        for (auto& item : l.contains("ints") ? json::array() : l.at("items")) {
            if (item.contains("int")) {
                out.items.push_back(intItem(item["int"].get<std::string>()));
            } else if (item.contains("bool")) {
                out.items.push_back({static_cast<uint8_t>(item["bool"].get<bool>() ? 1 : 0)});
            } else {
                VectorValue one = readValue(item, dir);
                if (!one.sha256.empty()) out.itemSha256[out.items.size()] = one.sha256;
                out.items.push_back(std::move(one.bytes));
            }
        }
        out.bytes = listBytes(out.itemType, out.items);
        return out;
    }
    if (v.contains("json")) {
        out.record = true;
        out.json = v["json"].dump();
        return out;
    }
    if (v.contains("tree")) {
        out.record = true;
        out.tree = true;
        out.json = v["tree"].dump();
        return out;
    }
    if (v.contains("fields")) {
        out.record = true;
        out.fields = true;
        out.json = v["fields"].dump();
        return out;
    }
    if (v.contains("treeSha256")) {
        out.record = true;
        out.tree = true;
        out.treeSha256 = v["treeSha256"].get<std::string>();
        return out;
    }
    if (v.contains("jsonSubset")) {
        out.record = true;
        out.subset = true;
        out.json = v["jsonSubset"].dump();
        return out;
    }
    if (v.contains("concat")) {
        // Parts one after another: an archive's headers around generated data
        for (const json& part : v["concat"]) {
            VectorValue p = readValue(part, dir);
            out.bytes.insert(out.bytes.end(), p.bytes.begin(), p.bytes.end());
        }
        return out;
    }
    if (v.contains("text")) {
        auto s = v["text"].get<std::string>();
        out.bytes.assign(s.begin(), s.end());
    } else if (v.contains("hex")) {
        out.bytes = fromHex(v["hex"].get<std::string>());
    } else if (v.contains("base64")) {
        out.bytes = fromBase64(v["base64"].get<std::string>());
    } else if (v.contains("file")) {
        std::ifstream f(dir / v["file"].get<std::string>(), std::ios::binary);
        if (!f) throw std::runtime_error("cannot read " + v["file"].get<std::string>());
        out.bytes.assign(std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>());
        // A uuencoded file (libarchive's test archives, kept as it ships them), decoded
        if (v.value("uudecode", false))
            out.bytes = uudecode(out.bytes, v["file"].get<std::string>());
    } else if (v.contains("generate")) {
        const json& g = v["generate"];
        if (g.at("pattern").get<std::string>() == "repeat") {
            // A text repeated to the size (RIPEMD-160's and NESSIE's million "a"s)
            std::string text = g.at("text").get<std::string>();
            out.bytes.resize(static_cast<size_t>(g.at("size").get<uint64_t>()));
            for (size_t i = 0; i < out.bytes.size(); ++i)
                out.bytes[i] = static_cast<uint8_t>(text[i % text.size()]);
        } else {
            out.bytes = generate(g.at("pattern").get<std::string>(), g.at("size").get<uint64_t>(),
                                 g.value("seed", uint64_t{0}), g.value("lineLength", uint64_t{0}));
        }
        // Bytes set after it's made: [offset, byte] pairs, a difference or a pattern
        // planted where a test needs it (Equal, Contains bytes)
        if (g.contains("set")) {
            for (const json& at : g["set"]) {
                uint64_t o = at.at(0).get<uint64_t>();
                if (o >= out.bytes.size()) throw std::runtime_error("set: past the value's end");
                out.bytes[static_cast<size_t>(o)] = at.at(1).get<uint8_t>();
            }
        }
    } else if (v.contains("sha256")) {
        out.sha256 = v["sha256"].get<std::string>();
    } else {
        throw std::runtime_error(
            "a value needs text, hex, base64, file, generate, concat, json, jsonSubset or sha256");
    }
    return out;
}

VectorValue readVectorValue(const json& v, const std::string& dir) {
    return readValue(v, fs::path(dir));
}

static RawParam readParam(const json& v) {
    if (v.is_boolean()) return RawParam::ofBool(v.get<bool>());
    if (v.is_number_integer()) return RawParam::ofInt(v.get<int64_t>());
    if (v.is_number()) return RawParam::ofNumber(v.get<double>());
    if (v.is_string()) return RawParam::ofString(v.get<std::string>());
    if (v.is_object()) return RawParam::ofBytes(readValue(v, {}).bytes);
    throw std::runtime_error("a parameter must be a bool, a number, a string or bytes: " +
                             v.dump());
}

// `p` relative to `base`, by its text (Emscripten's std::filesystem doesn't know drive letters)
static std::string relativeTo(const fs::path& base, const fs::path& p) {
    std::string b = base.generic_string(), s = p.generic_string();
    if (!b.empty() && b.back() != '/') b += '/';
    return s.rfind(b, 0) == 0 ? s.substr(b.size()) : s;
}

// A file's `series` (xxHash's 37,449 sanity values) as cases: one generated input at
// every length from `from`, an expected hex digest each, so a long table of digests of one buffer
// is committed as the digests alone. Each case is named "<series name>, <n> bytes"; the oracles
// (fast-hash-oracle.py, op-spec.test.ts) expand it the same way.
static void expandSeries(json& doc) {
    if (!doc.contains("cases")) doc["cases"] = json::array();
    if (!doc.contains("series")) return;
    for (const json& s : doc["series"]) {
        const uint64_t from = s.value("from", uint64_t{0});
        const std::string in = s.value("in", std::string("in"));
        const std::string outPort = s.value("out", std::string("out"));
        const json& hexes = s.at("hex");
        for (size_t k = 0; k < hexes.size(); ++k) {
            json g = s.at("generate");
            g["size"] = from + k;
            json c;
            c["name"] =
                s.at("name").get<std::string>() + ", " + std::to_string(from + k) + " bytes";
            c["params"] = s.value("params", json::object());
            c["in"][in]["generate"] = g;
            c["out"][outPort]["hex"] = hexes[k];
            doc["cases"].push_back(std::move(c));
        }
    }
}

std::vector<OpVectors> loadVectors(const std::string& opsDir, const std::string& folder) {
    std::vector<fs::path> dirs;
    if (!folder.empty()) {
        dirs.push_back(fs::path(opsDir) / folder);
    } else {
        for (auto& e : fs::recursive_directory_iterator(opsDir)) {
            if (e.is_regular_file() && e.path().filename() == "op.json")
                dirs.push_back(e.path().parent_path());
        }
    }
    std::sort(dirs.begin(), dirs.end());
    std::vector<OpVectors> all;
    for (auto& dir : dirs) {
        OpVectors ov;
        ov.opDir = relativeTo(opsDir, dir);
        ov.opId = readJson(dir / "op.json").at("id").get<std::string>();
        fs::path vdir = dir / "vectors";
        std::vector<fs::path> files;
        if (fs::exists(vdir)) {
            for (auto& e : fs::directory_iterator(vdir)) {
                if (e.path().extension() == ".json") files.push_back(e.path());
            }
        }
        std::sort(files.begin(), files.end());
        for (auto& file : files) {
            json doc = readJson(file);
            if (!doc.contains("source") || doc["source"].get<std::string>().empty()) {
                throw std::runtime_error(file.string() + ": every vectors file names its source");
            }
            expandSeries(doc);
            for (auto& c : doc.at("cases")) {
                VectorCase vc;
                vc.file = relativeTo(opsDir, file);
                vc.name = c.value("name", std::string());
                vc.finePieces = doc.value("finePieces", false);
                const json params = c.value("params", json::object());
                for (auto& [k, v] : params.items()) vc.params[k] = readParam(v);
                for (auto& [k, v] : c.at("in").items()) {
                    vc.inputs[k] = readValue(v, vdir);
                    if (vc.inputs[k].list) vc.types[k] = VType::listOf(vc.inputs[k].itemType);
                }
                if (c.contains("types")) {
                    for (auto& [k, v] : c["types"].items())
                        vc.types[k] = parseType(v.get<std::string>());
                }
                if (c.contains("out")) {
                    for (auto& [k, v] : c["out"].items()) {
                        if (v.is_object() && v.contains("error"))
                            vc.outputErrors[k] = readExpectedError(v["error"]);
                        else
                            vc.outputs[k] = readValue(v, vdir);
                    }
                }
                if (c.contains("error")) {
                    ExpectedError e = readExpectedError(c["error"]);
                    vc.errorKey = std::move(e.key);
                    vc.errorValues = std::move(e.values);
                }
                if (c.contains("back")) {
                    const json& b = c["back"];
                    RoundTripStep step;
                    step.op = b.at("op").get<std::string>();
                    const json bp = b.value("params", json::object());
                    for (auto& [k, v] : bp.items()) step.params[k] = readParam(v);
                    vc.back = std::move(step);
                }
                vc.keep = c.value("keep", false);
                // A kept case with no expectation is an oracle's input: its outputs are only
                // written out (keepOutput), and the oracle outside the engine checks them
                const bool noOut = vc.outputs.empty() && vc.outputErrors.empty();
                bool keptOnly = vc.keep && vc.errorKey.empty() && noOut && !vc.back;
                if (!keptOnly &&
                    (vc.back ? !(vc.errorKey.empty() && noOut) : vc.errorKey.empty() == noOut)) {
                    throw std::runtime_error(vc.file + ": \"" + vc.name +
                                             "\" needs out, error or back, one of them");
                }
                vc.budget = c.value("budget", uint64_t{0});
                ov.cases.push_back(std::move(vc));
            }
        }
        all.push_back(std::move(ov));
    }
    return all;
}

std::vector<RoundTrip> loadRoundTrips(const std::string& opsDir, const std::string& selected) {
    std::vector<fs::path> files;
    if (!selected.empty()) {
        files.push_back(fs::path(opsDir) / selected);
    } else {
        for (auto& e : fs::recursive_directory_iterator(opsDir)) {
            if (e.is_regular_file() && e.path().filename() == "roundtrips.json")
                files.push_back(e.path());
        }
    }
    std::sort(files.begin(), files.end());
    std::vector<RoundTrip> all;
    for (auto& file : files) {
        json doc = readJson(file);
        std::string rel = relativeTo(opsDir, file);
        if (!doc.contains("source") || doc["source"].get<std::string>().empty()) {
            throw std::runtime_error(rel + ": every round trips file names its source");
        }
        std::string opId = readJson(file.parent_path() / "op.json").at("id").get<std::string>();
        auto step = [&](const json& j, const std::string& defaultOp) {
            RoundTripStep s;
            s.op = j.value("op", defaultOp);
            const json params = j.value("params", json::object());
            for (auto& [k, v] : params.items()) s.params[k] = readParam(v);
            return s;
        };
        for (auto& t : doc.at("trips")) {
            RoundTrip rt;
            rt.file = rel;
            rt.name = t.value("name", std::string());
            rt.there = step(t.value("there", json::object()), opId);
            if (!t.contains("back")) throw std::runtime_error(rel + ": a trip needs back");
            rt.back = step(t["back"], opId);
            for (auto& s : t.at("sizes")) rt.sizes.push_back(s.get<uint64_t>());
            rt.seed = t.value("seed", uint64_t{0});
            all.push_back(std::move(rt));
        }
    }
    return all;
}

ExpectedError readExpectedError(const json& e) {
    ExpectedError out;
    if (e.is_string()) {
        out.key = e.get<std::string>();
        return out;
    }
    out.key = e.at("key").get<std::string>();
    if (e.contains("values")) {
        std::map<std::string, std::string> values;
        for (auto& [k, v] : e["values"].items()) values[k] = v.get<std::string>();
        out.values = std::move(values);
    }
    return out;
}

bool errorMatches(const std::string& wantKey,
                  const std::optional<std::map<std::string, std::string>>& wantValues,
                  const std::string& key, const std::map<std::string, std::string>& values) {
    if (wantKey.size() > 2 && wantKey.compare(wantKey.size() - 2, 2, ".*") == 0)
        return key.rfind(wantKey.substr(0, wantKey.size() - 1), 0) == 0;
    return key == wantKey && (!wantValues || *wantValues == values);
}

bool holds(const json& got, const json& want) {
    if (want.is_object()) {
        if (!got.is_object()) return false;
        for (auto& [k, v] : want.items())
            if (!got.contains(k) || !holds(got[k], v)) return false;
        return true;
    }
    if (want.is_array()) {
        if (!got.is_array() || got.size() != want.size()) return false;
        for (size_t i = 0; i < want.size(); ++i)
            if (!holds(got[i], want[i])) return false;
        return true;
    }
    return got == want;
}

bool sameList(const Rope& got, const VectorValue& want, std::string& detail) {
    try {
        list::Reader r(got);
        if (r.itemType() != want.itemType) {
            detail = "a list of " + std::string(valueTypeName(r.itemType()));
            return false;
        }
        if (r.count() != want.items.size()) {
            detail = std::to_string(r.count()) + " items, not " + std::to_string(want.items.size());
            return false;
        }
        for (uint64_t k = 0; k < r.count(); ++k) {
            auto b = r.itemBytes(k);
            if (auto hash = want.itemSha256.find(static_cast<size_t>(k));
                hash != want.itemSha256.end()) {
                std::string h = sha256Hex(b.data(), b.size());
                if (h == hash->second) continue;
                detail = "item " + std::to_string(k) + "'s sha256 is " + h;
                return false;
            }
            if (b != want.items[static_cast<size_t>(k)]) {
                detail = "item " + std::to_string(k) + " is " + hexOf(b.data(), b.size());
                return false;
            }
        }
        return true;
    } catch (const std::exception& e) {
        detail = std::string("not a list: ") + e.what();
        return false;
    }
}

// A record's item as a "tree" value (vectors.h)
static json treeOf(const record::Reader& r, const record::Item& it, int depth) {
    if (depth > 512) throw std::runtime_error("nested too deep for a tree value");
    switch (it.kind) {
    case record::Kind::Null:
        return nullptr;
    case record::Kind::True:
        return true;
    case record::Kind::False:
        return false;
    case record::Kind::Number: {
        std::string t = r.numberText(it);
        return {{"number", t.empty() ? r.raw(it) : t}};
    }
    case record::Kind::String: {
        std::string s = r.text(it);
        uint16_t k = record::style::date(it.style);
        if (k == record::style::kOffsetDateTime) return {{"date", s}};
        if (k == record::style::kData) return {{"data", s}};
        if (k) return {{"kind", k}, {"string", s}};
        return s;
    }
    case record::Kind::Array: {
        json a = json::array();
        for (uint32_t k = 0; k < it.count; ++k) a.push_back(treeOf(r, r.child(it, k), depth + 1));
        return a;
    }
    case record::Kind::Object: {
        json members = json::array();
        for (uint32_t k = 0; k < it.count; ++k) {
            record::Item c = r.child(it, k);
            json m = json::array({r.key(c), treeOf(r, c, depth + 1)});
            if (c.flags & record::kDupShadowed) m.push_back("shadowed");
            members.push_back(std::move(m));
        }
        return {{"object", std::move(members)}};
    }
    default:
        throw std::runtime_error(std::string("a tree value has no ") + record::kindName(it.kind));
    }
}

// Each item of a Fields record by its path: [offset, length, value] (a "fields" value, vectors.h)
static void fieldsOf(const record::Reader& r, const record::Item& it, const std::string& path,
                     json& out, int depth) {
    if (depth > 512) throw std::runtime_error("nested too deep for a fields value");
    bool computed = (it.style & record::style::kFieldComputed) != 0;
    json at = computed ? json(nullptr) : json(it.offset);
    json length = computed ? json(nullptr) : json(it.length);
    if (it.container()) {
        out[path] = json::array({at, length, it.count});
        for (uint32_t k = 0; k < it.count; ++k) {
            record::Item c = r.child(it, k);
            std::string p = it.kind == record::Kind::Array ? path + "[" + std::to_string(k) + "]"
                                                           : path + "." + r.key(c);
            fieldsOf(r, c, p, out, depth + 1);
        }
        return;
    }
    std::string value = it.kind == record::Kind::Number ? r.numberText(it) : r.text(it);
    out[path] = json::array({at, length, value});
}

bool sameRecord(Store& st, const Rope& got, const VectorValue& want, std::string& detail,
                std::vector<uint8_t>* text) {
    try {
        record::Reader r(got);
        if (!r.valid()) {
            detail = "not a record";
            return false;
        }
        if (want.fields) {
            json all = json::object();
            fieldsOf(r, r.root(), "$", all, 0);
            json expected = json::parse(want.json);
            for (auto& [path, v] : expected.items()) {
                auto it = all.find(path);
                if (it == all.end()) {
                    detail = "no field " + path;
                    return false;
                }
                // [offset, length] alone: a container whose count the case doesn't check
                bool same = v.size() == 2 ? (*it)[0] == v[0] && (*it)[1] == v[1] : *it == v;
                if (!same) {
                    detail = "the field " + path + " is " + it->dump() + ", not " + v.dump();
                    return false;
                }
            }
            if (text) {
                std::string s = all.dump();
                text->assign(s.begin(), s.end());
            }
            return true;
        }
        if (want.tree) {
            json a = treeOf(r, r.root(), 0);
            std::string s = a.dump();
            bool same = want.treeSha256.empty()
                            ? a == json::parse(want.json)
                            : sha256Hex(reinterpret_cast<const uint8_t*>(s.data()), s.size()) ==
                                  want.treeSha256;
            if (!same) detail = "the tree " + (s.size() > 600 ? s.substr(0, 600) + "..." : s);
            if (text) text->assign(s.begin(), s.end());
            return same;
        }
        ChunkSink sink(st, UINT64_MAX);
        record::FormatOptions o;
        o.pretty = false;
        record::FormatRun run(r, o);
        while (!run.step(UINT64_MAX, sink)) {
        }
        std::vector<uint8_t> written = readRope(sink.finish());
        auto a = json::parse(written.begin(), written.end());
        auto b = json::parse(want.json);
        bool same = want.subset ? holds(a, b) : a == b;
        if (!same) {
            std::string s(written.begin(), written.end());
            detail = "the record " + (s.size() > 600 ? s.substr(0, 600) + "..." : s);
        }
        if (text) *text = std::move(written);
        return same;
    } catch (const std::exception& e) {
        detail = std::string("the record: ") + e.what();
        return false;
    }
}

bool sameOutput(Store& st, const Rope& got, const VectorValue& want, std::string& detail,
                std::vector<uint8_t>* recordText) {
    if (!want.sha256.empty()) {
        std::string h = sha256Hex(got);
        if (h != want.sha256) detail = "sha256 " + h;
        return h == want.sha256;
    }
    if (want.list) return sameList(got, want, detail);
    if (want.record) return sameRecord(st, got, want, detail, recordText);
    std::vector<uint8_t> b = readRope(got);
    if (b == want.bytes) return true;
    detail =
        b.size() <= 256 ? "hex " + hexOf(b.data(), b.size()) : std::to_string(b.size()) + " bytes";
    return false;
}

std::string hexOf(const uint8_t* p, size_t n) {
    static const char* d = "0123456789abcdef";
    std::string s(n * 2, '0');
    for (size_t i = 0; i < n; ++i) {
        s[2 * i] = d[p[i] >> 4];
        s[2 * i + 1] = d[p[i] & 15];
    }
    return s;
}

std::string sha256Hex(const uint8_t* p, size_t n) {
    unsigned char md[32];
    unsigned int len = 0;
    EVP_Digest(p, n, md, &len, EVP_sha256(), nullptr);
    return hexOf(md, len);
}

std::string sha256Hex(const Rope& r) {
    EVP_MD_CTX* ctx = EVP_MD_CTX_new();
    EVP_DigestInit_ex(ctx, EVP_sha256(), nullptr);
    for (size_t k = 0; k < r.pieceCount(); ++k) {
        const Piece& p = r.piece(k);
        ChunkPin pin(p.chunk);
        EVP_DigestUpdate(ctx, pin.data() + p.offset, p.length);
    }
    unsigned char md[32];
    unsigned int len = 0;
    EVP_DigestFinal_ex(ctx, md, &len);
    EVP_MD_CTX_free(ctx);
    return hexOf(md, len);
}

std::vector<uint8_t> readRope(const Rope& r) {
    std::vector<uint8_t> out(static_cast<size_t>(r.size()));
    r.read(0, out.size(), out.data());
    return out;
}

std::vector<std::string> engineErrorTexts(const std::string& opsDir) {
    json t = readJson(fs::path(opsDir) / "engine.texts.en.json");
    std::vector<std::string> names;
    for (auto& [k, v] : t.at("errors").items()) {
        (void)v;
        names.push_back(k);
    }
    return names;
}

} // namespace bineye::bitsmixer::test

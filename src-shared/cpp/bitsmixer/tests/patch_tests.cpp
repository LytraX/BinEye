// The patched input (engine/patch.h, DOCUMENT.md "The patch"):
// - tests/patch-vectors.json, the page's vectors too: each case as an input over a file and over a
//   masked entry, and as a document's `add` from both patched forms (the entry's bytes, its CRC);
// - reads of every window size across the pieces' edges, against the patch applied to a copy;
// - the refusals (the vectors', the 1 MiB limit, a patch over typed bytes);
// - the cache: the same base and patch hit it, another patch misses it;
// - a run through an op (Reverse) equal to the applied value's.
// BM_KEEP_CONTAINERS=<dir> keeps the container written here (patched.bitsmixer.bineye) for
// Python's zipfile, as container_tests.cpp keeps its own.
#include "check.h"
#include "core/crc32.h"
#include "core/mask.h"
#include "engine/patch.h"
#include "core/platform.h"
#include "core/rope.h"
#include "session/session.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cctype>
#include <memory>
#include <optional>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <random>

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

std::string toHex(const std::vector<uint8_t>& b) {
    static const char* hx = "0123456789abcdef";
    std::string s;
    for (uint8_t c : b) {
        s.push_back(hx[c >> 4]);
        s.push_back(hx[c & 15]);
    }
    return s;
}

struct Bytes : ChunkSource {
    std::vector<uint8_t> b;
    explicit Bytes(std::vector<uint8_t> v) : b(std::move(v)) {}
    uint64_t size() const override { return b.size(); }
    bool readAt(uint64_t o, uint8_t* d, size_t n) const override {
        if (o > b.size() || n > b.size() - o) return false;
        std::copy(b.begin() + static_cast<long>(o), b.begin() + static_cast<long>(o + n), d);
        return true;
    }
};

// The patch applied to a copy: what every read is checked against
std::vector<uint8_t> applied(const std::vector<uint8_t>& base, const Patch& p) {
    std::vector<uint8_t> out;
    uint64_t at = 0;
    for (auto& c : p) {
        out.insert(out.end(), base.begin() + static_cast<long>(at),
                   base.begin() + static_cast<long>(c.at));
        out.insert(out.end(), c.bytes.begin(), c.bytes.end());
        at = c.at + c.del;
    }
    out.insert(out.end(), base.begin() + static_cast<long>(at), base.end());
    return out;
}

SessionConfig config(const std::string& spillRoot) {
    SessionConfig c;
    c.store.memoryBudget = 64u << 20;
    c.store.spillRoot = spillRoot;
    c.store.spillLimit = 1ull << 30;
    c.sliced = true; // pumped here, the same native and WebAssembly
    return c;
}

// A node's whole value, or nullopt (an error, or no answer in time)
std::optional<std::vector<uint8_t>> valueOf(Session& s, const std::string& node, uint64_t rid,
                                            uint64_t length = 1u << 22) {
    Request rq;
    rq.node = node;
    rq.length = length;
    s.request(rid, rq, 0);
    for (int k = 0; k < 20000; ++k) {
        for (auto& c : s.takeCompletions()) {
            if (c.rid != rid) continue;
            if (c.outcome != Ticket::Outcome::Value) return std::nullopt;
            std::vector<uint8_t> out(static_cast<size_t>(c.window.size()));
            c.window.read(0, out.size(), out.data());
            return out;
        }
        s.pump(16);
    }
    return std::nullopt;
}

// The command's FormError text ("" when it was accepted)
std::string refusal(Session& s, const json& cmd) {
    try {
        s.command(cmd);
    } catch (const FormError& e) {
        return e.what();
    }
    return {};
}

json inputGraph(const json& value) {
    return json{{"nodes",
                 {{"in", {{"type", "input"}, {"value", value}}},
                  {"rev", {{"type", "op"}, {"op", "bytes.order.reverse"}}}}},
                {"wires", json::array({{{"from", "in.out"}, {"to", "rev.in"}}})}};
}

const char* kMask = "00112233445566778899aabbccddeeff";

} // namespace

void runPatchTests(Tally& t, const std::string& spillRoot, const std::string& opsDir) {
    // ---- the shared vectors
    std::string path = opsDir + "/../cpp/bitsmixer/tests/patch-vectors.json";
    std::ifstream f(path, std::ios::binary);
    if (!t.check(f.good(), "patch: the vectors file is there (" + path + ")")) return;
    json vectors = json::parse(f);
    auto& cases = vectors["cases"];
    t.check(cases.size() >= 30, "patch: the vectors have their cases");

    auto owned = std::make_unique<Session>(config(spillRoot));
    Session& s = *owned;
    std::string work =
        spillRoot + "/bm-patch-" + std::to_string(plat::processId()) + ".bitsmixer.bineye";
    std::string out =
        spillRoot + "/bm-patch-out-" + std::to_string(plat::processId()) + ".bitsmixer.bineye";
    s.addFile("w", FileSource::adopt(plat::openFile(work, plat::OpenMode::Create)), "w", true);
    s.command({{"cmd", "docCreate"}, {"doc", "d"}, {"file", "w"}});

    int n = 0;
    uint64_t rid = 1;
    json kept = json::array();
    for (auto& c : cases) {
        std::string name = "patch vector '" + c["name"].get<std::string>() + "'";
        auto base = fromHex(c["base"].get<std::string>());
        std::string fid = "b" + std::to_string(n);
        std::string entry = "sources/v/" + std::to_string(n) + ".bin";
        ++n;
        s.addFile(fid, std::make_shared<Bytes>(base), "vec:" + fid);
        // The base as a masked entry too, read through its mask
        s.command({{"cmd", "docSave"},
                   {"doc", "d"},
                   {"manifest", "{}"},
                   {"add",
                    json::array({{{"name", entry}, {"from", {{"file", fid}}}, {"mask", kMask}}})}});
        json overFile{{"file", fid}, {"patch", c["patch"]}};
        json overEntry{{"entry", {{"doc", "d"}, {"name", entry}, {"mask", kMask}}},
                       {"patch", c["patch"]}};
        if (c.contains("error")) {
            std::string want = c["error"].get<std::string>();
            std::string a = refusal(s, {{"cmd", "load"}, {"graph", inputGraph(overFile)}});
            std::string b = refusal(s, {{"cmd", "load"}, {"graph", inputGraph(overEntry)}});
            t.check(a == want, name + " over a file: refused as \"" + want + "\" (\"" + a + "\")");
            t.check(b == want, name + " over an entry: refused the same (\"" + b + "\")");
            json fromDoc{{"doc", "d"}, {"entry", entry}, {"mask", kMask}, {"patch", c["patch"]}};
            std::string d = refusal(
                s, {{"cmd", "docSave"},
                    {"doc", "d"},
                    {"manifest", "{}"},
                    {"add", json::array({{{"name", "sources/x/1.bin"}, {"from", fromDoc}}})}});
            t.check(d == want, name + " as a document's add: refused the same (\"" + d + "\")");
            continue;
        }
        std::string want = c["result"].get<std::string>();
        for (auto& [form, value] :
             {std::pair{"a file", overFile}, std::pair{"an entry", overEntry}}) {
            s.command({{"cmd", "load"}, {"graph", inputGraph(value)}});
            auto v = valueOf(s, "in", rid++);
            t.check(v && toHex(*v) == want,
                    name + " over " + form + ": " + (v ? toHex(*v) : std::string("no value")));
            const json read = s.command(
                {{"cmd", "readInputBytes"}, {"value", value}, {"at", 0}, {"length", 4096}});
            t.check(read["hex"] == want, name + " over " + form + ", read as an input's bytes");
        }
        // The document's write from both patched forms, the new entry under a mask of its own
        std::string e1 = "sources/p/" + std::to_string(n) + "a.bin";
        std::string e2 = "sources/p/" + std::to_string(n) + "b.bin";
        const char* mask2 = "ffeeddccbbaa99887766554433221100";
        json r = s.command(
            {{"cmd", "docSave"},
             {"doc", "d"},
             {"manifest", "{}"},
             {"add",
              json::array(
                  {{{"name", e1},
                    {"from",
                     {{"doc", "d"}, {"entry", entry}, {"mask", kMask}, {"patch", c["patch"]}}},
                    {"mask", mask2}},
                   {{"name", e2}, {"from", {{"file", fid}, {"patch", c["patch"]}}}}})}});
        auto expect = fromHex(want);
        // The CRCs are of the stored bytes: masked with mask2 for e1, plain for e2
        std::vector<uint8_t> masked = expect;
        MaskKey k2;
        parseMaskKey(mask2, k2);
        maskXor(k2, 0, masked.data(), masked.size());
        uint32_t crcMasked = crc32Update(0, masked.data(), masked.size());
        uint32_t crcPlain = crc32Update(0, expect.data(), expect.size());
        bool crcs = false;
        if (r["entries"].is_array() && r["entries"].size() == 3) {
            crcs = r["entries"][0]["crc"] == crcMasked && r["entries"][1]["crc"] == crcPlain &&
                   r["entries"][0]["size"] == expect.size() &&
                   r["entries"][1]["size"] == expect.size();
        }
        t.check(crcs, name +
                          ": the document's write from { doc, entry, patch } and { file, patch }"
                          " gives the entries' sizes and CRCs");
        for (auto& [e, m] :
             {std::pair<std::string, json>{e1, mask2}, std::pair<std::string, json>{e2, nullptr}}) {
            s.command(
                {{"cmd", "load"},
                 {"graph", inputGraph({{"entry", {{"doc", "d"}, {"name", e}, {"mask", m}}}})}});
            auto v = valueOf(s, "in", rid++);
            t.check(v && toHex(*v) == want, name + ": the new entry " + e + " reads back");
        }
        kept.push_back(e1);
    }

    // ---- reads of every window size across the pieces' edges
    {
        std::mt19937 rng(115);
        std::vector<uint8_t> base(5000);
        for (auto& b : base) b = static_cast<uint8_t>(rng());
        Patch p;
        auto piece = [&](uint64_t at, uint64_t del, size_t len) {
            PatchPiece c;
            c.at = at;
            c.del = del;
            for (size_t i = 0; i < len; ++i) c.bytes.push_back(static_cast<uint8_t>(0xA0 + i));
            p.push_back(c);
        };
        piece(0, 0, 3);      // an insert at 0
        piece(1, 1, 1);      // an overwrite
        piece(2, 5, 0);      // a delete right after it
        piece(100, 0, 700);  // a long insert
        piece(1000, 1, 2);   // a byte replaced by two
        piece(1001, 3, 0);   // a delete back to back with it
        piece(1004, 0, 1);   // an insert right after that
        piece(4096, 900, 9); // a stretch replaced
        piece(4996, 4, 0);   // a delete to the end
        t.check(patchProblem(p, base.size()).empty(), "patch windows: the patch follows the rules");
        auto want = applied(base, p);
        PatchedSource src(std::make_shared<Bytes>(base), p);
        t.check(src.size() == want.size() && patchedSize(p, base.size()) == want.size(),
                "patch windows: the size follows the patch (" + std::to_string(src.size()) + ")");
        std::vector<size_t> sizes;
        for (size_t w = 1; w <= 72; ++w) sizes.push_back(w);
        for (size_t w : {100, 255, 256, 699, 700, 701, 1000, 4096, 4097}) sizes.push_back(w);
        sizes.push_back(want.size());
        int bad = 0, reads = 0;
        std::vector<uint8_t> buf;
        for (size_t w : sizes) {
            buf.assign(w, 0);
            // Every offset for the small windows, a stride for the large ones
            size_t stride = w <= 72 ? 1 : 7;
            for (size_t off = 0; off + w <= want.size(); off += stride) {
                ++reads;
                if (!src.readAt(off, buf.data(), w) ||
                    !std::equal(buf.begin(), buf.end(), want.begin() + static_cast<long>(off)))
                    ++bad;
            }
        }
        t.check(bad == 0, "patch windows: " + std::to_string(reads) + " reads of " +
                              std::to_string(sizes.size()) +
                              " window sizes equal the applied copy (" + std::to_string(bad) +
                              " differ)");
        uint8_t one = 0;
        t.check(!src.readAt(want.size(), &one, 1) && src.readAt(want.size(), &one, 0),
                "patch windows: a read past the end fails, an empty one at the end doesn't");
    }

    // ---- refusals the vectors don't hold
    {
        s.addFile("big", std::make_shared<Bytes>(std::vector<uint8_t>(16)), "big");
        std::string limit = refusal(
            s, {{"cmd", "load"},
                {"graph",
                 inputGraph({{"file", "big"},
                             {"patch", json::array({{{"at", 0},
                                                     {"delete", 0},
                                                     {"hex", std::string(2 * (kPatchMaxBytes + 1),
                                                                         'a')}}})}})}});
        t.check(limit == "patch: piece 0: the patch's bytes pass 1 MiB",
                "patch: a patch past 1 MiB of bytes is refused (" + limit + ")");
        std::string atLimit = refusal(
            s, {{"cmd", "load"},
                {"graph",
                 inputGraph({{"file", "big"},
                             {"patch",
                              json::array({{{"at", 0},
                                            {"delete", 0},
                                            {"hex", std::string(2 * kPatchMaxBytes, 'a')}}})}})}});
        t.check(atLimit.empty(), "patch: a patch of exactly 1 MiB is taken (" + atLimit + ")");
        std::string overHex = refusal(
            s, {{"cmd", "load"},
                {"graph",
                 inputGraph({{"hex", "00"},
                             {"patch", json::array({{{"at", 0}, {"delete", 1}, {"hex", ""}}})}})}});
        t.check(overHex == "a patch goes over { file } or { entry }",
                "patch: a patch over typed bytes is refused (" + overHex + ")");
    }

    // ---- the cache, and a run through an op
    {
        std::vector<uint8_t> base(256 * 1024);
        for (size_t i = 0; i < base.size(); ++i) base[i] = static_cast<uint8_t>(i * 7 + (i >> 9));
        s.addFile("k", std::make_shared<Bytes>(base), "k:1");
        json p1 = json::array({{{"at", 1000}, {"delete", 1}, {"hex", "aa"}},
                               {{"at", 200000}, {"delete", 0}, {"hex", "bbcc"}}});
        json p1Upper = json::array({{{"at", 1000}, {"delete", 1}, {"hex", "AA"}},
                                    {{"at", 200000}, {"delete", 0}, {"hex", "BBCC"}}});
        json p2 = json::array({{{"at", 1000}, {"delete", 1}, {"hex", "ab"}}});
        s.command({{"cmd", "load"}, {"graph", inputGraph({{"file", "k"}, {"patch", p1}})}});
        auto rev = valueOf(s, "rev", rid++);
        Patch pp;
        pp.push_back(PatchPiece{1000, 1, {0xaa}});
        pp.push_back(PatchPiece{200000, 0, {0xbb, 0xcc}});
        auto want = applied(base, pp);
        std::reverse(want.begin(), want.end());
        t.check(rev && *rev == want,
                "patch: Reverse of a patched input is Reverse of the applied "
                "value");
        // The cache: Base64 decode runs whole and keeps its value, so a second ask of the same key
        // is a hit. The counters are per key: another key starts its own.
        std::string text;
        for (size_t i = 0; i < 64 * 1024; ++i) text += "QUFB"; // "AAA" each
        s.addFile("t", std::make_shared<Bytes>(std::vector<uint8_t>(text.begin(), text.end())),
                  "t:1");
        auto hexOfText = [](const std::string& x) {
            return toHex(std::vector<uint8_t>(x.begin(), x.end()));
        };
        json q1 = json::array({{{"at", 1000}, {"delete", 4}, {"hex", hexOfText("QkJC")}},
                               {{"at", 200000}, {"delete", 0}, {"hex", hexOfText("Q0ND")}}});
        std::string upper = hexOfText("QkJC");
        std::transform(upper.begin(), upper.end(), upper.begin(),
                       [](char ch) { return static_cast<char>(std::toupper(ch)); });
        json q1Upper = json::array({{{"at", 1000}, {"delete", 4}, {"hex", upper}},
                                    {{"at", 200000}, {"delete", 0}, {"hex", hexOfText("Q0ND")}}});
        json q2 = json::array({{{"at", 1000}, {"delete", 4}, {"hex", hexOfText("RERE")}}});
        s.command({{"cmd", "load"},
                   {"graph",
                    json{{"nodes",
                          {{"in", {{"type", "input"}, {"value", {{"file", "t"}, {"patch", q1}}}}},
                           {"b64", {{"type", "op"}, {"op", "encode.base64.decode"}}}}},
                         {"wires", json::array({{{"from", "in.out"}, {"to", "b64.in"}}})}}}});
        auto setInput = [&](const json& value) {
            s.command(
                {{"cmd", "edit"}, {"edit", {{"setInput", {{"node", "in"}, {"value", value}}}}}});
            return valueOf(s, "b64", rid++);
        };
        auto first = valueOf(s, "b64", rid++);
        auto c1 = s.evaluator().counters("b64");
        std::string decoded(first ? first->begin() : std::vector<uint8_t>::const_iterator{},
                            first ? first->end() : std::vector<uint8_t>::const_iterator{});
        t.check(first && decoded.size() == 3 * 64 * 1024 + 3 &&
                    decoded.substr(747, 6) == "AAABBB" && decoded.substr(149997, 6) == "AAACCC",
                "patch: Base64 decode of a patched input decodes the patched text");
        auto again = setInput({{"file", "t"}, {"patch", q1Upper}});
        auto c2 = s.evaluator().counters("b64");
        t.check(again && *again == *first && c1.runs == 1 && c2.runs == 1 && c2.hits > c1.hits,
                "patch: the same base and patch (written another way) hit the cache (runs " +
                    std::to_string(c2.runs) + ", hits " + std::to_string(c1.hits) + " then " +
                    std::to_string(c2.hits) + ")");
        auto other = setInput({{"file", "t"}, {"patch", q2}});
        auto c3 = s.evaluator().counters("b64");
        t.check(other && *other != *first && c3.runs == 1 && c3.hits == 0,
                "patch: another patch misses the cache (its own key: runs " +
                    std::to_string(c3.runs) + ", hits " + std::to_string(c3.hits) + ")");
        auto plain = setInput({{"file", "t"}, {"patch", json::array()}});
        auto c4 = s.evaluator().counters("b64");
        auto bare = setInput({{"file", "t"}});
        auto c5 = s.evaluator().counters("b64");
        t.check(
            plain && bare && *plain == *bare && c4.runs == 1 && c5.runs == 1 && c5.hits > c4.hits,
            "patch: an empty patch is the base itself (the same key: hits " +
                std::to_string(c4.hits) + " then " + std::to_string(c5.hits) + ")");
        t.check(patchHash(pp) == patchHash(pp) && patchHash(pp) != patchHash(Patch{}),
                "patch: the hash of the canonical form");
    }

    // ---- the container stays valid: a compaction of everything written, kept for zipfile
    {
        s.addFile("o", FileSource::adopt(plat::openFile(out, plat::OpenMode::Create)), "o", true);
        json r = s.command({{"cmd", "docCompact"},
                            {"doc", "d"},
                            {"into", "d2"},
                            {"file", "o"},
                            {"manifest", "{\"v\":1}"}});
        t.check(r.value("written", 0) > 0, "patch: the container compacts with the new entries");
        json info = s.command({{"cmd", "docInfo"}, {"doc", "d2"}});
        bool all = true;
        for (auto& e : kept) {
            bool found = false;
            for (auto& x : info["entries"]) found = found || x["name"] == e;
            all = all && found;
        }
        t.check(all, "patch: the compacted container has every patched entry");
    }
    s.command({{"cmd", "docClose"}, {"doc", "d"}});
    s.command({{"cmd", "docClose"}, {"doc", "d2"}});
    s.removeFile("w");
    s.removeFile("o");
    owned.reset(); // every file closed before the copies and the removal
#ifdef _MSC_VER
#pragma warning(push)
#pragma warning(disable : 4996) // getenv: only read here, on the test's own thread
#endif
    const char* keepDir = std::getenv("BM_KEEP_CONTAINERS");
#ifdef _MSC_VER
#pragma warning(pop)
#endif
    std::error_code ec;
    if (keepDir) {
        std::filesystem::copy_file(work, std::string(keepDir) + "/patched.bitsmixer.bineye",
                                   std::filesystem::copy_options::overwrite_existing, ec);
        std::filesystem::copy_file(out, std::string(keepDir) + "/patched-compact.bitsmixer.bineye",
                                   std::filesystem::copy_options::overwrite_existing, ec);
    }
    std::filesystem::remove(work, ec);
    std::filesystem::remove(out, ec);
}

} // namespace bineye::bitsmixer::test

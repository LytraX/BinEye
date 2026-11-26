// Task 149: MurmurHash3's proof that a vector file can't hold, SMHasher's verification test
// (aappleby/smhasher, src/main.cpp's VerificationTest): the keys 0, 0 1, 0 1 2, ... 0..254 (i
// bytes, i = 0 to 255) hashed with the seed 256 - i, those 256 hashes one after another hashed with
// the seed 0, and its first four bytes, little-endian, compared with SMHasher's table (Murmur3A
// 0xB0F57EE3, Murmur3C 0xB3ECE62A, Murmur3F 0x6384BA69). Each hash is the op itself, by runOp, its
// input fed in pieces of 1 to 7 bytes, so the remainder the op keeps between pieces is in every
// one. The three results go to the report.
#include "check.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"

#include <nlohmann/json.hpp>

#include <cstdio>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

void runFastHashTests(Tally& t, const std::string& only, std::ofstream* report) {
    if (!only.empty() && only != "hash.murmur3.digest") return;
    const OpSpec* op = findOp("hash.murmur3.digest");
    if (!t.check(op != nullptr, "hash.murmur3.digest is in the table")) return;
    StoreConfig c;
    c.memoryBudget = 16u << 20;
    c.chunkSize = 4u << 10;
    c.spillLimit = 0;
    Store store(c);
    struct Variant {
        const char* id;
        const char* name;
        size_t size;
        uint32_t want;
    };
    const Variant variants[] = {{"x86v32", "Murmur3A (x86_32)", 4, 0xB0F57EE3u},
                                {"x86v128", "Murmur3C (x86_128)", 16, 0xB3ECE62Au},
                                {"x64v128", "Murmur3F (x64_128)", 16, 0x6384BA69u}};
    json results = json::object();
    for (const Variant& v : variants) {
        auto hash = [&](const std::vector<uint8_t>& key, uint32_t seed, uint64_t cut) {
            RunInputs in;
            in["in"] = ropeFromBytes(store, key.data(), key.size());
            RunOptions o;
            o.feed.kind = FeedPlan::Kind::Random;
            o.feed.size = 7;
            o.feed.seed = cut;
            RunResult r = runOp(
                store, *op,
                {{"variant", RawParam::ofString(v.id)}, {"seed", RawParam::ofInt(seed)}}, in, o);
            std::vector<uint8_t> out(static_cast<size_t>(r.outputs.at(0).size()));
            if (!out.empty()) r.outputs.at(0).read(0, out.size(), out.data());
            return out;
        };
        std::vector<uint8_t> hashes, key;
        bool sizes = true;
        for (unsigned i = 0; i < 256; ++i) {
            std::vector<uint8_t> h = hash(key, 256 - i, i);
            sizes = sizes && h.size() == v.size;
            hashes.insert(hashes.end(), h.begin(), h.end());
            key.push_back(static_cast<uint8_t>(i));
        }
        std::vector<uint8_t> final = hash(hashes, 0, 149);
        uint32_t got = 0;
        if (final.size() >= 4)
            got = uint32_t(final[0]) | uint32_t(final[1]) << 8 | uint32_t(final[2]) << 16 |
                  uint32_t(final[3]) << 24;
        char hex[16];
        std::snprintf(hex, sizeof hex, "%08X", got);
        results[v.name] = hex;
        t.check(sizes, std::string("SMHasher ") + v.name + ": each hash its size");
        t.check(got == v.want, std::string("SMHasher ") + v.name + ": verification " + hex);
    }
    std::printf("smhasher: %s\n", results.dump().c_str());
    if (report && *report) {
        *report << json{{"op", "hash.murmur3.digest"},
                        {"file", "smhasher"},
                        {"case", "verification"},
                        {"result", results}}
                       .dump()
                << "\n";
    }
}

} // namespace bineye::bitsmixer::test

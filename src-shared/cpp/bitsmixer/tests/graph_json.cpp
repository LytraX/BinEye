#include "graph_json.h"

#include "vectors.h"

#include <algorithm>
#include <cstring>
#include <stdexcept>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

uint64_t splitmix64(uint64_t x) {
    uint64_t z = x + 0x9E3779B97F4A7C15ull;
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    return z ^ (z >> 31);
}

uint8_t mixByte(uint64_t seed, uint64_t i) {
    return static_cast<uint8_t>(splitmix64(seed + i / 8) >> (8 * (i % 8)));
}

} // namespace

GeneratedSource::GeneratedSource(std::string pattern, uint64_t size, uint64_t seed,
                                 std::vector<uint8_t> before, std::vector<uint8_t> after)
    : pattern_(std::move(pattern)),
      size_(size),
      seed_(seed),
      before_(std::move(before)),
      after_(std::move(after)) {
    if (pattern_ != "counter" && pattern_ != "mix" && pattern_ != "base64") {
        throw std::runtime_error("unknown lazy pattern " + pattern_);
    }
}

void GeneratedSource::fill(const std::string& pattern, uint64_t seed, uint64_t offset, uint8_t* dst,
                           size_t n) {
    if (pattern == "counter") {
        for (size_t k = 0; k < n; ++k) dst[k] = static_cast<uint8_t>(offset + k);
    } else if (pattern == "mix") {
        size_t k = 0;
        // Whole words where it can
        while (k < n && (offset + k) % 8) {
            dst[k] = mixByte(seed, offset + k);
            ++k;
        }
        for (; k + 8 <= n; k += 8) {
            uint64_t v = splitmix64(seed + (offset + k) / 8);
            for (int b = 0; b < 8; ++b) dst[k + b] = static_cast<uint8_t>(v >> (8 * b));
        }
        for (; k < n; ++k) dst[k] = mixByte(seed, offset + k);
    } else {
        static const char* a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        for (size_t k = 0; k < n; ++k) {
            uint64_t p = offset + k, group = p / 4;
            uint32_t v = static_cast<uint32_t>(mixByte(seed, group * 3)) << 16 |
                         static_cast<uint32_t>(mixByte(seed, group * 3 + 1)) << 8 |
                         mixByte(seed, group * 3 + 2);
            dst[k] = static_cast<uint8_t>(a[(v >> (18 - 6 * (p % 4))) & 63]);
        }
    }
}

bool GeneratedSource::readAt(uint64_t offset, uint8_t* dst, size_t n) const {
    uint64_t total = size();
    if (offset > total || n > total - offset) return false;
    uint64_t gen = before_.size(), tail = gen + size_;
    while (n) {
        size_t k;
        if (offset < gen) {
            k = static_cast<size_t>(std::min<uint64_t>(n, gen - offset));
            std::memcpy(dst, before_.data() + offset, k);
        } else if (offset < tail) {
            k = static_cast<size_t>(std::min<uint64_t>(n, tail - offset));
            fill(pattern_, seed_, offset - gen, dst, k);
        } else {
            k = n;
            std::memcpy(dst, after_.data() + (offset - tail), k);
        }
        dst += k;
        offset += k;
        n -= k;
    }
    return true;
}

std::shared_ptr<const InputValue> readInputValue(Store& store, const json& v) {
    std::string vt = v.value("valueType", std::string("bytes"));
    ValueType type = vt == "text"     ? ValueType::Text
                     : vt == "number" ? ValueType::Number
                     : vt == "bool"   ? ValueType::Bool
                                      : ValueType::Bytes;
    if (v.contains("list")) {
        // A list: { "list": { "type": "text", "items": [ { "text" | "hex" } ] } }
        const json& l = v["list"];
        ValueType item = parseType(l.at("type").get<std::string>()).base;
        std::vector<std::vector<uint8_t>> items;
        for (auto& it : l.at("items")) {
            if (it.contains("text")) {
                auto s = it["text"].get<std::string>();
                items.emplace_back(s.begin(), s.end());
            } else {
                std::vector<uint8_t> b;
                auto s = it.at("hex").get<std::string>();
                for (size_t i = 0; i + 1 < s.size(); i += 2)
                    b.push_back(static_cast<uint8_t>(std::stoi(s.substr(i, 2), nullptr, 16)));
                items.push_back(std::move(b));
            }
        }
        std::vector<uint8_t> b = listBytes(item, items);
        return InputValue::ofRope(ropeFromBytes(store, b.data(), b.size()), VType::listOf(item));
    }
    if (v.contains("lazy")) {
        const json& g = v["lazy"];
        auto pattern = g.at("pattern").get<std::string>();
        auto size = g.at("size").get<uint64_t>();
        auto seed = g.value("seed", uint64_t{0});
        auto hexOf = [&](const char* k) {
            std::vector<uint8_t> b;
            if (!g.contains(k)) return b;
            auto s = g[k].get<std::string>();
            for (size_t i = 0; i + 1 < s.size(); i += 2)
                b.push_back(static_cast<uint8_t>(std::stoi(s.substr(i, 2), nullptr, 16)));
            return b;
        };
        std::vector<uint8_t> before = hexOf("before"), after = hexOf("after");
        std::string key =
            "lazy:" + pattern + ":" + std::to_string(size) + ":" + std::to_string(seed);
        // The bytes around it are the value's too: its key names them by their FNV-1a 64 (the
        // same on every platform)
        if (!before.empty() || !after.empty()) {
            uint64_t h = 1469598103934665603ull;
            for (const auto* part : {&before, &after}) {
                for (uint8_t c : *part) h = (h ^ c) * 1099511628211ull;
                h = (h ^ 0x2F) * 1099511628211ull;
            }
            key += ":" + std::to_string(h);
        }
        auto src = std::make_shared<GeneratedSource>(pattern, size, seed, std::move(before),
                                                     std::move(after));
        return InputValue::source(store, src, key, type);
    }
    std::vector<uint8_t> bytes;
    if (v.contains("text")) {
        auto s = v["text"].get<std::string>();
        bytes.assign(s.begin(), s.end());
    } else if (v.contains("hex")) {
        auto s = v["hex"].get<std::string>();
        for (size_t i = 0; i + 1 < s.size(); i += 2) {
            bytes.push_back(static_cast<uint8_t>(std::stoi(s.substr(i, 2), nullptr, 16)));
        }
    } else if (v.contains("generate")) {
        const json& g = v["generate"];
        bytes = generate(g.at("pattern").get<std::string>(), g.at("size").get<uint64_t>(),
                         g.value("seed", uint64_t{0}), g.value("lineLength", uint64_t{0}));
    } else {
        throw std::runtime_error("an input value needs text, hex, generate or lazy");
    }
    return InputValue::bytes(store, bytes.data(), bytes.size(), type);
}

Graph readGraph(Store& store, const json& g) {
    return bineye::bitsmixer::readGraph(
        g, [&store](const json& v, const NodeId&) { return readInputValue(store, v); });
}

Edit readEdit(Store& store, const json& e) {
    return bineye::bitsmixer::readEdit(
        e, [&store](const json& v, const NodeId&) { return readInputValue(store, v); });
}

} // namespace bineye::bitsmixer::test

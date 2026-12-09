#pragma once
// The format descriptions embedded in the engine (scripts/bitsmixer/gen-formats.mjs; ENGINE.md,
// "Format descriptions"): each parsed at its first use and kept for the engine's life. The build
// checked every one, so a shipped description always parses.
#include "bm_formats_gen.h"
#include "format/description.h"

#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>

namespace bineye::bitsmixer {

// A description by its id from `table` (the shipped ones, or the tests'); null when there's none
inline std::shared_ptr<const format::Description> formatDescription(
    std::string_view id, const formats::Embedded* table = formats::kShipped,
    size_t count = formats::kShippedCount) {
    static std::mutex lock;
    static std::map<std::string, std::shared_ptr<const format::Description>, std::less<>> parsed;
    std::lock_guard<std::mutex> hold(lock);
    for (size_t k = 0; k < count; ++k) {
        const formats::Embedded& e = table[k];
        if (id != e.id) continue;
        std::string key = std::to_string(reinterpret_cast<uintptr_t>(table)) + ":" + e.id;
        auto it = parsed.find(key);
        if (it != parsed.end()) return it->second;
        format::LoadResult r = format::loadDescription(
            std::string_view(reinterpret_cast<const char*>(e.text), e.size));
        parsed.emplace(key, r.desc);
        return r.desc;
    }
    return nullptr;
}

// A description's version, from the table (0 when there's none)
inline unsigned formatVersion(std::string_view id) {
    for (size_t k = 0; k < formats::kShippedCount; ++k) {
        if (id == formats::kShipped[k].id) return formats::kShipped[k].version;
    }
    return 0;
}

} // namespace bineye::bitsmixer

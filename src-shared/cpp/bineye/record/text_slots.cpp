#include "text_slots.h"

#include <unordered_map>

namespace bineye::record {

bool slotName(std::string_view name) {
    if (name.empty()) return false;
    for (size_t i = 0; i < name.size(); ++i) {
        char c = name[i];
        bool letter = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_';
        bool digit = c >= '0' && c <= '9';
        if (!letter && !(digit && i > 0)) return false;
    }
    return true;
}

TextSlots parseTextSlots(std::string_view text) {
    TextSlots out;
    std::string lit;
    // Each name's place, so a text of many slots is read in one pass
    std::unordered_map<std::string_view, size_t> places;
    // Room for every slot and the text between them, so the pieces are never moved
    size_t opens = 0;
    for (size_t at = text.find("${"); at != std::string_view::npos; at = text.find("${", at + 2))
        ++opens;
    out.pieces.reserve(2 * opens + 1);
    auto flush = [&] {
        if (lit.empty()) return;
        out.pieces.emplace_back().text = std::move(lit);
        lit.clear();
    };
    size_t i = 0;
    while (i < text.size()) {
        // Up to the next `$`, the text is copied as it is
        size_t dollar = text.find('$', i);
        if (dollar == std::string_view::npos) dollar = text.size();
        lit.append(text.substr(i, dollar - i));
        i = dollar;
        if (i == text.size()) break;
        // `$${`: a literal `${`, its first `$` dropped
        if (text.compare(i, 3, "$${") == 0) {
            lit += "${";
            i += 3;
            continue;
        }
        if (i + 1 < text.size() && text[i + 1] == '{') {
            size_t close = text.find('}', i + 2);
            if (close == std::string_view::npos) throw SlotError{"slotUnclosed", i};
            std::string_view name = text.substr(i + 2, close - i - 2);
            if (!slotName(name)) throw SlotError{"slotName", i};
            flush();
            TextSlots::Piece& p = out.pieces.emplace_back();
            p.slot = true;
            auto [at, added] = places.try_emplace(name, out.names.size());
            p.index = at->second;
            if (added) out.names.emplace_back(name);
            i = close + 1;
            continue;
        }
        lit += '$';
        ++i;
    }
    flush();
    return out;
}

std::string substituteSlots(const TextSlots& t, const std::vector<std::string>& values) {
    std::string out;
    for (const auto& p : t.pieces) {
        if (!p.slot) {
            out += p.text;
        } else if (p.index < values.size()) {
            out += values[p.index];
        }
    }
    return out;
}

} // namespace bineye::record

#include "text_slots.h"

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
    auto flush = [&] {
        if (lit.empty()) return;
        TextSlots::Piece p;
        p.text = std::move(lit);
        out.pieces.push_back(std::move(p));
        lit.clear();
    };
    size_t i = 0;
    while (i < text.size()) {
        char c = text[i];
        if (c != '$') {
            lit += c;
            ++i;
            continue;
        }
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
            TextSlots::Piece p;
            p.slot = true;
            p.index = out.names.size();
            for (size_t k = 0; k < out.names.size(); ++k) {
                if (out.names[k] == name) {
                    p.index = k;
                    break;
                }
            }
            if (p.index == out.names.size()) out.names.emplace_back(name);
            out.pieces.push_back(std::move(p));
            i = close + 1;
            continue;
        }
        lit += c;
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

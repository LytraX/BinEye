#include "text_slots.h"

#include <algorithm>
#include <unordered_map>

namespace bineye::record {

namespace {

bool nameStart(char c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_';
}

bool nameChar(char c) {
    return nameStart(c) || (c >= '0' && c <= '9');
}

bool percentDimension(std::string_view option) {
    const size_t key = option.find_first_not_of(" \t");
    if (key == std::string_view::npos) return false;
    option.remove_prefix(key);
    const size_t keyEnd = option.find_first_of(" \t=");
    const auto name = option.substr(0, keyEnd);
    if (name != "width" && name != "height") return false;
    const size_t equals = option.find_first_not_of(" \t", name.size());
    if (equals == std::string_view::npos || option[equals] != '=') return false;
    const size_t value = option.find_first_not_of(" \t", equals + 1);
    if (value == std::string_view::npos) return false;
    option.remove_prefix(value);
    return std::all_of(option.begin(), option.end(), [](char c) { return c >= '0' && c <= '9'; });
}

// The characters that may start an escape or a slot, so the text between is copied whole
std::string_view specials(SlotSyntax syntax) {
    switch (syntax) {
    case SlotSyntax::Brace:
    case SlotSyntax::Mustache:
        return "{}";
    case SlotSyntax::Percent:
        return "%";
    default:
        return "$";
    }
}

class Reader {
public:
    Reader(std::string_view text, SlotSyntax syntax, bool occurrenceOptions)
        : text_(text), syntax_(syntax), occurrenceOptions_(occurrenceOptions) {}

    TextSlots read() {
        size_t i = 0;
        while (i < text_.size()) {
            const size_t at = text_.find_first_of(specials(syntax_), i);
            const size_t end = at == std::string_view::npos ? text_.size() : at;
            lit_.append(text_.substr(i, end - i));
            i = end;
            if (i < text_.size()) i = mark(i);
        }
        flush();
        return std::move(out_);
    }

private:
    bool at(size_t i, std::string_view s) const { return text_.compare(i, s.size(), s) == 0; }

    void flush() {
        if (lit_.empty()) return;
        out_.pieces.emplace_back().text = std::move(lit_);
        lit_.clear();
    }

    void slot(std::string_view name) {
        flush();
        TextSlots::Piece& p = out_.pieces.emplace_back();
        p.slot = true;
        auto [place, added] = places_.try_emplace(name, out_.names.size());
        p.index = place->second;
        if (added) out_.names.emplace_back(name);
    }

    // A slot whose name runs from `from` up to the closing mark `close`; the index past it
    size_t closed(size_t start, size_t from, std::string_view close, bool trim) {
        size_t end = text_.find(close, from);
        if (end == std::string_view::npos) throw SlotError{"slotUnclosed", start};
        const auto first = text_.substr(from, end - from);
        const size_t pipeAt = occurrenceOptions_ ? first.find('|') : std::string_view::npos;
        const bool hasPipe = pipeAt != std::string_view::npos;
        const size_t pipe = hasPipe ? from + pipeAt : end;
        if (close == "%" && hasPipe) {
            size_t field = pipe + 1;
            size_t scanned = from;
            while (end != std::string_view::npos) {
                if (text_.substr(scanned, end - scanned).find_first_of("\r\n") !=
                    std::string_view::npos)
                    break;
                const size_t next = text_.find_first_not_of(" \t", end + 1);
                if (next == std::string_view::npos || (text_[next] != '%' && text_[next] != ','))
                    break;
                auto tail = text_.substr(field, end - field);
                const size_t comma = tail.rfind(',');
                if (comma != std::string_view::npos) tail.remove_prefix(comma + 1);
                if (!percentDimension(tail)) break;
                scanned = end + 1;
                field = next + 1;
                end = text_.find(close, end + 1);
                if (text_[next] == '%') break;
            }
        }
        if (end == std::string_view::npos) throw SlotError{"slotUnclosed", start};
        const bool options = hasPipe && text_.substr(from, end - from).find_first_of("\r\n") ==
                                            std::string_view::npos;
        std::string_view name = text_.substr(from, (options ? pipe : end) - from);
        if (trim || options) {
            while (!name.empty() && (name.front() == ' ' || name.front() == '\t'))
                name.remove_prefix(1);
            while (!name.empty() && (name.back() == ' ' || name.back() == '\t'))
                name.remove_suffix(1);
        }
        if (!slotName(name)) throw SlotError{"slotName", start};
        slot(name);
        return end + close.size();
    }

    // At a special character: an escape, a slot, or the character as itself; the index past it
    size_t mark(size_t i) {
        switch (syntax_) {
        case SlotSyntax::Dollar:
            if (at(i, "$${")) {
                lit_ += "${";
                return i + 3;
            }
            if (at(i, "${")) return closed(i, i + 2, "}", false);
            lit_ += '$';
            return i + 1;
        case SlotSyntax::Shell:
            if (at(i, "$$")) {
                lit_ += '$';
                return i + 2;
            }
            if (at(i, "${")) return closed(i, i + 2, "}", false);
            if (i + 1 < text_.size() && nameStart(text_[i + 1])) {
                size_t end = i + 2;
                while (end < text_.size() && nameChar(text_[end])) ++end;
                slot(text_.substr(i + 1, end - i - 1));
                return end;
            }
            lit_ += '$';
            return i + 1;
        case SlotSyntax::Brace:
            if (at(i, "{{")) {
                lit_ += '{';
                return i + 2;
            }
            if (at(i, "}}")) {
                lit_ += '}';
                return i + 2;
            }
            if (text_[i] == '}') throw SlotError{"slotStray", i};
            return closed(i, i + 1, "}", false);
        case SlotSyntax::Mustache: {
            if (!at(i, "{{")) {
                lit_ += text_[i];
                return i + 1;
            }
            if (at(i, "{{{")) throw SlotError{"slotTag", i};
            size_t first = i + 2;
            while (first < text_.size() && (text_[first] == ' ' || text_[first] == '\t')) ++first;
            if (first < text_.size() &&
                std::string_view("#^/>!=&").find(text_[first]) != std::string_view::npos)
                throw SlotError{"slotTag", i};
            return closed(i, i + 2, "}}", true);
        }
        case SlotSyntax::Percent:
            if (at(i, "%%")) {
                lit_ += '%';
                return i + 2;
            }
            return closed(i, i + 1, "%", false);
        }
        return i + 1;
    }

    std::string_view text_;
    SlotSyntax syntax_;
    bool occurrenceOptions_;
    TextSlots out_;
    std::string lit_;
    // Each name's place, so a text of many slots is read in one pass
    std::unordered_map<std::string_view, size_t> places_;
};

} // namespace

bool slotName(std::string_view name) {
    if (name.empty() || !nameStart(name[0])) return false;
    for (char c : name)
        if (!nameChar(c)) return false;
    return true;
}

SlotMarks slotMarks(SlotSyntax syntax) {
    switch (syntax) {
    case SlotSyntax::Shell:
        return {"$", "}", "$$"};
    case SlotSyntax::Brace:
        return {"{", "}", "{{"};
    case SlotSyntax::Mustache:
        return {"{{", "}}", ""};
    case SlotSyntax::Percent:
        return {"%", "%", "%%"};
    default:
        return {"${", "}", "$${"};
    }
}

std::string slotWord(std::string_view name, SlotSyntax syntax) {
    std::string open = syntax == SlotSyntax::Shell ? "${" : std::string(slotMarks(syntax).open);
    return open + std::string(name) + std::string(slotMarks(syntax).close);
}

TextSlots parseTextSlots(std::string_view text, SlotSyntax syntax, bool occurrenceOptions) {
    return Reader(text, syntax, occurrenceOptions).read();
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

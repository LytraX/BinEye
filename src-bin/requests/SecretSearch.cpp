#include "SecretSearch.h"

#include <algorithm>
#include <functional>

namespace bineye::requests {

using secrets::SecretBytes;
using secrets::view;

namespace {

int hexDigit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

char small(char c) {
    return c >= 'A' && c <= 'Z' ? static_cast<char>(c + 32) : c;
}

// The digits that stay the same whatever is before and behind the bytes, when `before` bytes of
// three are another's
SecretBytes base64Within(std::string_view bytes, size_t before, const char* last) {
    static const char* const digits =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    SecretBytes out;
    const size_t first = (before * 8 + 5) / 6, end = (before + bytes.size()) * 8 / 6;
    for (size_t at = first; at < end; ++at) {
        unsigned value = 0;
        for (size_t bit = at * 6; bit < at * 6 + 6; ++bit) {
            const auto byte = static_cast<unsigned char>(bytes[bit / 8 - before]);
            value = value << 1 | ((byte >> (7 - bit % 8)) & 1u);
        }
        out.push_back(value < 62 ? digits[value] : last[value - 62]);
    }
    return out;
}

SecretBytes withoutPercent(std::string_view text, bool isPlusSpace) {
    SecretBytes out;
    out.reserve(text.size());
    for (size_t at = 0; at < text.size(); ++at) {
        const int high = text[at] == '%' && at + 2 < text.size() ? hexDigit(text[at + 1]) : -1;
        const int low = high < 0 ? -1 : hexDigit(text[at + 2]);
        if (low >= 0) {
            out.push_back(static_cast<char>(high << 4 | low));
            at += 2;
        } else {
            out.push_back(isPlusSpace && text[at] == '+' ? ' ' : text[at]);
        }
    }
    return out;
}

void putUtf8(SecretBytes& to, unsigned code) {
    if (code < 0x80) {
        to.push_back(static_cast<char>(code));
        return;
    }
    const int more = code < 0x800 ? 1 : code < 0x10000 ? 2 : 3;
    static const unsigned char lead[] = {0, 0xc0, 0xe0, 0xf0};
    to.push_back(static_cast<char>(lead[more] | (code >> (6 * more))));
    for (int k = more - 1; k >= 0; --k)
        to.push_back(static_cast<char>(0x80 | ((code >> (6 * k)) & 0x3f)));
}

SecretBytes withoutJsonEscapes(std::string_view text) {
    SecretBytes out;
    out.reserve(text.size());
    const auto unitAt = [&](size_t at) {
        if (at + 6 > text.size() || text[at] != '\\' || text[at + 1] != 'u') return -1;
        int unit = 0;
        for (size_t k = at + 2; k < at + 6; ++k) {
            const int digit = hexDigit(text[k]);
            if (digit < 0) return -1;
            unit = unit << 4 | digit;
        }
        return unit;
    };
    for (size_t at = 0; at < text.size(); ++at) {
        if (text[at] != '\\' || at + 1 == text.size()) {
            out.push_back(text[at]);
            continue;
        }
        if (const int unit = unitAt(at); unit >= 0) {
            const int low = unit >= 0xd800 && unit < 0xdc00 ? unitAt(at + 6) : -1;
            if (low >= 0xdc00 && low < 0xe000) {
                putUtf8(out, 0x10000u + (static_cast<unsigned>(unit - 0xd800) << 10) +
                                 static_cast<unsigned>(low - 0xdc00));
                at += 6;
            } else {
                putUtf8(out, static_cast<unsigned>(unit));
            }
            at += 5;
            continue;
        }
        static constexpr std::string_view from = "bfnrt", to = "\b\f\n\r\t";
        const size_t known = from.find(text[++at]);
        out.push_back(known == std::string_view::npos ? text[at] : to[known]);
    }
    return out;
}

} // namespace

void SecretSearch::add(const std::string& name, std::string_view value, size_t shortest) {
    if (value.size() < shortest) return;
    Sought one{name, {}, {}};
    one.forms.push_back(secrets::secretBytes(value));
    for (size_t before = 0; before < 3; ++before)
        for (const char* last : {"+/", "-_"}) {
            SecretBytes form = base64Within(value, before, last);
            if (std::find(one.forms.begin(), one.forms.end(), form) == one.forms.end())
                one.forms.push_back(std::move(form));
        }
    for (const char c : value)
        for (const int digit : {(c >> 4) & 15, c & 15})
            one.hex.push_back("0123456789abcdef"[digit]);
    all_.push_back(std::move(one));
}

void SecretSearch::seek(std::string_view text, bool isHexToo,
                        std::vector<std::string>& found) const {
    for (const Sought& one : all_) {
        if (std::find(found.begin(), found.end(), one.name) != found.end()) continue;
        const auto has = [&](const SecretBytes& form) {
            const std::boyer_moore_horspool_searcher searcher(form.begin(), form.end());
            return std::search(text.begin(), text.end(), searcher) != text.end();
        };
        bool isIn = std::any_of(one.forms.begin(), one.forms.end(), has);
        if (!isIn && isHexToo) {
            SecretBytes big = one.hex;
            for (char& c : big) c = c >= 'a' ? static_cast<char>(c - 32) : c;
            isIn = has(one.hex) || has(big);
            // Capitals and small letters mixed
            if (!isIn && text.size() < 1 << 20)
                isIn = std::search(text.begin(), text.end(), one.hex.begin(), one.hex.end(),
                                   [](char a, char b) { return small(a) == b; }) != text.end();
        }
        if (isIn) found.push_back(one.name);
    }
}

void SecretSearch::in(std::string_view text, std::vector<std::string>& found) const {
    if (all_.empty() || text.empty()) return;
    seek(text, true, found);
    if (text.find('%') != std::string_view::npos || text.find('+') != std::string_view::npos) {
        seek(view(withoutPercent(text, false)), false, found);
        seek(view(withoutPercent(text, true)), false, found);
    }
    if (text.find('\\') != std::string_view::npos)
        seek(view(withoutJsonEscapes(text)), false, found);
}

} // namespace bineye::requests

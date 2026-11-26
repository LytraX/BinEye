#pragma once
// The encoders' alphabets (task 118): the standard ones Base64, Base32 and Base58 take beside
// RFC 4648's and Bitcoin's, each from its own definition, and the check of a custom one. The page
// checks a custom alphabet with the same rule (src-shared/typescript/tools/bitsmixer/alphabet.ts)
// and doesn't send one that fails; the op checks it again, as anything can send a parameter.
#include <cstddef>
#include <cstdint>
#include <string>

namespace bineye::alphabet {

// Base64 (64 characters)
constexpr const char* kBase64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
constexpr const char* kBase64Url =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
// RFC 3501 5.1.3 (IMAP's modified UTF-7 mailbox names, from RFC 2152's modified BASE64): "," for
// "/", and no padding
constexpr const char* kBase64Imap =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,";
// crypt(3)'s, as Drepper's "Unix crypt using SHA-256 and SHA-512" defines it: "./0-9A-Za-z", no
// padding (the alphabet only: the bits are grouped as RFC 4648 groups them)
constexpr const char* kBase64Crypt =
    "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

// Base32 (32 characters)
constexpr const char* kBase32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
constexpr const char* kBase32Hex = "0123456789ABCDEFGHIJKLMNOPQRSTUV";
// Douglas Crockford's Base32: no I, L, O, U; decoding folds case, reads I and L as 1 and O as 0,
// and skips hyphens; no padding
constexpr const char* kBase32Crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
// Zooko O'Whielacronx's z-base-32 (human-oriented base-32): lower case, no padding
constexpr const char* kBase32Z = "ybndrfg8ejkmcpqxot1uwisza345h769";
// Geohash's (Gustavo Niemeyer's): lower case, no a, i, l, o; no padding
constexpr const char* kBase32Geohash = "0123456789bcdefghjkmnpqrstuvwxyz";

// Base58 (58 characters)
constexpr const char* kBase58Bitcoin = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
// The XRP Ledger's (Ripple's) address alphabet
constexpr const char* kBase58Ripple = "rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz";
// Flickr's short URLs': Bitcoin's with the cases swapped
constexpr const char* kBase58Flickr = "123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";

// What is wrong with a custom alphabet
struct Problem {
    enum class Kind : uint8_t { None, Length, Repeat, Pad, Ascii } kind = Kind::None;
    std::string ch; // the character at fault (Repeat, Pad, Ascii)
};

// A custom alphabet: `size` characters, each printable ASCII (! to ~), none twice, none in
// `exclude` (the padding character)
inline Problem check(const std::string& a, size_t size, const char* exclude) {
    for (size_t i = 0; i < a.size(); ++i) {
        auto c = static_cast<unsigned char>(a[i]);
        if (c >= 0x21 && c <= 0x7E) continue;
        if (c >= 0x80) {
            // The whole character (a parameter's text is UTF-8: it came as JSON)
            size_t n = c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : c >= 0xC0 ? 2 : 1;
            return {Problem::Kind::Ascii, a.substr(i, n)};
        }
        // A space or a control: its code point
        static const char* hx = "0123456789ABCDEF";
        std::string cp = "U+00";
        cp.push_back(hx[c >> 4]);
        cp.push_back(hx[c & 15]);
        return {Problem::Kind::Ascii, cp};
    }
    if (a.size() != size) return {Problem::Kind::Length, {}};
    bool seen[128] = {};
    for (unsigned char c : a) {
        if (seen[c]) return {Problem::Kind::Repeat, std::string(1, static_cast<char>(c))};
        seen[c] = true;
    }
    for (const char* e = exclude; e && *e; ++e) {
        if (seen[static_cast<unsigned char>(*e)]) return {Problem::Kind::Pad, std::string(1, *e)};
    }
    return {};
}

} // namespace bineye::alphabet

#include "crc32.h"

#include "mask.h"

#include <zlib-ng.h>

#include <array>
#include <cstdio>
#include <random>

namespace bineye {

namespace {

struct Tables {
    std::array<std::array<uint32_t, 256>, 8> t{};
    Tables() {
        for (uint32_t i = 0; i < 256; ++i) {
            uint32_t c = i;
            for (int k = 0; k < 8; ++k) c = (c & 1) ? 0xEDB88320u ^ (c >> 1) : c >> 1;
            t[0][i] = c;
        }
        for (uint32_t i = 0; i < 256; ++i) {
            for (int s = 1; s < 8; ++s) t[s][i] = (t[s - 1][i] >> 8) ^ t[0][t[s - 1][i] & 0xff];
        }
    }
};

const Tables& tables() {
    static const Tables t;
    return t;
}

} // namespace

uint32_t crc32Update(uint32_t crc, const uint8_t* p, size_t n) {
    // zlib-ng's uses the processor's own instructions, but its call costs more than a few bytes do
    if (n >= 64) return zng_crc32_z(crc, p, n);
    const auto& t = tables().t;
    uint32_t c = ~crc;
    while (n >= 8) {
        uint32_t lo = c ^ (uint32_t(p[0]) | uint32_t(p[1]) << 8 | uint32_t(p[2]) << 16 |
                           uint32_t(p[3]) << 24);
        uint32_t hi =
            uint32_t(p[4]) | uint32_t(p[5]) << 8 | uint32_t(p[6]) << 16 | uint32_t(p[7]) << 24;
        c = t[7][lo & 0xff] ^ t[6][(lo >> 8) & 0xff] ^ t[5][(lo >> 16) & 0xff] ^ t[4][lo >> 24] ^
            t[3][hi & 0xff] ^ t[2][(hi >> 8) & 0xff] ^ t[1][(hi >> 16) & 0xff] ^ t[0][hi >> 24];
        p += 8;
        n -= 8;
    }
    while (n--) c = t[0][(c ^ *p++) & 0xff] ^ (c >> 8);
    return ~c;
}

// ---- the mask's seeds (mask.h) ---------------------------------------------------------------

std::string maskKeyHex(const MaskKey& k) {
    char buf[33];
    std::snprintf(buf, sizeof buf, "%016llx%016llx", static_cast<unsigned long long>(k.s0),
                  static_cast<unsigned long long>(k.s1));
    return buf;
}

bool parseMaskKey(const std::string& hex, MaskKey& out) {
    if (hex.size() != 32) return false;
    uint64_t v[2] = {0, 0};
    for (size_t i = 0; i < 32; ++i) {
        char c = hex[i];
        int d;
        if (c >= '0' && c <= '9')
            d = c - '0';
        else if (c >= 'a' && c <= 'f')
            d = c - 'a' + 10;
        else if (c >= 'A' && c <= 'F')
            d = c - 'A' + 10;
        else
            return false;
        v[i / 16] = v[i / 16] << 4 | static_cast<uint64_t>(d);
    }
    out.s0 = v[0];
    out.s1 = v[1];
    return true;
}

MaskKey randomMaskKey() {
    std::random_device rd;
    auto word = [&] { return static_cast<uint64_t>(rd()) << 32 | rd(); };
    MaskKey k;
    k.s0 = word();
    k.s1 = word();
    return k;
}

} // namespace bineye

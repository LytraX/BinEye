// CRC (task 136): the CRC RevEng catalogue's model (Ross Williams's "A Painless Guide to CRC Error
// Detection Algorithms", section 15: width, poly, init, refin, refout, xorout), any width from 1 to
// 64, own code. Streaming; the value a number when the input ends.
//
// The register is 64 bits wide whatever the CRC's width, so one loop serves every width:
// - reflected input (refin): the CRC sits in the register's low bits, reflected, and the table is
//   indexed by the low byte, shifting right;
// - plain input: the CRC sits in the register's top bits, and the table is indexed by the top
//   byte, shifting left.
// Eight bytes at a time with eight tables (slice-by-8, Kounavis and Berry, Intel 2005), the rest a
// byte at a time. The tables are made for the run's parameters when it begins (8 × 256 entries).
//
// The output is an unsigned integer number value at the CRC's width rounded up to whole bytes (a
// CRC-32 is always a u32, whatever its value), so it compares in a Check and writes with Write
// number.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"

#include <array>
#include <cstring>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_crc_checksum;

struct Model {
    unsigned width;
    uint64_t poly, init;
    bool refin, refout;
    uint64_t xorout;
};

// The catalogue's parameters (reveng.sourceforge.io/crc-catalogue, 2026); each one's check and
// residue are the vectors' (vectors/reveng.json)
Model presetOf(spec::Preset p) {
    switch (p) {
    case spec::Preset::crc32IsoHdlc:
        return {32, 0x04C11DB7, 0xFFFFFFFF, true, true, 0xFFFFFFFF};
    case spec::Preset::crc32Iscsi:
        return {32, 0x1EDC6F41, 0xFFFFFFFF, true, true, 0xFFFFFFFF};
    case spec::Preset::crc32Bzip2:
        return {32, 0x04C11DB7, 0xFFFFFFFF, false, false, 0xFFFFFFFF};
    case spec::Preset::crc32Mpeg2:
        return {32, 0x04C11DB7, 0xFFFFFFFF, false, false, 0};
    case spec::Preset::crc32Jamcrc:
        return {32, 0x04C11DB7, 0xFFFFFFFF, true, true, 0};
    case spec::Preset::crc24Openpgp:
        return {24, 0x864CFB, 0xB704CE, false, false, 0};
    case spec::Preset::crc16Arc:
        return {16, 0x8005, 0, true, true, 0};
    case spec::Preset::crc16Ibm3740:
        return {16, 0x1021, 0xFFFF, false, false, 0};
    case spec::Preset::crc16Xmodem:
        return {16, 0x1021, 0, false, false, 0};
    case spec::Preset::crc16Modbus:
        return {16, 0x8005, 0xFFFF, true, true, 0};
    case spec::Preset::crc16Kermit:
        return {16, 0x1021, 0, true, true, 0};
    case spec::Preset::crc16Usb:
        return {16, 0x8005, 0xFFFF, true, true, 0xFFFF};
    case spec::Preset::crc8Smbus:
        return {8, 0x07, 0, false, false, 0};
    case spec::Preset::crc8MaximDow:
        return {8, 0x31, 0, true, true, 0};
    case spec::Preset::crc64Xz:
        return {64, 0x42F0E1EBA9EA3693, ~uint64_t{0}, true, true, ~uint64_t{0}};
    case spec::Preset::crc64Ecma182:
        return {64, 0x42F0E1EBA9EA3693, 0, false, false, 0};
    case spec::Preset::custom:
        break;
    }
    return {32, 0x04C11DB7, 0xFFFFFFFF, true, true, 0xFFFFFFFF};
}

uint64_t mask(unsigned width) {
    return width == 64 ? ~uint64_t{0} : (uint64_t{1} << width) - 1;
}

uint64_t reflect(uint64_t v, unsigned width) {
    uint64_t r = 0;
    for (unsigned i = 0; i < width; ++i, v >>= 1) r = (r << 1) | (v & 1);
    return r;
}

// A custom parameter's bytes (most significant first) as an integer of `width` bits
uint64_t valueOf(const std::vector<uint8_t>& b, unsigned width, const char* name) {
    uint64_t v = 0;
    for (uint8_t x : b) v = (v << 8) | x;
    unsigned bits = 0;
    for (uint64_t t = v; t; t >>= 1) ++bits;
    if (bits > width) {
        throw InputError(
            spec::errors::tooWide,
            {{"name", name}, {"bits", std::to_string(bits)}, {"width", std::to_string(width)}});
    }
    return v;
}

class Crc : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        if (p.preset == spec::Preset::custom) {
            unsigned w = static_cast<unsigned>(p.width);
            m_ = {w,        valueOf(p.poly, w, "poly"),    valueOf(p.init, w, "init"), p.refin,
                  p.refout, valueOf(p.xorout, w, "xorout")};
        } else {
            m_ = presetOf(p.preset);
        }
        const unsigned w = m_.width;
        if (m_.refin) {
            const uint64_t rpoly = reflect(m_.poly, w);
            for (unsigned b = 0; b < 256; ++b) {
                uint64_t c = b;
                for (int k = 0; k < 8; ++k) c = (c & 1) ? (c >> 1) ^ rpoly : c >> 1;
                t_[0][b] = c;
            }
            for (unsigned k = 1; k < 8; ++k)
                for (unsigned b = 0; b < 256; ++b)
                    t_[k][b] = (t_[k - 1][b] >> 8) ^ t_[0][t_[k - 1][b] & 0xFF];
            reg_ = reflect(m_.init, w);
        } else {
            const uint64_t lpoly = m_.poly << (64 - w);
            for (unsigned b = 0; b < 256; ++b) {
                uint64_t c = uint64_t{b} << 56;
                for (int k = 0; k < 8; ++k) c = (c >> 63) ? (c << 1) ^ lpoly : c << 1;
                t_[0][b] = c;
            }
            for (unsigned k = 1; k < 8; ++k)
                for (unsigned b = 0; b < 256; ++b)
                    t_[k][b] = (t_[k - 1][b] << 8) ^ t_[0][t_[k - 1][b] >> 56];
            reg_ = m_.init << (64 - w);
        }
    }

    void push(OpContext&, ByteSpan piece) override {
        const uint8_t* p = piece.data;
        size_t n = piece.size;
        uint64_t r = reg_;
        if (m_.refin) {
            for (; n >= 8; p += 8, n -= 8) {
                uint64_t x = r;
                for (int i = 0; i < 8; ++i) x ^= uint64_t{p[i]} << (8 * i);
                r = t_[7][x & 0xFF] ^ t_[6][(x >> 8) & 0xFF] ^ t_[5][(x >> 16) & 0xFF] ^
                    t_[4][(x >> 24) & 0xFF] ^ t_[3][(x >> 32) & 0xFF] ^ t_[2][(x >> 40) & 0xFF] ^
                    t_[1][(x >> 48) & 0xFF] ^ t_[0][x >> 56];
            }
            for (; n; ++p, --n) r = t_[0][(r ^ *p) & 0xFF] ^ (r >> 8);
        } else {
            for (; n >= 8; p += 8, n -= 8) {
                uint64_t x = r;
                for (int i = 0; i < 8; ++i) x ^= uint64_t{p[i]} << (56 - 8 * i);
                r = t_[7][x >> 56] ^ t_[6][(x >> 48) & 0xFF] ^ t_[5][(x >> 40) & 0xFF] ^
                    t_[4][(x >> 32) & 0xFF] ^ t_[3][(x >> 24) & 0xFF] ^ t_[2][(x >> 16) & 0xFF] ^
                    t_[1][(x >> 8) & 0xFF] ^ t_[0][x & 0xFF];
            }
            for (; n; ++p, --n) r = t_[0][(r >> 56) ^ *p] ^ (r << 8);
        }
        reg_ = r;
    }

    void end(OpContext& ctx) override {
        const unsigned w = m_.width;
        // The register as the unreflected CRC, then reflected out if asked, then XORed
        uint64_t crc = m_.refin ? reflect(reg_, w) : reg_ >> (64 - w);
        if (m_.refout) crc = reflect(crc, w);
        crc = (crc ^ m_.xorout) & mask(w);
        unsigned bytes = (w + 7) / 8;
        uint8_t le[8];
        for (unsigned i = 0; i < 8; ++i) le[i] = static_cast<uint8_t>(crc >> (8 * i));
        auto v = number::integerAt(le, bytes * 8, false);
        ctx.out(spec::outputs::out).write(v.data(), v.size());
    }

private:
    Model m_{};
    uint64_t reg_ = 0;
    std::array<std::array<uint64_t, 256>, 8> t_{};
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_crc_checksum, Crc)

#include "image/jpeg_entropy.h"

#include <algorithm>
#include <cstring>

namespace bineye::image::jpeg {
namespace {

constexpr size_t kRoom = 64 * 1024;
// What used() looks back over: 8 bytes, each with a zero after it
constexpr size_t kBehind = 32;
// The sizes that 8-bit samples need (tables F.1 and F.2); more is damage, and so is a DC past them
constexpr int kDcBits = 11, kAcBits = 10;
constexpr int32_t kMostDc = (1 << kDcBits) - 1;

// The value of n bits: the lower half of them are the negative ones (F.2.2.1)
int32_t value(Bits& in, int n) {
    if (!n) return 0;
    const auto v = static_cast<int32_t>(in.take(n));
    return v >> (n - 1) ? v : v - (1 << n) + 1;
}

bool addDc(Bits& in, Coder& c, int low) {
    in.fill();
    const int n = c.dc->next(in);
    if (n < 0 || n > kDcBits) return false;
    c.last += value(in, n);
    const int32_t v = c.last * (1 << low);
    return v >= -kMostDc && v <= kMostDc;
}

} // namespace

const uint8_t kZigzag[64] = {0,  1,  8,  16, 9,  2,  3,  10, 17, 24, 32, 25, 18, 11, 4,  5,
                             12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6,  7,  14, 21, 28,
                             35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
                             58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63};

// ---- the bits
// -----------------------------------------------------------------------------------

void Bits::start(uint64_t at) {
    if (at < at_ || at > at_ + end_) {
        at_ = at;
        end_ = 0;
    }
    place_ = static_cast<size_t>(at - at_);
    held_ = 0;
    have_ = 0;
    stopped_ = false;
}

// More of the file after what's there, of which the last bytes stay
bool Bits::load() {
    const size_t keep = std::min(place_, kBehind), left = end_ - place_;
    if (room_.empty()) room_.resize(kRoom);
    const uint64_t from = at_ + end_;
    const auto n = static_cast<size_t>(std::min<uint64_t>(size_ - from, kRoom - keep - left));
    if (!n) return false;
    std::memmove(room_.data(), room_.data() + place_ - keep, keep + left);
    at_ += place_ - keep;
    place_ = keep;
    end_ = keep + left;
    in_.read(from, n, room_.data() + end_);
    end_ += n;
    return true;
}

void Bits::refill() {
    while (have_ <= 56) {
        if (end_ - place_ >= 8) {
            // Whole bytes at once while none of them is FF
            uint64_t next = media::be64(&room_[place_]);
            constexpr uint64_t kOnes = 0x0101010101010101;
            if (!((~next - kOnes) & next & (kOnes << 7))) {
                const int n = (64 - have_) / 8;
                if (n < 8) next &= ~(~uint64_t{0} >> (8 * n));
                held_ |= next >> have_;
                have_ += 8 * n;
                place_ += static_cast<size_t>(n);
                return;
            }
        } else if (end_ - place_ < 2 && !load() && place_ == end_) {
            stopped_ = true;
            return;
        }
        const uint8_t b = room_[place_];
        if (b == 0xFF && (place_ + 1 == end_ || room_[place_ + 1])) {
            stopped_ = true;
            return;
        }
        held_ |= uint64_t{b} << (56 - have_);
        have_ += 8;
        place_ += b == 0xFF ? 2 : 1;
    }
}

uint64_t Bits::used() const {
    size_t p = place_;
    for (int n = std::max(have_, 0) / 8; n > 0; --n)
        p -= p >= 2 && !room_[p - 1] && room_[p - 2] == 0xFF ? 2 : 1;
    return at_ + p;
}

bool Bits::toStop() {
    if (have_ < 8) refill();
    return stopped_ && have_ < 8;
}

// ---- the codes
// ----------------------------------------------------------------------------------

bool Huffman::make(const uint8_t* counts, const uint8_t* symbols) {
    std::memset(fast_, 0, sizeof fast_);
    uint32_t code = 0, k = 0;
    for (int n = 1; n <= 16; ++n) {
        code <<= 1;
        first_[n] = static_cast<int32_t>(k) - static_cast<int32_t>(code);
        for (uint32_t i = 0; i < counts[n - 1]; ++i, ++k, ++code) {
            // The code of ones alone is none (Annex C)
            if (k > 255 || code + 1 >= 1u << n) return made_ = false;
            symbols_[k] = symbols[k];
            if (n > kFast) continue;
            const uint32_t from = code << (kFast - n);
            std::fill_n(fast_ + from, size_t{1} << (kFast - n),
                        static_cast<uint16_t>(n << 8 | symbols[k]));
        }
        past_[n] = code << (16 - n);
    }
    return made_ = true;
}

void Huffman::standard(bool ac, bool colour) {
    // Tables K.3 to K.6: how many codes there are of each length, and their symbols
    static const uint8_t kDcCounts[2][16] = {{0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0},
                                             {0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0}};
    static const uint8_t kAcCounts[2][16] = {{0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125},
                                             {0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119}};
    static const uint8_t kDc[] = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11};
    static const uint8_t kAc[2][162] = {
        {0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61,
         0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xA1, 0x08, 0x23, 0x42, 0xB1, 0xC1, 0x15, 0x52,
         0xD1, 0xF0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0A, 0x16, 0x17, 0x18, 0x19, 0x1A, 0x25,
         0x26, 0x27, 0x28, 0x29, 0x2A, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3A, 0x43, 0x44, 0x45,
         0x46, 0x47, 0x48, 0x49, 0x4A, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5A, 0x63, 0x64,
         0x65, 0x66, 0x67, 0x68, 0x69, 0x6A, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7A, 0x83,
         0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8A, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99,
         0x9A, 0xA2, 0xA3, 0xA4, 0xA5, 0xA6, 0xA7, 0xA8, 0xA9, 0xAA, 0xB2, 0xB3, 0xB4, 0xB5, 0xB6,
         0xB7, 0xB8, 0xB9, 0xBA, 0xC2, 0xC3, 0xC4, 0xC5, 0xC6, 0xC7, 0xC8, 0xC9, 0xCA, 0xD2, 0xD3,
         0xD4, 0xD5, 0xD6, 0xD7, 0xD8, 0xD9, 0xDA, 0xE1, 0xE2, 0xE3, 0xE4, 0xE5, 0xE6, 0xE7, 0xE8,
         0xE9, 0xEA, 0xF1, 0xF2, 0xF3, 0xF4, 0xF5, 0xF6, 0xF7, 0xF8, 0xF9, 0xFA},
        {0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61,
         0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xA1, 0xB1, 0xC1, 0x09, 0x23, 0x33,
         0x52, 0xF0, 0x15, 0x62, 0x72, 0xD1, 0x0A, 0x16, 0x24, 0x34, 0xE1, 0x25, 0xF1, 0x17, 0x18,
         0x19, 0x1A, 0x26, 0x27, 0x28, 0x29, 0x2A, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3A, 0x43, 0x44,
         0x45, 0x46, 0x47, 0x48, 0x49, 0x4A, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5A, 0x63,
         0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6A, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7A,
         0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8A, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97,
         0x98, 0x99, 0x9A, 0xA2, 0xA3, 0xA4, 0xA5, 0xA6, 0xA7, 0xA8, 0xA9, 0xAA, 0xB2, 0xB3, 0xB4,
         0xB5, 0xB6, 0xB7, 0xB8, 0xB9, 0xBA, 0xC2, 0xC3, 0xC4, 0xC5, 0xC6, 0xC7, 0xC8, 0xC9, 0xCA,
         0xD2, 0xD3, 0xD4, 0xD5, 0xD6, 0xD7, 0xD8, 0xD9, 0xDA, 0xE2, 0xE3, 0xE4, 0xE5, 0xE6, 0xE7,
         0xE8, 0xE9, 0xEA, 0xF2, 0xF3, 0xF4, 0xF5, 0xF6, 0xF7, 0xF8, 0xF9, 0xFA}};
    make(ac ? kAcCounts[colour] : kDcCounts[colour], ac ? kAc[colour] : kDc);
}

int Huffman::slow(Bits& in) const {
    const uint32_t v = in.peek(16);
    for (int n = kFast + 1; n <= 16; ++n) {
        if (v >= past_[n]) continue;
        in.skip(n);
        return symbols_[static_cast<int32_t>(v >> (16 - n)) + first_[n]];
    }
    // All that were looked at: with fewer than a code can have, it's the data's end
    in.skip(16);
    return -1;
}

// ---- the blocks
// ---------------------------------------------------------------------------------

bool readBlock(Bits& in, Coder& c, int16_t* block) {
    if (!addDc(in, c, 0)) return false;
    block[0] = static_cast<int16_t>(c.last);
    for (int k = 1; k < 64; ++k) {
        in.fill();
        const int rs = c.ac->next(in);
        const int n = rs & 15;
        if (n) {
            k += rs >> 4;
            if (rs < 0 || k > 63 || n > kAcBits) return false;
            block[kZigzag[k]] = static_cast<int16_t>(value(in, n));
        } else if (rs == 0xF0) {
            k += 15;
            if (k > 63) return false;
        } else {
            return rs == 0 && !in.overrun();
        }
    }
    return !in.overrun();
}

bool readDcFirst(Bits& in, Coder& c, int low, int16_t* block) {
    if (!addDc(in, c, low)) return false;
    block[0] = static_cast<int16_t>(c.last * (1 << low));
    return !in.overrun();
}

bool readDcMore(Bits& in, int low, int16_t* block) {
    in.fill();
    if (in.take(1)) block[0] = static_cast<int16_t>(block[0] | 1 << low);
    return !in.overrun();
}

bool readAcFirst(Bits& in, const Huffman& ac, const Band& b, uint32_t& run, int16_t* block) {
    if (run) {
        --run;
        return true;
    }
    for (int k = b.first; k <= b.last; ++k) {
        in.fill();
        const int rs = ac.next(in);
        if (rs < 0) return false;
        const int n = rs & 15, r = rs >> 4;
        if (n) {
            k += r;
            if (k > b.last || n > kAcBits - b.low) return false;
            block[kZigzag[k]] = static_cast<int16_t>(value(in, n) * (1 << b.low));
        } else if (r == 15) {
            k += 15;
            if (k > b.last) return false;
        } else {
            run = (1u << r) - 1;
            if (r) run += in.take(r);
            break;
        }
    }
    return !in.overrun();
}

bool readAcMore(Bits& in, const Huffman& ac, const Band& b, uint32_t& run, int16_t* block) {
    const int bit = 1 << b.low;
    // The next bit of one that's there already
    const auto more = [&](int16_t& v) {
        in.fill();
        if (in.take(1)) v = static_cast<int16_t>(v > 0 ? v + bit : v - bit);
    };
    int k = b.first;
    while (!run && k <= b.last) {
        in.fill();
        const int rs = ac.next(in);
        if (rs < 0) return false;
        const int n = rs & 15;
        int zeros = rs >> 4;
        if (n > 1) return false;
        if (!n && zeros < 15) {
            run = 1u << zeros;
            if (zeros) run += in.take(zeros);
            break;
        }
        const int fresh = !n ? 0 : in.take(1) ? bit : -bit;
        for (;; ++k) {
            if (k > b.last) return false;
            int16_t& v = block[kZigzag[k]];
            if (v) {
                more(v);
            } else if (!zeros--) {
                v = static_cast<int16_t>(fresh);
                break;
            }
        }
        ++k;
    }
    if (run) {
        for (; k <= b.last; ++k)
            if (int16_t& v = block[kZigzag[k]]) more(v);
        --run;
    }
    return !in.overrun();
}

} // namespace bineye::image::jpeg

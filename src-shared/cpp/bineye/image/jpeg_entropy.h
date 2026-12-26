#pragma once
// A JPEG scan's data: its bits, Huffman's codes for them (ITU-T T.81, Annexes C and F.2) and the
// coefficients they stand for, one block at a time, sequential or progressive (Annex G).
#include "media/internal.h"

#include <cstddef>
#include <cstdint>
#include <vector>

namespace bineye::image::jpeg {

// The zigzag's place k as a place in rows of eight
extern const uint8_t kZigzag[64];

// The bits of a scan. A marker or the file's end stops them: past it they're zeros, and overrun()
// says that some of those were taken
class Bits {
public:
    // `end`: where the file's data does
    Bits(const Rope& file, uint64_t end) : in_(file), size_(end) {}
    void start(uint64_t at);

    // 16 bits or more to take, but for a stop
    void fill() {
        if (have_ < 32 && !stopped_) refill();
    }
    // The next n bits, 1 to 16
    uint32_t peek(int n) const { return static_cast<uint32_t>(held_ >> (64 - n)); }
    void skip(int n) {
        held_ <<= n;
        have_ -= n;
    }
    uint32_t take(int n) {
        const uint32_t v = peek(n);
        skip(n);
        return v;
    }
    bool overrun() const { return have_ < 0; }

    // The first byte that no taken bit is of
    uint64_t used() const;
    // Past the bits to the next byte. False: whole bytes are left before the stop, or it isn't one
    bool toStop();
    // Where the bits stopped: a marker, or the file's end
    uint64_t stop() const { return at_ + place_; }
    // An FF that ends the file could be data or a marker
    bool atEnd() const { return stopped_ && stop() + 1 >= size_; }

private:
    void refill();
    bool load();

    media::Bytes in_;
    uint64_t size_;
    std::vector<uint8_t> room_;
    uint64_t at_ = 0; // where in the file room_ is
    size_t place_ = 0, end_ = 0;
    uint64_t held_ = 0; // the next bit is the highest
    int have_ = 0;
    bool stopped_ = false;
};

class Huffman {
public:
    // `counts`: of the codes of 1 to 16 bits. False when there can't be so many
    bool make(const uint8_t* counts, const uint8_t* symbols);
    // One of the four that Annex K gives: motion JPEG's frames leave them out
    void standard(bool ac, bool colour);
    bool made() const { return made_; }
    // The next symbol, or -1: no code begins like that
    int next(Bits& in) const {
        const uint16_t e = fast_[in.peek(kFast)];
        if (!e) return slow(in);
        in.skip(e >> 8);
        return e & 255;
    }

private:
    static constexpr int kFast = 9;
    int slow(Bits& in) const;

    bool made_ = false;
    uint16_t fast_[1 << kFast] = {}; // the code's length and its symbol
    uint32_t past_[17] = {};         // past the last code of each length, as 16 bits
    int32_t first_[17] = {};         // a code of that length and this are its symbol's place
    uint8_t symbols_[256] = {};
};

// What one component's blocks are read with
struct Coder {
    const Huffman *dc = nullptr, *ac = nullptr;
    int32_t last = 0; // its DC before
};
// A progressive scan's part of the coefficients (G.1.1.1)
struct Band {
    int first = 0, last = 63, high = 0, low = 0;
};

// Each reads one block, its coefficients in rows of eight. False: the data ends in it, when
// overrun() says so, or no picture has such data
bool readBlock(Bits& in, Coder& c, int16_t* block);
bool readDcFirst(Bits& in, Coder& c, int low, int16_t* block);
bool readDcMore(Bits& in, int low, int16_t* block);
// `run`: the blocks to come that have nothing new
bool readAcFirst(Bits& in, const Huffman& ac, const Band& b, uint32_t& run, int16_t* block);
bool readAcMore(Bits& in, const Huffman& ac, const Band& b, uint32_t& run, int16_t* block);

} // namespace bineye::image::jpeg

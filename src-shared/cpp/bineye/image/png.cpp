#include "image/png.h"

#include "core/crc32.h"

#include <zlib-ng.h>

#include <algorithm>
#include <array>
#include <cstring>
#include <new>
#include <vector>

namespace bineye::image {
namespace {

constexpr size_t kFeed = 64 * 1024;
constexpr size_t kIdat = 64 * 1024;

void put32(uint8_t* p, uint32_t v) {
    p[0] = static_cast<uint8_t>(v >> 24);
    p[1] = static_cast<uint8_t>(v >> 16);
    p[2] = static_cast<uint8_t>(v >> 8);
    p[3] = static_cast<uint8_t>(v);
}

// A chunk: its length, type, data and the CRC-32 of the type and data
void chunk(ChunkSink& out, const char (&type)[5], const uint8_t* data, size_t n) {
    uint8_t head[8];
    put32(head, static_cast<uint32_t>(n));
    std::memcpy(head + 4, type, 4);
    out.write(head, sizeof head);
    if (n) out.write(data, n);
    uint32_t crc = crc32Update(0, head + 4, 4);
    crc = crc32Update(crc, data, n);
    uint8_t tail[4];
    put32(tail, crc);
    out.write(tail, sizeof tail);
}

class Deflater {
public:
    explicit Deflater(ChunkSink& out) : out_(out) {
        std::memset(&z_, 0, sizeof z_);
        if (zng_deflateInit2(&z_, kPngLevel, Z_DEFLATED, 15, 8, Z_DEFAULT_STRATEGY) != Z_OK)
            throw std::bad_alloc();
        room_.resize(zng_deflateBound(&z_, kFeed) + 64);
        pending_.reserve(kIdat * 2);
    }
    ~Deflater() { zng_deflateEnd(&z_); }
    Deflater(const Deflater&) = delete;
    Deflater& operator=(const Deflater&) = delete;

    // One block of raw rows, with room for all it makes (a call's room never cuts a block)
    void feed(const uint8_t* p, size_t n, bool last) {
        z_.next_in = p;
        z_.avail_in = static_cast<uint32_t>(n);
        const int flush = last ? Z_FINISH : Z_NO_FLUSH;
        for (;;) {
            z_.next_out = room_.data();
            z_.avail_out = static_cast<uint32_t>(room_.size());
            const int rc = zng_deflate(&z_, flush);
            if (rc == Z_MEM_ERROR || rc == Z_STREAM_ERROR) throw std::bad_alloc();
            pending_.insert(pending_.end(), room_.data(),
                            room_.data() + (room_.size() - z_.avail_out));
            if (last ? rc == Z_STREAM_END : (z_.avail_in == 0 && z_.avail_out != 0)) break;
        }
        size_t at = 0;
        for (; pending_.size() - at >= kIdat; at += kIdat)
            chunk(out_, "IDAT", &pending_[at], kIdat);
        if (last && at < pending_.size()) {
            chunk(out_, "IDAT", &pending_[at], pending_.size() - at);
            at = pending_.size();
        }
        pending_.erase(pending_.begin(), pending_.begin() + static_cast<std::ptrdiff_t>(at));
    }

private:
    ChunkSink& out_;
    zng_stream z_;
    std::vector<uint8_t> room_, pending_;
};

} // namespace

void writeBilevelPng(uint32_t width, uint32_t height,
                     const std::function<void(uint32_t y, uint8_t* bits)>& row, ChunkSink& out,
                     const std::function<void()>& tick) {
    static constexpr std::array<uint8_t, 8> kSignature{0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};
    out.write(kSignature.data(), kSignature.size());
    uint8_t ihdr[13];
    put32(ihdr, width);
    put32(ihdr + 4, height);
    ihdr[8] = 1;  // bit depth
    ihdr[9] = 0;  // greyscale
    ihdr[10] = 0; // deflate
    ihdr[11] = 0; // adaptive filtering, every row's filter None
    ihdr[12] = 0; // no interlace
    chunk(out, "IHDR", ihdr, sizeof ihdr);

    const size_t stride = 1 + (static_cast<size_t>(width) + 7) / 8;
    Deflater deflater(out);
    std::vector<uint8_t> block;
    block.reserve(kFeed);
    std::vector<uint8_t> line(stride);
    for (uint32_t y = 0; y < height; ++y) {
        line[0] = 0;
        row(y, line.data() + 1);
        for (size_t at = 0; at < stride;) {
            const size_t take = std::min(stride - at, kFeed - block.size());
            block.insert(block.end(), line.begin() + static_cast<std::ptrdiff_t>(at),
                         line.begin() + static_cast<std::ptrdiff_t>(at + take));
            at += take;
            if (block.size() == kFeed) {
                if (tick) tick();
                deflater.feed(block.data(), block.size(), false);
                block.clear();
            }
        }
    }
    if (tick) tick();
    deflater.feed(block.data(), block.size(), true);
    chunk(out, "IEND", nullptr, 0);
}

} // namespace bineye::image

#include "image/png_writer.h"

#include "core/crc32.h"

#include <algorithm>
#include <array>
#include <cstring>
#include <new>

namespace bineye::image {
namespace {

// Measured (--bench-image): a photo is 3 % larger than at zlib's usual 6, in less than half the
// time
constexpr int kLevel = 4;
constexpr size_t kFeed = 64 * 1024;
constexpr size_t kIdat = 64 * 1024;

void put32(uint8_t* p, uint32_t v) {
    for (int i = 0; i < 4; ++i) p[i] = static_cast<uint8_t>(v >> (24 - 8 * i));
}

// A chunk: its length, type, data and the CRC-32 of the type and data
void chunk(ChunkSink& out, const char (&type)[5], const uint8_t* data, size_t n) {
    uint8_t head[8], tail[4];
    put32(head, static_cast<uint32_t>(n));
    std::memcpy(head + 4, type, 4);
    out.write(head, sizeof head);
    if (n) out.write(data, n);
    put32(tail, crc32Update(crc32Update(0, head + 4, 4), data, n));
    out.write(tail, sizeof tail);
}

uint8_t paeth(int a, int b, int c) {
    const int pa = b > c ? b - c : c - b;
    const int pb = a > c ? a - c : c - a;
    const int d = a + b - 2 * c;
    const int pc = d < 0 ? -d : d;
    const int nearer = pb <= pc ? b : c;
    return static_cast<uint8_t>(pa <= pb && pa <= pc ? a : nearer);
}

// The sum of the bytes taken as signed differences: PNG's own rule of thumb for the filter that
// compresses best (section 12.7)
uint64_t weight(const uint8_t* p, size_t n) {
    uint64_t sum = 0;
    while (n) {
        const size_t part = std::min<size_t>(n, 1u << 20);
        uint32_t s = 0;
        for (size_t i = 0; i < part; ++i) s += p[i] < 128 ? p[i] : 256u - p[i];
        sum += s;
        p += part;
        n -= part;
    }
    return sum;
}

} // namespace

PngWriter::PngWriter(ChunkSink& out, uint32_t width, uint32_t height, PngColour colour,
                     uint8_t depth, const std::vector<uint8_t>& palette)
    : out_(out) {
    const uint32_t channels = colour == PngColour::Rgba ? 4 : colour == PngColour::Rgb ? 3 : 1;
    n_ = static_cast<size_t>((uint64_t{width} * channels * depth + 7) / 8);
    pixel_ = std::max<size_t>(1, size_t{channels} * depth / 8);
    // PNG's advice: no filter for indexes and for less than 8 bits
    filter_ = colour != PngColour::Palette && depth >= 8;
    for (auto& line : lines_) {
        line.resize(n_ + 1);
        if (!filter_) break;
    }
    if (filter_) above_.resize(n_);
    for (size_t i = 0; i < 5 && !lines_[i].empty(); ++i) lines_[i][0] = static_cast<uint8_t>(i);
    block_.reserve(kFeed);
    room_.resize(kFeed + kFeed / 8);

    static constexpr std::array<uint8_t, 8> kSignature{0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};
    out_.write(kSignature.data(), kSignature.size());
    uint8_t ihdr[13]{};
    put32(ihdr, width);
    put32(ihdr + 4, height);
    ihdr[8] = depth;
    ihdr[9] = static_cast<uint8_t>(colour);
    chunk(out_, "IHDR", ihdr, sizeof ihdr);
    if (colour == PngColour::Palette) {
        std::vector<uint8_t> colours, alphas;
        size_t opaque = 0; // tRNS ends at the last colour that isn't opaque
        for (size_t i = 0; i + 4 <= palette.size(); i += 4) {
            colours.insert(colours.end(), palette.begin() + static_cast<std::ptrdiff_t>(i),
                           palette.begin() + static_cast<std::ptrdiff_t>(i + 3));
            alphas.push_back(palette[i + 3]);
            if (palette[i + 3] != 255) opaque = alphas.size();
        }
        chunk(out_, "PLTE", colours.data(), colours.size());
        if (opaque) chunk(out_, "tRNS", alphas.data(), opaque);
    }

    std::memset(&z_, 0, sizeof z_);
    if (zng_deflateInit2(&z_, kLevel, Z_DEFLATED, 15, 8, Z_DEFAULT_STRATEGY) != Z_OK)
        throw std::bad_alloc();
}

PngWriter::~PngWriter() {
    zng_deflateEnd(&z_);
}

void PngWriter::row(const uint8_t* bytes) {
    if (filter_) {
        filtered(bytes);
        return;
    }
    std::memcpy(lines_[0].data() + 1, bytes, n_);
    take(lines_[0].data(), n_ + 1);
}

void PngWriter::filtered(const uint8_t* x) {
    const uint8_t* up = above_.data();
    const size_t k = std::min(pixel_, n_);
    uint8_t *none = lines_[0].data() + 1, *sub = lines_[1].data() + 1,
            *above = lines_[2].data() + 1, *mean = lines_[3].data() + 1,
            *path = lines_[4].data() + 1;
    std::memcpy(none, x, n_);
    for (size_t i = 0; i < k; ++i) {
        sub[i] = x[i];
        mean[i] = static_cast<uint8_t>(x[i] - up[i] / 2);
        path[i] = static_cast<uint8_t>(x[i] - up[i]);
    }
    for (size_t i = k; i < n_; ++i) sub[i] = static_cast<uint8_t>(x[i] - x[i - k]);
    for (size_t i = 0; i < n_; ++i) above[i] = static_cast<uint8_t>(x[i] - up[i]);
    for (size_t i = k; i < n_; ++i) mean[i] = static_cast<uint8_t>(x[i] - (x[i - k] + up[i]) / 2);
    for (size_t i = k; i < n_; ++i)
        path[i] = static_cast<uint8_t>(x[i] - paeth(x[i - k], up[i], up[i - k]));
    size_t best = 0;
    uint64_t least = UINT64_MAX;
    for (size_t f = 0; f < 5; ++f) {
        const uint64_t w = weight(lines_[f].data() + 1, n_);
        if (w < least) least = w, best = f;
    }
    std::memcpy(above_.data(), x, n_);
    take(lines_[best].data(), n_ + 1);
}

void PngWriter::take(const uint8_t* p, size_t n) {
    while (n) {
        const size_t part = std::min(n, kFeed - block_.size());
        block_.insert(block_.end(), p, p + part);
        p += part;
        n -= part;
        if (block_.size() == kFeed) feed(false);
    }
}

void PngWriter::feed(bool last) {
    z_.next_in = block_.data();
    z_.avail_in = static_cast<uint32_t>(block_.size());
    for (;;) {
        z_.next_out = room_.data();
        z_.avail_out = static_cast<uint32_t>(room_.size());
        const int rc = zng_deflate(&z_, last ? Z_FINISH : Z_NO_FLUSH);
        if (rc == Z_MEM_ERROR || rc == Z_STREAM_ERROR) throw std::bad_alloc();
        pending_.insert(pending_.end(), room_.data(), room_.data() + (room_.size() - z_.avail_out));
        if (last ? rc == Z_STREAM_END : (z_.avail_in == 0 && z_.avail_out != 0)) break;
    }
    block_.clear();
    size_t at = 0;
    for (; pending_.size() - at >= kIdat; at += kIdat) chunk(out_, "IDAT", &pending_[at], kIdat);
    if (last && at < pending_.size()) {
        chunk(out_, "IDAT", &pending_[at], pending_.size() - at);
        at = pending_.size();
    }
    pending_.erase(pending_.begin(), pending_.begin() + static_cast<std::ptrdiff_t>(at));
}

void PngWriter::finish() {
    feed(true);
    chunk(out_, "IEND", nullptr, 0);
}

} // namespace bineye::image

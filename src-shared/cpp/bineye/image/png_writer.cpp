#include "image/png_writer.h"

#include "core/crc32.h"

#include <algorithm>
#include <array>
#include <cstring>
#include <iterator>
#include <new>
#include <utility>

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

// A chunk: its length, type, data and the CRC-32 of the type and data. `number`: fdAT's, before
// its data
void chunk(ChunkSink& out, const char (&type)[5], const uint8_t* data, size_t n,
           std::optional<uint32_t> number = std::nullopt) {
    uint8_t head[12], tail[4];
    const size_t more = number ? 4 : 0;
    put32(head, static_cast<uint32_t>(n + more));
    std::memcpy(head + 4, type, 4);
    if (number) put32(head + 8, *number);
    out.write(head, 8 + more);
    if (n) out.write(data, n);
    put32(tail, crc32Update(crc32Update(0, head + 4, 4 + more), data, n));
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

PngLayout::PngLayout(RowKind kind, bool oneBit, bool alpha) {
    switch (kind) {
    case RowKind::Grey8:
        if (oneBit) depth_ = 1;
        break;
    case RowKind::Grey16:
        depth_ = 16;
        break;
    case RowKind::Index8:
        colour_ = PngColour::Palette;
        break;
    case RowKind::Rgba16:
        depth_ = 16;
        [[fallthrough]];
    case RowKind::Rgba8:
        colour_ = alpha ? PngColour::Rgba : PngColour::Rgb;
        break;
    }
}

void PngLayout::arrange(uint8_t* p, size_t n) const {
    const bool wide = depth_ == 16;
    if (wide)
        for (size_t i = 0; i < n; i += 2) std::swap(p[i], p[i + 1]);
    if (colour_ == PngColour::Rgb) {
        const size_t rgb = wide ? 6 : 3, rgba = wide ? 8 : 4;
        for (size_t from = 0, to = 0; from < n; from += rgba, to += rgb)
            std::copy_n(p + from, rgb, p + to);
    }
    if (depth_ == 1) {
        for (size_t i = 0; i < n; i += 8) {
            uint8_t bits = 0;
            for (size_t k = 0; k < 8 && i + k < n; ++k)
                if (p[i + k]) bits |= static_cast<uint8_t>(0x80 >> k);
            p[i / 8] = bits;
        }
    }
}

PngChunks::PngChunks(ChunkSink& out, uint32_t width, uint32_t height, PngColour colour,
                     uint8_t depth, const std::vector<uint8_t>& palette,
                     const std::optional<Animation>& animation)
    : out_(out) {
    static constexpr std::array<uint8_t, 8> kSignature{0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};
    out_.write(kSignature.data(), kSignature.size());
    uint8_t ihdr[13]{};
    put32(ihdr, width);
    put32(ihdr + 4, height);
    ihdr[8] = depth;
    ihdr[9] = static_cast<uint8_t>(colour);
    chunk(out_, "IHDR", ihdr, sizeof ihdr);
    if (animation) {
        uint8_t control[8];
        put32(control, animation->frames);
        put32(control + 4, animation->plays);
        chunk(out_, "acTL", control, sizeof control);
    }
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
}

void PngChunks::frame(const PngFrame& f) {
    endData();
    ++frames_;
    uint8_t control[26]{}; // the byte before the last: it stays
    const uint32_t numbers[] = {counter_++, f.width, f.height, f.x, f.y};
    for (size_t i = 0; i < std::size(numbers); ++i) put32(control + 4 * i, numbers[i]);
    put32(control + 20, uint32_t{f.delay} << 16 | f.delayOf);
    control[25] = f.over;
    chunk(out_, "fcTL", control, sizeof control);
}

// The first frame's data lies where a still picture's does
void PngChunks::dataChunk(const uint8_t* p, size_t n) {
    if (frames_ < 2)
        chunk(out_, "IDAT", p, n);
    else
        chunk(out_, "fdAT", p, n, counter_++);
}

void PngChunks::data(const uint8_t* p, size_t n) {
    pending_.insert(pending_.end(), p, p + n);
    size_t at = 0;
    for (; pending_.size() - at >= kIdat; at += kIdat) dataChunk(&pending_[at], kIdat);
    pending_.erase(pending_.begin(), pending_.begin() + static_cast<std::ptrdiff_t>(at));
}

void PngChunks::endData() {
    if (!pending_.empty()) dataChunk(pending_.data(), pending_.size());
    pending_.clear();
}

void PngChunks::finish() {
    endData();
    chunk(out_, "IEND", nullptr, 0);
}

PngPacker::PngPacker(PngColour colour, uint8_t depth, Out out)
    : out_(std::move(out)),
      bits_((colour == PngColour::Rgba  ? 4u
             : colour == PngColour::Rgb ? 3u
                                        : 1u) *
            depth),
      // PNG's advice: no filter for indexes and for less than 8 bits
      filter_(colour != PngColour::Palette && depth >= 8) {
    pixel_ = std::max<size_t>(1, bits_ / 8);
    block_.reserve(kFeed);
    room_.resize(kFeed + kFeed / 8);
    std::memset(&z_, 0, sizeof z_);
    if (zng_deflateInit2(&z_, kLevel, Z_DEFLATED, 15, 8, Z_DEFAULT_STRATEGY) != Z_OK)
        throw std::bad_alloc();
}

PngPacker::~PngPacker() {
    zng_deflateEnd(&z_);
}

void PngPacker::begin(uint32_t width) {
    zng_deflateReset(&z_);
    block_.clear();
    n_ = static_cast<size_t>((uint64_t{width} * bits_ + 7) / 8);
    for (size_t i = 0; i < (filter_ ? std::size(lines_) : 1); ++i) {
        lines_[i].resize(n_ + 1);
        lines_[i][0] = static_cast<uint8_t>(i);
    }
    if (filter_) above_.assign(n_, 0);
}

void PngPacker::row(const uint8_t* bytes) {
    if (filter_) {
        filtered(bytes);
        return;
    }
    std::memcpy(lines_[0].data() + 1, bytes, n_);
    take(lines_[0].data(), n_ + 1);
}

void PngPacker::filtered(const uint8_t* x) {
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

void PngPacker::take(const uint8_t* p, size_t n) {
    while (n) {
        const size_t part = std::min(n, kFeed - block_.size());
        block_.insert(block_.end(), p, p + part);
        p += part;
        n -= part;
        if (block_.size() == kFeed) feed(false);
    }
}

void PngPacker::feed(bool last) {
    z_.next_in = block_.data();
    z_.avail_in = static_cast<uint32_t>(block_.size());
    for (;;) {
        z_.next_out = room_.data();
        z_.avail_out = static_cast<uint32_t>(room_.size());
        const int rc = zng_deflate(&z_, last ? Z_FINISH : Z_NO_FLUSH);
        if (rc == Z_MEM_ERROR || rc == Z_STREAM_ERROR) throw std::bad_alloc();
        if (z_.avail_out != room_.size()) out_(room_.data(), room_.size() - z_.avail_out);
        if (last ? rc == Z_STREAM_END : (z_.avail_in == 0 && z_.avail_out != 0)) break;
    }
    block_.clear();
}

void PngPacker::end() {
    feed(true);
}

PngWriter::PngWriter(ChunkSink& out, uint32_t width, uint32_t height, PngColour colour,
                     uint8_t depth, const std::vector<uint8_t>& palette)
    : file_(out, width, height, colour, depth, palette),
      rows_(colour, depth, [this](const uint8_t* p, size_t n) { file_.data(p, n); }) {
    rows_.begin(width);
}

void PngWriter::finish() {
    rows_.end();
    file_.finish();
}

} // namespace bineye::image

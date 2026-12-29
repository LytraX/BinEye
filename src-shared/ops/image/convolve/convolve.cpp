// Convolve: each value of a picture becomes a sum of its neighbours' by a kernel's weights, divided
// and moved. Rows only: as many of the picture's as the kernel is high are held.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

#include "../rows.h"
#include "kernel.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <numeric>
#include <optional>
#include <string_view>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_filter_convolve;
using image::RowKind;
using image::RowReader;
using spec::Edges;

// The same texts are the ones Your own starts from (convolve-kernels.ts)
std::string_view kernelText(spec::Kernel kernel) {
    switch (kernel) {
    case spec::Kernel::sharpen:
        return "0 -1 0\n-1 5 -1\n0 -1 0";
    case spec::Kernel::box:
        return "1 1 1\n1 1 1\n1 1 1";
    case spec::Kernel::gaussian3:
        return "1 2 1\n2 4 2\n1 2 1";
    case spec::Kernel::gaussian5:
        return "1 4 6 4 1\n4 16 24 16 4\n6 24 36 24 6\n4 16 24 16 4\n1 4 6 4 1";
    case spec::Kernel::laplacian:
        return "0 1 0\n1 -4 1\n0 1 0";
    case spec::Kernel::sobelAcross:
        return "-1 0 1\n-2 0 2\n-1 0 1";
    case spec::Kernel::sobelDown:
        return "-1 -2 -1\n0 0 0\n1 2 1";
    default: // emboss
        return "-2 -1 0\n-1 1 1\n0 1 2";
    }
}

// Where the pixel lies that stands for number i of n, i up to a kernel's half outside; -1 for black
int64_t inside(int64_t i, int64_t n, Edges edges) {
    if (i >= 0 && i < n) return i;
    switch (edges) {
    case Edges::mirror: {
        if (n == 1) return 0;
        const int64_t period = 2 * (n - 1), at = (i % period + period) % period;
        return std::min(at, period - at);
    }
    case Edges::wrap:
        return (i % n + n) % n;
    case Edges::black:
        return -1;
    default: // repeat
        return std::clamp<int64_t>(i, 0, n - 1);
    }
}

struct Settings {
    convolve::Kernel kernel;
    double divisor = 1, offset = 0;
    Edges edges = Edges::repeat;
    bool grey = false, wide = false;
    bool alpha = false; // it's there and it changes too

    double most() const { return wide ? 65535 : 255; }
};

// A row of the result, a block of pixels at a time
class Rows {
public:
    virtual ~Rows() = default;
    virtual void make(uint32_t y, uint32_t x, uint32_t n, uint8_t* out) = 0;
};

// Sums in Float, which holds each of them exactly: they are whole numbers under 2^24 or 2^53
template <class Float>
class RowsIn : public Rows {
public:
    RowsIn(RowReader& from, const Settings& s, uint32_t block)
        : from_(from),
          s_(s),
          channels_(s.grey ? 1 : 4),
          across_(s.kernel.width / 2),
          down_(s.kernel.height / 2),
          split_(convolve::split(s.kernel, parts_)),
          bytes_(size_t{block} * channels_ * (s.wide ? 2 : 1)),
          padded_((size_t{block} + 2 * across_) * channels_),
          sum_(size_t{block} * channels_) {
        held_.resize(s.kernel.height);
        const size_t each = split_ ? sum_.size() : padded_.size();
        for (Held& h : held_) h.values.resize(each);
    }

    void make(uint32_t y, uint32_t x, uint32_t n, uint8_t* out) override {
        const size_t count = size_t{n} * channels_;
        if (x != x_ || n != n_) {
            for (Held& h : held_) h.row = kNone;
            x_ = x;
            n_ = n;
        }
        const uint32_t height = s_.kernel.height;
        int64_t rows[convolve::kMostSide];
        for (uint32_t j = 0; j < height; ++j)
            rows[j] = inside(int64_t{y} + j - down_, from_.info().height, s_.edges);

        std::fill_n(sum_.data(), count, Float{0});
        for (uint32_t j = 0; j < height; ++j) {
            if (rows[j] < 0) continue;
            if (split_) {
                if (parts_.down[j])
                    add(hold(rows[j], rows, height), static_cast<Float>(parts_.down[j]), count);
                continue;
            }
            const int64_t* w = &s_.kernel.weights[size_t{j} * s_.kernel.width];
            if (std::all_of(w, w + s_.kernel.width, [](int64_t v) { return v == 0; })) continue;
            const Float* values = hold(rows[j], rows, height);
            for (uint32_t i = 0; i < s_.kernel.width; ++i)
                if (w[i]) add(values + size_t{i} * channels_, static_cast<Float>(w[i]), count);
        }
        s_.wide ? finish<uint16_t>(y, x, n, out) : finish<uint8_t>(y, x, n, out);
    }

private:
    static constexpr int64_t kNone = -2;
    // A row of the picture: its values with the kernel's half on both sides, or their sums across
    struct Held {
        int64_t row = kNone;
        OpVector<Float> values;
    };

    void add(const Float* from, Float times, size_t count) {
        Float* to = sum_.data();
        for (size_t i = 0; i < count; ++i) to[i] += from[i] * times;
    }

    const Float* hold(int64_t row, const int64_t* rows, uint32_t height) {
        Held* free = nullptr;
        for (Held& h : held_) {
            if (h.row == row) return h.values.data();
            if (std::find(rows, rows + height, h.row) == rows + height) free = &h;
        }
        free->row = kNone; // until it's read
        Float* to = split_ ? padded_.data() : free->values.data();
        s_.wide ? read<uint16_t>(static_cast<uint32_t>(row), to)
                : read<uint8_t>(static_cast<uint32_t>(row), to);
        if (split_) {
            const size_t count = size_t{n_} * channels_;
            Float* sums = free->values.data();
            std::fill_n(sums, count, Float{0});
            for (size_t i = 0; i < parts_.across.size(); ++i) {
                const auto w = static_cast<Float>(parts_.across[i]);
                const Float* at = to + i * channels_;
                if (w != 0)
                    for (size_t k = 0; k < count; ++k) sums[k] += at[k] * w;
            }
        }
        free->row = row;
        return free->values.data();
    }

    template <class Channel>
    void pixels(uint32_t row, uint32_t x, uint32_t n, Float* to) {
        s_.grey ? from_.row(row, x, n, bytes_.data()) : from_.rgba(row, x, n, bytes_.data());
        const uint8_t* p = bytes_.data();
        const size_t count = size_t{n} * channels_;
        for (size_t i = 0; i < count; ++i) {
            Channel v;
            std::memcpy(&v, p + i * sizeof v, sizeof v);
            to[i] = static_cast<Float>(v);
        }
    }

    // The block's pixels with those beside it, the picture's own or what the edge has there
    template <class Channel>
    void read(uint32_t row, Float* to) {
        const int64_t width = from_.info().width, reach = across_;
        for (int64_t i = -reach; i < reach; ++i) {
            // Left of the block, then right of it
            const int64_t at = i < 0 ? i : int64_t{n_} + i;
            Float* pixel = to + static_cast<size_t>(at + reach) * channels_;
            const int64_t source = inside(int64_t{x_} + at, width, s_.edges);
            if (source < 0)
                std::fill_n(pixel, channels_, Float{0});
            else
                pixels<Channel>(row, static_cast<uint32_t>(source), 1, pixel);
        }
        pixels<Channel>(row, x_, n_, to + size_t{across_} * channels_);
    }

    template <class Channel>
    void finish(uint32_t y, uint32_t x, uint32_t n, uint8_t* out) {
        // floor(s / d + 1 / 2) + offset is floor((2 s + d + 2 d offset) / 2 d). Every term is a
        // whole number under 2^53, and what's cut to 0..most first divides without a wrong floor:
        // a quotient under 2^16 that isn't whole is at least 1 / 2^33 below the next number
        const double d = std::abs(s_.divisor), two = s_.divisor < 0 ? -2 : 2;
        const double more = d + 2 * d * s_.offset, by = 2 * d, top = by * s_.most();
        const Float* sum = sum_.data();
        const size_t count = size_t{n} * channels_;
        for (size_t i = 0; i < count; ++i) {
            double v = static_cast<double>(sum[i]) * two + more;
            v = v > 0 ? v : 0;
            v = v < top ? v : top;
            const auto c = static_cast<Channel>(static_cast<int32_t>(v / by));
            std::memcpy(out + i * sizeof c, &c, sizeof c);
        }
        if (s_.grey || s_.alpha) return;
        from_.rgba(y, x, n, bytes_.data());
        for (size_t i = 3; i < count; i += 4)
            std::memcpy(out + i * sizeof(Channel), &bytes_[i * sizeof(Channel)], sizeof(Channel));
    }

    RowReader& from_;
    const Settings& s_;
    size_t channels_;
    uint32_t across_, down_;
    convolve::Split parts_;
    bool split_;
    OpVector<uint8_t> bytes_;
    OpVector<Float> padded_, sum_;
    std::vector<Held> held_;
    uint32_t x_ = 0, n_ = 0;
};

class Convolve : public picture::RowsOp {
    // Pixels at once: a picture can be one row of 100 million
    static constexpr uint32_t kBlock = 1u << 16;

    bool begin(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        s_.kernel = convolve::readKernel(p.kernel == spec::Kernel::own ? std::string_view(p.weights)
                                                                       : kernelText(p.kernel));
        const auto& weights = s_.kernel.weights;
        const int64_t sum = std::accumulate(weights.begin(), weights.end(), int64_t{0});
        const int64_t divisor = p.divisor == spec::Divisor::fixed ? p.by : sum ? sum : 1;
        if (!divisor) throw InputError(spec::errors::noDivisor);
        s_.divisor = static_cast<double>(divisor);
        s_.offset = static_cast<double>(p.offset);
        s_.edges = p.edges;

        const RowReader& from = reader_.emplace(ctx.input().rope());
        const image::Info& info = from.info();
        bool canHide = image::hasAlpha(info);
        for (size_t i = 3; i < from.palette().size(); i += 4)
            canHide = canHide || from.palette()[i] != 255;
        s_.grey = picture::isGrey(from);
        s_.wide = from.wide();
        s_.alpha = p.alpha && canHide;
        const RowKind kind = s_.grey ? from.kind() : s_.wide ? RowKind::Rgba16 : RowKind::Rgba8;
        made_ = picture::packedAs(kind, info.width, info.height);
        if (!s_.grey && !canHide) made_.flags |= image::kOpaque;
        rows_ = info.height;
        const uint32_t block = std::min(info.width, kBlock);
        pixel_ = image::kindBytes(kind);
        line_.resize(block * pixel_);

        double most = 0;
        for (const int64_t w : weights) most += static_cast<double>(std::abs(w)) * s_.most();
        if (most < 1 << 24)
            work_ = std::make_unique<RowsIn<float>>(*reader_, s_, block);
        else
            work_ = std::make_unique<RowsIn<double>>(*reader_, s_, block);
        return true;
    }

    uint64_t row(OpContext& ctx, uint32_t y) override {
        for (uint32_t x = 0; x < made_.width; x += kBlock) {
            ctx.checkCancel();
            const uint32_t n = std::min(made_.width - x, kBlock);
            work_->make(y, x, n, line_.data());
            ctx.out(spec::outputs::out).write(line_.data(), n * pixel_);
        }
        return made_.rowBytes;
    }

    void end(OpContext& ctx) override { picture::finish(ctx.out(spec::outputs::out), made_); }

    std::optional<RowReader> reader_;
    Settings s_;
    std::unique_ptr<Rows> work_;
    image::Info made_;
    OpVector<uint8_t> line_;
    size_t pixel_ = 1;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_filter_convolve, Convolve)

// Lowest bits: the lowest bits of a picture's channels, one pixel after the other, as bytes.
//
// Each pixel gives one group of bits, its channels in order. A byte filled from its highest bit
// takes each channel's highest taken bit first, one filled from its lowest bit the lowest first:
// so what a program put in as whole groups of bits comes out with every bit at its own weight.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

#include "../columns.h"
#include "../rows.h"
#include "../switches.h"

#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_bits_lowest;
using image::RowKind;

class LowestBits : public picture::PiecesOp {
    bool begin(OpContext& ctx) override {
        reader_.emplace(ctx.input().rope());
        const image::Info& info = reader_->info();
        const auto p = spec::readParams(ctx.params);
        const uint32_t on = picture::switchesOf(p.channels);
        const RowKind kind = reader_->kind();
        if (!on) throw InputError(spec::errors::noChannels);
        if ((on & picture::kA) && kind != RowKind::Index8 && !image::hasAlpha(info))
            throw InputError(spec::errors::noAlpha);
        if (kind == RowKind::Grey8 || kind == RowKind::Grey16) {
            // Its red, green and blue are one value
            channels_[count_++] = 0;
        } else {
            const bool bgr = p.colours == spec::Colours::bgr;
            for (uint32_t c : {bgr ? 2u : 0u, 1u, bgr ? 0u : 2u, 3u})
                if (on >> c & 1) channels_[count_++] = c;
        }
        bits_ = static_cast<uint32_t>(p.bits);
        low_ = p.firstBit == spec::FirstBit::lowest;
        height_ = info.height;
        width_ = info.width;
        if (p.order == spec::Order::columns)
            columns_.emplace(*reader_, true, false, ctx.memoryAvailable());
        else
            line_.resize(size_t{width_} * (reader_->wide() ? 8 : 4));
        return true;
    }

    uint64_t piece(OpContext& ctx) override {
        if (columns_) {
            uint64_t done;
            if (const uint8_t* column = columns_->next(done)) {
                take(ctx, column, height_);
                ended_ = ++at_ == width_;
            }
            ctx.progress.set(columns_->done(), columns_->total());
            return done;
        }
        reader_->rgba(at_, 0, width_, line_.data());
        take(ctx, line_.data(), width_);
        ctx.progress.set(++at_, height_);
        ended_ = at_ == height_;
        return line_.size();
    }

    // The bits that fill no byte are left out
    void end(OpContext&) override {}

    void take(OpContext& ctx, const uint8_t* p, uint32_t n) {
        bytes_.clear();
        reader_->wide() ? pack<2>(p, n) : pack<1>(p, n);
        ctx.out(spec::outputs::out).write(bytes_.data(), bytes_.size());
    }

    template <size_t channel>
    void pack(const uint8_t* p, uint32_t n) {
        const uint32_t group = count_ * bits_, mask = (1u << bits_) - 1;
        // The low byte of a 16-bit value is its first
        for (uint32_t x = 0; x < n; ++x, p += channel * 4) {
            uint32_t v = 0;
            if (low_) {
                for (uint32_t i = 0; i < count_; ++i)
                    v |= (p[channels_[i] * channel] & mask) << (i * bits_);
                held_ |= uint64_t{v} << have_;
                for (have_ += group; have_ >= 8; have_ -= 8, held_ >>= 8)
                    bytes_.push_back(static_cast<uint8_t>(held_));
            } else {
                for (uint32_t i = 0; i < count_; ++i)
                    v = v << bits_ | (p[channels_[i] * channel] & mask);
                held_ = held_ << group | v;
                for (have_ += group; have_ >= 8; have_ -= 8)
                    bytes_.push_back(static_cast<uint8_t>(held_ >> (have_ - 8)));
            }
        }
    }

    std::optional<image::RowReader> reader_;
    std::optional<picture::Columns> columns_;
    OpVector<uint8_t> line_, bytes_;
    uint32_t channels_[4] = {}, count_ = 0, bits_ = 1;
    uint32_t width_ = 0, height_ = 0, at_ = 0, have_ = 0;
    uint64_t held_ = 0;
    bool low_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_bits_lowest, LowestBits)

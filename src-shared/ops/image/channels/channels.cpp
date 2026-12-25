// Channels: a picture with some of its channels switched off, or one of them alone as a grey
// picture. What nothing is switched off in passes as it is, its bytes shared. The rest is written a
// row at a time as RGBA or grey, at 8 or 16 bits a channel as the picture has.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

#include <cstring>
#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_channels_select;
using image::RowKind;
using spec::Channels;

enum : uint32_t { kR = 1, kG = 2, kB = 4, kA = 8, kColours = kR | kG | kB, kAll = 15 };

uint32_t bitsOf(Channels c) {
    switch (c) {
    case Channels::rgba:
        return kAll;
    case Channels::rgb:
        return kColours;
    case Channels::rga:
        return kR | kG | kA;
    case Channels::rba:
        return kR | kB | kA;
    case Channels::gba:
        return kG | kB | kA;
    case Channels::rg:
        return kR | kG;
    case Channels::rb:
        return kR | kB;
    case Channels::ra:
        return kR | kA;
    case Channels::gb:
        return kG | kB;
    case Channels::ga:
        return kG | kA;
    case Channels::ba:
        return kB | kA;
    case Channels::r:
        return kR;
    case Channels::g:
        return kG;
    case Channels::b:
        return kB;
    case Channels::a:
        return kA;
    case Channels::none:
        break;
    }
    return 0;
}

class ChannelsOp : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!reader_ && !begin(ctx)) return true;
        const image::Info& info = reader_->info();
        ChunkSink& out = ctx.out(spec::outputs::out);
        for (uint64_t done = 0; y_ < info.height && done < bytes; done += line_.size()) {
            ctx.checkCancel();
            reader_->rgba(y_, 0, info.width, line_.data());
            reader_->wide() ? pick<uint64_t, uint16_t>() : pick<uint32_t, uint8_t>();
            out.write(line_.data(), made_.rowBytes);
            ctx.progress.set(++y_, info.height);
        }
        if (y_ < info.height) return false;
        uint8_t trailer[image::kTrailer];
        image::writeTrailer(trailer, made_);
        out.write(trailer, sizeof trailer);
        return true;
    }

private:
    // False when the picture passes as it is
    bool begin(OpContext& ctx) {
        const Rope& in = ctx.input().rope();
        reader_.emplace(in);
        const image::Info& info = reader_->info();
        const auto p = spec::readParams(ctx.params);
        const uint32_t on = bitsOf(p.channels);
        const bool one = on && !(on & (on - 1));
        const bool grey = reader_->kind() == RowKind::Grey8 || reader_->kind() == RowKind::Grey16;
        const bool canHide = image::hasAlpha(info) || reader_->kind() == RowKind::Index8;
        asGrey_ = one && p.asGrey;
        if (on == kAll || (on == kColours && !canHide) || (asGrey_ && grey && on != kA)) {
            ctx.out(spec::outputs::out).appendShared(in.slice(0, in.size()));
            return false;
        }
        const size_t channel = reader_->wide() ? 2 : 1;
        for (uint32_t c = 0; c < 4; ++c) {
            const bool kept = on >> c & 1;
            if (kept) only_ = c;
            std::memset(keep_ + c * channel, kept ? 255 : 0, channel);
            std::memset(fill_ + c * channel, !kept && c == 3 ? 255 : 0, channel);
        }
        made_.width = info.width;
        made_.height = info.height;
        made_.format =
            asGrey_ ? (reader_->wide() ? image::PixelFormat::Grey16 : image::PixelFormat::Grey8)
                    : (reader_->wide() ? image::PixelFormat::Rgba16 : image::PixelFormat::Rgba8);
        made_.rowBytes = image::packedRow(made_.format, made_.width);
        line_.resize(size_t{info.width} * 4 * channel);
        return true;
    }

    // The row's channels switched, in its place
    template <typename Pixel, typename Channel>
    void pick() {
        const uint32_t n = made_.width;
        uint8_t* p = line_.data();
        if (asGrey_) {
            const uint8_t* from = p + only_ * sizeof(Channel);
            for (uint32_t x = 0; x < n; ++x) {
                Channel v;
                std::memcpy(&v, from + x * sizeof(Pixel), sizeof v);
                std::memcpy(p + x * sizeof(Channel), &v, sizeof v);
            }
            return;
        }
        Pixel keep, fill;
        std::memcpy(&keep, keep_, sizeof keep);
        std::memcpy(&fill, fill_, sizeof fill);
        for (uint32_t x = 0; x < n; ++x, p += sizeof(Pixel)) {
            Pixel v;
            std::memcpy(&v, p, sizeof v);
            v = (v & keep) | fill;
            std::memcpy(p, &v, sizeof v);
        }
    }

    std::optional<image::RowReader> reader_;
    image::Info made_;
    OpVector<uint8_t> line_;
    uint8_t keep_[8] = {}, fill_[8] = {};
    uint32_t only_ = 0, y_ = 0;
    bool asGrey_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_channels_select, ChannelsOp)

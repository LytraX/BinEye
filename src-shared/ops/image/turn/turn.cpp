// Turn: a picture mirrored and turned by quarters, its pixels moved and never changed. An Exif
// orientation on the wire takes the place of both settings.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"
#include "image/pixels.h"

#include "../columns.h"
#include "../rows.h"

#include <optional>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_area_turn;

// Exif's orientation says where the picture's first row and column are: what sets it upright
void setUpright(const Value& in, spec::Params& p) {
    std::vector<uint8_t> bytes(static_cast<size_t>(in.size()));
    if (!bytes.empty()) in.read(0, bytes.size(), bytes.data());
    const number::ReadResult r = number::read(bytes);
    if (r.why == "numberKind")
        throw InputError(engine_errors::numberKind, {{"kind", std::to_string(r.kind)}});
    if (!r.why.empty()) throw InputError(engine_errors::numberInvalid, {});
    const std::string n = number::text(bytes);
    if (n.size() != 1 || n[0] < '1' || n[0] > '8')
        throw InputError(spec::errors::notOrientation, {{"value", n}});
    using enum spec::Turn;
    constexpr spec::Turn kTurns[8] = {none, none, half, half, left, right, right, left};
    p.turn = kTurns[n[0] - '1'];
    p.mirror = n[0] == '2' || n[0] == '4' || n[0] == '5' || n[0] == '7';
}

class TurnPicture : public picture::PiecesOp {
    bool begin(OpContext& ctx) override {
        const Rope& in = ctx.input().rope();
        reader_.emplace(in);
        const image::Info& info = reader_->info();
        auto p = spec::readParams(ctx.params);
        const Value& orientation = ctx.input(spec::inputs::orientation);
        if (orientation.present()) setUpright(orientation, p);
        const bool quarter = p.turn == spec::Turn::right || p.turn == spec::Turn::left;
        if (p.turn == spec::Turn::none && !p.mirror) {
            ctx.out(spec::outputs::out).appendShared(in);
            return false;
        }
        if (quarter) {
            // A row of the result is a column: turned right, the first one from its lowest pixel up
            made_ = picture::packedLike(*reader_, info.height, info.width);
            backwards_ = p.turn == spec::Turn::right;
            columns_.emplace(*reader_, false, (p.turn == spec::Turn::left) != p.mirror,
                             ctx.memoryAvailable());
        } else {
            made_ = picture::packedLike(*reader_, info.width, info.height);
            fromBottom_ = p.turn == spec::Turn::half;
            backwards_ = fromBottom_ != p.mirror;
            line_.resize(static_cast<size_t>(made_.rowBytes));
        }
        reversed_.resize(static_cast<size_t>(made_.rowBytes));
        return true;
    }

    uint64_t piece(OpContext& ctx) override {
        if (columns_) {
            uint64_t done;
            if (const uint8_t* column = columns_->next(done)) write(ctx, column);
            ctx.progress.set(columns_->done(), columns_->total());
            return done;
        }
        const uint32_t height = made_.height;
        reader_->row(fromBottom_ ? height - 1 - y_ : y_, 0, made_.width, line_.data());
        write(ctx, line_.data());
        ctx.progress.set(y_, height);
        return line_.size();
    }

    void end(OpContext& ctx) override {
        picture::finish(ctx.out(spec::outputs::out), made_, reader_->palette());
    }

    void write(OpContext& ctx, const uint8_t* row) {
        if (backwards_) {
            switch (image::kindBytes(reader_->kind())) {
            case 1:
                reverse<uint8_t>(row);
                break;
            case 2:
                reverse<uint16_t>(row);
                break;
            case 4:
                reverse<uint32_t>(row);
                break;
            default:
                reverse<uint64_t>(row);
                break;
            }
            row = reversed_.data();
        }
        ctx.out(spec::outputs::out).write(row, reversed_.size());
        ended_ = ++y_ == made_.height;
    }

    template <typename Pixel>
    void reverse(const uint8_t* row) {
        const uint32_t n = made_.width;
        for (uint32_t x = 0; x < n; ++x)
            std::memcpy(reversed_.data() + size_t{x} * sizeof(Pixel),
                        row + size_t{n - 1 - x} * sizeof(Pixel), sizeof(Pixel));
    }

    std::optional<image::RowReader> reader_;
    std::optional<picture::Columns> columns_;
    image::Info made_;
    OpVector<uint8_t> line_, reversed_;
    uint32_t y_ = 0;
    bool backwards_ = false, fromBottom_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_area_turn, TurnPicture)

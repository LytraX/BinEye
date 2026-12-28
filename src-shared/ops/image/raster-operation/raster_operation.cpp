// Raster operation: a source and a pattern put onto a destination bit by bit, as BitBlt does it. A
// code is the truth table itself: its bit number 4 × pattern + 2 × source + destination says what
// those three bits become.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"

#include "../rows.h"

#include <algorithm>
#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_combine_raster;
using image::RowKind;
using image::RowReader;
using spec::Operation;

// By WinAPI's name; `code` is the parameter By number has
uint8_t codeOf(Operation operation, int64_t code) {
    switch (operation) {
    case Operation::srccopy:
        return 0xCC;
    case Operation::srcpaint:
        return 0xEE;
    case Operation::srcand:
        return 0x88;
    case Operation::srcinvert:
        return 0x66;
    case Operation::srcerase:
        return 0x44;
    case Operation::notsrccopy:
        return 0x33;
    case Operation::notsrcerase:
        return 0x11;
    case Operation::mergecopy:
        return 0xC0;
    case Operation::mergepaint:
        return 0xBB;
    case Operation::patcopy:
        return 0xF0;
    case Operation::patpaint:
        return 0xFB;
    case Operation::patinvert:
        return 0x5A;
    case Operation::dstinvert:
        return 0x55;
    case Operation::blackness:
        return 0x00;
    case Operation::whiteness:
        return 0xFF;
    default:
        return static_cast<uint8_t>(code);
    }
}

// An input counts when the table differs between its 0 and its 1
constexpr bool usesPattern(uint8_t code) {
    return ((code >> 4 ^ code) & 0x0F) != 0;
}
constexpr bool usesSource(uint8_t code) {
    return ((code >> 2 ^ code) & 0x33) != 0;
}

bool isGrey(const RowReader& r) {
    return r.kind() == RowKind::Grey8 || r.kind() == RowKind::Grey16;
}

class RasterOperation : public picture::RowsOp {
    bool begin(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const uint8_t code = codeOf(p.operation, p.code);
        for (uint32_t i = 0; i < 8; ++i) table_[i] = uint64_t{0} - (code >> i & 1);
        const RowReader& to = destination_.emplace(ctx.input(spec::inputs::destination).rope());
        const image::Info& info = to.info();
        const Value& source = ctx.input(spec::inputs::source);
        const Value& pattern = ctx.input(spec::inputs::pattern);
        if (usesSource(code) && !source.present()) throw InputError(spec::errors::noSource);
        if (usesPattern(code) && !pattern.present()) throw InputError(spec::errors::noPattern);

        areaWidth_ = info.width;
        areaHeight_ = info.height;
        if (source.present()) {
            // Its size is the area, whether the code uses its pixels or not
            const image::Info& from = source_.emplace(source.rope()).info();
            if (p.left + from.width > info.width || p.top + from.height > info.height)
                throw InputError(spec::errors::outside,
                                 {{"width", std::to_string(from.width)},
                                  {"height", std::to_string(from.height)},
                                  {"left", std::to_string(p.left)},
                                  {"top", std::to_string(p.top)},
                                  {"pictureWidth", std::to_string(info.width)},
                                  {"pictureHeight", std::to_string(info.height)}});
            left_ = static_cast<uint32_t>(p.left);
            top_ = static_cast<uint32_t>(p.top);
            areaWidth_ = from.width;
            areaHeight_ = from.height;
            if (!usesSource(code)) source_.reset();
        }
        if (usesPattern(code)) pattern_.emplace(pattern.rope());

        grey_ = isGrey(to);
        takeIn(source_, "Source");
        takeIn(pattern_, "Pattern");

        const bool wide = to.wide();
        made_ = grey_ ? picture::packedAs(to.kind(), info.width, info.height)
                      : picture::packedAs(wide ? RowKind::Rgba16 : RowKind::Rgba8, info.width,
                                          info.height);
        const bool canHide = image::hasAlpha(info) || to.kind() == RowKind::Index8;
        if (!grey_ && !p.alpha) {
            uint8_t colours[8];
            for (size_t i = 0; i < 8; ++i)
                colours[i] = i % (wide ? 8 : 4) < (wide ? 6 : 3) ? 255 : 0;
            std::memcpy(&changes_, colours, sizeof changes_);
            if (!canHide) made_.flags |= image::kOpaque;
        }
        pixel_ = image::kindBytes(image::rowKind(made_.format));
        rows_ = info.height;
        line_.resize(info.width * pixel_);
        s_.resize(areaWidth_ * pixel_);
        p_.resize(areaWidth_ * pixel_);
        if (pattern_) tile_.resize(pattern_->info().width * pixel_);
        return true;
    }

    // One colour picture among them makes the result one, and all have the destination's bits
    void takeIn(const std::optional<RowReader>& reader, const char* name) {
        if (!reader) return;
        grey_ = grey_ && isGrey(*reader);
        if (reader->wide() != destination_->wide())
            throw InputError(spec::errors::otherDepth,
                             {{"first", name},
                              {"firstBits", reader->wide() ? "16" : "8"},
                              {"second", "Destination"},
                              {"secondBits", destination_->wide() ? "16" : "8"}});
    }

    void read(RowReader& from, uint32_t y, uint32_t n, uint8_t* to) {
        grey_ ? from.row(y, 0, n, to) : from.rgba(y, 0, n, to);
    }

    uint64_t row(OpContext& ctx, uint32_t y) override {
        read(*destination_, y, made_.width, line_.data());
        if (y >= top_ && y - top_ < areaHeight_) {
            if (source_) read(*source_, y - top_, areaWidth_, s_.data());
            if (pattern_) layPattern(y % pattern_->info().height);
            combine(line_.data() + left_ * pixel_);
        }
        ctx.out(spec::outputs::out).write(line_.data(), line_.size());
        return line_.size();
    }

    void end(OpContext& ctx) override { picture::finish(ctx.out(spec::outputs::out), made_); }

    // The pattern's row under the area's pixels: it repeats from the destination's corner
    void layPattern(uint32_t y) {
        if (y == patternRow_) return;
        patternRow_ = y;
        const uint32_t period = pattern_->info().width;
        read(*pattern_, y, period, tile_.data());
        const size_t whole = p_.size(), tile = tile_.size();
        const size_t from = left_ % period * pixel_;
        size_t laid = std::min(whole, tile - from);
        std::memcpy(p_.data(), tile_.data() + from, laid);
        const size_t rest = std::min(whole - laid, from);
        std::memcpy(p_.data() + laid, tile_.data(), rest);
        // One period is there: it doubles
        for (laid += rest; laid < whole; laid += std::min(laid, whole - laid))
            std::memcpy(p_.data() + laid, p_.data(), std::min(laid, whole - laid));
    }

    // The area's row, 64 bits at once
    void combine(uint8_t* to) const {
        const size_t n = s_.size();
        const uint64_t t[8] = {table_[0], table_[1], table_[2], table_[3],
                               table_[4], table_[5], table_[6], table_[7]};
        const uint64_t changes = changes_;
        const auto word = [&](uint64_t p, uint64_t s, uint64_t d) {
            const uint64_t p0s0 = (t[0] & ~d) | (t[1] & d), p0s1 = (t[2] & ~d) | (t[3] & d);
            const uint64_t p1s0 = (t[4] & ~d) | (t[5] & d), p1s1 = (t[6] & ~d) | (t[7] & d);
            const uint64_t p0 = (p0s0 & ~s) | (p0s1 & s), p1 = (p1s0 & ~s) | (p1s1 & s);
            const uint64_t r = (p0 & ~p) | (p1 & p);
            return (r & changes) | (d & ~changes);
        };
        const uint8_t *s = s_.data(), *p = p_.data();
        size_t at = 0;
        for (; at + 8 <= n; at += 8) {
            uint64_t ps, ss, ds;
            std::memcpy(&ps, p + at, 8);
            std::memcpy(&ss, s + at, 8);
            std::memcpy(&ds, to + at, 8);
            const uint64_t r = word(ps, ss, ds);
            std::memcpy(to + at, &r, 8);
        }
        if (at == n) return;
        uint64_t ps = 0, ss = 0, ds = 0;
        std::memcpy(&ps, p + at, n - at);
        std::memcpy(&ss, s + at, n - at);
        std::memcpy(&ds, to + at, n - at);
        const uint64_t r = word(ps, ss, ds);
        std::memcpy(to + at, &r, n - at);
    }

    std::optional<RowReader> source_, destination_, pattern_;
    image::Info made_;
    // The destination's row, and the source's and the pattern's under the area
    OpVector<uint8_t> line_, s_, p_, tile_;
    uint64_t table_[8] = {};
    uint64_t changes_ = UINT64_MAX; // the bits that change: not alpha's
    size_t pixel_ = 0;
    uint32_t left_ = 0, top_ = 0, areaWidth_ = 0, areaHeight_ = 0, patternRow_ = UINT32_MAX;
    bool grey_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_combine_raster, RasterOperation)

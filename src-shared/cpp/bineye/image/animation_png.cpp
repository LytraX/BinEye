// An APNG (ISO/IEC 15948, third edition). A frame takes the place of what's in its area, alpha and
// the colours under it too, so a pixel that stops showing needs nothing more.
#include "image/animation.h"
#include "image/png_writer.h"

namespace bineye::image {
namespace {

class Apng final : public AnimationWriter {
public:
    Apng(const AnimationSource& source, const Survey& survey, ChunkSink& out)
        : AnimationWriter(source),
          rows_(survey.kind()),
          layout_(survey.kind(), survey.oneBit(), survey.alpha()),
          width_(survey.width()),
          height_(survey.height()),
          png_(out, width_, height_, layout_.colour(), layout_.depth(),
               survey.kind() == RowKind::Index8 ? survey.palette() : std::vector<uint8_t>{},
               PngWriter::Animation{static_cast<uint32_t>(source.count), source.plays}) {
        line_.resize(width_ * rows_.pixel());
        other_.resize(line_.size());
        now_ = open(0);
        area_ = {0, 0, width_, height_};
        begin();
    }

    uint64_t piece() override {
        if (looks_) {
            rows_.read(*before_, y_, 0, width_, other_.data());
            rows_.read(*now_, y_, 0, width_, line_.data());
            addChange(area_, y_, other_.data(), line_.data(), width_, rows_.pixel());
            if (++y_ == height_) begin();
            return 2 * line_.size();
        }
        const size_t n = area_.width * rows_.pixel();
        rows_.read(*now_, area_.y + y_, area_.x, area_.width, line_.data());
        layout_.arrange(line_.data(), n);
        png_.row(line_.data());
        if (++y_ == area_.height) next();
        return n;
    }

private:
    void begin() {
        // A frame has a pixel at least, one that's the same too
        if (area_.empty()) area_ = {0, 0, 1, 1};
        const Fraction delay = secondsOf(source_.delay(index_));
        png_.frame({area_.x, area_.y, area_.width, area_.height, delay.above, delay.below});
        looks_ = false;
        y_ = 0;
    }

    void next() {
        if (++index_ == source_.count) {
            png_.finish();
            done_ = true;
            return;
        }
        before_ = std::move(now_);
        now_ = open(index_);
        area_ = {};
        looks_ = true;
        y_ = 0;
    }

    RowsAs rows_;
    PngLayout layout_;
    uint32_t width_, height_;
    PngWriter png_;
    std::unique_ptr<RowReader> before_, now_;
    OpVector<uint8_t> line_, other_;
    Area area_;
    bool looks_ = false; // for what changed; else it writes that
    uint32_t y_ = 0;
};

} // namespace

std::unique_ptr<AnimationWriter> writeApng(const AnimationSource& source, const Survey& survey,
                                           ChunkSink& out) {
    return std::make_unique<Apng>(source, survey, out);
}

} // namespace bineye::image

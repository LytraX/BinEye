// An APNG (ISO/IEC 15948, third edition). Pictures that have at most 256 colours together are
// written with one palette; those of others have the colour type that holds them all, and frames
// that are laid over the last one when it has an alpha channel.
#include "image/animation.h"
#include "image/colour_table.h"
#include "image/png_writer.h"

namespace bineye::image {
namespace {

uint32_t colourAt(const uint8_t* p) {
    return p[0] | uint32_t{p[1]} << 8 | uint32_t{p[2]} << 16 | uint32_t{p[3]} << 24;
}

class Apng final : public AnimationWriter {
public:
    Apng(const AnimationSource& source, const Survey& survey, Store& store, ChunkSink& out)
        : AnimationWriter(source),
          out_(out),
          rows_(survey.kind()),
          layout_(survey.kind(), survey.oneBit(), survey.alpha()),
          width_(survey.width()),
          height_(survey.height()),
          tries_(store) {
        line_.resize(width_ * rows_.pixel());
        other_.resize(line_.size());
        now_ = open(0);
        if (survey.kind() != RowKind::Rgba8) beginFile();
    }

    uint64_t piece() override {
        switch (phase_) {
        case Phase::Count:
            count();
            return line_.size();
        case Phase::Look:
            rows_.read(*before_, y_, 0, width_, other_.data());
            rows_.read(*now_, y_, 0, width_, line_.data());
            change_.add(y_, other_.data(), line_.data(), width_, rows_.pixel());
            if (++y_ == height_) beginFrame();
            return 2 * line_.size();
        case Phase::Write:
            break;
        }
        const uint64_t done = (both_ ? 2 : 1) * size_t{change_.area.width} * rows_.pixel();
        write();
        if (++y_ == change_.area.height) endFrame();
        return done;
    }

    // The pictures that were counted are half done
    uint64_t progress() const override {
        return counted_ / 2 + index_ - index_ * counted_ / (2 * source_.count);
    }

private:
    enum class Phase : uint8_t { Count, Look, Write };

    // ---- whether one palette does for all pictures

    void count() {
        rows_.read(*now_, y_, 0, width_, line_.data());
        for (const uint8_t *p = line_.data(), *end = p + line_.size(); p < end; p += 4) {
            const uint32_t colour = colourAt(p);
            if ((p == line_.data() || colour != colourAt(p - 4)) && !colours_.add(colour)) {
                now_ = open(0);
                return beginFile();
            }
        }
        if (++y_ < height_) return;
        y_ = 0;
        if (++counted_ < source_.count) {
            now_ = open(counted_);
            return;
        }
        // The clear one goes first: a PNG has the alphas up to the last that isn't opaque
        if (source_.count > 1 && (colours_.has(0) || colours_.colours().size() < ColourSet::kMost))
            palette_.add(0);
        palette_.add(colours_);
        layout_ = PngLayout(RowKind::Index8, false, false);
        now_ = open(0);
        beginFile();
    }

    void beginFile() {
        std::vector<uint8_t> palette;
        for (const uint32_t c : palette_.colours())
            for (const int shift : {0, 8, 16, 24})
                palette.push_back(static_cast<uint8_t>(c >> shift));
        file_.emplace(out_, width_, height_, layout_.colour(), layout_.depth(), palette,
                      PngChunks::Animation{static_cast<uint32_t>(source_.count), source_.plays});
        hasClear_ = layout_.colour() == PngColour::Rgba || palette_.has(0);
        for (const bool over : {false, true})
            data_[over].emplace(
                layout_.colour(), layout_.depth(),
                [this, over](const uint8_t* p, size_t n) { tries_.sink(over).write(p, n); });
        change_.area = {0, 0, width_, height_};
        beginFrame();
    }

    // ---- the frames

    void beginFrame() {
        // A frame has a pixel at least, one that's the same too
        if (change_.area.empty()) change_.area = {0, 0, 1, 1};
        both_ = index_ && hasClear_ && change_.canLieOver();
        tries_.begin();
        for (auto& data : data_) data->begin(change_.area.width);
        phase_ = Phase::Write;
        y_ = 0;
    }

    void write() {
        const Area& a = change_.area;
        rows_.read(*now_, a.y + y_, a.x, a.width, line_.data());
        if (both_) {
            under_.resize(line_.size());
            rows_.read(*before_, a.y + y_, a.x, a.width, under_.data());
            clearUnchanged(under_.data(), line_.data(), other_.data(), a.width, rows_.pixel());
            row(true, other_);
        }
        row(false, line_);
    }

    void row(bool over, OpVector<uint8_t>& line) {
        const size_t n = change_.area.width * rows_.pixel();
        if (layout_.colour() == PngColour::Palette)
            for (size_t i = 0; i < n; i += 4) line[i / 4] = palette_.index(colourAt(&line[i]));
        else
            layout_.arrange(line.data(), n);
        data_[over]->row(line.data());
    }

    void endFrame() {
        data_[0]->end();
        if (both_) data_[1]->end();
        const Tries::Kept kept = tries_.keep(both_);
        const Area& a = change_.area;
        const Fraction delay = secondsOf(source_.delay(index_));
        file_->frame({a.x, a.y, a.width, a.height, delay.above, delay.below, kept.over});
        eachPiece(kept.data, [this](const uint8_t* p, size_t n) { file_->data(p, n); });
        if (++index_ == source_.count) {
            file_->finish();
            done_ = true;
            return;
        }
        before_ = std::move(now_);
        now_ = open(index_);
        change_ = {};
        phase_ = Phase::Look;
        y_ = 0;
    }

    ChunkSink& out_;
    RowsAs rows_;
    PngLayout layout_;
    uint32_t width_, height_;
    Tries tries_;
    std::optional<PngChunks> file_;
    std::optional<PngPacker> data_[2]; // of a frame that replaces, and of one that's laid over
    std::unique_ptr<RowReader> before_, now_;
    OpVector<uint8_t> line_, other_, under_;
    ColourSet colours_,
        palette_; // of all pictures; and with the clear one, empty without a palette
    uint64_t counted_ = 0;
    Change change_;
    Phase phase_ = Phase::Count;
    bool hasClear_ = false, both_ = false;
    uint32_t y_ = 0;
};

} // namespace

std::unique_ptr<AnimationWriter> writeApng(const AnimationSource& source, const Survey& survey,
                                           Store& store, ChunkSink& out) {
    return std::make_unique<Apng>(source, survey, store, out);
}

} // namespace bineye::image

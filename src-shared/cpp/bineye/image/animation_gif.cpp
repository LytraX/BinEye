// A GIF89a of any pictures. A pixel shows or doesn't, and a frame's pixel that doesn't leaves what
// is there: so those that are the same as before aren't drawn, and before one can stop showing, the
// frame before has to clear its area when it has been shown.
//
// The pictures are gone over twice: for each frame's area and whether one palette does for all of
// them, and to write them.
#include "image/animation.h"
#include "image/colour_table.h"
#include "image/gif_writer.h"

#include <bitset>

namespace bineye::image {
namespace {

// A pixel that shows, over its colour. One that doesn't is 0
constexpr uint32_t kShows = 1u << 24;
constexpr size_t kMost = ColourSet::kMost;

class Gif final : public AnimationWriter {
public:
    Gif(const AnimationSource& source, const Survey& survey, ChunkSink& out, bool reduce)
        : AnimationWriter(source),
          out_(out),
          width_(survey.width()),
          height_(survey.height()),
          reduce_(reduce) {
        now_.resize(width_);
        canvas_.resize(width_);
        after_.resize(width_);
        indexes_.resize(width_);
        frames_.reserve(static_cast<size_t>(source.count));
        begin(Phase::Look);
    }

    uint64_t piece() override {
        switch (phase_) {
        case Phase::Look:
            look();
            if (++y_ == height_) looked();
            return uint64_t{width_} * 12;
        case Phase::Whole:
            whole();
            if (++y_ == frame_.area.height) found();
            break;
        case Phase::Colours:
            eachChanged([&](uint32_t colour) { colours_.add(colour); });
            if (++y_ == frame_.area.height) exactPalette();
            break;
        case Phase::Reduce:
            eachChanged([&](uint32_t colour) { cut_->add(colour); });
            if (++y_ == frame_.area.height) reducedPalette();
            break;
        case Phase::Write:
            write();
            if (++y_ == frame_.area.height) written();
            break;
        }
        return uint64_t{frame_.area.width} * 8;
    }

    uint64_t progress() const override { return (frames_.size() + (writer_ ? index_ : 0)) / 2; }
    bool rounded() const override { return ticks_.rounded(); }

private:
    enum class Phase : uint8_t { Look, Whole, Colours, Reduce, Write };

    struct Frame {
        Area area;
        bool clearsAfter = false;
        bool allDrawn = false; // 256 colours and none to spare for a pixel that isn't drawn
        bool tooMany = false;
    };

    // ---- the pixels

    void begin(Phase phase) {
        phase_ = phase;
        y_ = 0;
        if (phase == Phase::Look) {
            before_ = std::move(picture_);
            picture_ = next_ ? std::move(next_) : open(index_);
            if (index_ + 1 < source_.count) next_ = open(index_ + 1);
            frame_ = {};
            stops_ = {};
            colours_ = {};
        }
    }

    // `strict`: a pixel that a GIF can't hold as it is is refused
    void load(RowReader& from, uint32_t y, OpVector<uint32_t>& to, bool strict) {
        if (strict && from.wide()) refuseDeep(from, y);
        bytes_.resize(size_t{width_} * 4);
        from.rgba8(y, 0, width_, bytes_.data());
        const uint8_t* p = bytes_.data();
        for (uint32_t x = 0; x < width_; ++x, p += 4) {
            if (strict && p[3] && p[3] != 255)
                throw Fault{"halfClear", {{"picture", numberText(index_ + 1)}}};
            to[x] = p[3] < 128 ? 0 : kShows | p[0] | uint32_t{p[1]} << 8 | uint32_t{p[2]} << 16;
        }
    }

    // 16 bits are kept when they're the 8 of the same value
    void refuseDeep(RowReader& from, uint32_t y) {
        bytes_.resize(size_t{width_} * 8);
        from.rgba(y, 0, width_, bytes_.data());
        for (size_t i = 0; i < bytes_.size(); i += 2)
            if (bytes_[i] != bytes_[i + 1])
                throw Fault{"deep", {{"picture", numberText(index_ + 1)}, {"format", "GIF"}}};
    }

    // Row y of the picture, and of what lies under it when it's drawn
    void loadBoth(uint32_t y, bool strict) {
        load(*picture_, y, now_, strict && !reduce_);
        if (!index_) {
            std::fill(canvas_.begin(), canvas_.end(), 0);
            return;
        }
        load(*before_, y, canvas_, false);
        const Frame& last = frames_[static_cast<size_t>(index_ - 1)];
        if (last.clearsAfter && y >= last.area.y && y - last.area.y < last.area.height)
            std::fill_n(canvas_.begin() + last.area.x, last.area.width, 0);
    }

    // The colours of row y_ of the frame's area that aren't there yet
    template <class Each>
    void eachChanged(Each&& each) {
        loadBoth(frame_.area.y + y_, false);
        for (uint32_t x = frame_.area.x, end = x + frame_.area.width; x < end; ++x)
            if (now_[x] && now_[x] != canvas_[x]) each(now_[x] - kShows);
    }

    // ---- each frame's area

    void look() {
        loadBoth(y_, true);
        uint32_t last = 0;
        for (uint32_t x = 0; x < width_; ++x) {
            hides_ |= !now_[x];
            if (now_[x] == canvas_[x]) continue;
            frame_.area.add(y_, x, 1);
            if (now_[x] && now_[x] != last && !colours_.over()) colours_.add(now_[x] - kShows);
            last = now_[x];
        }
        if (!next_) return;
        load(*next_, y_, after_, false);
        for (uint32_t x = 0; x < width_; ++x)
            if (now_[x] && !after_[x]) stops_.add(y_, x, 1);
    }

    void looked() {
        frame_.clearsAfter = !stops_.empty();
        frame_.area.add(stops_);
        // A frame has a pixel at least, one that's the same too
        if (frame_.area.empty()) frame_.area = {0, 0, 1, 1};
        frame_.tooMany = colours_.over();
        if (frame_.tooMany || colours_.colours().size() < kMost) return found();
        frame_.allDrawn = true;
        begin(Phase::Whole);
    }

    // With 256 colours no index is left for a pixel that isn't drawn: all of the area has to be,
    // in these colours
    void whole() {
        load(*picture_, frame_.area.y + y_, now_, false);
        for (uint32_t x = frame_.area.x, end = x + frame_.area.width; x < end; ++x)
            if (!now_[x] || !colours_.add(now_[x] - kShows)) frame_.allDrawn = false;
    }

    void found() {
        if (!frame_.allDrawn && colours_.colours().size() == kMost) frame_.tooMany = true;
        if (frame_.tooMany && !reduce_) refuseColours();
        all_.add(colours_);
        frames_.push_back(frame_);
        if (++index_ < source_.count) return begin(Phase::Look);
        index_ = 0;
        next_.reset();
        picture_ = open(0);
        const size_t n = all_.colours().size();
        shared_ = !all_.over() && (n < kMost || !hides_);
        if (shared_) setPalette(all_.colours(), n < kMost);
        writer_ = std::make_unique<GifWriter>(out_, static_cast<uint16_t>(width_),
                                              static_cast<uint16_t>(height_),
                                              shared_ ? &palette_ : nullptr, source_.plays);
        beginFrame();
    }

    [[noreturn]] void refuseColours() {
        auto seen = std::make_unique<std::bitset<kShows>>();
        for (uint32_t y = 0; y < height_; ++y) {
            if (!(y & 63)) source_.tick();
            load(*picture_, y, now_, false);
            for (const uint32_t p : now_)
                if (p) seen->set(p - kShows);
        }
        const size_t n = seen->count();
        throw Fault{n > kMost ? "manyColours" : "manyAndClear",
                    {{"picture", numberText(index_ + 1)}, {"colours", numberText(n)}}};
    }

    // ---- the frames

    void beginFrame() {
        frame_ = frames_[static_cast<size_t>(index_)];
        if (shared_) return beginPixels();
        if (frame_.tooMany) {
            if (!cut_) cut_ = std::make_unique<ColourCut>();
            cut_->clear();
        }
        colours_ = {};
        begin(frame_.tooMany ? Phase::Reduce : Phase::Colours);
    }

    void setPalette(const std::vector<uint32_t>& colours, bool clear) {
        palette_ = {};
        for (const uint32_t c : colours)
            for (const int shift : {0, 8, 16})
                palette_.rgb.push_back(static_cast<uint8_t>(c >> shift));
        if (!clear) return;
        palette_.clear = static_cast<int>(colours.size());
        palette_.rgb.insert(palette_.rgb.end(), 3, 0);
    }

    void exactPalette() {
        setPalette(colours_.colours(), !frame_.allDrawn);
        beginPixels();
    }
    void reducedPalette() {
        setPalette(cut_->cut(kMost - 1), true);
        beginPixels();
    }

    void beginPixels() {
        const Area& a = frame_.area;
        const uint32_t delay = ticks_.next(source_.delay(index_));
        writer_->frame(
            {static_cast<uint16_t>(a.x), static_cast<uint16_t>(a.y), static_cast<uint16_t>(a.width),
             static_cast<uint16_t>(a.height), static_cast<uint16_t>(delay), frame_.clearsAfter},
            shared_ ? nullptr : &palette_);
        begin(Phase::Write);
    }

    void write() {
        loadBoth(frame_.area.y + y_, false);
        const ColourSet& colours = shared_ ? all_ : colours_;
        const bool cut = !shared_ && frame_.tooMany;
        uint32_t last = 0;
        uint8_t index = 0;
        for (uint32_t i = 0; i < frame_.area.width; ++i) {
            const uint32_t p = now_[frame_.area.x + i];
            if (palette_.clear >= 0 && p == canvas_[frame_.area.x + i]) {
                indexes_[i] = static_cast<uint8_t>(palette_.clear);
                continue;
            }
            if (p != last) {
                index = cut ? cut_->index(p - kShows) : colours.index(p - kShows);
                last = p;
            }
            indexes_[i] = index;
        }
        writer_->pixels(indexes_.data(), frame_.area.width);
    }

    void written() {
        writer_->endFrame();
        if (++index_ == source_.count) {
            writer_->finish();
            done_ = true;
            return;
        }
        before_ = std::move(picture_);
        picture_ = open(index_);
        beginFrame();
    }

    ChunkSink& out_;
    const uint32_t width_, height_;
    const bool reduce_;
    Phase phase_ = Phase::Look;
    uint32_t y_ = 0;
    std::unique_ptr<RowReader> before_, picture_, next_;
    OpVector<uint32_t> now_, canvas_, after_; // a row each: the picture, what's under it, the next
    OpVector<uint8_t> bytes_, indexes_;
    OpVector<Frame> frames_;
    Frame frame_;
    Area stops_;              // of the frame: what shows now, and not in the next picture
    ColourSet colours_, all_; // of the frame, and of every one
    bool hides_ = false;      // some pixel of some picture doesn't show
    bool shared_ = false;     // one palette for all
    std::unique_ptr<ColourCut> cut_;
    GifPalette palette_; // the frame's, or the shared one
    std::unique_ptr<GifWriter> writer_;
    Ticks ticks_{10};
};

} // namespace

std::unique_ptr<AnimationWriter> writeGif(const AnimationSource& source, const Survey& survey,
                                          ChunkSink& out, bool reduce) {
    return std::make_unique<Gif>(source, survey, out, reduce);
}

} // namespace bineye::image

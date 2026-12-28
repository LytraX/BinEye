// Reads a WebP (RFC 9649), lossy or lossless, some rows at a time: libwebp's decoder
// (vcpkg-ports/libwebp-trimmed) reads the picture, and here are the file's chunks around it, and
// an animation's frames.
#include "core/op_memory.h"
#include "image/picture.h"
#include "image/picture_state.h"
#include "image/webp_memory.h"
#include "media/riff.h"
#include "media/webp_frame.h"

#include <algorithm>
#include <cstring>
#include <memory>
#include <mutex>
#include <utility>

#include <webp/rows.h>

namespace bineye::image {
namespace {

constexpr size_t kWindow = 16 * 1024;
// The most of a profile or of an Exif block that's looked at
constexpr uint64_t kMostSaid = 4 << 20;

// The library reports a damaged alpha plane as missing memory, and the other way round: only this
// tells them apart
thread_local bool refused = false;

// The library's block for a lossless picture's pixels, taken before the file is read.
// What the reader takes on the way would lie in the only piece of memory that is large enough
struct PixelBlock {
    void* block = nullptr;
    size_t size = 0;
};
thread_local PixelBlock* pixels = nullptr;

void* take(size_t n) {
    if (pixels && pixels->block && pixels->size == n) return std::exchange(pixels->block, nullptr);
    void* p = opAlloc(n);
    refused |= !p;
    return p;
}
void* takeZeroed(size_t count, size_t size) {
    void* p = opCalloc(count, size);
    refused |= !p;
    return p;
}

struct FreeRows {
    void operator()(WebPRows* rows) const { WebPRowsDelete(rows); }
};

// From where to where in the file
struct Part {
    uint64_t first = 0, second = 0;
};

// One picture's data. A walk's finds are kept as bytes, so it's plain
struct Layout {
    uint32_t width = 0, height = 0;
    bool lossless = false;
    // Of a lossless one's: with 16 colours or fewer, one holds the colours of 2, 4 or 8
    uint32_t storedWidth = 0;
    uint64_t at = 0; // the picture's chunk, and its data
    Part data;
    Part alpha;            // its alpha's data, when that's a chunk of its own
    uint8_t alphaHead = 0; // the first byte of that: how it's kept
    bool cut = false;      // the file ends inside the data
    bool hasAlpha() const { return alpha.second != 0; }
    size_t head() const { // the bytes that say its size, and what's before them
        return lossless ? media::WebpFrame::kLossless : media::WebpFrame::kLossy;
    }
    const char* name() const { return lossless ? "VP8L" : "VP8"; }
};

// AllocateInternalBuffers32b()'s: the stored pixels, and 16 rows and 1 of the picture's
uint64_t pixelBlock(const Layout& l, uint32_t storedWidth) {
    return uint64_t{4} * (uint64_t{storedWidth} * l.height + uint64_t{17} * l.width);
}

uint64_t sizeOf(const Part& r) {
    return r.second - r.first;
}

class WebpRows final : public PictureRows {
public:
    WebpRows(const Rope& file, const Layout& l)
        : l_(l), in_(file), size_(static_cast<size_t>(sizeOf(l.alpha) + sizeOf(l.data))) {
        if (l.lossless) {
            pixels_.size = static_cast<size_t>(pixelBlock(l, l.storedWidth));
            pixels_.block = opAlloc(pixels_.size);
        }
        // One block, as the library reads its data from
        bytes_.reset(static_cast<uint8_t*>(opAlloc(size_)));
        if (!bytes_ || (l.lossless && !pixels_.block)) {
            opFree(pixels_.block);
            throw std::bad_alloc();
        }
    }
    ~WebpRows() override { opFree(pixels_.block); }

    bool step(uint64_t bytes, RunTaker& taker) override {
        for (uint64_t done = 0; !over_ && done < bytes;)
            done += there_ < size_ ? load(bytes - done) : decode(taker);
        return over_;
    }

    const std::optional<Fault>& fault() const override { return fault_; }
    uint32_t wholeRows() const override { return whole_; }
    uint64_t extra() const override { return extra_; }
    void say(Said& s) const override { s.emptyEnd = emptyEnd_; }
    uint64_t at() const override {
        return over_ ? l_.data.second : l_.data.first + sizeOf(l_.data) * y_ / l_.height;
    }

private:
    uint64_t load(uint64_t bytes) {
        constexpr size_t kPiece = 1 << 20;
        const size_t alpha = static_cast<size_t>(sizeOf(l_.alpha));
        const bool first = there_ < alpha;
        const Part& from = first ? l_.alpha : l_.data;
        const size_t skipped = first ? there_ : there_ - alpha;
        const size_t n = static_cast<size_t>(
            std::min<uint64_t>({kPiece, std::max<uint64_t>(bytes, 1), sizeOf(from) - skipped}));
        in_.read(from.first + skipped, n, bytes_.get() + there_);
        there_ += n;
        return n;
    }

    uint64_t decode(RunTaker& taker) {
        refused = false;
        if (!rows_) start();
        WebPRowsOutput out;
        pixels = &pixels_;
        const VP8StatusCode status = WebPRowsNext(rows_.get(), &out);
        pixels = nullptr;
        if (refused) throw Fault{"memoryAtAll", {}};
        for (int i = 0; i < out.count; ++i, ++y_)
            taker.take(
                {out.rgba + size_t{4} * l_.width * static_cast<size_t>(i), y_, 0, 1, l_.width});
        if (status == VP8_STATUS_OK)
            finish(out);
        else if (status != VP8_STATUS_SUSPENDED)
            stop(out, status == VP8_STATUS_NOT_ENOUGH_DATA);
        return uint64_t{l_.width} * 16 * 4;
    }

    void start() {
        useOpMemoryForWebp();
        const size_t alpha = static_cast<size_t>(sizeOf(l_.alpha));
        WebPRowsSource source = {};
        source.data = bytes_.get() + alpha;
        source.data_size = size_ - alpha;
        source.alpha = l_.hasAlpha() ? bytes_.get() : nullptr;
        source.alpha_size = alpha;
        source.is_lossless = l_.lossless;
        source.width = static_cast<int>(l_.width);
        source.height = static_cast<int>(l_.height);
        rows_.reset(WebPRowsNew(&source));
        if (!rows_) throw Fault{"memoryAtAll", {}};
    }

    void finish(const WebPRowsOutput& out) {
        over_ = true;
        extra_ = out.unused;
        if (!l_.cut) {
            emptyEnd_ = endsEmpty(out.unused_end);
            return;
        }
        // Its last bytes are missing, and no row needed them
        fault_ = {"fileEnds", {{"offset", offsetText(l_.data.second)}}};
        whole_ = y_;
    }

    // Zeros that no row needed, and more of them read as pixels: a file of its full length whose
    // end never came. Zeros alone say nothing, as a flat picture's data can end in many, and a
    // coder can leave some bytes over
    bool endsEmpty(size_t unused) const {
        constexpr size_t kLeft = 3, kRead = 16;
        if (unused <= kLeft || size_ - unused < kRead) return false;
        const uint8_t* end = bytes_.get() + size_;
        return std::all_of(end - unused - kRead, end, [](uint8_t b) { return !b; });
    }

    void stop(const WebPRowsOutput& out, bool ends) {
        over_ = true;
        const auto row = [&](const char* id, uint64_t at) {
            fault_ = {id,
                      {{"row", numberText(static_cast<uint64_t>(out.row) + 1)},
                       {"rows", numberText(l_.height)},
                       {"offset", offsetText(at)}}};
        };
        // The library calls a lossless one with nothing after its size damaged
        if (l_.cut && (ends || sizeOf(l_.data) == l_.head())) {
            row("endsInRow", l_.data.second);
            whole_ = y_;
        } else if (!out.rgba) {
            fault_ = {"badSegment", {{"chunk", l_.name()}, {"offset", offsetText(l_.at)}}};
        } else {
            row("damagedRow", l_.data.first + out.position);
        }
    }

    Layout l_;
    media::Bytes in_;
    PixelBlock pixels_;
    std::unique_ptr<uint8_t, OpFree> bytes_; // the alpha's data, then the picture's
    size_t size_ = 0, there_ = 0;            // how much that is, and how much is read
    std::unique_ptr<WebPRows, FreeRows> rows_;
    uint32_t y_ = 0; // the rows given
    bool over_ = false;
    std::optional<Fault> fault_;
    uint32_t whole_ = 0;
    uint64_t extra_ = 0;
    bool emptyEnd_ = false;
};

class WebpFile final : public PictureFile {
public:
    explicit WebpFile(const Rope& file) : in_(file) {}

    bool walk(size_t parts) override {
        for (size_t done = 0; done < parts && !done_; done += kWindow / 256) {
            if (!at_)
                riff();
            else if (trims_)
                findEnd();
            else if (frameAt_)
                frameChunk();
            else
                chunk();
        }
        return done_;
    }

    uint32_t width() const override { return animated_ ? canvasWidth_ : l_.width; }
    uint32_t height() const override { return animated_ ? canvasHeight_ : l_.height; }
    const Pictures& frames() const override { return frames_; }
    const std::optional<Picture>& still() const override { return still_; }
    const std::optional<Fault>& damage() const override { return damage_; }
    bool endsIn(const Picture& p) const override {
        return !frames_.empty() && &p == &frames_.back() && layouts_.back().cut;
    }
    const Said& said() const override { return said_; }

    std::vector<uint8_t> found() const override {
        std::vector<uint8_t> out;
        if (state::known(damage_)) const_cast<WebpFile*>(this)->fields(state::Saver{out});
        return out;
    }
    void restore(const std::vector<uint8_t>& found) override {
        fields(state::Loader{found.data()});
    }

    std::vector<uint8_t> palette(const Picture&) const override { return {}; }
    PixelFormat format(const Picture&, bool) const override { return PixelFormat::Rgba8; }
    // A lossless one says whether it uses its alpha, and that's only a hint
    bool opaque(const Picture& p) const override {
        const Layout& l = layout(p);
        return !l.lossless && !l.hasAlpha();
    }
    bool inOrder(const Picture&) const override { return true; }
    uint64_t rowMemory(const Picture& p) const override {
        const Layout& l = layout(p);
        WebPRowsSource source = {};
        source.is_lossless = l.lossless;
        source.width = static_cast<int>(l.width);
        source.height = static_cast<int>(l.height);
        source.alpha = l.hasAlpha() ? &l.alphaHead : nullptr;
        source.alpha_size = 1;
        // The library's answer is for a stored pixel of each
        const uint64_t less =
            l.lossless ? pixelBlock(l, l.width) - pixelBlock(l, l.storedWidth) : 0;
        return sizeof(WebpRows) + sizeOf(l.alpha) + sizeOf(l.data) + WebPRowsMemory(&source) - less;
    }
    std::unique_ptr<PictureRows> rows(const Picture& p, bool) const override {
        return std::make_unique<WebpRows>(in_.rope(), layout(p));
    }

private:
    const Layout& layout(const Picture& p) const {
        return still_ && &p == &*still_ ? l_ : layouts_[static_cast<size_t>(&p - frames_.data())];
    }

    template <class A>
    void fields(A&& a) {
        using namespace state;
        one(a, animated_);
        one(a, canvasWidth_);
        one(a, canvasHeight_);
        one(a, done_);
        list(a, frames_);
        list(a, layouts_);
        one(a, l_);
        maybe(a, still_, [&](auto& v) { one(a, v); });
        fault(a, damage_);
        list(a, said_.profile);
        one(a, said_.orientation);
        one(a, said_.afterEnd);
    }

    void riff() {
        constexpr uint64_t kHeader = 12;
        uint8_t h[kHeader];
        in_.read(0, sizeof h, h);
        const uint64_t said = uint64_t{media::le32(h + 4)} + 8;
        end_ = std::min(said, in_.size());
        missing_ = said - end_;
        said_.afterEnd = in_.size() - end_;
        at_ = kHeader;
    }

    static Fault chunkFault(const char* id, const std::string& name, uint64_t at) {
        return {id, {{"chunk", name}, {"offset", offsetText(at)}}};
    }
    static Fault badLength(const media::riff::Chunk& c) {
        Fault f = chunkFault("badLength", trimmed(c.name), c.offset);
        f.values.push_back({"length", numberText(c.size)});
        return f;
    }
    Fault fileEnds() const { return {"fileEnds", {{"offset", offsetText(in_.size())}}}; }

    // The walk ends here. What an animation has before stays readable
    void stop(Fault f) {
        if (!animated_) throw f;
        damage_ = std::move(f);
        done_ = true;
    }

    void chunk() {
        media::riff::Chunk c;
        if (!media::riff::readChunk(in_, at_, end_, false, c)) return finish();
        if (c.cut && end_ < in_.size()) return stop(badLength(c));
        const Part data{c.data(), std::min(c.data() + c.size, end_)};
        at_ = c.next();
        if (still_ || !frames_.empty()) {
            const bool zeros = c.is("\0\0\0\0") && !(animated_ && c.size);
            if (animated_ && zeros_ && !zeros)
                return stop({"notChunk", {{"offset", offsetText(zerosAt_)}}});
            if (zeros && !zeros_) zerosAt_ = c.offset;
            zeros_ = zeros;
            after_ |= !zeros;
        }
        if (c.is("VP8 ") || c.is("VP8L")) {
            if (!still_) still(c, data);
        } else if (c.is("ANMF") && animated_) {
            frame(c, data);
        } else if (c.cut) {
            damage_ = fileEnds();
        } else if (c.is("VP8X")) {
            extended(c);
        } else if (c.is("ANMF")) {
            said_.unused = "ANMF";
        } else if (c.is("ALPH") && !still_) {
            alpha(data, l_);
        } else if (c.is("ICCP") && said_.profile.empty()) {
            said_.profile = profileName(said(data));
        } else if (c.is("EXIF") && !said_.orientation) {
            std::string block = said(data);
            if (media::webpExifPrefix(block)) block.erase(0, media::kWebpExifPrefix);
            said_.orientation = exifOrientation(block);
        }
        if (c.cut && !trims_ && !frameAt_ && !done_) finish();
    }

    static std::string trimmed(std::string name) {
        while (!name.empty() && name.back() == ' ') name.pop_back();
        return name;
    }
    std::string said(const Part& r) {
        return in_.str(r.first, static_cast<size_t>(std::min(sizeOf(r), kMostSaid)));
    }

    void extended(const media::riff::Chunk& c) {
        constexpr uint8_t kAnimation = 0x02;
        if (animated_) return;
        uint8_t b[10];
        if (c.size < sizeof b) throw chunkFault("badSegment", "VP8X", c.offset);
        in_.read(c.data(), sizeof b, b);
        canvasWidth_ = media::le24(b + 4) + 1;
        canvasHeight_ = media::le24(b + 7) + 1;
        animated_ = b[0] & kAnimation;
    }

    void alpha(const Part& data, Layout& l) {
        l.alpha = data;
        if (sizeOf(data)) in_.read(data.first, 1, &l.alphaHead);
    }

    // RFC 9649, 4.4: a picture of few colours begins with the transform that says how many. Only
    // one that has another transform before it, which no encoder known writes, is taken for a full
    // one
    uint32_t storedWidth(const Part& data, uint32_t width) {
        constexpr uint32_t kColours = 1 | 3 << 1; // there's a transform, and it's this
        constexpr size_t kHead = media::WebpFrame::kLossless;
        uint8_t b[2];
        if (sizeOf(data) < kHead + sizeof b) return width;
        in_.read(data.first + kHead, sizeof b, b);
        const uint32_t bits = media::le16(b), colours = (bits >> 3 & 0xFF) + 1;
        if ((bits & 7) != kColours || colours > 16) return width;
        const uint32_t held = colours > 4 ? 2 : colours > 2 ? 4 : 8;
        return (width + held - 1) / held;
    }

    // What a picture's chunk says at its start
    std::optional<Fault> picture(const media::riff::Chunk& c, const Part& data, Layout& l) {
        l.lossless = c.is("VP8L");
        l.at = c.offset;
        l.data = data;
        if (c.cut && sizeOf(data) < l.head()) return fileEnds();
        media::WebpFrame f;
        if (!media::webpFrame(in_, l.lossless, data.first, sizeOf(data), f) ||
            (!l.lossless && f.firstPart >= c.size))
            return chunkFault("badSegment", l.name(), c.offset);
        if (!f.width || !f.height)
            return Fault{"badSize",
                         {{"width", numberText(f.width)}, {"height", numberText(f.height)}}};
        l.width = f.width;
        l.height = f.height;
        l.cut = c.cut;
        if (l.lossless) {
            l.alpha = {};
            l.storedWidth = storedWidth(data, l.width);
        }
        return {};
    }

    // The file's own picture. An animation has none, but one beside its frames can be read
    void still(const media::riff::Chunk& c, const Part& data) {
        if (auto f = picture(c, data, l_)) return stop(std::move(*f));
        checkSize(l_.width, l_.height);
        if (canvasWidth_ && (canvasWidth_ != l_.width || canvasHeight_ != l_.height))
            return stop(chunkFault("badSegment", "VP8X", kFirstChunk));
        still_.emplace();
        still_->width = l_.width;
        still_->height = l_.height;
        still_->from = data.first;
        still_->to = data.second;
        if (l_.cut) trims_ = end_;
    }

    // ---- an animation's frames

    void frame(const media::riff::Chunk& c, const Part& data) {
        constexpr size_t kHead = 16;
        uint8_t b[kHead];
        if (c.size < kHead) return stop(badLength(c));
        if (sizeOf(data) < kHead) return stop(fileEnds());
        in_.read(data.first, kHead, b);
        Picture p;
        // Halved, so that they're even
        p.x = media::le24(b) * 2;
        p.y = media::le24(b + 3) * 2;
        p.width = media::le24(b + 6) + 1;
        p.height = media::le24(b + 9) + 1;
        p.delay = media::le24(b + 12);
        p.delayOf = 1000;
        p.dispose = b[15] & 1 ? kDisposeBackground : kDisposeNone;
        p.blend = b[15] & 2 ? kBlendSource : kBlendOver;
        p.at = c.offset;
        if (uint64_t{p.x} + p.width > canvasWidth_ || uint64_t{p.y} + p.height > canvasHeight_)
            return stop({"frameOutside",
                         {{"frame", number()},
                          {"width", numberText(p.width)},
                          {"height", numberText(p.height)},
                          {"x", numberText(p.x)},
                          {"y", numberText(p.y)}}});
        frame_ = p;
        layout_ = {};
        frameAt_ = data.first + kHead;
        frameEnd_ = data.second;
        frameCut_ = c.cut;
    }
    std::string number() const { return numberText(frames_.size() + 1); }

    // The next of the chunks inside the frame's own, to its picture. What follows that is none of
    // the picture's
    void frameChunk() {
        media::riff::Chunk c;
        if (!media::riff::readChunk(in_, frameAt_, frameEnd_, false, c)) {
            if (frameCut_) return stop(fileEnds());
            return stop({"noFrameData", {{"frame", number()}}});
        }
        if (c.cut && !frameCut_) return stop(badLength(c));
        const Part data{c.data(), std::min(c.data() + c.size, frameEnd_)};
        frameAt_ = c.next();
        if (c.is("ALPH")) return alpha(data, layout_);
        if (!c.is("VP8 ") && !c.is("VP8L")) return;
        if (auto f = picture(c, data, layout_)) return stop(std::move(*f));
        if (layout_.width != frame_.width || layout_.height != frame_.height)
            return stop(chunkFault("badSegment", "ANMF", frame_.at));
        frame_.from = data.first;
        frame_.to = data.second;
        frames_.push_back(frame_);
        layouts_.push_back(layout_);
        frameAt_ = 0;
        after_ = zeros_ = false;
        if (!frameCut_) return;
        damage_ = fileEnds();
        layouts_.back().cut = true;
        trims_ = end_;
    }

    // ---- the end

    // Zeros at the end of a file that was cut are none of its data: a download that broke off has
    // them. They would be read as pixels
    void findEnd() {
        uint8_t b[kWindow];
        Layout& l = frames_.empty() ? l_ : layouts_.back();
        Picture& p = frames_.empty() ? *still_ : frames_.back();
        // Its size has been read, and is some of it
        const uint64_t first = l.data.first + l.head();
        auto n = static_cast<size_t>(std::min<uint64_t>(sizeof b, trims_ - first));
        trims_ -= n;
        in_.read(trims_, n, b);
        while (n && !b[n - 1]) --n;
        trims_ += n;
        if (!n && trims_ > first) return;
        done_ = true;
        if (trims_ < p.to) {
            p.to = l.data.second = trims_;
        } else if (p.to < end_) {
            l.cut = false;
            if (!damage_) damage_ = fileEnds();
        }
    }

    void finish() {
        // Some writers say a few bytes too many: with whole chunks to the end nothing is missing.
        // Zeros pass for chunks with no name and nothing in them
        const bool whole = still_ || !frames_.empty();
        if (missing_ && !damage_ && (!whole || at_ < end_ || zeros_)) damage_ = fileEnds();
        if (animated_ && !damage_) {
            // More than those few bytes can be frames
            constexpr uint64_t kFew = 8;
            if (missing_ > kFew)
                damage_ = fileEnds();
            else if (zeros_)
                damage_ = {"notChunk", {{"offset", offsetText(zerosAt_)}}};
        }
        // With nothing but zeros behind the last picture, its own last ones may be none of its data
        if (damage_ && whole && !after_) {
            if (!animated_) damage_.reset();
            (frames_.empty() ? l_ : layouts_.back()).cut = true;
            trims_ = end_;
            return;
        }
        done_ = true;
    }

    static constexpr uint64_t kFirstChunk = 12;

    media::Bytes in_;
    uint64_t at_ = 0, end_ = 0; // the next chunk, and where the file's chunks end
    uint64_t missing_ = 0;      // the bytes that the file says and doesn't have
    bool after_ = false;        // a chunk follows the last picture
    bool zeros_ = false;        // the last one after it is only zeros
    uint64_t zerosAt_ = 0;      // the first of those
    uint64_t trims_ = 0;        // from here back the last picture's end is looked for (0: it isn't)
    bool done_ = false;
    bool animated_ = false;
    uint32_t canvasWidth_ = 0, canvasHeight_ = 0; // 0: the file says none
    Layout l_;                                    // the still picture's
    OpVector<Layout> layouts_;                    // the frames'
    // The frame that's being read: its next chunk (0: none is) and its end
    uint64_t frameAt_ = 0, frameEnd_ = 0;
    bool frameCut_ = false;
    Picture frame_;
    Layout layout_;
    Pictures frames_;
    std::optional<Picture> still_;
    std::optional<Fault> damage_;
    Said said_;
};

} // namespace

void useOpMemoryForWebp() {
    static std::once_flag once;
    std::call_once(once, [] { WebPRowsInit(take, takeZeroed, opFree); });
}

std::unique_ptr<PictureFile> openWebp(const Rope& file) {
    return std::make_unique<WebpFile>(file);
}

} // namespace bineye::image

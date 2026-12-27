// Reads a still WebP (RFC 9649), lossy or lossless, some rows at a time: libwebp's decoder
// (vcpkg-ports/libwebp-decoder) reads the picture, and here are the file's chunks around it. An
// animated one is refused.
#include "core/op_memory.h"
#include "image/picture.h"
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

struct Layout {
    uint32_t width = 0, height = 0;
    bool lossless = false;
    // Of a lossless one's: with 16 colours or fewer, one holds the colours of 2, 4 or 8
    uint32_t storedWidth = 0;
    uint64_t at = 0; // the picture's chunk, and its data
    Range data;
    Range alpha;      // its alpha's data, when that's a chunk of its own
    bool cut = false; // the file ends inside the data
    bool hasAlpha() const { return alpha.second != 0; }
    const char* name() const { return lossless ? "VP8L" : "VP8"; }
};

// AllocateInternalBuffers32b()'s: the stored pixels, and 16 rows and 1 of the picture's
uint64_t pixelBlock(const Layout& l, uint32_t storedWidth) {
    return uint64_t{4} * (uint64_t{storedWidth} * l.height + uint64_t{17} * l.width);
}

uint64_t sizeOf(const Range& r) {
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
        const Range& from = first ? l_.alpha : l_.data;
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
        static std::once_flag once;
        std::call_once(once, [] { WebPRowsInit(take, takeZeroed, opFree); });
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
        if (ends && l_.cut) {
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
            else if (l_.cut)
                findEnd();
            else
                chunk();
        }
        return done_;
    }

    uint32_t width() const override { return l_.width; }
    uint32_t height() const override { return l_.height; }
    const Pictures& frames() const override { return frames_; }
    const std::optional<Picture>& still() const override { return still_; }
    const std::optional<Fault>& damage() const override { return damage_; }
    const Said& said() const override { return said_; }
    std::vector<uint8_t> palette(const Picture&) const override { return {}; }
    PixelFormat format(const Picture&, bool) const override { return PixelFormat::Rgba8; }
    bool opaque(const Picture&) const override { return !l_.lossless && !l_.hasAlpha(); }
    bool inOrder(const Picture&) const override { return true; }
    uint64_t rowMemory(const Picture&) const override {
        WebPRowsSource source = {};
        source.is_lossless = l_.lossless;
        source.width = static_cast<int>(l_.width);
        source.height = static_cast<int>(l_.height);
        source.alpha = l_.hasAlpha() ? &alphaHead_ : nullptr;
        source.alpha_size = 1;
        // The library's answer is for a stored pixel of each
        const uint64_t less =
            l_.lossless ? pixelBlock(l_, l_.width) - pixelBlock(l_, l_.storedWidth) : 0;
        return sizeof(WebpRows) + sizeOf(l_.alpha) + sizeOf(l_.data) + WebPRowsMemory(&source) -
               less;
    }
    std::unique_ptr<PictureRows> rows(const Picture&, bool) const override {
        return std::make_unique<WebpRows>(in_.rope(), l_);
    }

private:
    void riff() {
        constexpr uint64_t kHeader = 12;
        uint8_t h[kHeader];
        in_.read(0, sizeof h, h);
        const uint64_t said = uint64_t{media::le32(h + 4)} + 8;
        end_ = std::min(said, in_.size());
        short_ = said > end_;
        said_.afterEnd = in_.size() - end_;
        at_ = kHeader;
    }

    static Fault chunkFault(const char* id, const std::string& name, uint64_t at) {
        return {id, {{"chunk", name}, {"offset", offsetText(at)}}};
    }
    Fault fileEnds() const { return {"fileEnds", {{"offset", offsetText(in_.size())}}}; }

    void chunk() {
        media::riff::Chunk c;
        if (!media::riff::readChunk(in_, at_, end_, false, c)) return finish();
        if (c.cut && end_ < in_.size()) {
            Fault f = chunkFault("badLength", trimmed(c.name), c.offset);
            f.values.push_back({"length", numberText(c.size)});
            throw f;
        }
        const Range data{c.data(), std::min(c.data() + c.size, end_)};
        at_ = c.next();
        if (still_) {
            zeros_ = c.is("\0\0\0\0");
            after_ |= !zeros_;
        }
        if (c.is("VP8 ") || c.is("VP8L")) {
            if (!still_) picture(c, data);
        } else if (c.cut) {
            damage_ = fileEnds();
        } else if (c.is("VP8X")) {
            extended(c);
        } else if (c.is("ANMF")) {
            throw Fault{"animated", {}};
        } else if (c.is("ALPH") && !still_) {
            l_.alpha = data;
            if (c.size) in_.read(data.first, 1, &alphaHead_);
        } else if (c.is("ICCP") && said_.profile.empty()) {
            said_.profile = profileName(said(data));
        } else if (c.is("EXIF") && !said_.orientation) {
            std::string block = said(data);
            if (media::webpExifPrefix(block)) block.erase(0, media::kWebpExifPrefix);
            said_.orientation = exifOrientation(block);
        }
        if (c.cut && !l_.cut) finish();
    }

    static std::string trimmed(std::string name) {
        while (!name.empty() && name.back() == ' ') name.pop_back();
        return name;
    }
    std::string said(const Range& r) {
        return in_.str(r.first, static_cast<size_t>(std::min(sizeOf(r), kMostSaid)));
    }

    void extended(const media::riff::Chunk& c) {
        constexpr uint8_t kAnimation = 0x02;
        uint8_t b[10];
        if (c.size < sizeof b) throw chunkFault("badSegment", "VP8X", c.offset);
        in_.read(c.data(), sizeof b, b);
        if (b[0] & kAnimation) throw Fault{"animated", {}};
        canvas_ = {media::le24(b + 4) + 1, media::le24(b + 7) + 1};
    }

    // RFC 9649, 4.4: a picture of few colours begins with the transform that says how many. Only
    // one that has another transform before it, which no encoder known writes, is taken for a full
    // one
    uint32_t storedWidth(const Range& data) {
        constexpr uint32_t kColours = 1 | 3 << 1; // there's a transform, and it's this
        constexpr size_t kHead = media::WebpFrame::kLossless;
        uint8_t b[2];
        if (sizeOf(data) < kHead + sizeof b) return l_.width;
        in_.read(data.first + kHead, sizeof b, b);
        const uint32_t bits = media::le16(b), colours = (bits >> 3 & 0xFF) + 1;
        if ((bits & 7) != kColours || colours > 16) return l_.width;
        const uint32_t held = colours > 4 ? 2 : colours > 2 ? 4 : 8;
        return (l_.width + held - 1) / held;
    }

    void picture(const media::riff::Chunk& c, const Range& data) {
        using Frame = media::WebpFrame;
        l_.lossless = c.is("VP8L");
        l_.at = c.offset;
        l_.data = data;
        const size_t head = l_.lossless ? Frame::kLossless : Frame::kLossy;
        if (c.cut && sizeOf(data) < head) throw fileEnds();
        Frame f;
        if (!media::webpFrame(in_, l_.lossless, data.first, sizeOf(data), f) ||
            (!l_.lossless && f.firstPart >= c.size))
            throw chunkFault("badSegment", l_.name(), c.offset);
        if (!f.width || !f.height)
            throw Fault{"badSize",
                        {{"width", numberText(f.width)}, {"height", numberText(f.height)}}};
        checkSize(f.width, f.height);
        if (canvas_ && *canvas_ != std::pair{f.width, f.height})
            throw chunkFault("badSegment", "VP8X", kFirstChunk);
        l_.width = f.width;
        l_.height = f.height;
        l_.cut = c.cut;
        if (l_.lossless) {
            l_.alpha = {};
            l_.storedWidth = storedWidth(data);
        }
        still_.emplace();
        still_->width = f.width;
        still_->height = f.height;
        still_->from = data.first;
        still_->to = data.second;
    }

    // Zeros at the end of a file that was cut are none of its data: a download that broke off has
    // them. They would be read as pixels
    void findEnd() {
        uint8_t b[kWindow];
        uint64_t& end = l_.data.second;
        auto n = static_cast<size_t>(std::min<uint64_t>(sizeof b, sizeOf(l_.data)));
        end -= n;
        in_.read(end, n, b);
        while (n && !b[n - 1]) --n;
        end += n;
        if (!n && sizeOf(l_.data)) return;
        done_ = true;
        if (end == still_->to && end < end_) {
            l_.cut = false;
            damage_ = fileEnds();
        }
        still_->to = end;
    }

    void finish() {
        // Some writers say a few bytes too many: with whole chunks to the end nothing is missing.
        // Zeros pass for chunks with no name and nothing in them
        if (short_ && !damage_ && (!still_ || at_ < end_ || zeros_)) damage_ = fileEnds();
        // With nothing but zeros behind the picture, its own last ones may be none of its data
        if (damage_ && still_ && !after_) {
            damage_.reset();
            l_.cut = true;
            return;
        }
        done_ = true;
    }

    static constexpr uint64_t kFirstChunk = 12;

    media::Bytes in_;
    uint64_t at_ = 0, end_ = 0; // the next chunk, and where the file's chunks end
    bool short_ = false;        // the file has fewer bytes than it says
    bool after_ = false;        // a chunk follows the picture
    bool zeros_ = false;        // the last one after it is only zeros
    bool done_ = false;
    Layout l_;
    uint8_t alphaHead_ = 0; // the first byte of the alpha's data: how it's kept
    std::optional<std::pair<uint32_t, uint32_t>> canvas_;
    Pictures frames_;
    std::optional<Picture> still_;
    std::optional<Fault> damage_;
    Said said_;
};

} // namespace

std::unique_ptr<PictureFile> openWebp(const Rope& file) {
    return std::make_unique<WebpFile>(file);
}

} // namespace bineye::image

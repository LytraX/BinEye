// Reads a GIF (GIF87a and GIF89a): its blocks are media/gif_blocks.h's, a frame's pixels are
// indexes packed with a table of strings that both sides build as they go (LZW, appendix F).
#include "image/picture.h"
#include "image/picture_state.h"
#include "media/gif_blocks.h"

#include <algorithm>
#include <array>
#include <cstring>

namespace bineye::image {
namespace {

using media::GifBlock;
using media::GifStep;

constexpr uint32_t kCodes = 4096; // of up to 12 bits
constexpr size_t kRoom = 64 * 1024;

// Interlacing's four passes: the first row of each and the steps to the next (appendix E)
constexpr uint32_t kFirst[4] = {0, 4, 2, 1}, kNext[4] = {8, 8, 4, 2};

using Colours = std::array<uint8_t, 256 * 4>;

class GifRows final : public PictureRows {
public:
    // `wide`: RGBA, else the indexes. `colours`: the palette's. `cut`: the file ends early, in this
    // data. `damage`: the file is damaged and goes on, so this data may be wrong too
    GifRows(const Rope& file, const Picture& p, uint32_t bits, const std::vector<uint8_t>& colours,
            bool wide, bool cut, std::optional<Fault> damage)
        : file_(file),
          in_(file),
          p_(p),
          roots_(1u << bits),
          first_(bits + 1),
          wide_(wide),
          cut_(cut),
          damage_(std::move(damage)),
          total_(uint64_t{p.width} * p.height),
          at_(p.from + 1) {
        std::copy(colours.begin(), colours.end(), colours_.begin());
        // A transparent pixel is all zeros, whatever colour the palette has there
        if (p.clear >= 0 && wide) std::memset(&colours_[size_t{4} * p.clear], 0, 4);
        for (uint32_t i = 0; i < 256; ++i)
            has_[i] = i < colours.size() / 4 || (wide && static_cast<int>(i) == p.clear);
        for (uint32_t i = 0; i < roots_; ++i) {
            last_[i] = start_[i] = static_cast<uint8_t>(i);
            length_[i] = 1;
        }
        room_.resize(p.width + kRoom + kCodes);
        if (wide) out_.resize(size_t{p.width} * 4);
        restart();
    }

    bool step(uint64_t bytes, RunTaker& taker) override {
        for (uint64_t done = 0; !over_ && done < bytes;) {
            if (row_ == p_.height) {
                // Codes that went wrong hardly ever end where the pixels do
                if (!rest() && damage_) fault_ = damage_;
                over_ = true;
            } else if (fill_ - taken_ >= p_.width) {
                give(taker);
                done += p_.width;
            } else if (damaged_ || ended_) {
                fault_ = {damaged_ ? "damagedRow" : "endsInRow",
                          {{"row", numberText(uint64_t{pictureRow()} + 1)},
                           {"rows", numberText(p_.height)},
                           {"offset", offsetText(at_)}}};
                keeps_ = cut_ && !damaged_;
                over_ = true;
            } else {
                std::memmove(room_.data(), room_.data() + taken_, fill_ - taken_);
                fill_ -= taken_;
                taken_ = 0;
                const uint64_t from = at_;
                const size_t had = fill_;
                unpack();
                done += 64 + (at_ - from) + (fill_ - had);
            }
        }
        return over_;
    }

    const std::optional<Fault>& fault() const override { return fault_; }
    uint32_t wholeRows() const override {
        // A wrong bit shows only in what comes of it later, so the rows before a fault may be
        // wrong. Where the file is cut they're right
        if (!keeps_) return 0;
        if (!p_.interlaced || row_ == p_.height) return row_;
        // The first row that no pass has reached
        uint32_t least = p_.height, before = 0;
        for (int pass = 0; pass < 4; ++pass) {
            const uint32_t n = passRows(pass);
            const uint32_t got = row_ > before ? std::min(n, row_ - before) : 0;
            if (got < n) least = std::min(least, kFirst[pass] + got * kNext[pass]);
            before += n;
        }
        return least;
    }
    uint64_t extra() const override { return extra_; }
    uint64_t at() const override { return at_; }

private:
    uint32_t passRows(int pass) const {
        return p_.height > kFirst[pass] ? (p_.height - kFirst[pass] - 1) / kNext[pass] + 1 : 0;
    }
    uint32_t pictureRow() const {
        if (!p_.interlaced) return row_;
        uint32_t row = row_;
        int pass = 0;
        for (; pass < 3 && row >= passRows(pass); ++pass) row -= passRows(pass);
        return kFirst[pass] + row * kNext[pass];
    }

    void give(RunTaker& taker) {
        uint8_t* line = room_.data() + taken_;
        const uint32_t n = p_.width;
        bool sound = true;
        for (uint32_t i = 0; i < n; ++i) sound &= has_[line[i]];
        if (!sound) {
            const uint8_t wrong =
                *std::find_if(line, line + n, [&](uint8_t v) { return !has_[v]; });
            fault_ = {"badIndex",
                      {{"row", numberText(uint64_t{pictureRow()} + 1)},
                       {"rows", numberText(p_.height)},
                       {"index", numberText(wrong)}}};
            over_ = true;
            return;
        }
        if (wide_)
            for (uint32_t i = 0; i < n; ++i)
                std::memcpy(&out_[size_t{4} * i], &colours_[size_t{4} * line[i]], 4);
        taker.take({wide_ ? out_.data() : line, pictureRow(), 0, 1, n});
        taken_ += n;
        ++row_;
    }

    // ---- the codes

    void restart() {
        width_ = first_;
        next_ = roots_ + 2;
        before_ = -1;
    }

    // -1 where the data ends: a sub-block of no bytes, which isn't read, or the file's end
    int nextByte() {
        if (!left_) {
            uint8_t n = 0;
            if (at_ >= file_.size() || !in_.read(at_, 1, &n) || !n) return -1;
            ++at_;
            left_ = n;
        }
        if (at_ >= file_.size()) return -1;
        if (at_ < span_.start() || at_ - span_.start() >= span_.size()) span_ = SpanPin(file_, at_);
        --left_;
        return span_.data()[at_++ - span_.start()];
    }

    int nextCode() {
        while (held_ < width_) {
            const int b = nextByte();
            if (b < 0) return -1;
            bits_ |= static_cast<uint32_t>(b) << held_;
            held_ += 8;
        }
        const uint32_t code = bits_ & ((1u << width_) - 1);
        bits_ >>= width_;
        held_ -= width_;
        return static_cast<int>(code);
    }

    // Some of the pixels: until the room is full, the picture is there, or the data ends
    void unpack() {
        while (fill_ + kCodes <= room_.size() && made_ < total_) {
            const int read = nextCode();
            if (read < 0) {
                ended_ = true;
                return;
            }
            const auto code = static_cast<uint32_t>(read);
            if (code == roots_) {
                restart();
                continue;
            }
            if (code == roots_ + 1) {
                ended_ = true;
                cut_ = false;
                return;
            }
            // The first code after a new table is a colour. Later the one that's being added may
            // come already: it's the string before and that string's first colour again
            const bool own = before_ >= 0 && code == next_;
            if (before_ < 0 ? code >= roots_ : code > next_) {
                damaged_ = true;
                return;
            }
            const auto before = static_cast<uint32_t>(before_);
            const uint8_t start = start_[own ? before : code];
            if (before_ >= 0 && next_ < kCodes) {
                prefix_[next_] = static_cast<uint16_t>(before);
                last_[next_] = start;
                start_[next_] = start_[before];
                length_[next_] = static_cast<uint16_t>(length_[before] + 1);
                if (++next_ == 1u << width_ && width_ < 12) ++width_;
            }
            const uint32_t n = length_[code];
            uint8_t* to = room_.data() + fill_ + n;
            for (uint32_t c = code;; c = prefix_[c]) {
                *--to = last_[c];
                if (c < roots_) break;
            }
            fill_ += n;
            made_ += n;
            before_ = read;
        }
    }

    // What the data has after the last pixel, but for the codes that hold none. True when its end
    // code comes right there, and nothing after that
    bool rest() {
        extra_ = made_ - total_;
        bool sound = false;
        for (;;) {
            const uint64_t at = at_;
            const uint32_t left = left_;
            const int code = nextCode();
            if (code < 0) return false;
            if (static_cast<uint32_t>(code) == roots_) {
                restart();
                continue;
            }
            sound = static_cast<uint32_t>(code) == roots_ + 1;
            if (static_cast<uint32_t>(code) != roots_ + 1) at_ = at, left_ = left;
            break;
        }
        extra_ += std::min<uint64_t>(left_, file_.size() - at_);
        media::gifSubBlocks(in_, at_ + left_, [&](uint64_t, size_t n) { extra_ += n; });
        return sound && !extra_;
    }

    const Rope& file_;
    media::Bytes in_;
    Picture p_;
    const uint32_t roots_; // the table's first strings: a colour each
    const uint32_t first_; // the bits a code has at first
    const bool wide_;
    bool cut_;
    std::optional<Fault> damage_;
    uint64_t total_, made_ = 0;
    uint64_t at_;       // the next byte of the file
    uint32_t left_ = 0; // of the sub-block
    SpanPin span_;
    uint32_t bits_ = 0, held_ = 0;
    uint32_t width_ = 0, next_ = 0;
    int before_ = -1;
    bool ended_ = false, damaged_ = false, over_ = false, keeps_ = false;
    std::optional<Fault> fault_;
    uint64_t extra_ = 0;

    // The strings: the one each goes on from, its last colour, its first, and how long it is
    std::array<uint16_t, kCodes> prefix_{}, length_{};
    std::array<uint8_t, kCodes> last_{}, start_{};
    Colours colours_{};
    std::array<bool, 256> has_{};

    OpVector<uint8_t> room_, out_; // indexes, from taken_ to fill_; a row as the image has it
    size_t taken_ = 0, fill_ = 0;
    uint32_t row_ = 0; // in the data's order
};

class GifFile final : public PictureFile {
public:
    GifFile(const Rope& file, bool keep) : file_(file), in_(file), keep_(keep) {
        if (!in_.read(0, sizeof screen_.head, screen_.head) || screen_.end() > in_.size())
            throw ends();
        at_ = screen_.end();
    }

    bool walk(size_t parts) override {
        const auto most = [](uint8_t label) -> size_t {
            return label == 0xF9 ? media::GifControl::kData : 0;
        };
        GifBlock b;
        while (!done_ && parts--) {
            const GifStep step = media::gifBlock(in_, at_, b, most, [] {});
            switch (step) {
            case GifStep::Extension:
                control_.take(b);
                break;
            case GifStep::Cut:
                cut_ = b.first == 0x2C && in_.has(b.codeSize(), 1);
                if (cut_) frame(b);
                stop(ends());
                break;
            case GifStep::Frame:
                frame(b);
                break;
            case GifStep::Trailer:
                said_.afterEnd = in_.size() - b.end;
                done_ = true;
                break;
            case GifStep::End:
            case GifStep::CutHead:
                stop(ends());
                break;
            case GifStep::Unknown:
                stop({"notChunk", {{"offset", offsetText(at_)}}});
                break;
            }
            at_ = b.end;
        }
        return done_;
    }

    uint32_t width() const override { return screen_.width(); }
    uint32_t height() const override { return screen_.height(); }
    const Pictures& frames() const override { return frames_; }
    const std::optional<Picture>& still() const override { return still_; }
    const std::optional<Fault>& damage() const override { return damage_; }
    bool endsIn(const Picture& p) const override { return cut_ && p.at == frames_.back().at; }
    const Said& said() const override { return said_; }

    std::vector<uint8_t> found() const override {
        std::vector<uint8_t> out;
        const_cast<GifFile*>(this)->fields(state::Saver{out});
        return out;
    }
    void restore(const std::vector<uint8_t>& found) override {
        fields(state::Loader{found.data()});
    }

    std::vector<uint8_t> palette(const Picture& p) const override {
        media::Bytes in(file_);
        const std::string rgb = in.str(p.palette, size_t{3} * p.colours);
        std::vector<uint8_t> out;
        for (size_t i = 0; i < rgb.size(); i += 3) {
            for (size_t k = 0; k < 3; ++k) out.push_back(static_cast<uint8_t>(rgb[i + k]));
            out.push_back(static_cast<int>(i / 3) == p.clear ? 0 : 255);
        }
        return out;
    }
    // A transparent index that the palette doesn't have can't be said by an indexed picture
    PixelFormat format(const Picture& p, bool drawn) const override {
        return drawn || p.clear >= p.colours ? PixelFormat::Rgba8 : PixelFormat::Index8;
    }
    bool opaque(const Picture& p) const override { return p.clear < 0; }
    bool inOrder(const Picture& p) const override { return !p.interlaced; }
    uint64_t rowMemory(const Picture& p) const override {
        return p.width + kRoom + kCodes + sizeof(GifRows);
    }
    std::unique_ptr<PictureRows> rows(const Picture& p, bool drawn) const override {
        const auto n = static_cast<uint64_t>(&p - frames_.data()) + 1;
        if (!p.width || !p.height)
            throw Fault{"emptyFrame",
                        {{"frame", numberText(n)},
                         {"width", numberText(p.width)},
                         {"height", numberText(p.height)}}};
        checkSize(p.width, p.height);
        if (!p.colours) throw Fault{"noColours", {}};
        uint8_t bits = 0;
        media::Bytes(file_).read(p.from, 1, &bits);
        if (bits < 2 || bits > 8)
            throw Fault{"codeSize", {{"frame", numberText(n)}, {"bits", numberText(bits)}}};
        const bool cut = damage_ && !hasEnd();
        return std::make_unique<GifRows>(file_, p, bits, palette(p),
                                         format(p, drawn) == PixelFormat::Rgba8, cut && endsIn(p),
                                         cut ? std::nullopt : damage_);
    }

private:
    template <class A>
    void fields(A&& a) {
        using namespace state;
        one(a, screen_.head);
        one(a, at_);
        one(a, done_);
        one(a, cut_);
        one(a, said_.afterEnd);
        list(a, frames_);
        fault(a, damage_);
    }

    // Its last bytes are a whole file's: blocks that run past them have a wrong length
    bool hasEnd() const {
        uint8_t last[2] = {};
        return media::Bytes(file_).read(in_.size() - 2, 2, last) && !last[0] && last[1] == 0x3B;
    }
    Fault ends() const { return {"fileEnds", {{"offset", offsetText(in_.size())}}}; }

    void stop(Fault f) {
        if (!keep_ && !cut_) throw f;
        damage_ = std::move(f);
        done_ = true;
    }

    void frame(const GifBlock& b) {
        Picture p;
        p.x = b.left();
        p.y = b.top();
        p.width = b.width();
        p.height = b.height();
        p.interlaced = b.interlaced();
        p.delay = uint32_t{control_.delay} * 10;
        p.delayOf = 1000;
        constexpr uint8_t kRules[4] = {kDisposeNone, kDisposeNone, kDisposeBackground,
                                       kDisposePrevious};
        p.dispose = control_.disposal < 4 ? kRules[control_.disposal] : kDisposeUnknown;
        p.blend = kBlendOver;
        p.clear = static_cast<int16_t>(control_.transparent);
        const bool own = b.colours() != 0;
        p.ownPalette = own;
        p.colours = static_cast<uint16_t>(own ? b.colours() : screen_.colours());
        p.palette = own ? b.palette() : media::GifScreen::kSize;
        p.at = b.at;
        p.from = b.codeSize();
        p.to = b.end;
        frames_.push_back(p);
        control_ = {};
    }

    const Rope& file_;
    media::Bytes in_;
    bool keep_, done_ = false, cut_ = false;
    uint64_t at_ = 0;
    media::GifScreen screen_;
    media::GifControl control_;
    Pictures frames_;
    std::optional<Picture> still_;
    std::optional<Fault> damage_;
    Said said_;
};

} // namespace

std::unique_ptr<PictureFile> openGif(const Rope& file, bool keep) {
    return std::make_unique<GifFile>(file, keep);
}

} // namespace bineye::image

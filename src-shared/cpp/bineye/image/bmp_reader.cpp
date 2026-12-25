// Reads a BMP: its header is media/bmp_header.h's, its rows lie one after another, most often the
// bottom one first. They're read from the top one down whatever way they lie, but for run-length
// ones, which are found only in the file's order.
#include "image/picture.h"
#include "media/bmp_header.h"

#include <algorithm>
#include <array>
#include <bit>
#include <cstdio>
#include <cstring>

namespace bineye::image {
namespace {

using media::BmpHeader;

constexpr size_t kRoom = 256 * 1024;
constexpr uint32_t kPiece = 65536; // the pixels made at once: whole bytes at any depth

// One channel's bits in a pixel
struct Field {
    uint32_t mask = 0, shift = 0, largest = 0;
    std::array<uint8_t, 256> scaled{}; // for one of up to 8 bits

    explicit Field(uint32_t m = 0) : mask(m) {
        if (!m) return;
        shift = static_cast<uint32_t>(std::countr_zero(m));
        largest = m >> shift;
        if (largest < 256)
            for (uint32_t v = 0; v <= largest; ++v) scaled[v] = nearest(v);
    }
    uint8_t nearest(uint32_t v) const {
        return static_cast<uint8_t>((uint64_t{v} * 255 + largest / 2) / largest);
    }
    uint8_t of(uint32_t pixel) const {
        const uint32_t v = (pixel & mask) >> shift;
        return largest < 256 ? scaled[v] : nearest(v);
    }
};

struct Layout {
    uint32_t width = 0, height = 0;
    bool topDown = false;
    uint32_t bits = 0, compression = 0;
    uint32_t colours = 0; // the palette's
    uint32_t masks[4] = {};
    uint64_t pixels = 0;            // where they start
    uint64_t rowBytes = 0, row = 0; // a row's with and without its padding
    uint64_t profileAt = 0, profile = 0;
    bool cut = false; // the file is shorter than it says
    bool rle() const { return compression == BmpHeader::kRle8 || compression == BmpHeader::kRle4; }
    // Red, green and blue in a byte each, in the usual order
    bool plain32() const {
        return bits == 32 && masks[0] == 0xFF0000 && masks[1] == 0xFF00 && masks[2] == 0xFF &&
               !masks[3];
    }
    // The one byte of a pixel, from 1, that no mask has a bit of; 0: there's none, or more
    uint32_t spareByte() const {
        if (bits != 32 || masks[3]) return 0;
        uint32_t spare = 0;
        for (uint32_t i = 0; i < 4; ++i) {
            if ((masks[0] | masks[1] | masks[2]) >> (8 * i) & 0xFF) continue;
            if (spare) return 0;
            spare = i + 1;
        }
        return spare;
    }
};

class BmpRows : public PictureRows {
public:
    BmpRows(const Rope& file, const Layout& l) : l_(l), in_(file), at_(l.pixels) {}
    const std::optional<Fault>& fault() const override { return fault_; }
    uint64_t extra() const override { return extra_; }
    uint64_t at() const override { return at_; }
    // Any other damage may be a wrong bit before the place it shows at: in the header, or in a run
    uint32_t wholeRows() const override { return l_.cut && ends_ ? rowsBefore() : 0; }

protected:
    virtual uint32_t rowsBefore() const = 0;
    void ends(uint32_t row) {
        ends_ = true;
        stop("endsInRow", row, {"offset", offsetText(in_.size())});
    }
    void stop(const char* id, uint32_t row, std::pair<std::string, std::string> last) {
        fault_ = {id,
                  {{"row", numberText(uint64_t{row} + 1)},
                   {"rows", numberText(l_.height)},
                   std::move(last)}};
        over_ = true;
    }
    // What follows the pixels, but for the profile there
    void rest(uint64_t end) {
        const uint64_t size = in_.size();
        extra_ = end < size ? size - end : 0;
        if (l_.profile && l_.profileAt >= end && l_.profileAt + l_.profile <= size)
            extra_ -= l_.profile;
        over_ = true;
    }
    // -1, or the first of them that the palette doesn't have
    int wrongIndex(const uint8_t* p, size_t n) const {
        if (l_.colours == 256) return -1;
        uint8_t most = 0;
        for (size_t i = 0; i < n; ++i) most = std::max(most, p[i]);
        if (most < l_.colours) return -1;
        return *std::find_if(p, p + n, [&](uint8_t v) { return v >= l_.colours; });
    }

    Layout l_;
    media::Bytes in_;
    uint64_t at_;
    bool over_ = false, ends_ = false; // ends_: before the last row does
    std::optional<Fault> fault_;
    uint64_t extra_ = 0;
};

class PlainRows final : public BmpRows {
public:
    PlainRows(const Rope& file, const Layout& l, bool keep)
        : BmpRows(file, l),
          red_(l.masks[0]),
          green_(l.masks[1]),
          blue_(l.masks[2]),
          alpha_(l.masks[3]),
          spare_(l.spareByte()) {
        const uint64_t there = in_.size() > l.pixels ? in_.size() - l.pixels : 0;
        const uint64_t rows = there < l.row ? 0 : (there - l.row) / l.rowBytes + 1;
        there_ = static_cast<uint32_t>(std::min<uint64_t>(rows, l.height));
        first_ = y_ = l.topDown ? 0 : l.height - there_;
        if (there_ < l.height && (!keep || !l.cut || !there_)) endsAfter();
        out_.resize(size_t{std::min(l.width, kPiece)} * (l.bits <= 8 ? 1 : 4));
    }

    bool step(uint64_t bytes, RunTaker& taker) override {
        for (uint64_t done = 0; !over_ && done < bytes;) {
            if (y_ == first_ + there_) {
                if (there_ < l_.height)
                    endsAfter();
                else
                    rest(l_.pixels + l_.rowBytes * l_.height);
                break;
            }
            const uint32_t n = std::min(kPiece, l_.width - x_);
            const uint64_t from = uint64_t{x_} * l_.bits / 8;
            const size_t size = static_cast<size_t>((uint64_t{n} * l_.bits + 7) / 8);
            const uint32_t line = l_.topDown ? y_ : l_.height - 1 - y_;
            const uint8_t* p = read(l_.pixels + line * l_.rowBytes + from, size);
            const int wrong = make(p, n);
            if (wrong >= 0) {
                stop("badIndex", y_, {"index", numberText(static_cast<uint64_t>(wrong))});
                break;
            }
            taker.take({out_.data(), y_, x_, 1, n});
            // As if the file were read from its first row on
            at_ += size;
            done += size;
            x_ += n;
            if (x_ == l_.width) {
                x_ = 0;
                ++y_;
            }
        }
        return over_;
    }

    uint32_t firstRow() const override { return first_; }
    void say(Said& s) const override { s.spare = spareUsed_ ? spare_ : 0; }

private:
    uint32_t rowsBefore() const override { return y_ - first_; }
    void endsAfter() { ends(l_.topDown ? there_ : l_.height - 1 - there_); }

    // The bytes there, with as many beside them as there's room for, on the side that's read next
    const uint8_t* read(uint64_t at, size_t n) {
        if (at < held_ || at + n > held_ + have_) {
            const uint64_t end = std::min(in_.size(), l_.pixels + l_.rowBytes * l_.height);
            uint64_t from = at, to = at + n;
            const size_t want = std::max(n, kRoom);
            if (l_.topDown || l_.row > kRoom)
                to = std::min(end, at + want);
            else
                from = std::max(l_.pixels, to > want ? to - want : 0);
            room_.resize(static_cast<size_t>(to - from));
            held_ = from;
            have_ = room_.size();
            in_.read(from, have_, room_.data());
        }
        return room_.data() + (at - held_);
    }

    int make(const uint8_t* p, uint32_t n) {
        uint8_t* out = out_.data();
        switch (l_.bits) {
        case 1:
        case 2:
        case 4: {
            const uint32_t mask = (1u << l_.bits) - 1;
            for (uint32_t i = 0; i < n; ++i) {
                const uint32_t bit = i * l_.bits;
                out[i] = static_cast<uint8_t>((p[bit / 8] >> (8 - l_.bits - bit % 8)) & mask);
            }
            return wrongIndex(out, n);
        }
        case 8:
            std::memcpy(out, p, n);
            return wrongIndex(out, n);
        case 24:
            for (uint32_t i = 0; i < n; ++i, p += 3, out += 4) {
                out[0] = p[2];
                out[1] = p[1];
                out[2] = p[0];
                out[3] = 255;
            }
            return -1;
        default:
            break;
        }
        if (l_.plain32()) {
            uint8_t fourth = 0;
            for (uint32_t i = 0; i < n; ++i, p += 4, out += 4) {
                out[0] = p[2];
                out[1] = p[1];
                out[2] = p[0];
                out[3] = 255;
                fourth |= p[3];
            }
            spareUsed_ |= fourth != 0;
            return -1;
        }
        const size_t bytes = l_.bits / 8;
        const uint32_t spare = spare_ ? 0xFFu << (8 * (spare_ - 1)) : 0;
        uint32_t used = 0;
        for (uint32_t i = 0; i < n; ++i, p += bytes, out += 4) {
            const uint32_t v = bytes == 2 ? media::le16(p) : media::le32(p);
            used |= v & spare;
            out[0] = red_.of(v);
            out[1] = green_.of(v);
            out[2] = blue_.of(v);
            out[3] = alpha_.mask ? alpha_.of(v) : 255;
        }
        spareUsed_ |= used != 0;
        return -1;
    }

    Field red_, green_, blue_, alpha_;
    uint32_t there_ = 0;         // the rows the file has
    uint32_t first_ = 0, y_ = 0; // the topmost of them, and the next one
    uint32_t x_ = 0;
    const uint32_t spare_; // Layout's spareByte
    bool spareUsed_ = false;
    OpVector<uint8_t> room_, out_;
    uint64_t held_ = 0; // where in the file room_ is
    size_t have_ = 0;
};

// Runs of a colour, runs as they are, and jumps that leave pixels out
class RleRows final : public BmpRows {
public:
    RleRows(const Rope& file, const Layout& l) : BmpRows(file, l) {}

    bool step(uint64_t bytes, RunTaker& taker) override {
        for (uint64_t done = 0; !over_ && done < bytes; done += 32) {
            uint8_t code[2];
            if (!read(at_, 2, code)) {
                finish();
                break;
            }
            const uint64_t from = at_;
            at_ += 2;
            if (code[0]) {
                for (uint32_t i = 0; i < code[0]; ++i)
                    run_[i] = l_.bits == 8 ? code[1] : nibble(code[1], i);
                give(taker, code[0], from);
            } else if (code[1] > 2) {
                const uint32_t n = code[1], size = l_.bits == 8 ? n : (n + 1) / 2;
                uint8_t packed[256];
                if (!read(at_, size, packed)) {
                    at_ = in_.size();
                    finish();
                    break;
                }
                for (uint32_t i = 0; i < n; ++i)
                    run_[i] = l_.bits == 8 ? packed[i] : nibble(packed[i / 2], i);
                at_ += (size + 1) & ~1u;
                give(taker, n, from);
            } else if (code[1] == 2) {
                uint8_t by[2];
                if (!read(at_, 2, by)) {
                    at_ = in_.size();
                    finish();
                    break;
                }
                at_ += 2;
                if (by[0] > l_.width - x_)
                    past(from);
                else if (by[1])
                    down(by[1], x_ + by[0], from);
                else
                    x_ += by[0];
            } else if (code[1] == 1) {
                line_ = l_.height;
                rest(at_);
            } else if (line_ < l_.height) {
                down(1, 0, from);
            }
        }
        return over_;
    }

    uint32_t firstRow() const override { return l_.height - line_; }
    void say(Said& s) const override {
        s.skipped = uint64_t{line_} * l_.width - (given_ - (line_ < l_.height ? inRow_ : 0));
    }

private:
    uint32_t rowsBefore() const override { return line_; }
    static uint8_t nibble(uint8_t both, uint32_t i) {
        return i % 2 ? both & 15 : static_cast<uint8_t>(both >> 4);
    }
    uint32_t row() const { return l_.height - 1 - line_; }

    // A few bytes at a time, from a piece of the file read at once
    bool read(uint64_t at, size_t n, uint8_t* to) {
        if (at < held_ || at + n > held_ + room_.size()) {
            const uint64_t size = in_.size();
            if (at > size || n > size - at) return false;
            room_.resize(static_cast<size_t>(std::min<uint64_t>(kRoom, size - at)));
            held_ = at;
            in_.read(at, room_.size(), room_.data());
        }
        std::memcpy(to, room_.data() + (at - held_), n);
        return true;
    }

    void past(uint64_t from) {
        const std::string at = offsetText(from);
        if (line_ < l_.height) return stop("pastRow", row(), {"offset", at});
        fault_ = {"pastPicture", {{"offset", at}}};
        over_ = true;
    }
    void down(uint32_t rows, uint32_t x, uint64_t from) {
        if (rows > l_.height - line_) return past(from);
        line_ += rows;
        x_ = x;
        inRow_ = 0;
    }
    void give(RunTaker& taker, uint32_t n, uint64_t from) {
        if (line_ == l_.height || n > l_.width - x_) return past(from);
        if (const int wrong = wrongIndex(run_, n); wrong >= 0)
            return stop("badIndex", row(), {"index", numberText(static_cast<uint64_t>(wrong))});
        taker.take({run_, row(), x_, 1, n});
        x_ += n;
        inRow_ += n;
        given_ += n;
    }
    // The file ends without the mark that says so: the picture is there once its last pixel is
    void finish() {
        if (line_ < l_.height && (line_ + 1 < l_.height || x_ < l_.width)) return ends(row());
        line_ = l_.height;
        rest(in_.size());
    }

    uint32_t line_ = 0, x_ = 0; // in the file's order
    uint64_t given_ = 0;
    uint32_t inRow_ = 0;
    uint8_t run_[256] = {};
    OpVector<uint8_t> room_;
    uint64_t held_ = 0; // where in the file room_ is
};

class BmpFile final : public PictureFile {
public:
    BmpFile(const Rope& file, bool keep) : file_(file), keep_(keep) {}

    bool walk(size_t) override {
        media::Bytes in(file_);
        BmpHeader h;
        const media::BmpStep step = media::bmpHeader(in, h);
        const Fault ends{"fileEnds", {{"offset", offsetText(in.size())}}};
        if (!(h.core() || h.os2() || h.size == 40 || h.hasMasks()))
            throw Fault{"headerSize", {{"size", numberText(h.size)}}};
        if (step != media::BmpStep::Header) throw ends;
        checkPacking(h);

        const int64_t w = h.width(), height = h.height();
        if (w <= 0 || !height)
            throw Fault{"badSize",
                        {{"width", std::to_string(w)}, {"height", std::to_string(height)}}};
        l_.topDown = height < 0;
        checkSize(static_cast<uint64_t>(w), static_cast<uint64_t>(l_.topDown ? -height : height));
        l_.width = static_cast<uint32_t>(w);
        l_.height = static_cast<uint32_t>(l_.topDown ? -height : height);
        l_.bits = h.bits();
        l_.compression = h.compression();
        if (l_.topDown && l_.rle()) throw Fault{"topDownRuns", {}};
        l_.row = (uint64_t{l_.width} * l_.bits + 7) / 8;
        l_.rowBytes = (l_.row + 3) / 4 * 4;

        const uint64_t after = BmpHeader::kFile + h.size + h.masksAfter();
        if (after > in.size()) throw ends;
        l_.cut = h.fileSize > in.size();
        l_.pixels = h.pixels;
        if (l_.pixels < after) throw Fault{"pixelsAt", {{"offset", offsetText(l_.pixels)}}};
        if (l_.bits == 16 || l_.bits == 32) masks(in, h);
        if (l_.bits <= 8) colours(in, h, after, ends);
        if (const uint32_t n = h.profileSize()) {
            said_.profile = "ICC";
            l_.profileAt = h.profileAt();
            l_.profile = n;
        } else if (h.hasSpace() && !h.space()) {
            // Gammas for red, green and blue, 16 bits after the point
            for (size_t at : {96, 100, 104}) {
                const uint64_t v = h.word(at);
                if (!v || (at > 96 && v == h.word(at - 4))) continue;
                if (!said_.gamma.empty()) said_.gamma += '/';
                said_.gamma +=
                    media::exactDecimal(static_cast<int64_t>((v * 10000 + 32768) / 65536), 10000);
            }
        }
        still_.emplace();
        still_->width = l_.width;
        still_->height = l_.height;
        still_->from = l_.pixels;
        still_->to = std::max(in.size(), l_.pixels);
        if (!l_.rle()) still_->to = std::min(still_->to, l_.pixels + l_.rowBytes * l_.height);
        return true;
    }

    uint32_t width() const override { return l_.width; }
    uint32_t height() const override { return l_.height; }
    const Pictures& frames() const override { return frames_; }
    const std::optional<Picture>& still() const override { return still_; }
    const std::optional<Fault>& damage() const override { return damage_; }
    const Said& said() const override { return said_; }
    std::vector<uint8_t> palette(const Picture&) const override { return palette_; }
    PixelFormat format(const Picture&, bool) const override {
        return l_.bits <= 8 ? PixelFormat::Index8 : PixelFormat::Rgba8;
    }
    bool opaque(const Picture&) const override { return !l_.masks[3]; }
    bool inOrder(const Picture&) const override { return !l_.rle(); }
    uint64_t rowMemory(const Picture&) const override { return kRoom + sizeof(PlainRows); }
    std::unique_ptr<PictureRows> rows(const Picture&, bool) const override {
        if (l_.rle()) return std::make_unique<RleRows>(file_, l_);
        return std::make_unique<PlainRows>(file_, l_, keep_);
    }

private:
    static void checkPacking(const BmpHeader& h) {
        const uint32_t bits = h.bits(), c = h.compression();
        const char* kind = nullptr;
        if (h.os2()) {
            if (c == 3) kind = "Huffman 1D";
            if (c == 4) kind = "RLE24";
        } else {
            if (c == BmpHeader::kJpeg) kind = "JPEG";
            if (c == BmpHeader::kPng) kind = "PNG";
            if (c >= 11 && c <= 13) kind = "CMYK";
        }
        if (kind) throw Fault{"inside", {{"kind", kind}}};
        bool fits = false;
        if (c == BmpHeader::kRgb)
            fits = bits == 1 || bits == 2 || bits == 4 || bits == 8 || bits == 24 ||
                   ((bits == 16 || bits == 32) && !h.core());
        else if (c == BmpHeader::kRle8 || c == BmpHeader::kRle4)
            fits = bits == (c == BmpHeader::kRle8 ? 8u : 4u);
        else if (c == BmpHeader::kBitFields || c == BmpHeader::kAlphaBitFields)
            fits = (bits == 16 || bits == 32) && !h.os2();
        if (!fits)
            throw Fault{"packing", {{"bits", numberText(bits)}, {"compression", numberText(c)}}};
    }

    // Of a header without masks, or that says they don't count, the usual ones. Its alpha mask
    // counts all the same
    void masks(media::Bytes& in, const BmpHeader& h) {
        uint8_t m[16] = {};
        if (h.hasMasks()) std::memcpy(m, h.dib + 40, h.hasAlphaMask() ? 16 : 12);
        if (const uint32_t n = h.masksAfter()) in.read(BmpHeader::kFile + h.size, n, m);
        for (size_t i = 0; i < 4; ++i) l_.masks[i] = media::le32(m + 4 * i);
        if (h.compression() == BmpHeader::kRgb) {
            constexpr uint32_t k16[3] = {0x7C00, 0x3E0, 0x1F}, k32[3] = {0xFF0000, 0xFF00, 0xFF};
            std::copy_n(l_.bits == 16 ? k16 : k32, 3, l_.masks);
        }
        // Alpha that no pixel has a bit of is none
        if (l_.bits == 16) l_.masks[3] &= 0xFFFF;
        for (const uint32_t v : l_.masks) {
            const uint32_t run = v ? v >> std::countr_zero(v) : 0;
            if ((run & (run + 1)) || (l_.bits == 16 && v > 0xFFFF)) {
                char text[16];
                std::snprintf(text, sizeof text, "0x%08X", static_cast<unsigned>(v));
                throw Fault{"mask", {{"mask", text}, {"bits", numberText(l_.bits)}}};
            }
        }
    }

    void colours(media::Bytes& in, const BmpHeader& h, uint64_t after, const Fault& ends) {
        const uint64_t n = std::min(h.tableBytes(after) / h.entry(), uint64_t{1} << l_.bits);
        if (!n) throw Fault{"noColours", {}};
        if (!in.has(after, n * h.entry())) throw ends;
        const std::string bgr = in.str(after, static_cast<size_t>(n * h.entry()));
        for (size_t i = 0; i < bgr.size(); i += h.entry()) {
            for (size_t k : {2, 1, 0}) palette_.push_back(static_cast<uint8_t>(bgr[i + k]));
            palette_.push_back(255);
        }
        l_.colours = static_cast<uint32_t>(n);
    }

    const Rope& file_;
    bool keep_;
    Layout l_;
    std::vector<uint8_t> palette_;
    Pictures frames_;
    std::optional<Picture> still_;
    std::optional<Fault> damage_;
    Said said_;
};

} // namespace

std::unique_ptr<PictureFile> openBmp(const Rope& file, bool keep) {
    return std::make_unique<BmpFile>(file, keep);
}

} // namespace bineye::image

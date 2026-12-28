// An animated WebP (RFC 9649), each frame a lossless picture. A frame takes the place of what's in
// its area, alpha and the colours under it too. The pictures are packed by libwebp's lossless
// encoder (vcpkg-ports/libwebp-trimmed), and the chunks around them are written here.
//
// The file's start says how long the file is and whether a pixel is transparent, so the frames are
// kept in the store and go after it at the end.
#include "core/op_memory.h"
#include "image/animation.h"
#include "image/webp_memory.h"

#include <array>
#include <exception>
#include <string_view>

#include <webp/pixels.h>

namespace bineye::image {
namespace {

// Of the library's methods 0 is the fastest, and does without the palette that a GIF's frames have:
// their files get five times as large. From 3 on it takes 50 to 280 bytes a pixel, up to 2 about 22
constexpr int kMethod = 1, kQuality = 75;
constexpr uint64_t kMemory = 24;

template <size_t N>
std::array<uint8_t, N> little(uint64_t v) {
    std::array<uint8_t, N> b;
    for (size_t i = 0; i < N; ++i) b[i] = static_cast<uint8_t>(v >> (8 * i));
    return b;
}

class Webp final : public AnimationWriter {
public:
    Webp(const AnimationSource& source, const Survey& survey, Store& store, ChunkSink& out)
        : AnimationWriter(source),
          width_(survey.width()),
          height_(survey.height()),
          out_(out),
          frames_(store) {
        useOpMemoryForWebp();
        line_.resize(size_t{width_} * 4);
        other_.resize(line_.size());
        now_ = open(0);
        area_ = {0, 0, width_, height_};
        begin();
    }

    uint64_t piece() override {
        if (looks_) {
            before_->rgba8(y_, 0, width_, other_.data());
            read(y_);
            addChange(area_, y_, other_.data(), line_.data(), width_, 4);
            if (++y_ == height_) begin();
            return 2 * line_.size();
        }
        if (y_ < area_.height) {
            read(area_.y + y_);
            const uint8_t* p = line_.data() + size_t{area_.x} * 4;
            uint32_t* to = pixels_.data() + size_t{y_} * area_.width;
            for (uint32_t x = 0; x < area_.width; ++x, p += 4) {
                to[x] = uint32_t{p[3]} << 24 | uint32_t{p[0]} << 16 | uint32_t{p[1]} << 8 | p[2];
                alpha_ |= p[3] != 255;
            }
            // The frame's data is made in one call, which says nothing until its end
            if (++y_ == area_.height) source_.longPiece();
            return line_.size();
        }
        const uint64_t done = pixels_.size() * 40;
        frame();
        next();
        return done;
    }
    bool rounded() const override { return ticks_.rounded(); }

private:
    void read(uint32_t y) {
        needEightBits(*now_, y, index_, "WebP");
        now_->rgba8(y, 0, width_, line_.data());
    }

    void begin() {
        if (area_.empty()) area_ = {0, 0, 1, 1};
        // The file has half of a frame's place
        area_.width += area_.x & 1;
        area_.x &= ~1u;
        area_.height += area_.y & 1;
        area_.y &= ~1u;
        const uint64_t count = uint64_t{area_.width} * area_.height;
        if (count * (kMemory + 4) > source_.memory()) throw Fault{"memory", {}};
        pixels_.resize(static_cast<size_t>(count));
        looks_ = false;
        y_ = 0;
    }

    void frame() {
        WebPPixels p = {};
        p.argb = pixels_.data();
        p.width = static_cast<int>(area_.width);
        p.height = static_cast<int>(area_.height);
        p.method = kMethod;
        p.quality = kQuality;
        p.opaque = this;
        p.go_on = [](void* self) {
            return static_cast<Webp*>(self)->keep([](Webp& w) { w.source_.tick(); });
        };
        p.write = [](void* self, const uint8_t* data, size_t n) {
            static_cast<Webp*>(self)->keep([&](Webp& w) { w.take(data, n); });
        };
        // The file's own start isn't wanted, only the picture's chunk
        skip_ = 12;
        size_ = 0;
        const WebPPixelsStatus status = WebPEncodePixels(&p);
        if (thrown_) std::rethrow_exception(thrown_);
        if (status == WEBP_PIXELS_MEMORY) throw Fault{"memory", {}};
        if (status != WEBP_PIXELS_OK)
            throw Fault{"unpacked", {{"picture", numberText(index_ + 1)}}};
    }

    // What is thrown must not go through the library, which is C
    template <class F>
    int keep(F&& f) {
        if (!thrown_) {
            try {
                f(*this);
            } catch (...) {
                thrown_ = std::current_exception();
            }
        }
        return !thrown_;
    }

    void take(const uint8_t* data, size_t n) {
        const size_t skipped = std::min(skip_, n);
        skip_ -= skipped;
        data += skipped;
        n -= skipped;
        if (!n) return;
        if (!size_) {
            // All of the chunk's head comes at once, and it says how long it is
            size_ = 8 + (data[4] | uint64_t{data[5]} << 8 | uint64_t{data[6]} << 16 |
                         uint64_t{data[7]} << 24);
            size_ += size_ & 1;
            frameHead();
        }
        frames_.write(data, n);
    }

    void frameHead() {
        constexpr uint64_t kHead = 16;
        constexpr uint8_t kInItsPlace = 2; // not blended with what's there
        if (kStart + frames_.written() + 8 + kHead + size_ > UINT32_MAX)
            throw Fault{"fileSize", {{"format", "WebP"}}};
        text(frames_, "ANMF");
        number<4>(frames_, kHead + size_);
        number<3>(frames_, area_.x / 2);
        number<3>(frames_, area_.y / 2);
        number<3>(frames_, area_.width - 1);
        number<3>(frames_, area_.height - 1);
        number<3>(frames_, ticks_.next(source_.delay(index_)));
        frames_.put(kInItsPlace);
    }

    void next() {
        if (++index_ == source_.count) return finish();
        before_ = std::move(now_);
        now_ = open(index_);
        area_ = {};
        looks_ = true;
        y_ = 0;
    }

    void finish() {
        constexpr uint8_t kAnimation = 2, kAlpha = 16;
        text(out_, "RIFF");
        number<4>(out_, kStart - 8 + frames_.written());
        text(out_, "WEBPVP8X");
        number<4>(out_, 10);
        number<4>(out_, kAnimation | (alpha_ ? kAlpha : 0));
        number<3>(out_, width_ - 1);
        number<3>(out_, height_ - 1);
        text(out_, "ANIM");
        number<4>(out_, 6);
        number<4>(out_, 0); // the background's colour, which viewers leave out
        number<2>(out_, source_.plays);
        out_.appendShared(frames_.finish());
        done_ = true;
    }

    static void text(ChunkSink& to, std::string_view s) {
        to.write(reinterpret_cast<const uint8_t*>(s.data()), s.size());
    }
    template <size_t N>
    static void number(ChunkSink& to, uint64_t v) {
        const auto b = little<N>(v);
        to.write(b.data(), N);
    }

    static constexpr uint64_t kStart = 44; // what finish() writes before the frames
    uint32_t width_, height_;
    ChunkSink& out_;
    ChunkSink frames_;
    std::unique_ptr<RowReader> before_, now_;
    OpVector<uint8_t> line_, other_;
    OpVector<uint32_t> pixels_; // the area's, for the library
    Area area_;
    bool looks_ = false; // for what changed; else it reads or writes that
    uint32_t y_ = 0;
    size_t skip_ = 0;
    uint64_t size_ = 0; // of the frame's picture, its chunk's head too
    bool alpha_ = false;
    std::exception_ptr thrown_;
    Ticks ticks_{1};
};

} // namespace

std::unique_ptr<AnimationWriter> writeWebp(const AnimationSource& source, const Survey& survey,
                                           Store& store, ChunkSink& out) {
    return std::make_unique<Webp>(source, survey, store, out);
}

} // namespace bineye::image

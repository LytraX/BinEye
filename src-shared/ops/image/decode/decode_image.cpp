// Decode image: a picture file's pixels. PNG and its animations (image/png_reader.h), a few rows a
// step; another kind of file is named and refused.
//
// A still picture's rows go to the output as they are read. An interlaced one, and a frame drawn
// over what the ones before it left, need all of the picture at once: the board.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "detect/detect.h"
#include "engine/op.h"
#include "image/pixels.h"
#include "image/png_reader.h"
#include "record/format.h"

#include <algorithm>
#include <cstring>
#include <memory>
#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_file_decode;
using image::PngFault;
using image::PngPicture;

[[noreturn]] void refuse(const PngFault& f) {
    std::vector<ErrorValue> values;
    for (const auto& [name, value] : f.values) values.push_back({name, value});
    const ErrorId id{f.id, false};
    if (!std::strcmp(f.id, spec::errors::tooLarge.name)) throw LimitError(id, std::move(values));
    throw InputError(id, std::move(values));
}

// A pixel over another (section 13.16), its colours not multiplied by its alpha: exact, then the
// nearest. T holds a sample, W four of them multiplied
template <class T, class W>
void over(uint8_t* under, const uint8_t* pixel) {
    constexpr W kMost = static_cast<T>(~T{0});
    T a[4], b[4];
    std::memcpy(a, pixel, sizeof a);
    std::memcpy(b, under, sizeof b);
    if (!a[3]) return;
    if (a[3] == kMost || !b[3]) {
        std::memcpy(under, pixel, sizeof a);
        return;
    }
    const W top = W{a[3]} * kMost, rest = W{b[3]} * (kMost - a[3]), all = top + rest;
    for (int i = 0; i < 3; ++i)
        b[i] = static_cast<T>((W{a[i]} * top + W{b[i]} * rest + all / 2) / all);
    b[3] = static_cast<T>((all + kMost / 2) / kMost);
    std::memcpy(under, b, sizeof b);
}

// What beginning a frame costs besides its pixels, in bytes of them
constexpr uint64_t kFrameCost = 4096;

class DecodeImage : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        try {
            for (uint64_t left = std::max<uint64_t>(bytes, 1); left && phase_ != Phase::Done;) {
                ctx.checkCancel();
                left -= std::min(left, part(ctx, left));
            }
        } catch (const PngFault& f) {
            refuse(f);
        } catch (const std::bad_alloc&) {
            throw noMemory();
        }
        return phase_ == Phase::Done;
    }

private:
    enum class Phase : uint8_t { Start, Walk, Base, Rows, Keep, Write, Done };

    // A part of the work, at most about `bytes` of it: how much it was. The small frames of an
    // animation share a step, so that a late one doesn't take a step for each before it
    uint64_t part(OpContext& ctx, uint64_t bytes) {
        switch (phase_) {
        case Phase::Start:
            start(ctx);
            return 1;
        case Phase::Walk:
            if (file_->walk(bytes == UINT64_MAX ? SIZE_MAX : bytes / 256 + 1)) {
                keepChunks(ctx);
                plan(ctx);
            }
            return bytes;
        case Phase::Base:
            return loadBase(bytes);
        case Phase::Rows:
            return rows(ctx, bytes);
        case Phase::Keep:
            if (writeBoard(ctx, bytes)) {
                before_ = sink_->finish();
                sink_.reset();
                beginRows();
            }
            return bytes;
        case Phase::Write:
            if (writeBoard(ctx, bytes)) finish(ctx);
            return bytes;
        case Phase::Done:
            break;
        }
        return bytes;
    }

    void start(OpContext& ctx) {
        p_ = spec::readParams(ctx.params);
        const Rope& in = ctx.input().rope();
        in_ = &in;
        uint8_t head[8] = {};
        if (in.read(0, 8, head) != 8 || std::memcmp(head, media::kPngSignature, 8) != 0)
            refuseKind(in);
        file_.emplace(in, p_.keepRows);
        phase_ = Phase::Walk;
        Rope kept;
        if (!ctx.kept || !ctx.kept->get(chunksName(), kept)) return;
        std::vector<uint8_t> found(static_cast<size_t>(kept.size()));
        kept.read(0, found.size(), found.data());
        file_->restore(found);
        plan(ctx);
    }

    // Where an animation's frames are, so that a step to one reads no other
    void keepChunks(OpContext& ctx) {
        if (!ctx.kept || file_->frames().size() < 2) return;
        const std::vector<uint8_t> found = file_->found();
        if (found.empty()) return;
        ChunkSink out(ctx.store());
        out.write(found.data(), found.size());
        ctx.kept->put(chunksName(), out.finish());
    }
    // A damaged file's walk goes on or not by the parameter
    std::string chunksName() const { return p_.keepRows ? "chunks, damaged too" : "chunks"; }

    [[noreturn]] static void refuseKind(const Rope& in) {
        const detect::Result found = detect::detect(in);
        for (const auto& m : found.matches) {
            if (m.family != detect::Family::Image) continue;
            std::string kind = m.title;
            const std::string tail = " image";
            if (kind.size() > tail.size() && kind.ends_with(tail))
                kind.resize(kind.size() - tail.size());
            throw InputError(spec::errors::otherKind, {{"kind", kind}});
        }
        throw InputError(spec::errors::notPicture);
    }

    OpError noMemory() const {
        if (!needed_) return LimitError(spec::errors::memoryAtAll);
        return LimitError(spec::errors::memory, {{"needed", byteCount(needed_)}});
    }

    // ---- which picture, and from where
    // -------------------------------------------------------------

    void plan(OpContext& ctx) {
        const auto& frames = file_->frames();
        const auto& still = file_->still();
        single_ = frames.size() + (still ? 1 : 0) <= 1;
        const auto n = static_cast<uint64_t>(p_.frame);
        const uint64_t count = frames.empty() ? 1 : frames.size();
        const auto& damage = file_->damage();
        const bool there =
            n == 0 ? still && !frames.empty() : n <= count && (!frames.empty() || still);
        if (damage && !p_.keepRows && !(there && file_->endsIn(at(n)))) throw *damage;
        if (frames.empty() && !still) throw damage ? *damage : PngFault{"noData", {}};
        if (!there && single_) throw PngFault{"onePicture", {}};
        if (!there)
            throw PngFault{"noFrame",
                           {{"first", still ? "0" : "1"}, {"last", std::to_string(count)}}};

        drawn_ = !single_ && n > 0 && p_.take == spec::Take::drawn;
        const PngPicture& target = at(n);
        pixels_.emplace(*file_, drawn_);
        const image::PngHeader& h = file_->header();
        width_ = drawn_ ? h.width : target.width;
        height_ = whole_ = drawn_ ? h.height : target.height;
        opaque_ = isOpaque();

        last_ = static_cast<size_t>(n ? n - 1 : 0);
        first_ = last_;
        if (drawn_) {
            while (!startsAt(first_)) --first_;
            canvasBefore_ = first_ < last_ || emptyBefore(last_);
            for (size_t j = last_; j > first_ && !base_; --j) {
                Rope kept;
                if (ctx.kept && ctx.kept->get(keptName(j - 1), kept)) base_ = std::move(kept);
                if (base_) first_ = j, canvasBefore_ = true;
            }
        }
        direct_ = !h.interlaced && (!drawn_ || (first_ == last_ && !base_ && all(target)));
        for (size_t j = first_; j <= last_; ++j)
            if (reads(j)) work_ += picture(j).to - picture(j).from;
        next_ = first_;
        // A row, the one above it and the one that's made
        needed_ = uint64_t{h.width} * (2 * h.bits() / 8 + pixels_->bytes());
        if (!direct_) {
            const uint64_t size = uint64_t{height_} * width_ * pixels_->bytes();
            needed_ += size;
            if (size > SIZE_MAX / 2 || needed_ > ctx.memoryAvailable()) throw noMemory();
            board_.resize(static_cast<size_t>(size));
        }
        phase_ = base_ ? Phase::Base : Phase::Rows;
        if (!base_) nextFrame(ctx);
    }

    // Picture n as the parameter counts them
    const PngPicture& at(uint64_t n) const {
        const auto& frames = file_->frames();
        return n == 0 || frames.empty() ? *file_->still() : frames[static_cast<size_t>(n - 1)];
    }
    const PngPicture& picture(size_t j) const {
        return drawn_ ? file_->frames()[j] : at(static_cast<uint64_t>(p_.frame));
    }
    bool all(const PngPicture& p) const {
        return p.width == file_->header().width && p.height == file_->header().height;
    }
    // What frame j's disposal clears: its rectangle, or nothing. There's nothing before the first
    // frame to go back to
    bool clears(size_t j) const {
        const uint8_t d = file_->frames()[j].dispose;
        return d == image::kDisposeBackground || (j == 0 && d == image::kDisposePrevious);
    }
    bool isOpaque() const {
        const uint8_t colour = file_->header().colour;
        if (colour == 4 || colour == 6 || file_->clear()) return false;
        const auto& palette = file_->palette();
        for (size_t i = 3; i < palette.size(); i += 4)
            if (palette[i] != 255) return false;
        return true;
    }
    bool emptyBefore(size_t j) const {
        return j == 0 || (all(file_->frames()[j - 1]) && clears(j - 1));
    }
    // Whether the canvas can be drawn from frame j on, without the ones before it. One that covers
    // them all and is taken away again leaves them to the next
    bool startsAt(size_t j) const {
        const PngPicture& f = file_->frames()[j];
        return emptyBefore(j) || (all(f) && (f.blend == image::kBlendSource || opaque_) &&
                                  (j == last_ || f.dispose != image::kDisposePrevious));
    }
    // Whether frame j's pixels are needed: the last one's, and those a later one is drawn over
    bool reads(size_t j) const {
        return j == last_ || file_->frames()[j].dispose == image::kDisposeNone;
    }
    static std::string keptName(size_t j) { return "canvas after frame " + std::to_string(j + 1); }

    // ---- the frames
    // --------------------------------------------------------------------------------

    uint64_t loadBase(uint64_t bytes) {
        const auto n = static_cast<size_t>(std::min<uint64_t>(bytes, board_.size() - y_));
        base_->read(y_, n, board_.data() + y_);
        y_ += n;
        if (y_ < board_.size()) return n;
        y_ = 0;
        if (clears(first_ - 1))
            clear(first_ - 1);
        else
            before_ = *base_;
        base_.reset();
        step_ = true;
        phase_ = Phase::Rows;
        return n;
    }

    void clear(size_t j) {
        const PngPicture& f = file_->frames()[j];
        const size_t px = pixels_->bytes(), row = size_t{width_} * px;
        for (uint32_t y = 0; y < f.height; ++y)
            std::memset(&board_[(size_t{f.y} + y) * row + f.x * px], 0, f.width * px);
        before_.reset();
    }

    // Past the frames that leave nothing, to the next one that's read
    void nextFrame(OpContext& ctx) {
        step_ = false;
        for (; !reads(next_); ++next_)
            if (clears(next_)) clear(next_);
        phase_ = Phase::Rows;
        // After a frame that goes back to what was before it, the next one starts from that
        if (drawn_ && next_ == last_ && next_ > 0 && ctx.kept &&
            picture(next_).dispose == image::kDisposePrevious && !before_ && !direct_ &&
            canvasBefore_) {
            sink_.emplace(ctx.store());
            y_ = 0;
            phase_ = Phase::Keep;
            return;
        }
        beginRows();
    }

    void beginRows() {
        phase_ = Phase::Rows;
        frame_ = &picture(next_);
        rows_ = std::make_unique<image::PngRows>(*in_, file_->header(), *frame_);
        line_.resize(frame_->width * pixels_->bytes());
    }

    uint64_t rows(OpContext& ctx, uint64_t bytes) {
        if (step_) {
            nextFrame(ctx);
            return 1;
        }
        if (direct_ && !sink_) sink_.emplace(ctx.store(), ctx.limits.outputBudget);
        const bool overIt = drawn_ && frame_->blend == image::kBlendOver && !opaque_;
        const bool ended = rows_->step(bytes, [&](const image::PngRun& run) -> int64_t {
            const int64_t wrong = pixels_->convert(run, line_.data());
            if (wrong >= 0) return wrong;
            if (direct_) {
                if (overIt) clearHidden(run.count);
                sink_->write(line_.data(), run.count * pixels_->bytes());
            } else {
                place(run, overIt);
            }
            return -1;
        });
        ctx.progress.set(read_ + rows_->at() - std::min(rows_->at(), frame_->from), work_);
        if (!ended) return bytes;
        const bool lastOne = next_ == last_;
        if (const auto& fault = rows_->fault()) {
            if (!p_.keepRows) throw *fault;
            if (!damage_) damage_ = *fault;
            const uint32_t top = drawn_ ? frame_->y : 0;
            // A fault after the frame's last row takes none of the canvas
            if (const uint32_t rows = rows_->wholeRows(); rows < frame_->height)
                whole_ = std::min(whole_, top + rows);
            if (!whole_) throw *damage_;
        } else if (lastOne && !p_.keepRows && file_->damage()) {
            throw *file_->damage();
        }
        if (lastOne) extra_ = rows_->extra();
        rows_.reset();
        read_ += frame_->to - frame_->from;
        const uint64_t spent = uint64_t{frame_->height} * line_.size() + kFrameCost;
        if (lastOne) {
            if (direct_) {
                finish(ctx);
            } else {
                sink_.emplace(ctx.store(), ctx.limits.outputBudget);
                y_ = 0;
                phase_ = Phase::Write;
            }
            return spent;
        }
        before_.reset();
        ++next_;
        step_ = true;
        return spent;
    }

    // Under nothing, a pixel that doesn't show leaves nothing
    void clearHidden(uint32_t count) {
        const size_t px = pixels_->bytes(), a = px / 4 * 3;
        for (size_t i = 0; i < size_t{count} * px; i += px)
            if (!line_[i + a] && (px == 4 || !line_[i + a + 1])) std::memset(&line_[i], 0, px);
    }

    void place(const image::PngRun& run, bool overIt) {
        const size_t px = pixels_->bytes();
        const size_t top = drawn_ ? frame_->y : 0, left = drawn_ ? frame_->x : 0;
        uint8_t* to = &board_[((top + run.y) * width_ + left + run.x) * px];
        const uint8_t* from = line_.data();
        const size_t step = run.step * px;
        if (overIt) {
            for (uint32_t i = 0; i < run.count; ++i, to += step, from += px)
                px == 4 ? over<uint8_t, uint32_t>(to, from) : over<uint16_t, uint64_t>(to, from);
        } else if (run.step == 1) {
            std::memcpy(to, from, run.count * px);
        } else {
            for (uint32_t i = 0; i < run.count; ++i, to += step, from += px)
                std::memcpy(to, from, px);
        }
    }

    // ---- the outputs
    // -------------------------------------------------------------------------------

    // True once all of the board is written
    bool writeBoard(OpContext& ctx, uint64_t bytes) {
        constexpr size_t kPiece = 1 << 20;
        for (uint64_t done = 0; y_ < board_.size() && done < bytes;) {
            ctx.checkCancel();
            const size_t n = std::min({kPiece, board_.size() - y_,
                                       static_cast<size_t>(std::min<uint64_t>(bytes, kPiece))});
            sink_->write(board_.data() + y_, n);
            y_ += n;
            done += n;
        }
        return y_ == board_.size();
    }

    void finish(OpContext& ctx) {
        const size_t px = pixels_->bytes();
        Rope made = sink_->finish();
        sink_.reset();
        if (drawn_ && ctx.kept && !damage_) {
            if (last_ > 0 && frame_->dispose == image::kDisposePrevious) {
                if (before_) ctx.kept->put(keptName(last_), *before_);
            } else {
                ctx.kept->put(keptName(last_), made);
            }
        }
        const uint64_t size = uint64_t{whole_} * width_ * px;
        if (made.size() > size) made = made.slice(0, size);

        image::Info info;
        info.width = width_;
        info.height = whole_;
        info.format = pixels_->format();
        info.rowBytes = uint64_t{width_} * px;
        info.leftOut = extra_ + file_->said().afterEnd;
        const auto& palette = file_->palette();
        ChunkSink& out = ctx.out(spec::outputs::image);
        out.appendShared(made);
        if (info.format == image::PixelFormat::Index8) {
            info.palette = size;
            info.colours = static_cast<uint32_t>(palette.size() / 4);
            out.write(palette.data(), palette.size());
        }
        trailer(out, info);

        if (palette.empty()) {
            ctx.failOutput(spec::outputs::palette, InputError(spec::errors::noPalette));
        } else {
            image::Info row;
            row.width = static_cast<uint32_t>(palette.size() / 4);
            row.height = 1;
            row.rowBytes = palette.size();
            ChunkSink& colours = ctx.out(spec::outputs::palette);
            colours.write(palette.data(), palette.size());
            trailer(colours, row);
        }
        writeNumber(ctx.out(spec::outputs::frames), std::max<uint64_t>(1, file_->frames().size()));
        if (single_ || p_.frame == 0) {
            ctx.failOutput(spec::outputs::delay, InputError(spec::errors::noDelay));
        } else {
            // A second is 100 parts when the file says 0 of them
            const uint64_t ms = uint64_t{frame_->delay} * 1000;
            const uint64_t of = frame_->delayOf ? frame_->delayOf : 100;
            ChunkSink& delay = ctx.out(spec::outputs::delay);
            if (ms % of == 0) {
                writeNumber(delay, ms / of);
            } else {
                const auto v =
                    number::writeFloat(static_cast<double>(ms) / static_cast<double>(of));
                delay.write(v.data(), v.size());
            }
        }
        const std::string facts = factsText();
        ctx.out(spec::outputs::facts)
            .write(reinterpret_cast<const uint8_t*>(facts.data()), facts.size());
        phase_ = Phase::Done;
    }

    static void trailer(ChunkSink& out, const image::Info& info) {
        uint8_t t[image::kTrailer];
        image::writeTrailer(t, info);
        out.write(t, sizeof t);
    }

    static void writeNumber(ChunkSink& out, uint64_t v) {
        std::vector<uint8_t> magnitude(8), bytes;
        for (size_t i = 0; i < 8; ++i) magnitude[i] = static_cast<uint8_t>(v >> (8 * i));
        number::writeInteger(std::move(magnitude), false, bytes);
        out.write(bytes.data(), bytes.size());
    }

    // What the node says under the picture, as JSON (features/image/decode-facts.ts reads it)
    std::string factsText() const {
        const auto& said = file_->said();
        std::string s = "{";
        auto key = [&](const char* name) {
            if (s.size() > 1) s += ',';
            s += '"';
            s += name;
            s += "\":";
        };
        auto put = [&](const char* name, uint64_t v) {
            key(name);
            s += std::to_string(v);
        };
        auto text = [&](const char* name, const std::string& v) {
            if (v.empty()) return;
            key(name);
            s += record::jsonQuoted(v);
        };
        put("frames", std::max<uint64_t>(1, file_->frames().size()));
        put("first", file_->still() && !file_->frames().empty() ? 0 : 1);
        if (!single_) {
            put("frame", static_cast<uint64_t>(p_.frame));
            put("x", frame_->x);
            put("y", frame_->y);
            put("width", frame_->width);
            put("height", frame_->height);
            if (p_.frame) {
                put("delay", frame_->delay);
                put("delayOf", frame_->delayOf);
            }
        }
        if (!file_->palette().empty()) put("colours", file_->palette().size() / 4);
        text("profile", said.profile);
        text("gamma", said.gamma);
        text("hdr", said.hdr);
        if (said.orientation > 1) put("orientation", static_cast<uint64_t>(said.orientation));
        text("unused", said.unused);
        const auto& damage = damage_ ? damage_ : file_->damage();
        if (damage) {
            put("rows", whole_);
            put("of", height_);
            key("damage");
            s +=
                "{\"key\":" + record::jsonQuoted(spec::kId + std::string(".errors.") + damage->id) +
                ",\"values\":{";
            for (size_t i = 0; i < damage->values.size(); ++i) {
                if (i) s += ',';
                s += record::jsonQuoted(damage->values[i].first) + ":" +
                     record::jsonQuoted(damage->values[i].second);
            }
            s += "}}";
        }
        return s + "}";
    }

    Phase phase_ = Phase::Start;
    spec::Params p_{};
    const Rope* in_ = nullptr;
    std::optional<image::PngFile> file_;
    std::optional<image::PngPixels> pixels_;
    std::unique_ptr<image::PngRows> rows_;
    const PngPicture* frame_ = nullptr;

    bool single_ = false, drawn_ = false, direct_ = false, opaque_ = false;
    bool step_ = false; // on to the next frame at the next step
    uint32_t width_ = 0, height_ = 0;
    uint32_t whole_ = 0; // the rows that nothing damaged is in
    size_t first_ = 0, last_ = 0, next_ = 0;
    bool canvasBefore_ = false; // the board is what was there before the last frame
    uint64_t needed_ = 0;       // the memory that's taken at once
    uint64_t work_ = 0, read_ = 0, extra_ = 0;
    // The canvas a run before left; and what's under the last frame, when it's in the store
    std::optional<Rope> base_, before_;
    OpVector<uint8_t> board_, line_;
    size_t y_ = 0; // how much of the board is read or written
    std::optional<ChunkSink> sink_;
    std::optional<PngFault> damage_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_file_decode, DecodeImage)

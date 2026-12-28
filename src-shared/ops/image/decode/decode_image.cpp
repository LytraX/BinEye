// Decode image: a picture file's pixels, a few rows a step. Its reader (image/picture.h) is found
// by the file's signature; another kind of file is named and refused.
//
// Rows that come from the top one down go to the output as they are read. Those that don't, as an
// interlaced picture's, and a frame drawn over what the ones before it left, need all of the
// picture at once: the board. An SVG is drawn, as Draw SVG draws it when nothing is changed there.
//
// All frames is made by a run of its own, over the file once: each frame goes on the board that
// the ones before it left, and out as the Image output gives that frame.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "detect/detect.h"
#include "engine/list.h"
#include "engine/op.h"
#include "image/picture.h"
#include "image/svg.h"
#include "record/format.h"

#include <algorithm>
#include <cstring>
#include <memory>
#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_file_decode;
using image::Fault;
using image::Picture;

[[noreturn]] void refuse(const Fault& f) {
    std::vector<ErrorValue> values;
    for (const auto& [name, value] : f.values) values.push_back({name, value});
    const ErrorId id{f.id, false};
    for (const ErrorId& limit : {spec::errors::tooLarge, spec::errors::memoryAtAll,
                                 spec::errors::tooDeep, spec::errors::tooMuch})
        if (!std::strcmp(f.id, limit.name)) throw LimitError(id, std::move(values));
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

class DecodeImage : public WholeOp, private image::RunTaker {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx_ = &ctx;
        try {
            for (uint64_t left = std::max<uint64_t>(bytes, 1); left && phase_ != Phase::Done;) {
                ctx.checkCancel();
                left -= std::min(left, part(ctx, left));
            }
        } catch (const Fault& f) {
            refuse(f);
        } catch (const std::bad_alloc&) {
            throw noMemory();
        }
        return phase_ == Phase::Done;
    }

private:
    enum class Phase : uint8_t {
        Start,
        Walk,
        Base,
        Rows,
        Keep,
        Write,
        Draw,
        Each,
        EachRows,
        EachWrite,
        Done
    };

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
            if (writeBoard(ctx, *sink_, bytes)) {
                before_ = sink_->finish();
                sink_.reset();
                beginRows();
            }
            return bytes;
        case Phase::Write:
            if (writeBoard(ctx, *sink_, bytes)) finish(ctx);
            return bytes;
        case Phase::Draw:
            draw(ctx, bytes);
            return bytes;
        case Phase::Each:
        case Phase::EachRows:
        case Phase::EachWrite:
            return each(ctx, bytes);
        case Phase::Done:
            break;
        }
        return bytes;
    }

    void start(OpContext& ctx) {
        p_ = spec::readParams(ctx.params);
        all_ = ctx.wants(spec::outputs::all);
        if (all_) p_.frame = 1;
        const Rope& in = ctx.input().rope();
        file_ = image::openPicture(in, p_.keepRows);
        if (!file_) {
            if (!image::svg::isSvg(in)) refuseKind(in);
            if (p_.frame != 1) throw Fault{"onePicture", {}};
            drawing_.emplace(in, ctx.store(), image::svg::Options{},
                             [this] { ctx_->checkCancel(); });
            phase_ = Phase::Draw;
            return;
        }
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

    void draw(OpContext& ctx, uint64_t bytes) {
        ChunkSink& out = pictureOut(ctx);
        const bool ended = drawing_->step(bytes, out);
        ctx.progress.set(drawing_->done(), drawing_->total());
        if (!ended) return;
        image::Info info;
        info.width = drawing_->width();
        info.height = drawing_->height();
        info.rowBytes = uint64_t{info.width} * 4;
        trailer(out, info);
        listOfOne(ctx);
        ctx.failOutput(spec::outputs::palette, InputError(spec::errors::noPalette));
        writeNumber(ctx.out(spec::outputs::frames), 1);
        ctx.failOutput(spec::outputs::delay, InputError(spec::errors::noDelay));
        ctx.failOutput(spec::outputs::delays, InputError(spec::errors::noDelay));
        writeNumber(ctx.out(spec::outputs::orientation), 1);
        write(ctx.out(spec::outputs::facts),
              "{\"frames\":1,\"first\":1,\"svg\":{" + drawing_->facts() + "}}");
        phase_ = Phase::Done;
    }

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
        single_ = frames.size() + (still ? 1 : 0) <= 1 && (frames.empty() || alone(frames[0]));
        if (all_ && !single_ && !frames.empty()) return planAll(ctx);
        const auto n = static_cast<uint64_t>(p_.frame);
        const uint64_t count = frames.empty() ? 1 : frames.size();
        const auto& damage = file_->damage();
        const bool there =
            n == 0 ? still && !frames.empty() : n <= count && (!frames.empty() || still);
        if (damage && !p_.keepRows && !(there && file_->endsIn(at(n)))) throw *damage;
        if (frames.empty() && !still) throw damage ? *damage : Fault{"noData", {}};
        if (!there && single_) throw Fault{"onePicture", {}};
        if (!there && !still && count == 1) throw Fault{"oneFrame", {}};
        if (!there)
            throw Fault{"noFrame", {{"first", still ? "0" : "1"}, {"last", std::to_string(count)}}};

        drawn_ = !single_ && n > 0 && p_.take == spec::Take::drawn;
        const Picture& target = at(n);
        format_ = file_->format(target, drawn_);
        pixel_ = image::kindBytes(image::rowKind(format_));
        width_ = drawn_ ? file_->width() : target.width;
        height_ = whole_ = drawn_ ? file_->height() : target.height;
        if (drawn_ && (!width_ || !height_))
            throw Fault{"badSize",
                        {{"width", std::to_string(width_)}, {"height", std::to_string(height_)}}};
        image::checkSize(width_, height_);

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
        for (size_t j = base_ ? first_ - 1 : first_; drawn_ && j < last_; ++j)
            if (frames[j].dispose == image::kDisposeUnknown) throw unknownRules(j);
        direct_ = file_->inOrder(target) &&
                  (!drawn_ || (first_ == last_ && !base_ && covers(target) &&
                               target.width == width_ && target.height == height_));
        for (size_t j = first_; j <= last_; ++j)
            if (reads(j)) {
                const Picture& f = picture(j);
                work_ += f.to - f.from;
                needed_ = std::max(needed_, file_->rowMemory(f) + uint64_t{f.width} * pixel_);
            }
        next_ = first_;
        if (!direct_) {
            const uint64_t size = uint64_t{height_} * width_ * pixel_;
            needed_ += size;
            if (size > SIZE_MAX / 2 || needed_ > ctx.memoryAvailable()) throw noMemory();
            board_.resize(static_cast<size_t>(size));
        } else if (needed_ > ctx.memoryAvailable()) {
            throw noMemory();
        }
        phase_ = base_ ? Phase::Base : Phase::Rows;
        if (!base_) nextFrame(ctx);
    }

    Fault unknownRules(size_t j) const {
        return {"frameRules",
                {{"frame", std::to_string(j + 1)},
                 {"offset", image::offsetText(file_->frames()[j].at)}}};
    }

    // Picture n as the parameter counts them
    const Picture& at(uint64_t n) const {
        const auto& frames = file_->frames();
        return n == 0 || frames.empty() ? *file_->still() : frames[static_cast<size_t>(n - 1)];
    }
    const Picture& picture(size_t j) const {
        return drawn_ ? file_->frames()[j] : at(static_cast<uint64_t>(p_.frame));
    }
    // The whole canvas is under it
    bool covers(const Picture& p) const {
        return !p.x && !p.y && p.width >= file_->width() && p.height >= file_->height();
    }
    // The only frame of a file, which is all of its canvas: a still picture. So is one of a file
    // that says no canvas
    bool alone(const Picture& p) const {
        return (covers(p) && p.width == file_->width() && p.height == file_->height()) ||
               !file_->width() || !file_->height();
    }
    // What frame j's disposal clears: its rectangle, or nothing. There's nothing before the first
    // frame to go back to
    bool clears(size_t j) const {
        const uint8_t d = file_->frames()[j].dispose;
        return d == image::kDisposeBackground || (j == 0 && d == image::kDisposePrevious);
    }
    bool emptyBefore(size_t j) const {
        return j == 0 || (covers(file_->frames()[j - 1]) && clears(j - 1));
    }
    // Whether the canvas can be drawn from frame j on, without the ones before it. One that covers
    // them all and is taken away again leaves them to the next
    bool startsAt(size_t j) const {
        const Picture& f = file_->frames()[j];
        return emptyBefore(j) ||
               (covers(f) && (f.blend == image::kBlendSource || file_->opaque(f)) &&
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

    // How much of a side of `n` from `at` on lies on a canvas's side of `all`
    static uint32_t seen(uint32_t at, uint32_t n, uint32_t all) {
        return at < all ? std::min(n, all - at) : 0;
    }

    void clear(size_t j) {
        const Picture& f = file_->frames()[j];
        const size_t row = size_t{width_} * pixel_;
        const uint32_t n = seen(f.x, f.width, width_), down = seen(f.y, f.height, height_);
        for (uint32_t y = 0; n && y < down; ++y)
            std::memset(&board_[(size_t{f.y} + y) * row + f.x * pixel_], 0, n * pixel_);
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
        readFrame(picture(next_));
    }

    void readFrame(const Picture& frame) {
        frame_ = &frame;
        rows_ = file_->rows(frame, drawn_);
        over_ = drawn_ && frame.blend == image::kBlendOver && !file_->opaque(frame);
    }

    uint64_t rows(OpContext& ctx, uint64_t bytes) {
        if (step_) {
            nextFrame(ctx);
            return 1;
        }
        if (direct_ && !sink_) sink_.emplace(ctx.store(), ctx.limits.outputBudget);
        const bool ended = rows_->step(bytes, *this);
        ctx.progress.set(read_ + rows_->at() - std::min(rows_->at(), frame_->from), work_);
        if (!ended) return bytes;
        const bool lastOne = next_ == last_;
        if (const auto& fault = rows_->fault()) {
            if (!p_.keepRows) throw *fault;
            if (!damage_) damage_ = *fault;
            // A fault after the frame's last row takes none of the canvas
            if (const uint32_t rows = rows_->wholeRows(); rows < frame_->height)
                whole_ = std::min(whole_, (drawn_ ? frame_->y : 0) + rows);
            top_ = rows_->firstRow();
            if (!whole_) throw *damage_;
        } else if (lastOne && !p_.keepRows && file_->damage()) {
            throw *file_->damage();
        }
        if (lastOne) {
            said_ = file_->said();
            rows_->say(said_);
            extra_ = rows_->extra();
        }
        rows_.reset();
        read_ += frame_->to - frame_->from;
        const uint64_t spent = uint64_t{frame_->height} * frame_->width * pixel_ + kFrameCost;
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

    void take(const image::Run& run) override {
        if (!direct_) return place(run);
        if (over_) clearHidden(run);
        (sink_ ? *sink_ : ctx_->out(spec::outputs::all)).write(run.pixels, run.count * pixel_);
    }

    // Under nothing, a pixel that doesn't show leaves nothing
    void clearHidden(const image::Run& run) const {
        const size_t px = pixel_, a = px / 4 * 3;
        uint8_t* p = run.pixels;
        for (uint32_t i = 0; i < run.count; ++i, p += px)
            if (!p[a] && (px == 4 || !p[a + 1])) std::memset(p, 0, px);
    }

    void place(const image::Run& run) {
        const size_t px = pixel_;
        const uint32_t top = drawn_ ? frame_->y : 0, left = drawn_ ? frame_->x : 0;
        const uint32_t x = left + run.x;
        if (top + run.y >= height_ || x >= width_) return;
        const uint32_t count = std::min(run.count, (width_ - x - 1) / run.step + 1);
        uint8_t* to = &board_[(size_t{top + run.y} * width_ + x) * px];
        const uint8_t* from = run.pixels;
        const size_t step = run.step * px;
        if (over_) {
            for (uint32_t i = 0; i < count; ++i, to += step, from += px)
                px == 4 ? over<uint8_t, uint32_t>(to, from) : over<uint16_t, uint64_t>(to, from);
        } else if (run.step == 1) {
            std::memcpy(to, from, count * px);
        } else {
            for (uint32_t i = 0; i < count; ++i, to += step, from += px) std::memcpy(to, from, px);
        }
    }

    // ---- all the frames
    // -----------------------------------------------------------------------------

    void planAll(OpContext& ctx) {
        const auto& frames = file_->frames();
        const auto& damage = file_->damage();
        // A frame the file ends in says more of where
        if (damage && !p_.keepRows &&
            std::none_of(frames.begin(), frames.end(),
                         [&](const Picture& f) { return file_->endsIn(f); }))
            throw *damage;
        drawn_ = p_.take == spec::Take::drawn;
        uint64_t size = 0;
        for (const Picture& f : frames) {
            const uint32_t width = drawn_ ? file_->width() : f.width;
            const uint32_t height = drawn_ ? file_->height() : f.height;
            image::checkSize(width, height);
            size += uint64_t{width} * height *
                        image::kindBytes(image::rowKind(file_->format(f, drawn_))) +
                    image::kTrailer;
        }
        if (const uint64_t room = ctx.store().roomForValue(); size > room)
            throw LimitError(spec::errors::allTooLarge, {{"count", std::to_string(frames.size())},
                                                         {"needed", byteCount(size)},
                                                         {"limit", byteCount(room)}});
        if (drawn_) {
            width_ = file_->width();
            height_ = whole_ = file_->height();
            if (!width_ || !height_)
                throw Fault{
                    "badSize",
                    {{"width", std::to_string(width_)}, {"height", std::to_string(height_)}}};
        }
        list_.emplace(ctx.store(), ctx.out(spec::outputs::all), ValueType::Image);
        ctx.progress.setFrames(0, frames.size());
        phase_ = Phase::Each;
    }

    // A part of a frame. A damaged one ends the list, when what's before the damage is kept
    uint64_t each(OpContext& ctx, uint64_t bytes) {
        try {
            if (phase_ == Phase::Each) return beginFrame(ctx);
            if (phase_ == Phase::EachRows) return frameRows(bytes);
        } catch (const Fault&) {
            if (!p_.keepRows || !next_) throw;
            endList(ctx);
            return 1;
        }
        ChunkSink& out = ctx.out(spec::outputs::all);
        if (!direct_ && !writeBoard(ctx, out, bytes)) return bytes;
        writePicture(out, frameInfo());
        list_->add(from_, out.written() - from_);
        ctx.progress.setFrames(++next_, file_->frames().size());
        if (next_ == file_->frames().size())
            endList(ctx);
        else
            phase_ = Phase::Each;
        return uint64_t{height_} * width_ * pixel_ + kFrameCost;
    }

    uint64_t beginFrame(OpContext& ctx) {
        const Picture& f = file_->frames()[next_];
        format_ = file_->format(f, drawn_);
        pixel_ = image::kindBytes(image::rowKind(format_));
        if (!drawn_) {
            width_ = f.width;
            height_ = whole_ = f.height;
        }
        direct_ = !drawn_ && file_->inOrder(f);
        const bool goesBack = drawn_ && next_ && f.dispose == image::kDisposePrevious;
        const uint64_t size = direct_ ? 0 : uint64_t{height_} * width_ * pixel_;
        needed_ = file_->rowMemory(f) + uint64_t{f.width} * pixel_ + (goesBack ? 2 : 1) * size;
        const uint64_t held = board_.size() + under_.size();
        if (size > SIZE_MAX / 2 || needed_ - std::min(needed_, held) > ctx.memoryAvailable())
            throw noMemory();
        if (drawn_ && next_) undo(next_ - 1);
        board_.resize(static_cast<size_t>(size));
        if (goesBack) under_ = board_;
        readFrame(f);
        from_ = ctx.out(spec::outputs::all).written();
        phase_ = Phase::EachRows;
        return kFrameCost;
    }

    // The canvas as frame j leaves it to the next
    void undo(size_t j) {
        const Picture& f = file_->frames()[j];
        if (f.dispose == image::kDisposeUnknown) throw unknownRules(j);
        if (clears(j))
            clear(j);
        else if (f.dispose == image::kDisposePrevious)
            board_.swap(under_);
    }

    uint64_t frameRows(uint64_t bytes) {
        if (!rows_->step(bytes, *this)) return bytes;
        if (const auto& fault = rows_->fault();
            fault && (!p_.keepRows || rows_->wholeRows() < frame_->height))
            throw Fault{*fault};
        if (next_ + 1 == file_->frames().size() && !p_.keepRows && file_->damage())
            throw Fault{*file_->damage()};
        said_ = file_->said();
        rows_->say(said_);
        extra_ = rows_->extra();
        rows_.reset();
        palette_ = file_->palette(*frame_);
        y_ = 0;
        phase_ = Phase::EachWrite;
        return uint64_t{frame_->height} * frame_->width * pixel_;
    }

    void endList(OpContext& ctx) {
        const size_t left = file_->frames().size() - next_;
        list_->setSkipped(left, left ? next_ + 1 : 0);
        list_->finish();
        ctx.progress.setFrames(file_->frames().size(), file_->frames().size());
        phase_ = Phase::Done;
    }

    // ---- the outputs
    // -------------------------------------------------------------------------------

    // Where a run that makes one picture writes it: All frames of a file that has one is a list of
    // it
    ChunkSink& pictureOut(OpContext& ctx) const {
        return ctx.out(all_ ? spec::outputs::all : spec::outputs::image);
    }

    void listOfOne(OpContext& ctx) const {
        if (!all_) return;
        ChunkSink& out = pictureOut(ctx);
        list::Builder list(ctx.store(), out, ValueType::Image);
        list.add(0, out.written());
        list.finish();
    }

    image::Info frameInfo() const {
        image::Info info;
        info.width = width_;
        info.height = whole_;
        info.format = format_;
        info.rowBytes = uint64_t{width_} * pixel_;
        info.leftOut = extra_ + said_.afterEnd;
        return info;
    }

    // What comes after a picture's pixels: its palette and what it is
    void writePicture(ChunkSink& out, image::Info info) const {
        if (info.format == image::PixelFormat::Index8) {
            info.palette = info.rowBytes * info.height;
            info.colours = static_cast<uint32_t>(palette_.size() / 4);
            out.write(palette_.data(), palette_.size());
        }
        trailer(out, info);
    }

    // True once all of the board is written
    bool writeBoard(OpContext& ctx, ChunkSink& out, uint64_t bytes) {
        constexpr size_t kPiece = 1 << 20;
        for (uint64_t done = 0; y_ < board_.size() && done < bytes;) {
            ctx.checkCancel();
            const size_t n = std::min({kPiece, board_.size() - y_,
                                       static_cast<size_t>(std::min<uint64_t>(bytes, kPiece))});
            out.write(board_.data() + y_, n);
            y_ += n;
            done += n;
        }
        return y_ == board_.size();
    }

    void finish(OpContext& ctx) {
        const size_t px = pixel_;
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
        const uint64_t from = direct_ ? 0 : uint64_t{top_} * width_ * px;
        if (made.size() > size) made = made.slice(from, from + size);

        palette_ = file_->palette(*frame_);
        const auto& palette = palette_;
        ChunkSink& out = pictureOut(ctx);
        out.appendShared(made);
        writePicture(out, frameInfo());
        listOfOne(ctx);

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
        if (single_ || !p_.frame)
            ctx.failOutput(spec::outputs::delay, InputError(spec::errors::noDelay));
        else
            writeDelay(ctx.out(spec::outputs::delay), *frame_);
        if (single_) {
            ctx.failOutput(spec::outputs::delays, InputError(spec::errors::noDelay));
        } else if (ctx.wants(spec::outputs::delays)) {
            ChunkSink& delays = ctx.out(spec::outputs::delays);
            list::Builder list(ctx.store(), delays, ValueType::Number);
            for (const Picture& f : file_->frames()) {
                const uint64_t start = delays.written();
                writeDelay(delays, f);
                list.add(start, delays.written() - start);
            }
            list.finish();
        }
        // A file that states none is as it's stored, Exif's 1
        writeNumber(ctx.out(spec::outputs::orientation),
                    static_cast<uint64_t>(std::max(1, said_.orientation)));
        write(ctx.out(spec::outputs::facts), factsText());
        phase_ = Phase::Done;
    }

    static void write(ChunkSink& out, const std::string& text) {
        out.write(reinterpret_cast<const uint8_t*>(text.data()), text.size());
    }

    static void trailer(ChunkSink& out, const image::Info& info) {
        uint8_t t[image::kTrailer];
        image::writeTrailer(t, info);
        out.write(t, sizeof t);
    }

    // In milliseconds. A second is 100 parts when the file says 0 of them
    static void writeDelay(ChunkSink& out, const Picture& f) {
        const uint64_t ms = uint64_t{f.delay} * 1000, of = f.delayOf ? f.delayOf : 100;
        if (ms % of == 0) return writeNumber(out, ms / of);
        const auto v = number::writeFloat(static_cast<double>(ms) / static_cast<double>(of));
        out.write(v.data(), v.size());
    }

    static void writeNumber(ChunkSink& out, uint64_t v) {
        std::vector<uint8_t> magnitude(8), bytes;
        for (size_t i = 0; i < 8; ++i) magnitude[i] = static_cast<uint8_t>(v >> (8 * i));
        number::writeInteger(std::move(magnitude), false, bytes);
        out.write(bytes.data(), bytes.size());
    }

    // What the node says under the picture, as JSON (features/image/decode-facts.ts reads it)
    std::string factsText() const {
        const auto& said = said_;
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
        auto flag = [&](const char* name) {
            key(name);
            s += "true";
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
        if (!palette_.empty()) put("colours", palette_.size() / 4);
        if (!single_ && frame_->ownPalette) flag("own");
        text("profile", said.profile);
        text("gamma", said.gamma);
        text("hdr", said.hdr);
        if (said.orientation) put("orientation", static_cast<uint64_t>(said.orientation));
        text("unused", said.unused);
        if (said.spare) put("spare", said.spare);
        if (said.skipped) put("skipped", said.skipped);
        if (said.pictures) put("pictures", said.pictures);
        if (said.coarse) flag("coarse");
        if (said.noEnd) flag("noEnd");
        if (said.emptyEnd) flag("emptyEnd");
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
    OpContext* ctx_ = nullptr; // this step's
    spec::Params p_{};
    std::unique_ptr<image::PictureFile> file_;
    std::unique_ptr<image::PictureRows> rows_;
    const Picture* frame_ = nullptr;
    image::PixelFormat format_{};
    size_t pixel_ = 0; // its bytes

    bool single_ = false, drawn_ = false, direct_ = false;
    bool all_ = false;  // this run makes All frames, and nothing else
    bool over_ = false; // the frame's pixels go over what's there
    bool step_ = false; // on to the next frame at the next step
    uint32_t width_ = 0, height_ = 0;
    uint32_t whole_ = 0, top_ = 0; // the rows that nothing damaged is in, and the topmost of them
    size_t first_ = 0, last_ = 0, next_ = 0;
    bool canvasBefore_ = false; // the board is what was there before the last frame
    uint64_t needed_ = 0;       // the memory that's taken at once
    uint64_t work_ = 0, read_ = 0, extra_ = 0;
    // The canvas a run before left; and what's under the last frame, when it's in the store
    std::optional<Rope> base_, before_;
    OpVector<uint8_t> board_, under_; // the canvas, and what it was before the frame on it
    std::optional<list::Builder> list_;
    uint64_t from_ = 0; // where the frame that's made begins in the list
    size_t y_ = 0;      // how much of the board is read or written
    std::optional<ChunkSink> sink_;
    std::optional<Fault> damage_;
    image::Said said_;
    std::vector<uint8_t> palette_;
    std::optional<image::svg::Drawing> drawing_; // an SVG's, and nothing of the above then
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_file_decode, DecodeImage)

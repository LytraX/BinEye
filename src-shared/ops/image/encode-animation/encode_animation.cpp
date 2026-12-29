// Encode animation: a list of pictures as one file that moves (image/animation.h), about a row a
// piece. What the pictures have in common is looked at first: their size, and how their pixels lie.
#include "../rows.h"
#include "bm_ops_gen.h"
#include "core/numeric.h"
#include "engine/list.h"
#include "engine/op.h"
#include "image/animation.h"

#include <cmath>
#include <memory>
#include <new>
#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_animation_encode;
using image::AnimationKind;

class EncodeAnimation : public picture::PiecesOp {
public:
    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx_ = &ctx;
        try {
            return PiecesOp::step(ctx, bytes);
        } catch (const image::Fault& f) {
            std::vector<ErrorValue> values;
            for (const auto& [name, value] : f.values) values.push_back({name, value});
            throw InputError(ErrorId{f.id, false}, std::move(values));
        } catch (const std::bad_alloc&) {
            throw LimitError(spec::errors::memory);
        }
    }

private:
    bool begin(OpContext& ctx) override {
        const spec::Params p = spec::readParams(ctx.params);
        kind_ = kindOf(p.format);
        reduce_ = p.colours == spec::Colours::reduce;
        pictures_.emplace(ctx.input().rope());
        const uint64_t count = pictures_->count();
        if (!count) throw InputError(spec::errors::noPictures);
        readDelays(p.delay);
        source_.count = count;
        source_.picture = [this](uint64_t i) { return pictures_->itemRope(i); };
        source_.delay = [this](uint64_t i) { return delays_[delays_.size() > 1 ? i : 0]; };
        source_.plays = static_cast<uint32_t>(p.plays);
        source_.tick = [this] { ctx_->checkCancel(); };
        source_.memory = [this] { return ctx_->memoryAvailable(); };
        source_.longPiece = [this] { ctx_->progress.announceLong(); };
        ctx.progress.setFrames(0, count);
        return true;
    }

    uint64_t piece(OpContext& ctx) override {
        if (looked_ < pictures_->count()) {
            survey_.add(looked_, image::RowReader(pictures_->itemRope(looked_)));
            if (++looked_ == pictures_->count()) beginWriter(ctx);
            return 256;
        }
        const uint64_t done = writer_->piece();
        ctx.progress.setFrames(writer_->progress(), source_.count);
        ended_ = writer_->done();
        return done;
    }

    void end(OpContext& ctx) override {
        double ms = 0;
        for (uint64_t i = 0; i < source_.count; ++i) ms += source_.delay(i);
        // What the node says of the file (features/image/animation-note.tsx reads it)
        std::string s = "{\"frames\":" + std::to_string(source_.count) +
                        ",\"width\":" + std::to_string(survey_.width()) +
                        ",\"height\":" + std::to_string(survey_.height()) +
                        ",\"ms\":" + std::to_string(std::llround(ms));
        if (writer_->rounded()) s += ",\"rounded\":true";
        s += "}";
        ctx.out(spec::outputs::facts).write(reinterpret_cast<const uint8_t*>(s.data()), s.size());
    }

    void beginWriter(OpContext& ctx) {
        const uint32_t most = image::mostSide(kind_);
        if (survey_.width() > most || survey_.height() > most)
            throw InputError(spec::errors::side, {{"width", std::to_string(survey_.width())},
                                                  {"height", std::to_string(survey_.height())},
                                                  {"format", name()},
                                                  {"max", std::to_string(most)}});
        ChunkSink& out = ctx.out(spec::outputs::out);
        switch (kind_) {
        case AnimationKind::Gif:
            writer_ = image::writeGif(source_, survey_, out, reduce_);
            break;
        case AnimationKind::Webp:
            writer_ = image::writeWebp(source_, survey_, ctx.store(), out);
            break;
        case AnimationKind::Apng:
            writer_ = image::writeApng(source_, survey_, ctx.store(), out);
        }
    }

    static AnimationKind kindOf(spec::Format f) {
        switch (f) {
        case spec::Format::gif:
            return AnimationKind::Gif;
        case spec::Format::webp:
            return AnimationKind::Webp;
        case spec::Format::apng:
            break;
        }
        return AnimationKind::Apng;
    }
    const char* name() const {
        switch (kind_) {
        case AnimationKind::Apng:
            return "APNG";
        case AnimationKind::Gif:
            return "GIF";
        case AnimationKind::Webp:
            break;
        }
        return "WebP";
    }

    // One delay for every picture, or a list with one for each
    void readDelays(const std::string& typed) {
        const Rope* wired = ctx_->params.wiredList("delay");
        if (!wired) {
            const number::TextResult r = number::fromText(typed, number::Options{});
            if (!r.why.empty())
                throw InputError(spec::errors::delayNotNumber,
                                 {{"text", number::quoteForMessage(typed)}});
            delays_.push_back(delay(r.value, std::nullopt));
            return;
        }
        const list::Reader given(*wired);
        if (given.count() && given.itemType() != ValueType::Number)
            throw InputError(spec::errors::delayType, {{"type", valueTypeName(given.itemType())}});
        if (given.count() != pictures_->count())
            throw InputError(spec::errors::delayCount,
                             {{"pictures", std::to_string(pictures_->count())},
                              {"delays", std::to_string(given.count())}});
        for (uint64_t i = 0; i < given.count(); ++i) {
            if (!(i & 0xFFF)) ctx_->checkCancel();
            delays_.push_back(delay(given.itemBytes(i), i));
        }
    }

    double delay(const std::vector<uint8_t>& value, std::optional<uint64_t> item) const {
        numeric::Num n;
        unsigned kind = 0;
        if (*numeric::read(value.data(), value.size(), n, kind))
            throw InputError(engine_errors::numberInvalid);
        const double ms = numeric::asDouble(numeric::toFloat(n));
        const double most = image::mostDelay(kind_);
        if (ms >= 0 && ms <= most) return ms;
        std::vector<ErrorValue> values{{"value", number::text(value)}};
        if (item) values.push_back({"picture", std::to_string(*item + 1)});
        if (!(ms >= 0))
            throw InputError(item ? spec::errors::delayBelowOf : spec::errors::delayBelow,
                             std::move(values));
        values.push_back({"format", name()});
        values.push_back({"max", std::to_string(std::llround(most))});
        throw InputError(item ? spec::errors::delayLongOf : spec::errors::delayLong,
                         std::move(values));
    }

    OpContext* ctx_ = nullptr; // this step's
    AnimationKind kind_ = AnimationKind::Apng;
    bool reduce_ = false;
    std::optional<list::Reader> pictures_;
    OpVector<double> delays_; // in milliseconds
    image::Survey survey_;
    uint64_t looked_ = 0;
    image::AnimationSource source_;
    std::unique_ptr<image::AnimationWriter> writer_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_animation_encode, EncodeAnimation)

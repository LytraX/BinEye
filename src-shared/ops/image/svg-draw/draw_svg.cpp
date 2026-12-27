// Draw SVG: the drawing in an SVG file as pixels (image/svg.h)
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/pixels.h"
#include "image/svg.h"

#include <cstring>
#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_svg_draw;

class DrawSvg final : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx_ = &ctx;
        try {
            if (!drawing_) start(ctx);
            ChunkSink& out = ctx.out(spec::outputs::image);
            if (!drawing_->step(bytes, out)) {
                ctx.progress.set(drawing_->done(), drawing_->total());
                return false;
            }
            finish(ctx, out);
            return true;
        } catch (const image::Fault& f) {
            std::vector<ErrorValue> values;
            for (const auto& [name, value] : f.values) values.push_back({name, value});
            const ErrorId id{f.id, false};
            for (const ErrorId& limit :
                 {spec::errors::tooLarge, spec::errors::tooDeep, spec::errors::tooMuch})
                if (!std::strcmp(f.id, limit.name)) throw LimitError(id, std::move(values));
            throw InputError(id, std::move(values));
        } catch (const std::bad_alloc&) {
            throw LimitError(spec::errors::memory);
        }
    }

private:
    void start(OpContext& ctx) {
        const auto p = spec::readParams(ctx.params);
        image::svg::Options o;
        o.size = static_cast<uint32_t>(p.size);
        if (p.on == spec::On::black) o.ground = {0, 0, 0, 255};
        if (p.on == spec::On::nothing) o.ground = {0, 0, 0, 0};
        drawing_.emplace(ctx.input().rope(), ctx.store(), o, [this] { ctx_->checkCancel(); });
    }

    void finish(OpContext& ctx, ChunkSink& out) {
        image::Info info;
        info.width = drawing_->width();
        info.height = drawing_->height();
        info.rowBytes = uint64_t{info.width} * 4;
        uint8_t t[image::kTrailer];
        image::writeTrailer(t, info);
        out.write(t, sizeof t);
        const std::string facts = "{\"svg\":{" + drawing_->facts() + "}}";
        ctx.out(spec::outputs::facts)
            .write(reinterpret_cast<const uint8_t*>(facts.data()), facts.size());
    }

    OpContext* ctx_ = nullptr; // this step's
    std::optional<image::svg::Drawing> drawing_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_svg_draw, DrawSvg)

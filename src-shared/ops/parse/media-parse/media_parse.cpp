// Parse media (task 145; ENGINE.md, "Parse media"): an image file's structure and metadata into a
// record, its format's word, and its embedded pictures as ranges of the input. bineye/media/
// reads the formats (media.h says the rules); this op picks the format (Detect, or the one chosen,
// checked against Detect's signatures) and words the failures.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"
#include "media/media.h"

#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_media_parse;

media::Format chosen(spec::Format f) {
    using F = spec::Format;
    switch (f) {
    case F::jpeg:
        return media::Format::Jpeg;
    case F::png:
        return media::Format::Png;
    case F::gif:
        return media::Format::Gif;
    case F::webp:
        return media::Format::Webp;
    case F::tiff:
        return media::Format::Tiff;
    case F::bmp:
        return media::Format::Bmp;
    case F::heif:
    default:
        return media::Format::Heif;
    }
}

[[noreturn]] void throwMedia(const media::MediaError& e) {
    std::vector<ErrorValue> v;
    for (auto& [k, x] : e.values) v.push_back({k, x});
    static const ErrorId* const ids[] = {&spec::errors::tiffShort, &spec::errors::tiffHeader,
                                         &spec::errors::pngIhdr,   &spec::errors::pngIhdrFirst,
                                         &spec::errors::gifShort,  &spec::errors::webpShort,
                                         &spec::errors::bmpShort,  &spec::errors::heifFtyp};
    for (const ErrorId* id : ids)
        if (e.why == id->name) throw InputError(*id, v);
    throw InputError(spec::errors::heifFtyp, v);
}

class ParseMedia : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const Value& in = ctx.input(spec::inputs::in);
        auto p = spec::readParams(ctx.params);
        if (in.size() == 0) throw InputError(spec::errors::empty);
        media::Detected d = media::detect(in.rope());
        media::Format f;
        if (p.format == spec::Format::detect) {
            if (!d.found)
                throw InputError(spec::errors::detectNone, {{"head", media::headHex(in.rope())}});
            f = d.format;
        } else {
            f = chosen(p.format);
            if (!d.found)
                throw InputError(spec::errors::notFormat, {{"format", media::formatTitle(f)},
                                                           {"head", media::headHex(in.rope())}});
            if (d.format != f)
                throw InputError(spec::errors::notFormatIs,
                                 {{"format", media::formatTitle(f)}, {"seen", d.word}});
        }
        media::Options o;
        o.maxEntries = static_cast<uint64_t>(p.maxEntries);
        o.checkCancel = [&ctx]() { ctx.checkCancel(); };
        media::Result r;
        try {
            r = media::parse(f, in.rope(), ctx.store(), ctx.limits.outputBudget,
                             ctx.out(spec::outputs::media), o);
        } catch (const media::MediaError& e) {
            throwMedia(e);
        } catch (const media::LimitReached& e) {
            throw LimitError(spec::errors::limitEntries, {{"limit", std::to_string(e.limit)}});
        }
        ctx.out(spec::outputs::formatName)
            .write(reinterpret_cast<const uint8_t*>(r.format.data()), r.format.size());
        // The pictures: ranges of the input, its bytes shared (no copy)
        ChunkSink& pics = ctx.out(spec::outputs::pictures);
        pics.appendShared(in.rope());
        list::Builder b(ctx.store(), pics, ValueType::Bytes, list::kSource);
        for (auto& pic : r.pictures) b.add(pic.offset, pic.size);
        b.finish();
        touched_ = r.touched;
    }

    // The bytes read of the input, for the bench and the tests (ENGINE.md: kilobytes, not the file)
    uint64_t touched_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_media_parse, ParseMedia)

// Parse media (task 145; ENGINE.md, "Parse media"): an image file's structure and metadata into a
// record, its format's word, and its embedded pictures as ranges of the input. bineye/media/
// reads the formats (media.h says the rules); this op picks the format (Detect, or the one chosen,
// checked against Detect's signatures) and words the failures.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"
#include "media/media.h"
#include "text/encodings.h"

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
    case F::mp3:
        return media::Format::Mp3;
    case F::flac:
        return media::Format::Flac;
    case F::ogg:
        return media::Format::Ogg;
    case F::wav:
        return media::Format::Wav;
    case F::aiff:
        return media::Format::Aiff;
    case F::m4a:
        return media::Format::M4a;
    case F::mp4:
    case F::mov:
    case F::threegp:
        return media::Format::Mp4;
    case F::mkv:
    case F::webm:
        return media::Format::Matroska;
    case F::avi:
        return media::Format::Avi;
    case F::flv:
        return media::Format::Flv;
    case F::heif:
    default:
        return media::Format::Heif;
    }
}

[[noreturn]] void throwMedia(const media::MediaError& e) {
    std::vector<ErrorValue> v;
    for (auto& [k, x] : e.values) v.push_back({k, x});
    static const ErrorId* const ids[] = {&spec::errors::tiffShort,      &spec::errors::tiffHeader,
                                         &spec::errors::pngIhdr,        &spec::errors::pngIhdrFirst,
                                         &spec::errors::gifShort,       &spec::errors::webpShort,
                                         &spec::errors::bmpShort,       &spec::errors::heifFtyp,
                                         &spec::errors::flacStreamInfo, &spec::errors::oggPage};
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
            // M4A and the movies are one family (task 158): either reads the other
            auto movie = [](media::Format x) {
                return x == media::Format::M4a || x == media::Format::Mp4;
            };
            if (d.format != f && !(movie(d.format) && movie(f)))
                throw InputError(spec::errors::notFormatIs,
                                 {{"format", media::formatTitle(f)}, {"seen", d.word}});
        }
        media::Options o;
        o.maxEntries = static_cast<uint64_t>(p.maxEntries);
        o.checkCancel = [&ctx]() { ctx.checkCancel(); };
        // Task 159: the Text encoding for the specifications' ISO-8859-1 and ASCII text
        if (p.textEncoding != "spec") o.textEncoding = text::findEncoding(p.textEncoding);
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
        // The pictures: ranges of the input, its bytes shared (no copy). A picture the file stores
        // encoded (task 157: unsynchronised, compressed, base64, over Ogg pages) is its decoded
        // bytes, written after the input's: then the list isn't the input's ranges alone, so it
        // isn't marked kSource
        ChunkSink& pics = ctx.out(spec::outputs::pictures);
        pics.appendShared(in.rope());
        bool decoded = false;
        for (auto& pic : r.pictures) decoded = decoded || pic.decoded;
        list::Builder b(ctx.store(), pics, ValueType::Bytes, decoded ? 0 : list::kSource);
        uint64_t at = in.size();
        for (auto& pic : r.pictures) {
            if (!pic.decoded) {
                b.add(pic.offset, pic.size);
                continue;
            }
            pics.write(reinterpret_cast<const uint8_t*>(pic.bytes.data()), pic.bytes.size());
            b.add(at, pic.bytes.size());
            at += pic.bytes.size();
        }
        b.finish();
        touched_ = r.touched;
    }

    // The bytes read of the input, for the bench and the tests (ENGINE.md: kilobytes, not the file)
    uint64_t touched_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_media_parse, ParseMedia)

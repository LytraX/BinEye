// Archive format (task 141 fix 1; ENGINE.md, "Archives", Detect): the internal op behind List
// archive's and Extract file's note on Detect ("tar (ustar)"), added by the page beside the node on
// the same input, as Decode text's Detect encoding is. It runs archive::detect, the ops' own rule:
// the signatures alone, the first 512 bytes and the end record. Its text: zip, tar-ustar, tar-gnu;
// and (task 147) 7z, rar4, rar5, from their signatures at 0.
#include "bm_ops_gen.h"
#include "compress/archive.h"
#include "engine/op.h"

#include <cstring>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::compress_archive_detect;
namespace ar = bineye::compress::archive;

class ArchiveDetect : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const Value& in = ctx.input(spec::inputs::in);
        ar::Detected d;
        try {
            d = ar::detect(in.rope());
        } catch (const ar::ArchiveError& x) {
            std::vector<ErrorValue> v;
            bool other = false;
            for (auto& [k, s] : x.failure.values) {
                v.push_back({k, s});
                other = other || k == "other";
            }
            switch (x.failure.why) {
            case ar::Why::Empty:
                throw InputError(spec::errors::empty);
            case ar::Why::DetectBoth:
                throw InputError(spec::errors::detectBoth, v);
            case ar::Why::NoEnd:
                throw InputError(spec::errors::noEnd);
            case ar::Why::DetectTwo:
                throw InputError(spec::errors::detectTwo, v);
            case ar::Why::RarOld:
                throw InputError(spec::errors::rarOld);
            default:
                throw InputError(other ? spec::errors::detectNoneIs : spec::errors::detectNone, v);
            }
        }
        std::string word;
        switch (d.format) {
        case ar::Format::Zip:
            word = "zip";
            break;
        case ar::Format::Tar:
            word = std::strcmp(d.kind, "GNU") == 0 ? "tar-gnu" : "tar-ustar";
            break;
        case ar::Format::SevenZip:
            word = "7z";
            break;
        case ar::Format::Rar:
            word = std::strcmp(d.kind, "RAR5") == 0 ? "rar5" : "rar4";
            break;
        }
        ctx.out(spec::outputs::out)
            .write(reinterpret_cast<const uint8_t*>(word.data()), word.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(compress_archive_detect, ArchiveDetect)

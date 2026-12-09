// Read PQ key (ENGINE.md, "Read PQ key"): an ML-KEM key or ciphertext, or an ML-DSA key or
// signature, read into a Fields record (record/fields.h) of its parts with FIPS 203's and 204's
// names, each a range of the input. The parts are the format descriptions' (src-shared/formats/
// ml-kem-*.bmf, ml-dsa-*.bmf), run by the format interpreter (format/interp.h). The parameter set
// is found from the input's size, and a size that fits none of the kind's is refused in words with
// the sizes that would fit.
#include "bm_ops_gen.h"
#include "engine/format_descriptions.h"
#include "engine/op.h"
#include "format/interp.h"
#include "record/fields.h"

#include <array>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pq_key_read;

// A kind: its description and its sizes, one per parameter set (FIPS 203 8, Table 3; FIPS 204 4,
// Table 2), smallest set first
struct KindInfo {
    const char* description;
    std::array<uint64_t, 3> sizes;
    const ErrorId& wrongSize;
};

const KindInfo& kindOf(spec::Kind k) {
    static const KindInfo kinds[] = {
        {"ml-kem-ek", {800, 1184, 1568}, spec::errors::ekSize},
        {"ml-kem-dk", {1632, 2400, 3168}, spec::errors::dkSize},
        {"ml-kem-ct", {768, 1088, 1568}, spec::errors::ctSize},
        {"ml-dsa-pk", {1312, 1952, 2592}, spec::errors::pkSize},
        {"ml-dsa-sk", {2560, 4032, 4896}, spec::errors::skSize},
        {"ml-dsa-sig", {2420, 3309, 4627}, spec::errors::sigSize},
    };
    return kinds[static_cast<int>(k)];
}

void cancelCheck(void* ctx) {
    static_cast<OpContext*>(ctx)->checkCancel();
}

class ReadPqKey : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const Value& in = ctx.input(spec::inputs::in);
        const KindInfo& kind = kindOf(p.kind);
        uint64_t size = in.rope().size();
        bool fits = false;
        for (uint64_t s : kind.sizes) fits = fits || s == size;
        if (!fits) {
            throw InputError(kind.wrongSize, {{"small", format::grouped(kind.sizes[0])},
                                              {"middle", format::grouped(kind.sizes[1])},
                                              {"large", format::grouped(kind.sizes[2])},
                                              {"got", format::grouped(size)}});
        }
        auto desc = formatDescription(kind.description);
        if (!desc) throw std::logic_error(std::string("no description ") + kind.description);
        format::Limits lim;
        lim.check = cancelCheck;
        lim.checkArg = &ctx;
        format::ParseResult r = format::parse(*desc, in.rope(), lim);
        // A size that fits reads whole: the descriptions' requirements are the sizes checked here
        if (r.stop != format::Stop::None) throw std::logic_error(r.message);
        record::writeFieldsRecord(r.tree, ctx.store(), in.rope(), ctx.limits.outputBudget,
                                  ctx.out(spec::outputs::fields));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(pq_key_read, ReadPqKey)

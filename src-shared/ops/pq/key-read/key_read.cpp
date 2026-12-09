// Read PQ key (ENGINE.md, "Read PQ key"): an ML-KEM key or ciphertext, or an ML-DSA key or
// signature, read into a Fields record (record/fields.h) of its parts with FIPS 203's and 204's
// names, each a range of the input. The parts are the format descriptions' (src-shared/formats/
// ml-kem-*.bmf, ml-dsa-*.bmf), run by the format interpreter (format/interp.h). The parameter set
// is found from the input's size, and a size that fits none of the kind's is refused in words with
// the sizes that would fit, and the other kinds that size is, if any.
#include "bm_ops_gen.h"
#include "engine/format_descriptions.h"
#include "engine/op.h"
#include "format/interp.h"
#include "record/fields.h"

#include <array>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::pq_key_read;

// A kind: its description and its sizes, one per parameter set (FIPS 203 8, Table 3; FIPS 204 4,
// Table 2), smallest set first
struct KindInfo {
    const char* description;
    std::array<uint64_t, 3> sizes;
    const ErrorId& wrongSize;
    // The same, naming the kinds the size fits (`fits`)
    const ErrorId& wrongSizeFits;
    // In words: the family (its sets' names) and the thing, and the sets' numbers
    const char* family;
    const char* noun;
    std::array<const char*, 3> sets;
};

constexpr int kKinds = 6;

const KindInfo& kindAt(int i) {
    static const KindInfo kinds[kKinds] = {
        {"ml-kem-ek",
         {800, 1184, 1568},
         spec::errors::ekSize,
         spec::errors::ekSizeFits,
         "ML-KEM",
         "encapsulation key",
         {"512", "768", "1024"}},
        {"ml-kem-dk",
         {1632, 2400, 3168},
         spec::errors::dkSize,
         spec::errors::dkSizeFits,
         "ML-KEM",
         "decapsulation key",
         {"512", "768", "1024"}},
        {"ml-kem-ct",
         {768, 1088, 1568},
         spec::errors::ctSize,
         spec::errors::ctSizeFits,
         "ML-KEM",
         "ciphertext",
         {"512", "768", "1024"}},
        {"ml-dsa-pk",
         {1312, 1952, 2592},
         spec::errors::pkSize,
         spec::errors::pkSizeFits,
         "ML-DSA",
         "public key",
         {"44", "65", "87"}},
        {"ml-dsa-sk",
         {2560, 4032, 4896},
         spec::errors::skSize,
         spec::errors::skSizeFits,
         "ML-DSA",
         "private key",
         {"44", "65", "87"}},
        {"ml-dsa-sig",
         {2420, 3309, 4627},
         spec::errors::sigSize,
         spec::errors::sigSizeFits,
         "ML-DSA",
         "signature",
         {"44", "65", "87"}},
    };
    return kinds[i];
}

const KindInfo& kindOf(spec::Kind k) {
    return kindAt(static_cast<int>(k));
}

// The kinds a size fits, in words ("an ML-KEM-768 decapsulation key"; two joined by "or": only
// 1,568 bytes repeats, an ML-KEM-1024 encapsulation key and ciphertext); empty when none does
std::string fitsOf(uint64_t size) {
    std::string out;
    for (int i = 0; i < kKinds; ++i) {
        const KindInfo& k = kindAt(i);
        for (size_t j = 0; j < k.sizes.size(); ++j) {
            if (k.sizes[j] != size) continue;
            if (!out.empty()) out += " or ";
            out += std::string("an ") + k.family + "-" + k.sets[j] + " " + k.noun;
        }
    }
    return out;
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
            std::vector<ErrorValue> values = {{"small", format::grouped(kind.sizes[0])},
                                              {"middle", format::grouped(kind.sizes[1])},
                                              {"large", format::grouped(kind.sizes[2])},
                                              {"got", format::grouped(size)}};
            std::string others = fitsOf(size);
            if (others.empty()) throw InputError(kind.wrongSize, values);
            values.push_back({"fits", others});
            throw InputError(kind.wrongSizeFits, values);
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

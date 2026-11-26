// xxHash (task 149): the library the engine already links for the chunk store (vcpkg's xxhash,
// BSD-2-Clause), XXH32, XXH64, XXH3-64 and XXH3-128, by its own streaming state API, so a large
// value is hashed in the evaluator's slices and never held. The digest is xxHash's canonical form
// (XXH*_canonicalFromHash: big-endian, XXH128's high half first), what xxhsum prints.
//
// The seed is a text parameter shown by the number control (it reaches 2^64 - 1, past what a JSON
// number holds exactly), read by the one number reader, so a typed 0x… and a wired number are read
// alike. It must be a whole number from 0 to the variant's largest (2^32 - 1 for XXH32, 2^64 - 1
// for the others): anything else is the node's error in words, never cut.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "core/numeric.h"
#include "core/wide.h"
#include "engine/op.h"

#include <xxhash.h>

#include <cstdint>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_xxhash_digest;

const char* nameOf(spec::Variant v) {
    switch (v) {
    case spec::Variant::xxh32:
        return "XXH32";
    case spec::Variant::xxh64:
        return "XXH64";
    case spec::Variant::xxh3v64:
        return "XXH3-64";
    case spec::Variant::xxh3v128:
        return "XXH3-128";
    }
    return "XXH64";
}

uint64_t readSeed(const std::string& text, spec::Variant v) {
    number::TextResult r = number::fromText(text, number::Options{});
    if (!r.why.empty())
        throw InputError(spec::errors::seedNotNumber, {{"text", number::quoteForMessage(text)}});
    numeric::Num n;
    unsigned kind = 0;
    numeric::read(r.value.data(), r.value.size(), n, kind);
    if (n.kind != number::Kind::Integer)
        throw InputError(spec::errors::seedFloat, {{"value", number::text(r.value)}});
    const bool narrow = v == spec::Variant::xxh32;
    if (!wide::fits(n.i, narrow ? 32 : 64, false))
        throw InputError(spec::errors::seedRange,
                         {{"value", wide::toDecimal(n.i)},
                          {"variant", nameOf(v)},
                          {"max", narrow ? "4294967295 (0xFFFFFFFF)"
                                         : "18446744073709551615 (0xFFFFFFFFFFFFFFFF)"}});
    uint8_t le[8];
    wide::toPattern(n.i, 64, le);
    uint64_t seed = 0;
    for (int i = 7; i >= 0; --i) seed = seed << 8 | le[i];
    return seed;
}

class XxHash : public StreamingOp {
public:
    ~XxHash() override { release(); }

    void begin(OpContext& ctx) override {
        release();
        auto p = spec::readParams(ctx.params);
        v_ = p.variant;
        uint64_t seed = readSeed(p.seed, v_);
        switch (v_) {
        case spec::Variant::xxh32:
            s32_ = XXH32_createState();
            XXH32_reset(s32_, static_cast<XXH32_hash_t>(seed));
            break;
        case spec::Variant::xxh64:
            s64_ = XXH64_createState();
            XXH64_reset(s64_, seed);
            break;
        case spec::Variant::xxh3v64:
            s3_ = XXH3_createState();
            XXH3_64bits_reset_withSeed(s3_, seed);
            break;
        case spec::Variant::xxh3v128:
            s3_ = XXH3_createState();
            XXH3_128bits_reset_withSeed(s3_, seed);
            break;
        }
        if (!s32_ && !s64_ && !s3_) throw std::bad_alloc();
    }

    void push(OpContext&, ByteSpan piece) override {
        switch (v_) {
        case spec::Variant::xxh32:
            XXH32_update(s32_, piece.data, piece.size);
            break;
        case spec::Variant::xxh64:
            XXH64_update(s64_, piece.data, piece.size);
            break;
        case spec::Variant::xxh3v64:
            XXH3_64bits_update(s3_, piece.data, piece.size);
            break;
        case spec::Variant::xxh3v128:
            XXH3_128bits_update(s3_, piece.data, piece.size);
            break;
        }
    }

    void end(OpContext& ctx) override {
        auto& out = ctx.out(spec::outputs::out);
        switch (v_) {
        case spec::Variant::xxh32: {
            XXH32_canonical_t c;
            XXH32_canonicalFromHash(&c, XXH32_digest(s32_));
            out.write(c.digest, sizeof c.digest);
            break;
        }
        case spec::Variant::xxh64: {
            XXH64_canonical_t c;
            XXH64_canonicalFromHash(&c, XXH64_digest(s64_));
            out.write(c.digest, sizeof c.digest);
            break;
        }
        case spec::Variant::xxh3v64: {
            XXH64_canonical_t c;
            XXH64_canonicalFromHash(&c, XXH3_64bits_digest(s3_));
            out.write(c.digest, sizeof c.digest);
            break;
        }
        case spec::Variant::xxh3v128: {
            XXH128_canonical_t c;
            XXH128_canonicalFromHash(&c, XXH3_128bits_digest(s3_));
            out.write(c.digest, sizeof c.digest);
            break;
        }
        }
        release();
    }

private:
    void release() {
        if (s32_) XXH32_freeState(s32_);
        if (s64_) XXH64_freeState(s64_);
        if (s3_) XXH3_freeState(s3_);
        s32_ = nullptr;
        s64_ = nullptr;
        s3_ = nullptr;
    }

    spec::Variant v_ = spec::Variant::xxh64;
    XXH32_state_t* s32_ = nullptr;
    XXH64_state_t* s64_ = nullptr;
    XXH3_state_t* s3_ = nullptr;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_xxhash_digest, XxHash)

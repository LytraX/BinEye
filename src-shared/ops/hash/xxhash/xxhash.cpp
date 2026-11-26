// xxHash (task 149): the library the engine already links for the chunk store (vcpkg's xxhash,
// BSD-2-Clause), XXH32, XXH64, XXH3-64 and XXH3-128, by its own streaming state API, so a large
// value is hashed in the evaluator's slices and never held. The digest is xxHash's canonical form
// (XXH*_canonicalFromHash: big-endian, XXH128's high half first), what xxhsum prints.
//
// The seed is an int from 0 to 2^64 - 1 (task 150: the engine's uint64 range, a value past 2^53
// written as a string by the page, as documents write integers), so the engine refuses anything
// else in words, typed or wired. XXH32 takes 0 to 2^32 - 1: a larger seed is the node's error,
// never cut.
#include "bm_ops_gen.h"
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

uint64_t checkSeed(uint64_t seed, spec::Variant v) {
    if (v == spec::Variant::xxh32 && seed > UINT32_MAX)
        throw InputError(spec::errors::seedRange, {{"value", std::to_string(seed)},
                                                   {"variant", nameOf(v)},
                                                   {"max", "4294967295 (0xFFFFFFFF)"}});
    return seed;
}

class XxHash : public StreamingOp {
public:
    ~XxHash() override { release(); }

    void begin(OpContext& ctx) override {
        release();
        auto p = spec::readParams(ctx.params);
        v_ = p.variant;
        uint64_t seed = checkSeed(p.seed, v_);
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

// MurmurHash3 (task 149): written here from Austin Appleby's reference (hash/murmur3.h), x86_32,
// x86_128 and x64_128, with a 32-bit seed. Streaming: only the part of a block a piece ends in is
// kept between pieces; the tail and the length are mixed in when the input ends. The digest is the
// bytes the reference writes to its output buffer (little-endian words).
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "hash/murmur3.h"

#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_murmur3_digest;

hash::Murmur3::Variant variantOf(spec::Variant v) {
    switch (v) {
    case spec::Variant::x86v32:
        return hash::Murmur3::Variant::X86_32;
    case spec::Variant::x86v128:
        return hash::Murmur3::Variant::X86_128;
    case spec::Variant::x64v128:
        return hash::Murmur3::Variant::X64_128;
    }
    return hash::Murmur3::Variant::X86_32;
}

class Murmur3 : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        h_.emplace(variantOf(p.variant), static_cast<uint32_t>(p.seed));
    }
    void push(OpContext&, ByteSpan piece) override { h_->update(piece.data, piece.size); }
    void end(OpContext& ctx) override {
        uint8_t out[16];
        h_->final(out);
        ctx.out(spec::outputs::out).write(out, h_->size());
    }

private:
    std::optional<hash::Murmur3> h_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_murmur3_digest, Murmur3)

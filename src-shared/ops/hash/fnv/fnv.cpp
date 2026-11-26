// FNV-1 and FNV-1a, 32 and 64 bits (task 149): written here from Fowler, Noll and Vo's description
// (hash/fnv.h). One byte at a time, so streaming is the state alone. The digest is big-endian, as
// the authors write their test values.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "hash/fnv.h"

#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_fnv_digest;

hash::Fnv::Variant variantOf(spec::Variant v) {
    switch (v) {
    case spec::Variant::fnv1v32:
        return hash::Fnv::Variant::Fnv1_32;
    case spec::Variant::fnv1av32:
        return hash::Fnv::Variant::Fnv1a_32;
    case spec::Variant::fnv1v64:
        return hash::Fnv::Variant::Fnv1_64;
    case spec::Variant::fnv1av64:
        return hash::Fnv::Variant::Fnv1a_64;
    }
    return hash::Fnv::Variant::Fnv1a_32;
}

class Fnv : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        h_.emplace(variantOf(spec::readParams(ctx.params).variant));
    }
    void push(OpContext&, ByteSpan piece) override { h_->update(piece.data, piece.size); }
    void end(OpContext& ctx) override {
        uint8_t out[8];
        h_->final(out);
        ctx.out(spec::outputs::out).write(out, h_->size());
    }

private:
    std::optional<hash::Fnv> h_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_fnv_digest, Fnv)

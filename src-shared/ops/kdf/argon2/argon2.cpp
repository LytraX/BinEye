// Argon2 (RFC 9106): the tag, and the text password stores keep. In steps, so a long run shows its
// progress and can be cancelled (ENGINE.md, "Slices"). Its memory is checked against the run's
// budget before it starts, never clamped.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "../argon2.h"

#include <string>
#include <utility>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::kdf_argon2_derive;

class Argon2 : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }
    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!run_.started()) {
            auto p = spec::readParams(ctx.params);
            settings_.type = p.variant == spec::Variant::argon2d   ? hash::Argon2Type::d
                             : p.variant == spec::Variant::argon2i ? hash::Argon2Type::i
                                                                   : hash::Argon2Type::id;
            settings_.memory = static_cast<uint32_t>(p.memory);
            settings_.passes = static_cast<uint32_t>(p.passes);
            settings_.lanes = static_cast<uint32_t>(p.lanes);
            settings_.length = static_cast<size_t>(p.length);
            salt_ = p.salt;
            run_.start(ctx, settings_, hash::bytesOf(ctx.input(spec::inputs::in)), p.salt,
                       std::move(p.secret), std::move(p.associated));
        }
        if (!run_.step(ctx, bytes)) return false;
        const std::vector<uint8_t> tag = run_.tag();
        ctx.out(spec::outputs::out).write(tag.data(), tag.size());
        const std::string text = hash::argon2Encode(settings_, salt_, tag);
        ctx.out(spec::outputs::encoded)
            .write(reinterpret_cast<const uint8_t*>(text.data()), text.size());
        return true;
    }

private:
    hash::Argon2Settings settings_;
    std::vector<uint8_t> salt_;
    argon2op::Run run_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(kdf_argon2_derive, Argon2)

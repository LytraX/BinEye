// Argon2 verify: a password against an encoded Argon2 hash, which brings the type, the version, the
// memory, the passes, the lanes, the salt and the tag (hash/argon2.h's argon2Decode)
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "pki/der.h"
#include "record/tree_record.h"

#include "../argon2.h"

#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::kdf_argon2_verify;

class Argon2Verify : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }
    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!run_.started()) {
            auto p = spec::readParams(ctx.params);
            read(ctx);
            run_.start(ctx, hash_.settings, hash::bytesOf(ctx.input(spec::inputs::in)), hash_.salt,
                       std::move(p.secret), std::move(p.associated));
        }
        if (!run_.step(ctx, bytes)) return false;
        const uint8_t valid = run_.tag() == hash_.tag ? 1 : 0;
        ctx.out(spec::outputs::valid).write(&valid, 1);
        details(ctx);
        return true;
    }

private:
    void read(OpContext& ctx) {
        const std::vector<uint8_t> bytes = hash::bytesOf(ctx.input(spec::inputs::encoded));
        std::string_view text(reinterpret_cast<const char*>(bytes.data()), bytes.size());
        const std::string_view blank = " \t\r\n";
        const size_t from = text.find_first_not_of(blank);
        if (from == std::string_view::npos) throw InputError(spec::errors::empty);
        text = text.substr(from, text.find_last_not_of(blank) - from + 1);
        try {
            hash_ = hash::argon2Decode(text);
        } catch (const hash::Argon2Unread& e) {
            using Why = hash::Argon2Unread::Why;
            switch (e.why) {
            case Why::type:
                throw InputError(spec::errors::notArgon2, {{"name", e.text}});
            case Why::version:
                throw InputError(spec::errors::version, {{"text", e.text}});
            case Why::settings:
                throw InputError(spec::errors::settings, {{"text", e.text}});
            case Why::salt:
                throw InputError(spec::errors::badSalt);
            case Why::tag:
                throw InputError(spec::errors::badTag);
            default:
                throw InputError(spec::errors::notEncoded);
            }
        }
    }

    void details(OpContext& ctx) {
        const hash::Argon2Settings& s = hash_.settings;
        record::TreeRecord tree(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder b(tree);
        b.beginRoot(0, 0);
        b.string("variant", s.type == hash::Argon2Type::d   ? "Argon2d"
                            : s.type == hash::Argon2Type::i ? "Argon2i"
                                                            : "Argon2id");
        b.string("version", s.version == hash::kArgon2Version ? "1.3" : "1.0");
        b.number("memory", uint64_t{s.memory});
        b.number("passes", uint64_t{s.passes});
        b.number("lanes", uint64_t{s.lanes});
        b.string("salt", pki::hex(hash_.salt.data(), hash_.salt.size()));
        b.number("length", static_cast<uint64_t>(s.length));
        b.end();
        tree.finish(ctx.out(spec::outputs::info), b.item());
    }

    hash::Argon2Encoded hash_;
    argon2op::Run run_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(kdf_argon2_verify, Argon2Verify)

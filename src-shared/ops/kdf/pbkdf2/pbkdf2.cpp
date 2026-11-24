// PBKDF2 (RFC 8018 section 5.2) with HMAC on a digest of the trimmed OpenSSL (hash/digest.h's
// Pbkdf2). A whole op in steps: each step runs about its budget's worth of iterations (an HMAC of
// a short message is about two of the hash's blocks), keeping its place between calls, with its
// progress the iterations done of all; so 10^8 iterations show their progress and a cancel lands
// between steps (ENGINE.md, "Slices"). OpenSSL's own PBKDF2 runs in one call, which neither can.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "hash/digest.h"

#include <algorithm>
#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::kdf_pbkdf2_derive;

class Pbkdf2 : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }
    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!k_) {
            auto p = spec::readParams(ctx.params);
            auto password = hash::bytesOf(ctx.input(spec::inputs::in));
            k_ = std::make_unique<hash::Pbkdf2>(hash::mdOf(p.hash), password, p.salt,
                                                static_cast<uint64_t>(p.iterations),
                                                static_cast<size_t>(p.length));
            OPENSSL_cleanse(password.data(), password.size());
            block_ = static_cast<uint64_t>(hash::Md(hash::mdOf(p.hash)).block());
        }
        // About two blocks of hashing an iteration
        uint64_t budget = std::max<uint64_t>(1, bytes / (2 * block_));
        while (budget) {
            uint64_t now = std::min<uint64_t>(budget, 4096);
            bool done = k_->run(now);
            budget -= now;
            ctx.progress.set(k_->done(), k_->total());
            if (done) {
                ctx.out(spec::outputs::out).write(k_->key().data(), k_->key().size());
                return true;
            }
            ctx.checkCancel();
        }
        return false;
    }

private:
    std::unique_ptr<hash::Pbkdf2> k_;
    uint64_t block_ = 64;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(kdf_pbkdf2_derive, Pbkdf2)

// scrypt (RFC 7914), in steps (hash/scrypt.h). Its parameters are checked first (N a power of two
// over 1; r × p < 2^30; N < 2^(128 × r / 8)), then its memory, V's 128 × N × r bytes, against the
// run's memory budget: refused before it starts, never clamped.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "core/store.h"
#include "hash/scrypt.h"

#include <algorithm>
#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::kdf_scrypt_derive;

class Scrypt : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }
    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!work_) start(ctx);
        uint64_t budget = std::max<uint64_t>(1, bytes / callBytes_);
        while (budget) {
            const uint64_t now =
                std::min<uint64_t>(budget, std::max<uint64_t>(1, kPiece / callBytes_));
            const bool done = work_->run(now);
            budget -= now;
            ctx.progress.set(work_->done(), work_->total());
            if (done) {
                ctx.out(spec::outputs::out).write(work_->key().data(), work_->key().size());
                return true;
            }
            ctx.checkCancel();
        }
        return false;
    }

private:
    static constexpr uint64_t kPiece = uint64_t{1} << 20;

    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        const auto n = static_cast<uint64_t>(p.n), r = static_cast<uint64_t>(p.r);
        switch (hash::Scrypt::limitOf(n, r, static_cast<uint64_t>(p.p))) {
        case hash::ScryptLimit::notPowerOfTwo:
            throw InputError(spec::errors::notPowerOfTwo, {{"n", std::to_string(n)}});
        case hash::ScryptLimit::rp:
            throw InputError(spec::errors::rp,
                             {{"rp", std::to_string(r * static_cast<uint64_t>(p.p))}});
        case hash::ScryptLimit::nr:
            throw InputError(spec::errors::nr,
                             {{"n", std::to_string(n)}, {"r", std::to_string(r)}});
        default:
            break;
        }
        // V's memory against the run's budget (the store's): refused before anything runs
        uint64_t budget = StoreConfig{}.memoryBudget;
        try {
            budget = ctx.store().config().memoryBudget;
        } catch (const std::logic_error&) {
        }
        callBytes_ = 128 * r;
        auto refuse = [&] {
            long double needed = static_cast<long double>(callBytes_) * static_cast<long double>(n);
            uint64_t shown = needed >= 1.8e19L ? UINT64_MAX : static_cast<uint64_t>(needed);
            throw LimitError(spec::errors::memory,
                             {{"needed", byteCount(shown)}, {"budget", byteCount(budget)}});
        };
        if (n > budget / callBytes_) refuse();
        try {
            work_ = std::make_unique<hash::Scrypt>(
                hash::bytesOf(ctx.input(spec::inputs::in)), p.salt, n, static_cast<size_t>(r),
                static_cast<size_t>(p.p), static_cast<size_t>(p.length));
        } catch (const std::bad_alloc&) {
            refuse();
        }
    }

    std::unique_ptr<hash::Scrypt> work_;
    uint64_t callBytes_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(kdf_scrypt_derive, Scrypt)

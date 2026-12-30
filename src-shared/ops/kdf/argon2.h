// What the two Argon2 ops share: the checks of the settings, the memory's among them, and the run
// in steps (hash/argon2.h does the work)
#pragma once

#include "core/store.h"
#include "engine/op.h"
#include "hash/argon2.h"

#include <algorithm>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace bineye::bitsmixer::argon2op {

class Run {
public:
    bool started() const { return work_ != nullptr; }

    // Refused before anything runs: `memoryLow` under 8 KiB a lane, `memory` past the run's budget
    void start(OpContext& ctx, const hash::Argon2Settings& s, std::vector<uint8_t> password,
               std::vector<uint8_t> salt, std::vector<uint8_t> secret,
               std::vector<uint8_t> associated) {
        if (s.memory / 8 < s.lanes)
            throw InputError(ErrorId{"memoryLow", false},
                             {{"memory", std::to_string(s.memory)},
                              {"lanes", std::to_string(s.lanes)},
                              {"least", std::to_string(uint64_t{8} * s.lanes)}});
        uint64_t budget = StoreConfig{}.memoryBudget;
        try {
            budget = ctx.store().config().memoryBudget;
        } catch (const std::logic_error&) {
        }
        const uint64_t needed = hash::Argon2::memoryBytes(s);
        auto refuse = [&] {
            throw LimitError(ErrorId{"memory", false},
                             {{"needed", byteCount(needed)}, {"budget", byteCount(budget)}});
        };
        if (needed > budget) refuse();
        try {
            work_ = std::make_unique<hash::Argon2>(s, password, salt, secret, associated);
        } catch (const std::bad_alloc&) {
            refuse();
        }
        for (std::vector<uint8_t>* v : {&password, &secret})
            if (!v->empty()) OPENSSL_cleanse(v->data(), v->size());
    }

    // About `bytes` of the memory filled; true once the tag is ready
    bool step(OpContext& ctx, uint64_t bytes) {
        uint64_t budget = std::max<uint64_t>(1, bytes / hash::Argon2::kBlockBytes);
        while (budget) {
            const uint64_t now = std::min<uint64_t>(budget, 1024);
            const bool done = work_->run(now);
            budget -= now;
            ctx.progress.set(work_->done(), work_->total());
            if (done) return true;
            ctx.checkCancel();
        }
        return false;
    }
    std::vector<uint8_t> tag() const { return work_->tag(); }

private:
    std::unique_ptr<hash::Argon2> work_;
};

} // namespace bineye::bitsmixer::argon2op

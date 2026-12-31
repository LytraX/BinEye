// The memory an op may ask for at once: the run's own budget, the store's. For the ops whose
// settings say how much they need, which refuse it before they start
#pragma once

#include "core/store.h"
#include "engine/op.h"

#include <cstdint>
#include <stdexcept>

namespace bineye::bitsmixer {

inline uint64_t memoryBudget(OpContext& ctx) {
    try {
        return ctx.store().config().memoryBudget;
    } catch (const std::logic_error&) {
        return StoreConfig{}.memoryBudget; // a run without a store
    }
}

} // namespace bineye::bitsmixer

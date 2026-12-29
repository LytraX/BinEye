#pragma once
// `new` that fails in the tests, as in the web worker once its memory has no piece of that size
// left. An allocation that is refused still asks the new-handler, which may drop cached values.
#include <cstddef>

namespace bineye::bitsmixer {

struct RefuseNew {
    // False where `new` stays the build's own (ThreadSanitizer) and nothing is refused or counted:
    // a test that needs it has nothing to show there
    static const bool works;
    // Refuses what is as large as this while `tight` is set
    static thread_local size_t from;
    static thread_local bool tight;
    // The nth from now on this thread fails, whatever gives way, and those right after it until
    // `times` have: 0 for none. Counts down
    static thread_local unsigned long long nth;
    static thread_local unsigned times;
    // How many there were since it was set to 0
    static thread_local unsigned long long count;
};

} // namespace bineye::bitsmixer

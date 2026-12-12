// xxh3-128 with a secret, compiled inline for one instruction set. CMake builds this file once per
// set, with BINEYE_XXH_ISA naming it (sse2, avx2, avx512) and the matching compiler flags; the
// function is named after it, so the copies don't clash. The packaged xxHash has no runtime
// dispatch (xxh_x86dispatch.c isn't in the vcpkg port), so the engine dispatches (hash.cpp).
#include "hash.h"

#define XXH_INLINE_ALL
#if defined(BINEYE_XXH_VECTOR)
#define XXH_VECTOR BINEYE_XXH_VECTOR
#endif
#include <xxhash.h>

#define BINEYE_CAT2(a, b) a##b
#define BINEYE_CAT(a, b) BINEYE_CAT2(a, b)

namespace bineye {

ChunkHash BINEYE_CAT(xxh3_128_, BINEYE_XXH_ISA)(const void* p, size_t n, const void* secret,
                                                size_t secretSize) {
    XXH128_hash_t x = XXH3_128bits_withSecret(p, n, secret, secretSize);
    return detail::HashAccess::make(x.low64, x.high64);
}

} // namespace bineye

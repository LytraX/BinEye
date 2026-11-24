// xxh3-128 with a secret, compiled inline for one instruction set. CMake builds this file once per
// set, with BM_XXH_ISA naming it (sse2, avx2, avx512) and the matching compiler flags; the
// function is named after it, so the copies don't clash. The packaged xxHash has no runtime
// dispatch (xxh_x86dispatch.c isn't in the vcpkg port), so the engine dispatches (hash.cpp).
#include "hash.h"

#define XXH_INLINE_ALL
#if defined(BM_XXH_VECTOR)
#define XXH_VECTOR BM_XXH_VECTOR
#endif
#include <xxhash.h>

#define BM_CAT2(a, b) a##b
#define BM_CAT(a, b) BM_CAT2(a, b)

namespace bm {

ChunkHash BM_CAT(xxh3_128_, BM_XXH_ISA)(const void* p, size_t n, const void* secret,
                                        size_t secretSize) {
    XXH128_hash_t x = XXH3_128bits_withSecret(p, n, secret, secretSize);
    return detail::HashAccess::make(x.low64, x.high64);
}

} // namespace bm

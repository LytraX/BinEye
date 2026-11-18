#include "hash.h"

#include <blake3.h>
#define XXH_STATIC_LINKING_ONLY // XXH3_generateSecret
#include <xxhash.h>             // the packaged library

#include <cstring>
#include <random>
#include <stdexcept>

#if (defined(_M_X64) || defined(__x86_64__)) && !defined(__EMSCRIPTEN__)
#define BM_X86_DISPATCH 1
#ifdef _MSC_VER
#include <intrin.h>
#else
#include <cpuid.h>
#endif
#endif

namespace bm {

static constexpr size_t kSecretSize =
    192; // XXH3_SECRET_DEFAULT_SIZE; at least XXH3_SECRET_SIZE_MIN

#ifdef BM_X86_DISPATCH
// hash_isa.cpp, compiled once per instruction set
ChunkHash xxh3_128_sse2(const void*, size_t, const void*, size_t);
ChunkHash xxh3_128_avx2(const void*, size_t, const void*, size_t);
ChunkHash xxh3_128_avx512(const void*, size_t, const void*, size_t);

static void cpuid(int leaf, int sub, unsigned r[4]) {
#ifdef _MSC_VER
    int x[4];
    __cpuidex(x, leaf, sub);
    for (int i = 0; i < 4; ++i) r[i] = static_cast<unsigned>(x[i]);
#else
    __cpuid_count(leaf, sub, r[0], r[1], r[2], r[3]);
#endif
}

static uint64_t xgetbv0() {
#ifdef _MSC_VER
    return _xgetbv(0);
#else
    unsigned lo, hi;
    __asm__ volatile("xgetbv" : "=a"(lo), "=d"(hi) : "c"(0));
    return (static_cast<uint64_t>(hi) << 32) | lo;
#endif
}

static bool osSavesYmm() {
    unsigned r[4];
    cpuid(1, 0, r);
    bool osxsave = (r[2] >> 27) & 1;
    return osxsave && (xgetbv0() & 0x6) == 0x6;
}

static bool hasAvx2() {
    unsigned r[4];
    cpuid(7, 0, r);
    return osSavesYmm() && ((r[1] >> 5) & 1);
}

static bool hasAvx512() {
    unsigned r[4];
    cpuid(7, 0, r);
    bool f = (r[1] >> 16) & 1, bw = (r[1] >> 30) & 1, vl = (r[1] >> 31) & 1;
    return osSavesYmm() && (xgetbv0() & 0xE6) == 0xE6 && f && bw && vl;
}
#endif

static ChunkHash xxh3_128_lib(const void* p, size_t n, const void* secret, size_t secretSize) {
    XXH128_hash_t x = XXH3_128bits_withSecret(p, n, secret, secretSize);
    return detail::HashAccess::make(x.low64, x.high64);
}

ChunkHasher::ChunkHasher() : secret_(new unsigned char[kSecretSize]) {
    // A fresh secret per launch, from the OS's random source; XXH3_generateSecret spreads the seed
    // over the whole secret as XXH3 needs
    std::random_device rd;
    unsigned char seed[64];
    for (size_t i = 0; i < sizeof seed; i += 4) {
        uint32_t v = rd();
        std::memcpy(seed + i, &v, 4);
    }
    if (XXH3_generateSecret(secret_, kSecretSize, seed, sizeof seed) != XXH_OK) {
        delete[] secret_;
        throw std::runtime_error("cannot make the chunk hash's secret");
    }
    std::memset(seed, 0, sizeof seed);
    fn_ = xxh3_128_lib;
#if defined(__aarch64__) || defined(_M_ARM64)
    isa_ = "neon";
#elif defined(__EMSCRIPTEN__) && defined(__wasm_simd128__)
    isa_ = "wasm-simd128";
#elif defined(__EMSCRIPTEN__)
    isa_ = "wasm-scalar";
#else
    isa_ = "lib";
#endif
#ifdef BM_X86_DISPATCH
    // The packaged build is SSE2; AVX2 and AVX-512 builds are 13-25 % faster (task 102)
    if (hasAvx512()) {
        fn_ = xxh3_128_avx512;
        isa_ = "avx512";
    } else if (hasAvx2()) {
        fn_ = xxh3_128_avx2;
        isa_ = "avx2";
    } else {
        fn_ = xxh3_128_sse2;
        isa_ = "sse2";
    }
#endif
}

ChunkHasher::~ChunkHasher() {
    std::memset(secret_, 0, kSecretSize);
    delete[] secret_;
}

ChunkHash ChunkHasher::hash(const void* p, size_t n) const {
    return fn_(p, n, secret_, kSecretSize);
}

KeyHasher::KeyHasher() {
    auto* h = new blake3_hasher;
    blake3_hasher_init(h);
    state_ = h;
}

KeyHasher::~KeyHasher() {
    delete static_cast<blake3_hasher*>(state_);
}

KeyHasher& KeyHasher::add(const void* p, size_t n) {
    blake3_hasher_update(static_cast<blake3_hasher*>(state_), p, n);
    return *this;
}

KeyHasher& KeyHasher::add(uint64_t v) {
    unsigned char b[8];
    for (int i = 0; i < 8; ++i) b[i] = static_cast<unsigned char>(v >> (8 * i));
    return add(b, sizeof b);
}

KeyHasher& KeyHasher::add(const std::string& s) {
    add(static_cast<uint64_t>(s.size()));
    return add(s.data(), s.size());
}

ValueKey KeyHasher::finish() {
    uint8_t d[BLAKE3_OUT_LEN];
    blake3_hasher_finalize(static_cast<blake3_hasher*>(state_), d, sizeof d);
    ValueKey k;
    for (int i = 0; i < 8; ++i) k.lo_ |= static_cast<uint64_t>(d[i]) << (8 * i);
    for (int i = 0; i < 8; ++i) k.hi_ |= static_cast<uint64_t>(d[8 + i]) << (8 * i);
    return k;
}

} // namespace bm
// task 108: a scratch change to the core, reverted

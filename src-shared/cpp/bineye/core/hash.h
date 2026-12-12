#pragma once
// The engine's two hashes (bitsmixer.md 14.5.2):
//
// - The chunk hash: xxh3-128 under a random secret made once per launch. It is fast enough to run
//   on every sealed chunk. It isn't collision-resistant, so it's keyed: crafting a collision needs
//   the secret, and the secret and every chunk hash stay inside the engine. They are never sent to
//   a page, logged or saved; a hash the user reads always comes from an op on the bytes.
// - Key hashing: BLAKE3, over small inputs (the pieces of a rope, an op's id and parameters).
//
// The chunk hash's algorithm id goes into every key, so the algorithm can change later.
#include <cstddef>
#include <cstdint>
#include <functional>
#include <string>

namespace bineye {

namespace detail {
struct HashAccess;
}

// The chunk hash's algorithm id, part of every key
enum class ChunkHashAlgo : uint32_t {
    Xxh3_128Secret = 1,
};

// A chunk's hash. Internal to the engine: no text form, no accessor for its bits.
class ChunkHash {
public:
    bool operator==(const ChunkHash& o) const { return lo_ == o.lo_ && hi_ == o.hi_; }
    bool operator!=(const ChunkHash& o) const { return !(*this == o); }

private:
    friend struct detail::HashAccess;
    friend class KeyHasher;
    uint64_t lo_ = 0, hi_ = 0;
};

// A value's key: what the cache looks a value up by. Opaque, comparable, hashable.
class ValueKey {
public:
    bool operator==(const ValueKey& o) const { return lo_ == o.lo_ && hi_ == o.hi_; }
    bool operator!=(const ValueKey& o) const { return !(*this == o); }
    size_t bucket() const { return static_cast<size_t>(lo_ ^ (hi_ * 0x9E3779B97F4A7C15ull)); }

private:
    friend class KeyHasher;
    uint64_t lo_ = 0, hi_ = 0;
};

struct ValueKeyHash {
    size_t operator()(const ValueKey& k) const { return k.bucket(); }
};

// The chunk hash, keyed by this launch's secret. One per store.
class ChunkHasher {
public:
    ChunkHasher(); // makes a fresh secret from the OS's random source
    ~ChunkHasher();
    ChunkHasher(const ChunkHasher&) = delete;
    ChunkHasher& operator=(const ChunkHasher&) = delete;

    ChunkHash hash(const void* p, size_t n) const;
    ChunkHashAlgo algo() const { return ChunkHashAlgo::Xxh3_128Secret; }
    // The instruction set the hash runs with ("avx512", "avx2", "sse2", "neon", "scalar", ...)
    const char* isa() const { return isa_; }

private:
    unsigned char* secret_; // XXH3's secret, 192 bytes
    const char* isa_;
    ChunkHash (*fn_)(const void* p, size_t n, const void* secret, size_t secretSize);
};

// BLAKE3 over small inputs, for keys
class KeyHasher {
public:
    KeyHasher();
    ~KeyHasher();
    KeyHasher(const KeyHasher&) = delete;
    KeyHasher& operator=(const KeyHasher&) = delete;

    KeyHasher& add(const void* p, size_t n);
    KeyHasher& add(uint64_t v);
    KeyHasher& add(const ChunkHash& h) { return add(h.lo_).add(h.hi_); }
    KeyHasher& add(const ValueKey& k) { return add(k.lo_).add(k.hi_); }
    KeyHasher& add(const std::string& s);
    ValueKey finish();

private:
    void* state_;
};

namespace detail {
struct HashAccess {
    static ChunkHash make(uint64_t lo, uint64_t hi) {
        ChunkHash h;
        h.lo_ = lo;
        h.hi_ = hi;
        return h;
    }
};
} // namespace detail

} // namespace bineye

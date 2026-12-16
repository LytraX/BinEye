// The SLH-DSA ops' shared pieces (ENGINE.md "SLH-DSA and X25519"): FIPS 205's parameter sets with
// their encodings' sizes, and its encoded message. The keys are pq.h's, whose "seed" for a key pair
// is SK.seed ‖ SK.prf ‖ PK.seed here. Header-only, for the ops in src-shared/ops/pq.
#pragma once

#include "cipher/pq.h"
#include "core/errors.h"
#include "core/op_memory.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <new>
#include <stdexcept>
#include <vector>

namespace bineye::cipher {

// FIPS 205 table 2: the encodings' sizes of the twelve SLH-DSA sets, with n, the size of a hash
// (a public key is 2n bytes, a private key 4n, a seed 3n, the signing's randomness n)
struct SlhSet {
    const char* name; // "SLH-DSA-SHA2-128s"
    size_t n, pk, sk, sig;
    bool slow; // an s set: it signs some 10 to 20 times slower than its f set
};
inline const SlhSet& slhSet(int index) {
    static const SlhSet sets[] = {{"SLH-DSA-SHA2-128s", 16, 32, 64, 7856, true},
                                  {"SLH-DSA-SHA2-128f", 16, 32, 64, 17088, false},
                                  {"SLH-DSA-SHA2-192s", 24, 48, 96, 16224, true},
                                  {"SLH-DSA-SHA2-192f", 24, 48, 96, 35664, false},
                                  {"SLH-DSA-SHA2-256s", 32, 64, 128, 29792, true},
                                  {"SLH-DSA-SHA2-256f", 32, 64, 128, 49856, false},
                                  {"SLH-DSA-SHAKE-128s", 16, 32, 64, 7856, true},
                                  {"SLH-DSA-SHAKE-128f", 16, 32, 64, 17088, false},
                                  {"SLH-DSA-SHAKE-192s", 24, 48, 96, 16224, true},
                                  {"SLH-DSA-SHAKE-192f", 24, 48, 96, 35664, false},
                                  {"SLH-DSA-SHAKE-256s", 32, 64, 128, 29792, true},
                                  {"SLH-DSA-SHAKE-256f", 32, 64, 128, 49856, false}};
    if (index < 0 || index > 11) throw std::runtime_error("unknown SLH-DSA set");
    return sets[index];
}

// The message as FIPS 205's slh_sign (algorithm 22) and slh_verify (24) encode it: M' = 0 ‖ |ctx| ‖
// ctx ‖ M. One buffer, as signing hashes it twice; OpenSSL gets it with "message-encoding" 0, or it
// would make a second copy. `message` is any value with size() and read(offset, n, dst). A heap
// with no piece that size (the web worker's 512 MiB, full of cached values) is the engine's own
// error
template <typename V>
OpVector<uint8_t> slhMessage(const std::vector<uint8_t>& context, const V& message) {
    const size_t head = 2 + context.size();
    OpVector<uint8_t> m;
    try {
        m.resize(head + static_cast<size_t>(message.size()));
    } catch (const std::bad_alloc&) {
        throw LimitError(engine_errors::outOfMemory, {{"size", byteCount(message.size())}});
    }
    m[1] = static_cast<uint8_t>(context.size());
    std::copy(context.begin(), context.end(), m.begin() + 2);
    if (m.size() > head) message.read(0, m.size() - head, m.data() + head);
    return m;
}

} // namespace bineye::cipher

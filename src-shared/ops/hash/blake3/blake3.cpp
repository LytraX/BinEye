// BLAKE3: the `blake3` library the engine already links for its keys (core/hash.h), streaming. Its
// three modes (the BLAKE3 paper, section 2.3): hash, keyed_hash with a 32-byte key, and derive_key
// with a context string; the output any length (its XOF), squeezed when the input ends.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <blake3.h>
#include <openssl/crypto.h>

#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_blake3_digest;

class Blake3 : public StreamingOp {
public:
    ~Blake3() override { OPENSSL_cleanse(&h_, sizeof h_); }
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        length_ = static_cast<size_t>(p.length);
        switch (p.mode) {
        case spec::Mode::hash:
            blake3_hasher_init(&h_);
            break;
        case spec::Mode::keyed:
            if (p.key.size() != BLAKE3_KEY_LEN)
                throw InputError(spec::errors::keyLength,
                                 {{"length", std::to_string(p.key.size())}});
            blake3_hasher_init_keyed(&h_, p.key.data());
            OPENSSL_cleanse(p.key.data(), p.key.size());
            break;
        case spec::Mode::derive:
            blake3_hasher_init_derive_key_raw(&h_, p.context.data(), p.context.size());
            break;
        }
    }
    void push(OpContext&, ByteSpan piece) override {
        blake3_hasher_update(&h_, piece.data, piece.size);
    }
    void end(OpContext& ctx) override {
        std::vector<uint8_t> v(length_);
        blake3_hasher_finalize(&h_, v.data(), v.size());
        ctx.out(spec::outputs::out).write(v.data(), v.size());
    }

private:
    blake3_hasher h_{};
    size_t length_ = 32;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_blake3_digest, Blake3)

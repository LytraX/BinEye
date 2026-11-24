// ChaCha20-Poly1305 decrypt (task 139): RFC 8439 section 2.8, OpenSSL 3's AEAD. The plaintext is
// written as it's decrypted, but the engine holds it back ("holdOutput") until the run ends, and
// the run ends only after OpenSSL has checked the tag: a wrong tag fails the run, and nothing it
// wrote is ever seen (ENGINE.md, "The AEAD rule").
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/evp.h"

#include <openssl/crypto.h>

#include <algorithm>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::cipher_chacha20_poly1305_decrypt;

constexpr uint64_t kLimit = ((uint64_t{1} << 32) - 1) * 64;

class ChaCha20Poly1305Decrypt : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        cipher_.init("ChaCha20-Poly1305", false, p.key.data(), p.nonce.data());
        OPENSSL_cleanse(p.key.data(), p.key.size());
        cipher_.aad(p.aad.data(), p.aad.size());
        cipher_.expectTag(p.tag.data(), p.tag.size());
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        if (total_ + piece.size > kLimit)
            throw InputError(spec::errors::tooLong, {{"limit", std::to_string(kLimit)}});
        total_ += piece.size;
        ChunkSink& out = ctx.out(spec::outputs::out);
        const uint8_t* src = piece.data;
        size_t n = piece.size;
        while (n) {
            size_t room;
            uint8_t* dst = out.space(room);
            size_t take = std::min(n, room);
            cipher_.update(dst, src, take);
            out.commit(take);
            src += take;
            n -= take;
        }
    }

    void end(OpContext& ctx) override {
        (void)ctx;
        // The tag: the run fails here, and the engine drops what it held
        if (!cipher_.final()) throw InputError(spec::errors::badTag);
    }

private:
    cipher::Cipher cipher_;
    uint64_t total_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(cipher_chacha20_poly1305_decrypt, ChaCha20Poly1305Decrypt)

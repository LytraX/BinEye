// ChaCha20-Poly1305 encrypt (task 139): RFC 8439 section 2.8, OpenSSL 3's AEAD. The ciphertext is
// ChaCha20 from block counter 1; the tag, the second output, is Poly1305 over the associated data,
// the ciphertext and their lengths, with the one-time key of block 0. Streaming: the ciphertext as
// it comes, the tag when the input ends.
//
// RFC 8439 encrypts at most 2^32 - 1 blocks of 64 bytes under one nonce (section 2.8: the counter
// starts at 1 and is 32 bits): a longer input is refused before anything past it is written.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/evp.h"

#include <openssl/crypto.h>

#include <algorithm>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::cipher_chacha20_poly1305_encrypt;

constexpr uint64_t kLimit = ((uint64_t{1} << 32) - 1) * 64;

class ChaCha20Poly1305Encrypt : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        cipher_.init("ChaCha20-Poly1305", true, p.key.data(), p.nonce.data());
        OPENSSL_cleanse(p.key.data(), p.key.size());
        cipher_.aad(p.aad.data(), p.aad.size());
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
        if (!cipher_.final()) throw std::runtime_error("OpenSSL failed to end the encryption");
        uint8_t tag[16];
        cipher_.tag(tag, sizeof tag);
        ctx.out(spec::outputs::tag).write(tag, sizeof tag);
    }

private:
    cipher::Cipher cipher_;
    uint64_t total_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(cipher_chacha20_poly1305_encrypt, ChaCha20Poly1305Encrypt)

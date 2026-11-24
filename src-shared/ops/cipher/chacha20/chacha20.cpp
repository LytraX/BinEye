// ChaCha20 (task 139): RFC 8439 section 2.4, OpenSSL 3's. Encryption and decryption are the same:
// the input XORed with the keystream of the key, the 12-byte nonce and a 32-bit block counter from
// Counter on.
//
// Streaming and seekable: block k's keystream is the block function at Counter + k, so a window at
// output offset X starts at the 64-byte block holding X. OpenSSL takes the counter and the nonce as
// one 16-byte IV (the counter little-endian first).
//
// The counter never wraps (RFC 8439 section 2.4 leaves no room for it, and OpenSSL would carry into
// the nonce): from Counter c there are (2^32 - c) blocks, and a longer input is refused before any
// byte past them is written.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/evp.h"

#include <openssl/crypto.h>

#include <algorithm>
#include <cstring>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::cipher_chacha20_crypt;

constexpr uint64_t kBlock = 64;

class ChaCha20 : public StreamingOp {
public:
    void begin(OpContext& ctx) override { beginAt(ctx, 0); }

    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        (void)ctx;
        uint64_t block = outputOffset / kBlock * kBlock;
        return SeekPoint{block, outputOffset - block};
    }

    void beginAt(OpContext& ctx, uint64_t inputOffset) override {
        p_ = spec::readParams(ctx.params);
        pos_ = inputOffset;
        auto counter = static_cast<uint64_t>(p_.counter);
        limit_ = ((uint64_t{1} << 32) - counter) * kBlock;
        uint64_t at = counter + inputOffset / kBlock;
        // A seek past the counter's end: its window is refused as the whole would be
        if (inputOffset >= limit_ && inputOffset > 0) overflow();
        uint8_t iv[16];
        for (int i = 0; i < 4; ++i) iv[i] = static_cast<uint8_t>(at >> (8 * i));
        std::memcpy(iv + 4, p_.nonce.data(), 12);
        cipher_.init("ChaCha20", true, p_.key.data(), iv);
        OPENSSL_cleanse(p_.key.data(), p_.key.size());
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        if (pos_ + piece.size > limit_) overflow();
        pos_ += piece.size;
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

    void end(OpContext& ctx) override { (void)ctx; }

private:
    [[noreturn]] void overflow() const {
        throw InputError(spec::errors::counterOverflow, {{"counter", std::to_string(p_.counter)},
                                                         {"limit", std::to_string(limit_)}});
    }

    spec::Params p_;
    cipher::Cipher cipher_;
    uint64_t pos_ = 0;
    uint64_t limit_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(cipher_chacha20_crypt, ChaCha20)

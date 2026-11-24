// AES-CBC decrypt: the block cipher is OpenSSL 3's (FIPS 197); the CBC chaining is NIST SP 800-38A
// section 6.2 and the padding PKCS #7 (RFC 5652 section 6.3), removed here rather than by OpenSSL
// so that the op owns its error and can hold back exactly one block.
//
// Streaming, because decryption needs only the previous ciphertext block: memory stays at one
// block whatever the input's size, and a preview of the first bytes needs only the first chunk.
// Seekable for the same reason: a window at output offset X starts at the block holding X, with
// the ciphertext block before it as the IV. The padding is only known at the end.
//
// The key never reaches an error or a log: errors name lengths, never bytes.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <openssl/crypto.h>
#include <openssl/evp.h>

#include <algorithm>
#include <cstring>
#include <stdexcept>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::cipher_aes_cbc_decrypt;

constexpr size_t kBlock = 16;

class AesCbcDecrypt : public StreamingOp {
public:
    ~AesCbcDecrypt() override {
        if (cipher_) EVP_CIPHER_CTX_free(cipher_);
        OPENSSL_cleanse(partial_, sizeof partial_);
        OPENSSL_cleanse(held_, sizeof held_);
    }

    void begin(OpContext& ctx) override { beginAt(ctx, 0); }

    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        (void)ctx;
        uint64_t block = outputOffset / kBlock * kBlock;
        return SeekPoint{block, outputOffset - block};
    }

    void beginAt(OpContext& ctx, uint64_t inputOffset) override {
        p_ = spec::readParams(ctx.params);
        // The constraint checked the length: 16, 24 or 32
        const EVP_CIPHER* type = p_.key.size() == 16   ? EVP_aes_128_cbc()
                                 : p_.key.size() == 24 ? EVP_aes_192_cbc()
                                                       : EVP_aes_256_cbc();
        uint8_t iv[kBlock];
        if (inputOffset == 0) {
            std::memcpy(iv, p_.iv.data(), kBlock);
        } else {
            // Started in the middle: the ciphertext block before is this block's IV
            ctx.input(spec::inputs::in).read(inputOffset - kBlock, kBlock, iv);
        }
        cipher_ = EVP_CIPHER_CTX_new();
        if (!cipher_ || EVP_DecryptInit_ex(cipher_, type, nullptr, p_.key.data(), iv) != 1) {
            throw std::runtime_error("OpenSSL refused the AES context");
        }
        EVP_CIPHER_CTX_set_padding(cipher_, 0);
        OPENSSL_cleanse(p_.key.data(), p_.key.size());
        unpad_ = p_.padding == spec::Padding::pkcs7;
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        const uint8_t* p = piece.data;
        size_t n = piece.size;
        total_ += n;
        // Complete a block left over from the last piece
        if (partialLen_) {
            size_t take = std::min(n, kBlock - partialLen_);
            std::memcpy(partial_ + partialLen_, p, take);
            partialLen_ += take;
            p += take;
            n -= take;
            if (partialLen_ < kBlock) return;
            decryptBlocks(out, partial_, kBlock);
            partialLen_ = 0;
        }
        size_t whole = n / kBlock * kBlock;
        if (whole) decryptBlocks(out, p, whole);
        std::memcpy(partial_, p + whole, n - whole);
        partialLen_ = n - whole;
    }

    void end(OpContext& ctx) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (partialLen_) {
            throw InputError(engine_errors::constraintMultipleOf,
                             {{"name", "in"},
                              {"actual", std::to_string(total_)},
                              {"multiple", std::to_string(kBlock)}});
        }
        if (!unpad_) return;
        // PKCS #7: the last block ends in n bytes of value n, 1 <= n <= 16
        if (!hasHeld_) throw InputError(spec::errors::badPadding);
        uint8_t pad = held_[kBlock - 1];
        bool ok = pad >= 1 && pad <= kBlock;
        for (size_t i = 0; ok && i < pad; ++i) ok = held_[kBlock - 1 - i] == pad;
        if (!ok) throw InputError(spec::errors::badPadding);
        out.write(held_, kBlock - pad);
    }

private:
    // Decrypts whole blocks into the sink, in order (CBC chains each block to the one before); with
    // PKCS #7 the last block decrypted is held back, since it may be the one with the padding
    void decryptBlocks(ChunkSink& out, const uint8_t* src, size_t n) {
        if (unpad_) {
            if (hasHeld_) out.write(held_, kBlock);
            n -= kBlock;
            decryptWhole(out, src, n);
            decryptInto(held_, src + n, kBlock);
            hasHeld_ = true;
            return;
        }
        decryptWhole(out, src, n);
    }

    void decryptWhole(ChunkSink& out, const uint8_t* src, size_t n) {
        while (n) {
            size_t room;
            uint8_t* dst = out.space(room);
            size_t take = std::min(n, room / kBlock * kBlock);
            if (take == 0) {
                // Less than a block of room left in the chunk: go through a block buffer
                uint8_t block[kBlock];
                decryptInto(block, src, kBlock);
                out.write(block, kBlock);
                take = kBlock;
            } else {
                decryptInto(dst, src, take);
                out.commit(take);
            }
            src += take;
            n -= take;
        }
    }

    void decryptInto(uint8_t* dst, const uint8_t* src, size_t n) {
        int got = 0;
        if (EVP_DecryptUpdate(cipher_, dst, &got, src, static_cast<int>(n)) != 1 ||
            static_cast<size_t>(got) != n) {
            throw std::runtime_error("OpenSSL failed to decrypt");
        }
    }

    spec::Params p_;
    EVP_CIPHER_CTX* cipher_ = nullptr;
    bool unpad_ = true;
    uint8_t partial_[kBlock]{};
    size_t partialLen_ = 0;
    uint8_t held_[kBlock]{};
    bool hasHeld_ = false;
    uint64_t total_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(cipher_aes_cbc_decrypt, AesCbcDecrypt)

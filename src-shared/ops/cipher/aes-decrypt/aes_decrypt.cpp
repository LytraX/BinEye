// AES decrypt (task 139; it replaces task 102's AES-CBC decrypt, `cipher.aes.cbc-decrypt`, which a
// document now opens as this op in CBC mode, DOCUMENT.md): the block cipher is OpenSSL 3's (FIPS
// 197), in one of NIST SP 800-38A's modes (ECB, CBC, CTR, CFB128, OFB) or GCM (SP 800-38D). ECB's
// and CBC's PKCS #7 padding (RFC 5652 section 6.3) is removed here, not by OpenSSL, so the op owns
// its error and holds back exactly one block.
//
// Streaming: memory stays at a block whatever the input's size. Seekable in ECB, CBC and CTR
// (seekableWhen): a window at output offset X starts at the block holding X; CBC's IV there is the
// ciphertext block before it, CTR's counter block the IV plus the block's index. CFB and OFB chain
// from the start. The padding is only known at the end.
//
// GCM: the plaintext is written as it's decrypted, but the engine holds it back ("holdOutput")
// until the run ends, and the run ends only after OpenSSL has checked the tag: a wrong tag fails
// the run, and nothing it wrote is ever seen (ENGINE.md, "The AEAD rule").
//
// The key never reaches an error or a log: errors name modes, lengths and offsets, never bytes.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/evp.h"

#include <openssl/crypto.h>

#include <algorithm>
#include <cstring>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::cipher_aes_decrypt;
using cipher::kAesBlock;

const char* modeName(spec::Mode m) {
    switch (m) {
    case spec::Mode::ecb:
        return "ECB";
    case spec::Mode::cbc:
        return "CBC";
    case spec::Mode::ctr:
        return "CTR";
    case spec::Mode::gcm:
        return "GCM";
    case spec::Mode::cfb:
        return "CFB";
    case spec::Mode::ofb:
        return "OFB";
    }
    return "";
}

class AesDecrypt : public StreamingOp {
public:
    ~AesDecrypt() override {
        OPENSSL_cleanse(partial_, sizeof partial_);
        OPENSSL_cleanse(held_, sizeof held_);
    }

    void begin(OpContext& ctx) override { beginAt(ctx, 0); }

    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        auto mode = spec::readParams(ctx.params).mode;
        if (mode != spec::Mode::ecb && mode != spec::Mode::cbc && mode != spec::Mode::ctr)
            return SeekPoint{0, outputOffset};
        uint64_t block = outputOffset / kAesBlock * kAesBlock;
        return SeekPoint{block, outputOffset - block};
    }

    void beginAt(OpContext& ctx, uint64_t inputOffset) override {
        p_ = spec::readParams(ctx.params);
        total_ = inputOffset;
        blocks_ = p_.mode == spec::Mode::ecb || p_.mode == spec::Mode::cbc;
        unpad_ = blocks_ && p_.padding == spec::Padding::pkcs7;
        std::string name = cipher::aesName(modeName(p_.mode), p_.key.size());
        uint8_t iv[kAesBlock] = {};
        switch (p_.mode) {
        case spec::Mode::ecb:
            cipher_.init(name, false, p_.key.data(), nullptr);
            break;
        case spec::Mode::cbc:
            if (inputOffset == 0) {
                std::memcpy(iv, p_.iv.data(), kAesBlock);
            } else {
                // Started in the middle: the ciphertext block before is this block's IV
                ctx.input(spec::inputs::in).read(inputOffset - kAesBlock, kAesBlock, iv);
            }
            cipher_.init(name, false, p_.key.data(), iv);
            break;
        case spec::Mode::ctr:
            std::memcpy(iv, p_.iv.data(), kAesBlock);
            cipher::addToCounter(iv, inputOffset / kAesBlock);
            // CTR decrypts as it encrypts: the same keystream
            cipher_.init(name, true, p_.key.data(), iv);
            break;
        case spec::Mode::gcm:
            cipher_.init(name, false, p_.key.data(), p_.nonce.data(), p_.nonce.size());
            cipher_.aad(p_.aad.data(), p_.aad.size());
            cipher_.expectTag(p_.tag.data(), p_.tag.size());
            break;
        default: // CFB, OFB: from the start only
            cipher_.init(name, false, p_.key.data(), p_.iv.data());
            break;
        }
        OPENSSL_cleanse(p_.key.data(), p_.key.size());
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        const uint8_t* p = piece.data;
        size_t n = piece.size;
        total_ += n;
        if (!blocks_) {
            decryptWhole(out, p, n);
            return;
        }
        // Complete a block left over from the last piece
        if (partialLen_) {
            size_t take = std::min(n, kAesBlock - partialLen_);
            std::memcpy(partial_ + partialLen_, p, take);
            partialLen_ += take;
            p += take;
            n -= take;
            if (partialLen_ < kAesBlock) return;
            decryptBlocks(out, partial_, kAesBlock);
            partialLen_ = 0;
        }
        size_t whole = n / kAesBlock * kAesBlock;
        if (whole) decryptBlocks(out, p, whole);
        std::memcpy(partial_, p + whole, n - whole);
        partialLen_ = n - whole;
    }

    void end(OpContext& ctx) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (blocks_ && partialLen_) {
            throw InputError(spec::errors::notBlocks, {{"mode", modeName(p_.mode)},
                                                       {"size", std::to_string(total_)},
                                                       {"rest", std::to_string(partialLen_)}});
        }
        if (p_.mode == spec::Mode::gcm) {
            // The tag: the run fails here, and the engine drops what it held
            if (!cipher_.final()) throw InputError(spec::errors::badTag);
            return;
        }
        if (!unpad_) return;
        // PKCS #7: the last block ends in n bytes of value n, 1 <= n <= 16
        uint64_t last = total_ >= kAesBlock ? total_ - kAesBlock : 0;
        if (!hasHeld_)
            throw InputError(spec::errors::badPadding, {{"offset", std::to_string(last)}});
        uint8_t pad = held_[kAesBlock - 1];
        bool ok = pad >= 1 && pad <= kAesBlock;
        for (size_t i = 0; ok && i < pad; ++i) ok = held_[kAesBlock - 1 - i] == pad;
        if (!ok) throw InputError(spec::errors::badPadding, {{"offset", std::to_string(last)}});
        out.write(held_, kAesBlock - pad);
    }

private:
    // Whole blocks (ECB, CBC), in order; with PKCS #7 the last block decrypted is held back, since
    // it may be the one with the padding
    void decryptBlocks(ChunkSink& out, const uint8_t* src, size_t n) {
        if (unpad_) {
            if (hasHeld_) out.write(held_, kAesBlock);
            n -= kAesBlock;
            decryptWhole(out, src, n);
            cipher_.update(held_, src + n, kAesBlock);
            hasHeld_ = true;
            return;
        }
        decryptWhole(out, src, n);
    }

    void decryptWhole(ChunkSink& out, const uint8_t* src, size_t n) {
        const size_t unit = blocks_ ? kAesBlock : 1;
        while (n) {
            size_t room;
            uint8_t* dst = out.space(room);
            size_t take = std::min(n, room / unit * unit);
            if (take == 0) {
                // Less than a block of room left in the chunk: through a block buffer
                uint8_t block[kAesBlock];
                take = std::min(n, kAesBlock);
                cipher_.update(block, src, take);
                out.write(block, take);
            } else {
                cipher_.update(dst, src, take);
                out.commit(take);
            }
            src += take;
            n -= take;
        }
    }

    spec::Params p_;
    cipher::Cipher cipher_;
    bool blocks_ = false;
    bool unpad_ = false;
    uint8_t partial_[kAesBlock]{};
    size_t partialLen_ = 0;
    uint8_t held_[kAesBlock]{};
    bool hasHeld_ = false;
    uint64_t total_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(cipher_aes_decrypt, AesDecrypt)

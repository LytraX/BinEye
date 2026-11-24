// AES encrypt (task 139): the block cipher is OpenSSL 3's (FIPS 197), in one of NIST SP 800-38A's
// modes (ECB, CBC, CTR, CFB128, OFB) or GCM (SP 800-38D). ECB's and CBC's PKCS #7 padding (RFC 5652
// section 6.3) is added here, not by OpenSSL, so the op owns its errors; the other modes take any
// length.
//
// Streaming: OpenSSL takes the pieces as they come (whole blocks for ECB and CBC, a partial one
// held here). Seekable in ECB (a block is its own) and CTR (the counter block of block k is the IV
// plus k, a 128-bit big-endian number): a window at output offset X starts at the block holding X.
// CBC, CFB and OFB chain every block to the one before and aren't (seekableWhen). GCM's tag, its
// second output, is written when the input ends.
//
// The key never reaches an error or a log: errors name modes and lengths, never bytes.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/evp.h"

#include <openssl/crypto.h>

#include <algorithm>
#include <cstring>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::cipher_aes_encrypt;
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

class AesEncrypt : public StreamingOp {
public:
    ~AesEncrypt() override { OPENSSL_cleanse(partial_, sizeof partial_); }

    void begin(OpContext& ctx) override { beginAt(ctx, 0); }

    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        auto mode = spec::readParams(ctx.params).mode;
        if (mode != spec::Mode::ecb && mode != spec::Mode::ctr) return SeekPoint{0, outputOffset};
        uint64_t block = outputOffset / kAesBlock * kAesBlock;
        return SeekPoint{block, outputOffset - block};
    }

    void beginAt(OpContext& ctx, uint64_t inputOffset) override {
        p_ = spec::readParams(ctx.params);
        total_ = inputOffset;
        blocks_ = p_.mode == spec::Mode::ecb || p_.mode == spec::Mode::cbc;
        std::string name = cipher::aesName(modeName(p_.mode), p_.key.size());
        uint8_t iv[kAesBlock] = {};
        switch (p_.mode) {
        case spec::Mode::ecb:
            cipher_.init(name, true, p_.key.data(), nullptr);
            break;
        case spec::Mode::ctr:
            // The counter block of the block at the offset
            std::memcpy(iv, p_.iv.data(), kAesBlock);
            cipher::addToCounter(iv, inputOffset / kAesBlock);
            cipher_.init(name, true, p_.key.data(), iv);
            break;
        case spec::Mode::gcm:
            cipher_.init(name, true, p_.key.data(), p_.nonce.data(), p_.nonce.size());
            cipher_.aad(p_.aad.data(), p_.aad.size());
            break;
        default: // CBC, CFB, OFB: from the start only
            cipher_.init(name, true, p_.key.data(), p_.iv.data());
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
            encrypt(out, p, n);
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
            encrypt(out, partial_, kAesBlock);
            partialLen_ = 0;
        }
        size_t whole = n / kAesBlock * kAesBlock;
        if (whole) encrypt(out, p, whole);
        std::memcpy(partial_, p + whole, n - whole);
        partialLen_ = n - whole;
    }

    void end(OpContext& ctx) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (blocks_) {
            if (p_.padding == spec::Padding::pkcs7) {
                // 1 to 16 bytes of the padding's length: a whole block of 16 after whole blocks
                auto pad = static_cast<uint8_t>(kAesBlock - partialLen_);
                std::memset(partial_ + partialLen_, pad, pad);
                encrypt(out, partial_, kAesBlock);
                partialLen_ = 0;
            } else if (partialLen_) {
                throw InputError(spec::errors::notBlocks, {{"mode", modeName(p_.mode)},
                                                           {"size", std::to_string(total_)},
                                                           {"rest", std::to_string(partialLen_)}});
            }
        }
        if (!cipher_.final()) throw std::runtime_error("OpenSSL failed to end the encryption");
        if (p_.mode == spec::Mode::gcm) {
            uint8_t tag[16];
            cipher_.tag(tag, 16);
            ctx.out(spec::outputs::tag).write(tag, static_cast<size_t>(p_.tagLength));
        }
    }

private:
    // Encrypts into the sink's chunks, a whole number of blocks at a time for ECB and CBC
    void encrypt(ChunkSink& out, const uint8_t* src, size_t n) {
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
    uint8_t partial_[kAesBlock]{};
    size_t partialLen_ = 0;
    uint64_t total_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(cipher_aes_encrypt, AesEncrypt)

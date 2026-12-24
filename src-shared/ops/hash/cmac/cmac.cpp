// CMAC (SP 800-38B, RFC 4493) on AES or Triple DES, streaming. The trimmed OpenSSL has no CMAC of
// its own, so this is the standard's section 6 on OpenSSL's CBC: the message but for its last block
// through CBC with a zero IV, and the last block, masked with one of two subkeys, through it too.
// The last block isn't known before the end, so a whole one is always held back.
#include "bm_ops_gen.h"
#include "cipher/des_keys.h"
#include "cipher/evp.h"
#include "engine/op.h"

#include <algorithm>
#include <cstring>
#include <optional>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::hash_cmac_digest;

struct Kind {
    const char* name;
    size_t key;
    bool aes;
};

Kind kindOf(spec::Cipher c) {
    switch (c) {
    case spec::Cipher::aes128:
        return {"AES-128", 16, true};
    case spec::Cipher::aes192:
        return {"AES-192", 24, true};
    case spec::Cipher::aes256:
        return {"AES-256", 32, true};
    case spec::Cipher::tdes2key:
        return {"3DES with two keys", 16, false};
    case spec::Cipher::tdes3key:
        return {"3DES with three keys", 24, false};
    }
    return {"", 0, true};
}

constexpr size_t kMostBlock = cipher::kAesBlock;
constexpr size_t kPart = 16 * 1024; // encrypted at a time, only to chain

class Cmac : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        Kind kind = kindOf(p.cipher);
        if (p.key.size() != kind.key) {
            OPENSSL_cleanse(p.key.data(), p.key.size());
            throw InputError(spec::errors::keyLength, {{"cipher", kind.name},
                                                       {"need", std::to_string(kind.key)},
                                                       {"size", std::to_string(p.key.size())}});
        }
        block_ = kind.aes ? cipher::kAesBlock : 8;
        uint8_t key[32];
        if (kind.aes)
            std::memcpy(key, p.key.data(), kind.key);
        else
            cipher::desEde3Key(p.key.data(), kind.key, key);
        OPENSSL_cleanse(p.key.data(), p.key.size());

        static const uint8_t zero[kMostBlock] = {};
        cipher::Cipher first;
        first.init(kind.aes ? cipher::aesName("ECB", kind.key) : "DES-EDE3-ECB", true, key,
                   nullptr);
        first.update(whole_, zero, block_);
        doubled(whole_);
        std::memcpy(cut_, whole_, block_);
        doubled(cut_);
        cbc_.emplace();
        cbc_->init(kind.aes ? cipher::aesName("CBC", kind.key) : "DES-EDE3-CBC", true, key, zero);
        OPENSSL_cleanse(key, sizeof key);
    }

    void push(OpContext&, ByteSpan piece) override {
        const uint8_t* p = piece.data;
        size_t n = piece.size;
        if (held_) {
            size_t k = std::min(n, block_ - held_);
            if (k) std::memcpy(last_ + held_, p, k);
            held_ += k;
            p += k;
            n -= k;
            if (!n) return;
            chain(last_, block_);
        }
        // Whole blocks that something follows
        size_t blocks = n ? (n - 1) / block_ * block_ : 0;
        chain(p, blocks);
        held_ = n - blocks;
        if (held_) std::memcpy(last_, p + blocks, held_);
    }

    void end(OpContext& ctx) override {
        const uint8_t* mask = whole_;
        if (held_ < block_) {
            last_[held_] = 0x80;
            std::memset(last_ + held_ + 1, 0, block_ - held_ - 1);
            mask = cut_;
        }
        for (size_t i = 0; i < block_; ++i) last_[i] ^= mask[i];
        uint8_t mac[kMostBlock];
        cbc_->update(mac, last_, block_);
        ctx.out(spec::outputs::out).write(mac, block_);
    }

    ~Cmac() override {
        OPENSSL_cleanse(whole_, sizeof whole_);
        OPENSSL_cleanse(cut_, sizeof cut_);
        // The last block masked: with a known message it gives the subkey away
        OPENSSL_cleanse(last_, sizeof last_);
    }

private:
    // Section 5.3's doubling in GF(2^b), the block as a big-endian number; its time doesn't depend
    // on the bit shifted out
    void doubled(uint8_t* v) const {
        uint8_t top = v[0] >> 7;
        for (size_t i = 0; i + 1 < block_; ++i)
            v[i] = static_cast<uint8_t>(v[i] << 1 | v[i + 1] >> 7);
        uint8_t r = block_ == 16 ? 0x87 : 0x1B;
        v[block_ - 1] = static_cast<uint8_t>(v[block_ - 1] << 1 ^ (r & -top));
    }

    void chain(const uint8_t* p, size_t n) {
        uint8_t out[kPart];
        while (n) {
            size_t k = std::min(n, sizeof out);
            cbc_->update(out, p, k);
            p += k;
            n -= k;
        }
    }

    std::optional<cipher::Cipher> cbc_;
    size_t block_ = 0;
    size_t held_ = 0;
    uint8_t last_[kMostBlock] = {};
    uint8_t whole_[kMostBlock] = {}; // K1: the mask of a last block that is whole
    uint8_t cut_[kMostBlock] = {};   // K2: of one that was cut, and padded
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(hash_cmac_digest, Cmac)

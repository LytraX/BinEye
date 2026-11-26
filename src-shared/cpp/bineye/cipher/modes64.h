// The modes of a 64-bit block cipher written here (task 146: Blowfish), as FIPS 81 and SP 800-38A
// define them for an 8-byte block: ECB, CBC, CFB with s = 64 and OFB. The same interface as
// evp.h's Cipher (update in pieces, as many bytes out as in), so an op runs DES on OpenSSL's modes
// and Blowfish on these with one body (block64_op.h). ECB and CBC take whole blocks; CFB and OFB
// any length, keeping their place in the block between pieces.
#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace bineye::cipher {

enum class Mode64 { ecb, cbc, cfb, ofb };

// `B` has kBlock (8), encryptBlock(in, out) and decryptBlock(in, out); `in` and `out` may be equal
template <typename B>
class Modes64 {
public:
    static constexpr size_t kBlock = 8;

    Modes64() = default;
    Modes64(const Modes64&) = delete;
    Modes64& operator=(const Modes64&) = delete;
    ~Modes64() {
        volatile uint8_t* p = reg_;
        for (size_t i = 0; i < kBlock; ++i) p[i] = 0;
    }

    B& cipher() { return b_; }

    void init(Mode64 mode, bool encrypt, const uint8_t* iv) {
        mode_ = mode;
        encrypt_ = encrypt;
        num_ = 0;
        if (iv) std::memcpy(reg_, iv, kBlock);
    }

    void update(uint8_t* dst, const uint8_t* src, size_t n) {
        switch (mode_) {
        case Mode64::ecb:
            for (; n >= kBlock; n -= kBlock, src += kBlock, dst += kBlock)
                encrypt_ ? b_.encryptBlock(src, dst) : b_.decryptBlock(src, dst);
            break;
        case Mode64::cbc:
            for (; n >= kBlock; n -= kBlock, src += kBlock, dst += kBlock) {
                if (encrypt_) {
                    for (size_t i = 0; i < kBlock; ++i) reg_[i] ^= src[i];
                    b_.encryptBlock(reg_, reg_);
                    std::memcpy(dst, reg_, kBlock);
                } else {
                    uint8_t c[kBlock];
                    std::memcpy(c, src, kBlock);
                    b_.decryptBlock(src, dst);
                    for (size_t i = 0; i < kBlock; ++i) dst[i] ^= reg_[i];
                    std::memcpy(reg_, c, kBlock);
                }
            }
            break;
        case Mode64::cfb:
            // The register is the last ciphertext block; its encryption is the keystream
            for (size_t i = 0; i < n; ++i) {
                if (num_ == 0) b_.encryptBlock(reg_, ks_);
                uint8_t c = encrypt_ ? static_cast<uint8_t>(src[i] ^ ks_[num_]) : src[i];
                dst[i] = encrypt_ ? c : static_cast<uint8_t>(src[i] ^ ks_[num_]);
                reg_[num_] = c;
                num_ = (num_ + 1) % kBlock;
            }
            break;
        case Mode64::ofb:
            // The register is encrypted again for each block of keystream
            for (size_t i = 0; i < n; ++i) {
                if (num_ == 0) b_.encryptBlock(reg_, reg_);
                dst[i] = static_cast<uint8_t>(src[i] ^ reg_[num_]);
                num_ = (num_ + 1) % kBlock;
            }
            break;
        }
    }

private:
    B b_;
    Mode64 mode_ = Mode64::ecb;
    bool encrypt_ = true;
    uint8_t reg_[kBlock]{};
    uint8_t ks_[kBlock]{};
    size_t num_ = 0;
};

} // namespace bineye::cipher

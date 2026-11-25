#pragma once
// ZIP's encryption (task 141 fix 1; ENGINE.md, "Archives", encrypted entries), decrypting only.
// Header-only, for Extract file (and its fuzz target), which links OpenSSL.
//
// - Traditional PKWARE encryption ("ZipCrypto", APPNOTE 6.3.10 section 6.1): three 32-bit keys
//   from the password through CRC-32's table (6.1.5), a stream of bytes from them, and a 12-byte
//   header first whose last byte is a check: the CRC-32's high byte, or with bit 3 (a data
//   descriptor) the DOS time's high byte (6.1.6). Our own code: it's the CRC-32 key schedule.
// - WinZip AES (AE-1 and AE-2, method 99 and the 0x9901 extra field, AES-128, 192 and 256): a salt
//   of 8, 12 or 16 bytes and a 2-byte password verifier before the data, a 10-byte authentication
//   code after it. PBKDF2-HMAC-SHA1 at 1,000 iterations gives the AES key, the HMAC key and the
//   verifier; the data is AES-CTR with a little-endian counter from 1 (WinZip's, not SP 800-38A's
//   big-endian one), so the counter blocks are made here and encrypted by OpenSSL's AES-ECB; the
//   code is HMAC-SHA1 of the encrypted data, its first 10 bytes. OpenSSL's AES and SHA-1 (the
//   trimmed build's), hash/digest.h's HMAC and PBKDF2 on them.
//
// The password is the caller's bytes; the keys are cleared when an object goes.
#include "cipher/evp.h"
#include "core/crc32.h"
#include "hash/digest.h"

#include <openssl/crypto.h>

#include <array>
#include <cstdint>
#include <cstring>
#include <vector>

namespace bineye::compress::zipcrypt {

// ---- ZipCrypto ----------------------------------------------------------------------------------

constexpr size_t kZipCryptoHeader = 12;

class ZipCrypto {
public:
    explicit ZipCrypto(const std::vector<uint8_t>& password) {
        for (uint8_t c : password) update(c);
    }
    ~ZipCrypto() { OPENSSL_cleanse(k_, sizeof k_); }
    ZipCrypto(const ZipCrypto&) = delete;
    ZipCrypto& operator=(const ZipCrypto&) = delete;

    // Decrypts n bytes in place, in order
    void decrypt(uint8_t* p, size_t n) {
        for (size_t i = 0; i < n; ++i) {
            uint32_t t = (k_[2] | 2) & 0xFFFF;
            uint8_t c = static_cast<uint8_t>(p[i] ^ static_cast<uint8_t>((t * (t ^ 1)) >> 8));
            p[i] = c;
            update(c);
        }
    }

    // The 12-byte header decrypted: whether its last byte is the check (`check`: the CRC-32's
    // high byte, or the DOS time's with bit 3)
    bool header(const uint8_t* h, uint8_t check) {
        uint8_t b[kZipCryptoHeader];
        std::memcpy(b, h, sizeof b);
        decrypt(b, sizeof b);
        bool ok = b[11] == check;
        OPENSSL_cleanse(b, sizeof b);
        return ok;
    }

private:
    static uint32_t crc(uint32_t k, uint8_t c) {
        // CRC-32's table step without its inversions (APPNOTE 6.1.5's crc32(k, c))
        return ~crc32Update(~k, &c, 1);
    }
    void update(uint8_t c) {
        k_[0] = crc(k_[0], c);
        k_[1] = (k_[1] + (k_[0] & 0xFF)) * 134775813u + 1;
        k_[2] = crc(k_[2], static_cast<uint8_t>(k_[1] >> 24));
    }
    uint32_t k_[3] = {305419896u, 591751049u, 878082192u};
};

// ---- WinZip AES ---------------------------------------------------------------------------------

constexpr size_t kAesVerifier = 2, kAesMac = 10;
constexpr uint64_t kAesIterations = 1000;

// The salt's length for a strength of 1, 2 or 3 (AES-128, 192, 256): half the key's
inline size_t aesSalt(int strength) {
    return static_cast<size_t>(4 + 4 * strength);
}
inline size_t aesKey(int strength) {
    return static_cast<size_t>(8 + 8 * strength);
}

class WinZipAes {
public:
    // The keys from the password and salt; verifier() says whether the password is the one
    WinZipAes(const std::vector<uint8_t>& password, const uint8_t* salt, int strength)
        : keyLen_(aesKey(strength)) {
        hash::Pbkdf2 kdf("SHA1", password, std::vector<uint8_t>(salt, salt + aesSalt(strength)),
                         kAesIterations, 2 * keyLen_ + kAesVerifier);
        kdf.run(UINT64_MAX);
        derived_ = kdf.key();
        cipher_.init(cipher::aesName("ECB", keyLen_), true, derived_.data(), nullptr);
        hmac_ = std::make_unique<hash::Hmac>("SHA1", derived_.data() + keyLen_, keyLen_);
    }
    ~WinZipAes() {
        OPENSSL_cleanse(derived_.data(), derived_.size());
        OPENSSL_cleanse(stream_.data(), stream_.size());
    }
    WinZipAes(const WinZipAes&) = delete;
    WinZipAes& operator=(const WinZipAes&) = delete;

    bool verifier(const uint8_t* v) const {
        return CRYPTO_memcmp(v, derived_.data() + 2 * keyLen_, kAesVerifier) == 0;
    }

    // The authentication code's input: the encrypted data, in order
    void authenticate(const uint8_t* p, size_t n) { hmac_->update(p, n); }
    // Whether the code is the one stored (its 10 bytes), once all the data went through
    bool code(const uint8_t* stored) {
        uint8_t m[EVP_MAX_MD_SIZE];
        hmac_->final(m);
        bool ok = CRYPTO_memcmp(m, stored, kAesMac) == 0;
        OPENSSL_cleanse(m, sizeof m);
        return ok;
    }

    // Decrypts n bytes in place, in order: AES-CTR, the counter little-endian from 1
    void decrypt(uint8_t* p, size_t n) {
        while (n) {
            if (used_ == kStream) refill();
            size_t k = std::min(n, kStream - used_);
            for (size_t i = 0; i < k; ++i) p[i] ^= stream_[used_ + i];
            used_ += k;
            p += k;
            n -= k;
        }
    }

private:
    static constexpr size_t kBlocks = 1024, kStream = kBlocks * cipher::kAesBlock;

    void refill() {
        // The next counter blocks, encrypted at once
        for (size_t b = 0; b < kBlocks; ++b) {
            ++counter_;
            uint8_t* c = stream_.data() + b * cipher::kAesBlock;
            std::memset(c, 0, cipher::kAesBlock);
            for (int i = 0; i < 8; ++i) c[i] = static_cast<uint8_t>(counter_ >> (8 * i));
        }
        cipher_.update(stream_.data(), stream_.data(), kStream);
        used_ = 0;
    }

    size_t keyLen_;
    std::vector<uint8_t> derived_;
    cipher::Cipher cipher_;
    std::unique_ptr<hash::Hmac> hmac_;
    std::array<uint8_t, kStream> stream_{};
    size_t used_ = kStream;
    uint64_t counter_ = 0;
};

} // namespace bineye::compress::zipcrypt

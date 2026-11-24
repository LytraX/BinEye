// The ciphers' shared pieces (task 139, ENGINE.md "AES, ChaCha20 and the AEADs"): one OpenSSL
// cipher context, fetched by name from the trimmed OpenSSL, and CTR's counter block. Header-only,
// for the ops in src-shared/ops/cipher, which link OpenSSL.
//
// The ops feed it pieces of any size. The block modes (ECB, CBC) are fed whole blocks only, with
// OpenSSL's padding off: the ops own their padding and its errors. The stream modes (CTR, CFB,
// OFB, GCM, ChaCha20) give as many bytes as they take, at once.
//
// A key never reaches an error or a log: the context is set up from it, and the op clears its copy.
#pragma once

#include <openssl/core_names.h>
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/params.h>

#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <string>

namespace bineye::cipher {

constexpr size_t kAesBlock = 16;

// OpenSSL's name of AES in a mode ("ECB", "CBC", "CTR", "GCM", "CFB", "OFB") with a key of 16, 24
// or 32 bytes: "AES-128-CBC". CFB is CFB128 (SP 800-38A's CFB with s = 128)
inline std::string aesName(const char* mode, size_t keyBytes) {
    return "AES-" + std::to_string(keyBytes * 8) + "-" + mode;
}

// One cipher context: fetched by name, set up once, then fed
class Cipher {
public:
    Cipher() = default;
    Cipher(const Cipher&) = delete;
    Cipher& operator=(const Cipher&) = delete;
    ~Cipher() {
        if (ctx_) EVP_CIPHER_CTX_free(ctx_);
        if (cipher_) EVP_CIPHER_free(cipher_);
    }

    // Sets it up to encrypt or decrypt. `ivLength` other than the cipher's own is an AEAD's nonce
    // length (GCM's, any from 1); 0 for none
    void init(const std::string& name, bool encrypt, const uint8_t* key, const uint8_t* iv,
              size_t ivLength = 0) {
        cipher_ = EVP_CIPHER_fetch(nullptr, name.c_str(), nullptr);
        ctx_ = EVP_CIPHER_CTX_new();
        if (!cipher_ || !ctx_) throw std::runtime_error("OpenSSL has no " + name);
        encrypt_ = encrypt;
        if (EVP_CipherInit_ex2(ctx_, cipher_, nullptr, nullptr, encrypt ? 1 : 0, nullptr) != 1)
            throw std::runtime_error("OpenSSL refused the cipher context");
        if (ivLength && static_cast<int>(ivLength) != EVP_CIPHER_get_iv_length(cipher_)) {
            size_t n = ivLength;
            OSSL_PARAM ps[] = {OSSL_PARAM_construct_size_t(OSSL_CIPHER_PARAM_AEAD_IVLEN, &n),
                               OSSL_PARAM_construct_end()};
            if (EVP_CIPHER_CTX_set_params(ctx_, ps) != 1)
                throw std::runtime_error("OpenSSL refused the nonce's length");
        }
        if (EVP_CipherInit_ex2(ctx_, nullptr, key, iv, encrypt ? 1 : 0, nullptr) != 1)
            throw std::runtime_error("OpenSSL refused the key or IV");
        EVP_CIPHER_CTX_set_padding(ctx_, 0);
    }

    // `n` bytes from `src` into `dst` (as many out as in: whole blocks for ECB and CBC)
    void update(uint8_t* dst, const uint8_t* src, size_t n) {
        while (n) {
            int part = static_cast<int>(n > (1u << 30) ? (1u << 30) : n);
            int got = 0;
            if (EVP_CipherUpdate(ctx_, dst, &got, src, part) != 1 || got != part)
                throw std::runtime_error("OpenSSL failed to encrypt or decrypt");
            dst += part;
            src += part;
            n -= static_cast<size_t>(part);
        }
    }

    // An AEAD's associated data, before the first update
    void aad(const uint8_t* data, size_t n) {
        while (n) {
            int part = static_cast<int>(n > (1u << 30) ? (1u << 30) : n);
            int got = 0;
            if (EVP_CipherUpdate(ctx_, nullptr, &got, data, part) != 1)
                throw std::runtime_error("OpenSSL refused the associated data");
            data += part;
            n -= static_cast<size_t>(part);
        }
    }

    // The expected tag, for an AEAD's decryption: before final()
    void expectTag(const uint8_t* tag, size_t n) {
        OSSL_PARAM ps[] = {OSSL_PARAM_construct_octet_string(OSSL_CIPHER_PARAM_AEAD_TAG,
                                                             const_cast<uint8_t*>(tag), n),
                           OSSL_PARAM_construct_end()};
        if (EVP_CIPHER_CTX_set_params(ctx_, ps) != 1)
            throw std::runtime_error("OpenSSL refused the tag");
    }

    // Ends it: false when an AEAD's decryption found the tag different. Nothing is left over (no
    // padding, whole blocks only)
    bool final() {
        uint8_t rest[32];
        int got = 0;
        return EVP_CipherFinal_ex(ctx_, rest, &got) == 1 && got == 0;
    }

    // An AEAD's tag after an encryption's final(): its first `n` bytes
    void tag(uint8_t* out, size_t n) {
        OSSL_PARAM ps[] = {OSSL_PARAM_construct_octet_string(OSSL_CIPHER_PARAM_AEAD_TAG, out, n),
                           OSSL_PARAM_construct_end()};
        if (EVP_CIPHER_CTX_get_params(ctx_, ps) != 1)
            throw std::runtime_error("OpenSSL gave no tag");
    }

private:
    EVP_CIPHER* cipher_ = nullptr;
    EVP_CIPHER_CTX* ctx_ = nullptr;
    bool encrypt_ = true;
};

// CTR's counter block plus `n` blocks: a 128-bit big-endian number, modulo 2^128 (SP 800-38A
// appendix B.1's standard incrementing function, as OpenSSL counts)
inline void addToCounter(uint8_t block[kAesBlock], uint64_t n) {
    for (int i = static_cast<int>(kAesBlock) - 1; i >= 0 && n; --i) {
        uint64_t sum = static_cast<uint64_t>(block[i]) + (n & 0xff);
        block[i] = static_cast<uint8_t>(sum);
        n = (n >> 8) + (sum >> 8);
    }
}

} // namespace bineye::cipher

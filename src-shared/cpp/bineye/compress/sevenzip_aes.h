#pragma once
// 7zAES (task 147; 7zFormat.txt's Methods, 06F10701; ENGINE.md, "7z and RAR", Encryption): the
// key is SHA-256 over 2^NumCyclesPower rounds of the salt, the password in UTF-16LE and the round's
// number (8 bytes, little-endian); the data is AES-256 in CBC with the coder's IV, no padding.
// NumCyclesPower 0x3F means no hashing: the key is the salt and the password, zero-padded to 32
// bytes. On OpenSSL, which the ops link (archive.h's Secret): header-only, for the ops' TUs.
//
// The coder's properties: a byte (bits 0 to 5 the power; bit 7 a salt, bit 6 an IV), and when
// either bit is set a second byte (the high nibble adds to the salt's size, the low to the IV's),
// then the salt and the IV.
#include "compress/sevenzip.h"
#include "text/unicode.h"

#include <openssl/crypto.h>
#include <openssl/evp.h>

#include <cstdint>
#include <cstring>
#include <vector>

namespace bineye::compress::archive {

// 7zAES's key and IV from the password and the coder's properties (task 147 fix 1: apart, so an
// entry's data is decrypted in steps). The key is cleansed by the caller
inline SevenZipKey sevenZipKey(const std::vector<uint8_t>& password,
                               const std::vector<uint8_t>& props, uint8_t key[32], uint8_t iv[16]) {
    if (props.empty()) return SevenZipKey::BadProps;
    uint8_t b0 = props[0];
    unsigned power = b0 & 0x3F;
    std::vector<uint8_t> salt;
    std::memset(iv, 0, 16);
    if (b0 & 0xC0) {
        if (props.size() < 2) return SevenZipKey::BadProps;
        uint8_t b1 = props[1];
        size_t saltSize = ((b0 >> 7) & 1) + (b1 >> 4);
        size_t ivSize = ((b0 >> 6) & 1) + (b1 & 0x0F);
        if (ivSize > 16 || 2 + saltSize + ivSize > props.size()) return SevenZipKey::BadProps;
        salt.assign(props.begin() + 2, props.begin() + 2 + static_cast<long>(saltSize));
        std::memcpy(iv, props.data() + 2 + saltSize, ivSize);
    }
    if (power != 0x3F && power > kSevenZipMaxCyclesPower) return SevenZipKey::TooManyRounds;
    // The password: 7-Zip's is text, given here as UTF-8 bytes (Extract file's Password, through
    // Encode text's chip), so UTF-16LE from them
    std::vector<uint8_t> pw;
    for (size_t i = 0; i < password.size();) {
        unicode::Decoded d = unicode::decode(password.data() + i, password.size() - i);
        if (!d.valid) {
            OPENSSL_cleanse(pw.data(), pw.size());
            return SevenZipKey::PasswordNotUtf8;
        }
        uint32_t c = d.cp;
        i += static_cast<size_t>(d.len);
        if (c >= 0x10000) {
            c -= 0x10000;
            uint16_t hi = static_cast<uint16_t>(0xD800 + (c >> 10)),
                     lo = static_cast<uint16_t>(0xDC00 + (c & 0x3FF));
            pw.push_back(static_cast<uint8_t>(hi));
            pw.push_back(static_cast<uint8_t>(hi >> 8));
            pw.push_back(static_cast<uint8_t>(lo));
            pw.push_back(static_cast<uint8_t>(lo >> 8));
        } else {
            pw.push_back(static_cast<uint8_t>(c));
            pw.push_back(static_cast<uint8_t>(c >> 8));
        }
    }
    std::memset(key, 0, 32);
    if (power == 0x3F) {
        size_t k = 0;
        for (uint8_t b : salt)
            if (k < 32) key[k++] = b;
        for (uint8_t b : pw)
            if (k < 32) key[k++] = b;
    } else {
        EVP_MD_CTX* md = EVP_MD_CTX_new();
        EVP_DigestInit_ex(md, EVP_sha256(), nullptr);
        uint8_t counter[8] = {};
        uint64_t rounds = uint64_t{1} << power;
        for (uint64_t r = 0; r < rounds; ++r) {
            if (!salt.empty()) EVP_DigestUpdate(md, salt.data(), salt.size());
            if (!pw.empty()) EVP_DigestUpdate(md, pw.data(), pw.size());
            EVP_DigestUpdate(md, counter, sizeof counter);
            for (int i = 0; i < 8 && ++counter[i] == 0; ++i) {
            }
        }
        unsigned n = 0;
        EVP_DigestFinal_ex(md, key, &n);
        EVP_MD_CTX_free(md);
    }
    OPENSSL_cleanse(pw.data(), pw.size());
    return SevenZipKey::Ok;
}

// The whole of `data` decrypted in place (a packed header)
inline int sevenZipDecrypt(const std::vector<uint8_t>& password, const std::vector<uint8_t>& props,
                           std::vector<uint8_t>& data) {
    uint8_t key[32], iv[16];
    SevenZipKey k = sevenZipKey(password, props, key, iv);
    if (k == SevenZipKey::Ok && data.size() % 16) k = SevenZipKey::BadLength;
    if (k != SevenZipKey::Ok) {
        OPENSSL_cleanse(key, sizeof key);
        return static_cast<int>(k);
    }
    EVP_CIPHER_CTX* c = EVP_CIPHER_CTX_new();
    int ok = EVP_DecryptInit_ex(c, EVP_aes_256_cbc(), nullptr, key, iv);
    EVP_CIPHER_CTX_set_padding(c, 0);
    int n1 = 0, n2 = 0;
    if (ok && !data.empty())
        ok = EVP_DecryptUpdate(c, data.data(), &n1, data.data(), static_cast<int>(data.size()));
    if (ok) ok = EVP_DecryptFinal_ex(c, data.data() + n1, &n2);
    EVP_CIPHER_CTX_free(c);
    OPENSSL_cleanse(key, sizeof key);
    return static_cast<int>(ok ? SevenZipKey::Ok : SevenZipKey::BadLength);
}

} // namespace bineye::compress::archive

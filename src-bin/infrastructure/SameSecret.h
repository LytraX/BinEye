#pragma once

#include <cstddef>
#include <string>

/**
 * Whether what a request gave is the secret, in a time that depends only on the length given: a
 * plain compare stops at the first byte that differs, so its time says how many were right. Here,
 * not OpenSSL's CRYPTO_memcmp: a build without BitsMixer's engine has no OpenSSL
 */
inline bool isSameSecret(const std::string& given, const std::string& secret) {
    // Volatile, or a compiler may stop at the first difference after all
    volatile unsigned char different = given.size() == secret.size() ? 0 : 1;
    for (std::size_t i = 0; i < given.size(); ++i) {
        const char right = secret.empty() ? 0 : secret[i % secret.size()];
        different = static_cast<unsigned char>(different | (given[i] ^ right));
    }
    return different == 0 && !secret.empty();
}

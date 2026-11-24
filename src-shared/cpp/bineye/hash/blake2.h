// BLAKE2b and BLAKE2s on OpenSSL (task 136): the digest with its size set, or the MAC with a key, a
// salt and a personalisation. Header-only, for the two ops.
#pragma once

#include "hash/digest.h"

#include <openssl/core_names.h>
#include <openssl/evp.h>
#include <openssl/params.h>

#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

namespace bineye::hash {

class Blake2 {
public:
    Blake2() = default;
    Blake2(const Blake2&) = delete;
    Blake2& operator=(const Blake2&) = delete;
    ~Blake2() {
        if (mac_) EVP_MAC_CTX_free(mac_);
        if (macAlg_) EVP_MAC_free(macAlg_);
    }
    void begin(const char* digest, const char* mac, size_t size, std::vector<uint8_t> key,
               std::vector<uint8_t> salt, std::vector<uint8_t> person) {
        size_ = size;
        if (key.empty()) {
            unsigned s = static_cast<unsigned>(size);
            OSSL_PARAM params[] = {OSSL_PARAM_construct_uint(OSSL_DIGEST_PARAM_SIZE, &s),
                                   OSSL_PARAM_construct_end()};
            d_.emplace(digest, params);
            return;
        }
        macAlg_ = EVP_MAC_fetch(nullptr, mac, nullptr);
        if (!macAlg_) throw std::runtime_error(std::string("OpenSSL has no ") + mac);
        mac_ = EVP_MAC_CTX_new(macAlg_);
        if (!mac_) throw std::bad_alloc();
        OSSL_PARAM params[4];
        size_t n = 0;
        params[n++] = OSSL_PARAM_construct_size_t(OSSL_MAC_PARAM_SIZE, &size_);
        if (!salt.empty())
            params[n++] =
                OSSL_PARAM_construct_octet_string(OSSL_MAC_PARAM_SALT, salt.data(), salt.size());
        if (!person.empty())
            params[n++] = OSSL_PARAM_construct_octet_string(OSSL_MAC_PARAM_CUSTOM, person.data(),
                                                            person.size());
        params[n] = OSSL_PARAM_construct_end();
        check(EVP_MAC_init(mac_, key.data(), key.size(), params), "BLAKE2 MAC init");
        OPENSSL_cleanse(key.data(), key.size());
    }
    void update(const uint8_t* p, size_t n) {
        if (!n) return;
        if (d_)
            d_->update(p, n);
        else
            check(EVP_MAC_update(mac_, p, n), "BLAKE2 MAC update");
    }
    std::vector<uint8_t> final() {
        if (d_) return d_->final();
        std::vector<uint8_t> out(size_);
        size_t got = 0;
        check(EVP_MAC_final(mac_, out.data(), &got, out.size()), "BLAKE2 MAC final");
        out.resize(got);
        return out;
    }

private:
    size_t size_ = 0;
    std::optional<Digest> d_;
    EVP_MAC* macAlg_ = nullptr;
    EVP_MAC_CTX* mac_ = nullptr;
};

} // namespace bineye::hash

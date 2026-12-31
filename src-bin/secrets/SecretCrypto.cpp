#include "SecretCrypto.h"

#include "cipher/evp.h"
#include "hash/argon2.h"
#include "hash/digest.h"

#include <openssl/rand.h>

#include <stdexcept>

namespace bineye::secrets {

namespace {

const uint8_t* bytesOf(std::string_view text) {
    return reinterpret_cast<const uint8_t*>(text.data());
}

std::vector<uint8_t> copyOf(std::string_view text) {
    return {bytesOf(text), bytesOf(text) + text.size()};
}

const std::string kCipher = "AES-256-GCM";

void checkSizes(std::string_view key, std::string_view nonce) {
    if (key.size() != kKeyBytes || nonce.size() != kNonceBytes)
        throw std::invalid_argument("a key or a nonce of the wrong size");
}

} // namespace

void wipe(void* data, size_t size) {
    if (data && size) OPENSSL_cleanse(data, size);
}

std::string randomBytes(size_t size) {
    std::string bytes(size, '\0');
    if (RAND_bytes(reinterpret_cast<uint8_t*>(bytes.data()), static_cast<int>(size)) != 1)
        throw std::runtime_error("the system gave no random bytes");
    return bytes;
}

SecretBytes randomKey() {
    SecretBytes key(kKeyBytes);
    if (RAND_priv_bytes(reinterpret_cast<uint8_t*>(key.data()), static_cast<int>(key.size())) != 1)
        throw std::runtime_error("the system gave no random bytes");
    return key;
}

std::string seal(std::string_view key, std::string_view nonce, std::string_view associated,
                 std::string_view plain) {
    checkSizes(key, nonce);
    cipher::Cipher aes;
    aes.init(kCipher, true, bytesOf(key), bytesOf(nonce));
    aes.aad(bytesOf(associated), associated.size());
    std::string sealed(plain.size() + kTagBytes, '\0');
    auto* out = reinterpret_cast<uint8_t*>(sealed.data());
    aes.update(out, bytesOf(plain), plain.size());
    if (!aes.final()) throw std::runtime_error("OpenSSL failed to encrypt");
    aes.tag(out + plain.size(), kTagBytes);
    return sealed;
}

bool open(std::string_view key, std::string_view nonce, std::string_view associated,
          std::string_view sealed, SecretBytes& plain) {
    checkSizes(key, nonce);
    plain.clear();
    if (sealed.size() < kTagBytes) return false;
    const size_t size = sealed.size() - kTagBytes;
    cipher::Cipher aes;
    aes.init(kCipher, false, bytesOf(key), bytesOf(nonce));
    aes.aad(bytesOf(associated), associated.size());
    SecretBytes out(size);
    aes.update(reinterpret_cast<uint8_t*>(out.data()), bytesOf(sealed), size);
    aes.expectTag(bytesOf(sealed) + size, kTagBytes);
    if (!aes.final()) return false;
    plain = std::move(out);
    return true;
}

bool isWithinBounds(const PasswordSettings& s) {
    return s.passes >= 1 && s.passes <= kMostPasses && s.lanes >= 1 && s.lanes <= kMostLanes &&
           s.memory >= 8 * s.lanes && s.memory <= kMostMemory && s.salt.size() >= 8 &&
           s.salt.size() <= 64;
}

SecretBytes keyOfPassword(std::string_view password, const PasswordSettings& settings,
                          const std::function<bool()>& stopped) {
    if (!isWithinBounds(settings)) throw std::invalid_argument("Argon2id's settings");
    std::vector<uint8_t> given = copyOf(password);
    struct Wiped {
        std::vector<uint8_t>& bytes;
        ~Wiped() { wipe(bytes.data(), bytes.size()); }
    } const wiped{given};
    hash::Argon2Settings s;
    s.memory = settings.memory;
    s.passes = settings.passes;
    s.lanes = settings.lanes;
    s.length = kKeyBytes;
    hash::Argon2 argon2(s, given, copyOf(settings.salt), {}, {});
    // Some milliseconds' work between two looks
    while (!argon2.run(16 * 1024))
        if (stopped && stopped()) return {};
    std::vector<uint8_t> tag = argon2.tag();
    SecretBytes key(tag.begin(), tag.end());
    wipe(tag.data(), tag.size());
    return key;
}

SecretBytes keyOfBytes(std::string_view material, std::string_view salt, std::string_view info) {
    static_assert(kKeyBytes == 32, "one block of HMAC-SHA-256 is the whole key");
    SecretBytes extracted(kKeyBytes), key(kKeyBytes);
    hash::Hmac extract("SHA2-256", bytesOf(salt), salt.size());
    extract.mac(bytesOf(material), material.size(), reinterpret_cast<uint8_t*>(extracted.data()));
    hash::Hmac expand("SHA2-256", reinterpret_cast<const uint8_t*>(extracted.data()),
                      extracted.size());
    const std::string block = std::string(info) + '\x01';
    expand.mac(bytesOf(block), block.size(), reinterpret_cast<uint8_t*>(key.data()));
    return key;
}

} // namespace bineye::secrets

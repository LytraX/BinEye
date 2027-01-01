#include "secrets/crypto.h"

#include "cipher/evp.h"
#include "hash/argon2.h"
#include "hash/digest.h"

#include <openssl/evp.h>
#include <openssl/rand.h>

#include <algorithm>
#include <climits>
#include <stdexcept>
#include <utility>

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

struct PasswordKey::Work {
    hash::Argon2 argon2;
};

PasswordKey::PasswordKey(std::string_view password, const PasswordSettings& settings) {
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
    work_ = std::unique_ptr<Work>(new Work{{s, given, copyOf(settings.salt), {}, {}}});
}
PasswordKey::~PasswordKey() = default;

bool PasswordKey::run(uint32_t kib) {
    return work_->argon2.run(kib);
}

SecretBytes PasswordKey::key() const {
    std::vector<uint8_t> tag = work_->argon2.tag();
    SecretBytes key(tag.begin(), tag.end());
    wipe(tag.data(), tag.size());
    return key;
}

SecretBytes keyOfPassword(std::string_view password, const PasswordSettings& settings,
                          const std::function<bool()>& stopped) {
    PasswordKey made(password, settings);
    // Some milliseconds' work between two looks
    while (!made.run(16 * 1024))
        if (stopped && stopped()) return {};
    return made.key();
}

SecretBytes keyOfBytes(std::string_view material, std::string_view salt, std::string_view info) {
    static_assert(kKeyBytes == 32, "one block of HMAC-SHA-256 is the whole key");
    // Room for the largest digest: a compiler can't tell which one a name stands for, and GCC 12
    // refuses a smaller buffer
    SecretBytes extracted(EVP_MAX_MD_SIZE), key(EVP_MAX_MD_SIZE);
    hash::Hmac extract("SHA2-256", bytesOf(salt), salt.size());
    extract.mac(bytesOf(material), material.size(), reinterpret_cast<uint8_t*>(extracted.data()));
    extracted.resize(kKeyBytes);
    hash::Hmac expand("SHA2-256", reinterpret_cast<const uint8_t*>(extracted.data()),
                      extracted.size());
    const std::string block = std::string(info) + '\x01';
    expand.mac(bytesOf(block), block.size(), reinterpret_cast<uint8_t*>(key.data()));
    key.resize(kKeyBytes);
    return key;
}

std::string toBase64(std::string_view bytes) {
    // With the zero that OpenSSL ends it with
    std::string text(4 * ((bytes.size() + 2) / 3) + 1, '\0');
    EVP_EncodeBlock(reinterpret_cast<uint8_t*>(text.data()), bytesOf(bytes),
                    static_cast<int>(bytes.size()));
    text.pop_back();
    return text;
}

std::optional<std::string> fromBase64(std::string_view text) {
    if (text.size() % 4 || text.size() > INT_MAX) return std::nullopt;
    std::string bytes(text.size() / 4 * 3, '\0');
    const int size = EVP_DecodeBlock(reinterpret_cast<uint8_t*>(bytes.data()), bytesOf(text),
                                     static_cast<int>(text.size()));
    if (size < 0) return std::nullopt;
    // It counts the padding's bytes too
    const auto end = text.find_last_not_of('=');
    const size_t padding = text.size() - (end == std::string_view::npos ? 0 : end + 1);
    if (padding > 2) return std::nullopt;
    bytes.resize(static_cast<size_t>(size) - padding);
    if (toBase64(bytes) != text) return std::nullopt;
    return bytes;
}

bool isSecretName(std::string_view name) {
    const auto isLetter = [](char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_';
    };
    const auto isDigit = [](char c) { return c >= '0' && c <= '9'; };
    return !name.empty() && name.size() <= 64 && isLetter(name.front()) &&
           std::all_of(name.begin(), name.end(), [&](char c) { return isLetter(c) || isDigit(c); });
}

} // namespace bineye::secrets

#pragma once
// What secrets are encrypted with, on this device and in a document, on the engine's trimmed
// OpenSSL. C++17 with nothing of the engine or of OpenSSL in sight: the desktop host includes it
// and links the library.
#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::secrets {

/// Overwritten in a way no compiler leaves out
void wipe(void* data, size_t size);

template <typename T>
struct WipingAllocator {
    using value_type = T;
    WipingAllocator() = default;
    template <typename U>
    WipingAllocator(const WipingAllocator<U>&) {}
    T* allocate(size_t n) { return std::allocator<T>().allocate(n); }
    void deallocate(T* p, size_t n) {
        wipe(p, n * sizeof(T));
        std::allocator<T>().deallocate(p, n);
    }
    template <typename U>
    bool operator==(const WipingAllocator<U>&) const {
        return true;
    }
    template <typename U>
    bool operator!=(const WipingAllocator<U>&) const {
        return false;
    }
};

/// A key, or a text with a value in it: every buffer it ever had is wiped as it's given back. A
/// std::string would keep a short one inside itself, where no allocator sees it
using SecretBytes = std::vector<char, WipingAllocator<char>>;

inline std::string_view view(const SecretBytes& bytes) {
    return {bytes.data(), bytes.size()};
}
inline void append(SecretBytes& to, std::string_view text) {
    to.insert(to.end(), text.begin(), text.end());
}
inline SecretBytes secretBytes(std::string_view text) {
    return {text.begin(), text.end()};
}

constexpr size_t kKeyBytes = 32;
constexpr size_t kNonceBytes = 12;
constexpr size_t kTagBytes = 16;

std::string randomBytes(size_t size);
SecretBytes randomKey();

/// AES-256-GCM: the encrypted bytes with their tag behind them
std::string seal(std::string_view key, std::string_view nonce, std::string_view associated,
                 std::string_view plain);
/// False when the key, or any byte of the rest, isn't the one it was encrypted with
bool open(std::string_view key, std::string_view nonce, std::string_view associated,
          std::string_view sealed, SecretBytes& plain);

/// Argon2id's (RFC 9106)
struct PasswordSettings {
    uint32_t memory = 64 * 1024; // KiB
    uint32_t passes = 3;
    uint32_t lanes = 4;
    std::string salt;
};

/// What a file may ask for: more would hold the computer up, or have no memory
constexpr uint32_t kMostMemory = 1024 * 1024; // KiB
constexpr uint32_t kMostPasses = 16;
constexpr uint32_t kMostLanes = 16;
bool isWithinBounds(const PasswordSettings& settings);

/// Argon2id a step at a time, for who has something else to do between two of them. Throws
/// std::bad_alloc without the memory for it
class PasswordKey {
public:
    PasswordKey(std::string_view password, const PasswordSettings& settings);
    ~PasswordKey();
    /// Fills about that much of its memory; true once the key is there
    bool run(uint32_t kib);
    SecretBytes key() const;

private:
    struct Work;
    std::unique_ptr<Work> work_;
};

/// Empty when `stopped` said so on the way. Throws std::bad_alloc without the memory for it
SecretBytes keyOfPassword(std::string_view password, const PasswordSettings& settings,
                          const std::function<bool()>& stopped);

/// HKDF-SHA-256 (RFC 5869): a key of `kKeyBytes` from more, or fewer, bytes than a key has
SecretBytes keyOfBytes(std::string_view material, std::string_view salt, std::string_view info);

/// Base64 with its padding. Read only as it's written here, so that no changed character goes
/// unseen
std::string toBase64(std::string_view bytes);
std::optional<std::string> fromBase64(std::string_view text);

/// A Secret's rule for its name
bool isSecretName(std::string_view name);

} // namespace bineye::secrets

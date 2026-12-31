#pragma once
// The file of the secrets kept on this device (docs/en/architecture/formats/DEVICE_SECRETS.md): its
// text read and written, and its values opened with a key. No disk and no system's key here. C++17
#include "SecretCrypto.h"

#include <cstdint>
#include <map>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::secrets {

/// How the key is kept, and what that needs
struct Keeper {
    /// The master password's, or "" for the system's
    bool isPassword = false;
    PasswordSettings password;
    /// Which system: SystemKey's kind
    std::string system;
    /// What the system gave to have the key back by; only some do
    std::string blob;
};

struct Entry {
    std::string id;
    std::string name;
    /// Milliseconds since 1970
    uint64_t changed = 0;
    /// What this version doesn't know of it, as text: `, "name": value` for each
    std::string rest;
};

struct SecretsFile {
    std::string id;
    Keeper keeper;
    std::vector<Entry> entries;
    std::string rest;

    // As it was read, for `openValues`
    std::string associated;
    std::string nonce;
    std::string sealed;
};

struct Value {
    SecretBytes value;
    SecretBytes rest;
};
/// By the secret's id
using Values = std::map<std::string, Value>;

enum class FileState { ok, newer, damaged };
FileState readSecretsFile(std::string_view text, SecretsFile& out);

enum class Opened { ok, wrongKey, damaged };
Opened openValues(const SecretsFile& file, std::string_view key, Values& out);

/// The file's text, under a new nonce. Values without an entry aren't written
std::string writeSecretsFile(const SecretsFile& file, std::string_view key, const Values& values);

std::string newId();
/// A Secret's rule for its name
bool isSecretName(std::string_view name);

/// The largest file that is read
constexpr size_t kMostFile = 64u << 20;

} // namespace bineye::secrets

#pragma once
// A key that this computer's system keeps for the user: DPAPI on Windows, the login keychain on
// macOS, the Secret Service on Linux and the Secret portal in its sandboxes. C++17
//
// - Each file has a key of its own, by the file's id: another copy of BinEye, or a second data
//   folder, never writes over it.
// - None of the calls may run on the window's thread: a system can take seconds, and its question
//   as long as the user does.
#include "../../src-shared/cpp/bineye/secrets/crypto.h"

#include <atomic>
#include <memory>
#include <string>

namespace bineye::secrets {

/// Why a system keeps no keys, as the page knows it (NoSystemWhy, device-secrets.ts)
enum class NoSystem { none, noService, noKeyring, portal, overSsh };

enum class SystemAnswer {
    ok,
    /// It needs a password that the user didn't type, or that nothing asked for
    locked,
    /// It has no key by this id, or can't read it any more
    missing,
    noSystem,
};

/// A call that may bring up the system's own question. Another thread gives it up
struct Question {
    std::atomic<bool> isGivenUp{false};
};

class SystemKey {
public:
    virtual ~SystemKey() = default;
    /// Its name in the file; a key is only looked for with the system that made it
    virtual const char* kind() const = 0;
    /// Whether it can't be told beforehand if `take` will bring up a question
    virtual bool asksUnforeseen() const { return false; }

    // These two ask nothing
    virtual NoSystem unavailable() = 0;
    virtual SystemAnswer look(const std::string& id) = 0;

    /// A new key, kept under `id`. `blob`: what the file has to hold of it. The caller takes it
    /// back once, to see that it was kept
    virtual SystemAnswer make(const std::string& id, SecretBytes& key, std::string& blob,
                              const Question& question) = 0;
    virtual SystemAnswer take(const std::string& id, const std::string& blob, SecretBytes& key,
                              const Question& question) = 0;
    virtual void remove(const std::string& id) = 0;
};

/// This system's
std::unique_ptr<SystemKey> systemKey();

} // namespace bineye::secrets

#pragma once
// The secrets that a document keeps with a password: the block in its manifest
// (docs/en/architecture/formats/DOCUMENT_SECRETS.md) made and opened, and the key of the one that
// is open (HOST.md, "The secrets in a document").
//
// - The key stays until lock(), or the session's end. The password isn't kept.
// - Making a key from a password takes some tenths of a second and 64 MiB of the store's budget. It
//   goes a step at a time, so that the session answers meanwhile and it can be given up.
// - What is refused is said in one word, for the page to say in a sentence. An error quotes nothing
//   of what it was given.
#include "secrets/crypto.h"
#include "session/step_queue.h"

#include <nlohmann/json.hpp>

#include <atomic>
#include <exception>
#include <functional>
#include <memory>
#include <mutex>

namespace bineye {
class Store;
}

namespace bineye::bitsmixer {

// Overwrites every text in it
void wipeTexts(nlohmann::json& value);

// One command under way
struct SecretsWork {
    virtual ~SecretsWork() { wipeTexts(answer); }
    virtual bool advance() = 0;

    std::atomic<bool> cancelled{false};
    // Before `finished` the worker's: { block }, { values: { name: value } } or { refused: why }
    nlohmann::json answer;
    std::exception_ptr failure;
    std::atomic<bool> finished{false};
};

class DocumentSecrets {
public:
    // `onFinished`: as StepQueue's
    DocumentSecrets(Store& store, bool threaded, std::function<void()> onFinished);
    ~DocumentSecrets();

    // { "cmd": "secretsOpen", "block", "password" }
    // { "cmd": "secretsSeal", "values": [{ "name", "value", "was"? }], "password"?, "old"? }
    // In order, one after the other. A malformed one throws FormError
    std::shared_ptr<SecretsWork> start(const nlohmann::json& cmd);
    // The same at once, for a host that has nothing to answer meanwhile
    nlohmann::json run(const nlohmann::json& cmd);
    // Wipes the key, and gives up what is under way
    void lock();
    // A step, without threads; false when there's nothing to do
    bool step() { return works_.step(); }

    // The key of a block, and the block's own words about it
    struct Key {
        secrets::SecretBytes values;
        nlohmann::json kept;
    };
    // Copies: the key may be wiped meanwhile. Null without one
    std::shared_ptr<const Key> key() const;
    // Not once the work was given up
    void keep(const SecretsWork& work, std::shared_ptr<const Key> key);

private:
    std::shared_ptr<SecretsWork> prepare(const nlohmann::json& cmd);

    Store& store_;
    mutable std::mutex mu_;
    std::shared_ptr<const Key> key_;
    StepQueue<SecretsWork> works_;
};

} // namespace bineye::bitsmixer

#pragma once
// The secrets that the user keeps on this device: one encrypted file for all documents
// (SecretsFile.h), its key with this computer's system (SystemKey.h) or made from a master
// password. What the page asks and is answered: src-shared/typescript/tools/bitsmixer/
// device-secrets.ts. C++17.
//
// - `answer` may take seconds, or as long as the user looks at the system's question: never on the
//   window's thread. `giveUp` and `end` come from another thread meanwhile.
// - Each window is a process with a key of its own in memory. The file is read again for each
//   request, and under the lock before a write.
#include "SecretsFile.h"
#include "SystemKey.h"

#include <condition_variable>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::secrets {

/// What is known of a document, by its id and its file as the page names them
struct Documents {
    /// The ids of the secrets it may use; nothing for a document the host doesn't know
    std::function<std::optional<std::vector<std::string>>(const std::string& doc,
                                                          const std::string& docPath)>
        allowed;
    /// Records that it may use one, or not any more; false for one the host doesn't know
    std::function<bool(const std::string& doc, const std::string& docPath, const std::string& id,
                       bool isAllowed)>
        allow;
};

/// What a store's file says by itself
struct Kept {
    /// "none", "ready", "damaged", "newer", or "failed" for one that can't be read
    std::string state;
    bool isPassword = false;
    std::vector<Entry> entries;
};

class DeviceSecrets {
public:
    DeviceSecrets(std::filesystem::path folder, std::unique_ptr<SystemKey> system,
                  Documents documents);

    /// A request's JSON, answered with one. Throws nothing
    SecretBytes answer(std::string_view request);
    /// Gives up the system's question, and wipes the key. For the program's end
    void end();

    /// The ids that the names have now, for the pruning of what documents may use; nothing when the
    /// file can't tell
    std::optional<std::vector<std::string>> idsOf(const std::vector<std::string>& names) const;
    /// No key is opened, and the system isn't asked
    Kept kept() const;

private:
    enum class State { none, ready, locked, noSystem, keyLost, damaged, newer };
    struct Now {
        State state = State::none;
        SecretsFile file;
    };
    /// Ends a request with `{ error }`, and an `id` where the page gets one
    struct Refused {
        std::string error;
        std::string id;
    };
    struct NewKey {
        std::string id;
        Keeper keeper;
        SecretBytes key;
        std::shared_ptr<Question> question;
    };
    using Change = std::function<void(SecretsFile&, Values&)>;
    using Password = std::optional<SecretBytes>;
    class Turn;

    static const char* nameOf(State state);
    static Refused refusalOf(State state) { return {nameOf(state), {}}; }

    SecretBytes run(std::string_view request);
    void putNow(SecretBytes& reply, State state, const SecretsFile& file) const;
    SecretBytes list();
    SecretBytes read(const std::string& doc, const std::string& docPath, bool isAsked);
    std::string keep(const std::string& name, const SecretBytes& value,
                     const std::string& replaces);
    void remove(const std::string& id);
    void unlock(const Password& password);
    void lock();
    void giveUp();
    /// `current`: of a store that has a master password
    void protect(const Password& password, const Password& current);
    void startEmpty();

    std::filesystem::path file() const { return folder_ / "secrets.json"; }
    Now load(bool isLocked = false) const;
    void write(const SecretsFile& file, const SecretBytes& key, const Values& values) const;
    /// Its state without a key opened or anything asked
    State known(const Now& now);
    State openKey(const SecretsFile& file, bool isAsked, SecretBytes& key);
    void change(const Change& make, bool mayMakeStore);
    /// False when another window made one meanwhile
    bool makeStore(const Change& make, const Password& password);
    NewKey newKey(const Password& password);
    /// The key that the password makes, tried on the file; empty when it was given up
    SecretBytes keyFrom(const SecretsFile& file, const SecretBytes& password,
                        const Question& question) const;
    void dropKey(const NewKey& unused);
    bool isHeld(const std::string& id, SecretBytes& key);
    bool hold(const Question& question, const std::string& id, const SecretBytes& key);

    const std::filesystem::path folder_;
    const std::unique_ptr<SystemKey> system_;
    const Documents documents_;

    std::mutex mu_;
    std::condition_variable turns_;
    bool isEnded_ = false;
    /// What waits for the system or for a password's key, one at a time
    std::shared_ptr<Question> question_;
    /// The key in this window's memory, and the id of the file it's for
    SecretBytes key_;
    std::string keyOf_;
    /// How it went when the key of this file was last asked for in vain
    std::string failedOf_;
    State failed_ = State::ready;
};

} // namespace bineye::secrets

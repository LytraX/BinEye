#include "DeviceSecrets.h"

#include "../../src-shared/cpp/running/whole_file.h"
#include "../infrastructure/AtomicFile.h"
#include "../infrastructure/FileLock.h"
#include "../../src-shared/cpp/bineye/secrets/json_text.h"

#include <algorithm>
#include <chrono>
#include <thread>
#include <utility>

namespace bineye::secrets {

namespace fs = std::filesystem;
using running::FileRead;

namespace {

constexpr const char* kLock = "secrets.lock";
// A write takes milliseconds: what is slow is done before the lock is taken
constexpr int kLockMs = 10'000;
// How long a reading that nobody pressed for waits behind the system's question
constexpr auto kPatience = std::chrono::seconds(3);
// Another window that changes the key each time in between
constexpr int kTries = 5;
constexpr size_t kMostValue = 1u << 20;

uint64_t nowMs() {
    const auto now = std::chrono::system_clock::now().time_since_epoch();
    return static_cast<uint64_t>(
        std::chrono::duration_cast<std::chrono::milliseconds>(now).count());
}

void putName(SecretBytes& reply, std::string_view name) {
    append(reply, reply.size() > 1 ? ", " : "");
    json::putText(reply, name);
    append(reply, ": ");
}

} // namespace

// The one that may ask the system now
class DeviceSecrets::Turn {
public:
    // `isPatient`: as long as the user takes for the question before
    Turn(DeviceSecrets& of, bool isPatient) : of_(of) {
        std::unique_lock<std::mutex> lock(of.mu_);
        const auto isFree = [&] { return !of.question_; };
        if (isPatient)
            of.turns_.wait(lock, isFree);
        else if (!of.turns_.wait_for(lock, kPatience, isFree))
            return;
        question = of.question_ = std::make_shared<Question>();
        if (of.isEnded_) question->isGivenUp = true;
    }
    ~Turn() {
        if (!question) return;
        std::lock_guard<std::mutex> lock(of_.mu_);
        of_.question_.reset();
        of_.turns_.notify_all();
    }
    Turn(const Turn&) = delete;
    Turn& operator=(const Turn&) = delete;

    // Null when it isn't
    std::shared_ptr<Question> question;

private:
    DeviceSecrets& of_;
};

DeviceSecrets::DeviceSecrets(fs::path folder, std::unique_ptr<SystemKey> system,
                             Documents documents)
    : folder_(std::move(folder)), system_(std::move(system)), documents_(std::move(documents)) {}

const char* DeviceSecrets::nameOf(State state) {
    switch (state) {
    case State::none:
        return "none";
    case State::ready:
        return "ready";
    case State::locked:
        return "locked";
    case State::noSystem:
        return "noSystem";
    case State::keyLost:
        return "keyLost";
    case State::damaged:
        return "damaged";
    case State::newer:
        break;
    }
    return "newer";
}

// ---- the file -----------------------------------------------------------------------------------

DeviceSecrets::Now DeviceSecrets::load(bool isLocked) const {
    std::string text;
    FileRead read = running::readWhole(file(), text);
    std::error_code error;
    // In the middle of another window's replacement the file can be missing or refused. Every
    // window that writes made the lock before
    if (read != FileRead::Ok && !isLocked && fs::exists(folder_ / kLock, error)) {
        const FileLock lock(folder_ / kLock, kLockMs);
        read = running::readWhole(file(), text);
    }
    for (int attempt = 0; read == FileRead::Failed && attempt < 5; ++attempt) {
        std::this_thread::sleep_for(std::chrono::milliseconds(25));
        read = running::readWhole(file(), text);
    }
    if (read == FileRead::Failed) throw Refused{"failed", {}};
    Now now;
    if (read == FileRead::Missing) return now;
    const FileState state =
        text.size() > kMostFile ? FileState::damaged : readSecretsFile(text, now.file);
    now.state = state == FileState::ok      ? State::ready
                : state == FileState::newer ? State::newer
                                            : State::damaged;
    return now;
}

void DeviceSecrets::write(const SecretsFile& file, const SecretBytes& key,
                          const Values& values) const {
    const std::string text = writeSecretsFile(file, view(key), values);
    // What a window left that was killed in a write
    AtomicFile::sweep(folder_, this->file().filename().string() + ".");
    if (text.size() > kMostFile || !AtomicFile::writePrivate(this->file(), text))
        throw Refused{"failed", {}};
}

// ---- the key ------------------------------------------------------------------------------------

bool DeviceSecrets::isHeld(const std::string& id, SecretBytes& key) {
    std::lock_guard<std::mutex> lock(mu_);
    if (keyOf_ != id) return false;
    key = key_;
    return true;
}

// With `giveUp` in the same moment the key is either taken whole here or not at all: both hold
// `mu_`
bool DeviceSecrets::hold(const Question& question, const std::string& id, const SecretBytes& key) {
    std::lock_guard<std::mutex> lock(mu_);
    if (question.isGivenUp) return false;
    key_ = key;
    keyOf_ = id;
    failedOf_.clear();
    return true;
}

void DeviceSecrets::giveUp() {
    std::lock_guard<std::mutex> lock(mu_);
    if (question_) question_->isGivenUp = true;
}

void DeviceSecrets::lock() {
    std::lock_guard<std::mutex> lock(mu_);
    if (question_) question_->isGivenUp = true;
    SecretBytes().swap(key_);
    keyOf_.clear();
}

void DeviceSecrets::end() {
    {
        std::lock_guard<std::mutex> lock(mu_);
        isEnded_ = true;
    }
    lock();
}

DeviceSecrets::State DeviceSecrets::known(const Now& now) {
    if (now.state != State::ready) return now.state;
    State last = State::ready;
    {
        std::lock_guard<std::mutex> lock(mu_);
        if (keyOf_ == now.file.id) return State::ready;
        if (failedOf_ == now.file.id) last = failed_;
    }
    if (now.file.keeper.isPassword) return State::locked;
    if (now.file.keeper.system != system_->kind()) return State::noSystem;
    switch (system_->look(now.file.id)) {
    case SystemAnswer::locked:
        return State::locked;
    case SystemAnswer::missing:
        return State::keyLost;
    case SystemAnswer::noSystem:
        return State::noSystem;
    case SystemAnswer::ok:
        break;
    }
    return system_->asksUnforeseen() || last == State::keyLost ? last : State::ready;
}

DeviceSecrets::State DeviceSecrets::openKey(const SecretsFile& file, bool isAsked,
                                            SecretBytes& key) {
    if (isHeld(file.id, key)) return State::ready;
    if (file.keeper.isPassword) return State::locked;
    if (file.keeper.system != system_->kind()) return State::noSystem;
    const Turn turn(*this, isAsked);
    if (!turn.question) return State::locked;
    if (isHeld(file.id, key)) return State::ready;
    if (!isAsked) {
        if (system_->asksUnforeseen()) {
            // Once in vain is enough until the user asks for it
            std::lock_guard<std::mutex> lock(mu_);
            if (failedOf_ == file.id) return failed_;
        } else if (const State state = known({State::ready, file});
                   state != State::ready && state != State::keyLost) {
            return state;
        }
    }
    State state = State::ready;
    switch (system_->take(file.id, file.keeper.blob, key, *turn.question)) {
    case SystemAnswer::ok: {
        Values values;
        if (openValues(file, view(key), values) == Opened::wrongKey) state = State::keyLost;
        break;
    }
    case SystemAnswer::locked:
        state = State::locked;
        break;
    case SystemAnswer::missing:
        state = State::keyLost;
        break;
    case SystemAnswer::noSystem:
        state = State::noSystem;
        break;
    }
    if (state == State::ready && hold(*turn.question, file.id, key)) return State::ready;
    SecretBytes().swap(key);
    if (state == State::ready) state = State::locked;
    std::lock_guard<std::mutex> lock(mu_);
    failedOf_ = file.id;
    failed_ = state;
    return state;
}

DeviceSecrets::NewKey DeviceSecrets::newKey(const Password& password) {
    const Turn turn(*this, true);
    NewKey made;
    made.id = newId();
    made.question = turn.question;
    const auto& isGivenUp = turn.question->isGivenUp;
    if (password) {
        made.keeper.isPassword = true;
        made.keeper.password.salt = randomBytes(16);
        made.key =
            keyOfPassword(view(*password), made.keeper.password, [&] { return isGivenUp.load(); });
        if (made.key.empty()) throw refusalOf(State::locked);
        return made;
    }
    made.keeper.system = system_->kind();
    auto answer = system_->make(made.id, made.key, made.keeper.blob, *turn.question);
    // A system that says it kept the key and didn't would cost every secret at the next start
    if (answer == SystemAnswer::ok && !isGivenUp) {
        SecretBytes back;
        answer = system_->take(made.id, made.keeper.blob, back, *turn.question);
        if (answer == SystemAnswer::missing || (answer == SystemAnswer::ok && back != made.key))
            // KWallet's portal answers a cancelled question with new bytes each time
            answer = system_->asksUnforeseen() ? SystemAnswer::locked : SystemAnswer::noSystem;
    }
    if (answer == SystemAnswer::ok && !isGivenUp) return made;
    dropKey(made);
    throw refusalOf(answer == SystemAnswer::noSystem ? State::noSystem : State::locked);
}

SecretBytes DeviceSecrets::keyFrom(const SecretsFile& file, const SecretBytes& password,
                                   const Question& question) const {
    SecretBytes key = keyOfPassword(view(password), file.keeper.password,
                                    [&] { return question.isGivenUp.load(); });
    if (key.empty()) return key;
    Values values;
    const Opened opened = openValues(file, view(key), values);
    if (opened == Opened::wrongKey) throw Refused{"wrongPassword", {}};
    if (opened == Opened::damaged) throw refusalOf(State::damaged);
    return key;
}

void DeviceSecrets::dropKey(const NewKey& unused) {
    if (!unused.keeper.isPassword) system_->remove(unused.id);
}

// ---- the changes --------------------------------------------------------------------------------

bool DeviceSecrets::makeStore(const Change& make, const Password& password) {
    const NewKey made = newKey(password);
    try {
        std::error_code error;
        fs::create_directories(folder_, error);
        const FileLock lock(folder_ / kLock, kLockMs);
        if (!lock.held()) throw Refused{"failed", {}};
        if (load(true).state != State::none) {
            dropKey(made);
            return false;
        }
        SecretsFile file;
        file.id = made.id;
        file.keeper = made.keeper;
        Values values;
        make(file, values);
        write(file, made.key, values);
    } catch (...) {
        dropKey(made);
        throw;
    }
    hold(*made.question, made.id, made.key);
    return true;
}

void DeviceSecrets::change(const Change& make, bool mayMakeStore) {
    for (int attempt = 0; attempt < kTries; ++attempt) {
        const Now now = load();
        if (now.state == State::none) {
            if (!mayMakeStore) throw Refused{"notThere", {}};
            if (makeStore(make, {})) return;
            continue;
        }
        if (now.state != State::ready) throw refusalOf(now.state);
        SecretBytes key;
        if (const State state = openKey(now.file, true, key); state != State::ready)
            throw refusalOf(state);
        const FileLock lock(folder_ / kLock, kLockMs);
        if (!lock.held()) break;
        Now locked = load(true);
        if (locked.state != State::ready || locked.file.id != now.file.id) continue;
        Values values;
        const Opened opened = openValues(locked.file, view(key), values);
        if (opened != Opened::ok)
            throw refusalOf(opened == Opened::damaged ? State::damaged : State::keyLost);
        make(locked.file, values);
        write(locked.file, key, values);
        return;
    }
    throw Refused{"failed", {}};
}

std::string DeviceSecrets::keep(const std::string& name, const SecretBytes& value,
                                const std::string& replaces) {
    if (!isSecretName(name) || value.empty() || value.size() > kMostValue)
        throw Refused{"badRequest", {}};
    std::string id = replaces.empty() ? newId() : replaces;
    change(
        [&](SecretsFile& file, Values& values) {
            auto& all = file.entries;
            const auto old =
                std::find_if(all.begin(), all.end(), [&](const Entry& e) { return e.id == id; });
            if (old == all.end() && !replaces.empty()) throw Refused{"notThere", {}};
            for (const auto& one : all)
                if (one.name == name && one.id != id) throw Refused{"nameTaken", one.id};
            if (old == all.end()) {
                all.push_back({id, name, nowMs(), {}});
            } else {
                old->name = name;
                old->changed = nowMs();
            }
            values[id].value = value;
        },
        replaces.empty());
    return id;
}

void DeviceSecrets::remove(const std::string& id) {
    change(
        [&](SecretsFile& file, Values&) {
            auto& all = file.entries;
            const auto old =
                std::find_if(all.begin(), all.end(), [&](const Entry& e) { return e.id == id; });
            if (old == all.end()) throw Refused{"notThere", {}};
            all.erase(old);
        },
        false);
}

void DeviceSecrets::unlock(const Password& password) {
    const Now now = load();
    SecretBytes key;
    if (now.state != State::ready || isHeld(now.file.id, key)) return;
    if (!now.file.keeper.isPassword) {
        openKey(now.file, true, key);
        return;
    }
    if (!password) return;
    const Turn turn(*this, true);
    key = keyFrom(now.file, *password, *turn.question);
    if (!key.empty()) hold(*turn.question, now.file.id, key);
}

void DeviceSecrets::protect(const Password& password, const Password& current) {
    if (password && password->empty()) throw Refused{"badRequest", {}};
    for (int attempt = 0; attempt < kTries; ++attempt) {
        const Now now = load();
        if (now.state == State::none) {
            if (makeStore([](SecretsFile&, Values&) {}, password)) return;
            continue;
        }
        if (now.state != State::ready) throw refusalOf(now.state);
        SecretBytes old;
        if (now.file.keeper.isPassword) {
            // The key in memory isn't enough: whoever finds the window open would have the store
            if (!current) throw Refused{"wrongPassword", {}};
            const Turn turn(*this, true);
            old = keyFrom(now.file, *current, *turn.question);
            if (old.empty()) throw refusalOf(State::locked);
        } else if (const State state = openKey(now.file, true, old); state != State::ready) {
            throw refusalOf(state);
        }
        const NewKey made = newKey(password);
        try {
            const FileLock lock(folder_ / kLock, kLockMs);
            if (!lock.held()) throw Refused{"failed", {}};
            Now locked = load(true);
            if (locked.state != State::ready || locked.file.id != now.file.id) {
                dropKey(made);
                continue;
            }
            Values values;
            const Opened opened = openValues(locked.file, view(old), values);
            if (opened != Opened::ok)
                throw refusalOf(opened == Opened::damaged ? State::damaged : State::keyLost);
            locked.file.id = made.id;
            locked.file.keeper = made.keeper;
            write(locked.file, made.key, values);
        } catch (...) {
            dropKey(made);
            throw;
        }
        hold(*made.question, made.id, made.key);
        if (!now.file.keeper.isPassword) system_->remove(now.file.id);
        return;
    }
    throw Refused{"failed", {}};
}

void DeviceSecrets::startEmpty() {
    if (load().state == State::none) return;
    {
        const FileLock lock(folder_ / kLock, kLockMs);
        if (!lock.held()) throw Refused{"failed", {}};
        std::error_code error;
        for (int attempt = 0; attempt < 10; ++attempt) {
            const auto aside = folder_ / ("secrets.old." + std::to_string(nowMs()) + ".json");
            fs::rename(file(), aside, error);
            // On Windows another program can hold it for a moment
            if (!error || !fs::exists(file(), error)) break;
            std::this_thread::sleep_for(std::chrono::milliseconds(25));
        }
        if (fs::exists(file(), error)) throw Refused{"failed", {}};
    }
    this->lock();
}

// ---- the requests -------------------------------------------------------------------------------

void DeviceSecrets::putNow(SecretBytes& reply, State state, const SecretsFile& file) const {
    putName(reply, "state");
    json::putText(reply, nameOf(state));
    if (state == State::none || state == State::damaged || state == State::newer) return;
    putName(reply, "by");
    json::putText(reply, file.keeper.isPassword ? "password" : "system");
}

SecretBytes DeviceSecrets::list() {
    Now now = load();
    SecretBytes reply = secretBytes("{");
    putNow(reply, known(now), now.file);
    putName(reply, "secrets");
    append(reply, "[");
    auto& all = now.file.entries;
    if (now.state != State::ready) all.clear();
    std::sort(all.begin(), all.end(),
              [](const Entry& a, const Entry& b) { return a.name < b.name; });
    for (const auto& one : all) {
        append(reply, &one == &all.front() ? "{\"id\": " : ", {\"id\": ");
        json::putText(reply, one.id);
        append(reply, ", \"name\": ");
        json::putText(reply, one.name);
        append(reply, ", \"changed\": " + std::to_string(one.changed) + "}");
    }
    append(reply, "]");
    putName(reply, "system");
    switch (system_->unavailable()) {
    case NoSystem::none:
        append(reply, R"({"available": true})");
        break;
    case NoSystem::noService:
        append(reply, R"({"available": false, "why": "noService"})");
        break;
    case NoSystem::noKeyring:
        append(reply, R"({"available": false, "why": "noKeyring"})");
        break;
    case NoSystem::portal:
        append(reply, R"({"available": false, "why": "portal"})");
        break;
    case NoSystem::overSsh:
        append(reply, R"({"available": false, "why": "overSsh"})");
        break;
    }
    append(reply, "}");
    return reply;
}

SecretBytes DeviceSecrets::read(const std::string& doc, const std::string& docPath, bool isAsked) {
    auto allowed = documents_.allowed(doc, docPath);
    if (!allowed) throw Refused{"notApproved", {}};
    const Now now = load();
    State state = now.state;
    std::vector<const Entry*> its;
    Values values;
    if (now.state == State::ready) {
        for (const auto& one : now.file.entries)
            if (std::find(allowed->begin(), allowed->end(), one.id) != allowed->end())
                its.push_back(&one);
        allowed->clear();
        for (const auto* one : its) allowed->push_back(one->id);
        // The key isn't asked for without a value to give
        SecretBytes key;
        state = its.empty() && !isAsked ? known(now) : openKey(now.file, isAsked, key);
        if (state == State::ready && !its.empty()) {
            const Opened opened = openValues(now.file, view(key), values);
            if (opened == Opened::damaged) state = State::damaged;
            if (opened == Opened::wrongKey) state = State::keyLost;
        }
    }
    SecretBytes reply = secretBytes("{");
    putNow(reply, state, now.file);
    putName(reply, "allowed");
    append(reply, "[");
    for (const auto& id : *allowed) {
        append(reply, &id == &allowed->front() ? "" : ", ");
        json::putText(reply, id);
    }
    append(reply, "]");
    putName(reply, "values");
    append(reply, "{");
    if (state == State::ready)
        for (const auto* one : its) {
            append(reply, one == its.front() ? "" : ", ");
            json::putText(reply, one->name);
            append(reply, ": ");
            json::putText(reply, view(values[one->id].value));
        }
    append(reply, "}}");
    return reply;
}

SecretBytes DeviceSecrets::run(std::string_view request) {
    const auto asked = json::members(request);
    if (!asked) throw Refused{"badRequest", {}};
    const auto field = [&](const char* name) { return json::getText(*asked, name); };
    const auto secret = [&](const char* name) { return json::text(json::get(*asked, name)); };
    const std::string op = field("op"), id = field("id");
    if (op == "list") return list();
    if (op == "read")
        return read(field("doc"), field("docPath"), json::get(*asked, "isAsked") == "true");
    std::string kept;
    if (op == "allow" || op == "leave") {
        const bool isAllowed = op == "allow";
        if (isAllowed) {
            const Now now = load();
            const auto& all = now.file.entries;
            if (std::none_of(all.begin(), all.end(), [&](const Entry& e) { return e.id == id; }))
                throw Refused{"notThere", {}};
        }
        if (!documents_.allow(field("doc"), field("docPath"), id, isAllowed))
            throw Refused{"notApproved", {}};
    } else if (op == "keep") {
        const auto value = secret("value");
        if (!value) throw Refused{"badRequest", {}};
        kept = keep(field("name"), *value, field("replaces"));
    } else if (op == "delete") {
        remove(id);
    } else if (op == "unlock") {
        unlock(secret("password"));
    } else if (op == "lock") {
        lock();
    } else if (op == "giveUp") {
        giveUp();
    } else if (op == "protect") {
        const std::string by = field("by");
        const Password password = secret("password");
        if (by == "password" ? !password : by != "system") throw Refused{"badRequest", {}};
        protect(by == "password" ? password : std::nullopt, secret("current"));
    } else if (op == "startEmpty") {
        startEmpty();
    } else {
        throw Refused{"badRequest", {}};
    }
    const Now now = load();
    SecretBytes reply = secretBytes("{");
    putNow(reply, known(now), now.file);
    if (!kept.empty()) {
        putName(reply, "id");
        json::putText(reply, kept);
    }
    append(reply, "}");
    return reply;
}

SecretBytes DeviceSecrets::answer(std::string_view request) {
    // Never why in words: they could have a path, or a part of the request
    Refused refused{"failed", {}};
    try {
        return run(request);
    } catch (const Refused& why) {
        refused = why;
    } catch (...) {
    }
    SecretBytes reply = secretBytes("{");
    putName(reply, "error");
    json::putText(reply, refused.error);
    if (!refused.id.empty()) {
        putName(reply, "id");
        json::putText(reply, refused.id);
    }
    append(reply, "}");
    return reply;
}

std::optional<std::vector<std::string>> DeviceSecrets::idsOf(
    const std::vector<std::string>& names) const {
    try {
        const Now now = load();
        if (now.state == State::damaged || now.state == State::newer) return std::nullopt;
        std::vector<std::string> ids;
        for (const auto& one : now.file.entries)
            if (std::find(names.begin(), names.end(), one.name) != names.end())
                ids.push_back(one.id);
        return ids;
    } catch (const Refused&) {
        return std::nullopt;
    }
}

Kept DeviceSecrets::kept() const {
    try {
        Now now = load();
        if (now.state != State::ready) return {nameOf(now.state), false, {}};
        return {nameOf(now.state), now.file.keeper.isPassword, std::move(now.file.entries)};
    } catch (const Refused& why) {
        return {why.error, false, {}};
    }
}

} // namespace bineye::secrets

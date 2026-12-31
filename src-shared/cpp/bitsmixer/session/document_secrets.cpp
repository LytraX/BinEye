#include "session/document_secrets.h"

#include "core/floats.h"
#include "core/op_memory.h"
#include "record/tree_record.h"
#include "secrets/json_text.h"
#include "session/graph_form.h"

#include <algorithm>
#include <cstdlib>
#include <map>
#include <new>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bineye::bitsmixer {

using json = nlohmann::json;
using secrets::SecretBytes;
using secrets::view;

namespace {

constexpr uint64_t kVersion = 1;
constexpr size_t kCheckBytes = 16;
constexpr size_t kSaltBytes = 16;
constexpr size_t kMostValue = 1u << 20;
constexpr size_t kMostValues = 4u << 20;
// The encrypted text's length is a multiple of it, or a single secret's would tell its own
constexpr size_t kPadding = 256;
// What a step fills of Argon2's memory: a few milliseconds in WebAssembly
constexpr uint32_t kStep = 1024;

// ---- the readable part as the associated data: RFC 8785 -----------------------------------------

// The order of UTF-16's units, in UTF-8: only a character past U+FFFF comes elsewhere than by its
// bytes, before U+E000 to U+FFFF
bool isBefore(const std::string& a, const std::string& b) {
    const auto [x, y] = std::mismatch(a.begin(), a.end(), b.begin(), b.end());
    if (x == a.end() || y == b.end()) return x == a.end() && y != b.end();
    const auto place = [](char c) {
        const auto byte = static_cast<unsigned char>(c);
        return byte == 0xEE || byte == 0xEF ? byte + 0x10 : byte >= 0xF0 ? byte - 2 : byte;
    };
    return place(*x) < place(*y);
}

// ECMAScript's Number::toString
std::string numberText(double d) {
    if (d == 0) return "0";
    std::string text = floats::scientific(d); // -1.5e-07
    std::string sign;
    if (text.front() == '-') {
        sign = "-";
        text.erase(0, 1);
    }
    const auto e = text.find('e');
    const int point = std::atoi(text.c_str() + e + 1) + 1;
    std::string digits = text.substr(0, e);
    if (digits.size() > 1) digits.erase(1, 1);
    const int count = static_cast<int>(digits.size());
    if (point > 21 || point < -5) {
        if (count > 1) digits.insert(1, ".");
        return sign + digits + (point > 0 ? "e+" : "e-") + std::to_string(std::abs(point - 1));
    }
    if (point <= 0) return sign + "0." + std::string(static_cast<size_t>(-point), '0') + digits;
    if (point >= count) return sign + digits + std::string(static_cast<size_t>(point - count), '0');
    return sign + digits.insert(static_cast<size_t>(point), ".");
}

void putCanonical(std::string& to, const json& value) {
    if (value.is_object()) {
        std::vector<std::string> names;
        for (const auto& [name, one] : value.items()) names.push_back(name);
        std::sort(names.begin(), names.end(), isBefore);
        to += '{';
        for (const auto& name : names) {
            if (to.back() != '{') to += ',';
            to += json(name).dump() + ":";
            putCanonical(to, value.at(name));
        }
        to += '}';
    } else if (value.is_array()) {
        to += '[';
        for (size_t i = 0; i < value.size(); ++i) {
            if (i) to += ',';
            putCanonical(to, value[i]);
        }
        to += ']';
    } else if (value.is_number()) {
        to += numberText(value.get<double>());
    } else {
        to += value.dump();
    }
}

std::string associatedOf(json block) {
    block.erase("values");
    std::string text;
    putCanonical(text, block);
    return text;
}

// ---- the block ----------------------------------------------------------------------------------

struct Block {
    // Why it can't be opened; "" when it can be tried
    const char* refused = "";
    secrets::PasswordSettings settings;
    std::string check, nonce, sealed;
    std::vector<std::string> names;
    json whole;
};

std::optional<std::string> bytesOf(const json& object, const char* name) {
    const auto it = object.find(name);
    if (it == object.end() || !it->is_string()) return std::nullopt;
    return secrets::fromBase64(it->get_ref<const std::string&>());
}

bool readKey(const json& block, Block& out) {
    const auto key = block.find("key");
    if (key == block.end() || !key->is_object() || key->value("derivation", json()) != "argon2id")
        return false;
    const auto setting = [&](const char* name) -> uint32_t {
        const auto it = key->find(name);
        return it != key->end() && it->is_number_unsigned() &&
                       it->get<uint64_t>() <= secrets::kMostMemory
                   ? it->get<uint32_t>()
                   : 0;
    };
    const auto salt = bytesOf(*key, "salt");
    const auto check = bytesOf(*key, "check");
    if (!salt || !check || check->size() != kCheckBytes) return false;
    out.settings = {setting("memory"), setting("passes"), setting("lanes"), *salt};
    out.check = *check;
    return secrets::isWithinBounds(out.settings);
}

bool readNames(const json& block, std::vector<std::string>& out) {
    const auto names = block.find("names");
    if (names == block.end() || !names->is_array()) return false;
    for (const auto& name : *names) {
        if (!name.is_string() || !secrets::isSecretName(name.get_ref<const std::string&>()))
            return false;
        out.push_back(name);
    }
    auto sorted = out;
    std::sort(sorted.begin(), sorted.end());
    return std::adjacent_find(sorted.begin(), sorted.end()) == sorted.end();
}

// As deep as a manifest may be
bool isTooDeep(const json& value, int left = 64) {
    if (!value.is_structured()) return false;
    return !left || std::any_of(value.begin(), value.end(),
                                [&](const json& one) { return isTooDeep(one, left - 1); });
}

Block readBlock(const json& value) {
    Block out;
    out.refused = "damaged";
    if (!value.is_object() || isTooDeep(value)) return out;
    const auto version = value.find("version");
    if (version == value.end() || !version->is_number_unsigned() || *version == 0) return out;
    if (version->get<uint64_t>() > kVersion) {
        out.refused = "newer";
        return out;
    }
    const auto nonce = bytesOf(value, "nonce");
    const auto sealed = bytesOf(value, "values");
    if (!nonce || nonce->size() != secrets::kNonceBytes || !sealed || !readKey(value, out) ||
        !readNames(value, out.names))
        return out;
    out.nonce = *nonce;
    out.sealed = *sealed;
    out.whole = value;
    out.refused = "";
    return out;
}

// ---- the values ---------------------------------------------------------------------------------

struct Value {
    SecretBytes value;
    // What this version doesn't know of it, as text
    SecretBytes rest;
};
using Values = std::map<std::string, Value>;

// Nothing for a damaged block
std::optional<Values> openValues(const Block& block, const DocumentSecrets::Key& key) {
    SecretBytes plain;
    if (!secrets::open(view(key.values), block.nonce, associatedOf(block.whole), block.sealed,
                       plain) ||
        !record::validUtf8(view(plain)))
        return std::nullopt;
    const auto all = secrets::json::members(view(plain));
    if (!all) return std::nullopt;
    Values out;
    for (const auto& name : block.names) {
        const auto one = secrets::json::members(secrets::json::get(*all, name));
        auto value = one ? secrets::json::text(secrets::json::get(*one, "value")) : std::nullopt;
        if (!value || value->empty()) return std::nullopt;
        out[name] = {std::move(*value), secrets::json::restOf<SecretBytes>(*one, {"value"})};
    }
    return out;
}

// `readable`: the block's other members
json sealValues(json readable, const DocumentSecrets::Key& key, const Values& values) {
    SecretBytes plain;
    append(plain, "{");
    json names = json::array();
    for (const auto& [name, value] : values) {
        append(plain, names.empty() ? "" : ", ");
        secrets::json::putText(plain, name);
        append(plain, ": {\"value\": ");
        secrets::json::putText(plain, view(value.value));
        append(plain, view(value.rest));
        append(plain, "}");
        names.push_back(name);
    }
    append(plain, "}");
    plain.resize((plain.size() + kPadding - 1) / kPadding * kPadding, ' ');
    const std::string nonce = secrets::randomBytes(secrets::kNonceBytes);
    readable["version"] = kVersion;
    readable["key"] = key.kept;
    readable["names"] = std::move(names);
    readable["nonce"] = secrets::toBase64(nonce);
    const std::string associated = associatedOf(readable);
    readable["values"] =
        secrets::toBase64(secrets::seal(view(key.values), nonce, associated, view(plain)));
    return readable;
}

// ---- the key ------------------------------------------------------------------------------------

// Both from what Argon2id gave: the key of the values, and the check that tells a wrong password
std::shared_ptr<DocumentSecrets::Key> keyOf(const SecretBytes& made, const std::string& salt) {
    auto key = std::make_shared<DocumentSecrets::Key>();
    key->values = secrets::keyOfBytes(view(made), salt, "BinEye document secrets: values");
    return key;
}
std::string checkOf(const SecretBytes& made, const std::string& salt) {
    const auto check = secrets::keyOfBytes(view(made), salt, "BinEye document secrets: check");
    return std::string(view(check).substr(0, kCheckBytes));
}

// Whether the block was encrypted with it
bool isKeyOf(const DocumentSecrets::Key& key, const Block& block) {
    return secrets::fromBase64(key.kept.at("check").get_ref<const std::string&>()) == block.check;
}

// ---- the commands -------------------------------------------------------------------------------

class Run : public SecretsWork {
public:
    Run(Store& store, DocumentSecrets& owner) : store_(store), owner_(owner) {}

    bool advance() final {
        if (cancelled) return true;
        try {
            const OpMemoryScope memory(store_);
            if (making_) {
                if (!making_->run(kStep)) return false;
                const SecretBytes made = making_->key();
                making_.reset();
                answer = withKey(made);
            } else {
                answer = begin();
                if (making_) return false;
            }
        } catch (const std::bad_alloc&) {
            making_.reset();
            answer = refused("noMemory");
        } catch (...) {
            failure = std::current_exception();
        }
        return true;
    }

protected:
    // The answer, or nothing once it has called makeKey()
    virtual json begin() = 0;
    // The answer, with what Argon2id made
    virtual json withKey(const SecretBytes& made) = 0;

    void makeKey(const SecretBytes& password, const secrets::PasswordSettings& settings) {
        making_ = std::make_unique<secrets::PasswordKey>(view(password), settings);
    }
    static json refused(const char* why) { return {{"refused", why}}; }

    Store& store_;
    DocumentSecrets& owner_;

private:
    std::unique_ptr<secrets::PasswordKey> making_;
};

class Open : public Run {
public:
    Open(Store& store, DocumentSecrets& owner, Block block, SecretBytes password)
        : Run(store, owner), block_(std::move(block)), password_(std::move(password)) {}

private:
    json begin() override {
        if (*block_.refused) return refused(block_.refused);
        makeKey(password_, block_.settings);
        return {};
    }
    json withKey(const SecretBytes& made) override {
        if (checkOf(made, block_.settings.salt) != block_.check) return refused("wrongPassword");
        const auto key = keyOf(made, block_.settings.salt);
        const auto values = openValues(block_, *key);
        if (!values) return refused("damaged");
        key->kept = block_.whole.at("key");
        json given = json::object();
        for (const auto& [name, value] : *values) given[name] = std::string(view(value.value));
        owner_.keep(*this, key);
        return {{"values", std::move(given)}};
    }

    const Block block_;
    const SecretBytes password_;
};

struct Given {
    std::string name, was;
    SecretBytes value;
};

class Seal : public Run {
public:
    Seal(Store& store, DocumentSecrets& owner, std::vector<Given> given, std::optional<Block> old,
         std::optional<SecretBytes> password)
        : Run(store, owner),
          given_(std::move(given)),
          old_(std::move(old)),
          password_(std::move(password)) {}

private:
    json begin() override {
        size_t all = 0;
        for (const auto& one : given_) {
            all += one.value.size();
            if (one.value.size() > kMostValue) return refused("tooLarge");
        }
        if (all > kMostValues) return refused("tooLarge");
        const auto key = owner_.key();
        Values before;
        if (old_) {
            if (*old_->refused) return refused(old_->refused);
            // What this version doesn't know of its values can't be read, so it would be lost
            if (!key || !isKeyOf(*key, *old_)) return refused("locked");
            auto opened = openValues(*old_, *key);
            if (!opened) return refused("damaged");
            before = std::move(*opened);
            readable_ = old_->whole;
            readable_.erase("values");
        } else if (!password_ && !key) {
            return refused("locked");
        }
        for (auto& one : given_) {
            const auto it = before.find(one.was);
            values_[one.name] = {std::move(one.value),
                                 it == before.end() ? SecretBytes() : it->second.rest};
        }
        if (!password_) return {{"block", sealValues(readable_, *key, values_)}};
        settings_.salt = secrets::randomBytes(kSaltBytes);
        makeKey(*password_, settings_);
        return {};
    }
    json withKey(const SecretBytes& made) override {
        const auto key = keyOf(made, settings_.salt);
        key->kept = {{"derivation", "argon2id"},
                     {"memory", settings_.memory},
                     {"passes", settings_.passes},
                     {"lanes", settings_.lanes},
                     {"salt", secrets::toBase64(settings_.salt)},
                     {"check", secrets::toBase64(checkOf(made, settings_.salt))}};
        json block = sealValues(readable_, *key, values_);
        owner_.keep(*this, key);
        return {{"block", std::move(block)}};
    }

    std::vector<Given> given_;
    const std::optional<Block> old_;
    const std::optional<SecretBytes> password_;
    secrets::PasswordSettings settings_;
    json readable_ = json::object();
    Values values_;
};

const std::string& textOf(const json& object, const char* name) {
    const auto it = object.find(name);
    if (it == object.end() || !it->is_string() || it->get_ref<const std::string&>().empty())
        throw FormError(std::string(name) + " must be a text that isn't empty");
    return it->get_ref<const std::string&>();
}

std::vector<Given> readGiven(const json& cmd) {
    const auto list = cmd.find("values");
    if (list == cmd.end() || !list->is_array()) throw FormError("values must be an array");
    std::vector<Given> out;
    for (const auto& one : *list) {
        if (!one.is_object()) throw FormError("a value is { name, value, was? }");
        Given given;
        given.name = textOf(one, "name");
        given.was = one.contains("was") ? textOf(one, "was") : given.name;
        given.value = secrets::secretBytes(textOf(one, "value"));
        const auto isSame = [&](const Given& other) { return other.name == given.name; };
        if (!secrets::isSecretName(given.name) || std::any_of(out.begin(), out.end(), isSame))
            throw FormError("a secret's name isn't one, or comes twice");
        out.push_back(std::move(given));
    }
    return out;
}

} // namespace

void wipeTexts(json& value) {
    if (value.is_string()) {
        auto& text = value.get_ref<std::string&>();
        secrets::wipe(text.data(), text.size());
    } else if (value.is_structured()) {
        for (auto& one : value) wipeTexts(one);
    }
}

DocumentSecrets::DocumentSecrets(Store& store, bool threaded, std::function<void()> onFinished)
    : store_(store), works_(threaded, std::move(onFinished)) {}

DocumentSecrets::~DocumentSecrets() {
    lock();
}

std::shared_ptr<SecretsWork> DocumentSecrets::prepare(const json& cmd) {
    if (cmd.at("cmd") == "secretsOpen") {
        if (!cmd.contains("block")) throw FormError("secretsOpen needs a block");
        return std::make_shared<Open>(store_, *this, readBlock(cmd["block"]),
                                      secrets::secretBytes(textOf(cmd, "password")));
    }
    std::optional<Block> old;
    std::optional<SecretBytes> password;
    if (cmd.contains("old")) old = readBlock(cmd["old"]);
    if (cmd.contains("password")) password = secrets::secretBytes(textOf(cmd, "password"));
    return std::make_shared<Seal>(store_, *this, readGiven(cmd), std::move(old),
                                  std::move(password));
}

std::shared_ptr<SecretsWork> DocumentSecrets::start(const json& cmd) {
    auto work = prepare(cmd);
    works_.add(work);
    return work;
}

json DocumentSecrets::run(const json& cmd) {
    const auto work = prepare(cmd);
    while (!work->advance()) {
    }
    if (work->failure) std::rethrow_exception(work->failure);
    return std::move(work->answer);
}

void DocumentSecrets::lock() {
    const std::lock_guard<std::mutex> l(mu_);
    works_.cancel([](const SecretsWork&) { return true; });
    key_.reset();
}

std::shared_ptr<const DocumentSecrets::Key> DocumentSecrets::key() const {
    const std::lock_guard<std::mutex> l(mu_);
    return key_;
}

void DocumentSecrets::keep(const SecretsWork& work, std::shared_ptr<const Key> key) {
    const std::lock_guard<std::mutex> l(mu_);
    if (!work.cancelled) key_ = std::move(key);
}

} // namespace bineye::bitsmixer

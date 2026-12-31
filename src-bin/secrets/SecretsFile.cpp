#include "SecretsFile.h"

#include "../infrastructure/Base64.h"
#include "JsonText.h"

#include <algorithm>
#include <initializer_list>
#include <optional>

namespace bineye::secrets {

namespace {

constexpr uint64_t kVersion = 1;

bool isId(std::string_view id) {
    return id.size() == 32 && id.find_first_not_of("0123456789abcdef") == std::string_view::npos;
}

// Base64 with one way to write its bytes, so that no changed character goes unseen
std::optional<std::string> bytesOf(const std::string& text) {
    std::string bytes;
    if (!Base64::decode(text, bytes) || Base64::encode(bytes) != text) return std::nullopt;
    return bytes;
}

// The members whose names aren't in `known`, as they are written again
template <typename To>
To restOf(const std::vector<json::Member>& members, std::initializer_list<const char*> known) {
    To rest;
    const auto put = [&](std::string_view text) {
        rest.insert(rest.end(), text.begin(), text.end());
    };
    for (const auto& [name, value] : members) {
        if (std::find(known.begin(), known.end(), name) != known.end()) continue;
        put(", ");
        json::putText(rest, name);
        put(": ");
        put(value);
    }
    return rest;
}

bool readKeeper(std::string_view text, Keeper& out) {
    const auto key = json::members(text);
    if (!key) return false;
    const auto by = json::getText(*key, "by");
    if (by == "system") {
        out.system = json::getText(*key, "system");
        const auto blob = bytesOf(json::getText(*key, "blob"));
        if (out.system.empty() || !blob) return false;
        out.blob = *blob;
        return true;
    }
    if (by != "password" || json::getText(*key, "derivation") != "argon2id") return false;
    out.isPassword = true;
    const auto salt = bytesOf(json::getText(*key, "salt"));
    const auto setting = [&](const char* name) -> uint32_t {
        const auto value = json::number(json::get(*key, name));
        return value && *value <= kMostMemory ? static_cast<uint32_t>(*value) : 0;
    };
    if (!salt) return false;
    out.password = {setting("memory"), setting("passes"), setting("lanes"), *salt};
    return isWithinBounds(out.password);
}

bool readEntries(std::string_view text, std::vector<Entry>& out) {
    const auto list = json::items(text);
    if (!list) return false;
    for (const auto item : *list) {
        const auto one = json::members(item);
        if (!one) return false;
        Entry entry;
        entry.id = json::getText(*one, "id");
        entry.name = json::getText(*one, "name");
        const auto changed = json::number(json::get(*one, "changed"));
        const auto isSame = [&](const Entry& e) {
            return e.id == entry.id || e.name == entry.name;
        };
        if (!isId(entry.id) || !isSecretName(entry.name) || !changed ||
            std::any_of(out.begin(), out.end(), isSame))
            return false;
        entry.changed = *changed;
        entry.rest = restOf<std::string>(*one, {"id", "name", "changed"});
        out.push_back(std::move(entry));
    }
    return true;
}

} // namespace

std::string newId() {
    std::string id;
    for (const char c : randomBytes(16)) {
        id += "0123456789abcdef"[static_cast<unsigned char>(c) >> 4];
        id += "0123456789abcdef"[static_cast<unsigned char>(c) & 15];
    }
    return id;
}

bool isSecretName(std::string_view name) {
    const auto isLetter = [](char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_';
    };
    const auto isDigit = [](char c) { return c >= '0' && c <= '9'; };
    return !name.empty() && name.size() <= 64 && isLetter(name.front()) &&
           std::all_of(name.begin(), name.end(), [&](char c) { return isLetter(c) || isDigit(c); });
}

FileState readSecretsFile(std::string_view text, SecretsFile& out) {
    out = {};
    const auto file = json::members(text);
    if (!file) return FileState::damaged;
    const auto version = json::number(json::get(*file, "version"));
    if (!version || *version == 0) return FileState::damaged;
    if (*version > kVersion) return FileState::newer;
    out.id = json::getText(*file, "id");
    const auto nonce = bytesOf(json::getText(*file, "nonce"));
    const auto sealed = bytesOf(json::getText(*file, "values"));
    // The associated data ends where the values begin, so nothing may come after them
    if (file->back().name != "values" || !isId(out.id) || !nonce || nonce->size() != kNonceBytes ||
        !sealed || sealed->size() < kTagBytes || !readKeeper(json::get(*file, "key"), out.keeper) ||
        !readEntries(json::get(*file, "secrets"), out.entries))
        return FileState::damaged;
    out.rest = restOf<std::string>(*file, {"version", "id", "key", "secrets", "nonce", "values"});
    const auto begin = static_cast<size_t>(file->back().value.data() - text.data()) + 1;
    out.associated = std::string(text.substr(0, begin));
    out.nonce = *nonce;
    out.sealed = *sealed;
    return FileState::ok;
}

Opened openValues(const SecretsFile& file, std::string_view key, Values& out) {
    out.clear();
    SecretBytes plain;
    if (!open(key, file.nonce, file.associated, file.sealed, plain)) return Opened::wrongKey;
    const auto all = json::members(view(plain));
    if (!all) return Opened::damaged;
    for (const auto& [id, text] : *all) {
        const auto one = json::members(text);
        auto value = one ? json::text(json::get(*one, "value")) : std::nullopt;
        if (!value) return Opened::damaged;
        out[id] = {std::move(*value), restOf<SecretBytes>(*one, {"value"})};
    }
    const auto hasValue = [&](const Entry& entry) { return out.count(entry.id) > 0; };
    return std::all_of(file.entries.begin(), file.entries.end(), hasValue) ? Opened::ok
                                                                           : Opened::damaged;
}

std::string writeSecretsFile(const SecretsFile& file, std::string_view key, const Values& values) {
    std::string text = "{\n  \"version\": " + std::to_string(kVersion) + ",\n  \"id\": ";
    json::putText(text, file.id);
    text += ",\n  \"key\": ";
    const auto& keeper = file.keeper;
    if (keeper.isPassword) {
        text += R"({"by": "password", "derivation": "argon2id", "memory": )" +
                std::to_string(keeper.password.memory) +
                ", \"passes\": " + std::to_string(keeper.password.passes) +
                ", \"lanes\": " + std::to_string(keeper.password.lanes) + ", \"salt\": ";
        json::putText(text, Base64::encode(keeper.password.salt));
    } else {
        text += R"({"by": "system", "system": )";
        json::putText(text, keeper.system);
        if (!keeper.blob.empty()) {
            text += ", \"blob\": ";
            json::putText(text, Base64::encode(keeper.blob));
        }
    }
    text += "},\n  \"secrets\": [";
    SecretBytes plain;
    append(plain, "{");
    for (const auto& entry : file.entries) {
        const bool isFirst = &entry == &file.entries.front();
        text += isFirst ? "\n    {\"id\": " : ",\n    {\"id\": ";
        json::putText(text, entry.id);
        text += ", \"name\": ";
        json::putText(text, entry.name);
        text += ", \"changed\": " + std::to_string(entry.changed) + entry.rest + "}";
        const auto& [value, rest] = values.at(entry.id);
        append(plain, isFirst ? "" : ", ");
        json::putText(plain, entry.id);
        append(plain, ": {\"value\": ");
        json::putText(plain, view(value));
        append(plain, view(rest));
        append(plain, "}");
    }
    append(plain, "}");
    text += file.entries.empty() ? "]" : "\n  ]";
    const std::string nonce = randomBytes(kNonceBytes);
    text += file.rest + ",\n  \"nonce\": ";
    json::putText(text, Base64::encode(nonce));
    text += ",\n  \"values\": \"";
    return text + Base64::encode(seal(key, nonce, text, view(plain))) + "\"\n}\n";
}

} // namespace bineye::secrets

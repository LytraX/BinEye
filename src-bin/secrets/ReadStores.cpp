#include "ReadStores.h"

#include "../../src-shared/cpp/bineye/secrets/json_text.h"
#include "../../src-shared/cpp/running/entry.h"
#include "../../src-shared/cpp/running/identity.h"
#include "../../src-shared/cpp/running/whole_file.h"

#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <cwctype>
#include <mutex>
#include <optional>
#include <thread>

namespace bineye::secrets {

namespace fs = std::filesystem;
using running::FileRead;

namespace {

// The app's list of each document's choices, and the one of its secrets (src-bin/bitsmixer/Links.h)
constexpr const char* kChoices = "bitsmixer/save-destinations.json";
constexpr const char* kAllowed = "secrets:device";
// No system that answers without a question takes as long
constexpr auto kLongest = std::chrono::seconds(10);

// A document as the app names it beside its choices (links::ownerKey)
std::string ownerOf(const std::string& doc, const std::string& docPath) {
    const fs::path given = running::pathFrom(docPath);
#ifdef _WIN32
    std::wstring file = running::resolved(given).value_or(given).wstring();
    for (wchar_t& c : file) c = c == L'/' ? L'\\' : static_cast<wchar_t>(std::towlower(c));
    return doc + " " + running::utf8Of(file);
#else
    return doc + " " + running::utf8Of(running::resolved(given).value_or(given));
#endif
}

// Gives up a system that would wait for an answer after all
class Limit {
public:
    explicit Limit(DeviceSecrets& of)
        : waiting_([this, &of] {
              std::unique_lock<std::mutex> lock(mu_);
              if (!over_.wait_for(lock, kLongest, [this] { return isOver_; })) of.end();
          }) {}
    ~Limit() {
        {
            std::lock_guard<std::mutex> lock(mu_);
            isOver_ = true;
        }
        over_.notify_all();
        waiting_.join();
    }
    Limit(const Limit&) = delete;
    Limit& operator=(const Limit&) = delete;

private:
    std::mutex mu_;
    std::condition_variable over_;
    bool isOver_ = false;
    std::thread waiting_;
};

SecretBytes failure(const char* why) {
    return secretBytes(std::string(R"({"error": ")") + why + "\"}");
}

// The system's own word for why it keeps no keys; "" when it does
std::string whyNoSystem(DeviceSecrets& store) {
    const SecretBytes said = store.answer(R"({"op": "list"})");
    const auto all = json::members(view(said));
    const auto system = all ? json::members(json::get(*all, "system")) : std::nullopt;
    return system ? json::getText(*system, "why") : std::string();
}

} // namespace

std::vector<StorePlace> storePlaces() {
    std::vector<StorePlace> places;
    for (auto& folder : running::dataFolders()) {
#ifdef _WIN32
        const char* name = places.empty() ? "app" : "store";
#else
        const char* name = places.empty() ? "app" : "snap";
#endif
        places.push_back({name, std::move(folder)});
    }
#ifdef __linux__
    if (const char* home = std::getenv("HOME"); home && *home)
        places.push_back(
            {"flatpak", fs::path(home) / ".var" / "app" / "io.lytrax.bineye" / "data" / "BinEye"});
#endif
    return places;
}

std::vector<std::string> allowedIn(const fs::path& folder, const std::string& doc,
                                   const std::string& docPath) {
    if (doc.empty() || docPath.empty()) return {};
    std::string text;
    FileRead read = running::readWhole(folder / kChoices, text);
    // A window may be putting a new one in its place just now
    for (int attempt = 0; read == FileRead::Failed && attempt < 5; ++attempt) {
        std::this_thread::sleep_for(std::chrono::milliseconds(25));
        read = running::readWhole(folder / kChoices, text);
    }
    const auto documents = read == FileRead::Ok ? json::members(text) : std::nullopt;
    if (!documents) return {};
    const auto choices = json::members(json::get(*documents, ownerOf(doc, docPath)));
    const std::string list = choices ? json::getText(*choices, kAllowed) : std::string();
    std::vector<std::string> ids;
    for (size_t at = 0; at < list.size();) {
        const size_t end = std::min(list.find(' ', at), list.size());
        if (end > at) ids.push_back(list.substr(at, end - at));
        at = end + 1;
    }
    return ids;
}

ReadStores::ReadStores(std::vector<StorePlace> places, MakeKey makeKey)
    : places_(std::move(places)), makeKey_(std::move(makeKey)) {}

SecretBytes ReadStores::list(const std::string& doc, const std::string& docPath) const {
    std::string reply = R"({"stores": [)";
    bool isFirst = true;
    for (size_t at = 0; at < places_.size(); ++at) {
        const auto& place = places_[at];
        const Kept kept = DeviceSecrets(place.folder, nullptr, {}).kept();
        if (kept.state == "none") continue;
        reply += isFirst ? "{\"at\": " : ", {\"at\": ";
        isFirst = false;
        reply += std::to_string(at) + ", \"place\": ";
        json::putText(reply, place.name);
        reply += ", \"state\": ";
        json::putText(reply, kept.state);
        reply += kept.isPassword ? R"(, "by": "password", "secrets": [)"
                                 : R"(, "by": "system", "secrets": [)";
        const auto allowed = allowedIn(place.folder, doc, docPath);
        for (const auto& one : kept.entries) {
            reply += &one == &kept.entries.front() ? "{\"id\": " : ", {\"id\": ";
            json::putText(reply, one.id);
            reply += ", \"name\": ";
            json::putText(reply, one.name);
            const bool isAllowed =
                std::find(allowed.begin(), allowed.end(), one.id) != allowed.end();
            reply += isAllowed ? ", \"isAllowed\": true}" : ", \"isAllowed\": false}";
        }
        reply += "]}";
    }
    return secretBytes(reply + "]}");
}

SecretBytes ReadStores::read(const StorePlace& place, const std::vector<std::string>& ids,
                             std::string_view password) const {
    const Documents documents{
        [&](const std::string&, const std::string&) { return std::make_optional(ids); },
        [](const std::string&, const std::string&, const std::string&, bool) { return false; }};
    DeviceSecrets store(place.folder, makeKey_(), documents);
    if (!password.empty()) {
        SecretBytes request = secretBytes(R"({"op": "unlock", "password": )");
        json::putText(request, password);
        append(request, "}");
        SecretBytes said = store.answer(view(request));
        const auto all = json::members(view(said));
        if (all && !json::get(*all, "error").empty()) return said;
    }
    const Limit limit(store);
    SecretBytes said = store.answer(R"({"op": "read"})");
    const auto all = json::members(view(said));
    if (!all || json::getText(*all, "state") != "noSystem") return said;
    std::string reply = R"({"state": "noSystem", "why": )";
    json::putText(reply, whyNoSystem(store));
    return secretBytes(reply + "}");
}

SecretBytes ReadStores::answer(std::string_view request) {
    try {
        const auto asked = json::members(request);
        if (!asked) return failure("badRequest");
        const std::string op = json::getText(*asked, "op");
        if (op == "list")
            return list(json::getText(*asked, "doc"), json::getText(*asked, "docPath"));
        const auto at = json::number(json::get(*asked, "at"));
        const auto wanted = json::items(json::get(*asked, "ids"));
        if (op != "read" || !at || *at >= places_.size() || !wanted) return failure("badRequest");
        std::vector<std::string> ids;
        for (const auto one : *wanted) {
            const auto id = json::text(one);
            if (id) ids.emplace_back(view(*id));
        }
        const auto password = json::text(json::get(*asked, "password"));
        return read(places_[static_cast<size_t>(*at)], ids,
                    password ? view(*password) : std::string_view());
    } catch (...) {
        // Not why: it could have a part of the request
        return failure("failed");
    }
}

} // namespace bineye::secrets

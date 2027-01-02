#pragma once
// The stores of secrets that this user's BinEyes keep, for a program that only reads them: nothing
// is written, no store is made, and no question of the system's is brought up. What the script asks
// and is answered: src-shared/typescript/headless/commands/device-secrets.ts. C++17
#include "DeviceSecrets.h"

#include <filesystem>
#include <functional>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::secrets {

/// A BinEye's data folder: the app's own, or one that a package keeps apart
struct StorePlace {
    /// "app", "store", "snap" or "flatpak", as the script knows them
    std::string name;
    std::filesystem::path folder;
};

/// This user's, the app's own first
std::vector<StorePlace> storePlaces();

/// What a data folder says that the document may use. `doc`: its id; `docPath`: its file
std::vector<std::string> allowedIn(const std::filesystem::path& folder, const std::string& doc,
                                   const std::string& docPath);

class ReadStores {
public:
    using MakeKey = std::function<std::unique_ptr<SystemKey>()>;
    explicit ReadStores(std::vector<StorePlace> places, MakeKey makeKey = systemKey);

    /// A request's JSON, answered with one. Throws nothing.
    /// - `list`, with `doc` and `docPath`: what the files say by themselves
    /// - `read`, with a store's `at` from `list`, the `ids` wanted, and maybe a master `password`
    SecretBytes answer(std::string_view request);

private:
    SecretBytes list(const std::string& doc, const std::string& docPath) const;
    SecretBytes read(const StorePlace& place, const std::vector<std::string>& ids,
                     std::string_view password) const;

    const std::vector<StorePlace> places_;
    const MakeKey makeKey_;
};

} // namespace bineye::secrets

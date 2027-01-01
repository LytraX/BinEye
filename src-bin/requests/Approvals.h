#pragma once
// What documents may send without a question: what the user put in themselves, by the page's word,
// and what they always allow. In a file of this device, by the document and its file as links'
// approvals are, never in the document. The file is read at each look, so that what another window
// takes back counts here at once. C++17
#include "Address.h"
#include "NetworkPlace.h"

#include <filesystem>
#include <map>
#include <optional>
#include <string>
#include <vector>

namespace bineye::requests {

/// Where a secret goes: `place` is "header " and the header's name in small letters, or "body "
/// with the method and the path as it's written: "body POST /items/{{}}"
struct SecretUse {
    std::string secret;
    std::string place;

    bool operator==(const SecretUse& other) const {
        return secret == other.secret && place == other.place;
    }
};

struct Approval {
    Target target;
    std::vector<SecretUse> secrets;
    /// Linked files, by their paths
    std::vector<std::string> files;
    std::vector<NetworkPlace> nearby; // `near` is a word of Windows' headers

    bool has(const SecretUse& use) const;
    bool hasFile(const std::string& path) const;
    bool has(NetworkPlace place) const;
    /// All of `other`, which is for the same target
    bool has(const Approval& other) const;
    /// What `other` has more, for the same target
    void add(const Approval& other);
};

/// What one document may
struct Allowed {
    std::vector<Approval> servers;
    /// A value may say which server it is, for what has no secret and no linked file
    bool fromValues = false;

    std::optional<Approval> at(const Target& target) const;
    void add(const Allowed& more);
};

class Approvals {
public:
    explicit Approvals(std::filesystem::path file) : file_(std::move(file)) {}

    /// Nothing for a document that may send nowhere, and for a file that can't be read
    Allowed of(const std::string& owner) const;
    /// False when it couldn't be written
    bool add(const std::string& owner, const Allowed& more);
    bool forget(const std::string& owner, const Target& target);
    bool forgetFromValues(const std::string& owner);
    /// The user's own Save As: what the document may, under its new file too
    bool copy(const std::string& from, const std::string& to);

private:
    using All = std::map<std::string, Allowed>;
    bool read(All& all) const;
    template <typename Change>
    bool change(const Change& make);

    const std::filesystem::path file_;
};

} // namespace bineye::requests

#pragma once
// What the user allowed documents to send without being asked again (*Always allow*): in a file of
// this device, by the document and its file as links' approvals are, never in the document. The
// page can't write it: an entry is made from a question that the host asked and the user answered.
// The file is read at each look, so that what another window takes back counts here at once. C++17
#include "Address.h"
#include "NetworkPlace.h"

#include <filesystem>
#include <map>
#include <optional>
#include <string>
#include <vector>

namespace bineye::requests {

/// Where a secret goes: `place` is "body", or "header " and the header's name in small letters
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
    /// What `other` has more, for the same target
    void add(const Approval& other);
};

class Approvals {
public:
    explicit Approvals(std::filesystem::path file) : file_(std::move(file)) {}

    /// Nothing for a document that may send nowhere, and for a file that can't be read
    std::vector<Approval> of(const std::string& owner) const;
    std::optional<Approval> of(const std::string& owner, const Target& target) const;
    /// False when it couldn't be written
    bool add(const std::string& owner, const Approval& more);
    bool forget(const std::string& owner, const Target& target);
    /// The user's own Save As: what the document may, under its new file too
    bool copy(const std::string& from, const std::string& to);

private:
    using All = std::map<std::string, std::vector<Approval>>;
    bool read(All& all) const;
    template <typename Change>
    bool change(const Change& make);

    const std::filesystem::path file_;
};

} // namespace bineye::requests

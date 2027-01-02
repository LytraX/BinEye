#pragma once
// A request as the page gave it, read and checked, with its values: ready to go but for what
// nobody allowed. C++17
#include "Answers.h"
#include "Pieces.h"
#include "SecretSearch.h"

#include "../../src-shared/cpp/bineye/secrets/json_text.h"

#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::requests {

struct Header {
    std::string name;
    Made value;
    std::vector<std::string> secrets; // their names
    /// Cookies that came from this host without encryption, and may go back so
    bool isPlainAlready = false;
};

/// An address as it's written, before any value in it is read
struct Written {
    /// Nothing when a value says which server it is, and when it isn't an address
    std::optional<Target> target;
    /// From the path to a ?, with `{{}}` for a value
    std::string path;
};
Written writtenOf(const std::vector<Piece>& address);

struct Ready {
    std::string method;
    Address address;
    Written written;
    std::vector<Header> headers;
    std::optional<Made> body;
    std::vector<std::string> bodySecrets;
    /// Their places with the headers' names as they are written
    std::vector<SecretUse> uses;
    /// The linked files, by their paths
    std::vector<std::string> files;
    /// Known without a lookup: an address in numbers, or this computer's name
    std::optional<IpBytes> ip;
    /// Where that is, when it isn't out on the internet
    std::optional<NetworkPlace> place;

    bool isFollowing = false;
    int64_t timeoutMs = 60'000; // all of it, its redirects too
    uint64_t replyLimit = 16ull << 20;
};

/// The path of a file by its id: "" for one that came without, nothing for one nobody knows
using PathOf = std::function<std::optional<std::string>(const std::string& file)>;

/// Whether a cookie, as `name=value`, came from that host without encryption
using CameOpen = std::function<bool(const std::string& host, const std::string& cookie)>;

/// What is wrong with it, or nothing. `search` gets the secrets' values, and what is made with them
std::optional<Problem> readReady(const std::vector<secrets::json::Member>& call,
                                 const ReadValue& value, const PathOf& pathOf,
                                 const CameOpen& cameOpen, Ready& out, SecretSearch& search);

/// The place as an approval has it: a header's name in small letters, the body's with the method
/// and the path
SecretUse keyOf(const SecretUse& use, const std::string& method, const std::string& path);

/// True for one in a list as "|one|other|", in small letters
bool isListed(std::string_view list, const std::string& name);

/// The headers' names before a header's place, and the body's place
constexpr std::string_view kHeader = "header ";
constexpr const char* kInBody = "body";

/// A name that needs no lookup, or an address in numbers
std::optional<IpBytes> ipOf(const Target& target);
/// By a test's world, where there is one
NetworkPlace whereIs(const IpBytes& ip);

/// What nobody has allowed yet
struct Asking {
    bool isNewHost = false;
    std::vector<SecretUse> secrets;
    std::vector<std::string> files;
    bool isNear = false;

    bool isSome() const;
};

/// `allowed`: for its target, kept or in an answer. `fromValues`: a value may say which server it
/// is. `place`: where it leads, when that isn't out on the internet
Asking askingFor(const Ready& ready, const std::optional<Approval>& allowed, bool fromValues,
                 std::optional<NetworkPlace> place);

} // namespace bineye::requests

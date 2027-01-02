#pragma once
// What the page is answered, in JSON, by the types of
// src-shared/typescript/tools/bitsmixer/requests.ts. C++17
#include "Approvals.h"
#include "Transfer.h"

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::requests {

struct Asking;
struct Exchange;
struct Ready;

/// Why nothing came of a request
struct Problem {
    std::string code;
    bool wasSent = false;
    std::string place, node;
    /// The one it came to, when that isn't the address the user wrote
    std::string server;
    std::vector<std::string> secrets;
    std::optional<CertificateWord> certificate;
    std::optional<int64_t> ms;
    bool isConnecting = false;
    std::optional<uint64_t> limit;
};

/// A reply, and all that is told with it
struct Replied {
    /// With the time of all
    const Exchange& last;
    /// Those that were followed, the first one first
    const std::vector<Exchange>& redirects;
    const Ready& ready;
    const char* stop; // why the last one wasn't, or nullptr
    /// Each `Set-Cookie` of the way and of the reply, and the address that had it
    const std::vector<std::pair<std::string, std::string>>& cookies;
};

std::string textOf(const Problem& problem);
/// The stretches of a reply as it came that are never saved: its cookies
Stretches coveredInRaw(const HopReply& reply);
std::string textOf(const Replied& replied);
/// A question; `ip` and `place`: where it leads, when that is asked about
std::string questionText(const std::string& id, const Ready& ready, const Asking& asking,
                         const std::string& ip, std::optional<NetworkPlace> place);
std::string progressText(const std::string& id, Step step, int64_t done, int64_t total);
std::string approvalsText(const Allowed& allowed);
std::string refused(const char* why);

std::optional<Target> targetOf(std::string_view json);

} // namespace bineye::requests

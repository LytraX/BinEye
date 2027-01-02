#pragma once
// What a server's certificate says of itself, for the sentence about one that was refused. Whether
// it's good is the system's own word alone. C++17
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace bineye::requests {

enum class CertificateFault { expired, notYetValid, otherName, untrusted, revoked, other };

struct CertificateWord {
    CertificateFault fault = CertificateFault::other;
    /// When it ran out, or begins: milliseconds since 1970
    std::optional<int64_t> at;
};

/// The bytes of a certificate in PEM; empty for anything else
std::string derOf(std::string_view pem);

/// Why one that the system refused isn't good. `leaf`: its DER, empty when it's unknown. `system`:
/// what the system said for it, where its code says something
CertificateWord readFault(std::string_view leaf, const std::string& host,
                          std::optional<CertificateFault> system);

} // namespace bineye::requests

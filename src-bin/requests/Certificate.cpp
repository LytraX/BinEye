#include "Certificate.h"

#include "../../src-shared/cpp/bineye/secrets/crypto.h"

#include <openssl/x509v3.h>

#include <ctime>
#include <memory>

namespace bineye::requests {

namespace {

using Cert = std::unique_ptr<X509, decltype(&X509_free)>;

std::optional<int64_t> millisecondsOf(const ASN1_TIME* time) {
    const std::unique_ptr<ASN1_TIME, decltype(&ASN1_TIME_free)> epoch(ASN1_TIME_set(nullptr, 0),
                                                                      ASN1_TIME_free);
    int days = 0, seconds = 0;
    if (!epoch || ASN1_TIME_diff(&days, &seconds, epoch.get(), time) != 1) return std::nullopt;
    return (int64_t{days} * 86400 + seconds) * 1000;
}

bool isFor(X509* leaf, const std::string& host) {
    return X509_check_ip_asc(leaf, host.c_str(), 0) == 1 ||
           X509_check_host(leaf, host.data(), host.size(), 0, nullptr) == 1;
}

} // namespace

std::string derOf(std::string_view pem) {
    constexpr std::string_view begin = "-----BEGIN CERTIFICATE-----", end = "-----END";
    const size_t from = pem.find(begin);
    const size_t to = from == std::string_view::npos ? from : pem.find(end, from + begin.size());
    if (to == std::string_view::npos) return {};
    std::string digits;
    for (const char c : pem.substr(from + begin.size(), to - from - begin.size()))
        if (c > ' ') digits += c;
    return secrets::fromBase64(digits).value_or(std::string());
}

CertificateWord readFault(std::string_view leaf, const std::string& host,
                          std::optional<CertificateFault> system) {
    const auto* bytes = reinterpret_cast<const unsigned char*>(leaf.data());
    const Cert cert(
        leaf.empty() ? nullptr : d2i_X509(nullptr, &bytes, static_cast<long>(leaf.size())),
        X509_free);
    if (!cert) return {system.value_or(CertificateFault::other), std::nullopt};
    if (system == CertificateFault::revoked) return {*system, std::nullopt};
    const ASN1_TIME* until = X509_get0_notAfter(cert.get());
    const ASN1_TIME* from = X509_get0_notBefore(cert.get());
    if (X509_cmp_current_time(until) < 0) return {CertificateFault::expired, millisecondsOf(until)};
    if (X509_cmp_current_time(from) > 0)
        return {CertificateFault::notYetValid, millisecondsOf(from)};
    if (!isFor(cert.get(), host)) return {CertificateFault::otherName, std::nullopt};
    // One over it can have run out; its day isn't known then
    return {system.value_or(CertificateFault::untrusted), std::nullopt};
}

} // namespace bineye::requests

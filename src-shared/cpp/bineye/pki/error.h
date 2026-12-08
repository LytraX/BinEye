#pragma once
// Why PKI input can't be read (pki/pem.h, oid.h, der.h): `why` names the error (an op's error id),
// `values` fill its words
#include "core/errors.h"

#include <exception>
#include <string>
#include <utility>
#include <vector>

namespace bineye::pki {

class PkiError : public std::exception {
public:
    PkiError(const char* why, std::vector<std::pair<std::string, std::string>> values = {})
        : why(why), values(std::move(values)) {}
    const char* what() const noexcept override { return why; }
    const char* why;
    std::vector<std::pair<std::string, std::string>> values;
};

// The error as an op's own (`<op id>.errors.<why>`): every `why` an op can meet is in its texts
[[noreturn]] inline void refuse(const PkiError& e) {
    std::vector<ErrorValue> values;
    for (const auto& [name, value] : e.values) values.push_back({name, value});
    throw InputError(ErrorId{e.why, false}, std::move(values));
}

} // namespace bineye::pki

#pragma once
#include <filesystem>

/// `trust.pem`, and `<name>.pem` with `<name>.key` for good, expired, future, other and self
bool makeCertificates(const std::filesystem::path& folder);

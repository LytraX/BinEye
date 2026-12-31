// DPAPI: the key encrypted for the Windows user, and kept in the file itself. Windows never asks
#include "SystemKey.h"

#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

#include <dpapi.h>

namespace bineye::secrets {

namespace {

DATA_BLOB blobOf(const char* data, size_t size) {
    return {static_cast<DWORD>(size), reinterpret_cast<BYTE*>(const_cast<char*>(data))};
}

class DpapiKey : public SystemKey {
public:
    const char* kind() const override { return "dpapi"; }
    NoSystem unavailable() override { return NoSystem::none; }
    SystemAnswer look(const std::string&) override { return SystemAnswer::ok; }

    SystemAnswer make(const std::string&, SecretBytes& key, std::string& blob,
                      const Question&) override {
        key = randomKey();
        DATA_BLOB in = blobOf(key.data(), key.size()), out{};
        if (!CryptProtectData(&in, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN,
                              &out))
            return SystemAnswer::noSystem;
        blob.assign(reinterpret_cast<char*>(out.pbData), out.cbData);
        LocalFree(out.pbData);
        return SystemAnswer::ok;
    }

    SystemAnswer take(const std::string&, const std::string& blob, SecretBytes& key,
                      const Question&) override {
        DATA_BLOB in = blobOf(blob.data(), blob.size()), out{};
        if (!CryptUnprotectData(&in, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN,
                                &out))
            return SystemAnswer::missing;
        const auto* bytes = reinterpret_cast<const char*>(out.pbData);
        key.assign(bytes, bytes + out.cbData);
        wipe(out.pbData, out.cbData);
        LocalFree(out.pbData);
        return SystemAnswer::ok;
    }

    void remove(const std::string&) override {}
};

} // namespace

std::unique_ptr<SystemKey> systemKey() {
    return std::make_unique<DpapiKey>();
}

} // namespace bineye::secrets

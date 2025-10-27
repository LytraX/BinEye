#pragma once

#include <string>
#include <optional>
#include <json-c/json.h>

class FrontPackageInfo {
public:
    static FrontPackageInfo& instance();

    std::string name() const;
    std::string displayName() const;
    std::string version() const;
    std::string description() const;

    // Generic accessor for any property
    std::optional<std::string> get_string(const char* key) const;

    FrontPackageInfo(const FrontPackageInfo&) = delete;
    FrontPackageInfo& operator=(const FrontPackageInfo&) = delete;

    ~FrontPackageInfo();

private:
    FrontPackageInfo();
    struct json_object *pkg_;
};

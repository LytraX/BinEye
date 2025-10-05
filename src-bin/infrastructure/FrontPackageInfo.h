#pragma once

#include <string>
#include <optional>
#include <json-c/json.h>
#include <cmrc/cmrc.hpp>

CMRC_DECLARE(assets);

class FrontPackageInfo {
public:
    static FrontPackageInfo& instance() {
        static FrontPackageInfo inst;
        return inst;
    }

    std::string name() const {
        auto result = get_string("name");
        return result.has_value() ? result.value() : "";
    }

    std::string displayName() const {
        auto result = get_string("displayName");
        return result.has_value() ? result.value() : "";
    }

    std::string version() const {
        auto result = get_string("version");
        return result.has_value() ? result.value() : "";
    }

    std::string description() const {
        auto result = get_string("description");
        return result.has_value() ? result.value() : "";
    }

    // Generic accessor for any property
    std::optional<std::string> get_string(const char* key) const {
        if (!pkg_) return std::nullopt;

        struct json_object *obj;
        if (json_object_object_get_ex(pkg_, key, &obj)) {
            return json_object_get_string(obj);
        }
        return std::nullopt;
    }

    FrontPackageInfo(const FrontPackageInfo&) = delete;
    FrontPackageInfo& operator=(const FrontPackageInfo&) = delete;

    ~FrontPackageInfo() {
        if (pkg_) {
            json_object_put(pkg_);
        }
    }

private:
    FrontPackageInfo() : pkg_(nullptr) {
        try {
            auto fs = cmrc::assets::get_filesystem();
            auto file = fs.open("package.json");
            std::string json_content(file.begin(), file.end());
            pkg_ = json_tokener_parse(json_content.c_str());
        } catch (...) {
            pkg_ = nullptr;
        }
    }

    struct json_object *pkg_;
};

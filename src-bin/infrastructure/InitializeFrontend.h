#pragma once

#include <webview.h>
#include <fmt/format.h>
#include <string>
#include <vector>
#include <optional>
#include "../system/CliArgs.h"
#include "../utils/StringUtils.h"

namespace InitializeFrontend {
    inline std::string formatJsValue(const std::optional<std::string>& value) {
        if (value.has_value()) {
            return "'" + StringUtils::escapeForJs(*value) + "'";
        }
        return "null";
    }

    inline void initialize(webview::webview& w, const CliArgs::ParseResult& cliResult) {
        std::vector<std::string> properties;

        // Add error property
        std::optional<std::string> error = cliResult.success
            ? std::nullopt
            : std::optional<std::string>(cliResult.errorMessage);

        // Build JavaScript object
        std::string jsCode = fmt::format(R"(
            window.bineye.args = {{
                error: {},
                filePath: {}
            }};
        )",
            formatJsValue(error),
            formatJsValue(cliResult.filePath)
        );

        w.init(jsCode);

        // Log to console
        if (!cliResult.success) {
            fmtprint("[Backend Error] {}\n", cliResult.errorMessage);
        } else if (cliResult.filePath.has_value()) {
            fmtprint("[Backend] Opening file: {}\n", *cliResult.filePath);
        }
    }
}

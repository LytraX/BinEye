#pragma once

#include <webview.h>
#include <fmt/format.h>
#include <string>
#include <optional>
#include "../system/CliArgs.h"
#include "../utils/JsUtils.h"

namespace InitializeFrontend {
    inline void initialize(webview::webview& w, const CliArgs::ParseResult& cliResult) {
        // Add error property
        std::optional<std::string> error = cliResult.success
            ? std::nullopt
            : std::optional<std::string>(cliResult.errorMessage);

        // Build JavaScript object
        std::string jsCode = fmt::format(R"(
            window.bineye.args = {{
                error: {},
                filePath: {},
                fresh: {}
            }};
        )",
            JsUtils::formatJsValue(error),
            JsUtils::formatJsValue(cliResult.filePath),
            cliResult.fresh ? "true" : "false"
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

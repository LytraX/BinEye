#pragma once

#include <webview.h>
#include <fmt/format.h>
#include <string>
#include <optional>
#include "../system/CliArgs.h"
#include "../utils/JsUtils.h"

namespace InitializeFrontend {
    // `windowId`: this window's among the BinEyes that run (agents/AgentHost.h)
    inline void initialize(webview::webview& w, const CliArgs::ParseResult& cliResult,
                           const std::string& windowId) {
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
            JsUtils::formatJsValue(cliResult.fresh ? std::optional<std::string>(windowId)
                                                   : std::nullopt)
        );

        w.init(jsCode);

        // Log to console
        if (!cliResult.success) {
            fmtprintln("[Backend Error] {}", cliResult.errorMessage);
        } else if (cliResult.filePath.has_value()) {
            fmtprintln("[Backend] Opening file: {}", *cliResult.filePath);
        }
    }
}

#pragma once

#include <webview.h>
#include <string>
#include <fmt/format.h>
#include "InstallKind.h"
#include "../utils/AppUtils.h"
#include "../utils/JsUtils.h"

namespace AcknowledgeBackend {

    inline std::string getOS() {
        #ifdef _WIN32
            return "windows";
        #elif __APPLE__
            return "macos";
        #elif __linux__
            return "linux";
        #else
            return "unknown";
        #endif
    }

    inline std::string getArchitecture() {
        #if defined(__x86_64__) || defined(_M_X64)
            return "x64";
        #elif defined(__i386__) || defined(_M_IX86)
            return "x86";
        #elif defined(__aarch64__) || defined(_M_ARM64)
            return "arm64";
        #elif defined(__arm__) || defined(_M_ARM)
            return "arm";
        #elif defined(__riscv) && (__riscv_xlen == 64)
            return "riscv64";
        #elif defined(__riscv) && (__riscv_xlen == 32)
            return "riscv32";
        #else
            return "unknown";
        #endif
    }

    inline void acknowledge(webview::webview& w, InstallKind::Kind installKind) {
        const char* kind = InstallKind::name(installKind);
        std::string jsCode = fmt::format(R"(
            window.bineye = {{
                os: {{
                    platform: '{}',
                    arch: '{}'
                }},
                backend: {{
                    implementation: 'cpp',
                    msPackageName: {},
                    installKind: {}
                }}
            }};
        )",
            getOS(),
            getArchitecture(),
            JsUtils::formatJsValue(AppUtils::getMSPackageName()),
            JsUtils::formatJsValue(kind ? std::optional<std::string>(kind) : std::nullopt)
        );

        w.init(jsCode);
    }
}

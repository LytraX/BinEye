#include <iostream>
#include <filesystem>
#include <thread>
#include <string>
#include <unordered_map>
#include <httplib.h>
#include <webview.h>
#include <fmt/core.h>
#include <json-c/json.h>

#include "infrastructure/IconManager.h"
#include "infrastructure/Server.h"
#include "infrastructure/Console.h"
#include "infrastructure/FrontPackageInfo.h"
#include "infrastructure/AcknowledgeBackend.h"
#include "infrastructure/FileSystemBindings.h"
#include "infrastructure/ExternalUrlBindings.h"
#include "infrastructure/HostStorage.h"
#include "infrastructure/WindowClose.h"
#include "infrastructure/InitializeFrontend.h"
#include "system/CliArgs.h"
#include "system/MacMenu.h"
#include "system/MacOpenDocuments.h"
#include "utils/PathUtils.h"
#include "bineye.h"

int main(int argc, char* argv[]) {
    // Parse CLI arguments first
    auto cliResult = CliArgs::parse(argc, argv);

    // Compute the "baseDir" where index.html actually lives in dev.
    std::filesystem::path exe = std::filesystem::canonical(argv[0]);
    auto rootDir = PathUtils::locateDevRootDir(exe);
    std::string logFile = (rootDir / "debug.log").string();
    bool devMode = Console::initialize(logFile);
    auto& pkg = FrontPackageInfo::instance();

    Server::initialize(exe);
    Server::start();

    std::string url = Server::getUrl();

    fmtprint("Application: {} v{}\n", pkg.name(), pkg.version());
    fmtprint("Executable path: {}\n", exe.u8string());
    fmtprint("Server URL: {}\n", url);

    // macOS: the standard main menu, so the Cmd editing keys and Cmd+Q reach the web view. The
    // other platforms keep the menu-less window; these calls do nothing there.
    MacMenu::install(pkg.displayName());

    // macOS: capture the 'odoc' Apple Event a double-clicked document sends, from here on. The
    // other platforms have no such event; these calls do nothing there.
    MacOpenDocuments::install();

    webview::webview w(true, nullptr);
    w.set_title(pkg.displayName());

    IconManager::setIcon(w);
    AcknowledgeBackend::acknowledge(w);

    // Register file system bindings
    FileSystemBindings::registerBindings(w);

    // Register external URL bindings
    ExternalUrlBindings::registerBindings(w);

    // A document the Finder handed over during launch opens like one from argv (macOS only)
    MacOpenDocuments::mergeStartupFile(cliResult);

    // Initialize frontend with CLI data
    InitializeFrontend::initialize(w, cliResult);

    // The storage file (after window.bineye exists), and closing without losing its last write
    HostStorage::registerBindings(w, Server::serverPort);
    WindowClose::install(w);

    // From here an 'odoc' event opens the document in this running app (macOS only)
    MacOpenDocuments::enableDelivery(w);

    // w.bind("startLongTask", [&](const std::string &raw) -> std::string {
    //     // parse with json-c
    //     json_object *jarr = json_tokener_parse(raw.c_str());
    //     if (!jarr ||
    //         json_object_get_type(jarr) != json_type_array ||
    //         json_object_array_length(jarr) < 1)
    //     {
    //         if (jarr) json_object_put(jarr);
    //         throw std::runtime_error("Invalid JSON callback name");
    //     }

    //     json_object *jname = json_object_array_get_idx(jarr, 0);
    //     if (json_object_get_type(jname) != json_type_string) {
    //         json_object_put(jarr);
    //         throw std::runtime_error("Callback name is not a string");
    //     }

    //     std::string cbName = json_object_get_string(jname);
    //     json_object_put(jarr);

    //     std::thread([cbName, &w]() {
    //         constexpr int STEPS = 50;
    //         for (int i = 0; i <= STEPS; ++i) {
    //             std::this_thread::sleep_for(std::chrono::milliseconds(200));
    //             int pct = (i * 100) / STEPS;
    //             fmtprint("[Backend Call] {}: {}%\n", cbName, pct);
    //             std::string js = std::string("window['")
    //                            + cbName
    //                            + "']("
    //                            + std::to_string(pct)
    //                            + ");";
    //             w.dispatch([js, &w]() { w.eval(js); });
    //         }
    //     }).detach();

    //     return "";  // success
    // });

    w.navigate(url);
    // Size must be set last to take effect
    // w.set_size(800, 600, WEBVIEW_HINT_MIN); // Not working when using with NONE
    w.set_size(800, 600, WEBVIEW_HINT_NONE); // Set actual size
    w.run();

    Console::shutdown();
    Server::stop();

    return 0;
}

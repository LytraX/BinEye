#include <filesystem>
#include <string>
// httplib.h before webview.h: on Linux, webview pulls in gtk/X11 headers that define macros
// (e.g. Success, None) which break httplib.h if it gets parsed first.
#include <httplib.h>
#include <webview.h>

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

int main(int argc, char* argv[]) {
    // Parse CLI arguments first
    auto cliResult = CliArgs::parse(argc, argv);

    // Compute the "baseDir" where index.html actually lives in dev.
    std::filesystem::path exe = std::filesystem::canonical(argv[0]);
    auto rootDir = PathUtils::locateDevRootDir(exe);
    std::string logFile = (rootDir / "debug.log").string();
    Console::initialize(logFile);
    auto& pkg = FrontPackageInfo::instance();

    Server::initialize();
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

    // The debug flag reaches the web engine: on Windows it is put_AreDevToolsEnabled (fork
    // win32_edge.hh). A release window that opens a console on F12 is an entry point for anyone
    // with the app open - DevTools is for debug builds only (task 68, M2).
#ifdef BINEYE_DEBUG
    webview::webview w(true, nullptr);
#else
    webview::webview w(false, nullptr);
#endif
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

    w.navigate(url);
    // Size must be set last to take effect
    w.set_size(800, 600, WEBVIEW_HINT_NONE); // Set actual size
    w.run();

    Console::shutdown();
    Server::stop();

    return 0;
}

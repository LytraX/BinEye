#include <cctype>
#include <filesystem>
#include <memory>
#include <string>
// httplib.h before webview.h: on Linux, webview pulls in gtk/X11 headers that define macros
// (e.g. Success, None) which break httplib.h if it gets parsed first.
#include <httplib.h>
#include <webview.h>

#include "infrastructure/Appearance.h"
#include "infrastructure/AtomicFile.h"
#include "infrastructure/IconManager.h"
#include "infrastructure/RecentFiles.h"
#include "infrastructure/Server.h"
#include "infrastructure/Console.h"
#include "infrastructure/FrontPackageInfo.h"
#include "infrastructure/AcknowledgeBackend.h"
#include "infrastructure/FileSystemBindings.h"
#include "infrastructure/ExternalUrlBindings.h"
#include "infrastructure/HostStorage.h"
#include "infrastructure/InstallKind.h"
#include "infrastructure/MenuEntryBindings.h"
#include "infrastructure/PasteBindings.h"
#include "infrastructure/SidebarWindow.h"
#include "infrastructure/UpdateCheck.h"
#include "infrastructure/WindowClose.h"
#include "infrastructure/WindowGeometry.h"
#include "infrastructure/InitializeFrontend.h"
#include "system/CliArgs.h"
#include "system/FormHistory.h"
#include "system/GtkLayers.h"
#include "system/GtkProxy.h"
#include "system/MacMenu.h"
#include "system/MacOpenDocuments.h"
#include "utils/PathUtils.h"
#include "utils/StringUtils.h"
#ifdef BINEYE_HAS_ENGINE
#include "agents/AgentHost.h"
#include "agents/McpMain.h"
#include "bitsmixer/Bindings.h"
#include "bitsmixer/EngineHost.h"
#include "bitsmixer/EngineMain.h"
#include "bitsmixer/SelfTest.h"
#endif

#ifdef _WIN32
#include <shellapi.h>  // CommandLineToArgvW
#include <vector>
#elif defined(__APPLE__)
#import <AppKit/AppKit.h>  // the bind-failure NSAlert
#elif defined(__linux__)
#include <gtk/gtk.h>  // the bind-failure message dialog (httplib.h above already parsed first)
#endif

#ifdef _WIN32

namespace {

// The command line and the exe path, read as UTF-16 and converted once to the app's UTF-8. The
// CRT's ANSI argv replaces every character outside the machine's ANSI code page with '?': an
// install folder or a document name with such characters (a Chinese folder on a Greek machine)
// would mangle the path, and fs::canonical on the mangled argv[0] would throw and abort the app
// before any window appeared. macOS and Linux keep their native UTF-8 argv; there this
// code does not exist.

// The arguments of GetCommandLineW(), as UTF-8 with the argv shape parse() wants.
struct Utf8CommandLine {
    std::vector<std::string> storage; // the argument strings
    std::vector<char*> argv;          // pointers into storage
};

Utf8CommandLine readCommandLine() {
    Utf8CommandLine result;
    int count = 0;
    LPWSTR* wide = CommandLineToArgvW(GetCommandLineW(), &count);
    if (wide) {
        for (int i = 0; i < count; ++i) {
            result.storage.push_back(StringUtils::wideToUtf8(wide[i]));
        }
        LocalFree(wide);
        for (auto& arg : result.storage) {
            result.argv.push_back(arg.data());
        }
    }
    return result;
}

// The exe path from the module itself, never from argv[0]. canonical() still resolves it (dev
// layouts depend on it); when it fails the raw path is used - a start must not die over a log
// file location.
std::filesystem::path modulePath() {
    std::vector<wchar_t> buffer(32 * 1024);
    const DWORD length =
        GetModuleFileNameW(nullptr, buffer.data(), static_cast<DWORD>(buffer.size()));
    const std::filesystem::path path =
        (length > 0 && length < buffer.size()) ? std::filesystem::path(buffer.data())
                                               : std::filesystem::path(L"BinEye.exe");
    std::error_code ec;
    const std::filesystem::path canonical = std::filesystem::canonical(path, ec);
    return ec ? path : canonical;
}

} // namespace
#endif

namespace {

// The error box for a server that could not bind: a window over a page nothing can
// serve is worse than no window, so the app says so and quits. Best effort: when no dialog can
// be shown (no display for the Linux one), the log line and the non-zero exit still stand.
void showStartupError(const std::string& message) {
#ifdef _WIN32
    MessageBoxW(nullptr, StringUtils::utf8ToWide(message).c_str(), L"BinEye", MB_OK | MB_ICONERROR);
#elif defined(__APPLE__)
    // bineye.cpp compiles as Objective-C++ (CMakeLists); no ARC here, and the alert lives until
    // the quit that follows this function, like the menu of system/MacMenu.h
    @autoreleasepool {
        [NSApplication sharedApplication];
        NSAlert* alert = [[NSAlert alloc] init];
        alert.messageText = @"BinEye";
        alert.informativeText = [NSString stringWithUTF8String:message.c_str()];
        [alert runModal];
    }
#elif defined(__linux__)
    // gtk_init_check: TRUE when a display could be opened; at the greeter it cannot. GTK3 takes
    // the nullable (argc, argv) pair; the argument-less form is GTK4 only (the VM's
    // GTK3 build caught this).
#if GTK_CHECK_VERSION(4, 0, 0)
    if (gtk_init_check()) {
#else
    if (gtk_init_check(nullptr, nullptr)) {
#endif
        GtkWidget* dialog = gtk_message_dialog_new(nullptr, GTK_DIALOG_MODAL, GTK_MESSAGE_ERROR,
                                                   GTK_BUTTONS_OK, "%s", message.c_str());
        gtk_dialog_run(GTK_DIALOG(dialog));
        gtk_widget_destroy(dialog);
    }
#endif
}

} // namespace

int main(int argc, char* argv[]) {
#ifdef BINEYE_HAS_ENGINE
    // The MCP server for agents is BinEye itself (docs/en/architecture/MCP.md, "In the app"): stdout
    // is the protocol's, so it comes before anything that could write there
    if (argc > 1 && std::string(argv[1]) == "--mcp") return bineyeMcpMain(argc, argv);
    // BitsMixer's engine process is BinEye itself (docs/en/architecture/bitsmixer/HOST.md): before
    // anything of the app, so it opens no log, no server and no window
    for (int i = 1; i < argc; ++i) {
        if (std::string(argv[i]) == "--engine") return bmEngineMain(argc, argv);
    }
#endif
    // Parse CLI arguments first
#ifdef _WIN32
    Utf8CommandLine nativeArgs = readCommandLine();
#ifdef BINEYE_HAS_ENGINE
    {
        // BinEye --bm-selftest <out.json>: BitsMixer's self-test, never reached from the UI
        std::string selfTestOut;
        if (!nativeArgs.argv.empty() &&
            BmSelfTest::requested(static_cast<int>(nativeArgs.argv.size()),
                                  nativeArgs.argv.data(), selfTestOut)) {
            return BmSelfTest::run(selfTestOut);
        }
    }
#endif
    // The ANSI argv only as the fallback, when CommandLineToArgvW itself fails
    auto cliResult = nativeArgs.argv.empty()
        ? CliArgs::parse(argc, argv)
        : CliArgs::parse(static_cast<int>(nativeArgs.argv.size()), nativeArgs.argv.data());
    std::filesystem::path exe = modulePath();
#else
#ifdef BINEYE_HAS_ENGINE
    {
        // BinEye --bm-selftest <out.json>: BitsMixer's self-test, never reached from the UI
        std::string selfTestOut;
        if (BmSelfTest::requested(argc, argv, selfTestOut)) return BmSelfTest::run(selfTestOut);
    }
#endif
    auto cliResult = CliArgs::parse(argc, argv);
    // Not argv[0]: a program found by the PATH has its bare name there
    std::filesystem::path exe = InstallKind::executable();
#endif
#ifndef _WIN32
    if (bineye::lent::inSandbox()) AtomicFile::markStaged(HostStorage::directory() / "writing");
#endif
    // Compute the "baseDir" where index.html actually lives in dev.
    auto rootDir = PathUtils::locateDevRootDir(exe);
    std::filesystem::path logFile = rootDir / "debug.log";
    Console::initialize(logFile);
    auto& pkg = FrontPackageInfo::instance();

    Server::initialize();
    if (!Server::start()) {
        // Nothing can serve the page: say it plainly and leave, instead of opening
        // a window on a URL with nothing behind it.
        showStartupError("BinEye could not start its local web server: no free port on "
                         "localhost.\n\nClose other programs and start BinEye again.");
        Console::shutdown();
        return 1;
    }

    std::string url = Server::getUrl();

    fmtprintln("Application: {} v{}", pkg.name(), pkg.version());
    fmtprintln("Executable path: {}", exe.u8string());
    fmtprintln("Server URL: {}", url);

    // macOS: the standard main menu, so the Cmd editing keys and Cmd+Q reach the web view. The
    // other platforms keep the menu-less window; these calls do nothing there.
    MacMenu::install(pkg.displayName());

    // macOS: capture the 'odoc' Apple Event a double-clicked document sends, from here on. The
    // other platforms have no such event; these calls do nothing there.
    MacOpenDocuments::install();

#ifdef BINEYE_HAS_ENGINE
    // BitsMixer: its custom scheme must exist before the webview does (macOS, Linux). Only the
    // app's page may use it. Nothing starts until the page sends its first command.
    BitsMixerBindings::Options bmOptions;
    {
        auto origin = url.substr(0, url.find('/', url.find("://") + 3));
        for (auto& c : origin) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        bmOptions.appOrigin = origin;
        bmOptions.version = pkg.version();
        bmOptions.serverOrigin = "http://localhost:" + std::to_string(Server::serverPort);
    }
    BitsMixerBindings::prepareScheme(bmOptions);
#endif

    // Windows: the window appears as the process starts, as it will look (its title, its size, the
    // page's background), and WebView2 starts inside it, rather than the window waiting hidden
    // for WebView2, 0.6 to 0.8 s on a cold start (the webview fork's early_window). macOS and Linux
    // take only its frame (WindowGeometry below): their web views are created at once.
    constexpr int windowWidth = 800;
    constexpr int windowHeight = 600;
    auto& early = webview::early_window();
    early.show = true;
    early.title = pkg.displayName();
    early.width = windowWidth;
    early.height = windowHeight;
    early.has_background = true;
    Appearance::prepare();
    early.background = Appearance::background();
    // Every platform: the window is created where and as large as it was left (window.json),
    // checked against the monitors there are now; a first start is 800x600, centred
    WindowGeometry::prepare(windowWidth, windowHeight);
    // The windows the page may open, each tool's sidebar
    SidebarWindow::prepare(url, pkg.displayName());

    // The debug flag reaches the web engine: on Windows it is put_AreDevToolsEnabled (fork
    // win32_edge.hh). A release window that opens a console on F12 is an entry point for anyone
    // with the app open - DevTools is for debug builds only.
#ifdef BINEYE_DEBUG
    constexpr bool devTools = true;
#else
    constexpr bool devTools = false;
#endif
    std::unique_ptr<webview::webview> view;
    try {
        view = std::make_unique<webview::webview>(devTools, nullptr);
    } catch (const webview::exception& e) {
        // The window closed before WebView2 was ready: the user's choice, a quiet exit. Any other
        // failure (no WebView2 Runtime, its start refused) says so and quits, where an uncaught
        // exception ended the process silently seconds later; the fork destroys the early window
        // first, so no empty window is left behind
        const bool closed = e.error().code() == WEBVIEW_ERROR_CANCELED;
        if (!closed) {
            fmtprintln("WebView failed to start: {} ({})", e.error().message(),
                       static_cast<int>(e.error().code()));
            showStartupError(
                e.error().code() == WEBVIEW_ERROR_MISSING_DEPENDENCY
                    ? "BinEye needs the Microsoft Edge WebView2 Runtime, which isn't installed on "
                      "this computer.\n\nInstall it from Microsoft's website, then start BinEye "
                      "again."
                    : "BinEye could not start its web view (Microsoft Edge WebView2)" +
                          (e.error().message().empty() ? std::string(".")
                                                       : ": " + e.error().message()) +
                          "\n\nRestart the computer or repair the WebView2 Runtime, then start "
                          "BinEye again.");
        }
        Console::shutdown();
        Server::stop();
        return closed ? 0 : 1;
    }
    webview::webview& w = *view;
    w.set_title(pkg.displayName());

    Appearance::registerBindings(w);
    IconManager::setIcon(w);
    FormHistory::turnOff(w);
    GtkLayers::turnOff(w);
    GtkProxy::turnOffInSandbox(w);
    // How this copy was installed: whether it checks for updates itself (UPDATES.md)
    const InstallKind::Kind installKind = InstallKind::detect();
    AcknowledgeBackend::acknowledge(w, installKind);

    // Register file system bindings
    FileSystemBindings::registerBindings(w);

    // Register external URL bindings
    ExternalUrlBindings::registerBindings(w);

    UpdateCheck::registerBindings(w, installKind, pkg.version());

    MenuEntryBindings::registerBindings(w, installKind);

    RecentFiles::registerBindings(w);

    PasteBindings::registerBindings(w);

    MacMenu::bindPage(w);

#ifdef BINEYE_HAS_ENGINE
    // BitsMixer's bindings (src-bin/bitsmixer/Bindings.h)
    BitsMixerBindings::registerBindings(w, bmOptions);
    MacMenu::bindHistory(w);
    // This window's entry, and the agents' servers (src-bin/agents/AgentHost.h)
    AgentHost::start(w, installKind, pkg.version());
#endif

    // A document the Finder handed over during launch opens like one from argv (macOS only)
    MacOpenDocuments::mergeStartupFile(cliResult);
#ifdef BINEYE_HAS_ENGINE
    // The file the user handed over (a double-click, the command line) may be a BitsMixer
    // document: the app's Open reads its first bytes, and BitsMixer opens it
    if (cliResult.filePath) BitsMixerBindings::approveHandedFile(*cliResult.filePath);
#endif

    // Initialize frontend with CLI data
    std::string windowId;
#ifdef BINEYE_HAS_ENGINE
    windowId = AgentHost::windowId();
#endif
    InitializeFrontend::initialize(w, cliResult, windowId);

    // The storage file (after window.bineye exists), and closing without losing its last write
    HostStorage::registerBindings(w, Server::serverPort);
    // The window's place is saved as it settles and as it closes (before WindowClose, which
    // holds the first close back)
    WindowGeometry::install(w);
    SidebarWindow::registerBindings(w);
    WindowClose::install(w);

    // From here an 'odoc' event opens the document in this running app (macOS only)
    MacOpenDocuments::enableDelivery(w);

    w.navigate(url);
    // The window already has its place and size (early_window's frame). Without one (no monitor
    // found), the default size, set last to take effect
    if (!early.has_frame) {
        w.set_size(windowWidth, windowHeight, WEBVIEW_HINT_NONE);
    }
    w.run();

    PasteBindings::shutdown();
    UpdateCheck::shutdown();
    MenuEntryBindings::shutdown();
    MacMenu::detachPage();
    RecentFiles::shutdown();
#ifdef BINEYE_HAS_ENGINE
    AgentHost::shutdown();
    // Nothing of BitsMixer's may reach the window once it starts to go; the engine ends with it
    MacMenu::detachHistory();
    BitsMixerBindings::detach();
    bineye::bitsmixer::host::EngineHost::instance().shutdown();
#endif
    Console::shutdown();
    Server::stop();

    return 0;
}

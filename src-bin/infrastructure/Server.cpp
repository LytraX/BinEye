#include "Server.h"
#include <cctype>
#include <cstdlib>
#include <cmrc/cmrc.hpp>
#include "infrastructure/Console.h"
#include "infrastructure/HostStorage.h"

CMRC_DECLARE(assets); // Declare the resource namespace for "dist/"

namespace Server {

// Initialize global variables
httplib::Server svr;
std::thread svrThread;
bool isDev = false;
int serverPort = 0;

// A simple MIME-type lookup table for common asset extensions.
//
// Nothing is compressed (task 148): the page is on this machine, and cpp-httplib's brotli (a
// default feature of its vcpkg port, now off in vcpkg.json) compressed every response again at
// each start, at its highest quality: 2.7 s for the 1.4 MB main bundle and 1.8 s more for
// BitsMixer's chunk (docs/en/architecture/LOADING.md).
std::unordered_map<std::string, std::string> mimeTypes = {
    {".html", "text/html"},
    {".htm",  "text/html"},
    {".js",   "application/javascript"},
    {".mjs",  "text/javascript"},
    {".wasm", "application/wasm"},
    {".webmanifest", "application/manifest+json"},
    {".css",  "text/css"},
    {".json", "application/json"},
    {".svg",  "image/svg+xml"},
    {".png",  "image/png"},
    {".jpg",  "image/jpeg"},
    {".jpeg", "image/jpeg"},
    {".gif",  "image/gif"},
    {".ico",  "image/x-icon"},
    {".woff", "font/woff"},
    {".woff2","font/woff2"},
    {".ttf",  "font/ttf"},
    {".eot",  "application/vnd.ms-fontobject"},
    {".otf",  "font/otf"},
    // add more as needed
};

// The Host values the embedded server answers (task 70, L1): the app's own origins only. The
// port is always the random one this process bound, so a request whose Host names any other
// host:port - a DNS-rebinding page that pointed a hostname at loopback, an unrelated Host a
// local program put there - gets 403 instead of the app. Host is matched case-insensitively
// (httplib stores headers case-insensitively; we lowercase the value too).
static bool isAllowedHost(const std::string& host, int port) {
    std::string lower = host;
    for (char& c : lower) {
        c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    }
    const std::string suffix = ":" + std::to_string(port);
    return (lower == "localhost" + suffix || lower == "127.0.0.1" + suffix ||
            lower == "[::1]" + suffix);
}

/// Initialize the server (routes). Must be called before start().
void initialize(const std::function<void(httplib::Server&)>& extraRoutes) {
    // L1: reject a foreign Host before any route (the storage route included) sees it. serverPort
    // is set by start() before the server thread serves, so it is known by the first request.
    svr.set_pre_routing_handler([](const httplib::Request& req, httplib::Response& res) {
        if (isAllowedHost(req.get_header_value("Host"), serverPort)) {
            return httplib::Server::HandlerResponse::Unhandled;
        }
        res.status = 403;
        res.set_content("Forbidden", "text/plain");
        return httplib::Server::HandlerResponse::Handled;
    });

    // L7: cap the request body. The routes answer with tiny bodies and never need a request one,
    // so a few MB is generous headroom (the storage file the app keeps is far smaller) and stops
    // a local process from making the host read an unbounded body into memory.
    svr.set_payload_max_length(4u * 1024u * 1024u);

    // Before the release catch-all route
    HostStorage::registerRoutes(svr);
    if (extraRoutes) extraRoutes(svr);

#ifdef BINEYE_DEBUG
    isDev = true;
    fmtprint("[Server] Dev mode: ready for custom handlers or proxy\n");
#else
    isDev = false;
    auto fs = cmrc::assets::get_filesystem();
    fmtprint("[Server] Release mode: serving embedded static files\n");

    svr.Get(R"(.*)", [fs](const httplib::Request& req, httplib::Response& res) {
        std::string path = req.path;

        if (path == "/" || path.empty()) {
            path = "/index.html";
        }

        // Remove leading slash if present
        if (path.front() == '/') {
            path.erase(0,1);
        }

        // Add "dist/" prefix to the path
        std::string fullPath = "dist/" + path;

        try {
            // Get the file from the filesystem
            cmrc::file file = fs.open(fullPath);

            // Create a string with the file contents (no is_open() check needed - it throws if not found)
            std::string body(file.begin(), file.end());

            // Set MIME type
            std::string ext = std::filesystem::path(path).extension().string();
            auto it = mimeTypes.find(ext);
            const auto& mtype = (it != mimeTypes.end() ? it->second : "application/octet-stream");
            res.set_content(body, mtype);
        }
        catch (const std::exception&) {
            // A path with no file extension is one of the app's routes (/tools/words,
            // /tools/bitsmixer, /help/...): the app's page, so a reload or a deep link shows the
            // route (index.html's <base href="/"> resolves its assets from the root). A missing
            // file with an extension stays a 404.
            if (std::filesystem::path(path).extension().empty()) {
                try {
                    cmrc::file index = fs.open("dist/index.html");
                    res.status = 200;
                    res.set_content(std::string(index.begin(), index.end()), "text/html");
                    return;
                } catch (const std::exception&) {
                }
            }
            res.status = 404;
            res.set_content("Not Found", "text/plain");
        }
    });
#endif
    // Common: log requests and errors
    svr.set_logger([](const httplib::Request& req, const httplib::Response& res) {
        fmtprint("[HTTP] {} {} -> {}", req.method, req.path, res.status);
    });
    svr.set_error_handler([](const httplib::Request& req, httplib::Response& res) {
        fmtprint("[HTTP-ERR] {} {} -> {}", req.method, req.path, res.status);

        if (res.status == 404) {
            res.set_content("Not Found", "text/plain");
        } else if (res.status == 500) {
            res.set_content("Internal Server Error", "text/plain");
        } else {
            res.set_content("Error: " + std::to_string(res.status), "text/plain");
        }
    });
}

/// Start the HTTP server on a random free port on localhost. False when the bind failed.
bool start() {
    serverPort = svr.bind_to_any_port("localhost");
    if (serverPort == 0) {
        // bind_to_any_port returns 0 on failure (task 68, M6): until now the app opened a window
        // on port 0 with nothing behind it, and closed it with a confusing error page.
        fmtprint("[Server] Could not bind to a free port on localhost\n");
        return false;
    }
    fmtprint("[Server] Bound to port {}\n", serverPort);
    svrThread = std::thread([]() {
        // Start listening on the bound port
        svr.listen_after_bind();
    });

    // The thread must be stopped and joined before the process ends: destroying a joinable
    // std::thread calls std::terminate, and at exit() that aborts the quit (task 58: on macOS
    // Cmd+Q ends the app inside exit() - the webview fork calls [NSApp terminate:] and main
    // never returns from w.run(), so the stop() there does not run). atexit handlers registered
    // here run before the static destructors (later registration, reverse run order), so the
    // joinable thread is always gone before its destructor. Windows/Linux take the explicit
    // stop() after w.run(); this handler then does nothing.
    std::atexit(stop);
    return true;
}

/// Stop the HTTP server and join thread. Idempotent: called after w.run() and again at exit.
void stop() {
    svr.stop();
    if (svrThread.joinable()) svrThread.join();
}

/// Get the URL for WebView to navigate.
/// In dev: Vite dev server, in release: embedded server
std::string getUrl() {
    if (!isDev) return "http://localhost:" + std::to_string(serverPort);
    // The Vite dev server's port: BINEYE_DEV_PORT, as vite.config.ts reads it, else 5173. Only
    // the environment variable: the app doesn't read the repo's .env files
    int devPort = 5173;
    if (const char* value = std::getenv("BINEYE_DEV_PORT")) {
        const int port = std::atoi(value);
        if (port > 0 && port <= 65535) devPort = port;
    }
    return "http://localhost:" + std::to_string(devPort);
}

} // namespace Server

#include "Server.h"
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

// A simple MIME-type lookup table for common asset extensions
std::unordered_map<std::string, std::string> mimeTypes = {
    {".html", "text/html"},
    {".htm",  "text/html"},
    {".js",   "application/javascript"},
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

/// Initialize the server (routes). Must be called before start().
void initialize() {
    // Before the release catch-all route
    HostStorage::registerRoutes(svr);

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
    auto port = isDev ? 5173 : serverPort;
    return "http://localhost:" + std::to_string(port);
}

} // namespace Server

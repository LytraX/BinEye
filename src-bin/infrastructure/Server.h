#pragma once

// Server.h
// Embedded HTTP server, bound to a random free port on localhost.
// In debug builds (BINEYE_DEBUG) it serves only the storage route: the UI comes from the Vite
// dev server (http://localhost:5173, or the port in BINEYE_DEV_PORT).
// In release: it also serves the static files embedded via CMakeRC.

#include <functional>
#include <string>
#include <thread>
#include <unordered_map>
#include <httplib.h>

namespace Server {
    // Internal HTTP server
    extern httplib::Server svr;
    // Server thread
    extern std::thread svrThread;
    // Flag for dev mode
    extern bool isDev;
    // Port that the server is running on
    extern int serverPort;

    // A simple MIME-type lookup table for common asset extensions
    extern std::unordered_map<std::string, std::string> mimeTypes;

    /// Initialize the server (routes). Must be called before start(). `extraRoutes` adds routes
    /// before the release catch-all (BinEye --bm-selftest serves its page that way).
    void initialize(const std::function<void(httplib::Server&)>& extraRoutes = {});

    /// Start the HTTP server on a random free port on localhost. False when the bind failed
    /// (no free port): the caller must not open a window on a page nothing can serve.
    bool start();

    /// Stop the HTTP server and join the thread. Idempotent; also runs at exit.
    void stop();

    /// Get the URL for WebView to navigate.
    /// In dev: Vite dev server, in release: embedded server
    std::string getUrl();
}

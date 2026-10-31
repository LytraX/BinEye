#pragma once

// Server.h
// Embedded HTTP server for development and release.
// In dev (_DEBUG): exposes custom routes and can proxy to Vite.
// In release: serves static files embedded via CMakeRC.

#include <string>
#include <thread>
#include <filesystem>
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

    /// Initialize the server. Must be called before start().
    /// exePath: argv[0] path to determine dist location in release.
    void initialize(const std::filesystem::path& exePath);

    /// Start the HTTP server on localhost:8080.
    void start();

    /// Stop the HTTP server and join the thread. Idempotent; also runs at exit.
    void stop();

    /// Get the URL for WebView to navigate.
    /// In dev: Vite dev server, in release: embedded server
    std::string getUrl();
}

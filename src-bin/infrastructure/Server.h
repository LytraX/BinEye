#pragma once

// Server.h
// Embedded HTTP server for development and release.
// In dev (_DEBUG): exposes custom routes and can proxy to Vite.
// In release: serves static files embedded via CMakeRC.

#include <string>
#include <thread>
#include <filesystem>
#include <iostream>
#include <unordered_map>
#include <httplib.h>        // from cpp-httplib
#include <cmrc/cmrc.hpp>    // CMake Resource Compiler

#include "utils/PathUtils.h"
#include "infrastructure/Console.h"

CMRC_DECLARE(assets); // Declare the resource namespace for "dist/"

// put this near the top of main(), before starting the HTTP server:
std::filesystem::path logPath = std::filesystem::current_path() / "debug.log";
static std::ofstream logFile(logPath, std::ios::trunc);

// helper macro
#define LOG(...) do { logFile << __VA_ARGS__ << std::endl; } while(0)



namespace Server {
    // Internal HTTP server
    inline httplib::Server svr;
    // Server thread
    inline std::thread svrThread;
    // Flag for dev mode
    inline bool isDev = false;
    // Port that the server is running on
    inline int serverPort = 0;

    // A simple MIME-type lookup table for common asset extensions
    inline std::unordered_map<std::string, std::string> mimeTypes = {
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

    /// Initialize the server. Must be called before start().
    /// exePath: argv[0] path to determine dist location in release.
    inline void initialize(const std::filesystem::path& exePath) {
#ifdef BINEYE_DEBUG
        isDev = true;
        fmtprint("[Server] Dev mode: ready for custom handlers or proxy\n");
#else
        isDev = false;
        auto fs = cmrc::assets::get_filesystem();
        fmtprint("[Server] Release mode: serving embedded static files\n");

        // LOG("[CMRC Debug] Listing all embedded files:");
        // try {
        //     for (auto const& entry : fs.iterate_directory("")) {
        //         LOG(" - " + entry.filename() +
        //                (entry.is_directory() ? " (dir)" : " (file)"));

        //         // If it's a directory, also list its contents
        //         if (entry.is_directory()) {
        //             try {
        //                 for (auto const& subentry : fs.iterate_directory(entry.filename())) {
        //                     LOG("   - " + entry.filename() + "/" + subentry.filename() +
        //                            (subentry.is_directory() ? " (dir)" : " (file)"));
        //                 }
        //             } catch (const std::exception& e) {
        //                 LOG("   Error listing directory: " + std::string(e.what()));
        //             }
        //         }
        //     }
        // } catch (const std::exception& e) {
        //     LOG("[CMRC Debug] Error listing files: " + std::string(e.what()));
        // }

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
            catch (const std::exception& e) {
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

    /// Start the HTTP server on localhost:8080.
    inline void start() {
        serverPort = svr.bind_to_any_port("localhost");
        fmtprint("[Server] Bound to port {}\n", serverPort);
        svrThread = std::thread([]() {
            // Start listening on the bound port
            svr.listen_after_bind();
        });
    }

    /// Stop the HTTP server and join thread.
    inline void stop() {
        svr.stop();
        if (svrThread.joinable()) svrThread.join();
    }

    /// Get the URL for WebView to navigate.
    /// In dev: Vite dev server, in release: embedded server
    inline std::string getUrl() {
        if (isDev) {
            return "http://localhost:5173/";
        } else {
            return "http://localhost:" + std::to_string(serverPort) + "/index-prod.html";
        }
    }
}

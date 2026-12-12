#pragma once

// The decisions about the sidebar's own window (docs/en/architecture/HOST.md, "The sidebar's
// window") that need no platform: whether an address may open it, and whether it counts as open when
// the app quits. C++17.

#include <chrono>
#include <optional>
#include <string>

namespace SidebarRules {

constexpr const char* PAGE_PATH = "/sidebar-window.html";
/// The address's fragment for a window the page opens by itself, at a start or after a reload: it
/// comes without taking the focus.
constexpr const char* QUIET_FRAGMENT = "quiet";

enum class Answer {
    Platform, // not the sidebar's address: what the platform does on its own
    Refuse,   // its address, while one is open
    Open,
    OpenQuietly // without taking the focus
};

/// What a request for a new window at `url` gets: only the origin of the app's own page (`appUrl`)
/// with the sidebar's path, and one window at a time.
Answer answerTo(const std::string& url, const std::string& appUrl, bool isOpen);

using Time = std::chrono::steady_clock::time_point;

/// Close requests this near each other are one: closing every window of an app from the taskbar or
/// the dock asks each of them, a few milliseconds apart and in any order. A person who closes one
/// window and then the other takes longer.
constexpr std::chrono::milliseconds TOGETHER{500};

/// Whether the sidebar's window counts as open when the app quits: `isOpen` (open, or still to be
/// opened again by the page), unless the user asked to close it (`sidebarAsked`), and then only when
/// that came together with the main window's close request, or with the quit (`mainAsked`).
bool openAtQuit(bool isOpen, std::optional<Time> sidebarAsked, Time mainAsked);

} // namespace SidebarRules

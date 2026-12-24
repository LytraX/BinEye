#pragma once

// The decisions about a sidebar's own window (docs/en/architecture/HOST.md, "The sidebar's
// window") that need no platform: whether an address may open one and whose, and whether it counts
// as open when the app quits. C++17.

#include <chrono>
#include <cstddef>
#include <functional>
#include <iterator>
#include <optional>
#include <string>

namespace SidebarRules {

/// The tools whose sidebar has a window of its own: each has one.
enum class Tool { BitsMixer, Words };
constexpr Tool TOOLS[] = {Tool::BitsMixer, Tool::Words};
constexpr std::size_t TOOL_COUNT = std::size(TOOLS);

/// The tool by its name in the page ("bitsmixer", "words"); none for any other.
std::optional<Tool> toolNamed(const std::string& name);

/// The address's fragment says whose window it is and whether the page opens it by itself, at a
/// start or after a reload: "" and "quiet" are BitsMixer's, "words" and "words&quiet" Words'.
constexpr const char* PAGE_PATH = "/sidebar-window.html";

enum class Answer {
    Platform, // not the sidebar's address: what the platform does on its own
    Refuse,   // its address, while that tool's is open or with a fragment that isn't known
    Open,
    OpenQuietly // without taking the focus
};

struct Request {
    Answer answer = Answer::Platform;
    Tool tool = Tool::BitsMixer; // whose window it is, when it's to open
};

/// What a request for a new window at `url` gets: only the origin of the app's own page (`appUrl`)
/// with the sidebar's path, and one window of each tool at a time.
Request answerTo(const std::string& url, const std::string& appUrl,
                 const std::function<bool(Tool)>& isOpen);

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

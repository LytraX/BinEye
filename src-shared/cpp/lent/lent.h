#pragma once

// A Flatpak's sandbox has none of the user's files. What the user picks, double-clicks or drops is
// lent to it by the document portal, each as a folder of its own:
//
//   /run/user/1000/doc/1a2b3c4d/sheet.bitsmixer.bineye   a file
//   /run/user/1000/doc/5e6f7a8b/samples/…                a folder, with all that is in it
//
// So a file has two names here: its place, which the user knows and which every other program and
// the next start use, and the one it opens by. BinEye shows, keeps and compares places only, and
// asks here for the other name where it touches the disk. Outside of a sandbox both are the same
// and nothing is looked up. C++17; all paths are UTF-8.

#include <chrono>
#include <functional>
#include <map>
#include <mutex>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace bineye::lent {

/// Whether this process runs in a Flatpak's sandbox
bool inSandbox();

/// What a portal is asked with: the system's own, or a test's
struct Facts {
    /// The folder with what was lent, by each name it has in the sandbox
    std::vector<std::string> mounts;
    /// The place the portal gives for something lent (its attribute `host-path`); none where it
    /// says nothing
    std::function<std::optional<std::string>(const std::string&)> placeOf;
    std::function<bool(const std::string&)> writable;
    /// Whether the sandbox has a folder of its own there, which hides the user's: its home, `/tmp`
    std::function<bool(const std::string&)> own;
};

class Portal {
public:
    explicit Portal(Facts facts);

    /// Whether `path` is the name something lent opens by
    bool lends(const std::string& path) const;
    /// The place of a path. One that isn't lent is its own; so is one that an older portal says
    /// nothing about, which only `lends` tells then
    std::string placeOf(const std::string& path);
    /// The name to open a place by: the lent one, writable before readable. A place that wasn't
    /// lent is itself where the sandbox may see the user's folder; where it has one of its own
    /// instead, a name that is never there: a file written in that one would be gone with the
    /// window
    std::string openable(const std::string& place);

private:
    struct Found {
        std::string path;
        bool writable = false;
    };
    bool holds(const std::string& path, const std::string& place) const;
    std::optional<Found> known(const std::string& place);
    void look();

    const Facts facts_;
    std::mutex mutex_;
    /// By the place, the names it was seen to open by. Only these may be made where they aren't
    /// there: a save dialog's file, or one deleted since. The folder a file was lent with takes no
    /// other name, and what is written there under one is left on the user's disk
    std::map<std::string, std::set<std::string>> known_;
    std::optional<std::chrono::steady_clock::time_point> looked_;
};

/// The same of this process's own portal
bool lends(const std::string& path);
std::string placeOf(const std::string& path);
std::string openable(const std::string& place);

} // namespace bineye::lent

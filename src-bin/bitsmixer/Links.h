#pragma once
// BitsMixer: the desktop host's side of linked sources (bitsmixer-sources.md 2.2, 7; HOST.md
// "Links"). C++17.
//
// - Paths are checked lexically before anything touches them (7.2): device names, \\.\ and \\?\
//   paths (but \\?\C:\ and \\?\UNC\), alternate data streams, /proc, /sys and /dev are refused;
//   UNC paths and mapped network drives are network paths, which always ask, and nothing touches
//   them before the user agrees (Windows sends the user's NTLM credentials on a mere open).
// - Approvals are the app's own, never the sheet's (7.1, layer 1): a file of (document id, path)
//   pairs in the app data folder. A link the user makes is approved when made; another sheet's
//   links aren't, and stay unread (not even a stat) until the user allows them. A relative link
//   approved for a document is approved again where the sheet moved with its folder, while its
//   real path stays inside the sheet's folder.
// - After approval the real path (symlinks, junctions) is what counts: a link whose real path
//   differs and isn't approved asks again, naming it.
#include <map>
#include <mutex>
#include <set>
#include <string>
#include <vector>

namespace bmlinks {

enum class PathKind { Local, Network, Refused };

struct Classified {
    PathKind kind = PathKind::Local;
    std::string path;   // normalised (\\?\C:\ stripped, separators the OS's)
    std::string reason; // for Refused: device, stream, globalroot, notAbsolute, system
};

// Lexical only: nothing on disk is touched (on Windows, a drive letter's type is asked, which is
// the local mount table)
Classified classify(const std::string& utf8Path);

// The same file's name compared: lower case and backslashes on Windows, as it is elsewhere
std::string normcase(const std::string& utf8Path);

// The real path (symlinks and junctions resolved); false when it can't be found
bool realPath(const std::string& utf8Path, std::string& real);

// Whether `child` lies inside the folder `dir` (both real, normalised)
bool inside(const std::string& dir, const std::string& child);

// The parent folder of a path, and a relative path ('/' separators) joined to a folder
std::string parentOf(const std::string& utf8Path);
std::string join(const std::string& dir, const std::string& relative);

// A file's ISO-8601 UTC time from the host's change stamp (w:size:filetime:... or
// p:size:mtimeNs:...); "" when the stamp has none
std::string stampTime(const std::string& stamp);

// The approvals, kept in a JSON file: { "<doc id>": ["<normcase path>" | "rel:<relative>", ...] }
class Approvals {
public:
    void setFile(const std::string& utf8File);
    bool has(const std::string& doc, const std::string& key);
    void add(const std::string& doc, const std::vector<std::string>& keys);

private:
    void load();
    void save();
    std::mutex mu_;
    std::string file_;
    bool loaded_ = false;
    std::map<std::string, std::set<std::string>> byDoc_;
};

} // namespace bmlinks

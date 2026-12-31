#pragma once
// BitsMixer: the desktop host's side of linked sources (bitsmixer-sources.md 2.2, 7; HOST.md
// "Links"). C++17.
//
// - Paths are checked lexically before anything touches them (7.2): device names, \\.\ and \\?\
//   paths (but \\?\C:\ and \\?\UNC\), alternate data streams, /proc, /sys and /dev are refused;
//   UNC paths and mapped network drives are network paths, which always ask, and nothing touches
//   them before the user agrees (Windows sends the user's NTLM credentials on a mere open).
// - Approvals are the app's own, never the sheet's (7.1, layer 1): a file in the app data folder
//   of links approved per owner, the owner being (the document's id, the real path of its file),
//   or the working copy's path for a document with no file yet (the id alone is
//   in the file, so a copy of a sheet would have carried its approvals). A link the user makes is
//   approved when made; another sheet's links aren't, and stay unread (not even a stat) until the
//   user allows them. A sheet moved, copied or renamed asks again; the user's own Save As copies
//   the approvals to the new file.
// - After approval the real path (symlinks, junctions) is what counts: a link whose real path
//   differs and isn't approved asks again, naming it.
#include <lent.h>

#include <map>
#include <functional>
#include <mutex>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

namespace bineye::bitsmixer::links {

enum class PathKind { Local, Network, Refused };

struct Classified {
    PathKind kind = PathKind::Local;
    std::string path;   // normalised (\\?\C:\ stripped, separators the OS's)
    std::string reason; // for Refused: device, stream, globalroot, notAbsolute, system
};

// Lexical only: nothing on disk is touched (on Windows, a drive letter's type is asked, which is
// the local mount table)
Classified classify(const std::string& utf8Path);

// The share a mapped drive's letter stands for (\\server\share), by the same table; "" for any
// other
std::string mappedShare(char letter);

// A mapped drive's path by its share's name, which is the real path of what is there; "" for any
// other path
std::string onShare(const std::string& utf8Path,
                    const std::function<std::string(char)>& shareOf = mappedShare);

// The same file's name compared: lower case and backslashes on Windows, as it is elsewhere
std::string normcase(const std::string& utf8Path);

// The real path (symlinks and junctions resolved), of a lent file its place; false when it can't be
// found
bool realPath(const std::string& utf8Path, std::string& real);

// Whether `child` lies inside the folder `dir` (both real, normalised)
bool inside(const std::string& dir, const std::string& child);

// Whether a file is in a folder whose files are deleted by whoever put them there: the system's
// temporary one, where a file dragged out of an archive or a mail is unpacked, and on Linux the
// one a sandbox's portal lends files in. `byPlace`: files lent are known by their places
// (lent.h), so theirs decide, and not where they were lent
bool isTemporary(const std::string& utf8Path, bool byPlace = lent::inSandbox());
// Whether a file, or the folder it's in, is really in `folder`. Where the system can't tell a real
// path (Windows, on some RAM disks), the path as it is counts
bool leadsInto(const std::string& folder, const std::string& utf8Path);

// The parent folder of a path, and a relative path ('/' separators) joined to a folder
std::string parentOf(const std::string& utf8Path);
std::string join(const std::string& dir, const std::string& relative);

// A file's ISO-8601 UTC time from the host's change stamp (w:size:filetime:... or
// p:size:mtimeNs:...); "" when the stamp has none
std::string stampTime(const std::string& stamp);

// An approval's owner: the document's id and its file's path (real, as the caller found it),
// "<doc id> <normcase path>". A document id has no spaces, so the first space splits it.
std::string ownerKey(const std::string& docId, const std::string& docFile);

// Whether a key read from the approvals file is an owner (an older build's entries are keyed by
// the id alone: they have no file and are ignored)
bool isOwnerKey(const std::string& key);

// The approvals, kept in a JSON file: { "<owner>": ["<normcase path>", ...] }. A network path is
// never in it: it's allowed until BinEye ends, whichever document it was asked for
class Approvals {
public:
    void setFile(const std::string& utf8File);
    bool has(const std::string& owner, const std::string& key);
    void add(const std::string& owner, const std::vector<std::string>& keys);
    // The user's own Save As: the document's approvals under its new file too
    void copy(const std::string& fromOwner, const std::string& toOwner);

private:
    void load();
    bool save();
    std::mutex mu_;
    std::string file_;
    bool loaded_ = false;
    std::map<std::string, std::set<std::string>> byDoc_;
    std::set<std::string> network_;
};

class SaveDestinationsReadError : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
};

// The document's `.env` file, in the map of its nodes' files (no node's id has a colon)
inline constexpr const char* kSecretsKey = "secrets:file";
// The ids of the secrets on this device that the document may use, in the same map
inline constexpr const char* kDeviceSecretsKey = "secrets:device";

// Whether a snap can't read `path`: the hidden files and folders straight in the home folder are
// closed to it, whoever asks
bool isHiddenFromSnap(const std::string& path, const std::string& home);

// Where the sidebar is drawn, each with pins of its own: the page's panel, or its own window
enum class PinsPlace { Panel, Window };

class SaveDestinations {
public:
    void setFile(const std::string& utf8File);
    bool choose(const std::string& owner, const std::string& node, const std::string& dialogPath);
    std::string get(const std::string& owner, const std::string& node);
    std::string offer(const std::string& owner, const std::string& node);
    // Whether a node of the document writes to this file, or into this folder
    bool holds(const std::string& owner, const std::string& path, bool folder);
    std::string adopt(const std::string& owner, const std::string& node);
    void forget(const std::string& owner, const std::string& node);
    void copy(const std::string& from, const std::string& to,
              const std::function<void()>& copyApprovals = {});
    // `pins`: each sheet's monitors; without it the pins entries stay as they are. So do the
    // secrets on this device without `secrets`, those that the document still names
    void prune(const std::string& owner, const std::set<std::string>& live,
               const std::map<std::string, std::set<std::string>>* pins = nullptr,
               const std::set<std::string>* secrets = nullptr);
    // A sheet's sidebar pins: the entry `pins:<sheet>`, or `window-pins:<sheet>` for the sidebar's
    // own window; the monitors' ids separated by spaces
    std::vector<std::string> pins(const std::string& owner, const std::string& sheet,
                                  PinsPlace place = PinsPlace::Panel);
    void setPins(const std::string& owner, const std::string& sheet,
                 const std::vector<std::string>& ids, PinsPlace place = PinsPlace::Panel);
    // The secrets on this device that the document may use, by their ids
    std::vector<std::string> deviceSecrets(const std::string& owner);
    void allowDeviceSecret(const std::string& owner, const std::string& id, bool isAllowed);
    bool recoveredCorruptMap();

private:
    void load();
    void save();
    std::string other(const std::string& owner, const std::string& node) const;
    // An entry that is a list of ids; empty, it goes
    std::vector<std::string> idList(const std::string& owner, const std::string& key);
    void changeIdList(
        const std::string& owner, const std::string& key,
        const std::function<std::vector<std::string>(const std::vector<std::string>&)>& change);
    std::mutex mu_;
    std::string file_;
    bool recovered_ = false;
    std::map<std::string, std::map<std::string, std::string>> entries_;
};

} // namespace bineye::bitsmixer::links

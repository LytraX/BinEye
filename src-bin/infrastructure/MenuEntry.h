#pragma once

// The AppImage's entry in the desktop's applications menu (docs/en/architecture/HOST.md, "The
// applications menu"): what is there, and what Settings, General adds and removes. A desktop takes
// a window's icon, a document's icon and the program a double click starts from installed files
// only, and an AppImage installs none. Nothing is written unless the user asks. C++17.

#include <filesystem>
#include <functional>
#include <string>
#include <vector>

#include "InstallKind.h"

namespace MenuEntry {

/// What the decisions are made from: read by the bindings, given by the tests
struct Facts {
    InstallKind::Kind kind = InstallKind::Kind::Unknown;
    /// The AppImage's file, which the entry starts
    std::filesystem::path appImage;
    /// Its `usr/share`, where the files come from
    std::filesystem::path source;
    /// The user's data folder, where they go: `$XDG_DATA_HOME`, else `~/.local/share`
    std::filesystem::path dataHome;
    /// The other data folders the menu reads: `$XDG_DATA_DIRS`
    std::vector<std::filesystem::path> dataDirs;
};

enum class State {
    /// Not an AppImage, or its files or the data folder can't be told: nothing to offer
    Unavailable,
    Absent,
    /// Ours, and it starts this AppImage
    Added,
    /// Ours, and it starts another file, which is there
    OtherVersion,
    /// Ours, and the file it starts is gone
    Stale,
    /// An entry under our name that BinEye didn't write
    Foreign,
    /// Another program's entry starts this AppImage
    Elsewhere
};

struct Found {
    State state = State::Unavailable;
    /// What our entry starts, for OtherVersion and Stale
    std::filesystem::path program;
};

Found look(const Facts& facts);

enum class Result {
    Done,
    /// There's nothing to do here (`Unavailable`, `Elsewhere`)
    Refused,
    /// A file that BinEye didn't write would be replaced: only with `replace`
    WouldReplace,
    /// A write failed. What was written before it is taken away again
    Failed
};

/// Writes the entry, or ours anew for this AppImage. The entry's icons and file types that are
/// somebody else's are replaced only with `replace`; anew, they are left alone
Result add(const Facts& facts, bool replace);

/// Takes away what `add` wrote, but not a file that was changed since. `refresh` runs when the
/// files are gone and their folders aren't: the system's lists are made anew from those (`refresh`
/// in MenuEntryBindings.cpp), and go with a folder of ours that has nothing else
Result remove(const Facts& facts, const std::function<void()>& refresh = {});

/// `text` as the value of an entry's key, and back
std::string escapeValue(const std::string& text);
std::string unescapeValue(const std::string& value);

/// The value of `Exec` that starts `program` with `arguments` (field codes, as they are)
std::string execValue(const std::string& program, const std::string& arguments);

/// The words of an `Exec` value, unquoted
std::vector<std::string> execWords(const std::string& value);

} // namespace MenuEntry

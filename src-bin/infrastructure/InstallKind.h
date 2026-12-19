#pragma once

// How this copy of BinEye was installed (docs/en/architecture/UPDATES.md): what decides whether it
// checks for updates itself, and which download is its own. The Microsoft Store and the Snap Store
// update their copies; a Linux binary that is neither an AppImage nor a snap came from somewhere
// BinEye doesn't know. C++17.

#include <filesystem>
#include <string>

namespace InstallKind {

enum class Kind {
    Unknown, // not known: no update check
    WindowsInstaller,
    WindowsPortable,
    MacOS,
    AppImage,
    MicrosoftStore,
    Snap
};

enum class System { Windows, MacOS, Linux, Other };

/// What the decision is made from: read by `detect`, given by the tests
struct Facts {
    System system = System::Other;
    /// BinEye's own executable
    std::filesystem::path exe;
    /// Windows: it runs from an MSIX package
    bool packaged = false;
    /// Linux: the environment's SNAP, APPIMAGE and APPDIR; empty when not set
    std::string snap;
    std::string appImage;
    std::string appDir;
};

/// A program started from another snap's or AppImage's terminal inherits its SNAP, APPIMAGE and
/// APPDIR, so they count only when the executable itself is inside the folder they name.
Kind classify(const Facts& facts);

/// This process's kind
Kind detect();

/// BinEye's own executable, as the system has it; empty when it can't be told
std::filesystem::path executable();

/// The page's name for it (`window.bineye.backend.installKind`); nullptr for Unknown
const char* name(Kind kind);

/// Whether this copy has no other updater
bool checksForUpdates(Kind kind);

} // namespace InstallKind

#pragma once

// How this copy of BinEye was installed (docs/en/architecture/UPDATES.md): what decides whether it
// checks for updates itself, and which download is its own. The Microsoft Store, the Snap Store
// and Flatpak update their copies; a Linux binary that is none of AppImage, snap and Flatpak came
// from somewhere BinEye doesn't know. C++17.

#include <filesystem>
#include <optional>
#include <string>

namespace InstallKind {

enum class Kind {
    Unknown, // not known: no update check
    WindowsInstaller,
    WindowsPortable,
    MacOS,
    AppImage,
    MicrosoftStore,
    Snap,
    Flatpak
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
    /// Linux: what `/.flatpak-info` holds, which Flatpak puts into each sandbox and no program in
    /// it can change; none outside
    std::optional<std::string> flatpakInfo;
    /// Where Flatpak has the app's own files in its sandbox
    std::filesystem::path flatpakApp = "/app";
};

/// A program started from another snap's or AppImage's terminal inherits its SNAP, APPIMAGE and
/// APPDIR, so they count only when the executable itself is inside the folder they name. In a
/// Flatpak's sandbox it may be another app's terminal that started it: the same rule.
Kind classify(const Facts& facts);

/// This process's kind
Kind detect();

/// The app's id in what `/.flatpak-info` holds, as `flatpak run` takes it; empty when it has none
std::string flatpakId(const std::string& info);

/// The id of the app whose sandbox this process runs in; empty outside of one
std::string flatpakId();

/// BinEye's own executable, as the system has it; empty when it can't be told
std::filesystem::path executable();

/// The page's name for it (`window.bineye.backend.installKind`); nullptr for Unknown
const char* name(Kind kind);

/// Whether this copy has no other updater
bool checksForUpdates(Kind kind);

} // namespace InstallKind

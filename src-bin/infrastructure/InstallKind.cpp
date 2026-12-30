#include "InstallKind.h"

#include <cstdlib>
#include <fstream>
#include <iterator>
#include <sstream>
#include <system_error>
#include <vector>

#include "../utils/AppUtils.h"

#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif

namespace InstallKind {

namespace fs = std::filesystem;

namespace {

/// Whether `path` is inside `folder`, both with their links resolved
bool isInside(const fs::path& path, const fs::path& named) {
    if (!named.is_absolute()) return false;
    std::error_code error;
    const fs::path inner = fs::weakly_canonical(path, error);
    if (error) return false;
    const fs::path outer = fs::weakly_canonical(named, error);
    // The whole disk isn't a package's folder
    if (error || outer == outer.root_path()) return false;
    auto at = inner.begin();
    for (const fs::path& part : outer) {
        // A folder named with a separator at its end has an empty last part
        if (part.empty()) continue;
        if (at == inner.end() || *at != part) return false;
        ++at;
    }
    return at != inner.end();
}

/// The installer puts the app in `bin`, and its uninstaller in the folder over it (CPack's NSIS
/// template)
bool hasUninstaller(const fs::path& exe) {
    const fs::path folder = exe.parent_path();
    if (folder.filename() != "bin") return false;
    std::error_code error;
    return fs::is_regular_file(folder.parent_path() / "Uninstall.exe", error);
}

#ifdef __linux__
std::string environment(const char* variable) {
    const char* value = std::getenv(variable);
    return value ? value : "";
}

std::optional<std::string> flatpakInfo() {
    std::ifstream file("/.flatpak-info", std::ios::binary);
    if (!file) return std::nullopt;
    return std::string(std::istreambuf_iterator<char>(file), {});
}
#endif

} // namespace

fs::path executable() {
#ifdef _WIN32
    std::vector<wchar_t> buffer(32 * 1024);
    const DWORD length =
        GetModuleFileNameW(nullptr, buffer.data(), static_cast<DWORD>(buffer.size()));
    if (length == 0 || length >= buffer.size()) return {};
    return fs::path(buffer.data());
#elif defined(__linux__)
    std::error_code error;
    const fs::path path = fs::read_symlink("/proc/self/exe", error);
    return error ? fs::path() : path;
#elif defined(__APPLE__)
    uint32_t size = 0;
    _NSGetExecutablePath(nullptr, &size);
    std::vector<char> buffer(size);
    if (_NSGetExecutablePath(buffer.data(), &size) != 0) return {};
    std::error_code error;
    const fs::path path = fs::canonical(buffer.data(), error);
    return error ? fs::path() : path;
#else
    return {};
#endif
}

Kind classify(const Facts& facts) {
    switch (facts.system) {
    case System::Windows:
        if (facts.packaged) return Kind::MicrosoftStore;
        return hasUninstaller(facts.exe) ? Kind::WindowsInstaller : Kind::WindowsPortable;
    case System::MacOS:
        return Kind::MacOS;
    case System::Linux:
        if (facts.flatpakInfo && isInside(facts.exe, facts.flatpakApp)) return Kind::Flatpak;
        if (isInside(facts.exe, facts.snap)) return Kind::Snap;
        if (!facts.appImage.empty() && isInside(facts.exe, facts.appDir)) return Kind::AppImage;
        return Kind::Unknown;
    case System::Other:
        break;
    }
    return Kind::Unknown;
}

Kind detect() {
    Facts facts;
    facts.exe = executable();
#ifdef _WIN32
    facts.system = System::Windows;
    facts.packaged = AppUtils::getMSPackageName().has_value();
#elif defined(__APPLE__)
    facts.system = System::MacOS;
#elif defined(__linux__)
    facts.system = System::Linux;
    facts.snap = environment("SNAP");
    facts.appImage = environment("APPIMAGE");
    facts.appDir = environment("APPDIR");
    facts.flatpakInfo = flatpakInfo();
#endif
    return classify(facts);
}

std::string flatpakId(const std::string& info) {
    std::istringstream lines(info);
    std::string line;
    // A sandbox made of a runtime alone has [Runtime] in its place: no app to start again
    bool ofApp = false;
    while (std::getline(lines, line)) {
        if (!line.empty() && line.front() == '[') {
            ofApp = line == "[Application]";
        } else if (ofApp && line.rfind("name=", 0) == 0) {
            return line.substr(5);
        }
    }
    return {};
}

std::string flatpakId() {
#ifdef __linux__
    return flatpakId(flatpakInfo().value_or(std::string()));
#else
    return {};
#endif
}

const char* name(Kind kind) {
    switch (kind) {
    case Kind::WindowsInstaller:
        return "windows-installer";
    case Kind::WindowsPortable:
        return "windows-portable";
    case Kind::MacOS:
        return "macos";
    case Kind::AppImage:
        return "appimage";
    case Kind::MicrosoftStore:
        return "microsoft-store";
    case Kind::Snap:
        return "snap";
    case Kind::Flatpak:
        return "flatpak";
    case Kind::Unknown:
        break;
    }
    return nullptr;
}

bool checksForUpdates(Kind kind) {
    return kind == Kind::WindowsInstaller || kind == Kind::WindowsPortable || kind == Kind::MacOS ||
           kind == Kind::AppImage;
}

} // namespace InstallKind

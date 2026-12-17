#pragma once
// Where the desktop app keeps its data (its storage file, the chain library), as the environment
// says. The command-line program's server reads it too, and never lets an agent into it
#include <cstdlib>
#include <filesystem>

namespace bineye {

inline std::filesystem::path dataFolder() {
    namespace fs = std::filesystem;
#ifdef _WIN32
    // The wide variable: a narrow one would be in the ANSI code page (a Greek user name)
    const wchar_t* appData = _wgetenv(L"APPDATA");
    if (appData && *appData) return fs::path(appData) / "BinEye";
    const wchar_t* profile = _wgetenv(L"USERPROFILE");
    return fs::path(profile ? profile : L".") / "AppData" / "Roaming" / "BinEye";
#elif defined(__APPLE__)
    const char* home = std::getenv("HOME");
    return fs::path(home ? home : ".") / "Library" / "Application Support" / "BinEye";
#else
    const char* dataHome = std::getenv("XDG_DATA_HOME");
    if (dataHome && *dataHome) return fs::path(dataHome) / "BinEye";
    const char* home = std::getenv("HOME");
    return fs::path(home ? home : ".") / ".local" / "share" / "BinEye";
#endif
}

} // namespace bineye

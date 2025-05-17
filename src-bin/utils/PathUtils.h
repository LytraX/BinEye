#pragma once
#include <filesystem>

namespace PathUtils {

/// Returns the directory that contains your index.html in dev,
/// whether you're running a flat binary or inside a .app bundle.
std::filesystem::path locateDevRootDir(const std::filesystem::path& argv0);
std::filesystem::path locateProdRootDir(const std::filesystem::path& argv0);

/// Returns the full path to index.html next to your executable.
inline std::filesystem::path locateIndexHtml(const std::filesystem::path& argv0) {
#ifdef BINEYE_DEBUG
    return locateDevRootDir(argv0) / "../index.html";
#else
    return locateProdRootDir(argv0) / "index.html";
#endif
}

} // namespace PathUtils

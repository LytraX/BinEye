#pragma once
#include <filesystem>

namespace PathUtils {

/// Returns the directory that contains your index.html in dev,
/// whether you're running a flat binary or inside a .app bundle.
inline std::filesystem::path locateDevRootDir(const std::filesystem::path& argv0) {
    namespace fs = std::filesystem;
    fs::path exe = fs::canonical(argv0);
    fs::path dir = exe.parent_path();

#ifdef __APPLE__
    if (dir.filename() == "MacOS" && dir.parent_path().filename() == "Contents") {
        return dir.parent_path().parent_path().parent_path();
    }
#endif

    // Windows/Linux: flat binary next to index.html
    return dir;
}

} // namespace PathUtils

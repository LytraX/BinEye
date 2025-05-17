#include <iostream>
#include "PathUtils.h"

namespace fs = std::filesystem;

namespace PathUtils {

std::filesystem::path locateDevRootDir(const fs::path& argv0) {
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

std::filesystem::path locateProdRootDir(const fs::path& argv0) {
    fs::path exe = fs::canonical(argv0);
    fs::path dir = exe.parent_path();

    return dir;
}

} // namespace PathUtils

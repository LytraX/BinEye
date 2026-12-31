#pragma once
// The script's paths are UTF-8; a narrow std::filesystem path on Windows would be in the ANSI code
// page
#include <filesystem>
#include <lent.h>
#include <string>

namespace bineye::headless {

inline std::filesystem::path pathOf(const std::string& utf8) {
    return std::filesystem::path(std::u8string(utf8.begin(), utf8.end()));
}

inline std::string utf8Path(const std::filesystem::path& path) {
    const std::u8string text = path.u8string();
    return {text.begin(), text.end()};
}

// The name a path opens by in this process, for where the disk is touched (lent.h)
inline std::filesystem::path hereOf(const std::filesystem::path& path) {
    return lent::inSandbox() ? pathOf(lent::openable(utf8Path(path))) : path;
}

} // namespace bineye::headless

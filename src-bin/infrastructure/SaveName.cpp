#include "SaveName.h"

#include <algorithm>
#include <filesystem>
#include <system_error>

namespace SaveName {

namespace {

char lower(char c) {
    return c >= 'A' && c <= 'Z' ? static_cast<char>(c - 'A' + 'a') : c;
}
bool isLetter(char c) {
    return lower(c) >= 'a' && lower(c) <= 'z';
}
bool isDigit(char c) {
    return c >= '0' && c <= '9';
}

// Whether `name` is something and then "." and `ending`, in letters of either case
bool endsWith(const std::string& name, const std::string& ending) {
    if (ending.empty() || name.size() < ending.size() + 2) return false;
    const size_t from = name.size() - ending.size();
    return name[from - 1] == '.' &&
           std::equal(ending.begin(), ending.end(), name.begin() + static_cast<long>(from),
                      [](char a, char b) { return lower(a) == lower(b); });
}

bool hasOtherEnding(const std::string& name) {
    const size_t dot = name.rfind('.');
    if (dot == std::string::npos || dot == 0 || dot + 1 == name.size()) return false;
    const auto from = name.begin() + static_cast<long>(dot) + 1;
    return std::all_of(from, name.end(), [](char c) { return isLetter(c) || isDigit(c); }) &&
           std::any_of(from, name.end(), isLetter);
}

} // namespace

size_t stemLength(const std::string& name, const std::string& ending) {
    return endsWith(name, ending) ? name.size() - ending.size() - 1 : name.size();
}

const char* const kFamily = "bineye";

std::string complete(const std::string& name, const std::string& ending) {
    if (name.empty() || ending.empty() || endsWith(name, ending)) return name;
    std::string stem = name;
    const auto cut = [&stem](const std::string& own) {
        const size_t length = stemLength(stem, own);
        const bool had = length < stem.size();
        stem.resize(length);
        return had;
    };
    const std::string family = kFamily;
    const size_t dot = ending.rfind('.');
    const bool ours = ending == family || endsWith(ending, family);
    // "x.bineye" and another tool's "x.words.bineye"
    if (ours && cut(family)) {
        if (!cut("bitsmixer")) cut("words");
    } else if (ours && dot != std::string::npos) {
        // "x.bitsmixer", what a dialog leaves of the ending when it hides the last part
        cut(ending.substr(0, dot));
    }
    if (stem == name && hasOtherEnding(stem)) return name;
    while (stem.size() > 1 && stem.back() == '.') stem.pop_back();
    return stem + "." + ending;
}

std::string completePath(const std::string& path, const std::string& ending) {
#ifdef _WIN32
    const size_t slash = path.find_last_of("\\/");
#else
    const size_t slash = path.rfind('/');
#endif
    const size_t from = slash == std::string::npos ? 0 : slash + 1;
    return path.substr(0, from) + complete(path.substr(from), ending);
}

std::string savedPath(const std::string& chosen, const std::string& ending) {
    const std::string path = completePath(chosen, ending);
    std::error_code ec;
    if (path != chosen && endsWith(chosen, kFamily) &&
        std::filesystem::is_regular_file(std::filesystem::u8path(chosen), ec))
        return chosen;
    return path;
}

} // namespace SaveName

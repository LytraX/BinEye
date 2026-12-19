#include "carried.h"

#include "entry.h"

#include <algorithm>
#include <chrono>
#include <fstream>
#include <iterator>

#ifndef _WIN32
#include <cerrno>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace fs = std::filesystem;

namespace bineye::running {

namespace {

constexpr const char* kFolder = "carried";
// Far longer than a side waits for the other: whoever was to read it is gone
constexpr std::chrono::minutes kLeft{5};

// The names `carry` gives, and no path
bool isName(const std::string& name) {
    return name.size() == 32 && std::all_of(name.begin(), name.end(), [](char c) {
               return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
           });
}

// Made for this user alone; false for one that is something else
bool ready(const fs::path& folder) {
    std::error_code error;
#ifdef _WIN32
    // The data folder lies in the user's profile, whose permissions it has
    fs::create_directories(folder, error);
    return fs::is_directory(folder, error);
#else
    fs::create_directories(folder.parent_path(), error);
    if (::mkdir(folder.c_str(), 0700) != 0 && errno != EEXIST) return false;
    struct stat its{};
    return ::lstat(folder.c_str(), &its) == 0 && S_ISDIR(its.st_mode) &&
           its.st_uid == ::geteuid() && ::chmod(folder.c_str(), 0700) == 0;
#endif
}

bool written(const fs::path& path, const std::string& content) {
#ifdef _WIN32
    std::ofstream file(path, std::ios::binary | std::ios::trunc);
    file.write(content.data(), static_cast<std::streamsize>(content.size()));
    file.close();
    return file.good();
#else
    const int file =
        ::open(path.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0600);
    if (file < 0) return false;
    size_t at = 0;
    while (at < content.size()) {
        const ssize_t n = ::write(file, content.data() + at, content.size() - at);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) break;
        at += static_cast<size_t>(n);
    }
    return ::close(file) == 0 && at == content.size();
#endif
}

} // namespace

std::optional<std::string> carry(const fs::path& dataFolder, const std::string& content) {
    const fs::path folder = dataFolder / kFolder;
    if (content.size() > kMostCarried || !ready(folder)) return std::nullopt;
    sweepCarried(dataFolder);
    std::string name = randomName();
    if (written(folder / name, content)) return name;
    dropCarried(dataFolder, name);
    return std::nullopt;
}

std::optional<std::string> takeCarried(const fs::path& dataFolder, const std::string& name) {
    if (!isName(name)) return std::nullopt;
    const fs::path path = dataFolder / kFolder / name;
    std::optional<std::string> content;
    {
        std::error_code error;
        const uintmax_t size = fs::file_size(path, error);
        std::ifstream file(path, std::ios::binary);
        if (!error && size <= kMostCarried && file) {
            std::string read(static_cast<size_t>(size), '\0');
            file.read(read.data(), static_cast<std::streamsize>(size));
            if (static_cast<uintmax_t>(file.gcount()) == size) content = std::move(read);
        }
    }
    dropCarried(dataFolder, name);
    return content;
}

void dropCarried(const fs::path& dataFolder, const std::string& name) {
    std::error_code error;
    if (isName(name)) fs::remove(dataFolder / kFolder / name, error);
}

void sweepCarried(const fs::path& dataFolder) {
    std::error_code error;
    for (fs::directory_iterator at(dataFolder / kFolder, error), end; !error && at != end;
         at.increment(error)) {
        std::error_code its;
        const auto time = fs::last_write_time(at->path(), its);
        if (its || !isName(at->path().filename().string())) continue;
        if (fs::file_time_type::clock::now() - time > kLeft) fs::remove(at->path(), its);
    }
}

} // namespace bineye::running

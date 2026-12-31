#pragma once
// Which file a path leads to, as the file system says, whatever the path's spelling. C++17: the
// desktop app's own sources include it
#include <cstdint>
#include <filesystem>
#include <optional>
#include <string>
#include <vector>

#ifdef _WIN32
// The whole of windows.h only where it's used: FileIdInfo's 128-bit id as its bytes
#else
#include <sys/types.h>
#endif

namespace bineye::running {

struct Identity {
#ifdef _WIN32
    // FileIdInfo's: 128-bit ids (ReFS); the older 64-bit index where a file system has no other
    bool hasId = false;
    uint64_t volume = 0;
    unsigned char id[16] = {};
    bool hasIndex = false;
    uint32_t volume32 = 0;
    uint64_t index = 0;
#else
    dev_t device = 0;
    ino_t inode = 0;
#endif
};

bool same(const Identity& a, const Identity& b);
// None when nothing is there, or it can't be told
std::optional<Identity> identityOf(const std::filesystem::path& path);
// The path with its links and junctions followed, short names long, `..` gone, in the volume's own
// spelling, and of a file lent to a sandbox its place (lent.h); none when nothing is there
std::optional<std::filesystem::path> resolved(const std::filesystem::path& path);
// The same for what is open by a handle (a HANDLE, a file descriptor)
std::optional<std::filesystem::path> resolvedHandle(intptr_t handle);

// What tells a file, as texts: each kind of id the system has for it and its resolved path. Two
// paths to one file share at least one. For a file that isn't there, its resolved folder and its
// name
std::vector<std::string> tellsOf(const std::filesystem::path& path);

// C++17 and C++20 give u8string different types
std::string utf8Of(const std::filesystem::path& path);
std::filesystem::path pathFrom(const std::string& utf8);

} // namespace bineye::running

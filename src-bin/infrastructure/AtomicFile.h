#pragma once
// A file written whole or not at all: every file the desktop host writes whole goes through it
// (the app's storage file, BitsMixer's chain library, its link approvals and its working copies'
// notes). C++17.
//
// The bytes go to a temp file in the target's folder (`<target>.<pid>-<random>.tmp`, made only if
// no file has that name), are flushed to the disk, and the temp file is renamed over the target,
// so a crash or a failure at any point leaves the target as it was, never a part of it. The random
// part keeps a temp file a killed process left from ever blocking another's write. A failed write
// removes its temp file; one a killed process leaves behind is swept by the folder's owner
// (`sweep`, or the chain library's open under its lock).
#include <chrono>
#include <filesystem>
#include <functional>
#include <string>
#include <string_view>

namespace AtomicFile {

struct StagingFile {
    std::filesystem::path path;
    unsigned mode = 0;
};

// Resolve a chosen link before staging beside the actual file.
std::filesystem::path destination(const std::filesystem::path& chosen, std::string* error);
StagingFile reserve(const std::filesystem::path& target, std::string* error);
enum class ReplaceResult { replaced, locked, failed };
ReplaceResult replaceStaged(const StagingFile& temp, const std::filesystem::path& target,
                            std::string* error);
void sweepAbandoned(const std::filesystem::path& target);

// The bytes written to `target` whole. `beforeReplace` runs once the temp file is whole and
// flushed, just before the rename (a test build's pause; nothing otherwise). False, with the
// reason in `error` when it's given, when nothing was replaced.
bool write(const std::filesystem::path& target, std::string_view bytes,
           std::string* error = nullptr, const std::function<void()>& beforeReplace = {});

// A name a write's temp file has
bool isTemp(std::string_view name);

// A temp file older than this was left by a killed writer: a write takes milliseconds
constexpr std::chrono::hours kLeftoverAge{1};

// The temp files in `dir` whose names start with `prefix` (a target's file name and a dot; empty:
// any) and that are older than `minAge`, removed: those killed writers left. A younger one may be
// another process's write in progress, and stays. The number removed.
size_t sweep(const std::filesystem::path& dir, std::string_view prefix,
             std::chrono::seconds minAge = kLeftoverAge);

} // namespace AtomicFile

#pragma once
// A file written whole or not at all: every file the desktop host writes whole goes through it
// (the app's storage file, BitsMixer's chain library, its link approvals and its working copies'
// notes). C++17.
//
// The bytes go to a temp file in the target's folder (`<target>.<pid>-<random>.tmp`, made only if
// no file has that name; `<random>.tmp` for a staged save whose target leaves no room for the
// rest), are flushed to the disk, and the temp file is renamed over the target, so the published
// file holds complete bytes. If a staged replacement loses the destination, keep the complete
// temporary file available for recovery. The random part prevents a leftover file from blocking a
// new write. The folder's owner can sweep abandoned staging files.
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <string>
#include <string_view>
#include <system_error>

namespace AtomicFile {

struct StagingFile {
    std::filesystem::path path;
    unsigned mode = 0;
};

// Resolve a chosen link before staging beside the actual file.
std::filesystem::path destination(const std::filesystem::path& chosen, std::error_code& error);
StagingFile reserve(const std::filesystem::path& target, std::error_code& error);
bool stagingDenied(const std::error_code& error);
// Whether the system's error `code` says that the disk, or what the user may have of it, is full
bool isDiskFull(long code);
#ifndef _WIN32
// A file that's there, opened for writing: its descriptor, or -1 and `errno`. A network folder that
// gvfs mounts only opens it emptied (`O_TRUNC`), and answers `ENOTSUP` without that
int openToWrite(const std::filesystem::path& file, int flags = 0);
// For a sandbox, where a process number says nothing: each has numbers of its own, so every window
// has the same one, and a program outside another's. From here on a staged file has the run's own
// mark in the number's place (`<target>.r<mark>-<random>.tmp`), and `folder`, which all windows of
// the sandboxed app share, has a file of that name that is locked while the run lives. Only a file
// whose mark is there and not locked is swept as abandoned; one with a process number never is
void markStaged(const std::filesystem::path& folder);
#endif
// The bytes into a staged file, and onto the disk. A failure leaves the file for the caller to
// remove
bool fillStaged(const StagingFile& temp, std::string_view bytes, std::error_code& error);
// The staged file takes the target's place, with what belongs to it: its owner, mode, access list,
// attributes and, where it can be set, its creation time. In one step of the system where that can
// be (`swapStaged`). `accessDenied` and `unsupported`: the
// target is as it was, but it can't be replaced, or would lose some of that or its other names
// (hard links), or be made by a rename; `kept`: the staged file is the only whole one
enum class ReplaceResult { replaced, locked, accessDenied, unsupported, kept, failed };
ReplaceResult replaceStaged(const StagingFile& temp, const std::filesystem::path& target,
                            std::string* error);
// The staged file takes the place of a file that this process may have open itself, in one step of
// the system: killed at any moment, either the old file or the new one has the name, whole.
// Windows' ReplaceFile, which `replaceStaged` uses where that can't be, moves the old one away
// first. The target keeps all that belongs to it, or stays as it was with any answer but
// `replaced`; no file of that name: `unsupported`
ReplaceResult swapStaged(const StagingFile& temp, const std::filesystem::path& target,
                         std::string* error);
// Whether `swapStaged` could do that now, asked before the staged file is filled
ReplaceResult canSwap(const StagingFile& temp, const std::filesystem::path& target,
                      std::string* error);
// The way when a replacement is refused, as it needs more rights than writing: the staged file's
// bytes, written over the target's, or into a new file where there is none. `opened` runs once the
// target is open and nobody else can write it. The staged file is renamed first, in `temp` too, to
// a name `sweepAbandoned` leaves: it's the only whole one until the end. `replaced`: the caller
// removes it; `kept`: the copy stopped midway, or no new file could be made; anything else: the
// target is as it was
ReplaceResult copyStaged(StagingFile& temp, const std::filesystem::path& target, std::string* error,
                         const std::function<void()>& opened);
void sweepAbandoned(const std::filesystem::path& target);
// The same for a target that is never written itself, so that none of its files is a copy to keep
void sweepUnpublished(const std::filesystem::path& target);

#ifdef BM_SAVE_TARGET_TEST_HOOKS
#ifdef _WIN32
using ReplaceFileHook = unsigned long (*)(const std::filesystem::path&,
                                          const std::filesystem::path&);
void setReplaceFileHook(ReplaceFileHook hook);
#else
// True: a network folder that gvfs mounts, which has no modes to set (`openToWrite`)
void setPlainPlace(bool plain);
// True: a file can't be given to another owner or group
void setOwnersRefused(bool refused);
#endif
// Before each piece `copyStaged` writes, with the bytes written so far: false fails the write
void setCopyHook(std::function<bool(uint64_t)> hook);
// Before each piece `fillStaged` and `write` write, with the bytes written so far: false is a full
// disk
void setFillHook(std::function<bool(uint64_t)> hook);
// True: `reserve` answers as a folder that allows no new file does
void setStagingDenied(bool denied);
#endif

// The bytes written to `target` whole. `beforeReplace` runs once the temp file is whole and
// flushed, just before the rename (a test build's pause; nothing otherwise). False, with the
// reason in `error` when it's given, when nothing was replaced.
bool write(const std::filesystem::path& target, std::string_view bytes,
           std::string* error = nullptr, const std::function<void()>& beforeReplace = {});
// The same, and on POSIX no other user may read the file
bool writePrivate(const std::filesystem::path& target, std::string_view bytes);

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

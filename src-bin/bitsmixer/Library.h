#pragma once
// BitsMixer: the desktop's chain library (bitsmixer-chains.md 2.6; HOST.md, "The chain library").
// C++17.
//
// `<app data>/BinEye/bitsmixer/library/`, beside `work/` and `approvals.json`:
// - `chains/<chain id>.json`: one file per chain, { tool, version, revision, chain, uses };
// - `removed/<chain id>.<time>.json`: the chains removed, kept 30 days for Restore (the page
//   deletes them at the library's first open after that);
// - `.lock`: the library's lock file.
//
// The rules are the page's shared store's (src-shared/typescript/tools/bitsmixer/library/
// store.ts), with the same operations and replies:
// - A write names the revision it read (none: a new chain). Under the lock the file is read again:
//   another revision, a file gone or one there already is `changed`, with its text; a file that
//   can't be read is `unreadable`, and is never overwritten. The new text must be the next
//   revision of the same chain. It's written whole: a temp file in the same folder, flushed, then
//   renamed over the old one.
// - The lock is held while a write (or a remove, a restore, the open's sweep) checks and renames:
//   Windows opens the lock file sharing nothing, so a second open fails until the first handle
//   closes; POSIX takes an exclusive flock on it. Both go with the process, so a window killed
//   holding it never leaves the library locked.
// - Open removes the temp files a writer killed mid-write left: under the lock nobody is writing.
//
// The host only checks a file's header (the tool, the version, the revision, the chain's id); the
// page reads the definitions through the format's checks before it writes.
#include <cstdint>
#include <string>

namespace bineye::bitsmixer::library {

// How long a writer waits for another window's lock before it fails (`busy`)
constexpr int kLockWaitMs = 30000;

// The library's lock, held from a successful construction to the destructor
class Lock {
public:
    explicit Lock(const std::string& dir, int waitMs = kLockWaitMs);
    ~Lock();
    Lock(const Lock&) = delete;
    Lock& operator=(const Lock&) = delete;
    bool held() const { return handle_ != -1; }
    const std::string& error() const { return error_; }

private:
    intptr_t handle_ = -1;
    std::string error_;
};

// A file's header: true, with its revision and its chain's id, when it's a library file of
// version 1 with a revision
bool header(const std::string& text, int64_t& revision, std::string& id);

// Writes `bytes` whole: a temp file beside `file`, flushed, renamed over it. Nothing of a failed
// write is left: the temp file is removed, and `file` is as it was
bool writeWhole(const std::string& file, const std::string& bytes, std::string& error);

// An operation from the page ({ action, ... }, store.ts's LibraryOp): the reply's JSON,
// { ok: true, reply } with the operation's own reply, or { ok: false, error } when the host
// couldn't do it (a malformed operation, the disk, the lock)
std::string run(const std::string& dir, const std::string& requestJson);

} // namespace bineye::bitsmixer::library

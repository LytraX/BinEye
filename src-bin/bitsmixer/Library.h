#pragma once
// BitsMixer: the desktop's chain library (bitsmixer-chains.md 2.6; HOST.md, "The chain library").
// C++17.
//
// `<app data>/BinEye/bitsmixer/library/`, beside `work/` and `approvals.json`:
// - `chains/<chain id>.json`: one file per chain, { tool, version, revision, chain, uses };
// - `removed/<chain id>.<time>.json`: the chains removed, kept 30 days for Restore;
// - `.lock`: the library's lock file.
//
// The rules are the page's shared store's (src-shared/typescript/tools/bitsmixer/library/
// store.ts), with the same operations and replies; the header, revision, id and stamp rules are
// format/bitsmixer/library.ts's, and both run library-cases.json:
// - A write names the revision token it read (null: the chain must not exist), and its text has a
//   token of its own. Under the lock the file is read again: another token, a file gone or one
//   there already is `changed`, with its text; a file that can't be read is `unreadable`, and is
//   never overwritten. It's written whole (AtomicFile).
// - The lock is held while a write (or a remove, a restore, the open's sweep, a delete) checks and
//   renames: Windows opens the lock file sharing nothing, so a second open fails until the first
//   handle closes; POSIX takes an exclusive flock on it. Both go with the process, so a window
//   killed holding it never leaves the library locked.
// - A removed file is deleted only when its name's time is 30 days old by this host's clock.
// - Open removes the temp files a writer killed mid-write left: under the lock nobody is writing.
//
// The host only checks a file's header; the page reads the definitions through the format's
// checks before it writes.
#include <atomic>
#include <cstdint>
#include <string>

namespace bineye::bitsmixer::library {

// How long a writer waits for another window's lock before it fails (`busy`)
constexpr int kLockWaitMs = 30000;
// A removed chain is kept this long
constexpr int64_t kRemovedMs = 30LL * 24 * 60 * 60 * 1000;

// The library's lock, held from a successful construction to the destructor. The wait ends early
// when `cancel` is set (the app is closing)
class Lock {
public:
    explicit Lock(const std::string& dir, int waitMs = kLockWaitMs,
                  const std::atomic<bool>* cancel = nullptr);
    ~Lock();
    Lock(const Lock&) = delete;
    Lock& operator=(const Lock&) = delete;
    bool held() const { return handle_ != -1; }
    bool cancelled() const { return cancelled_; }
    const std::string& error() const { return error_; }

private:
    intptr_t handle_ = -1;
    bool cancelled_ = false;
    std::string error_;
};

// A revision token: `r-` and 32 lowercase hex digits
bool isRevision(const std::string& s);
// A chain the library can hold: `ch-` and 32 lowercase hex digits
bool isLibraryId(const std::string& s);
// A chain id in a file's header: a library id, or an op-style (built-in) one
bool isChainId(const std::string& s);
// A removed file's time (`YYYYMMDDTHHMMSSmmmZ`, a year from 1970, a real day): its ms since 1970
bool stampTime(const std::string& stamp, int64_t& ms);
// A removed file's chain id; "" for a name that isn't one
std::string removedIdOf(const std::string& name);

// A file's header: true, with its revision token and its chain's id, when it's one JSON value, an
// object of this tool, of version 1, with `uses`, a revision token and a chain id
bool header(const std::string& text, std::string& revision, std::string& id);

// An operation from the page ({ action, ... }, store.ts's LibraryOp): the reply's JSON,
// { ok: true, reply } with the operation's own reply, or { ok: false, error } when the host
// couldn't do it (a malformed operation, the disk, the lock, the app closing). `nowMs` is the
// clock a removed file's age is read by (the system's when it's negative)
std::string run(const std::string& dir, const std::string& requestJson,
                const std::atomic<bool>* cancel = nullptr, int64_t nowMs = -1);

} // namespace bineye::bitsmixer::library

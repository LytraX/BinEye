#pragma once
// BitsMixer: the host's side of the engine process, per OS (docs/en/architecture/bitsmixer/
// HOST.md, "The engine process"): start BinEye --engine with the channel and its limits, kill it,
// wait for it, and the handles the host gives it (shared regions, opened files).
//
// - Windows: a job object per engine, with kill-on-close (the engine dies with the host) and a
//   ProcessMemoryLimit; its completion port says when the limit was hit. The child inherits only
//   its two pipe ends.
// - Linux: PR_SET_PDEATHSIG and RLIMIT_DATA, set between fork and exec; the engine makes itself
//   non-dumpable. Every other descriptor is closed.
// - macOS: no rlimit works: the host's watchdog reads the engine's footprint, and the
//   engine watches the host's pid. posix_spawn closes every other descriptor.
#include "Channel.h"

#include <cstdint>
#include <string>
#include <vector>

namespace bineye::bitsmixer::host {

struct EngineProcess {
    long pid = 0;
#ifdef _WIN32
    void* process = nullptr; // HANDLE
    void* job = nullptr;
    void* port = nullptr; // the job's completion port
#endif
    bineye::bitsmixer::proto::Channel channel;
};

struct SpawnOptions {
    std::string exe;          // BinEye itself
    uint64_t memoryLimit = 0; // the OS limit (0: none)
    std::vector<std::string> args;
};

// Starts the engine; `limitNote` says which OS limit applies
bool spawnEngine(const SpawnOptions& o, EngineProcess& p, std::string& error,
                 std::string& limitNote);
void killEngine(EngineProcess& p);
// Kills a process by its pid alone, with no handle the host keeps (EngineHost::abandon())
void killPid(long pid);
// Waits up to `ms` for the engine to end: true with its exit code (POSIX: 128 + a signal)
bool waitEngine(EngineProcess& p, uint32_t ms, int& exitCode);
// True when the job object reported its memory limit (Windows); false elsewhere
bool memoryLimitHit(EngineProcess& p);
// Closes the handles (the process must have ended, or be killed by closing its job)
void closeEngine(EngineProcess& p);

// The engine's memory as the watchdog measures it (macOS: the physical footprint); 0 elsewhere
uint64_t footprint(long pid);
// True where the host's watchdog is the only memory limit (macOS)
bool watchdogIsTheLimit();
// What the OS limit adds for the engine's thread stacks: on Linux RLIMIT_DATA counts each thread's
// stack reservation (8 MB), resident or not, so budget + 64 MB was hit with 9 threads.
// 12 stacks: the pool's 8 at most, the main thread, the reader, the completer, one spare. 0 where
// the limit counts commit (Windows) or there is none (macOS).
uint64_t stackHeadroom();

std::string selfExePath();
long selfPid();

// A handle the engine gets: Windows, its value in the engine's process after DuplicateHandle;
// POSIX, the descriptor itself, sent with the frame (returned as is)
intptr_t handleForEngine(EngineProcess& p, intptr_t hostHandle, std::string& error);

// Shared memory both map (the custom scheme's region)
struct SharedRegion {
    uint8_t* ptr = nullptr;
    uint64_t size = 0;
    intptr_t handle = -1; // a mapping HANDLE, or a descriptor
};
bool createRegion(uint64_t size, SharedRegion& r, std::string& error);
void destroyRegion(SharedRegion& r);

// A file the user picked, opened read-only by the host for the engine (bitsmixer-sources.md 1.2,
// 7.2): a regular file only. The stamp is its size, its mtime and the OS's file id.
struct OpenedFile {
    intptr_t handle = -1;
    uint64_t size = 0;
    std::string stamp;
    long code = 0;      // the system's error, of an open for writing that failed
    intptr_t lock = -1; // the file whose lock stands for this one's (setLockFolder)
};
bool openForEngine(const std::string& utf8Path, OpenedFile& f, std::string& error);
// A file's identity, the same by any of its names (other letters, a symbolic link, a hard link):
// its volume's serial and its index on Windows, its device and inode on POSIX
struct FileId {
    uint64_t volume = 0;
    uint64_t index = 0;
    bool operator==(const FileId& o) const { return volume == o.volume && index == o.index; }
};
// The identity of the file at a path (followed through links); false when it can't be read
bool fileIdOfPath(const std::string& utf8Path, FileId& id);
// The stamp of the file at a path, as `openForEngine` gives it, without opening its bytes: one that
// another program holds still answers. Empty when it can't be read
std::string stampOfPath(const std::string& utf8Path);
// The identity of an open file (an OpenedFile's handle); false when it can't be read
bool fileIdOfHandle(intptr_t handle, FileId& id);
// A document's file: read and written by the engine's container. `create` makes it (or
// empties it); otherwise an existing regular file, opened read-only when it can't be written
// (`writable` says which). Windows shares it for reading and deleting only: no other writer.
// POSIX takes an exclusive flock on a writable one: a second writer is refused,
// "Resource busy", and nothing of the file is changed (a create truncates only once it holds it).
bool openDocForEngine(const std::string& utf8Path, bool create, OpenedFile& f, bool& writable,
                      std::string& error);
// Where the locks are of documents whose file system has none, the portal's in a sandbox: a file
// for each document open for writing, by its place. Without it such a document is refused
void setLockFolder(const std::string& utf8Folder);
void closeOpened(OpenedFile& f);
// The whole of an open file's bytes, for the page; false when they can't be read
bool readOpened(const OpenedFile& f, std::string& out, std::string& error);

} // namespace bineye::bitsmixer::host

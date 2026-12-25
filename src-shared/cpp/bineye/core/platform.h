#pragma once
// The engine's two platform seams, kept small on purpose:
//
// - files: positional reads and writes, temporary files, folders and the lock that marks a spill
//   folder as alive. Natively these are paths (UTF-8); a web host replaces them with handles.
// - the chunk pool: where chunk memory comes from and goes back to.
//
// Nothing else in the engine calls the OS.
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace bineye::plat {

// ---- files -------------------------------------------------------------------------------------

struct File {
    intptr_t handle = -1; // a HANDLE on Windows, a file descriptor elsewhere
    uint64_t size = 0;    // at open
    int error = 0;        // why it isn't open: the system's code (GetLastError, errno)
    bool ok() const { return handle != -1; }
};

enum class OpenMode {
    Read,                    // an input: plain reads, never mapped; others may write it meanwhile
    CreateTemp,              // a named temporary file (removed by its folder)
    CreateTempDeleteOnClose, // gone when closed: delete-on-close (Windows) or unlinked (POSIX)
    ReadWrite,               // an existing file, read and written in place (the tests' containers;
                             // the hosts open documents themselves and hand them over)
    Create,                  // a new file, read and written (created or emptied; never removed)
};

File openFile(const std::string& utf8Path, OpenMode mode);
void closeFile(File& f);
// Positional I/O; false on a short read or write
bool readAt(const File& f, uint64_t offset, void* dst, size_t n);
// Recheck an input whose reads could have been served by a cache.
bool inputFileReadable(const File& f);
// Native input timestamps come from the open handle, not the current path.
std::optional<uint64_t> inputFileModified(const File& f);
bool writeAt(const File& f, uint64_t offset, const void* src, size_t n);
// The file's length now (it grows as it's written; File::size is the size at open)
uint64_t fileLength(const File& f);
// Cuts or extends the file to `size`; false on an error
bool truncateFile(const File& f, uint64_t size);
// Its writes reach the disk (FlushFileBuffers, fsync; the web: the sync access handle's flush)
bool flushFile(const File& f);
// Whether this thread's last failed write, flush or truncate found no room left
bool lastWriteFull();

std::string tempDir();
bool makeDir(const std::string& path);
std::vector<std::string> listDir(const std::string& path); // names, without . and ..
bool removeTree(const std::string& path);
bool exists(const std::string& path);

// An exclusive lock on `path` (created), held while the process lives: the OS drops it when the
// process ends, crashed or not. nullptr if it can't be taken.
void* holdLock(const std::string& path);
void releaseLock(void* lock);
// True if nobody holds the lock at `path`: its owner is gone
bool lockIsFree(const std::string& path);
uint32_t processId();

// ---- the chunk pool -----------------------------------------------------------------------------

// Memory for one chunk; nullptr when the system refuses. The store reserves the bytes from its
// budget before it asks. Below kHeapChunk it comes from the heap, else from the OS (a page
// mapping, aligned to 4096, back to the OS when freed).
inline constexpr size_t kHeapChunk = 64 * 1024;
uint8_t* chunkAlloc(size_t n);
void chunkFree(uint8_t* p, size_t n);
// Gives the pooled buffers past `keep` bytes back to the system; returns their bytes (0 where
// nothing is pooled)
uint64_t chunkTrim(uint64_t keep = 0);

// The memory an op may still take for its own work, in bytes: in a web worker its memory's
// maximum less what's in use (the chunks' buffers included, but for the pooled ones: they go back
// when it needs them); natively unbounded (UINT64_MAX), the system's own to refuse
uint64_t memoryForOps();

} // namespace bineye::plat

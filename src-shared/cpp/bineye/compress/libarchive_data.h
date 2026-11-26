#pragma once
// An entry's data from a 7z or a RAR through libarchive's readers (task 147; ENGINE.md, "7z and
// RAR"). The index is the engine's own (sevenzip.cpp, rar.cpp), which says which entry it is (its
// ordinal: libarchive's order is the archive's, as the index's is) and what to check; libarchive
// only decodes. Its readers get the archive through callbacks over the rope: nothing is copied
// whole, nothing touches a disk.
//
// In steps: an entry in a solid block needs the block's earlier entries decoded first, and those
// are read here a block of libarchive's output at a time, so a step stays within its budget and a
// cancel is seen between them. Inside one libarchive call, `stop` is asked on each read of the
// archive: when it says so the read fails, libarchive gives up, and step() says Stopped.
#include "compress/archive.h"
#include "core/rope.h"

#include <cstdint>
#include <exception>
#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace bineye::compress::archive {

// libarchive's failure, in its words (`message`), for the entry being read
struct LibarchiveError : std::exception {
    explicit LibarchiveError(std::string m) : message(std::move(m)) {}
    const char* what() const noexcept override { return "libarchive"; }
    std::string message;
};

// The read was stopped (`stop` said so)
struct LibarchiveStopped : std::exception {
    const char* what() const noexcept override { return "stopped"; }
};

class LibarchiveData {
public:
    // `entry`: the index's, by its ordinal. `drain`: the ordinals before it whose data is read
    // and dropped (its solid block's earlier entries, which libarchive must decode first); the
    // other entries before it are skipped by their headers
    LibarchiveData(const Rope& archive, Format format, Entry entry, std::vector<uint64_t> drain,
                   std::function<bool()> stop);
    ~LibarchiveData();
    LibarchiveData(const LibarchiveData&) = delete;
    LibarchiveData& operator=(const LibarchiveData&) = delete;

    // About `bytes` of work: walks to the entry (decoding its block's earlier entries), then
    // gives its data a block at a time to `out` (a pointer valid until the next call). True once
    // the entry's data is whole. Throws LibarchiveError, LibarchiveStopped
    bool step(uint64_t bytes, const std::function<void(const uint8_t*, size_t)>& out);

    // The archive's bytes libarchive has read so far
    uint64_t consumed() const;

    struct Impl;

private:
    std::unique_ptr<Impl> impl_;
};

} // namespace bineye::compress::archive

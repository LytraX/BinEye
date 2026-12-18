#pragma once
// A value's bytes: a rope of pieces, each a range of an immutable chunk (bitsmixer.md 14.1).
// Slicing and concatenating copy piece references, never bytes.
//
// The rope is a flat vector of pieces with their cumulative ends (a binary search finds an offset):
// slices of a 2 GB rope cost microseconds at 1 MiB chunks. A tree would only pay at a
// million pieces or more.
//
// Its identity is structural (scheme A, 14.5.2): a key over each piece's chunk hash, offset and
// length, with the chunk hash's algorithm id. Every op output is chunked from its start at the
// store's chunk size, so the same bytes from the same op have the same key. The same bytes cut
// differently have another key: a cache miss, never a wrong hit.
#include "store.h"

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace bineye {

struct Piece {
    ChunkPtr chunk;
    uint32_t offset = 0; // inside the chunk
    uint32_t length = 0;
};

class Rope {
public:
    uint64_t size() const { return ends_.empty() ? 0 : ends_.back(); }
    bool empty() const { return pieces_.empty(); }
    size_t pieceCount() const { return pieces_.size(); }
    const Piece& piece(size_t i) const { return pieces_[i]; }
    uint64_t pieceStart(size_t i) const { return i ? ends_[i - 1] : 0; }
    // The piece that holds byte `offset` (pieceCount() if offset >= size())
    size_t findPiece(uint64_t offset) const;

    void append(ChunkPtr chunk, uint32_t offset, uint32_t length);
    void append(ChunkPtr chunk);
    void append(const Rope& other);
    Rope slice(uint64_t begin, uint64_t end) const; // [begin, end)
    static Rope concat(const Rope& a, const Rope& b);

    // Copies [offset, offset + n) into dst, pinning each chunk it touches; returns the bytes copied
    size_t read(uint64_t offset, size_t n, uint8_t* dst) const;
    // At a streaming run's end, check the backing snapshots once per source in this rope.
    void checkSources() const;
    // The distinct sources its bytes may still be read from; they live as long as the rope
    std::vector<const ChunkSource*> sources() const;

    // The structural key (scheme A)
    ValueKey key() const;

private:
    std::vector<Piece> pieces_;
    std::vector<uint64_t> ends_;
};

// A rope over a file, in chunks of the store's chunk size; nothing is read until a chunk is pinned
Rope ropeOverFile(Store& store, const plat::File& f);
// The same over a ChunkSource, which its chunks keep alive
Rope ropeOverSource(Store& store, std::shared_ptr<const ChunkSource> src);

// A local file as an input: plain reads into budgeted chunks, never mapped (14.5.2). Closed when
// the last chunk that reads from it is gone.
class FileSource : public ChunkSource {
public:
    // nullptr if it can't be opened
    static std::shared_ptr<FileSource> open(const std::string& utf8Path);
    // A file the host opened and handed over (a handle or descriptor; the engine never resolves a
    // path, bitsmixer-sources.md 1.2): owned from here, closed with the source. `size` is the size
    // the host took at open; reads never go past it.
    static std::shared_ptr<FileSource> adopt(plat::File file);
    ~FileSource() override;
    uint64_t size() const override { return file_.size; }
    bool readAt(uint64_t offset, uint8_t* dst, size_t n) const override;
    bool stillReadable() const override;
    // The open file (a document's container reads and writes it in place)
    const plat::File& file() const { return file_; }

private:
    FileSource() = default;
    plat::File file_;
    std::optional<uint64_t> modified_;
};
// A rope holding a copy of n bytes, in chunks of `chunkSize` (0: the store's) from its start
Rope ropeFromBytes(Store& store, const uint8_t* p, size_t n, size_t chunkSize = 0);
// The same, cut at the given piece lengths (the chunk-boundary checks' uneven ropes)
Rope ropeFromBytesCut(Store& store, const uint8_t* p, size_t n, const std::vector<size_t>& cuts);

// A pinned run of a rope's bytes: the piece holding an offset
class SpanPin {
public:
    SpanPin() = default;
    // Pins the piece of `rope` that holds `offset`
    SpanPin(const Rope& rope, uint64_t offset);
    const uint8_t* data() const { return data_; }
    size_t size() const { return size_; }
    uint64_t start() const { return start_; } // the rope offset of data()[0]

private:
    ChunkPin pin_;
    const uint8_t* data_ = nullptr;
    size_t size_ = 0;
    uint64_t start_ = 0;
};

} // namespace bineye

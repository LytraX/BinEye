#pragma once
// The chunk store: immutable chunks under one memory budget, with an LRU and spill to disk
// (bitsmixer.md 14.1, 14.4, 14.5.2).
//
// - Every byte of chunk memory is reserved from the budget before it's allocated. Going over is a
//   LimitError (a node error, "exceeds the limit"), never bad_alloc.
// - A chunk is written once (ChunkWriter), then sealed: its bytes never change again, and the
//   store hashes it with the launch's chunk hash. Ops never seal chunks themselves: they write
//   through a ChunkSink (chunk_sink.h).
// - Using a chunk's bytes needs a pin (ChunkPin): a pinned chunk stays in memory. An unpinned chunk
//   that something still references sits in the LRU and can be evicted:
//   - a chunk read from an input file is dropped, and read again from the file when needed;
//   - any other chunk is written to the spill file once, dropped, and read back from there.
// - Spill: one file per store (per launch), delete-on-close (Windows) or unlinked (POSIX), in a
//   folder of its own with a lock file. A crash leaves at most the folder (a power cut on Windows
//   can leave the file too), so opening a store sweeps the folders whose lock is free.
// - Spill is masked: XORed with a keystream from a key drawn per store (mask.h), so an antivirus
//   finds no sample in it (bitsmixer-sources.md 8.2).
// - The spill has a disk cap. When neither memory nor the spill has room, the store calls its
//   pressure handler (value_pool.h): it drops whole cached values, least recently used first, and
//   their chunks free their memory and their spill space.
// - WebAssembly: the web worker makes the spill folder, its lock and its file in OPFS before the
//   store opens (spillFolder), and the store spills there through platform_web.cpp. Without one
//   (the test runner under Node), memory only.
#include "errors.h"
#include "hash.h"
#include "mask.h"
#include "op_memory.h"
#include "platform.h"

#include <array>
#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <functional>
#include <list>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace bineye {

inline constexpr size_t kDefaultChunkSize = 1u << 20; // 1 MiB

class Store;

// An input's bytes, read on demand into budgeted chunks (an input file; a generated value in the
// tests). Its chunks hold it, so it lives as long as any value that reads from it, cached or not.
// readAt is called from any thread.
class ChunkSource {
public:
    virtual ~ChunkSource() = default;
    virtual uint64_t size() const = 0;
    // Exactly n bytes at offset; false on an error. One that may open again after its host let go
    // of it (docClose's keep) answers a read it refuses in between with refuseClosed(): asked
    // afterwards, open() could be true again.
    virtual bool readAt(uint64_t offset, uint8_t* dst, size_t n) const = 0;
    // Files can recheck their snapshots after reads served from retained chunks.
    virtual bool stillReadable() const { return true; }
    // False once the host let go of it: it reads nothing, unless it's given back (docClose's keep)
    virtual bool open() const { return true; }
    virtual std::string_view inputNode() const { return {}; }
    virtual std::string_view inputStamp() const { return {}; }

protected:
    static bool refuseClosed();
};

class Chunk {
public:
    ~Chunk();
    Chunk(const Chunk&) = delete;
    Chunk& operator=(const Chunk&) = delete;

    size_t size() const { return size_; }
    Store& store() const { return *store_; }
    // The content hash; a chunk from an input file is hashed when it's first read
    ChunkHash hash();
    // Copies a range within the chunk. An already hashed input can serve a partial read directly.
    void read(size_t offset, uint8_t* dst, size_t n);
    bool resident() const; // for tests and stats

private:
    friend class Store;
    friend class ChunkPin;
    friend class ChunkWriter;
    friend class SourceChunkWalk;
    friend class Rope;
    explicit Chunk(Store* s) : store_(s), offLru_(1, this) {}

    Store* store_;
    size_t size_ = 0;
    size_t reserved_ = 0; // budget bytes held while resident
    ChunkHash hash_;
    std::atomic<bool> hashed_{false};
    std::weak_ptr<Chunk> self_;

    // Under Store::mutex_
    uint8_t* data_ = nullptr;
    int pins_ = 0;
    size_t readers_ = 0; // walks retaining this source chunk between reads
    // Its entry for Store::lru_, here while it isn't in there: a pin's end, which puts it there,
    // can't fail for want of memory
    std::list<Chunk*> offLru_;
    std::list<Chunk*>::iterator lruIt_ = offLru_.begin();
    bool inLru() const { return offLru_.empty(); }
    bool loading_ = false; // another thread is bringing it back
    // Where it can be read back from
    const plat::File* source_ = nullptr;          // an input file: [sourceOffset_, + size_)
    std::shared_ptr<const ChunkSource> external_; // or an input kept alive by its chunks
    uint64_t sourceOffset_ = 0;
    bool fromInput() const { return source_ || external_; }
    bool readInput(size_t offset, uint8_t* dst, size_t n) const;
    const void* inputIdentity() const;
    void checkInput() const;
    SourceReadError inputError() const;
    int64_t spillOffset_ = -1; // its copy in the spill file
    size_t spillLength_ = 0;
};
using ChunkPtr = std::shared_ptr<Chunk>;

// Keeps a chunk in memory while it lives; data() is valid until then
class ChunkPin {
public:
    ChunkPin() = default;
    explicit ChunkPin(ChunkPtr c);
    ChunkPin(ChunkPin&& o) noexcept : chunk_(std::move(o.chunk_)), data_(o.data_) {
        o.data_ = nullptr;
    }
    ChunkPin& operator=(ChunkPin&& o) noexcept;
    ChunkPin(const ChunkPin&) = delete;
    ChunkPin& operator=(const ChunkPin&) = delete;
    ~ChunkPin() { reset(); }

    void reset();
    const uint8_t* data() const { return data_; }
    size_t size() const { return chunk_ ? chunk_->size() : 0; }
    const ChunkPtr& chunk() const { return chunk_; }
    explicit operator bool() const { return chunk_ != nullptr; }

private:
    friend class Chunk;
    friend class ChunkWriter;
    ChunkPin(ChunkPtr c, bool residentOnly);
    ChunkPtr chunk_;
    const uint8_t* data_ = nullptr;
};

// Retains source chunks between reads. Idle chunks remain evictable so a walk does not take
// memory away from an active read or write.
class SourceChunkWalk {
public:
    enum class Use { Items, Stage, WholeStep };
    explicit SourceChunkWalk(Use use = Use::Items) : use_(use) {}
    ~SourceChunkWalk() { clear(); }
    SourceChunkWalk(const SourceChunkWalk&) = delete;
    SourceChunkWalk& operator=(const SourceChunkWalk&) = delete;

    // Sets the walk and slice counter for synchronous reads, including reads inside ops.
    // A whole step inside an item or stage walk also retains its reads in that walk.
    class Scope {
    public:
        explicit Scope(SourceChunkWalk& walk, uint64_t* spent = nullptr);
        ~Scope();
        bool checksAtStageEnd() const;
        Scope(const Scope&) = delete;
        Scope& operator=(const Scope&) = delete;

    private:
        friend class Chunk;
        friend class ChunkPin;
        void touch(const ChunkPtr& chunk);
        static thread_local Scope* current_;
        SourceChunkWalk& walk_;
        uint64_t* spent_;
        Scope* previous_;
    };

    // Call before publishing a whole step's results, including a yielded step.
    void checkReads();
    void clear();

private:
    friend class Chunk;
    friend class ChunkPin;
    void touch(const ChunkPtr& chunk, bool checkEviction = false);
    void drop(size_t at);
    void checkSource(size_t at, size_t end);

    struct Entry {
        ChunkPtr chunk;
        uint64_t recent;
    };
    std::array<Entry, 8> entries_{};
    Use use_;
    std::optional<SourceReadError> failure_;
    size_t count_ = 0;
    uint64_t clock_ = 0;
};

// A chunk being written: reserves `capacity` bytes; seal(size) makes it immutable and hashes it
class ChunkWriter {
public:
    ChunkWriter(Store& store, size_t capacity);
    ChunkWriter(ChunkWriter&&) = default;
    ChunkWriter& operator=(ChunkWriter&&) = default;
    uint8_t* data() { return data_; }
    size_t capacity() const { return capacity_; }
    // Gives back most of what `size` bytes don't use. Only for a value that ends in its first
    // chunk: a long run's short chunks stay whole, and the pool takes their buffers back as they
    // are
    void fit(size_t size);
    ChunkPin seal(size_t size);

private:
    ChunkPtr chunk_;
    uint8_t* data_ = nullptr;
    size_t capacity_ = 0;
};

struct StoreConfig {
    uint64_t memoryBudget = 256ull << 20;
    size_t chunkSize = kDefaultChunkSize;
    bool spill = true;                 // in WebAssembly, only with a spillFolder
    uint64_t spillLimit = 16ull << 30; // the disk cap
    // The most the engine's process may hold before its host or the OS ends it; 0: not known, or
    // the platform says what's left (plat::memoryForOps)
    uint64_t memoryLimit = 0;
    std::string spillRoot; // default: the OS's temp folder
    // A folder its host made for this store, with its lock already held (the web worker, in
    // OPFS): used as it is, and nothing under spillRoot is swept or named
    std::string spillFolder;
    // How long a reservation waits for other threads to release memory before it fails
    uint64_t waitMs = 200;
    // Tests: whether the system has no piece of n bytes left for a chunk
    std::function<bool(size_t n)> noPiece;
};

struct StoreStats {
    // used: the chunks; opUsed: the ops' own memory; peak: both together
    uint64_t used = 0, opUsed = 0, peak = 0, budget = 0;
    uint64_t chunksLive = 0, chunksResident = 0;
    uint64_t evictions = 0, sourceDrops = 0, sourceReloads = 0;
    uint64_t spillWrites = 0, spillWriteBytes = 0, spillReads = 0, spillReadBytes = 0;
    uint64_t spillFileBytes = 0; // the spill file's length
    uint64_t spillLiveBytes = 0; // of which still used
    uint64_t pressureCalls = 0;
    uint64_t opTakes = 0; // the blocks of op memory counted so far
};

// Asked to free memory or spill space when the store can't evict anything more: drops whole
// values and returns true if it released anything (value_pool.h)
using PressureHandler = std::function<bool(uint64_t bytesNeeded)>;
// The bytes of the values it could drop
using DroppableBytes = std::function<uint64_t()>;

class Store {
public:
    // Opens a store; it first sweeps the stale spill folders under the spill root
    explicit Store(const StoreConfig& config);
    // Closes the spill file and removes this store's folder. Every chunk must be gone by then.
    ~Store();
    Store(const Store&) = delete;
    Store& operator=(const Store&) = delete;

    const StoreConfig& config() const { return config_; }
    StoreStats stats();
    uint64_t used() const { return used_.load(); }
    const ChunkHasher& hasher() const { return hasher_; }
    std::string spillFolder() const { return spillFolder_; }

    void setPressureHandler(PressureHandler h, DroppableBytes droppable = {});

    // A chunk over [offset, offset + length) of an input file; nothing is read until it's pinned.
    // The file must outlive the chunk.
    ChunkPtr sourceChunk(const plat::File& f, uint64_t offset, size_t length);
    // The same over a ChunkSource, which the chunk keeps alive
    ChunkPtr sourceChunk(std::shared_ptr<const ChunkSource> src, uint64_t offset, size_t length);

    // Removes the spill folders under `root` whose owner is gone; returns their names
    static std::vector<std::string> sweepStaleSpill(const std::string& root);

    // Evicts every chunk it can (tests)
    void evictAll();

    // Gives idle chunks' memory back to the system until `bytes` of it are free or nothing more
    // can go; returns what it freed. For an op's own memory (op_memory.h)
    uint64_t freeIdle(uint64_t bytes);
    // Drops whole values, least recently used first, until about a chunk's memory of them went;
    // false when none could. For memory whose free pieces are too small though everything idle is
    // in the spill: what the engine keeps of each value lies between them
    bool dropValues();

    // An op's own memory counts in the budget with the chunks while it's held (op_memory.h), so
    // what's above the budget stays for the rest of the engine. takeForOp() evicts idle chunks
    // until both fit. False, with nothing evicted, when the memory couldn't hold it with every
    // idle chunk gone; also when less went than was idle.
    //
    // One that fits in the memory but not in the budget is given: a small budget isn't a reason
    // to refuse an op. The chunks keep kChunkFloor of memory then, or the op couldn't write, and
    // more when what's in use can't be evicted.
    bool takeForOp(uint64_t n);
    void giveBackFromOp(uint64_t n);
    uint64_t opUsed() const { return opUsed_.load(); }
    // The most takeForOp() would give now
    uint64_t roomForOp();
    // The most one value can take: what's over the budget goes to the disk, up to its cap
    uint64_t roomForValue() const {
        return config_.spill ? std::max(config_.spillLimit, config_.memoryBudget)
                             : config_.memoryBudget;
    }

private:
    friend class Chunk;
    friend class ChunkPin;
    friend class ChunkWriter;
    friend class SourceChunkWalk;

    // The smallest budget the engine runs with
    static constexpr uint64_t kChunkFloor = 16ull << 20;
    // Whether n more bytes of chunks don't fit beside the ops' memory
    bool over(uint64_t n) const {
        return used_ + opUsed_ + n > config_.memoryBudget &&
               used_ + n > std::min(kChunkFloor, config_.memoryBudget);
    }
    bool fitsProcess(uint64_t n) const;
    // With no spill a chunk goes only with the value that holds it: the bytes of those that can.
    // Called without the lock, as the pool's is taken before it
    uint64_t droppableBytes();
    uint64_t roomLocked(uint64_t droppable) const; // roomForOp(), under the lock
    void reserve(size_t n, std::unique_lock<std::mutex>& l);
    bool evictOne(std::unique_lock<std::mutex>& l);
    void shrink(Chunk* c, size_t size); // one being written, its writer's alone
    // Evicts a chunk, or drops whole values when idle chunks can't be spilled
    bool dropIdle();
    uint8_t* allocChunk(size_t n) const;
    // A chunk's buffer when malloc has no piece for it: chunks evicted until one fits
    uint8_t* allocEvicting(size_t n);
    void flushGraveyard(std::unique_lock<std::mutex>& l);
    bool roomToBury() noexcept;
    void freeEvicted(Chunk* c);
    void lruRemove(Chunk* c);
    const uint8_t* pin(Chunk* c, size_t* loaded, bool residentOnly);
    void unpin(Chunk* c);
    void retainSource(Chunk* c);
    void releaseSource(Chunk* c);
    void dropSource(Chunk* c);
    void destroyed(Chunk* c);
    void openSpill();
    // Writes a chunk's bytes masked with the launch's spill key, through a buffer of its own (the
    // chunk itself is shared and never changes)
    bool writeSpill(uint64_t offset, const uint8_t* p, size_t n);
    int64_t allocExtent(size_t length);
    void freeExtent(int64_t offset, size_t length) noexcept;
    void hashChunk(Chunk* c, const uint8_t* data);
    [[noreturn]] void throwFull(size_t n);
    ChunkPtr adopt(Chunk* c);

    // The store's lock. An allocation that fails under it can't evict: eviction takes it too
    class Lock : private NoEviction, public std::unique_lock<std::mutex> {
    public:
        explicit Lock(Store& s) : std::unique_lock<std::mutex>(s.mutex_) {}
    };

    StoreConfig config_;
    ChunkHasher hasher_;
    std::mutex mutex_;
    std::condition_variable released_;
    std::atomic<uint64_t> used_{0}, opUsed_{0};
    uint64_t peak_ = 0;
    uint64_t idle_ = 0;     // the memory of the chunks in lru_
    std::list<Chunk*> lru_; // front: the most recently used
    StoreStats stats_;
    PressureHandler pressure_;
    DroppableBytes droppable_;
    std::mutex pressureMutex_; // one pressure call at a time
    // Spill
    std::string spillFolder_;
    void* spillLock_ = nullptr;
    plat::File spill_;
    // Spill is masked (bitsmixer-sources.md 8.2: an antivirus quarantines a spill file that holds a
    // sample, and a run's reads fail): a key drawn per store, never leaving the engine
    MaskKey spillKey_ = randomMaskKey();
    uint64_t spillEnd_ = 0;
    uint64_t spillLive_ = 0;
    std::map<size_t, std::vector<int64_t>> freeExtents_;
    // References dropped under mutex_, destroyed once it's released
    std::vector<ChunkPtr> graveyard_;
    friend struct GraveyardGuard;
};

} // namespace bineye

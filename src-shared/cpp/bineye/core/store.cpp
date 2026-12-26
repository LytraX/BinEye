#include "store.h"

#include <cstring>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <random>

namespace bineye {

using Clock = std::chrono::steady_clock;

static constexpr size_t kAlign = 4096; // chunk buffers and spill extents
static size_t roundUp(size_t n) {
    return (n + kAlign - 1) / kAlign * kAlign;
}

// ---- Chunk --------------------------------------------------------------------------------------

Chunk::~Chunk() {
    store_->destroyed(this);
}

ChunkHash Chunk::hash() {
    if (hashed_.load()) return hash_;
    // A source chunk: hashed when it's first read
    ChunkPin pin(self_.lock());
    return hash_;
}

void Chunk::read(size_t offset, uint8_t* dst, size_t n) {
    if (n < size_ && fromInput() && hashed_.load()) {
        auto* scope = SourceChunkWalk::Scope::current_;
        if (scope) {
            ChunkPin pin(self_.lock(), true);
            if (pin) {
                std::memcpy(dst, pin.data() + offset, n);
                return;
            }
        }
        // A small read need only fetch the part it uses when the chunk is absent.
        if (!readInput(offset, dst, n)) throw inputError();
        if (scope) {
            if (scope->spent_) *scope->spent_ += n;
            if (scope->walk_.use_ == SourceChunkWalk::Use::WholeStep) scope->touch(self_.lock());
        }
        return;
    }
    ChunkPin pin(self_.lock());
    std::memcpy(dst, pin.data() + offset, n);
}

bool Chunk::resident() const {
    Store::Lock l(*store_);
    return data_ != nullptr;
}

// ---- ChunkPin -----------------------------------------------------------------------------------

ChunkPin::ChunkPin(ChunkPtr c) : ChunkPin(std::move(c), false) {}

ChunkPin::ChunkPin(ChunkPtr c, bool residentOnly) : chunk_(std::move(c)) {
    if (!chunk_) return;
    size_t loaded = 0;
    data_ = chunk_->store_->pin(chunk_.get(), &loaded, residentOnly);
    if (!data_) {
        chunk_.reset();
        return;
    }
    if (auto* scope = SourceChunkWalk::Scope::current_; scope && chunk_->fromInput()) {
        if (scope->spent_) *scope->spent_ += loaded;
        try {
            scope->touch(chunk_);
        } catch (...) {
            reset(); // no destructor runs after a constructor that throws
            throw;
        }
    }
}

ChunkPin& ChunkPin::operator=(ChunkPin&& o) noexcept {
    if (this != &o) {
        reset();
        chunk_ = std::move(o.chunk_);
        data_ = o.data_;
        o.data_ = nullptr;
    }
    return *this;
}

void ChunkPin::reset() {
    if (!chunk_) return;
    chunk_->store_->unpin(chunk_.get());
    chunk_.reset(); // may destroy it, outside the store's lock
    data_ = nullptr;
}

// ---- SourceChunkWalk ----------------------------------------------------------------------------

thread_local SourceChunkWalk::Scope* SourceChunkWalk::Scope::current_ = nullptr;

SourceChunkWalk::Scope::Scope(SourceChunkWalk& walk, uint64_t* spent)
    : walk_(walk),
      spent_(spent      ? spent
             : current_ ? current_->spent_
                        : nullptr),
      previous_(current_) {
    if (!current_ || walk.use_ == Use::WholeStep) current_ = this;
}

SourceChunkWalk::Scope::~Scope() {
    if (current_ == this) current_ = previous_;
}

bool SourceChunkWalk::Scope::checksAtStageEnd() const {
    return walk_.use_ == Use::WholeStep && previous_ && previous_->walk_.use_ == Use::Stage;
}

void SourceChunkWalk::Scope::touch(const ChunkPtr& chunk) {
    const bool stageEnd = checksAtStageEnd();
    walk_.touch(chunk, walk_.use_ == Use::WholeStep && !stageEnd);
    if (walk_.use_ == Use::WholeStep && previous_ && previous_->walk_.use_ != Use::WholeStep)
        previous_->walk_.touch(chunk);
}

void SourceChunkWalk::touch(const ChunkPtr& chunk, bool checkEviction) {
    size_t oldest = 0;
    for (size_t i = 0; i < count_; ++i) {
        auto& e = entries_[i];
        if (e.chunk == chunk) {
            e.recent = ++clock_;
            return;
        }
        if (e.recent < entries_[oldest].recent) oldest = i;
    }
    const size_t limit = use_ == Use::WholeStep ? entries_.size() : 4;
    if (count_ == limit) {
        // Check a source when its last chunk leaves the step's cache, or at the end of the step.
        if (checkEviction) checkSource(oldest, count_);
        drop(oldest);
    }
    chunk->store().retainSource(chunk.get());
    entries_[count_++] = {chunk, ++clock_};
}

void SourceChunkWalk::checkSource(size_t at, size_t end) {
    if (failure_) return;
    const Chunk& chunk = *entries_[at].chunk;
    for (size_t i = 0; i < end; ++i) {
        const Chunk& other = *entries_[i].chunk;
        if (i != at && chunk.source_ == other.source_ && chunk.external_ == other.external_) return;
    }
    try {
        chunk.checkInput();
    } catch (const SourceReadError& e) {
        failure_ = e;
    }
}

void SourceChunkWalk::checkReads() {
    for (size_t i = 0; i < count_; ++i) checkSource(i, i);
    if (failure_) throw *failure_;
}

void SourceChunkWalk::drop(size_t at) {
    auto chunk = std::move(entries_[at].chunk);
    --count_;
    if (at != count_) entries_[at] = std::move(entries_[count_]);
    chunk->store().releaseSource(chunk.get());
}

void SourceChunkWalk::clear() {
    while (count_) drop(count_ - 1);
    failure_.reset();
}

// ---- ChunkWriter --------------------------------------------------------------------------------

// Destroys the references dropped under the lock, once it's released
struct GraveyardGuard {
    std::vector<ChunkPtr> dead;
    ~GraveyardGuard() { dead.clear(); }
};

// Only where at least three quarters are free, so a copy costs less than the hash that follows
void Store::shrink(Chunk* c, size_t size) {
    const size_t need = roundUp(std::max<size_t>(size, 1)), had = c->reserved_;
    if (need > had / 4) return;
    uint8_t* fitted = plat::chunkAlloc(need);
    if (!fitted) return;
    std::memcpy(fitted, c->data_, size);
    uint8_t* whole = c->data_;
    Lock l(*this);
    c->data_ = fitted;
    c->reserved_ = need;
    plat::chunkFree(whole, had);
    used_ -= had - need;
    released_.notify_all();
}

// The engine's own memory beside the chunks and the ops': its threads, its tables, the frames it
// reads. macOS' malloc keeps more of what was freed, and its limit is on the footprint
#ifdef __APPLE__
constexpr uint64_t kEngineOwn = 28ull << 20;
#else
constexpr uint64_t kEngineOwn = 16ull << 20;
#endif
// Below it takeForOp() doesn't ask what's free: on the web that walks the whole heap
constexpr uint64_t kAsk = 1ull << 20;

bool Store::dropIdle() {
    GraveyardGuard g;
    {
        Lock l(*this);
        const bool evicted = evictOne(l);
        g.dead.swap(graveyard_);
        if (evicted) return true;
        // Idle chunks that can't be spilled go only with the values that hold them
        if (lru_.empty()) return false;
    }
    return dropValues();
}

uint8_t* Store::allocChunk(size_t n) const {
    return config_.noPiece && config_.noPiece(n) ? nullptr : plat::chunkAlloc(n);
}

// The memory is full though the store is under its budget: its free space is in pieces too small
// for a chunk (the web worker, where short chunks' buffers go back to malloc: a fused run whose
// producer flushes a short chunk every step), or an op's own memory took it. Each chunk evicted
// gives its buffer back (whole to the pool, or to malloc beside its neighbours): evict until one
// fits. A great many short values leave no room for one even with their bytes in the spill: what
// the engine keeps of each stays between the holes, so they are dropped then. Called without the
// lock
uint8_t* Store::allocEvicting(size_t n) {
    NoEviction guard;
    uint8_t* p = nullptr;
    for (int tries = 0; !p && tries < 4096 && dropIdle(); ++tries) p = allocChunk(n);
    while (!p && dropValues()) p = allocChunk(n);
    return p;
}

bool Store::dropValues() {
    PressureHandler handler;
    {
        Lock l(*this);
        handler = pressure_;
        if (handler) stats_.pressureCalls++;
    }
    if (!handler) return false;
    std::lock_guard<std::mutex> pl(pressureMutex_);
    return handler(config_.chunkSize);
}

uint64_t Store::freeIdle(uint64_t bytes) {
    NoEviction guard;
    uint64_t freed = plat::chunkTrim();
    while (freed < bytes) {
        const uint64_t before = used_;
        if (!dropIdle()) break;
        const uint64_t after = used_;
        // A value dropped can free only spill space, and another thread can take memory meanwhile
        if (after < before) freed += before - after;
    }
    plat::chunkTrim();
    return freed;
}

uint64_t Store::droppableBytes() {
    if (config_.spill) return UINT64_MAX;
    DroppableBytes droppable;
    {
        Lock l(*this);
        droppable = droppable_;
    }
    return droppable ? droppable() : UINT64_MAX;
}

uint64_t Store::roomForOp() {
    const uint64_t droppable = droppableBytes();
    Lock l(*this);
    return roomLocked(droppable);
}

uint64_t Store::roomLocked(uint64_t droppable) const {
    const uint64_t idle = std::min(idle_, droppable);
    uint64_t room = plat::memoryForOps();
    room = room > UINT64_MAX - idle ? UINT64_MAX : room + idle;
    if (config_.memoryLimit) {
        const uint64_t chunks = std::max(used_ - idle, std::min(kChunkFloor, config_.memoryBudget));
        const uint64_t taken = chunks + opUsed_ + kEngineOwn;
        room = std::min(room, config_.memoryLimit - std::min(config_.memoryLimit, taken));
    }
    return room;
}

bool Store::fitsProcess(uint64_t n) const {
    if (config_.memoryLimit) return used_ + opUsed_ + n + kEngineOwn <= config_.memoryLimit;
    return n <= plat::memoryForOps();
}

bool Store::takeForOp(uint64_t n) {
    NoEviction guard;
    const bool ask = n >= kAsk;
    const uint64_t droppable = ask ? droppableBytes() : 0;
    {
        Lock l(*this);
        if (ask && n > roomLocked(droppable)) return false;
        stats_.opTakes++;
        opUsed_ += n; // first, so no chunk takes the room being made
    }
    try {
        while (over(0) && dropIdle()) {
        }
    } catch (...) {
        giveBackFromOp(n);
        throw;
    }
    Lock l(*this);
    // Less went than was idle (pinned meanwhile, or the spill is full). macOS would still give the
    // memory, and the host would then end the engine
    if (ask && config_.memoryLimit && used_ + opUsed_ + kEngineOwn > config_.memoryLimit) {
        opUsed_ -= n;
        released_.notify_all();
        return false;
    }
    const uint64_t both = used_ + opUsed_;
    if (both > peak_) peak_ = both;
    // Pooled buffers are memory too, and the budget doesn't know them
    plat::chunkTrim(config_.memoryBudget - std::min(config_.memoryBudget, both));
    return true;
}

void Store::giveBackFromOp(uint64_t n) {
    Lock l(*this);
    opUsed_ -= n;
    released_.notify_all();
}

ChunkWriter::ChunkWriter(Store& s, size_t capacity) {
    size_t reserved = roundUp(std::max<size_t>(capacity, 1));
    GraveyardGuard g;
    {
        Store::Lock l(s);
        try {
            s.reserve(reserved, l);
        } catch (...) {
            g.dead.swap(s.graveyard_);
            throw;
        }
        s.stats_.chunksLive++;
        s.stats_.chunksResident++;
        g.dead.swap(s.graveyard_);
    }
    uint8_t* p = nullptr;
    Chunk* c = nullptr;
    try {
        p = s.allocChunk(reserved);
        if (!p) p = s.allocEvicting(reserved);
        if (!p) throw LimitError(engine_errors::outOfMemory, {{"size", byteCount(reserved)}});
        c = new Chunk(&s);
    } catch (...) {
        if (p) plat::chunkFree(p, reserved);
        Store::Lock l(s);
        s.used_ -= reserved;
        s.stats_.chunksLive--;
        s.stats_.chunksResident--;
        s.released_.notify_all();
        throw;
    }
    c->data_ = p;
    c->reserved_ = reserved;
    c->pins_ = 1; // the writer's
    chunk_ = s.adopt(c);
    data_ = p;
    capacity_ = capacity;
}

void ChunkWriter::fit(size_t size) {
    Chunk* c = chunk_.get();
    c->store_->shrink(c, std::min(size, capacity_));
    data_ = c->data_;
    capacity_ = std::min(capacity_, c->reserved_);
}

ChunkPin ChunkWriter::seal(size_t size) {
    Chunk* c = chunk_.get();
    c->size_ = std::min(size, capacity_);
    c->store_->hashChunk(c, data_);
    ChunkPin pin; // takes over the writer's pin
    pin.chunk_ = std::move(chunk_);
    pin.data_ = data_;
    data_ = nullptr;
    return pin;
}

// ---- Store --------------------------------------------------------------------------------------

Store::Store(const StoreConfig& config) : config_(config) {
#ifdef __EMSCRIPTEN__
    // Only where the web worker made a folder in OPFS (platform_web.cpp)
    if (config_.spillFolder.empty()) config_.spill = false;
#endif
    if (config_.chunkSize == 0) config_.chunkSize = kDefaultChunkSize;
    if (config_.spillRoot.empty()) config_.spillRoot = plat::tempDir();
    stats_.budget = config_.memoryBudget;
    if (config_.spill) {
        // A host's own folder: it sweeps and names its folders itself
        if (config_.spillFolder.empty()) sweepStaleSpill(config_.spillRoot);
        openSpill();
    }
}

Store::~Store() {
    forgetOpMemory(*this);
    if (stats_.chunksLive != 0) {
        // A chunk that outlives its store would free into a dead store: a bug, stopped here
        std::fprintf(stderr, "bineye::Store destroyed with %llu live chunks\n",
                     static_cast<unsigned long long>(stats_.chunksLive));
        std::abort();
    }
    if (spill_.ok()) plat::closeFile(spill_);
    plat::releaseLock(spillLock_);
    spillLock_ = nullptr;
    if (!spillFolder_.empty()) plat::removeTree(spillFolder_);
}

ChunkPtr Store::adopt(Chunk* c) {
    ChunkPtr p(c);
    c->self_ = p;
    return p;
}

void Store::openSpill() {
    if (!config_.spillFolder.empty()) {
        spillFolder_ = config_.spillFolder;
    } else {
        std::random_device rd;
        char tag[16];
        std::snprintf(tag, sizeof tag, "%08x", rd());
        spillFolder_ =
            config_.spillRoot + "/bm-spill-" + std::to_string(plat::processId()) + "-" + tag;
    }
    plat::makeDir(spillFolder_);
    // The lock marks the folder as alive; the OS drops it when this process ends, crashed or not
    spillLock_ = plat::holdLock(spillFolder_ + "/lock");
    spill_ = plat::openFile(spillFolder_ + "/spill.bin", plat::OpenMode::CreateTempDeleteOnClose);
    if (!spill_.ok() || !spillLock_) {
        // No spill: the store works in memory only, and says so in its limit errors
        if (spill_.ok()) plat::closeFile(spill_);
        plat::releaseLock(spillLock_);
        spillLock_ = nullptr;
        plat::removeTree(spillFolder_);
        spillFolder_.clear();
        config_.spill = false;
    }
}

std::vector<std::string> Store::sweepStaleSpill(const std::string& root) {
    std::vector<std::string> removed;
    for (auto& name : plat::listDir(root)) {
        if (name.rfind("bm-spill-", 0) != 0) continue;
        std::string folder = root + "/" + name;
        if (plat::lockIsFree(folder + "/lock") && plat::removeTree(folder)) removed.push_back(name);
    }
    return removed;
}

void Store::setPressureHandler(PressureHandler h, DroppableBytes droppable) {
    Lock l(*this);
    pressure_ = std::move(h);
    droppable_ = std::move(droppable);
}

StoreStats Store::stats() {
    Lock l(*this);
    StoreStats s = stats_;
    s.used = used_;
    s.opUsed = opUsed_;
    s.peak = peak_;
    s.spillFileBytes = spillEnd_;
    s.spillLiveBytes = spillLive_;
    return s;
}

void Store::hashChunk(Chunk* c, const uint8_t* data) {
    c->hash_ = hasher_.hash(data, c->size_);
    c->hashed_.store(true);
}

void Store::lruRemove(Chunk* c) {
    if (!c->inLru_) return;
    idle_ -= c->reserved_;
    lru_.erase(c->lruIt_);
    c->inLru_ = false;
}

void Store::throwFull(size_t n) {
    std::vector<ErrorValue> v = {{"needed", byteCount(n)},
                                 {"budget", byteCount(config_.memoryBudget)}};
    if (!config_.spill) throw LimitError(engine_errors::limitSpillOff, std::move(v));
    if (spillEnd_ + roundUp(n) > config_.spillLimit && freeExtents_[roundUp(n)].empty()) {
        v.push_back({"spillLimit", byteCount(config_.spillLimit)});
        throw LimitError(engine_errors::limitSpill, std::move(v));
    }
    throw LimitError(engine_errors::limitMemory, std::move(v));
}

// Under mutex_: destroys the graveyard's references with the lock released
void Store::flushGraveyard(std::unique_lock<std::mutex>& l) {
    if (graveyard_.empty()) return;
    std::vector<ChunkPtr> dead;
    dead.swap(graveyard_);
    l.unlock();
    dead.clear();
    l.lock();
}

// Under mutex_. Evicts, waits for other threads, asks the pressure handler, or throws LimitError.
void Store::reserve(size_t n, std::unique_lock<std::mutex>& l) {
    auto deadline = Clock::now() + std::chrono::milliseconds(config_.waitMs);
    bool askedPressure = false, waited = false;
    // Whether an op's memory is all that's in the way: the chunks alone within the budget are right
    // while the process holds both
    auto besideOp = [&] { return opUsed_ && used_ + n <= config_.memoryBudget && fitsProcess(n); };
    while (over(n)) {
        if (evictOne(l)) continue;
        // The references evictOne() kept from being dropped under the lock may be the last ones:
        // let them go (outside the lock) before asking for more or waiting
        flushGraveyard(l);
        // With a spill the idle values are on disk by now: dropping them would free no memory
        if (pressure_ && !askedPressure && !(config_.spill && besideOp())) {
            // Drop whole values, with the lock released: their chunks' destructors take it
            PressureHandler h = pressure_;
            stats_.pressureCalls++;
            l.unlock();
            bool freed;
            try {
                std::lock_guard<std::mutex> pl(pressureMutex_);
                freed = h(n);
            } catch (...) {
                l.lock(); // the callers undo their part under it
                throw;
            }
            l.lock();
            if (freed) continue;
            askedPressure = true;
        }
        // Other threads' pins get a moment first
        if ((waited || Clock::now() >= deadline) && besideOp()) break;
        waited = true;
        if (Clock::now() < deadline) {
            released_.wait_for(l, std::chrono::milliseconds(5));
            continue;
        }
        throwFull(n);
    }
    used_ += n;
    if (used_ + opUsed_ > peak_) peak_ = used_ + opUsed_;
}

// Room for one more reference in the graveyard. Asked before the reference is taken: one dropped
// by an exception would destroy its chunk under the lock
bool Store::roomToBury() noexcept {
    try {
        if (graveyard_.size() == graveyard_.capacity())
            graveyard_.reserve(std::max<size_t>(16, 2 * graveyard_.capacity()));
        return true;
    } catch (...) {
        return false;
    }
}

void Store::freeEvicted(Chunk* c) {
    plat::chunkFree(c->data_, c->reserved_);
    c->data_ = nullptr;
    used_ -= c->reserved_;
    c->reserved_ = 0;
    stats_.evictions++;
    stats_.chunksResident--;
    released_.notify_all();
}

// Under mutex_ (released while a spill copy is written). Evicts the least recently used chunk that
// can go; false if none can.
bool Store::evictOne(std::unique_lock<std::mutex>& l) {
    for (auto it = lru_.end(); it != lru_.begin();) {
        --it;
        if (!roomToBury()) return false;
        Chunk* c = *it;
        ChunkPtr keep = c->self_.lock();
        if (!keep) continue; // being destroyed: its destructor releases its memory
        if (c->pins_ || !c->data_ || c->loading_) {
            graveyard_.push_back(std::move(keep));
            continue;
        }
        bool reloadable = c->fromInput() || c->spillOffset_ >= 0;
        if (!reloadable) {
            if (!config_.spill) {
                graveyard_.push_back(std::move(keep));
                continue;
            }
            size_t len = roundUp(c->size_);
            int64_t off = -1;
            try {
                off = allocExtent(len);
            } catch (const std::bad_alloc&) {
            }
            if (off < 0) { // the spill is at its cap
                graveyard_.push_back(std::move(keep));
                continue;
            }
            // Written with the lock released; a temporary pin keeps the chunk in memory
            lruRemove(c);
            c->pins_++;
            l.unlock();
            bool ok = writeSpill(static_cast<uint64_t>(off), c->data_, len);
            l.lock();
            c->pins_--;
            // Another thread may have filled the graveyard meanwhile
            auto bury = [&] {
                if (roomToBury()) return graveyard_.push_back(std::move(keep));
                l.unlock();
                keep.reset();
                l.lock();
            };
            if (!ok) {
                freeExtent(off, len);
                bury();
                return false;
            }
            c->spillOffset_ = off;
            c->spillLength_ = len;
            stats_.spillWrites++;
            stats_.spillWriteBytes += len;
            if (!c->pins_) freeEvicted(c);
            // Pinned again meanwhile: it stays, now with a copy on disk
            bury();
            return true;
        }
        lruRemove(c);
        if (c->fromInput()) stats_.sourceDrops++;
        freeEvicted(c);
        graveyard_.push_back(std::move(keep));
        return true;
    }
    return false;
}

// Set by the read of this thread that was refused; a source over another (PatchedSource) reads it
// on the same thread, so it needn't pass it on
static thread_local bool refusedClosed = false;

bool ChunkSource::refuseClosed() {
    refusedClosed = true;
    return false;
}

bool Chunk::readInput(size_t offset, uint8_t* dst, size_t n) const {
    refusedClosed = false;
    if (external_) return external_->readAt(sourceOffset_ + offset, dst, n);
    return plat::readAt(*source_, sourceOffset_ + offset, dst, n);
}

const void* Chunk::inputIdentity() const {
    return external_ ? static_cast<const void*>(external_.get()) : source_;
}

SourceReadError Chunk::inputError() const {
    if (!external_) return SourceReadError("");
    return SourceReadError(std::string(external_->inputNode()),
                           std::string(external_->inputStamp()),
                           refusedClosed || !external_->open());
}

void Chunk::checkInput() const {
    refusedClosed = false;
    const bool readable =
        external_ ? external_->stillReadable() : !source_ || plat::inputFileReadable(*source_);
    if (!readable) throw inputError();
}

ChunkPtr Store::sourceChunk(std::shared_ptr<const ChunkSource> src, uint64_t offset,
                            size_t length) {
    auto* c = new Chunk(this);
    c->size_ = length;
    c->external_ = std::move(src);
    c->sourceOffset_ = offset;
    {
        Lock l(*this);
        stats_.chunksLive++;
    }
    return adopt(c);
}

ChunkPtr Store::sourceChunk(const plat::File& f, uint64_t offset, size_t length) {
    auto* c = new Chunk(this);
    c->size_ = length;
    c->source_ = &f;
    c->sourceOffset_ = offset;
    {
        Lock l(*this);
        stats_.chunksLive++;
    }
    return adopt(c);
}

const uint8_t* Store::pin(Chunk* c, size_t* loaded, bool residentOnly) {
    GraveyardGuard g; // before the lock: what it holds is destroyed after the lock is released
    Lock l(*this);
    if (!residentOnly) released_.wait(l, [c] { return !c->loading_; });
    if (c->data_) {
        if (!c->readers_) lruRemove(c);
        c->pins_++;
        return c->data_;
    }
    if (residentOnly) return nullptr;
    // Bring it back, from its input file or its spill copy
    c->loading_ = true;
    size_t need = roundUp(c->size_);
    try {
        reserve(need, l);
    } catch (...) {
        c->loading_ = false;
        released_.notify_all();
        g.dead.swap(graveyard_);
        throw;
    }
    g.dead.swap(graveyard_);
    l.unlock();
    uint8_t* buf = nullptr;
    bool ok = false;
    auto endLoad = [&] {
        l.lock();
        c->loading_ = false;
        if (!ok) {
            if (buf) plat::chunkFree(buf, need);
            used_ -= need;
        }
        released_.notify_all();
    };
    try {
        buf = allocChunk(need);
        if (!buf) buf = allocEvicting(need);
        if (buf && c->fromInput())
            ok = c->readInput(0, buf, c->size_);
        else if (buf) {
            ok = plat::readAt(spill_, static_cast<uint64_t>(c->spillOffset_), buf, c->spillLength_);
            // Spill is masked (bitsmixer-sources.md 8.2): unmasked as it comes back
            if (ok)
                maskXor(spillKey_, static_cast<uint64_t>(c->spillOffset_), buf, c->spillLength_);
        }
        // A source chunk read for the first time is hashed before anyone else can use it
        if (ok && !c->hashed_.load()) hashChunk(c, buf);
    } catch (...) {
        ok = false;
        endLoad();
        throw;
    }
    endLoad();
    if (!ok) {
        if (!buf) throw LimitError(engine_errors::outOfMemory, {{"size", byteCount(need)}});
        if (c->fromInput()) throw c->inputError();
        throw EngineError(engine_errors::ioError, {{"what", "reading the spill"}});
    }
    c->data_ = buf;
    c->reserved_ = need;
    c->pins_++;
    stats_.chunksResident++;
    if (c->fromInput()) {
        stats_.sourceReloads++;
        *loaded = c->size_;
    } else {
        stats_.spillReads++;
        stats_.spillReadBytes += c->spillLength_;
    }
    return buf;
}

void Store::unpin(Chunk* c) {
    Lock l(*this);
    if (--c->pins_ > 0 || !c->data_) return;
    if (c->fromInput() && !c->readers_) {
        dropSource(c);
        return;
    }
    if (c->inLru_) {
        lru_.splice(lru_.begin(), lru_, c->lruIt_);
        return;
    }
    lru_.push_front(c);
    c->lruIt_ = lru_.begin();
    c->inLru_ = true;
    idle_ += c->reserved_;
}

void Store::retainSource(Chunk* c) {
    Lock l(*this);
    ++c->readers_;
}

void Store::releaseSource(Chunk* c) {
    Lock l(*this);
    if (--c->readers_ == 0) {
        if (c->pins_)
            lruRemove(c);
        else if (c->data_)
            dropSource(c);
    }
}

// With the store locked and no live pointer to the bytes.
void Store::dropSource(Chunk* c) {
    lruRemove(c);
    plat::chunkFree(c->data_, c->reserved_);
    c->data_ = nullptr;
    used_ -= c->reserved_;
    c->reserved_ = 0;
    stats_.chunksResident--;
    stats_.sourceDrops++;
    released_.notify_all();
}

void Store::destroyed(Chunk* c) {
    Lock l(*this);
    lruRemove(c);
    if (c->data_) {
        plat::chunkFree(c->data_, c->reserved_);
        used_ -= c->reserved_;
        stats_.chunksResident--;
    }
    if (c->spillOffset_ >= 0) freeExtent(c->spillOffset_, c->spillLength_);
    stats_.chunksLive--;
    released_.notify_all();
}

bool Store::writeSpill(uint64_t offset, const uint8_t* p, size_t n) {
    // 64 KiB at a time, so the buffer stays small and outside the budget. With no memory left for
    // it, a smaller one on the stack: this write is what frees memory
    struct Free {
        void operator()(uint8_t* b) const { std::free(b); }
    };
    constexpr size_t kPiece = 64u << 10;
    thread_local std::unique_ptr<uint8_t, Free> heap;
    if (!heap) heap.reset(static_cast<uint8_t*>(std::malloc(kPiece)));
    uint8_t local[4096];
    uint8_t* buf = heap ? heap.get() : local;
    const size_t piece = heap ? kPiece : sizeof local;
    for (size_t done = 0; done < n;) {
        size_t m = std::min(piece, n - done);
        std::memcpy(buf, p + done, m);
        maskXor(spillKey_, offset + done, buf, m);
        if (!plat::writeAt(spill_, offset + done, buf, m)) return false;
        done += m;
    }
    return true;
}

int64_t Store::allocExtent(size_t length) {
    // A free extent of this length, else the shortest longer one, its rest freed again (a spill
    // at its cap, all of it freed in whole chunks' extents, would otherwise refuse every short
    // chunk, with nothing left to evict)
    for (auto it = freeExtents_.lower_bound(length); it != freeExtents_.end(); ++it) {
        if (it->second.empty()) continue;
        int64_t off = it->second.back();
        size_t have = it->first;
        it->second.pop_back();
        if (have > length)
            freeExtents_[have - length].push_back(off + static_cast<int64_t>(length));
        spillLive_ += length;
        return off;
    }
    if (spillEnd_ + length > config_.spillLimit) return -1;
    auto off = static_cast<int64_t>(spillEnd_);
    spillEnd_ += length;
    spillLive_ += length;
    return off;
}

void Store::freeExtent(int64_t offset, size_t length) noexcept {
    spillLive_ -= length;
    try {
        freeExtents_[length].push_back(offset);
    } catch (...) {
        // Its place in the spill file is lost until the store ends
    }
}

void Store::evictAll() {
    GraveyardGuard g;
    Lock l(*this);
    while (evictOne(l)) {
    }
    g.dead.swap(graveyard_);
}

} // namespace bineye

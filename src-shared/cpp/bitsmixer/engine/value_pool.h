#pragma once
// Whole values the engine keeps for later (the cache's values), and the store's way to
// get rid of them under pressure.
//
// The spill has a disk cap (without one, six edits of a long run of ops can leave about 20 GB of
// spill). When the
// store has no memory left and can't spill any more, it asks the pool to drop values: whole
// values, least recently used first, never one that's held (a monitor shows it, a run uses it).
// A dropped value's chunks free their memory and their spill space once nothing else uses them.
#include "core/rope.h"
#include "engine/format_memo.h"

#include <cstdint>
#include <list>
#include <mutex>
#include <unordered_map>

namespace bineye::bitsmixer {

class ValuePool {
public:
    // Registers itself as the store's pressure handler; the store must outlive the pool
    explicit ValuePool(Store& store);
    ~ValuePool();
    ValuePool(const ValuePool&) = delete;
    ValuePool& operator=(const ValuePool&) = delete;

    void put(const ValueKey& key, Rope value);
    // The value, and it becomes the most recently used; false if it isn't there
    bool get(const ValueKey& key, Rope& out);
    bool contains(const ValueKey& key);
    std::shared_ptr<FormatMemo> formats(const ValueKey& key);
    // A held value is never dropped; holds count, so each hold needs its release
    void hold(const ValueKey& key);
    void release(const ValueKey& key);
    void erase(const ValueKey& key);

    size_t count();
    uint64_t dropped() const { return dropped_; }

    // Drops unheld values, least recently used first, until about `bytes` are freed or none is
    // left; true if it dropped any. The store calls it with its lock released.
    bool relieve(uint64_t bytes);
    // The bytes of the values relieve() may drop
    uint64_t droppable();

private:
    struct Entry {
        ValueKey key;
        Rope value;
        int holds = 0;
        std::shared_ptr<FormatMemo> formats;
    };
    Store& store_;
    std::mutex mutex_;
    // An allocation that fails under the pool's lock can't evict: eviction drops values here
    struct Lock : private NoEviction, public std::lock_guard<std::mutex> {
        explicit Lock(ValuePool& p) : std::lock_guard<std::mutex>(p.mutex_) {}
    };
    std::list<Entry> lru_; // front: the most recently used
    std::unordered_map<ValueKey, std::list<Entry>::iterator, ValueKeyHash> index_;
    uint64_t dropped_ = 0;
};

} // namespace bineye::bitsmixer

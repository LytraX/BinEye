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
#include <iterator>
#include <list>
#include <mutex>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace bineye::bitsmixer {

class ValuePool {
public:
    // Registers itself as the store's pressure handler; the store must outlive the pool
    explicit ValuePool(Store& store);
    ~ValuePool();
    ValuePool(const ValuePool&) = delete;
    ValuePool& operator=(const ValuePool&) = delete;

    // `run`: the run that made it, for runs(). A value there's no memory for isn't kept, once
    // nothing older is left to drop for it
    void put(const ValueKey& key, const Rope& value, const ValueKey& run = {}) noexcept;
    // The value, and it becomes the most recently used; false if it isn't there, or if it reads a
    // source the host let go of: a document with the same bytes finds it by its inputs' contents,
    // and it would read nothing
    bool get(const ValueKey& key, Rope& out);
    bool contains(const ValueKey& key);
    std::shared_ptr<FormatMemo> formats(const ValueKey& key);
    // A held value is never dropped; holds count, so each hold needs its release
    void hold(const ValueKey& key);
    void release(const ValueKey& key);
    void erase(const ValueKey& key);
    // A value nobody is likely to ask for again: dropped now, or at its last release if it's held.
    // Whether it went now
    bool forget(const ValueKey& key);
    // The sources a value was worked out from, by the identities their inputs were given under
    // (InputValue::origin): dropSource drops it with any of them
    void tag(const ValueKey& key, const std::vector<std::string>& sources);
    // Drops the values worked out from a source that is gone, or from that source patched: no key
    // of theirs comes again, and their chunks may read a file nothing reads any more. A held value
    // goes when its last hold is released. The number of values dropped or marked
    size_t dropSource(const std::string& identity);

    size_t count();
    // The keys bySource_ holds. A test's only view of it: a key left there after its value went
    // changes no answer the pool gives, only how much it holds
    size_t sourceKeys();
    uint64_t dropped() const { return dropped_; }

    // At most `most` values, the least recently used dropped first; but for held ones, and the ones
    // `needed` says are
    template <class Needed>
    void trim(size_t most, Needed needed) {
        // A look at a few a call, or a pool of needed values would be walked at every put
        for (int looks = 0; looks < 64; ++looks) {
            Entry gone;
            Lock l(*this);
            if (lru_.size() <= most) return;
            const auto last = std::prev(lru_.end());
            if (last->holds > 0 || needed(last->key)) {
                lru_.splice(lru_.begin(), lru_, last);
            } else {
                gone = take(last);
                dropped_++;
            }
        }
    }
    // The runs with a value here
    std::unordered_set<ValueKey, ValueKeyHash> runs();

    // Drops unheld values, least recently used first, until about `bytes` are freed or none is
    // left; true if it dropped any. The store calls it with its lock released, when there may be
    // no memory at all: it takes none.
    bool relieve(uint64_t bytes);
    // The bytes of the values relieve() may drop
    uint64_t droppable();

private:
    struct Entry {
        ValueKey key, run;
        Rope value;
        int holds = 0;
        std::shared_ptr<FormatMemo> formats;
        // Its source is gone, or it was forgotten: dropped at its last release
        bool orphan = false;
        std::vector<std::string> sources;
        // What `value` reads, noted once: a lookup asks each whether it's open
        std::vector<const ChunkSource*> reads;

        Entry() = default;
        // GCC 11 leaks the members made so far when a later one of a braced aggregate
        // throws, and `value` holds chunks
        Entry(const ValueKey& k, const ValueKey& r, const Rope& v)
            : key(k), run(r), value(v), reads(v.sources()) {}
    };
    static bool readable(const Entry& entry);
    void place(const ValueKey& key, const Rope& value, const ValueKey& run);
    // Under the lock: one entry out of index_ and bySource_
    void unlist(const Entry& entry) noexcept;
    // Under the lock: takes one entry out. The caller destroys it once the lock is released, as its
    // chunks free themselves. One at a time and not in a list, whose constructor allocates in some
    // standard libraries: dropping takes no memory
    Entry take(std::list<Entry>::iterator it) noexcept;
    Store& store_;
    std::mutex mutex_;
    // An allocation that fails under the pool's lock can't evict: eviction drops values here
    struct Lock : private NoEviction, public std::lock_guard<std::mutex> {
        explicit Lock(ValuePool& p) : std::lock_guard<std::mutex>(p.mutex_) {}
    };
    std::list<Entry> lru_; // front: the most recently used
    std::unordered_map<ValueKey, std::list<Entry>::iterator, ValueKeyHash> index_;
    std::unordered_map<std::string, std::unordered_set<ValueKey, ValueKeyHash>> bySource_;
    uint64_t dropped_ = 0;
};

} // namespace bineye::bitsmixer

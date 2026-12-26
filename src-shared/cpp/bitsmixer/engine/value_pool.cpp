#include "value_pool.h"

#include <algorithm>
#include <iterator>
#include <vector>

namespace bineye::bitsmixer {

namespace {
// What a value takes at least, however short: its chunk's page and the gap beside it. The bytes
// alone would ask for 32,768 digests to free 1 MiB
constexpr uint64_t kTakes = 8u << 10;
} // namespace

ValuePool::ValuePool(Store& store) : store_(store) {
    store_.setPressureHandler([this](uint64_t bytes) { return relieve(bytes); },
                              [this] { return droppable(); });
}

ValuePool::~ValuePool() {
    store_.setPressureHandler(nullptr);
    std::list<Entry> gone;
    {
        Lock l(*this);
        gone.swap(lru_);
        index_.clear();
        bySource_.clear();
    }
}

void ValuePool::put(const ValueKey& key, const Rope& value, const ValueKey& run) noexcept {
    do {
        try {
            return place(key, value, run);
        } catch (const std::bad_alloc&) {
            // The index grows under the lock, where nothing gives way to it
        }
    } while (relieve(store_.config().chunkSize));
}

void ValuePool::place(const ValueKey& key, const Rope& value, const ValueKey& run) {
    std::list<Entry> fresh; // and an old value: destroyed after the lock is released
    fresh.push_front(Entry{key, run, value, 0, {}, false, {}, value.sources()});
    Lock l(*this);
    auto it = index_.find(key);
    if (it != index_.end()) {
        Entry& entry = *it->second;
        std::swap(entry.value, fresh.front().value);
        std::swap(entry.reads, fresh.front().reads);
        entry.run = run;
        entry.orphan = false;
        lru_.splice(lru_.begin(), lru_, it->second);
        return;
    }
    index_.emplace(key, fresh.begin());
    lru_.splice(lru_.begin(), fresh);
}

bool ValuePool::readable(const Entry& entry) {
    return std::all_of(entry.reads.begin(), entry.reads.end(),
                       [](const ChunkSource* source) { return source->open(); });
}

bool ValuePool::get(const ValueKey& key, Rope& out) {
    Lock l(*this);
    auto it = index_.find(key);
    if (it == index_.end() || !readable(*it->second)) return false;
    lru_.splice(lru_.begin(), lru_, it->second);
    out = it->second->value;
    return true;
}

bool ValuePool::contains(const ValueKey& key) {
    Lock l(*this);
    const auto it = index_.find(key);
    return it != index_.end() && readable(*it->second);
}

std::shared_ptr<FormatMemo> ValuePool::formats(const ValueKey& key) {
    auto fresh = std::make_shared<FormatMemo>();
    Lock l(*this);
    auto it = index_.find(key);
    if (it == index_.end()) return fresh;
    auto& facts = it->second->formats;
    if (!facts) facts = std::move(fresh);
    return facts;
}

void ValuePool::hold(const ValueKey& key) {
    Lock l(*this);
    auto it = index_.find(key);
    if (it != index_.end()) it->second->holds++;
}

void ValuePool::release(const ValueKey& key) {
    std::list<Entry> gone;
    Lock l(*this);
    auto it = index_.find(key);
    if (it == index_.end() || it->second->holds == 0) return;
    if (--it->second->holds == 0 && it->second->orphan) dropEntry(it->second, gone);
}

void ValuePool::erase(const ValueKey& key) {
    std::list<Entry> gone;
    Lock l(*this);
    auto it = index_.find(key);
    if (it == index_.end()) return;
    dropEntry(it->second, gone);
}

bool ValuePool::forget(const ValueKey& key) {
    std::list<Entry> gone;
    Lock l(*this);
    auto it = index_.find(key);
    if (it == index_.end()) return true;
    if (it->second->holds > 0) {
        it->second->orphan = true;
        return false;
    }
    dropEntry(it->second, gone);
    return true;
}

void ValuePool::dropEntry(std::list<Entry>::iterator it, std::list<Entry>& gone) {
    for (const std::string& source : it->sources) {
        const auto under = bySource_.find(source);
        if (under == bySource_.end()) continue;
        under->second.erase(it->key);
        if (under->second.empty()) bySource_.erase(under);
    }
    index_.erase(it->key);
    gone.splice(gone.begin(), lru_, it);
}

void ValuePool::tag(const ValueKey& key, const std::vector<std::string>& sources) {
    std::list<Entry> gone;
    Lock l(*this);
    const auto it = index_.find(key);
    if (it == index_.end()) return;
    try {
        for (const std::string& source : sources) {
            if (bySource_[source].insert(key).second) it->second->sources.push_back(source);
        }
    } catch (const std::bad_alloc&) {
        // Without its sources it would outlive them
        for (const std::string& source : sources) {
            if (const auto under = bySource_.find(source); under != bySource_.end())
                under->second.erase(key);
        }
        dropEntry(it->second, gone);
    }
}

size_t ValuePool::dropSource(const std::string& identity) {
    // A patched source's identity is the base's with ":patch:" and the patch's hash
    const auto of = [&](const std::string& source) {
        return source.compare(0, identity.size(), identity) == 0 &&
               (source.size() == identity.size() || source[identity.size()] == ':');
    };
    std::list<Entry> gone;
    size_t found = 0;
    Lock l(*this);
    for (auto it = lru_.begin(); it != lru_.end();) {
        const auto at = it++;
        if (std::none_of(at->sources.begin(), at->sources.end(), of)) continue;
        ++found;
        if (at->holds > 0) {
            at->orphan = true;
        } else {
            dropEntry(at, gone);
        }
    }
    for (auto at = bySource_.begin(); at != bySource_.end();)
        at = of(at->first) ? bySource_.erase(at) : std::next(at);
    return found;
}

std::unordered_set<ValueKey, ValueKeyHash> ValuePool::runs() {
    std::unordered_set<ValueKey, ValueKeyHash> out;
    out.reserve(count()); // before the lock, where older values give way to it
    Lock l(*this);
    for (const Entry& entry : lru_) out.insert(entry.run);
    return out;
}

size_t ValuePool::count() {
    Lock l(*this);
    return lru_.size();
}

size_t ValuePool::sourceKeys() {
    Lock l(*this);
    size_t n = 0;
    for (const auto& [source, keys] : bySource_) n += keys.size();
    return n;
}

uint64_t ValuePool::droppable() {
    Lock l(*this);
    uint64_t n = 0;
    for (const Entry& e : lru_)
        if (e.holds == 0) n += e.value.size();
    return n;
}

bool ValuePool::relieve(uint64_t bytes) {
    std::list<Entry> gone; // destroyed after the lock is released: their chunks free themselves
    {
        Lock l(*this);
        // The least recently used first: from the back
        uint64_t freed = 0;
        for (auto it = lru_.end(); it != lru_.begin() && freed < bytes;) {
            const auto last = std::prev(it);
            if (last->holds > 0) {
                it = last;
                continue;
            }
            freed += std::max(last->value.size(), kTakes);
            dropEntry(last, gone);
            dropped_++;
        }
    }
    return !gone.empty();
}

} // namespace bineye::bitsmixer

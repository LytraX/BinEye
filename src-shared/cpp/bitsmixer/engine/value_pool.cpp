#include "value_pool.h"

#include <algorithm>
#include <iterator>
#include <vector>

namespace bineye::bitsmixer {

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

void ValuePool::put(const ValueKey& key, Rope value) {
    Rope old; // destroyed after the lock is released
    auto reads = value.sources();
    Lock l(*this);
    auto it = index_.find(key);
    if (it != index_.end()) {
        old = std::move(it->second->value);
        it->second->value = std::move(value);
        it->second->reads = std::move(reads);
        it->second->orphan = false;
        lru_.splice(lru_.begin(), lru_, it->second);
        return;
    }
    lru_.push_front(Entry{key, std::move(value), 0, {}, false, {}, std::move(reads)});
    index_[key] = lru_.begin();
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
    Lock l(*this);
    auto it = index_.find(key);
    if (it == index_.end()) return std::make_shared<FormatMemo>();
    auto& facts = it->second->formats;
    if (!facts) facts = std::make_shared<FormatMemo>();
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
    Lock l(*this);
    const auto it = index_.find(key);
    if (it == index_.end()) return;
    for (const std::string& source : sources) {
        if (bySource_[source].insert(key).second) it->second->sources.push_back(source);
    }
}

size_t ValuePool::dropSource(const std::string& identity) {
    std::list<Entry> gone;
    Lock l(*this);
    std::unordered_set<ValueKey, ValueKeyHash> keys;
    for (auto at = bySource_.begin(); at != bySource_.end();) {
        const std::string& source = at->first;
        // A patched source's identity is the base's with ":patch:" and the patch's hash
        const bool of = source.compare(0, identity.size(), identity) == 0 &&
                        (source.size() == identity.size() || source[identity.size()] == ':');
        if (!of) {
            ++at;
            continue;
        }
        keys.insert(at->second.begin(), at->second.end());
        at = bySource_.erase(at);
    }
    // Dropping one changes bySource_, so not while it's walked
    for (const ValueKey& key : keys) {
        auto it = index_.find(key);
        if (it == index_.end()) continue;
        if (it->second->holds > 0) {
            it->second->orphan = true;
        } else {
            dropEntry(it->second, gone);
        }
    }
    return keys.size();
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
        std::vector<std::list<Entry>::iterator> victims;
        uint64_t freed = 0;
        for (auto it = lru_.rbegin(); it != lru_.rend() && freed < bytes; ++it) {
            if (it->holds > 0) continue;
            freed += it->value.size();
            victims.push_back(std::prev(it.base()));
        }
        for (auto& v : victims) {
            dropEntry(v, gone);
            dropped_++;
        }
    }
    return !gone.empty();
}

} // namespace bineye::bitsmixer

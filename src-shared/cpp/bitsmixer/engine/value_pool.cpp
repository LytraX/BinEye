#include "value_pool.h"

#include <iterator>
#include <vector>

namespace bineye::bitsmixer {

ValuePool::ValuePool(Store& store) : store_(store) {
    store_.setPressureHandler([this](uint64_t bytes) { return relieve(bytes); });
}

ValuePool::~ValuePool() {
    store_.setPressureHandler(nullptr);
    std::list<Entry> gone;
    {
        std::lock_guard<std::mutex> l(mutex_);
        gone.swap(lru_);
        index_.clear();
    }
}

void ValuePool::put(const ValueKey& key, Rope value) {
    Rope old; // destroyed after the lock is released
    std::lock_guard<std::mutex> l(mutex_);
    auto it = index_.find(key);
    if (it != index_.end()) {
        old = std::move(it->second->value);
        it->second->value = std::move(value);
        lru_.splice(lru_.begin(), lru_, it->second);
        return;
    }
    lru_.push_front(Entry{key, std::move(value), 0, {}});
    index_[key] = lru_.begin();
}

bool ValuePool::get(const ValueKey& key, Rope& out) {
    std::lock_guard<std::mutex> l(mutex_);
    auto it = index_.find(key);
    if (it == index_.end()) return false;
    lru_.splice(lru_.begin(), lru_, it->second);
    out = it->second->value;
    return true;
}

bool ValuePool::contains(const ValueKey& key) {
    std::lock_guard<std::mutex> l(mutex_);
    return index_.count(key) != 0;
}

std::shared_ptr<FormatMemo> ValuePool::formats(const ValueKey& key) {
    std::lock_guard<std::mutex> l(mutex_);
    auto it = index_.find(key);
    if (it == index_.end()) return std::make_shared<FormatMemo>();
    auto& facts = it->second->formats;
    if (!facts) facts = std::make_shared<FormatMemo>();
    return facts;
}

void ValuePool::hold(const ValueKey& key) {
    std::lock_guard<std::mutex> l(mutex_);
    auto it = index_.find(key);
    if (it != index_.end()) it->second->holds++;
}

void ValuePool::release(const ValueKey& key) {
    std::lock_guard<std::mutex> l(mutex_);
    auto it = index_.find(key);
    if (it != index_.end() && it->second->holds > 0) it->second->holds--;
}

void ValuePool::erase(const ValueKey& key) {
    std::list<Entry> gone;
    std::lock_guard<std::mutex> l(mutex_);
    auto it = index_.find(key);
    if (it == index_.end()) return;
    gone.splice(gone.begin(), lru_, it->second);
    index_.erase(it);
}

size_t ValuePool::count() {
    std::lock_guard<std::mutex> l(mutex_);
    return lru_.size();
}

bool ValuePool::relieve(uint64_t bytes) {
    std::list<Entry> gone; // destroyed after the lock is released: their chunks free themselves
    {
        std::lock_guard<std::mutex> l(mutex_);
        // The least recently used first: from the back
        std::vector<std::list<Entry>::iterator> victims;
        uint64_t freed = 0;
        for (auto it = lru_.rbegin(); it != lru_.rend() && freed < bytes; ++it) {
            if (it->holds > 0) continue;
            freed += it->value.size();
            victims.push_back(std::prev(it.base()));
        }
        for (auto& v : victims) {
            index_.erase(v->key);
            gone.splice(gone.end(), lru_, v);
            dropped_++;
        }
    }
    return !gone.empty();
}

} // namespace bineye::bitsmixer

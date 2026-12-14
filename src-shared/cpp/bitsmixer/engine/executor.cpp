#include "executor.h"

#include <algorithm>

namespace bineye::bitsmixer {

namespace {
std::mutex g_hookMu;
std::function<void()> g_threadStart;
} // namespace

void setThreadStartHook(std::function<void()> hook) {
    std::lock_guard<std::mutex> l(g_hookMu);
    g_threadStart = std::move(hook);
}

ThreadPoolExecutor::ThreadPoolExecutor(size_t threads, size_t sliceChunks)
    : slice_(std::max<size_t>(sliceChunks, 1)) {
    if (threads == 0) threads = std::max<size_t>(2, std::thread::hardware_concurrency());
    std::function<void()> start;
    {
        std::lock_guard<std::mutex> l(g_hookMu);
        start = g_threadStart;
    }
    workers_.reserve(threads);
    for (size_t i = 0; i < threads; ++i) {
        workers_.emplace_back([this, start] {
            if (start) start();
            loop();
        });
    }
}

ThreadPoolExecutor::~ThreadPoolExecutor() {
    {
        std::lock_guard<std::mutex> l(mutex_);
        stop_ = true;
    }
    cv_.notify_all();
    for (auto& t : workers_) t.join();
}

void ThreadPoolExecutor::bind(WorkSource* source) {
    {
        std::lock_guard<std::mutex> l(mutex_);
        source_ = source;
        ++epoch_;
    }
    cv_.notify_all();
}

void ThreadPoolExecutor::unbind() {
    std::unique_lock<std::mutex> l(mutex_);
    source_ = nullptr;
    idle_.wait(l, [this] { return busy_ == 0; });
}

void ThreadPoolExecutor::wake() {
    {
        std::lock_guard<std::mutex> l(mutex_);
        ++epoch_;
    }
    cv_.notify_all();
}

void ThreadPoolExecutor::loop() {
    std::unique_lock<std::mutex> l(mutex_);
    for (;;) {
        if (stop_) return;
        if (!source_) {
            cv_.wait(l);
            continue;
        }
        WorkSource* source = source_;
        uint64_t seen = epoch_;
        ++busy_;
        l.unlock();
        size_t used = source->runSlice(slice_);
        l.lock();
        if (--busy_ == 0) idle_.notify_all();
        // Nothing ran and nothing new came meanwhile: sleep until wake()
        if (used == 0 && epoch_ == seen && !stop_)
            cv_.wait(l, [&] { return epoch_ != seen || stop_; });
    }
}

size_t SlicedExecutor::pump(size_t chunks) {
    size_t used = 0;
    while (source_ && used < chunks) {
        size_t n = source_->runSlice(std::min(slice_, chunks - used));
        if (n == 0) break;
        if (n == kLongSliceNext) return n;
        used += n;
    }
    return used;
}

} // namespace bineye::bitsmixer

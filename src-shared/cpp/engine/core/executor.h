#pragma once
// Who runs the evaluator's work (bitsmixer.md 14.5.3). The evaluator cuts its work into slices: a
// slice runs one job for up to N chunks (1 MiB each), then returns, so a higher-priority request
// or a cancel is taken up within a slice. The executor only decides which thread calls them:
//
// - ThreadPoolExecutor (native): worker threads that run slices while there are any;
// - SlicedExecutor (WebAssembly without threads; tested natively too): nothing runs until the
//   host calls pump() from its event loop, which runs slices up to a chunk budget and returns.
#include <atomic>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <mutex>
#include <thread>
#include <vector>

namespace bm {

// The evaluator, as an executor sees it
class WorkSource {
public:
    virtual ~WorkSource() = default;
    // Runs one slice of the most urgent job, up to maxChunks chunks; returns the chunks it used,
    // at least 1 if it ran anything, 0 if there was nothing to run
    virtual size_t runSlice(size_t maxChunks) = 0;
};

class Executor {
public:
    virtual ~Executor() = default;
    virtual void bind(WorkSource* source) = 0;
    // Waits for the slices in progress, and runs no more for this source
    virtual void unbind() = 0;
    // New work may be there
    virtual void wake() = 0;
    // True if slices run by themselves; false if the host pumps them
    virtual bool threaded() const = 0;
    // The chunks a slice may use
    virtual size_t sliceChunks() const = 0;
};

class ThreadPoolExecutor : public Executor {
public:
    // threads: 0 for the hardware's count (at least 2)
    explicit ThreadPoolExecutor(size_t threads = 0, size_t sliceChunks = 4);
    ~ThreadPoolExecutor() override;
    void bind(WorkSource* source) override;
    void unbind() override;
    void wake() override;
    bool threaded() const override { return true; }
    size_t sliceChunks() const override { return slice_; }
    size_t threads() const { return workers_.size(); }

private:
    void loop();
    std::mutex mutex_;
    std::condition_variable cv_, idle_;
    WorkSource* source_ = nullptr;
    uint64_t epoch_ = 0; // bumped by wake(): a worker sleeps only if nothing came since it looked
    size_t busy_ = 0;
    bool stop_ = false;
    size_t slice_;
    std::vector<std::thread> workers_;
};

class SlicedExecutor : public Executor {
public:
    explicit SlicedExecutor(size_t sliceChunks = 4) : slice_(sliceChunks) {}
    void bind(WorkSource* source) override { source_ = source; }
    void unbind() override { source_ = nullptr; }
    void wake() override {}
    bool threaded() const override { return false; }
    size_t sliceChunks() const override { return slice_; }
    // Runs slices until about `chunks` chunks are used or nothing is left; returns the chunks used
    // (0: nothing to run). The host calls it, then returns to its event loop.
    size_t pump(size_t chunks);

private:
    WorkSource* source_ = nullptr;
    size_t slice_;
};

} // namespace bm

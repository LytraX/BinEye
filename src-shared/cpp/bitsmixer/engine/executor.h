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
#include <functional>
#include <mutex>
#include <thread>
#include <vector>

namespace bineye::bitsmixer {

// What runSlice (and so pump) returns when the job's next slice is one long call that nothing can
// stop (Progress::announceLong): the host says what runs before it goes on
constexpr size_t kLongSliceNext = SIZE_MAX;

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
    // The bytes a slice counts as one of those chunks: 0 for a whole chunk. Smaller on the web,
    // where one thread does everything and a slice of a slow op (AES-CBC in WebAssembly) on a
    // whole chunk would hold a window request up too long (ENGINE.md, "Slices").
    virtual size_t pieceBytes() const { return 0; }
};

// Called first on every thread a ThreadPoolExecutor starts, before it runs anything. The host sets
// it, so the engine library stays free of what a host does per thread: the desktop's engine
// process gives each thread an alternate signal stack, so a stack overflow there still ends in its
// own crash handler (HOST.md). Set it before the first executor is made; empty: nothing.
void setThreadStartHook(std::function<void()> hook);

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
    explicit SlicedExecutor(size_t sliceChunks = 4, size_t pieceBytes = 0)
        : slice_(sliceChunks ? sliceChunks : 1), piece_(pieceBytes) {}
    void bind(WorkSource* source) override { source_ = source; }
    void unbind() override { source_ = nullptr; }
    void wake() override {}
    bool threaded() const override { return false; }
    size_t sliceChunks() const override { return slice_; }
    size_t pieceBytes() const override { return piece_; }
    // Runs slices until about `chunks` chunks are used or nothing is left; returns the chunks used
    // (0: nothing to run). The host calls it, then returns to its event loop.
    size_t pump(size_t chunks);

private:
    WorkSource* source_ = nullptr;
    size_t slice_;
    size_t piece_;
};

} // namespace bineye::bitsmixer

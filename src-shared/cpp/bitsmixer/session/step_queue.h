#pragma once
// Work of a session that takes time beside the evaluator's: done in order, a step at a time, so
// that a cancel is taken up within a step.
//
// Natively it runs on a thread of its own, and holds up neither the evaluator's threads nor the
// ones that answer the page. The thread ends when nothing is left: its stack counts against the
// engine's memory limit on Linux (session.cpp, `defaultThreads`). With a sliced executor the
// session's pump() runs step().
#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <thread>
#include <utility>

namespace bineye::bitsmixer {

// `Work` has `bool advance()`, its next step, true when it has ended, which never throws; and the
// atomic flags `cancelled`, which advance() heeds, and `finished`, which is set here
template <typename Work>
class StepQueue {
public:
    // `onFinished`: something ended, called from the working thread with nothing locked
    StepQueue(bool threaded, std::function<void()> onFinished)
        : threaded_(threaded), onFinished_(std::move(onFinished)) {}
    // What waits is dropped, what is under way ends at its step
    ~StepQueue() {
        {
            std::lock_guard<std::mutex> l(mu_);
            stop_ = true;
        }
        if (thread_.joinable()) thread_.join();
    }
    StepQueue(const StepQueue&) = delete;
    StepQueue& operator=(const StepQueue&) = delete;

    void add(std::shared_ptr<Work> work) {
        std::lock_guard<std::mutex> l(mu_);
        queue_.push_back(std::move(work));
        if (!threaded_ || running_) return;
        // One that ended had nothing left to do but return
        if (thread_.joinable()) thread_.join();
        running_ = true;
        try {
            thread_ = std::thread([this] { loop(); });
        } catch (...) {
            running_ = false;
            queue_.pop_back();
            throw;
        }
    }

    // One step of the first; false when there's none
    bool step() {
        std::shared_ptr<Work> work;
        {
            std::lock_guard<std::mutex> l(mu_);
            if (queue_.empty()) return false;
            work = queue_.front();
        }
        if (!work->advance()) return true;
        {
            std::lock_guard<std::mutex> l(mu_);
            queue_.pop_front();
            work->finished = true;
        }
        idle_.notify_all();
        onFinished_();
        return true;
    }

    // Cancels those that `isMeant` is true for
    template <typename Predicate>
    void cancel(const Predicate& isMeant) {
        std::lock_guard<std::mutex> l(mu_);
        cancelLocked(isMeant);
    }
    // And waits until none of them is there
    template <typename Predicate>
    void cancelAndWait(const Predicate& isMeant) {
        std::unique_lock<std::mutex> l(mu_);
        cancelLocked(isMeant);
        const auto free = [&] {
            return std::none_of(queue_.begin(), queue_.end(),
                                [&](const auto& work) { return isMeant(*work); });
        };
        if (threaded_) {
            idle_.wait(l, free);
            return;
        }
        while (!free()) {
            l.unlock();
            step();
            l.lock();
        }
    }

private:
    template <typename Predicate>
    void cancelLocked(const Predicate& isMeant) {
        for (auto& work : queue_)
            if (isMeant(*work)) work->cancelled = true;
    }

    void loop() {
        for (;;) {
            {
                std::lock_guard<std::mutex> l(mu_);
                if (stop_ || queue_.empty()) {
                    running_ = false;
                    return;
                }
            }
            step();
        }
    }

    const bool threaded_;
    const std::function<void()> onFinished_;
    std::mutex mu_;
    std::condition_variable idle_;
    std::deque<std::shared_ptr<Work>> queue_; // the first is the one under way
    bool running_ = false;                    // the thread is there and takes what's queued
    bool stop_ = false;
    std::thread thread_;
};

} // namespace bineye::bitsmixer

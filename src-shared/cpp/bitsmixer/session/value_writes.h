#pragma once
// Stretches of a node's output written into the files the user chose to save into (a session's
// `valueWrite`). A stretch comes here once its window is there, as a rope, so nothing is computed
// here; the writes go in order, a piece at a time, so a cancel is taken up within a piece.
//
// Natively they run on a thread of their own: a slow disk holds up neither the evaluator's threads
// nor the ones that answer the page. The thread ends when nothing is left to write: its stack
// counts against the engine's memory limit on Linux (session.cpp, `defaultThreads`). With a sliced
// executor the session's pump() runs step().
#include "core/rope.h"

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <exception>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace bineye::bitsmixer {

struct ValueWrite {
    std::string fileId;
    uint64_t at = 0;   // where in the file: at most its length
    bool last = false; // the file ends with this stretch: it's flushed
    std::atomic<bool> cancelled{false};

    // From add() to `finished`, the writer's
    std::shared_ptr<const FileSource> file; // let go of before `finished`
    Rope window;
    bool begun = false;
    uint64_t written = 0;
    std::exception_ptr failure;
    std::atomic<bool> finished{false};
};

class ValueWrites {
public:
    // `onFinished`: a write ended, called from the writing thread with nothing locked
    ValueWrites(bool threaded, std::function<void()> onFinished);
    ~ValueWrites(); // the queued writes are dropped, the one under way ends at its piece
    ValueWrites(const ValueWrites&) = delete;
    ValueWrites& operator=(const ValueWrites&) = delete;

    void add(std::shared_ptr<ValueWrite> write);
    // Cancels the writes into a file; when it returns, none has the file open
    void cancelFile(const std::string& fileId);
    // One piece of the first write; false when there's none
    bool step();

private:
    void loop();

    const bool threaded_;
    const std::function<void()> onFinished_;
    std::mutex mu_;
    std::condition_variable idle_;
    std::deque<std::shared_ptr<ValueWrite>> queue_; // the first is the one being written
    bool running_ = false;                          // the thread is there and takes what's queued
    bool stop_ = false;
    std::thread thread_;
    std::vector<uint8_t> buffer_; // short pieces of a rope, written together
};

} // namespace bineye::bitsmixer

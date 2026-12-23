#include "session/value_writes.h"

#include "engine/container.h"

#include <algorithm>

namespace bineye::bitsmixer {

namespace {

constexpr uint64_t kPiece = 1u << 20;
// A shorter run of the rope is copied together with the next ones, not written by itself
constexpr uint64_t kDirect = 64u << 10;

void writePiece(ValueWrite& w, std::vector<uint8_t>& buffer) {
    const plat::File& out = w.file->file();
    const uint64_t left = w.window.size() - w.written;
    const SpanPin span(w.window, w.written);
    const uint64_t skip = w.written - span.start();
    uint64_t n = std::min<uint64_t>(span.size() - skip, kPiece);
    const uint8_t* from = span.data() + skip;
    if (n < kDirect && n < left) {
        n = std::min(left, kPiece);
        buffer.resize(static_cast<size_t>(n));
        w.window.read(w.written, buffer.size(), buffer.data());
        from = buffer.data();
    }
    if (!plat::writeAt(out, w.at + w.written, from, static_cast<size_t>(n)))
        throw doc::ContainerError("ioError", "writing the file");
    w.written += n;
}

// The next piece of a write; true when it has ended
bool advance(ValueWrite& w, std::vector<uint8_t>& buffer) {
    if (w.cancelled) return true;
    try {
        const plat::File& out = w.file->file();
        if (!w.begun) {
            w.begun = true;
            const uint64_t length = plat::fileLength(out);
            if (w.at > length)
                throw doc::ContainerError("writeGap", "valueWrite past the file's end");
            // What an earlier try of this stretch wrote may be longer than what it holds now
            if (w.at < length && !plat::truncateFile(out, w.at))
                throw doc::ContainerError("ioError", "cutting the file");
        }
        if (w.written < w.window.size()) {
            writePiece(w, buffer);
            if (w.last || w.written < w.window.size()) return false;
        }
        if (w.last && !plat::flushFile(out))
            throw doc::ContainerError("ioError", "flushing the file");
    } catch (...) {
        w.failure = std::current_exception();
    }
    return true;
}

void letGo(ValueWrite& w) {
    w.file.reset();
    w.window = Rope();
}

} // namespace

ValueWrites::ValueWrites(bool threaded, std::function<void()> onFinished)
    : threaded_(threaded), onFinished_(std::move(onFinished)) {}

ValueWrites::~ValueWrites() {
    {
        std::lock_guard<std::mutex> l(mu_);
        stop_ = true;
    }
    if (thread_.joinable()) thread_.join();
}

void ValueWrites::add(std::shared_ptr<ValueWrite> write) {
    std::lock_guard<std::mutex> l(mu_);
    queue_.push_back(std::move(write));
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

void ValueWrites::loop() {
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

bool ValueWrites::step() {
    std::shared_ptr<ValueWrite> w;
    {
        std::lock_guard<std::mutex> l(mu_);
        if (queue_.empty()) return false;
        w = queue_.front();
    }
    if (!advance(*w, buffer_)) return true;
    letGo(*w);
    {
        std::lock_guard<std::mutex> l(mu_);
        queue_.pop_front();
        if (queue_.empty()) buffer_ = {};
        w->finished = true;
    }
    idle_.notify_all();
    onFinished_();
    return true;
}

void ValueWrites::cancelFile(const std::string& fileId) {
    std::unique_lock<std::mutex> l(mu_);
    for (auto& w : queue_)
        if (w->fileId == fileId) w->cancelled = true;
    const auto free = [&] {
        return std::none_of(queue_.begin(), queue_.end(),
                            [&](const auto& w) { return w->fileId == fileId; });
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

} // namespace bineye::bitsmixer

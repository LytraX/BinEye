#include "chunk_sink.h"

#include <algorithm>
#include <cstring>

namespace bineye {

ChunkSink::ChunkSink(Store& store, uint64_t budget) : store_(store), budget_(budget) {}

ChunkSink::ChunkSink(Store& store, uint64_t budget, size_t firstChunk)
    : store_(store), budget_(budget), firstChunk_(firstChunk) {}

void ChunkSink::checkBudget(uint64_t more) const {
    uint64_t own = written_ - shared_;
    if (more > budget_ - std::min(own, budget_)) {
        throw LimitError(engine_errors::limitOutput, {{"budget", byteCount(budget_)}});
    }
}

uint8_t* ChunkSink::space(size_t& avail) {
    checkBudget(1);
    if (writer_ && fill_ == cap_) sealCurrent();
    if (!writer_) {
        size_t chunk = store_.config().chunkSize;
        cap_ = firstChunk_ && firstChunk_ < chunk ? firstChunk_ : chunk;
        firstChunk_ = 0;
        writer_ = std::make_unique<ChunkWriter>(store_, cap_);
        fill_ = 0;
    }
    avail = cap_ - fill_;
    // Never offer more room than the budget allows
    uint64_t left = budget_ - (written_ - shared_);
    if (avail > left) avail = static_cast<size_t>(left);
    return writer_->data() + fill_;
}

void ChunkSink::commit(size_t n) {
    checkBudget(n);
    fill_ += n;
    written_ += n;
}

void ChunkSink::write(const uint8_t* p, size_t n) {
    // What fits goes in before the limit is reported: a cut output ends exactly at its budget
    uint64_t left = budget_ - std::min(written_ - shared_, budget_);
    bool over = n > left;
    if (over) n = static_cast<size_t>(left);
    while (n) {
        size_t avail;
        uint8_t* dst = space(avail);
        size_t take = std::min(avail, n);
        std::memcpy(dst, p, take);
        commit(take);
        p += take;
        n -= take;
    }
    if (over) checkBudget(1);
}

void ChunkSink::appendShared(const Rope& r) {
    sealCurrent();
    out_.append(r);
    written_ += r.size();
    shared_ += r.size();
}

void ChunkSink::sealCurrent() {
    if (!writer_) return;
    if (fill_) out_.append(writer_->seal(fill_).chunk());
    writer_.reset(); // an empty chunk is released unsealed
    fill_ = 0;
}

Rope ChunkSink::takeSealed() {
    Rope r = std::move(out_);
    out_ = Rope();
    return r;
}

Rope ChunkSink::finish() {
    sealCurrent();
    Rope r = std::move(out_);
    out_ = Rope();
    return r;
}

} // namespace bineye

#pragma once
// The only way an op writes output (bitsmixer.md 14.5.2). The sink cuts the output into chunks of
// the store's chunk size from its start, seals each one (the store hashes it), and enforces the
// output's budget (14.4): going past it is a LimitError, never a huge value.
#include "rope.h"

#include <cstdint>
#include <memory>

namespace bineye {

class ChunkSink {
public:
    // budget: the most bytes this output may hold; UINT64_MAX for none
    ChunkSink(Store& store, uint64_t budget = UINT64_MAX);
    // firstChunk: the first chunk's room, when it's less than the store's chunk size; the chunks
    // after it are whole. For many short values (an item's values in a chain's run per item), each
    // of which would otherwise reserve a whole chunk.
    ChunkSink(Store& store, uint64_t budget, size_t firstChunk);

    // Room to write into, in the current chunk (a new one when it's full); avail > 0. Write up to
    // avail bytes there, then commit(n).
    uint8_t* space(size_t& avail);
    void commit(size_t n);
    // Copies n bytes in
    void write(const uint8_t* p, size_t n);
    void put(uint8_t byte) { write(&byte, 1); }
    // Appends bytes that are in the store already (another value's chunks, a record's):
    // their pieces, not a copy. They take no memory of their own, so they don't count against the
    // budget; the chunk being written is sealed first.
    void appendShared(const Rope& r);

    uint64_t written() const { return written_; }
    uint64_t budget() const { return budget_; }
    // The bytes written of its own (not appendShared's), which the budget counts
    uint64_t ownBytes() const { return written_ - shared_; }
    // Seals the last chunk and hands the output over; the sink is empty afterwards
    Rope finish();

    // For the evaluator's fused runs (evaluator.h): the pieces sealed since the last take, handed
    // over (the next node in the chain reads them, and the cache keeps them); and a seal of the
    // chunk being written, short, so a preview's prefix is out before the chunk is full
    Rope takeSealed();
    void flush() { sealCurrent(); }
    uint64_t sealedBytes() const { return written_ - fill_; }
    // A new budget (a fused run learns its input's real size at its end)
    void setBudget(uint64_t budget) { budget_ = budget; }

    // A whole output may also count shared bytes. A discarded output keeps its byte offsets
    // while the same op finishes writing its other outputs.
    void setWholeBudget(uint64_t budget, bool discard) {
        wholeBudget_ = budget;
        discardOverBudget_ = discard;
    }
    bool wholeBudgetExceeded() const { return wholeExceeded_; }

private:
    void sealCurrent();
    bool checkWholeBudget(uint64_t more);
    uint64_t roomLeft() const;
    void checkBudget(uint64_t more) const;

    Store& store_;
    uint64_t budget_;
    uint64_t wholeBudget_ = UINT64_MAX;
    bool discardOverBudget_ = false;
    bool wholeExceeded_ = false;
    std::unique_ptr<ChunkWriter> writer_;
    size_t fill_ = 0;
    size_t cap_ = 0;        // the chunk being written's room
    size_t firstChunk_ = 0; // the first chunk's room (0: a whole chunk)
    uint64_t written_ = 0;
    uint64_t shared_ = 0; // of written_, the bytes appendShared added
    Rope out_;
};

// Bytes one at a time straight into a sink's chunks: what an encoder writes. Holds no bytes of its
// own; flush() commits what's written so far (an op flushes at the end of each piece). It doesn't
// flush in its destructor, since a commit can throw (the budget).
class SinkWriter {
public:
    explicit SinkWriter(ChunkSink& sink) : sink_(sink) {}
    SinkWriter(const SinkWriter&) = delete;
    SinkWriter& operator=(const SinkWriter&) = delete;

    void put(uint8_t b) {
        if (!room_) refill();
        *dst_++ = b;
        --room_;
        ++pending_;
    }
    void write(const uint8_t* p, size_t n) {
        while (n) {
            if (!room_) refill();
            size_t take = n < room_ ? n : room_;
            for (size_t i = 0; i < take; ++i) dst_[i] = p[i];
            dst_ += take;
            room_ -= take;
            pending_ += take;
            p += take;
            n -= take;
        }
    }
    void flush() {
        if (pending_) sink_.commit(pending_);
        pending_ = 0;
        room_ = 0;
    }

private:
    void refill() {
        flush();
        dst_ = sink_.space(room_);
    }
    ChunkSink& sink_;
    uint8_t* dst_ = nullptr;
    size_t room_ = 0, pending_ = 0;
};

} // namespace bineye

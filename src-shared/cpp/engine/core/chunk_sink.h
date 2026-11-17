#pragma once
// The only way an op writes output (bitsmixer.md 14.5.2). The sink cuts the output into chunks of
// the store's chunk size from its start, seals each one (the store hashes it), and enforces the
// output's budget (14.4): going past it is a LimitError, never a huge value.
#include "rope.h"

#include <cstdint>
#include <memory>

namespace bm {

class ChunkSink {
public:
    // budget: the most bytes this output may hold; UINT64_MAX for none
    ChunkSink(Store& store, uint64_t budget = UINT64_MAX);

    // Room to write into, in the current chunk (a new one when it's full); avail > 0. Write up to
    // avail bytes there, then commit(n).
    uint8_t* space(size_t& avail);
    void commit(size_t n);
    // Copies n bytes in
    void write(const uint8_t* p, size_t n);
    void put(uint8_t byte) { write(&byte, 1); }

    uint64_t written() const { return written_; }
    uint64_t budget() const { return budget_; }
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

private:
    void sealCurrent();
    void checkBudget(uint64_t more) const;

    Store& store_;
    uint64_t budget_;
    std::unique_ptr<ChunkWriter> writer_;
    size_t fill_ = 0;
    uint64_t written_ = 0;
    Rope out_;
};

} // namespace bm

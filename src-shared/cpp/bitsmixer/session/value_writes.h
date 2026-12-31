#pragma once
// Stretches of a node's output written into the files the user chose to save into (a session's
// `valueWrite`). A stretch comes here once its window is there, as a rope, so nothing is computed
// here; the writes go in order, a piece at a time.
#include "core/rope.h"
#include "session/step_queue.h"

#include <atomic>
#include <cstdint>
#include <exception>
#include <memory>
#include <string>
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
    std::vector<uint8_t> buffer; // short pieces of the rope, written together
    std::exception_ptr failure;
    std::atomic<bool> finished{false};

    // The next piece; true when it has ended
    bool advance();
};

using ValueWrites = StepQueue<ValueWrite>;

} // namespace bineye::bitsmixer

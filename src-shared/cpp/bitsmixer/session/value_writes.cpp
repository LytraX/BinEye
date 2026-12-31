#include "session/value_writes.h"

#include "engine/container.h"

#include <algorithm>

namespace bineye::bitsmixer {

namespace {

constexpr uint64_t kPiece = 1u << 20;
// A shorter run of the rope is copied together with the next ones, not written by itself
constexpr uint64_t kDirect = 64u << 10;

void writePiece(ValueWrite& w) {
    std::vector<uint8_t>& buffer = w.buffer;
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
        throw doc::writeError("writing the file");
    w.written += n;
}

// The next piece of a write; true when it has ended
bool writeNext(ValueWrite& w) {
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
                throw doc::writeError("cutting the file");
        }
        if (w.written < w.window.size()) {
            writePiece(w);
            if (w.last || w.written < w.window.size()) return false;
        }
        if (w.last && !plat::flushFile(out)) throw doc::writeError("flushing the file");
    } catch (...) {
        w.failure = std::current_exception();
    }
    return true;
}

void letGo(ValueWrite& w) {
    w.file.reset();
    w.window = Rope();
    w.buffer = {};
}

} // namespace

bool ValueWrite::advance() {
    if (!writeNext(*this)) return false;
    letGo(*this);
    return true;
}

} // namespace bineye::bitsmixer

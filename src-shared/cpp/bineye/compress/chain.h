#pragma once
// The decoders' shared part (codec.h's rules): where a stream starts and ends, what may come
// between and after them, the offsets, and the failures' words. Each library's decoder gives one
// stream (run) and its format's header (magic); this class does the rest.
#include "compress/codec.h"

#include <cstring>

namespace bineye::compress {

class ChainDecoder : public Decoder {
public:
    explicit ChainDecoder(Format f) : fmt_(f) {}

    Step decode(const uint8_t* in, size_t n, uint8_t* out, size_t room) override;
    bool pending() const override { return pending_; }
    void finish() override;

protected:
    // A fresh stream's state (the first, or the next of a chain)
    virtual void startStream() = 0;
    // One stream: takes input, writes output, and says when the stream has ended (its last byte
    // taken and its output all written). Throws through fail(); `abs` is the input's offset
    virtual Step run(const uint8_t* in, size_t n, uint8_t* out, size_t room, bool& ended) = 0;
    // The bytes that start a stream (0: no header to check, raw deflate)
    virtual size_t magicLen() const = 0;
    // Whether p[0..n) (n <= magicLen) can start a stream: a prefix of the header so far
    virtual bool magicMatch(const uint8_t* p, size_t n) const = 0;
    // Another stream may follow (gzip, bzip2, xz, zstd)
    virtual bool concatenated() const = 0;
    // Zero bytes between streams, in fours (xz's stream padding)
    virtual bool padded() const { return false; }

    // The offset in the input where the current stream started
    uint64_t streamStart() const { return streamStart_; }
    [[noreturn]] void fail(Failure f);
    [[noreturn]] void damaged(uint64_t offset) {
        Failure f;
        f.why = Failure::Why::Damaged;
        f.offset = offset;
        fail(std::move(f));
    }
    [[noreturn]] void badCheck(uint64_t offset, const char* check) {
        Failure f;
        f.why = Failure::Why::BadCheck;
        f.offset = offset;
        f.check = check;
        fail(std::move(f));
    }
    // A failure the header decides, from the library (the .lzma header's own check)
    [[noreturn]] void notFormat() {
        Failure f;
        f.why = Failure::Why::NotFormat;
        fail(std::move(f));
    }

    Format fmt_;

private:
    enum class State : uint8_t { Start, Stream, Between, Trailing, Deferred, Failed };
    void accept(const uint8_t* p, size_t n); // the first bytes, for a failure's words
    Failure finalize(Failure f) const;
    [[noreturn]] void raise(Failure f);
    void beginStream(uint64_t at);

    State st_ = State::Start;
    bool firstStream_ = true;
    bool pending_ = false;
    bool ended_ = false;        // finish() was called
    uint64_t taken_ = 0;        // input bytes taken from the callers
    uint64_t streamStart_ = 0;  // the current stream's first byte
    std::vector<uint8_t> held_; // a header being decided, not yet given to the library
    size_t heldAt_ = 0;         // how much of held_ the library has taken
    uint64_t heldStart_ = 0;    // held_[0]'s offset
    uint64_t padStart_ = 0, padCount_ = 0;
    uint64_t trailStart_ = 0, trailCount_ = 0;
    uint8_t first_[8] = {}; // the input's first bytes
    size_t firstLen_ = 0;
    Failure deferred_; // a failure in the first bytes, waiting for them all
};

} // namespace bineye::compress

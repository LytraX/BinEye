#pragma once
// Parse media's RIFF and IFF chunk reader (task 157; Microsoft's "Multimedia Programming Interface
// and Data Specifications 1.0", 1991-08, for RIFF, and EA IFF 85 as AIFF uses it): its own
// module, for WAV and RF64 now, WebP since this task, AVI in the video task. A chunk: its 4-byte
// id, its 32-bit size (little-endian in RIFF, big-endian in IFF), its data, and a pad byte when
// the size is odd. A LIST (IFF's FORM) has its 4-byte type first, then chunks. RF64 and BW64
// (EBU Tech 3306) give a size of 0xFFFFFFFF and the real one in ds64: the caller passes it.
#include "media/internal.h"

#include <cstdint>
#include <string>

namespace bineye::media::riff {

struct Chunk {
    uint64_t offset = 0; // its first byte (the id's)
    uint64_t size = 0;   // its data's size, as stated (or ds64's)
    uint8_t id[4] = {};
    std::string name; // its id as text, or its hex
    bool cut = false; // its data runs past the limit (size is still the stated one)
    uint64_t data() const { return offset + 8; }
    // Where the next chunk starts: after the data and its pad byte
    uint64_t next() const { return offset + 8 + size + (size & 1); }
    // Its bytes in [offset, limit): the header and the data, cut to the limit
    uint64_t span(uint64_t limit) const {
        uint64_t e = offset + 8 + size;
        return (cut || e > limit ? limit : e) - offset;
    }
    bool is(const char* t) const { return std::memcmp(id, t, 4) == 0; }
};

// The chunk at `at` inside [at, limit): false when not even its 8-byte header is there. `big`:
// IFF's big-endian size
bool readChunk(Bytes& in, uint64_t at, uint64_t limit, bool big, Chunk& c);

} // namespace bineye::media::riff

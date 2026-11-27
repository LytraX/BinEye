#pragma once
// Parse media's ISO base media file format box reader (task 145; ISO/IEC 14496-12, section 4.2):
// its own module, for HEIC and AVIF now and for M4A, MP4 and MOV later (the audio and video
// tasks). A box's header: a 32-bit size, its type; a size of 1 is a 64-bit size after the type, a
// size of 0 runs to the end of what holds it; a `uuid` box has its 16-byte extended type after.
// A full box has a version and 24 bits of flags first. Every size is checked against what holds
// the box before anything in it is read, and the nesting against kMaxBoxDepth.
#include "media/internal.h"

#include <cstdint>
#include <string>

namespace bineye::media::isobmff {

struct Box {
    uint64_t offset = 0; // its first byte
    uint64_t size = 0;   // its whole size, its header included
    uint64_t header = 0; // its header's bytes (8, 16 with a 64-bit size, 16 more for uuid)
    uint8_t type[4] = {};
    std::string name; // its type as text ("ftyp"), or its hex when not printable
    bool uuid = false;
    uint8_t extended[16] = {};
    bool toEnd = false; // its size field was 0
    uint64_t data() const { return offset + header; }
    uint64_t dataSize() const { return size - header; }
    uint64_t end() const { return offset + size; }
    bool is(const char* t) const { return std::memcmp(type, t, 4) == 0; }
};

enum class Read : uint8_t {
    Ok,
    Cut,     // its header, or the box, runs past `limit`: `b` has what was read, size cut to it
    BadSize, // a size smaller than its header
};

// Reads the box at `at`, inside [.., limit)
Read readBox(Bytes& in, uint64_t at, uint64_t limit, Box& b);
// A full box's version and flags (the first 4 bytes of its data); false when it's too short
bool fullBox(Bytes& in, const Box& b, uint8_t& version, uint32_t& flags);
// Words for a box that can't be read, for a warning
std::string why(Read r, const Box& b, uint64_t limit);

// The boxes whose content is boxes, and the bytes before their first child (a full box's 4, a
// count's): 14496-12's containers and HEIF's (ISO/IEC 23008-12)
bool container(const Box& b, uint64_t& skip);

// The structure: every box from `start` to `end`, nested where the format nests, as Ctx's nodes.
// `depth` is the nesting so far
void structure(Ctx& c, uint64_t start, uint64_t end, int depth);

} // namespace bineye::media::isobmff

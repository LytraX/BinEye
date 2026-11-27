// Parse media's RIFF and IFF chunk reader (task 157): riff.h says the rules.
#include "media/riff.h"

namespace bineye::media::riff {

bool readChunk(Bytes& in, uint64_t at, uint64_t limit, bool big, Chunk& c) {
    c = Chunk{};
    c.offset = at;
    uint8_t h[8];
    if (at > limit || limit - at < 8 || !in.read(at, 8, h)) return false;
    std::memcpy(c.id, h, 4);
    c.name = fourcc(h);
    c.size = big ? be32(h + 4) : le32(h + 4);
    c.cut = c.size > limit - at - 8;
    return true;
}

} // namespace bineye::media::riff

#pragma once
// Parse media's moov reader (task 157; ISO/IEC 14496-12, 2022, its movie and track boxes, and
// 14496-14's esds): its own module on isobmff.h's box reader, for M4A now and for MP4, MOV and
// fragments in the video task (158). It reads moov's mvhd, every trak (tkhd, mdia's mdhd with its
// language, hdlr, minf/stbl/stsd's sample entries), and udta's or moov's meta/ilst (iTunes' items)
// and chpl. A track whose handler isn't 'soun' is listed with its sample entry's FourCC only; the
// video task reads the rest. mdat is never read.
#include "media/internal.h"
#include "media/isobmff.h"

#include <cstdint>
#include <string>

namespace bineye::media::mp4 {

// What moov says, for the caller (the record's own parts are written as it's read)
struct Movie {
    bool audioOnly = true; // every track's handler is 'soun'
    bool video = false;    // a track's handler is 'vide'
    uint64_t tracks = 0;
};

// Reads moov `b` into the record: details' mvhd and tracks, streams, tags.itunes, pictures,
// chapters, the duration (mvhd's, else the first audio track's mdhd)
Movie readMoov(Ctx& c, const isobmff::Box& b);

// The names of the sample entries' FourCCs this reader knows, or nullptr
const char* codecName(const std::string& fourcc);

} // namespace bineye::media::mp4

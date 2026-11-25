#pragma once
// The archives (task 141; ENGINE.md, "Archives"): ZIP (APPNOTE 6.3.10) and tar (POSIX.1-2017's
// ustar and pax, and GNU's long names), read as an index of entries. Nothing is ever written to a
// disk: a name is only a name, and `../` means nothing here.
//
// The rules both formats keep:
// - No guessing: the format asked for is the one read. Bytes that aren't it fail, and say what
//   they are when a header proves it (compress::identify, and tar's "ustar" at 257).
// - No recovery: ZIP is read from its central directory, found from the end record, as unzip
//   reads it; with no end record it fails (scanning for local headers would be recovery). tar is
//   read header by header, each one's checksum checked.
// - Every failure names its offset in the archive.
//
// A Reader gives the entries one at a time (next()), in the archive's order, so an op reads a
// large index in steps. A ZIP entry's data starts after its local header, which locate() reads;
// a tar entry's is known from its header.
#include "core/rope.h"

#include <cstdint>
#include <exception>
#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace bineye::compress::archive {

enum class Format : uint8_t { Zip, Tar };

enum class Kind : uint8_t {
    File,
    Folder,
    Link,    // a symbolic or a hard link (tar), a symbolic link (ZIP, Unix's mode): `target`
    Special, // tar's character and block devices and FIFOs: no data
};

// ZIP's compression methods read here (APPNOTE 4.4.5); any other is listed by its number
enum Method : uint16_t {
    kStored = 0,
    kDeflate = 8,
    kBzip2 = 12,
    kLzma = 14,
    kZstd = 93,
    kXz = 95,
};

// A method's word in the listing ("stored", "deflate"), or nullptr for one not read here
const char* methodWord(uint16_t method);
// APPNOTE's name for a method not read here ("Deflate64", "PPMd"), or nullptr when it has none
const char* methodName(uint16_t method);

struct Entry {
    std::string name; // the full path, as stored, in UTF-8
    Kind kind = Kind::File;
    bool hasTarget = false;
    std::string target; // a link's
    uint64_t size = 0;
    uint64_t compressedSize = 0; // ZIP
    uint16_t method = kStored;   // ZIP's number; tar's entries are all stored
    bool sparse = false;         // tar: GNU's sparse file ('S'), not read here
    // ISO 8601: "2024-05-06T07:08:09Z" in UTC (ZIP's extended timestamp, tar's), or a DOS time
    // as stored, local time with no zone ("2024-05-06T07:08:08")
    std::string modified;
    bool utc = false;
    uint32_t crc32 = 0; // ZIP
    bool encrypted = false;
    uint16_t flags = 0;  // ZIP's general purpose bits
    uint64_t header = 0; // the local header (ZIP) or the header block (tar)
    // The entry's data in the archive, [dataStart, dataEnd): known for tar, and for ZIP once
    // located (Reader::locate)
    bool located = false;
    uint64_t dataStart = 0, dataEnd = 0;
    // ZIP's LZMA: the end of stream marker is there (bit 1)
    bool eos() const { return (flags & 2) != 0; }
};

// What's wrong, by its name in the ops' texts.en.json (archive_glue.inc maps each)
enum class Why : uint8_t {
    Empty,        // no byte at all
    NotFormat,    // `head`; `other` when a header proves another format
    NoEnd,        // ZIP: starts as one, no end record in its last 65,557 bytes
    MultiDisk,    // ZIP: a disk number other than 0 (a split archive)
    CdOutside,    // ZIP: the central directory at `offset`, `size` long, past `end`
    CdShifted,    // ZIP: the central directory is `shift` bytes later than the end record says
    CdHeader,     // ZIP: no central directory header at `offset`
    CdCount,      // ZIP: `found` entries, the end record says `said`
    Zip64,        // ZIP: a ZIP64 record or field at `offset` that isn't one, or is cut
    ExtraField,   // ZIP: the extra field at `offset` runs past its length
    LocalHeader,  // ZIP: no local header at `offset` for `name`
    DataOutside,  // `name`'s data, to `end`, past the archive's `size`
    NameNotUtf8,  // a name (or a link's target) at `offset` that isn't UTF-8
    TarChecksum,  // tar: the header at `offset`: its checksum doesn't match
    TarNumber,    // tar: the header at `offset`: its `field` isn't a number
    TarPax,       // tar: the pax header at `offset` has a record that isn't one
    TarLong,      // tar: the pax or GNU long-name header at `offset` is past `limit` bytes
    TarTruncated, // tar: the archive ends inside the entry or header at `offset`
    TarLoneZero,  // tar: a zero block at `offset` with a header after it
    LimitEntries, // more than `limit` entries
};

struct Failure {
    Why why = Why::NotFormat;
    std::vector<std::pair<std::string, std::string>> values;
};

struct ArchiveError : std::exception {
    explicit ArchiveError(Failure f) : failure(std::move(f)) {}
    const char* what() const noexcept override { return "archive"; }
    Failure failure;
};

class Reader {
public:
    virtual ~Reader() = default;
    // The next entry, in the archive's order; false at the end. Throws ArchiveError
    virtual bool next(Entry& e) = 0;
    // Reads a ZIP entry's local header for where its data starts, and checks the data is inside
    // the archive; a tar entry is located already. Throws ArchiveError
    virtual void locate(Entry& e) = 0;
    // Roughly the bytes read so far, for a step's budget and the progress
    virtual uint64_t position() const = 0;
};

// `maxEntries`: more is LimitEntries
std::unique_ptr<Reader> openReader(Format f, const Rope& archive, uint64_t maxEntries);

// ISO 8601 for seconds since 1970 in UTC, with `fraction` digits after the point when given
std::string isoUtc(int64_t seconds, const std::string& fraction = {});

// A name's bytes in IBM 437 (APPNOTE's appendix D), as UTF-8
std::string fromIbm437(const uint8_t* p, size_t n);

} // namespace bineye::compress::archive

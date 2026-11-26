#pragma once
// The archives (task 141; ENGINE.md, "Archives"): ZIP (APPNOTE 6.3.10) and tar (POSIX.1-2017's
// ustar and pax, and GNU's long names), read as an index of entries; and (task 147, ENGINE.md, "7z
// and RAR") 7z (7zFormat.txt), RAR5 (RARLAB's technote) and RAR 1.5 to 4.x, whose indexes are read
// here too and whose data libarchive's readers decode (compress/libarchive_data.h). Nothing is ever
// written to a disk: a name is only a name, and `../` means nothing here.
//
// The rules both formats keep:
// - No guessing: the format asked for is the one read. Bytes that aren't it fail, and say what
//   they are when a header proves it (compress::identify; a tar's first header, its magic and
//   checksum; a ZIP's end record; 7z's and RAR's signatures at 0).
// - Detect (task 141 fix 1) reads fixed signatures only: a tar's first header (ustar's or GNU's
//   magic at 257, its checksum holding) and a ZIP's end record, found as the ZIP reader finds it.
//   Both is an error asking to choose; neither says what the start is, and that an old tar (before
//   ustar) has no signature. 7z's and RAR's signatures count at offset 0 only: a self-extracting
//   archive (its signature further in) isn't searched for.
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

enum class Format : uint8_t { Zip, Tar, SevenZip, Rar };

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

// An entry's encryption (task 141 fix 1): ZIP's traditional one (APPNOTE 6.1), WinZip's AES
// (AE-1, AE-2), or PKWARE's strong encryption (bit 6 or the 0x0017 field), which isn't read here
enum class Encryption : uint8_t { None, ZipCrypto, Aes128, Aes192, Aes256, Strong };
// The listing's word: none, zipcrypto, aes-128, aes-192, aes-256, strong
const char* encryptionWord(Encryption e);

constexpr uint16_t kAes = 99; // WinZip AES's method number; the entry's own is in its extra field

struct Entry {
    std::string name; // the full path, as stored, in UTF-8
    // A name that can't be read (task 147 fix 1): its reason, "notUtf8" (said to be UTF-8, isn't),
    // "notUtf16" (7z's and RAR 3's UTF-16 with a lone surrogate) or "codePage" (RAR4: past ASCII
    // with no Unicode form). `name` then holds its stored bytes, listed as nameHex; nothing is
    // guessed or replaced
    const char* nameError = nullptr;
    Kind kind = Kind::File;
    bool hasTarget = false;
    std::string target;                // a link's
    const char* targetError = nullptr; // a target that can't be read, as nameError (tar, RAR5)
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
    Encryption encryption = Encryption::None;
    uint8_t aeVersion = 0; // WinZip AES: 1 (AE-1: the CRC-32 kept) or 2 (AE-2: no CRC-32)
    uint16_t dosTime = 0;  // ZIP: ZipCrypto's check byte with bit 3 is its high byte
    uint16_t flags = 0;    // ZIP's general purpose bits
    uint64_t header = 0;   // the local header (ZIP) or the header block (tar)
    // The entry's data in the archive, [dataStart, dataEnd): known for tar, and for ZIP once
    // located (Reader::locate)
    bool located = false;
    uint64_t dataStart = 0, dataEnd = 0;
    // ZIP's LZMA: the end of stream marker is there (bit 1)
    bool eos() const { return (flags & 2) != 0; }

    // 7z and RAR (task 147)
    std::string
        methodText;      // the method in words ("lzma2", "bcj lzma2", "normal"): `method` is ZIP's
    std::string version; // RAR: the version its data needs ("2.9", "5.0", "7.0")
    bool hasCrc = true;  // 7z's and RAR5's CRC-32 may be absent
    bool solid = false;  // in a solid block: reading it decodes the block from its start
    bool anti = false;   // 7z: an anti-item (an update's deletion of `name`)
    // [dataStart, dataEnd) are this entry's own bytes in the archive, as stored (compressed or not;
    // 7z: a block of this entry alone, in one packed stream). Otherwise the listing has no start
    // and end, and the row marks [markStart, markEnd): its block, or nothing
    bool range = true;
    uint64_t markStart = 0, markEnd = 0;
    // [dataStart, dataEnd) are the entry's bytes as they are (7z's copy, RAR's stored, not
    // encrypted): Extract file gives that range of the archive
    bool plain = false;
    uint64_t ordinal = 0; // its place among the entries, from 0: libarchive's order too
    // The block its data is decoded in (7z's folder; RAR's run of solid entries, by its first
    // entry's ordinal): a solid entry needs its block's earlier entries decoded first. UINT64_MAX
    // for an entry without data
    uint64_t block = UINT64_MAX;
    // The memory its decoder says it needs (LZMA's dictionary, PPMd's model, RAR's window), checked
    // before libarchive allocates it; 0 when there's none to speak of
    uint64_t memoryNeed = 0;
    // Encrypted with a scheme libarchive doesn't decrypt: its words ("7zAES", "RAR5 AES-256")
    std::string encryptionText;
    // 7z (task 147 fix 1): a folder of 7zAES under a chain of one-in, one-out coders, which the
    // engine decodes itself (compress/sevenzip_folder.h); null for any other folder
    struct SevenZipChain {
        uint64_t packStart = 0, packSize = 0; // its one packed stream in the archive
        std::vector<uint8_t> aesProps;        // 7zAES's properties
        uint64_t aesOut = 0; // the bytes 7zAES gives: the packed stream, its padding cut
        // The coders after 7zAES, the folder's output side first ("bcj lzma2": BCJ, then LZMA2):
        // each one's ID and properties
        std::vector<std::pair<uint64_t, std::vector<uint8_t>>> coders;
        uint64_t offset = 0; // the entry's first byte in the folder's output
    };
    std::shared_ptr<const SevenZipChain> sevenZip;
};

// What's known of the archive itself (task 147): List archive's Archive output. Only the members a
// format has are given
struct ArchiveInfo {
    std::string format;  // "ZIP", "tar", "7z", "RAR4", "RAR5"
    std::string version; // 7z's "0.4", RAR4's main header's or RAR5's archive version
    bool hasSolid = false, solid = false;
    bool hasLocked = false, locked = false;
    bool hasRecovery = false, recovery = false;
    bool headersEncrypted = false;
    bool hasComment = false;  // the format can have one
    bool comment = false;     // it has one
    bool commentRead = false; // and it's in commentText (stored, its encoding known)
    std::string commentText;  // UTF-8
    std::string commentWhy;   // why it isn't read: "compressed", ...
};

// What's wrong, by its name in the ops' texts.en.json (archive_glue.inc maps each)
enum class Why : uint8_t {
    Empty,        // no byte at all
    NotFormat,    // `head`; `other` when a header proves another format
    NotFormatTar, // ZIP asked for: a tar's first header is there (`kind`: ustar, GNU)
    NotFormatZip, // tar asked for: a ZIP's end record is there (`offset`)
    DetectBoth,   // Detect: both signatures (`offset`, the end record's; `kind`, the tar's)
    DetectNone,   // Detect: neither (`head`; `other` when a header proves another format)
    DetectTwo,   // Detect: a 7z's or RAR's signature (`one`) and a tar's or ZIP's (`two`), task 147
    NoEnd,       // ZIP: starts as one, no end record in its last 65,557 bytes
    MultiDisk,   // ZIP: a disk number other than 0 (a split archive)
    CdOutside,   // ZIP: the central directory at `offset`, `size` long, past `end`
    CdShifted,   // ZIP: the central directory is `shift` bytes later than the end record says
    CdHeader,    // ZIP: no central directory header at `offset`
    CdCount,     // ZIP: `found` entries, the end record says `said`
    Zip64,       // ZIP: a ZIP64 record or field at `offset` that isn't one, or is cut
    ExtraField,  // ZIP: the extra field at `offset` runs past its length
    LocalHeader, // ZIP: no local header at `offset` for `name`
    DataOutside, // `name`'s data, to `end`, past the archive's `size`
    PaxNotUtf8,  // tar: a pax record at `offset` (not a path or a link's) whose value isn't UTF-8
    TarChecksum, // tar: the header at `offset`: its checksum doesn't match
    TarNumber,   // tar: the header at `offset`: its `field` isn't a number
    TarPax,      // tar: the pax header at `offset` has a record that isn't one
    TarLong,     // tar: the pax or GNU long-name header at `offset` is past `limit` bytes
    TarTruncated, // tar: the archive ends inside the entry or header at `offset`
    TarLoneZero,  // tar: a zero block at `offset` with a header after it
    LimitEntries, // more than `limit` entries
    AesField,     // ZIP: method 99 without a WinZip AES extra field (0x9901) that is one, `offset`
    EncryptedCd,  // ZIP: the central directory is encrypted (bit 13 on the local header at 0)
    // 7z (task 147)
    SzVersion,        // `major`.`minor`: a version of the format not read here
    SzStartCrc,       // the start header's CRC-32 doesn't match (`crc`, `expected`)
    SzHeaderOutside,  // the header at `offset`, `size` long, past the archive's `end`
    SzHeaderCrc,      // the header at `offset`: its CRC-32 doesn't match
    SzHeader,         // the header at `offset` (in the archive) isn't one, or is cut: `what`
    SzPacked,         // the header, unpacked from `offset`: at its byte `at` it isn't one: `what`
    SzHeaderMethod,   // the header is packed with `method`, not read here
    SzHeaderPassword, // the header is encrypted (7zAES): no password
    SzHeaderWrongPassword, // the header is encrypted: the password doesn't unpack it
    SzHeaderKey,           // the header's 7zAES can't be used: `why` (rounds, properties, password)
    SzHeaderLarge,         // the header unpacks to `size` bytes, past the `limit`
    SzHeaderDamaged,       // the header's packed data at `offset` doesn't unpack (`method`)
    SzPackOutside,         // a packed stream at `offset`, `size` long, past the data's `end`
    // RAR (task 147)
    RarOld,              // RAR 1.4's signature ("RE~^"): not read here
    RarHeaderCrc,        // the header at `offset`: its CRC doesn't match
    RarTruncated,        // the archive ends inside the header or data at `offset`
    RarHeader,           // the header at `offset` isn't one: `what`
    RarVolume,           // volume `number` of a set (`first`: the first one)
    RarHeadersEncrypted, // its headers are encrypted: not even listed without the password
    RarNoEnd,            // no end of archive header after the last entry (`offset`): cut short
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
    // What's known of the archive itself; complete once next() has said false
    virtual const ArchiveInfo& info() const = 0;
};

// A password, and the decryption the ops give with it (task 147): 7zAES (compress/sevenzip_aes.h,
// on OpenSSL, which the ops link and bineye_shared doesn't). It decrypts `data` in place
struct Secret {
    std::vector<uint8_t> password;
    int (*sevenZip)(const std::vector<uint8_t>& password, const std::vector<uint8_t>& props,
                    std::vector<uint8_t>& data) = nullptr; // a SevenZipKey
};

// `maxEntries`: more is LimitEntries. `secret`: for a 7z whose header is encrypted (task 147),
// else unused
std::unique_ptr<Reader> openReader(Format f, const Rope& archive, uint64_t maxEntries,
                                   const Secret* secret = nullptr);

// What Detect found: the format and, for a tar, its header's kind ("ustar", "GNU"). It reads the
// first 512 bytes and the last 65,557 at most. Throws ArchiveError (Empty, DetectBoth,
// DetectNone; NoEnd for a ZIP's local header at 0 with no end record, the ZIP reader's words)
struct Detected {
    Format format = Format::Zip;
    const char* kind = ""; // a tar's ("ustar", "GNU"); a RAR's ("RAR4", "RAR5")
};

// The signatures at 0 (task 147): 7z's 37 7A BC AF 27 1C; RAR 1.5 to 4.x's 52 61 72 21 1A 07 00,
// RAR5's 52 61 72 21 1A 07 01 00. "RAR4", "RAR5" or nullptr
bool sevenZipSignature(const Rope& archive);
const char* rarSignature(const Rope& archive);
Detected detect(const Rope& archive);

// ISO 8601 for seconds since 1970 in UTC, with `fraction` digits after the point when given
std::string isoUtc(int64_t seconds, const std::string& fraction = {});

// A name's bytes in IBM 437 (APPNOTE's appendix D), as UTF-8
std::string fromIbm437(const uint8_t* p, size_t n);

} // namespace bineye::compress::archive

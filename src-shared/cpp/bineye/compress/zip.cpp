// ZIP (task 141; APPNOTE 6.3.10): the central directory is the index, as unzip reads it. It's
// found from the end record, searched backwards over its comment (at most 65,535 + 22 bytes from
// the end), and from ZIP64's locator and record when they're there. A local header is read only to
// find where an entry's data starts. With no end record the archive fails: scanning for local
// headers would be recovery, which BitsMixer doesn't do (archive.h).
#include "compress/archive.h"

#include "compress/archive_internal.h"
#include "core/crc32.h"

#include <algorithm>
#include <cstdio>
#include <cstring>
#include <limits>
#include <vector>

namespace bineye::compress::archive::detail {
namespace {

constexpr uint32_t kLocalSig = 0x04034b50;   // PK 03 04
constexpr uint32_t kCentralSig = 0x02014b50; // PK 01 02
constexpr uint32_t kEndSig = 0x06054b50;     // PK 05 06
constexpr uint32_t kEnd64Sig = 0x06064b50;   // PK 06 06
constexpr uint32_t kLocatorSig = 0x07064b50; // PK 06 07
constexpr size_t kEndSize = 22, kCentralSize = 46, kLocalSize = 30;
constexpr size_t kEnd64Size = 56, kLocatorSize = 20;
constexpr size_t kMaxComment = 65535;

constexpr uint16_t kExtraZip64 = 0x0001;
constexpr uint16_t kExtraTime = 0x5455;        // the extended timestamp
constexpr uint16_t kExtraUnicodePath = 0x7075; // Info-ZIP's Unicode path
constexpr uint16_t kExtraAes = 0x9901;         // WinZip AES (AE-1, AE-2)
constexpr uint16_t kExtraStrong = 0x0017;      // PKWARE's strong encryption header

constexpr uint16_t kFlagUtf8 = 1 << 11;

uint64_t addSat(uint64_t a, uint64_t b) {
    return b > std::numeric_limits<uint64_t>::max() - a ? std::numeric_limits<uint64_t>::max()
                                                        : a + b;
}

// The last end record whose comment reaches the archive's end exactly, in the archive's last
// bytes (`tail`); SIZE_MAX when there's none
size_t endIn(const std::vector<uint8_t>& tail) {
    size_t tailLen = tail.size();
    if (tailLen < kEndSize) return SIZE_MAX;
    for (size_t i = tailLen - kEndSize + 1; i-- > 0;)
        if (le32(&tail[i]) == kEndSig && i + kEndSize + le16(&tail[i + 20]) == tailLen) return i;
    return SIZE_MAX;
}

class ZipReader : public Reader {
public:
    ZipReader(const Rope& a, uint64_t maxEntries) : a_(a), max_(maxEntries) { findEnd(); }

    bool next(Entry& e) override {
        if (pos_ >= cdEnd_) {
            if (count_ != said_) fail(Why::CdCount, {{"found", num(count_)}, {"said", num(said_)}});
            return false;
        }
        if (count_ >= max_) fail(Why::LimitEntries, {{"limit", num(max_)}});
        uint8_t h[kCentralSize];
        if (cdEnd_ - pos_ < kCentralSize || !readExact(a_, pos_, kCentralSize, h) ||
            le32(h) != kCentralSig) {
            // An encrypted central directory (APPNOTE 7): bit 13 on the first local header
            uint8_t l[kLocalSize];
            if (count_ == 0 && readExact(a_, 0, kLocalSize, l) && le32(l) == kLocalSig &&
                (le16(l + 6) & 0x2000))
                fail(Why::EncryptedCd, {});
            fail(Why::CdHeader, {{"offset", num(pos_)}});
        }
        size_t n = le16(h + 28), x = le16(h + 30), c = le16(h + 32);
        if (cdEnd_ - pos_ - kCentralSize < n + x + c) fail(Why::CdHeader, {{"offset", num(pos_)}});
        name_.resize(n);
        extra_.resize(x);
        a_.read(pos_ + kCentralSize, n, name_.data());
        a_.read(pos_ + kCentralSize + n, x, extra_.data());
        uint64_t nameAt = pos_ + kCentralSize, extraAt = nameAt + n;

        e = Entry();
        e.flags = le16(h + 8);
        e.method = le16(h + 10);
        e.crc32 = le32(h + 16);
        e.compressedSize = le32(h + 20);
        e.size = le32(h + 24);
        e.header = le32(h + 42);
        e.encrypted = (e.flags & 1) != 0;
        e.dosTime = le16(h + 12);
        bool strong = (e.flags & 0x40) != 0;
        bool aesField = false;
        uint8_t host = h[5];
        uint32_t external = le32(h + 38);
        uint16_t time = le16(h + 12), date = le16(h + 14);

        // The extra fields (APPNOTE 4.5): a cut one fails, as Python's zipfile has it
        const uint8_t* unicodePath = nullptr;
        size_t unicodeLen = 0;
        uint64_t unicodeAt = 0;
        bool haveTime = false;
        int64_t mtime = 0;
        for (size_t i = 0; i + 4 <= x;) {
            uint16_t id = le16(&extra_[i]), len = le16(&extra_[i + 2]);
            if (i + 4 + len > x) fail(Why::ExtraField, {{"offset", num(extraAt + i)}});
            const uint8_t* d = &extra_[i + 4];
            if (id == kExtraZip64) {
                // The 8-byte values, in this order, of the fields that are 0xFFFFFFFF (4.5.3)
                size_t k = 0;
                auto take = [&](uint64_t& v) {
                    if (k + 8 > len) fail(Why::Zip64, {{"offset", num(extraAt + i)}});
                    v = le64(d + k);
                    k += 8;
                };
                if (e.size == 0xFFFFFFFFu) take(e.size);
                if (e.compressedSize == 0xFFFFFFFFu) take(e.compressedSize);
                if (e.header == 0xFFFFFFFFu) take(e.header);
            } else if (id == kExtraAes) {
                // WinZip AES (AE-1, AE-2): its version, "AE", the strength, the entry's method
                if (e.method == kAes) {
                    if (len < 7 || (le16(d) != 1 && le16(d) != 2) || d[2] != 'A' || d[3] != 'E' ||
                        d[4] < 1 || d[4] > 3)
                        fail(Why::AesField, {{"offset", num(extraAt + i)}});
                    e.aeVersion = static_cast<uint8_t>(le16(d));
                    e.encryption =
                        static_cast<Encryption>(static_cast<int>(Encryption::Aes128) + d[4] - 1);
                    e.method = le16(d + 5);
                    aesField = true;
                }
            } else if (id == kExtraStrong) {
                strong = true;
            } else if (id == kExtraTime && len >= 5 && (d[0] & 1)) {
                haveTime = true;
                mtime = static_cast<int32_t>(le32(d + 1));
            } else if (id == kExtraUnicodePath && len >= 5 && d[0] == 1) {
                // Its CRC is of the header's own name: a name changed since is not this one's
                if (crc32Update(0, name_.data(), name_.size()) == le32(d + 1)) {
                    unicodePath = d + 5;
                    unicodeLen = len - 5;
                    unicodeAt = extraAt + i + 9;
                }
            }
            i += 4u + len;
        }

        // The encryption: strong (bit 6, or its field), WinZip's AES (its field), else ZipCrypto
        if (e.encrypted) {
            if (strong)
                e.encryption = Encryption::Strong;
            else if (!aesField && e.method == kAes)
                fail(Why::AesField, {{"offset", num(extraAt)}});
            else if (!aesField)
                e.encryption = Encryption::ZipCrypto;
        }

        // The name: UTF-8 when bit 11 says so, or from the Unicode path field; else IBM 437
        if (e.flags & kFlagUtf8) {
            if (!validUtf8(name_.data(), n)) fail(Why::NameNotUtf8, {{"offset", num(nameAt)}});
            e.name.assign(name_.begin(), name_.end());
        } else if (unicodePath) {
            if (!validUtf8(unicodePath, unicodeLen))
                fail(Why::NameNotUtf8, {{"offset", num(unicodeAt)}});
            e.name.assign(reinterpret_cast<const char*>(unicodePath), unicodeLen);
        } else {
            e.name = fromIbm437(name_.data(), n);
        }

        // The time: the extended timestamp's in UTC, else DOS's as stored (local, no zone)
        if (haveTime) {
            e.modified = isoUtc(mtime);
            e.utc = true;
        } else {
            char buf[40];
            std::snprintf(buf, sizeof buf, "%04u-%02u-%02uT%02u:%02u:%02u", (date >> 9) + 1980u,
                          (date >> 5) & 15u, date & 31u, time >> 11, (time >> 5) & 63u,
                          (time & 31u) * 2);
            e.modified = buf;
        }

        // A folder's name ends in '/' (4.3.8 and Python's is_dir); a link is Unix's S_IFLNK
        if (!e.name.empty() && e.name.back() == '/')
            e.kind = Kind::Folder;
        else if ((host == 3 || host == 19) && ((external >> 16) & 0xF000) == 0xA000)
            e.kind = Kind::Link;

        pos_ += kCentralSize + n + x + c;
        ++count_;
        return true;
    }

    void locate(Entry& e) override {
        uint8_t h[kLocalSize];
        if (e.header > cdStart_ || cdStart_ - e.header < kLocalSize ||
            !readExact(a_, e.header, kLocalSize, h) || le32(h) != kLocalSig)
            fail(Why::LocalHeader, {{"offset", num(e.header)}, {"name", e.name}});
        uint64_t start = e.header + kLocalSize + le16(h + 26) + le16(h + 28);
        uint64_t end = addSat(start, e.compressedSize);
        // The entries' data comes before the central directory
        if (end > cdStart_)
            fail(Why::DataOutside, {{"name", e.name}, {"end", num(end)}, {"cd", num(cdStart_)}});
        e.dataStart = start;
        e.dataEnd = end;
        e.located = true;
        located_ += kLocalSize;
    }

    uint64_t position() const override { return pos_ - cdStart_ + located_; }
    const ArchiveInfo& info() const override { return info_; }

private:
    void findEnd() {
        uint64_t size = a_.size();
        auto tailLen = static_cast<size_t>(std::min<uint64_t>(size, kMaxComment + kEndSize));
        uint64_t tailStart = size - tailLen;
        std::vector<uint8_t> tail(tailLen);
        a_.read(tailStart, tailLen, tail.data());
        size_t at = endIn(tail);
        if (at == SIZE_MAX) {
            uint8_t h[4];
            if (readExact(a_, 0, 4, h) && le32(h) == kLocalSig) fail(Why::NoEnd, {});
            throw ArchiveError(notFormat(a_, Format::Zip));
        }
        const uint8_t* p = &tail[at];
        uint64_t end = tailStart + at;
        // The archive's comment (task 147), in IBM 437 as APPNOTE says (bit 11 is an entry's)
        info_.format = "ZIP";
        info_.hasComment = true;
        size_t commentLen = le16(p + 20);
        info_.comment = commentLen > 0;
        if (info_.comment) {
            info_.commentRead = true;
            info_.commentText = fromIbm437(p + kEndSize, commentLen);
        }
        uint64_t disk = le16(p + 4), cdDisk = le16(p + 6), onDisk = le16(p + 8);
        uint64_t total = le16(p + 10), cdSize = le32(p + 12), cdOffset = le32(p + 16);
        uint64_t areaEnd = end;

        // ZIP64 (4.3.14, 4.3.15): the locator just before the end record, and the record it names
        uint8_t loc[kLocatorSize];
        if (end >= kLocatorSize && readExact(a_, end - kLocatorSize, kLocatorSize, loc) &&
            le32(loc) == kLocatorSig) {
            uint64_t at64 = le64(loc + 8);
            if (le32(loc + 4) != 0 || le32(loc + 16) > 1) fail(Why::MultiDisk, {});
            uint8_t r[kEnd64Size];
            if (at64 > end - kLocatorSize || end - kLocatorSize - at64 < kEnd64Size ||
                !readExact(a_, at64, kEnd64Size, r) || le32(r) != kEnd64Sig)
                fail(Why::Zip64, {{"offset", num(at64)}});
            disk = le32(r + 16);
            cdDisk = le32(r + 20);
            onDisk = le64(r + 24);
            total = le64(r + 32);
            cdSize = le64(r + 40);
            cdOffset = le64(r + 48);
            areaEnd = at64;
        }
        if (disk != 0 || cdDisk != 0 || onDisk != total) fail(Why::MultiDisk, {});
        if (cdOffset > areaEnd || areaEnd - cdOffset < cdSize)
            fail(Why::CdOutside,
                 {{"offset", num(cdOffset)}, {"size", num(cdSize)}, {"end", num(areaEnd)}});
        // Bytes before the ZIP (a self-extracting program) move every offset: unzip and Python
        // shift them, which is a guess here. Said in words instead.
        if (cdSize >= 4 && cdOffset + cdSize < areaEnd) {
            uint8_t s[4];
            bool here = readExact(a_, cdOffset, 4, s) && le32(s) == kCentralSig;
            bool there = readExact(a_, areaEnd - cdSize, 4, s) && le32(s) == kCentralSig;
            if (!here && there)
                fail(Why::CdShifted,
                     {{"offset", num(cdOffset)}, {"shift", num(areaEnd - cdSize - cdOffset)}});
        }
        cdStart_ = pos_ = cdOffset;
        cdEnd_ = cdOffset + cdSize;
        said_ = total;
    }

    Rope a_;
    ArchiveInfo info_;
    uint64_t max_;
    uint64_t cdStart_ = 0, cdEnd_ = 0, pos_ = 0, said_ = 0, count_ = 0, located_ = 0;
    std::vector<uint8_t> name_, extra_;
};

} // namespace

bool zipEndRecord(const Rope& a, uint64_t& at) {
    uint64_t size = a.size();
    auto tailLen = static_cast<size_t>(std::min<uint64_t>(size, kMaxComment + kEndSize));
    std::vector<uint8_t> tail(tailLen);
    a.read(size - tailLen, tailLen, tail.data());
    size_t i = endIn(tail);
    if (i == SIZE_MAX) return false;
    at = size - tailLen + i;
    return true;
}

std::unique_ptr<Reader> openZip(const Rope& a, uint64_t maxEntries) {
    return std::make_unique<ZipReader>(a, maxEntries);
}

} // namespace bineye::compress::archive::detail

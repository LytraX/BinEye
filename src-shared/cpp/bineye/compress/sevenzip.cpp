// 7z's index (task 147; 7zFormat.txt, the LZMA SDK's 26.06 copy; ENGINE.md, "7z and RAR"): the
// signature header, then the header it points to, read whole before the first entry, as 7-Zip reads
// it. A packed header (kEncodedHeader, 7-Zip's default) is unpacked here with liblzma's raw decoder
// (LZMA, LZMA2) or taken as it is (Copy); an encrypted one (7zAES) needs the password (with
// compress/sevenzip_aes.h), else it can't even be listed.
//
// What it gives each entry: its name (UTF-16LE in the archive, UTF-8 here, as stored: no
// normalization), kind (a folder by its attribute or an empty stream that isn't an empty file; a
// link by Unix's mode in the attribute's high half), size, CRC-32 when the header has one, the
// modification time (FILETIME, UTC), the folder's coders in words, whether its block is solid (more
// than one entry's data in it), anti-items, and the range of its data when it's a block of its own
// in one packed stream.
//
// Every failure names its offset: in the archive, or in the unpacked header (`at`) with where its
// packed data starts. Nothing is searched for: a signature not at 0 isn't a 7z here.
#include "compress/archive.h"

#include "compress/archive_internal.h"
#include "compress/sevenzip.h"
#include "core/crc32.h"
#include "text/unicode.h"

#include <lzma.h>

#include <algorithm>
#include <cstring>
#include <limits>
#include <string>
#include <vector>

namespace bineye::compress::archive::detail {
namespace {

constexpr uint8_t kSig[6] = {'7', 'z', 0xBC, 0xAF, 0x27, 0x1C};
constexpr size_t kSigHeader = 32;

// 7zFormat.txt's property IDs
enum : uint8_t {
    kEnd = 0x00,
    kHeader = 0x01,
    kArchiveProperties = 0x02,
    kAdditionalStreamsInfo = 0x03,
    kMainStreamsInfo = 0x04,
    kFilesInfo = 0x05,
    kPackInfo = 0x06,
    kUnPackInfo = 0x07,
    kSubStreamsInfo = 0x08,
    kSize = 0x09,
    kCRC = 0x0A,
    kFolder = 0x0B,
    kCodersUnPackSize = 0x0C,
    kNumUnPackStream = 0x0D,
    kEmptyStream = 0x0E,
    kEmptyFile = 0x0F,
    kAnti = 0x10,
    kName = 0x11,
    kCTime = 0x12,
    kATime = 0x13,
    kMTime = 0x14,
    kWinAttributes = 0x15,
    kEncodedHeader = 0x17,
    kDummy = 0x19,
};

// The most a header may unpack to, and the most coders and streams a folder may have (7-Zip's own
// bounds: 64 coders, 64 streams a coder)
constexpr uint64_t kMaxHeader = uint64_t{128} << 20;
constexpr uint64_t kMaxCoders = 64, kMaxCoderStreams = 64;

constexpr uint32_t kAttrDirectory = 0x10;
constexpr uint32_t kAttrUnixExtension = 0x8000;

struct Cut {};

// The header's bytes, read front to back. A failure names the archive's offset of the byte, or
// (a packed header) its index in the unpacked header and where the packed data starts
class Cursor {
public:
    Cursor(const uint8_t* p, size_t n, uint64_t base, bool packed, uint64_t packedAt)
        : p_(p), n_(n), base_(base), packed_(packed), packedAt_(packedAt) {}

    [[noreturn]] void bad(const std::string& what) const { badAt(i_, what); }
    [[noreturn]] void badAt(size_t at, const std::string& what) const {
        if (packed_)
            fail(Why::SzPacked, {{"offset", num(packedAt_)}, {"at", num(at)}, {"what", what}});
        fail(Why::SzHeader, {{"offset", num(base_ + at)}, {"what", what}});
    }

    size_t at() const { return i_; }
    const uint8_t* bytes() const { return p_; }
    size_t left() const { return n_ - i_; }
    uint8_t byte() {
        if (i_ >= n_) bad("it ends inside a field");
        return p_[i_++];
    }
    const uint8_t* take(size_t k) {
        if (k > n_ - i_) bad("it ends inside a field");
        const uint8_t* q = p_ + i_;
        i_ += k;
        return q;
    }
    void skip(uint64_t k) {
        if (k > n_ - i_) bad("a property runs past the header's end");
        i_ += static_cast<size_t>(k);
    }
    void to(size_t i) { i_ = i; }
    // 7z's UINT64: the first byte's high bits say how many bytes follow
    uint64_t number() {
        uint8_t first = byte();
        uint8_t mask = 0x80;
        uint64_t v = 0;
        for (int k = 0; k < 8; ++k) {
            if ((first & mask) == 0)
                return v | (static_cast<uint64_t>(first & (mask - 1)) << (8 * k));
            v |= static_cast<uint64_t>(byte()) << (8 * k);
            mask = static_cast<uint8_t>(mask >> 1);
        }
        return v;
    }
    // A count that must fit what's left of the header (each counted thing takes a byte at least, or
    // `perByte` of them a byte)
    uint64_t count(const char* what, uint64_t perByte = 1) {
        size_t at = i_;
        uint64_t v = number();
        if (v / perByte > left()) badAt(at, std::string(what) + " larger than the header can hold");
        return v;
    }
    uint32_t u32() {
        const uint8_t* q = take(4);
        return le32(q);
    }
    uint64_t u64() {
        const uint8_t* q = take(8);
        return le64(q);
    }
    void expect(uint8_t id, const char* what) {
        size_t at = i_;
        if (byte() != id) badAt(at, std::string("no ") + what + " where it must be");
    }
    // A bit vector, the first bit the high bit of its first byte
    std::vector<bool> bits(uint64_t n) {
        std::vector<bool> v(static_cast<size_t>(n));
        uint8_t b = 0;
        for (uint64_t i = 0; i < n; ++i) {
            if ((i & 7) == 0) b = byte();
            v[static_cast<size_t>(i)] = (b & (0x80 >> (i & 7))) != 0;
        }
        return v;
    }
    // AllAreDefined, then the bits when it's 0
    std::vector<bool> defined(uint64_t n) {
        if (byte() != 0) return std::vector<bool>(static_cast<size_t>(n), true);
        return bits(n);
    }

private:
    const uint8_t* p_;
    size_t n_, i_ = 0;
    uint64_t base_;
    bool packed_;
    uint64_t packedAt_;
};

struct Coder {
    uint64_t id = 0;
    uint64_t numIn = 1, numOut = 1;
    std::vector<uint8_t> props;
};

struct Folder {
    std::vector<Coder> coders;
    std::vector<std::pair<uint64_t, uint64_t>> bindPairs; // (in index, out index)
    std::vector<uint64_t> packed;                         // the in streams that are packed streams
    std::vector<uint64_t> unpackSizes;                    // one per out stream
    uint64_t mainOut = 0;
    bool hasCrc = false;
    uint32_t crc = 0;
    uint64_t firstPack = 0; // its first packed stream's index
    uint64_t numSub = 1;    // the entries' streams in it
    uint64_t unpackSize() const { return unpackSizes[static_cast<size_t>(mainOut)]; }
};

struct Streams {
    uint64_t packPos = 0;
    std::vector<uint64_t> packSizes;
    std::vector<Folder> folders;
    std::vector<uint64_t> subSizes;
    std::vector<bool> subHasCrc;
    std::vector<uint32_t> subCrc;
};

void readPackInfo(Cursor& c, Streams& s) {
    s.packPos = c.number();
    uint64_t n = c.count("a count of packed streams");
    c.expect(kSize, "packed streams' sizes");
    s.packSizes.resize(static_cast<size_t>(n));
    for (auto& z : s.packSizes) z = c.number();
    for (;;) {
        uint8_t t = c.byte();
        if (t == kEnd) break;
        if (t == kCRC) {
            std::vector<bool> d = c.defined(n);
            for (bool x : d)
                if (x) c.u32();
            continue;
        }
        c.skip(c.number());
    }
}

void readFolder(Cursor& c, Folder& f) {
    size_t at = c.at();
    uint64_t numCoders = c.number();
    if (numCoders == 0 || numCoders > kMaxCoders)
        c.badAt(at, "a folder of " + num(numCoders) + " coders");
    uint64_t numInTotal = 0, numOutTotal = 0;
    f.coders.resize(static_cast<size_t>(numCoders));
    for (auto& k : f.coders) {
        size_t bat = c.at();
        uint8_t b = c.byte();
        if (b & 0xC0) c.badAt(bat, "a coder's reserved bits set");
        size_t idSize = b & 0x0F;
        if (idSize > 8) c.badAt(bat, "a coder ID of " + num(idSize) + " bytes");
        const uint8_t* id = c.take(idSize);
        for (size_t i = 0; i < idSize; ++i) k.id = (k.id << 8) | id[i];
        if (b & 0x10) {
            k.numIn = c.number();
            k.numOut = c.number();
            if (k.numIn == 0 || k.numIn > kMaxCoderStreams || k.numOut != 1)
                c.badAt(bat,
                        "a coder of " + num(k.numIn) + " in and " + num(k.numOut) + " out streams");
        }
        if (b & 0x20) {
            uint64_t n = c.count("a coder's properties");
            const uint8_t* q = c.take(static_cast<size_t>(n));
            k.props.assign(q, q + n);
        }
        numInTotal += k.numIn;
        numOutTotal += k.numOut;
    }
    uint64_t numBind = numOutTotal - 1;
    if (numBind > numInTotal) c.badAt(at, "more bind pairs than streams");
    std::vector<bool> inBound(static_cast<size_t>(numInTotal)),
        outBound(static_cast<size_t>(numOutTotal));
    for (uint64_t i = 0; i < numBind; ++i) {
        size_t bat = c.at();
        uint64_t in = c.number(), out = c.number();
        if (in >= numInTotal || out >= numOutTotal || inBound[static_cast<size_t>(in)] ||
            outBound[static_cast<size_t>(out)])
            c.badAt(bat, "a bind pair outside the folder's streams");
        inBound[static_cast<size_t>(in)] = outBound[static_cast<size_t>(out)] = true;
        f.bindPairs.emplace_back(in, out);
    }
    uint64_t numPacked = numInTotal - numBind;
    if (numPacked == 1) {
        for (uint64_t i = 0; i < numInTotal; ++i)
            if (!inBound[static_cast<size_t>(i)]) f.packed.push_back(i);
    } else {
        for (uint64_t i = 0; i < numPacked; ++i) {
            size_t bat = c.at();
            uint64_t in = c.number();
            if (in >= numInTotal || inBound[static_cast<size_t>(in)])
                c.badAt(bat, "a packed stream outside the folder's streams");
            f.packed.push_back(in);
        }
    }
    for (uint64_t i = 0; i < numOutTotal; ++i)
        if (!outBound[static_cast<size_t>(i)]) f.mainOut = i;
    f.unpackSizes.resize(static_cast<size_t>(numOutTotal));
}

void readUnpackInfo(Cursor& c, Streams& s) {
    c.expect(kFolder, "kFolder");
    uint64_t n = c.count("a count of folders");
    size_t at = c.at();
    if (c.byte() != 0) c.badAt(at, "folders in another stream (External), not read here");
    s.folders.resize(static_cast<size_t>(n));
    uint64_t pack = 0;
    for (auto& f : s.folders) {
        readFolder(c, f);
        f.firstPack = pack;
        pack += f.packed.size();
    }
    if (pack != s.packSizes.size())
        c.bad("its folders use " + num(pack) + " packed streams, the header has " +
              num(s.packSizes.size()));
    c.expect(kCodersUnPackSize, "kCodersUnPackSize");
    for (auto& f : s.folders)
        for (auto& z : f.unpackSizes) z = c.number();
    for (;;) {
        uint8_t t = c.byte();
        if (t == kEnd) break;
        if (t == kCRC) {
            std::vector<bool> d = c.defined(n);
            for (size_t i = 0; i < d.size(); ++i)
                if (d[i]) {
                    s.folders[i].hasCrc = true;
                    s.folders[i].crc = c.u32();
                }
            continue;
        }
        c.skip(c.number());
    }
}

void readSubStreams(Cursor& c, Streams& s) {
    uint8_t t = c.byte();
    if (t == kNumUnPackStream) {
        for (auto& f : s.folders) f.numSub = c.count("a count of streams in a folder", 8);
        t = c.byte();
    }
    for (auto& f : s.folders) {
        if (f.numSub == 0) continue;
        uint64_t sum = 0;
        if (t == kSize) {
            for (uint64_t j = 1; j < f.numSub; ++j) {
                uint64_t z = c.number();
                if (z > std::numeric_limits<uint64_t>::max() - sum) c.bad("sizes past 2^64");
                sum += z;
                s.subSizes.push_back(z);
            }
        } else if (f.numSub > 1) {
            c.bad("a folder of " + num(f.numSub) + " streams without their sizes");
        }
        if (sum > f.unpackSize()) c.bad("a folder's streams larger than the folder");
        s.subSizes.push_back(f.unpackSize() - sum);
    }
    if (t == kSize) t = c.byte();
    // CRCs: a folder of one stream has its folder's, when it has one; the others are listed
    uint64_t unknown = 0;
    for (auto& f : s.folders)
        if (!(f.numSub == 1 && f.hasCrc)) unknown += f.numSub;
    s.subHasCrc.assign(s.subSizes.size(), false);
    s.subCrc.assign(s.subSizes.size(), 0);
    size_t k = 0;
    for (auto& f : s.folders) {
        if (f.numSub == 1 && f.hasCrc) {
            s.subHasCrc[k] = true;
            s.subCrc[k] = f.crc;
        }
        k += static_cast<size_t>(f.numSub);
    }
    for (;;) {
        if (t == kEnd) break;
        if (t == kCRC) {
            std::vector<bool> d = c.defined(unknown);
            size_t di = 0;
            k = 0;
            for (auto& f : s.folders) {
                if (f.numSub == 1 && f.hasCrc) {
                    ++k;
                    continue;
                }
                for (uint64_t j = 0; j < f.numSub; ++j, ++k)
                    if (d[di++]) {
                        s.subHasCrc[k] = true;
                        s.subCrc[k] = c.u32();
                    }
            }
        } else {
            c.skip(c.number());
        }
        t = c.byte();
    }
}

void readStreams(Cursor& c, Streams& s) {
    uint8_t t = c.byte();
    if (t == kPackInfo) {
        readPackInfo(c, s);
        t = c.byte();
    }
    if (t == kUnPackInfo) {
        readUnpackInfo(c, s);
        t = c.byte();
    }
    bool sub = false;
    if (t == kSubStreamsInfo) {
        readSubStreams(c, s);
        sub = true;
        t = c.byte();
    }
    if (!sub) {
        for (auto& f : s.folders) {
            s.subSizes.push_back(f.unpackSize());
            s.subHasCrc.push_back(f.hasCrc);
            s.subCrc.push_back(f.crc);
        }
    }
    if (t != kEnd) c.bad("streams' info that doesn't end where it must");
}

// A method's word in the listing (Methods.txt's IDs); empty for one not named here
std::string coderWord(uint64_t id) {
    switch (id) {
    case 0x00:
        return "copy";
    case 0x03:
        return "delta";
    case 0x04:
    case 0x03030103:
        return "bcj";
    case 0x0303011B:
        return "bcj2";
    case 0x05:
    case 0x03030205:
        return "ppc";
    case 0x06:
    case 0x03030401:
        return "ia64";
    case 0x07:
    case 0x03030501:
        return "arm";
    case 0x08:
    case 0x03030701:
        return "armt";
    case 0x09:
    case 0x03030805:
        return "sparc";
    case 0x0A:
        return "arm64";
    case 0x0B:
        return "riscv";
    case 0x21:
        return "lzma2";
    case 0x030101:
        return "lzma";
    case 0x030401:
        return "ppmd";
    case 0x040108:
        return "deflate";
    case 0x040109:
        return "deflate64";
    case 0x040202:
        return "bzip2";
    case kCoderAes:
        return "7zaes";
    default: {
        char b[24];
        std::snprintf(b, sizeof b, "0x%llX", static_cast<unsigned long long>(id));
        return b;
    }
    }
}

// What a coder's decoder allocates, from its properties: LZMA's and LZMA2's dictionary, PPMd's
// model; 0 for the others
uint64_t coderMemory(const Coder& k) {
    if (k.id == 0x030101 && k.props.size() >= 5) return le32(k.props.data() + 1);
    if (k.id == 0x21 && !k.props.empty()) {
        unsigned p = k.props[0];
        if (p > 40) return UINT64_MAX;
        if (p == 40) return 0xFFFFFFFF;
        return static_cast<uint64_t>(2 | (p & 1)) << (p / 2 + 11);
    }
    if (k.id == 0x030401 && k.props.size() >= 5) return le32(k.props.data() + 1);
    return 0;
}

// FILETIME (100 ns since 1601) as ISO 8601 in UTC, its fraction without trailing zeros
std::string fromFiletime(uint64_t t) {
    constexpr uint64_t kTo1970 = 116444736000000000ULL;
    int64_t sec;
    uint64_t frac;
    if (t >= kTo1970) {
        sec = static_cast<int64_t>((t - kTo1970) / 10000000);
        frac = (t - kTo1970) % 10000000;
    } else {
        uint64_t back = kTo1970 - t;
        sec = -static_cast<int64_t>((back + 9999999) / 10000000);
        frac = static_cast<uint64_t>(static_cast<int64_t>(t) -
                                     (static_cast<int64_t>(kTo1970) + sec * 10000000));
    }
    std::string f;
    if (frac) {
        char b[24];
        std::snprintf(b, sizeof b, "%07llu", static_cast<unsigned long long>(frac));
        f = b;
        while (!f.empty() && f.back() == '0') f.pop_back();
    }
    return isoUtc(sec, f);
}

struct File {
    std::string name;
    bool nameUnread = false; // UTF-16 with a lone surrogate: `name` is its stored bytes
    bool emptyStream = false, emptyFile = false, anti = false;
    bool hasMtime = false, hasAttr = false;
    uint64_t mtime = 0;
    uint32_t attr = 0;
};

class SevenZipReader : public Reader {
public:
    SevenZipReader(const Rope& a, uint64_t maxEntries, const Secret* secret)
        : a_(a), max_(maxEntries), secret_(secret) {
        info_.format = "7z";
        info_.hasSolid = true;
        open();
    }

    bool next(Entry& e) override {
        if (at_ >= files_.size()) return false;
        e = entries_[at_];
        ++at_;
        return true;
    }
    void locate(Entry&) override {}
    uint64_t position() const override {
        if (files_.empty()) return a_.size();
        return a_.size() * at_ / files_.size();
    }
    const ArchiveInfo& info() const override { return info_; }

private:
    void open() {
        uint8_t h[kSigHeader];
        if (!readExact(a_, 0, kSigHeader, h) || std::memcmp(h, kSig, 6) != 0) {
            if (a_.size() >= 6 && readExact(a_, 0, 6, h) && std::memcmp(h, kSig, 6) == 0)
                fail(Why::SzHeader,
                     {{"offset", num(a_.size())}, {"what", "it ends inside the signature header"}});
            throw ArchiveError(notFormat(a_, Format::SevenZip));
        }
        if (h[6] != 0) fail(Why::SzVersion, {{"major", num(h[6])}, {"minor", num(h[7])}});
        info_.version = num(h[6]) + "." + num(h[7]);
        uint32_t startCrc = crc32Update(0, h + 12, 20);
        if (startCrc != le32(h + 8))
            fail(Why::SzStartCrc, {{"crc", hex8(startCrc)}, {"expected", hex8(le32(h + 8))}});
        uint64_t off = le64(h + 12), size = le64(h + 20);
        uint32_t crc = le32(h + 28);
        uint64_t end = a_.size();
        if (off > end - kSigHeader || size > end - kSigHeader - off)
            fail(Why::SzHeaderOutside,
                 {{"offset", num(off > UINT64_MAX - kSigHeader ? off : off + kSigHeader)},
                  {"size", num(size)},
                  {"end", num(end)}});
        dataEnd_ = kSigHeader + off;
        if (size == 0) return; // an empty archive: 7-Zip writes only the signature header
        uint64_t at = kSigHeader + off;
        if (size > kMaxHeader)
            fail(Why::SzHeaderLarge, {{"size", num(size)}, {"limit", num(kMaxHeader)}});
        std::vector<uint8_t> hdr(static_cast<size_t>(size));
        a_.read(at, hdr.size(), hdr.data());
        if (crc32Update(0, hdr.data(), hdr.size()) != crc)
            fail(Why::SzHeaderCrc, {{"offset", num(at)}});
        Cursor c(hdr.data(), hdr.size(), at, false, 0);
        uint8_t t = c.byte();
        if (t == kEncodedHeader) {
            Streams s;
            readStreams(c, s);
            hdr = unpackHeader(s, at);
            Cursor u(hdr.data(), hdr.size(), 0, true, packedAt_);
            u.expect(kHeader, "kHeader in the unpacked header");
            readHeader(u);
        } else if (t == kHeader) {
            readHeader(c);
        } else {
            c.badAt(0, "neither kHeader nor kEncodedHeader at its start");
        }
    }

    // The packed header: one folder of LZMA, LZMA2 or Copy, behind 7zAES when encrypted
    std::vector<uint8_t> unpackHeader(const Streams& s, uint64_t at) {
        if (s.folders.size() != 1 || s.packSizes.empty())
            fail(Why::SzHeader,
                 {{"offset", num(at)},
                  {"what", "a packed header of " + num(s.folders.size()) + " folders"}});
        const Folder& f = s.folders[0];
        uint64_t packAt = kSigHeader + s.packPos, packSize = s.packSizes[0];
        if (s.packPos > dataEnd_ - kSigHeader || packSize > dataEnd_ - packAt)
            fail(Why::SzPackOutside,
                 {{"offset", num(packAt)}, {"size", num(packSize)}, {"end", num(dataEnd_)}});
        packedAt_ = packAt;
        uint64_t size = f.unpackSize();
        if (size > kMaxHeader)
            fail(Why::SzHeaderLarge, {{"size", num(size)}, {"limit", num(kMaxHeader)}});
        if (packSize > kMaxHeader)
            fail(Why::SzHeaderLarge, {{"size", num(packSize)}, {"limit", num(kMaxHeader)}});
        std::vector<uint8_t> packed(static_cast<size_t>(packSize));
        a_.read(packAt, packed.size(), packed.data());
        // The coders as a chain of one in and one out each, from the folder's output to its packed
        // stream by the bind pairs (7-Zip stores 7zAES as the folder's first coder): LZMA, LZMA2 or
        // Copy, then 7zAES when it's encrypted. The words in 7-Zip's order, its last coder first
        std::string words;
        for (size_t ki = f.coders.size(); ki-- > 0;)
            words += (words.empty() ? "" : " ") + coderWord(f.coders[ki].id);
        std::vector<const Coder*> chain;
        for (auto& k : f.coders)
            if (k.numIn != 1) fail(Why::SzHeaderMethod, {{"method", words}});
        for (uint64_t c = f.mainOut; chain.size() <= f.coders.size();) {
            chain.push_back(&f.coders[static_cast<size_t>(c)]);
            // With one in and one out a coder, coder c's in stream is c
            auto bound = std::find_if(f.bindPairs.begin(), f.bindPairs.end(),
                                      [&](const auto& b) { return b.first == c; });
            if (bound == f.bindPairs.end()) break;
            c = bound->second;
        }
        if (chain.size() > f.coders.size()) fail(Why::SzHeaderMethod, {{"method", words}});
        if (chain.size() == 2 && chain[1]->id == kCoderAes) {
            info_.headersEncrypted = true;
            decrypt(chain[1]->props, packed);
            chain.pop_back();
        } else if (chain.size() == 1 && chain[0]->id == kCoderAes) {
            info_.headersEncrypted = true;
            if (!secret_ || secret_->password.empty()) fail(Why::SzHeaderPassword, {});
            fail(Why::SzHeaderMethod, {{"method", words}});
        }
        if (chain.size() != 1) fail(Why::SzHeaderMethod, {{"method", words}});
        std::vector<uint8_t> out;
        const Coder& k = *chain[0];
        if (k.id == 0x00) {
            out = std::move(packed);
            if (out.size() < size)
                fail(Why::SzHeaderDamaged, {{"offset", num(packAt)}, {"method", "copy"}});
            out.resize(static_cast<size_t>(size));
        } else if (k.id == 0x030101 || k.id == 0x21) {
            out = lzmaRaw(k, packed, size, packAt);
        } else {
            fail(Why::SzHeaderMethod, {{"method", words}});
        }
        if (f.hasCrc && crc32Update(0, out.data(), out.size()) != f.crc) {
            if (info_.headersEncrypted) fail(Why::SzHeaderWrongPassword, {});
            fail(Why::SzHeaderDamaged, {{"offset", num(packAt)}, {"method", coderWord(k.id)}});
        }
        return out;
    }

    // 7zAES over the packed header, with the ops' decryption
    void decrypt(const std::vector<uint8_t>& props, std::vector<uint8_t>& data) {
        if (!secret_ || secret_->password.empty() || !secret_->sevenZip)
            fail(Why::SzHeaderPassword, {});
        switch (static_cast<SevenZipKey>(secret_->sevenZip(secret_->password, props, data))) {
        case SevenZipKey::Ok:
            return;
        case SevenZipKey::TooManyRounds:
            fail(Why::SzHeaderKey,
                 {{"why", "its key takes more than 2^24 rounds of SHA-256 (7-Zip's own most)"}});
        case SevenZipKey::PasswordNotUtf8:
            fail(Why::SzHeaderKey, {{"why", "the password isn't UTF-8 text (7-Zip's is Unicode)"}});
        case SevenZipKey::BadLength:
            fail(Why::SzHeaderWrongPassword, {});
        default:
            fail(Why::SzHeaderKey, {{"why", "its 7zAES properties aren't ones"}});
        }
    }

    std::vector<uint8_t> lzmaRaw(const Coder& k, const std::vector<uint8_t>& in, uint64_t size,
                                 uint64_t packAt) {
        const char* word = k.id == 0x21 ? "lzma2" : "lzma";
        auto damaged = [&] {
            if (info_.headersEncrypted) fail(Why::SzHeaderWrongPassword, {});
            fail(Why::SzHeaderDamaged, {{"offset", num(packAt)}, {"method", word}});
        };
        uint64_t dict = coderMemory(k);
        if (dict > (uint64_t{256} << 20))
            fail(Why::SzHeaderLarge, {{"size", num(dict)}, {"limit", num(uint64_t{256} << 20)}});
        lzma_filter filters[2];
        filters[0].id = k.id == 0x21 ? LZMA_FILTER_LZMA2 : LZMA_FILTER_LZMA1;
        filters[0].options = nullptr;
        filters[1].id = LZMA_VLI_UNKNOWN;
        filters[1].options = nullptr;
        if (lzma_properties_decode(&filters[0], nullptr, k.props.data(), k.props.size()) != LZMA_OK)
            damaged();
        lzma_stream s = LZMA_STREAM_INIT;
        lzma_ret r = lzma_raw_decoder(&s, filters);
        free(filters[0].options);
        if (r != LZMA_OK) damaged();
        std::vector<uint8_t> out(static_cast<size_t>(size));
        s.next_in = in.data();
        s.avail_in = in.size();
        s.next_out = out.data();
        s.avail_out = out.size();
        r = lzma_code(&s, LZMA_FINISH);
        uint64_t got = s.total_out;
        lzma_end(&s);
        if (got != size || (r != LZMA_OK && r != LZMA_STREAM_END && r != LZMA_BUF_ERROR)) damaged();
        return out;
    }

    void readHeader(Cursor& c) {
        uint8_t t = c.byte();
        if (t == kArchiveProperties) {
            for (;;) {
                uint8_t p = c.byte();
                if (p == kEnd) break;
                c.skip(c.number());
            }
            t = c.byte();
        }
        if (t == kAdditionalStreamsInfo) {
            Streams extra;
            readStreams(c, extra);
            t = c.byte();
        }
        if (t == kMainStreamsInfo) {
            readStreams(c, s_);
            t = c.byte();
        }
        if (t == kFilesInfo) {
            readFiles(c);
            t = c.byte();
        }
        if (t != kEnd) c.bad("a header that doesn't end where it must");
        build(c);
    }

    void readFiles(Cursor& c) {
        size_t at = c.at();
        uint64_t n = c.number();
        if (n > max_) fail(Why::LimitEntries, {{"limit", num(max_)}});
        if (n > c.left()) c.badAt(at, num(n) + " files in a header of " + num(c.left()) + " bytes");
        files_.resize(static_cast<size_t>(n));
        uint64_t numEmpty = 0;
        std::vector<bool> emptyFile, anti;
        for (;;) {
            uint8_t t = c.byte();
            if (t == kEnd) break;
            uint64_t size = c.number();
            if (size > c.left()) c.bad("a property runs past the header's end");
            size_t start = c.at(), end = start + static_cast<size_t>(size);
            switch (t) {
            case kEmptyStream: {
                std::vector<bool> b = c.bits(n);
                numEmpty = 0;
                for (size_t i = 0; i < b.size(); ++i) {
                    files_[i].emptyStream = b[i];
                    numEmpty += b[i];
                }
                break;
            }
            case kEmptyFile:
                emptyFile = c.bits(numEmpty);
                break;
            case kAnti:
                anti = c.bits(numEmpty);
                break;
            case kName: {
                if (c.byte() != 0) c.bad("names in another stream (External), not read here");
                for (auto& f : files_) f.name = utf16Name(c, end, f.nameUnread);
                break;
            }
            case kMTime: {
                std::vector<bool> d = c.defined(n);
                if (c.byte() != 0) c.bad("times in another stream (External), not read here");
                for (size_t i = 0; i < d.size(); ++i)
                    if (d[i]) {
                        files_[i].hasMtime = true;
                        files_[i].mtime = c.u64();
                    }
                break;
            }
            case kWinAttributes: {
                std::vector<bool> d = c.defined(n);
                if (c.byte() != 0) c.bad("attributes in another stream (External), not read here");
                for (size_t i = 0; i < d.size(); ++i)
                    if (d[i]) {
                        files_[i].hasAttr = true;
                        files_[i].attr = c.u32();
                    }
                break;
            }
            default:
                // kCTime, kATime, kStartPos, kDummy, a comment and any other: not in the listing
                break;
            }
            if (c.at() > end) c.badAt(start, "a property longer than its size");
            c.to(end);
        }
        size_t k = 0;
        for (auto& f : files_) {
            if (!f.emptyStream) continue;
            if (k < emptyFile.size()) f.emptyFile = emptyFile[k];
            if (k < anti.size()) f.anti = anti[k];
            ++k;
        }
    }

    // A UTF-16LE name ending with a 0, as UTF-8; a lone surrogate fails
    // A name: UTF-16LE to its zero. One with a lone surrogate isn't UTF-16 (task 147 fix 1): it's
    // listed with its stored bytes (without the zero), `unread` set
    static std::string utf16Name(Cursor& c, size_t end, bool& unread) {
        size_t from = c.at();
        std::vector<uint16_t> u;
        for (;;) {
            if (c.at() + 2 > end) c.bad("a name that runs past its property");
            uint16_t x = le16(c.take(2));
            if (x == 0) break;
            u.push_back(x);
        }
        std::string s;
        for (size_t i = 0; i < u.size(); ++i) {
            uint32_t x = u[i];
            if (x >= 0xD800 && x <= 0xDBFF && i + 1 < u.size() && u[i + 1] >= 0xDC00 &&
                u[i + 1] <= 0xDFFF) {
                x = 0x10000 + ((x - 0xD800) << 10) + (u[++i] - 0xDC00);
            } else if (x >= 0xD800 && x <= 0xDFFF) {
                unread = true;
                s.assign(reinterpret_cast<const char*>(c.bytes() + from), u.size() * 2);
                return s;
            }
            unicode::append(s, x);
        }
        return s;
    }

    // A folder of 7zAES under a chain of one-in, one-out coders (task 147 fix 1): what the
    // engine's own decoder needs, or null for another shape (BCJ2's four streams, 7zAES not last)
    std::shared_ptr<const Entry::SevenZipChain> aesChain(const Folder& f,
                                                         const std::vector<uint64_t>& packStart,
                                                         uint64_t offset) const {
        if (f.packed.size() != 1) return nullptr;
        for (auto& k : f.coders)
            if (k.numIn != 1) return nullptr;
        // From the output to the packed stream by the bind pairs (with one in and one out each,
        // coder c's in stream is c and its out stream c), as unpackHeader walks it
        std::vector<size_t> chain;
        for (uint64_t c = f.mainOut; chain.size() <= f.coders.size();) {
            chain.push_back(static_cast<size_t>(c));
            auto bound = std::find_if(f.bindPairs.begin(), f.bindPairs.end(),
                                      [&](const auto& b) { return b.first == c; });
            if (bound == f.bindPairs.end()) break;
            c = bound->second;
        }
        if (chain.size() > f.coders.size() || chain.size() < 2 ||
            f.coders[chain.back()].id != kCoderAes || f.packed[0] != chain.back())
            return nullptr;
        auto x = std::make_shared<Entry::SevenZipChain>();
        x->packStart = packStart[static_cast<size_t>(f.firstPack)];
        x->packSize = s_.packSizes[static_cast<size_t>(f.firstPack)];
        x->aesProps = f.coders[chain.back()].props;
        x->aesOut = f.unpackSizes[chain.back()];
        for (size_t i = 0; i + 1 < chain.size(); ++i)
            x->coders.emplace_back(f.coders[chain[i]].id, f.coders[chain[i]].props);
        x->offset = offset;
        return x;
    }

    // The entries: each file with a stream takes the next of its folder's streams
    void build(Cursor& c) {
        // The packed streams' places, each inside the data before the header
        std::vector<uint64_t> packStart(s_.packSizes.size());
        uint64_t p = kSigHeader + s_.packPos;
        if (s_.packPos > dataEnd_ - kSigHeader)
            fail(Why::SzPackOutside,
                 {{"offset", num(p)}, {"size", num(0)}, {"end", num(dataEnd_)}});
        for (size_t i = 0; i < s_.packSizes.size(); ++i) {
            if (s_.packSizes[i] > dataEnd_ - p)
                fail(Why::SzPackOutside,
                     {{"offset", num(p)}, {"size", num(s_.packSizes[i])}, {"end", num(dataEnd_)}});
            packStart[i] = p;
            p += s_.packSizes[i];
        }
        size_t folder = 0, inFolder = 0, stream = 0;
        uint64_t inFolderOffset = 0;
        entries_.resize(files_.size());
        for (size_t i = 0; i < files_.size(); ++i) {
            const File& f = files_[i];
            Entry& e = entries_[i];
            e.name = f.name;
            if (f.nameUnread) e.nameError = "notUtf16";
            e.ordinal = i;
            e.anti = f.anti;
            e.hasCrc = false;
            e.range = false;
            if (f.hasMtime) {
                e.modified = fromFiletime(f.mtime);
                e.utc = true;
            }
            bool dir = f.emptyStream && !f.emptyFile;
            if (f.hasAttr && (f.attr & kAttrDirectory)) dir = true;
            e.kind = dir ? Kind::Folder : Kind::File;
            if (f.hasAttr && (f.attr & kAttrUnixExtension) && ((f.attr >> 16) & 0xF000) == 0xA000)
                e.kind = Kind::Link;
            if (f.emptyStream) {
                e.methodText = "";
                continue;
            }
            while (folder < s_.folders.size() && s_.folders[folder].numSub == 0) ++folder;
            if (folder >= s_.folders.size() || stream >= s_.subSizes.size())
                c.bad("more files with data than the folders hold");
            const Folder& fo = s_.folders[folder];
            e.size = s_.subSizes[stream];
            e.hasCrc = s_.subHasCrc[stream];
            e.crc32 = s_.subCrc[stream];
            e.solid = fo.numSub > 1;
            e.block = folder;
            // The coders' words as 7-Zip shows them: the folder's coders from its last to its first
            // (the output's side first: "bcj lzma2", "lzma2 7zaes")
            std::string words;
            for (size_t ki = fo.coders.size(); ki-- > 0;) {
                const Coder& k = fo.coders[ki];
                words += (words.empty() ? "" : " ") + coderWord(k.id);
                if (k.id == kCoderAes) {
                    e.encrypted = true;
                    e.encryptionText = "7zAES";
                }
                e.memoryNeed += coderMemory(k);
            }
            e.methodText = words;
            if (e.encrypted) e.sevenZip = aesChain(fo, packStart, inFolderOffset);
            uint64_t first = fo.firstPack, last = fo.firstPack + fo.packed.size();
            if (last > packStart.size()) c.bad("a folder's packed streams past the header's");
            uint64_t from = packStart[static_cast<size_t>(first)];
            uint64_t to = packStart[static_cast<size_t>(last - 1)] +
                          s_.packSizes[static_cast<size_t>(last - 1)];
            e.markStart = from;
            e.markEnd = to;
            // A folder of Copy alone holds its entries' bytes as they are, one after another: each
            // is a range of the archive, and none needs another decoded (not solid)
            bool copy = fo.coders.size() == 1 && fo.coders[0].id == 0x00 && fo.packed.size() == 1 &&
                        fo.unpackSize() == to - from;
            if (copy) {
                e.solid = false;
                e.range = e.plain = e.located = true;
                e.dataStart = from + inFolderOffset;
                e.dataEnd = e.dataStart + e.size;
                e.compressedSize = e.size;
            } else if (fo.numSub == 1 && fo.packed.size() == 1) {
                e.range = true;
                e.located = true;
                e.dataStart = from;
                e.dataEnd = to;
                e.compressedSize = to - from;
                e.plain = fo.coders.size() == 1 && fo.coders[0].id == 0x00 && to - from == e.size;
            }
            if (e.solid) info_.solid = true;
            inFolderOffset += e.size;
            if (++inFolder >= fo.numSub) {
                ++folder;
                inFolder = 0;
                inFolderOffset = 0;
            }
            ++stream;
        }
        if (stream != s_.subSizes.size()) c.bad("streams the files don't use");
    }

    static std::string hex8(uint32_t v) {
        char b[9];
        std::snprintf(b, sizeof b, "%08X", v);
        return b;
    }

    Rope a_;
    uint64_t max_;
    const Secret* secret_;
    ArchiveInfo info_;
    uint64_t dataEnd_ = 0, packedAt_ = 0;
    Streams s_;
    std::vector<File> files_;
    std::vector<Entry> entries_;
    size_t at_ = 0;
};

} // namespace

bool sevenZipSignatureAt0(const Rope& a) {
    uint8_t h[6];
    return readExact(a, 0, 6, h) && std::memcmp(h, kSig, 6) == 0;
}

std::unique_ptr<Reader> openSevenZip(const Rope& a, uint64_t maxEntries, const Secret* secret) {
    return std::make_unique<SevenZipReader>(a, maxEntries, secret);
}

} // namespace bineye::compress::archive::detail

// RAR's index (task 147; ENGINE.md, "7z and RAR"): RAR5 from RARLAB's technote (rarlab.com,
// "RAR 5.0 archive format"), and RAR 1.5 to 4.x's blocks as libarchive 3.8.9's reader reads them
// (archive_read_support_format_rar.c, BSD-2-Clause: RARLAB's own description of them, technote.txt,
// shipped with RAR 4 and isn't online any more). unRAR's source isn't read.
//
// Both are a chain of headers from the signature at 0, each with its own CRC (RAR5's CRC-32, RAR4's
// CRC-32's low 16 bits), read one at a time. A file header gives an entry; the data area after it
// is its data, as stored: a range of the archive. Service headers aren't entries: RAR5's CMT (the
// comment, UTF-8 and stored, as the technote says) and RR, RAR4's CMT, RR and its older comment and
// recovery blocks, are the archive's facts (ArchiveInfo).
//
// Refused in words: a volume of a set (the main header says so); encrypted headers (RAR5's
// archive encryption header, RAR4's MHD_PASSWORD), which hide even the names; RAR 1.4's older
// signature. Every failure names its offset.
#include "compress/archive.h"

#include "compress/archive_internal.h"
#include "core/crc32.h"
#include "text/unicode.h"

#include <algorithm>
#include <cstring>
#include <limits>
#include <string>
#include <vector>

namespace bineye::compress::archive::detail {
namespace {

constexpr uint8_t kSig4[7] = {0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x00};
constexpr uint8_t kSig5[8] = {0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x01, 0x00};
constexpr uint8_t kSig14[4] = {0x52, 0x45, 0x7E, 0x5E}; // RAR 1.4's "RE~^"

constexpr uint64_t kMaxHeader5 = uint64_t{2} << 20; // the technote's 3-byte header size
constexpr uint64_t kMaxComment = uint64_t{1} << 20; // a comment read whole, at most 1 MiB

const char* methodWord(unsigned m) {
    static const char* const w[] = {"stored", "fastest", "fast", "normal", "good", "best"};
    return m < 6 ? w[m] : nullptr;
}

std::string hex(unsigned v) {
    char b[16];
    std::snprintf(b, sizeof b, "0x%X", v);
    return b;
}

// A UTF-8 text, or false
bool utf8(const std::string& s) {
    return validUtf8(reinterpret_cast<const uint8_t*>(s.data()), s.size());
}

// ---- RAR5 ---------------------------------------------------------------------------------------

// A header's bytes, read front to back; a failure names the header's offset
class Fields {
public:
    Fields(const uint8_t* p, size_t n, uint64_t at) : p_(p), n_(n), at_(at) {}
    [[noreturn]] void bad(const std::string& what) const {
        fail(Why::RarHeader, {{"offset", num(at_)}, {"what", what}});
    }
    size_t left() const { return n_ - i_; }
    size_t pos() const { return i_; }
    void to(size_t i) { i_ = i; }
    uint8_t byte() {
        if (i_ >= n_) bad("a field runs past the header's end");
        return p_[i_++];
    }
    const uint8_t* take(size_t k) {
        if (k > n_ - i_) bad("a field runs past the header's end");
        const uint8_t* q = p_ + i_;
        i_ += k;
        return q;
    }
    uint32_t u32() { return le32(take(4)); }
    uint64_t u64() { return le64(take(8)); }
    // The technote's vint: 7 bits a byte, the low ones first, 10 bytes at most
    uint64_t vint() {
        uint64_t v = 0;
        for (int k = 0; k < 10; ++k) {
            uint8_t b = byte();
            if (k == 9 && (b & 0x7E)) bad("a number past 64 bits");
            v |= static_cast<uint64_t>(b & 0x7F) << (7 * k);
            if (!(b & 0x80)) return v;
        }
        bad("a number past 64 bits");
    }

private:
    const uint8_t* p_;
    size_t n_, i_ = 0;
    uint64_t at_;
};

// A vint read from the archive (the header's size, before its bytes are known)
bool vintAt(const Rope& a, uint64_t at, uint64_t& v, size_t& len) {
    v = 0;
    for (size_t k = 0; k < 10; ++k) {
        uint8_t b;
        if (!readExact(a, at + k, 1, &b)) return false;
        v |= static_cast<uint64_t>(b & 0x7F) << (7 * k);
        if (!(b & 0x80)) {
            len = k + 1;
            return true;
        }
    }
    len = 0;
    return true;
}

class Rar5Reader : public Reader {
public:
    Rar5Reader(const Rope& a, uint64_t maxEntries) : a_(a), max_(maxEntries) {
        info_.format = "RAR5";
        info_.hasSolid = info_.hasLocked = info_.hasRecovery = info_.hasComment = true;
        pos_ = sizeof kSig5;
    }

    bool next(Entry& e) override {
        for (;;) {
            if (ended_) return false;
            uint64_t at = pos_;
            if (at == a_.size()) fail(Why::RarNoEnd, {{"offset", num(at)}});
            uint8_t crcb[4];
            if (!readExact(a_, at, 4, crcb)) fail(Why::RarTruncated, {{"offset", num(at)}});
            uint64_t size;
            size_t len;
            if (!vintAt(a_, at + 4, size, len)) fail(Why::RarTruncated, {{"offset", num(at)}});
            if (len == 0 || len > 3 || size == 0 || size > kMaxHeader5)
                fail(Why::RarHeader,
                     {{"offset", num(at)}, {"what", "a header size of " + num(size)}});
            std::vector<uint8_t> h(len + static_cast<size_t>(size));
            if (!readExact(a_, at + 4, h.size(), h.data()))
                fail(Why::RarTruncated, {{"offset", num(at)}});
            if (crc32Update(0, h.data(), h.size()) != le32(crcb))
                fail(Why::RarHeaderCrc, {{"offset", num(at)}});
            Fields f(h.data() + len, static_cast<size_t>(size), at);
            uint64_t type = f.vint(), flags = f.vint();
            uint64_t extra = 0, data = 0;
            if (flags & 0x0001) extra = f.vint();
            if (flags & 0x0002) data = f.vint();
            if (extra > f.left()) f.bad("an extra area past the header's end");
            uint64_t dataAt = at + 4 + h.size();
            if (data > a_.size() - std::min(dataAt, a_.size()))
                fail(Why::RarTruncated, {{"offset", num(dataAt)}});
            size_t extraAt = static_cast<size_t>(size) - static_cast<size_t>(extra);
            pos_ = dataAt + data;
            if (!sawMain_ && type != 1 && type != 4) f.bad("no main archive header first");
            switch (type) {
            case 1:
                mainHeader(f, at);
                break;
            case 2:
                if (count_ >= max_) fail(Why::LimitEntries, {{"limit", num(max_)}});
                if (flags & 0x0018) f.bad("a file continued from or into another volume");
                e = Entry();
                fileHeader(f, extraAt, e, dataAt, data);
                e.ordinal = count_++;
                blockOf(e);
                return true;
            case 3:
                serviceHeader(f, extraAt, dataAt, data);
                break;
            case 4:
                info_.headersEncrypted = true;
                fail(Why::RarHeadersEncrypted, {});
            case 5:
                ended_ = true;
                return false;
            default:
                break; // a header type not known here: skipped, as the technote's records are
            }
        }
    }
    void locate(Entry&) override {}
    uint64_t position() const override { return pos_; }
    const ArchiveInfo& info() const override { return info_; }

private:
    void mainHeader(Fields& f, uint64_t) {
        uint64_t flags = f.vint();
        sawMain_ = true;
        if (flags & 0x0001) {
            uint64_t number = (flags & 0x0002) ? f.vint() : 0;
            if (number == 0) fail(Why::RarVolume, {{"number", "1"}, {"first", "1"}});
            fail(Why::RarVolume, {{"number", num(number + 1)}, {"first", "0"}});
        }
        info_.solid = (flags & 0x0004) != 0;
        info_.recovery = (flags & 0x0008) != 0;
        info_.locked = (flags & 0x0010) != 0;
    }

    // The fields file and service headers share, to the name
    struct Common {
        uint64_t fileFlags = 0, unpacked = 0, attributes = 0, compression = 0, hostOs = 0;
        bool hasMtime = false, hasCrc = false;
        uint32_t mtime = 0, crc = 0;
        std::string name;
    };

    Common common(Fields& f) {
        Common c;
        c.fileFlags = f.vint();
        c.unpacked = f.vint();
        c.attributes = f.vint();
        if (c.fileFlags & 0x0002) {
            c.hasMtime = true;
            c.mtime = f.u32();
        }
        if (c.fileFlags & 0x0004) {
            c.hasCrc = true;
            c.crc = f.u32();
        }
        c.compression = f.vint();
        c.hostOs = f.vint();
        uint64_t n = f.vint();
        if (n > f.left()) f.bad("a name past the header's end");
        const uint8_t* q = f.take(static_cast<size_t>(n));
        c.name.assign(reinterpret_cast<const char*>(q), static_cast<size_t>(n));
        return c;
    }

    void fileHeader(Fields& f, size_t extraAt, Entry& e, uint64_t dataAt, uint64_t data) {
        Common c = common(f);
        // RAR5's names are UTF-8: one that isn't is listed with its bytes (task 147 fix 1)
        if (!utf8(c.name)) e.nameError = "notUtf8";
        if (c.fileFlags & 0x0008)
            f.bad("an entry of unknown size (archived from a pipe), not read here");
        e.name = c.name;
        e.size = c.unpacked;
        e.hasCrc = c.hasCrc;
        e.crc32 = c.crc;
        e.compressedSize = data;
        bool dir = (c.fileFlags & 0x0001) != 0;
        e.kind = dir ? Kind::Folder : Kind::File;
        unsigned version = static_cast<unsigned>(c.compression & 0x3F);
        bool solid = (c.compression & 0x40) != 0;
        fileSolid_ = solid;
        unsigned method = static_cast<unsigned>((c.compression >> 7) & 7);
        unsigned n = static_cast<unsigned>((c.compression >> 10) & 0x1F);
        uint64_t dict = n < 40 ? (uint64_t{128} << 10) << n : UINT64_MAX;
        if (version == 1 && n < 40) dict += (dict / 32) * ((c.compression >> 15) & 0x1F);
        e.version = version == 0 ? "5.0" : version == 1 ? "7.0" : num(version);
        const char* w = methodWord(method);
        e.methodText = w ? w : num(method);
        if (!dir) e.memoryNeed = method ? dict : 0;
        e.solid = solid || info_.solid;
        if (c.hasMtime) {
            e.modified = isoUtc(static_cast<int64_t>(c.mtime));
            e.utc = true;
        }
        extras(f, extraAt, e);
        e.range = true;
        e.located = true;
        e.dataStart = dataAt;
        e.dataEnd = dataAt + data;
        e.plain = method == 0 && !e.encrypted && data == e.size && e.kind == Kind::File;
    }

    // The extra area's records: encryption, the time, a redirection (a link); the others skipped
    void extras(Fields& f, size_t from, Entry& e) {
        f.to(from);
        while (f.left()) {
            uint64_t size = f.vint();
            if (size == 0 || size > f.left()) f.bad("an extra record past the header's end");
            size_t end = f.pos() + static_cast<size_t>(size);
            uint64_t type = f.vint();
            if (type == 0x01) {
                e.encrypted = true;
                e.encryptionText = "RAR5 AES-256";
            } else if (type == 0x03) {
                uint64_t fl = f.vint();
                if (fl & 0x0002) {
                    if (fl & 0x0001) {
                        uint32_t t = f.u32();
                        uint32_t ns = 0;
                        if (fl & 0x0010) {
                            // the nanoseconds come after the three times
                            size_t back = f.pos();
                            size_t skip = ((fl & 0x0004) ? 4 : 0) + ((fl & 0x0008) ? 4 : 0);
                            f.take(skip);
                            ns = f.u32();
                            f.to(back);
                        }
                        std::string frac;
                        if (ns) {
                            if (ns >= 1000000000) f.bad("nanoseconds past a second");
                            char b[24];
                            std::snprintf(b, sizeof b, "%09u", ns);
                            frac = b;
                            while (frac.back() == '0') frac.pop_back();
                        }
                        e.modified = isoUtc(static_cast<int64_t>(t), frac);
                    } else {
                        e.modified = filetime(f.u64());
                    }
                    e.utc = true;
                }
            } else if (type == 0x05) {
                uint64_t kind = f.vint();
                f.vint(); // flags
                uint64_t n = f.vint();
                if (n > end - f.pos()) f.bad("a link's target past its record");
                const uint8_t* q = f.take(static_cast<size_t>(n));
                std::string target(reinterpret_cast<const char*>(q), static_cast<size_t>(n));
                if (kind >= 1 && kind <= 5) {
                    e.kind = Kind::Link;
                    e.hasTarget = true;
                    e.target = target;
                    if (!utf8(target)) e.targetError = "notUtf8";
                }
            }
            f.to(end);
        }
    }

    static std::string filetime(uint64_t t) {
        constexpr uint64_t kTo1970 = 116444736000000000ULL;
        int64_t d = static_cast<int64_t>(t - kTo1970);
        int64_t sec = d >= 0 ? d / 10000000 : -((-d + 9999999) / 10000000);
        uint64_t frac = static_cast<uint64_t>(d - sec * 10000000);
        std::string f;
        if (frac) {
            char b[24];
            std::snprintf(b, sizeof b, "%07llu", static_cast<unsigned long long>(frac));
            f = b;
            while (f.back() == '0') f.pop_back();
        }
        return isoUtc(sec, f);
    }

    void serviceHeader(Fields& f, size_t, uint64_t dataAt, uint64_t data) {
        Common c = common(f);
        if (c.name == "CMT") {
            info_.comment = true;
            unsigned method = static_cast<unsigned>((c.compression >> 7) & 7);
            if (method != 0 || data != c.unpacked) {
                info_.commentWhy = "compressed";
            } else if (data > kMaxComment) {
                info_.commentWhy = "large";
            } else {
                std::string s(static_cast<size_t>(data), '\0');
                a_.read(dataAt, s.size(), reinterpret_cast<uint8_t*>(s.data()));
                if (c.hasCrc &&
                    crc32Update(0, reinterpret_cast<const uint8_t*>(s.data()), s.size()) != c.crc) {
                    info_.commentWhy = "crc";
                } else if (!utf8(s)) {
                    info_.commentWhy = "encoding";
                } else {
                    info_.commentRead = true;
                    info_.commentText = std::move(s);
                }
            }
        } else if (c.name == "RR") {
            info_.recovery = true;
        }
    }

    // A run of solid entries is a block, named by its first entry: an entry whose own solid bit
    // is off starts one (RAR uses the dictionary left by the entries before it only when it's on)
    void blockOf(Entry& e) {
        if (e.kind != Kind::File) return;
        if (!fileSolid_ || !started_) start_ = e.ordinal;
        started_ = true;
        e.block = start_;
    }
    bool fileSolid_ = false, started_ = false;
    uint64_t start_ = 0;

    Rope a_;
    uint64_t max_, pos_ = 0, count_ = 0;
    bool ended_ = false, sawMain_ = false;
    ArchiveInfo info_;
};

// ---- RAR 1.5 to 4.x -----------------------------------------------------------------------------

enum : uint8_t {
    kMarkHead = 0x72,
    kMainHead = 0x73,
    kFileHead = 0x74,
    kCommHead = 0x75,
    kAvHead = 0x76,
    kSubHead = 0x77,
    kProtectHead = 0x78,
    kSignHead = 0x79,
    kNewSubHead = 0x7A,
    kEndArcHead = 0x7B,
};

constexpr uint16_t kMhdVolume = 0x0001, kMhdComment = 0x0002, kMhdLock = 0x0004, kMhdSolid = 0x0008,
                   kMhdProtect = 0x0040, kMhdPassword = 0x0080, kMhdFirstVolume = 0x0100;
constexpr uint16_t kFhdSplitBefore = 0x0001, kFhdSplitAfter = 0x0002, kFhdPassword = 0x0004,
                   kFhdSolid = 0x0010, kFhdLarge = 0x0100, kFhdUnicode = 0x0200,
                   kFhdDirectory = 0x00E0;
constexpr uint16_t kLongBlock = 0x8000;

// RAR 3's encoded Unicode name (the part after the name's zero byte): its UTF-16 code units, as
// libarchive's reader decodes it (read_header). false when it doesn't decode
bool rar3Unicode(const uint8_t* p, size_t n, std::vector<uint16_t>& out) {
    size_t zero = 0;
    while (zero < n && p[zero]) ++zero;
    size_t i = zero + 1;
    if (i >= n) return false;
    uint8_t high = p[i++];
    unsigned bits = 0;
    uint8_t flags = 0;
    size_t most = n; // at most as many code units as the name has bytes
    while (i < n && out.size() < most) {
        if (!bits) {
            flags = p[i++];
            bits = 8;
        }
        bits -= 2;
        switch ((flags >> bits) & 3) {
        case 0:
            if (i >= n) return false;
            out.push_back(p[i++]);
            break;
        case 1:
            if (i >= n) return false;
            out.push_back(static_cast<uint16_t>((high << 8) | p[i++]));
            break;
        case 2:
            if (i + 1 >= n) return false;
            out.push_back(static_cast<uint16_t>(p[i] | (p[i + 1] << 8)));
            i += 2;
            break;
        case 3: {
            if (i >= n) return false;
            uint8_t length = p[i++];
            uint8_t extra = 0, hi = 0;
            if (length & 0x80) {
                if (i >= n) return false;
                extra = p[i++];
                hi = high;
            }
            for (unsigned k = (length & 0x7F) + 2; k && out.size() < most; --k) {
                size_t cp = out.size();
                if (cp >= zero) return false;
                out.push_back(
                    static_cast<uint16_t>((hi << 8) | static_cast<uint8_t>(p[cp] + extra)));
            }
            break;
        }
        }
    }
    return true;
}

bool fromUtf16(const std::vector<uint16_t>& u, std::string& s) {
    for (size_t i = 0; i < u.size(); ++i) {
        uint32_t c = u[i];
        if (c >= 0xD800 && c <= 0xDBFF) {
            if (i + 1 >= u.size() || u[i + 1] < 0xDC00 || u[i + 1] > 0xDFFF) return false;
            c = 0x10000 + ((c - 0xD800) << 10) + (u[++i] - 0xDC00);
        } else if (c >= 0xDC00 && c <= 0xDFFF) {
            return false;
        }
        unicode::append(s, c);
    }
    return true;
}

// The modification time's part of RAR's extended time (FHD_EXTTIME, after the name and the salt):
// the 100 ns past the DOS time's even second (+ 10,000,000 for its "one second more" bit), as
// libarchive's reader reads it (read_exttime); -1 when there's none
int64_t exttime(const std::vector<uint8_t>& h, size_t p, uint16_t flags) {
    if (flags & 0x0400) p += 8; // FHD_SALT
    if (!(flags & 0x1000) || p + 2 > h.size()) return -1;
    unsigned rmode = le16(h.data() + p) >> 12;
    p += 2;
    if (!(rmode & 8)) return -1;
    unsigned count = rmode & 3;
    if (p + count > h.size()) return -1;
    uint32_t rem = 0;
    for (unsigned j = 0; j < count; ++j) rem = (static_cast<uint32_t>(h[p + j]) << 16) | (rem >> 8);
    return static_cast<int64_t>(rem) + ((rmode & 4) ? 10000000 : 0);
}

// A DOS date and time, local with no zone, as ZIP's are; with the extended time's 100 ns when
// there's one (`extra`, under two seconds: the DOS time's seconds are even)
std::string dosTime(uint32_t t, int64_t extra = -1) {
    unsigned sec = (t & 0x1F) * 2;
    std::string frac;
    if (extra > 0) {
        sec += static_cast<unsigned>(extra / 10000000);
        char f[24];
        std::snprintf(f, sizeof f, "%07lld", static_cast<long long>(extra % 10000000));
        frac = f;
        while (!frac.empty() && frac.back() == '0') frac.pop_back();
    }
    char b[48];
    std::snprintf(b, sizeof b, "%04u-%02u-%02uT%02u:%02u:%02u", ((t >> 25) & 0x7F) + 1980,
                  (t >> 21) & 0x0F, (t >> 16) & 0x1F, (t >> 11) & 0x1F, (t >> 5) & 0x3F, sec);
    std::string out = b;
    if (!frac.empty()) out += "." + frac;
    return out;
}

class Rar4Reader : public Reader {
public:
    Rar4Reader(const Rope& a, uint64_t maxEntries) : a_(a), max_(maxEntries) {
        info_.format = "RAR4";
        info_.hasSolid = info_.hasLocked = info_.hasRecovery = info_.hasComment = true;
        pos_ = sizeof kSig4;
    }

    bool next(Entry& e) override {
        for (;;) {
            if (ended_) return false;
            uint64_t at = pos_;
            // An archive that ends right after an entry's data, with no end of archive block:
            // RAR before 3.0 didn't write one
            if (at == a_.size()) {
                if (!sawMain_) fail(Why::RarTruncated, {{"offset", num(at)}});
                return false;
            }
            uint8_t h7[7];
            if (!readExact(a_, at, 7, h7)) fail(Why::RarTruncated, {{"offset", num(at)}});
            uint16_t crc = le16(h7), flags = le16(h7 + 3), size = le16(h7 + 5);
            uint8_t type = h7[2];
            if (size < 7)
                fail(Why::RarHeader,
                     {{"offset", num(at)}, {"what", "a header size of " + num(size)}});
            std::vector<uint8_t> h(size);
            if (!readExact(a_, at, size, h.data())) fail(Why::RarTruncated, {{"offset", num(at)}});
            if ((crc32Update(0, h.data() + 2, h.size() - 2) & 0xFFFF) != crc &&
                !(type == kMainHead && oldMain(h)))
                fail(Why::RarHeaderCrc, {{"offset", num(at)}});
            uint64_t add = 0;
            if (flags & kLongBlock) {
                if (size < 11)
                    fail(Why::RarHeader,
                         {{"offset", num(at)}, {"what", "a block's added size past its header"}});
                add = le32(h.data() + 7);
            }
            uint64_t dataAt = at + size;
            if (type == kFileHead || type == kNewSubHead) {
                if (size < 32)
                    fail(Why::RarHeader, {{"offset", num(at)},
                                          {"what", "a file header of " + num(size) + " bytes"}});
                add = le32(h.data() + 7);
                if (flags & kFhdLarge) {
                    if (size < 40)
                        fail(Why::RarHeader, {{"offset", num(at)},
                                              {"what", "a large file's sizes past its header"}});
                    add |= static_cast<uint64_t>(le32(h.data() + 32)) << 32;
                }
            }
            if (add > a_.size() - std::min(dataAt, a_.size()))
                fail(Why::RarTruncated, {{"offset", num(dataAt)}});
            pos_ = dataAt + add;
            if (!sawMain_ && type != kMainHead)
                fail(Why::RarHeader, {{"offset", num(at)}, {"what", "no main header first"}});
            switch (type) {
            case kMainHead:
                mainHeader(h, flags, at);
                break;
            case kFileHead:
                if (count_ >= max_) fail(Why::LimitEntries, {{"limit", num(max_)}});
                if (flags & (kFhdSplitBefore | kFhdSplitAfter))
                    fail(Why::RarHeader,
                         {{"offset", num(at)},
                          {"what", "a file continued from or into another volume"}});
                e = Entry();
                fileHeader(h, flags, at, dataAt, add, e);
                e.ordinal = count_++;
                blockOf(e);
                return true;
            case kNewSubHead:
                subHeader(h, flags, at, dataAt, add);
                break;
            case kProtectHead:
                info_.recovery = true;
                break;
            case kEndArcHead:
                ended_ = true;
                return false;
            case kMarkHead:
                fail(Why::RarHeader, {{"offset", num(at)}, {"what", "a second signature"}});
            case kCommHead:
            case kAvHead:
            case kSubHead:
            case kSignHead:
            default:
                break; // skipped by their sizes, as RAR does
            }
        }
    }
    void locate(Entry&) override {}
    uint64_t position() const override { return pos_; }
    const ArchiveInfo& info() const override { return info_; }

private:
    // RAR 1.5 to 2.x put the archive comment inside the main header (MHD_COMMENT): its CRC still
    // covers the whole header
    static bool oldMain(const std::vector<uint8_t>&) { return false; }

    void mainHeader(const std::vector<uint8_t>& h, uint16_t flags, uint64_t at) {
        sawMain_ = true;
        if (h.size() < 13)
            fail(Why::RarHeader,
                 {{"offset", num(at)}, {"what", "a main header of " + num(h.size()) + " bytes"}});
        if (flags & kMhdVolume)
            fail(Why::RarVolume, {{"number", (flags & kMhdFirstVolume) ? "1" : ""},
                                  {"first", (flags & kMhdFirstVolume) ? "1" : "0"}});
        if (flags & kMhdPassword) {
            info_.headersEncrypted = true;
            fail(Why::RarHeadersEncrypted, {});
        }
        info_.solid = (flags & kMhdSolid) != 0;
        info_.locked = (flags & kMhdLock) != 0;
        info_.recovery = (flags & kMhdProtect) != 0;
        if (flags & kMhdComment) {
            // RAR 2.x's comment block inside the main header: COMM_HEAD's sizes, version, method
            info_.comment = true;
            if (h.size() >= 13 + 13 && h[13 + 2] == kCommHead) {
                const uint8_t* c = h.data() + 13;
                uint16_t csize = le16(c + 5), unp = le16(c + 7);
                uint8_t method = c[10];
                if (method != 0x30 || csize < 13 || static_cast<size_t>(13) + csize > h.size() ||
                    static_cast<size_t>(csize - 13) != unp) {
                    info_.commentWhy = "compressed";
                } else {
                    std::string s(reinterpret_cast<const char*>(c + 13), unp);
                    ascii(s);
                }
            } else {
                info_.commentWhy = "compressed";
            }
        }
    }

    // A RAR4 comment's encoding isn't stated (the creator's code page): read when it's ASCII only
    void ascii(std::string& s) {
        for (unsigned char ch : s)
            if (ch >= 0x80) {
                info_.commentWhy = "encoding";
                return;
            }
        info_.commentRead = true;
        info_.commentText = std::move(s);
    }

    void fileHeader(const std::vector<uint8_t>& h, uint16_t flags, uint64_t at, uint64_t dataAt,
                    uint64_t packed, Entry& e) {
        uint64_t unp = le32(h.data() + 11);
        uint8_t host = h[15];
        uint32_t crc = le32(h.data() + 16), time = le32(h.data() + 20);
        uint8_t ver = h[24], method = h[25];
        uint16_t nameSize = le16(h.data() + 26);
        uint32_t attr = le32(h.data() + 28);
        size_t p = 32;
        if (flags & kFhdLarge) {
            unp |= static_cast<uint64_t>(le32(h.data() + 36)) << 32;
            p = 40;
        }
        if (p + nameSize > h.size())
            fail(Why::RarHeader, {{"offset", num(at)}, {"what", "a name past its header"}});
        const uint8_t* np = h.data() + p;
        e.name = name(np, nameSize, flags, at, e.nameError);
        e.size = unp;
        e.compressedSize = packed;
        e.crc32 = crc;
        e.hasCrc = true;
        e.modified = dosTime(time, exttime(h, p + nameSize, flags));
        e.utc = false;
        e.version = num(ver / 10) + "." + num(ver % 10);
        const char* w = method >= 0x30 ? methodWord(method - 0x30) : nullptr;
        e.methodText = w ? w : hex(method);
        bool dir = (flags & kFhdDirectory) == kFhdDirectory;
        if (host <= 2 && (attr & 0x10)) dir = true;
        if (host >= 3 && host <= 5 && (attr & 0xF000) == 0x4000) dir = true;
        e.kind = dir ? Kind::Folder : Kind::File;
        if (host >= 3 && host <= 5 && (attr & 0xF000) == 0xA000) e.kind = Kind::Link;
        if (!dir && method != 0x30)
            e.memoryNeed = uint64_t{64} << 10 << ((flags & kFhdDirectory) >> 5);
        fileSolid_ = (flags & kFhdSolid) != 0;
        e.solid = fileSolid_ || info_.solid;
        if (flags & kFhdPassword) {
            e.encrypted = true;
            e.encryptionText = ver >= 29 ? "RAR 3 AES-128" : "RAR 2";
        }
        e.range = true;
        e.located = true;
        e.dataStart = dataAt;
        e.dataEnd = dataAt + packed;
        e.plain = method == 0x30 && !e.encrypted && packed == unp && e.kind == Kind::File;
    }

    // A name: RAR 3's Unicode form when the flag says so (the plain name, a zero, the encoded
    // form; UTF-8 when there's no zero), else bytes in the creator's code page, read when ASCII.
    // One that can't be read is listed with its stored bytes (task 147 fix 1): `error` says why
    std::string name(const uint8_t* p, size_t n, uint16_t flags, uint64_t at, const char*& error) {
        size_t zero = 0;
        while (zero < n && p[zero]) ++zero;
        std::string stored(reinterpret_cast<const char*>(p), n);
        if (flags & kFhdUnicode) {
            if (zero == n) {
                if (!utf8(stored)) error = "notUtf8";
                return stored;
            }
            std::vector<uint16_t> u;
            if (!rar3Unicode(p, n, u))
                fail(Why::RarHeader,
                     {{"offset", num(at)}, {"what", "a Unicode name that doesn't decode"}});
            std::string s;
            if (!fromUtf16(u, s)) {
                error = "notUtf16";
                return stored;
            }
            return s;
        }
        for (size_t i = 0; i < n; ++i)
            if (p[i] >= 0x80 || p[i] == 0) error = "codePage";
        return stored;
    }

    void subHeader(const std::vector<uint8_t>& h, uint16_t flags, uint64_t at, uint64_t dataAt,
                   uint64_t packed) {
        size_t p = (flags & kFhdLarge) ? 40 : 32;
        uint16_t nameSize = le16(h.data() + 26);
        if (p + nameSize > h.size())
            fail(Why::RarHeader, {{"offset", num(at)}, {"what", "a name past its header"}});
        std::string n(reinterpret_cast<const char*>(h.data() + p), nameSize);
        uint64_t unp = le32(h.data() + 11);
        uint8_t method = h[25];
        uint32_t crc = le32(h.data() + 16);
        if (n == "CMT") {
            info_.comment = true;
            if (method != 0x30 || packed != unp) {
                info_.commentWhy = "compressed";
            } else if (packed > kMaxComment) {
                info_.commentWhy = "large";
            } else {
                std::string s(static_cast<size_t>(packed), '\0');
                a_.read(dataAt, s.size(), reinterpret_cast<uint8_t*>(s.data()));
                if (crc32Update(0, reinterpret_cast<const uint8_t*>(s.data()), s.size()) != crc)
                    info_.commentWhy = "crc";
                else
                    ascii(s);
            }
        } else if (n == "RR") {
            info_.recovery = true;
        }
    }

    // A run of solid entries is a block, named by its first entry: an entry whose own solid bit
    // is off starts one (RAR uses the dictionary left by the entries before it only when it's on)
    void blockOf(Entry& e) {
        if (e.kind != Kind::File) return;
        if (!fileSolid_ || !started_) start_ = e.ordinal;
        started_ = true;
        e.block = start_;
    }
    bool fileSolid_ = false, started_ = false;
    uint64_t start_ = 0;

    Rope a_;
    uint64_t max_, pos_ = 0, count_ = 0;
    bool ended_ = false, sawMain_ = false;
    ArchiveInfo info_;
};

} // namespace

const char* rarSignatureAt0(const Rope& a) {
    uint8_t h[8];
    size_t n = a.read(0, sizeof h, h);
    if (n >= 8 && std::memcmp(h, kSig5, 8) == 0) return "RAR5";
    if (n >= 7 && std::memcmp(h, kSig4, 7) == 0) return "RAR4";
    return nullptr;
}

bool rar14SignatureAt0(const Rope& a) {
    uint8_t h[4];
    return readExact(a, 0, 4, h) && std::memcmp(h, kSig14, 4) == 0;
}

std::unique_ptr<Reader> openRar(const Rope& a, uint64_t maxEntries) {
    const char* kind = rarSignatureAt0(a);
    if (!kind) {
        if (rar14SignatureAt0(a)) fail(Why::RarOld, {});
        throw ArchiveError(notFormat(a, Format::Rar));
    }
    if (std::strcmp(kind, "RAR5") == 0) return std::make_unique<Rar5Reader>(a, maxEntries);
    return std::make_unique<Rar4Reader>(a, maxEntries);
}

} // namespace bineye::compress::archive::detail

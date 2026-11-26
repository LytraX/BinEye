// tar (task 141; POSIX.1-2017's ustar and pax, and GNU's long names): 512-byte headers, each one's
// checksum checked (the unsigned sum POSIX gives, or the signed one old tars wrote, as Python's
// tarfile and GNU tar take either). Sizes and times in octal, or GNU's base-256. pax's extended
// headers ('x') set the next entry's path, size, mtime and linkpath, its global ones ('g') every
// entry's after them; GNU's 'L' and 'K' give the next entry's long name and link.
//
// The end: two zero blocks (what follows them isn't read: tar pads its records with zeros); data
// that ends right after a complete entry is taken without them. Anything else is cut short, with
// its offset. Every entry is stored: its data is a range of the archive.
#include "compress/archive.h"

#include "compress/archive_internal.h"

#include <algorithm>
#include <cstring>
#include <map>
#include <optional>
#include <vector>

namespace bineye::compress::archive::detail {
namespace {

constexpr uint64_t kBlock = 512;
// The most a pax header or a GNU long name may hold: a hostile size can't make a string of
// gigabytes
constexpr uint64_t kMaxLong = uint64_t{1} << 20;

bool allZero(const uint8_t* p, size_t n) {
    for (size_t i = 0; i < n; ++i)
        if (p[i]) return false;
    return true;
}

// A field's text up to its first NUL (tarfile's nts)
std::string field(const uint8_t* p, size_t n) {
    size_t k = 0;
    while (k < n && p[k]) ++k;
    return std::string(reinterpret_cast<const char*>(p), k);
}

// A number field (tarfile's nti): octal digits up to the first NUL, spaces around them (empty is
// 0); or GNU's base-256, its first byte 0x80 (positive) or 0xFF (negative, two's complement)
std::optional<int64_t> number(const uint8_t* p, size_t n) {
    if (p[0] == 0x80 || p[0] == 0xFF) {
        bool neg = p[0] == 0xFF;
        uint64_t v = 0;
        for (size_t i = 1; i < n; ++i) {
            uint8_t b = neg ? static_cast<uint8_t>(~p[i]) : p[i];
            if (v >> 55) return std::nullopt; // past 63 bits
            v = (v << 8) | b;
        }
        if (v >> 63) return std::nullopt;
        // -(256^(n-1) - x) for the negative form: ~x's value plus one
        return neg ? -static_cast<int64_t>(v) - 1 : static_cast<int64_t>(v);
    }
    std::string s = field(p, n);
    auto ws = [](char c) { return c == ' ' || (c >= '\t' && c <= '\r'); };
    size_t b = 0, e = s.size();
    while (b < e && ws(s[b])) ++b;
    while (e > b && ws(s[e - 1])) --e;
    uint64_t v = 0;
    for (size_t i = b; i < e; ++i) {
        if (s[i] < '0' || s[i] > '7') return std::nullopt;
        if (v >> 60) return std::nullopt;
        v = v * 8 + static_cast<uint64_t>(s[i] - '0');
    }
    return static_cast<int64_t>(v);
}

// pax's mtime: [-]digits[.digits], as ISO 8601 with the fraction's digits as given
std::optional<std::string> paxTime(const std::string& s) {
    size_t i = 0;
    bool neg = false;
    if (i < s.size() && (s[i] == '-' || s[i] == '+')) neg = s[i++] == '-';
    size_t intStart = i;
    int64_t sec = 0;
    while (i < s.size() && s[i] >= '0' && s[i] <= '9') {
        if (sec > (INT64_MAX - 9) / 10) return std::nullopt;
        sec = sec * 10 + (s[i++] - '0');
    }
    if (i == intStart) return std::nullopt;
    std::string frac;
    if (i < s.size() && s[i] == '.') {
        ++i;
        size_t f = i;
        while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i;
        frac = s.substr(f, i - f);
    }
    if (i != s.size()) return std::nullopt;
    if (neg) {
        sec = -sec;
        // -1.25 is -2 and .75: the fraction's complement, a second before
        if (frac.find_first_not_of('0') != std::string::npos) {
            --sec;
            // 10^n - f: the nines' complement, plus one (f isn't 0, so no carry leaves it)
            for (char& ch : frac) ch = static_cast<char>('9' - (ch - '0'));
            for (size_t k = frac.size(); k-- > 0;) {
                if (frac[k] == '9') {
                    frac[k] = '0';
                    continue;
                }
                ++frac[k];
                break;
            }
        }
    }
    return isoUtc(sec, frac);
}

// A header's checksum: the unsigned sum POSIX gives, or the signed one old tars wrote
bool sumHolds(const uint8_t* b) {
    auto stored = number(b + 148, 8);
    uint64_t unsignedSum = 8 * 32;
    int64_t signedSum = 8 * 32;
    for (size_t i = 0; i < kBlock; ++i) {
        if (i >= 148 && i < 156) continue;
        unsignedSum += b[i];
        signedSum += static_cast<int8_t>(b[i]);
    }
    return stored && (static_cast<uint64_t>(*stored) == unsignedSum || *stored == signedSum);
}

class TarReader : public Reader {
public:
    TarReader(const Rope& a, uint64_t maxEntries) : a_(a), max_(maxEntries) {
        info_.format = "tar";
    }

    bool next(Entry& e) override {
        for (;;) {
            if (done_) return false;
            uint64_t size = a_.size();
            if (pos_ == size) {
                // Data that ends right after a complete entry; not after a pax or long header
                if (pending_) fail(Why::TarTruncated, {{"offset", num(pendingAt_)}});
                done_ = true;
                return false;
            }
            if (size - pos_ < kBlock) {
                // The first header decides whether this is a tar at all
                if (pos_ == 0) throw ArchiveError(notFormat(a_, Format::Tar));
                fail(Why::TarTruncated, {{"offset", num(pos_)}});
            }
            uint8_t b[kBlock];
            a_.read(pos_, kBlock, b);
            if (allZero(b, kBlock)) {
                if (size - pos_ < 2 * kBlock)
                    fail(Why::TarTruncated, {{"offset", num(pos_ + kBlock)}});
                uint8_t c[kBlock];
                a_.read(pos_ + kBlock, kBlock, c);
                if (!allZero(c, kBlock)) fail(Why::TarLoneZero, {{"offset", num(pos_)}});
                if (pending_) fail(Why::TarTruncated, {{"offset", num(pendingAt_)}});
                done_ = true;
                return false;
            }
            checkSum(b);
            char type = static_cast<char>(b[156]);
            auto sizeField = number(b + 124, 12);
            if (!sizeField || *sizeField < 0)
                fail(Why::TarNumber, {{"offset", num(pos_)}, {"field", "size"}});
            uint64_t dataStart = pos_ + kBlock;

            if (type == 'x' || type == 'g' || type == 'L' || type == 'K') {
                auto n = static_cast<uint64_t>(*sizeField);
                if (n > kMaxLong)
                    fail(Why::TarLong, {{"offset", num(pos_)}, {"limit", num(kMaxLong)}});
                uint64_t padded = (n + kBlock - 1) / kBlock * kBlock;
                if (size - dataStart < padded) fail(Why::TarTruncated, {{"offset", num(pos_)}});
                std::vector<uint8_t> data(static_cast<size_t>(n));
                a_.read(dataStart, data.size(), data.data());
                if (type == 'x' || type == 'g') {
                    paxRecords(data, dataStart, type == 'g' ? global_ : local_);
                    if (type == 'x') localAt_ = pos_;
                } else {
                    std::string s = field(data.data(), data.size());
                    (type == 'L' ? longName_ : longLink_) = s;
                    (type == 'L' ? longNameAt_ : longLinkAt_) = dataStart;
                }
                if (!pending_) pendingAt_ = pos_;
                pending_ = true;
                pos_ = dataStart + padded;
                continue;
            }

            if (count_ >= max_) fail(Why::LimitEntries, {{"limit", num(max_)}});
            e = Entry();
            e.header = pos_;
            // The name: GNU's long name, else ustar's prefix and name (the prefix only in a POSIX
            // ustar header: GNU's old header has other fields there)
            uint64_t nameAt = pos_;
            if (longName_) {
                e.name = *longName_;
                nameAt = longNameAt_;
            } else {
                e.name = field(b, 100);
                std::string prefix = field(b + 345, 155);
                bool posix = std::memcmp(b + 257, "ustar\0", 6) == 0;
                if (posix && !prefix.empty()) e.name = prefix + "/" + e.name;
            }
            uint64_t linkAt = pos_;
            std::string link = field(b + 157, 100);
            if (longLink_) {
                link = *longLink_;
                linkAt = longLinkAt_;
            }
            auto mtime = number(b + 136, 12);
            std::optional<std::string> paxMtime;
            uint64_t mtimeAt = 0;
            uint64_t size64 = static_cast<uint64_t>(*sizeField);
            // pax's values: the global ones, this entry's own over them; an empty value takes the
            // key away (the header's own field stands)
            std::map<std::string, std::pair<std::string, uint64_t>> pax;
            for (auto& [k, v] : global_) pax[k] = {v, globalAt_};
            for (auto& [k, v] : local_) {
                if (v.empty())
                    pax.erase(k);
                else
                    pax[k] = {v, localAt_};
            }
            for (auto& [k, va] : pax) {
                const std::string& v = va.first;
                uint64_t at = va.second;
                if (k == "path") {
                    e.name = v;
                    nameAt = at;
                } else if (k == "linkpath") {
                    link = v;
                    linkAt = at;
                } else if (k == "mtime") {
                    paxMtime = v;
                    mtimeAt = at;
                } else if (k == "size") {
                    uint64_t s = 0;
                    bool ok = !v.empty() && v.size() <= 19;
                    for (char ch : v) {
                        if (ch < '0' || ch > '9') ok = false;
                        s = s * 10 + static_cast<uint64_t>(ch - '0');
                    }
                    if (!ok) fail(Why::TarPax, {{"offset", num(at)}});
                    size64 = s;
                }
            }
            if (!validUtf8(reinterpret_cast<const uint8_t*>(e.name.data()), e.name.size()))
                fail(Why::NameNotUtf8, {{"offset", num(nameAt)}});

            // The kind (POSIX's typeflags; an unknown one is a regular file, as POSIX says)
            bool hasData = true;
            switch (type) {
            case '1':
            case '2':
                e.kind = Kind::Link;
                e.hasTarget = true;
                hasData = false;
                break;
            case '3':
            case '4':
            case '6':
                e.kind = Kind::Special;
                hasData = false;
                break;
            case '5':
                e.kind = Kind::Folder;
                hasData = false;
                break;
            case 'S':
                e.sparse = true;
                break;
            case '\0':
                // The old way of a folder: a regular file whose name ends in '/'
                if (!e.name.empty() && e.name.back() == '/') {
                    e.kind = Kind::Folder;
                    hasData = false;
                }
                break;
            default:
                break;
            }
            if (e.hasTarget) {
                if (!validUtf8(reinterpret_cast<const uint8_t*>(link.data()), link.size()))
                    fail(Why::NameNotUtf8, {{"offset", num(linkAt)}});
                e.target = link;
            }

            if (paxMtime) {
                auto t = paxTime(*paxMtime);
                if (!t) fail(Why::TarPax, {{"offset", num(mtimeAt)}});
                e.modified = *t;
            } else {
                if (!mtime) fail(Why::TarNumber, {{"offset", num(pos_)}, {"field", "mtime"}});
                e.modified = isoUtc(*mtime);
            }
            e.utc = true;
            e.size = size64;
            e.compressedSize = size64;
            uint64_t dataLen = hasData ? size64 : 0;
            uint64_t padded = (dataLen + kBlock - 1) / kBlock * kBlock;
            if (dataLen > size || padded < dataLen || size - dataStart < padded)
                fail(Why::TarTruncated, {{"offset", num(pos_)}});
            e.dataStart = dataStart;
            e.dataEnd = dataStart + dataLen;
            e.located = true;

            pos_ = dataStart + padded;
            longName_.reset();
            longLink_.reset();
            local_.clear();
            pending_ = false;
            ++count_;
            return true;
        }
    }

    void locate(Entry&) override {}

    uint64_t position() const override { return pos_; }
    const ArchiveInfo& info() const override { return info_; }

private:
    void checkSum(const uint8_t* b) {
        if (sumHolds(b)) return;
        // The first header decides whether this is a tar at all
        if (pos_ == 0) throw ArchiveError(notFormat(a_, Format::Tar));
        fail(Why::TarChecksum, {{"offset", num(pos_)}});
    }

    // "<length> <key>=<value>\n" records (POSIX.1-2017, pax, "extended header"); an empty value
    // takes the key's global value away
    void paxRecords(const std::vector<uint8_t>& d, uint64_t at,
                    std::map<std::string, std::string>& into) {
        if (&into == &global_) globalAt_ = at - kBlock;
        size_t i = 0;
        while (i < d.size()) {
            size_t k = i;
            uint64_t len = 0;
            while (k < d.size() && d[k] >= '0' && d[k] <= '9' && k - i < 19)
                len = len * 10 + (d[k++] - '0');
            bool ok = k > i && k < d.size() && d[k] == ' ' && len > k - i + 1 &&
                      len <= d.size() - i && d[i + len - 1] == '\n';
            size_t eq = k + 1;
            while (ok && eq < i + len - 1 && d[eq] != '=') ++eq;
            ok = ok && eq < i + len - 1 && eq > k + 1;
            if (!ok) fail(Why::TarPax, {{"offset", num(at + i)}});
            std::string key(reinterpret_cast<const char*>(&d[k + 1]), eq - k - 1);
            std::string value(reinterpret_cast<const char*>(&d[eq + 1]), i + len - 1 - eq - 1);
            if (!validUtf8(reinterpret_cast<const uint8_t*>(value.data()), value.size()))
                fail(Why::NameNotUtf8, {{"offset", num(at + i)}});
            if (value.empty() && &into == &global_)
                into.erase(key);
            else
                into[key] = value;
            i += static_cast<size_t>(len);
        }
    }

    Rope a_;
    ArchiveInfo info_;
    uint64_t max_;
    uint64_t pos_ = 0, count_ = 0;
    bool done_ = false, pending_ = false;
    uint64_t pendingAt_ = 0, localAt_ = 0, globalAt_ = 0, longNameAt_ = 0, longLinkAt_ = 0;
    std::optional<std::string> longName_, longLink_;
    std::map<std::string, std::string> global_, local_;
};

} // namespace

const char* tarSignature(const Rope& a) {
    uint8_t b[kBlock];
    if (!readExact(a, 0, kBlock, b) || !sumHolds(b)) return nullptr;
    if (std::memcmp(b + 257, "ustar\0", 6) == 0) return "ustar";
    if (std::memcmp(b + 257, "ustar  \0", 8) == 0) return "GNU";
    return nullptr;
}

std::unique_ptr<Reader> openTar(const Rope& a, uint64_t maxEntries) {
    return std::make_unique<TarReader>(a, maxEntries);
}

} // namespace bineye::compress::archive::detail

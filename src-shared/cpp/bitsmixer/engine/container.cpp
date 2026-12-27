#include "container.h"

#include "core/crc32.h"

#include <blake3.h>

#include <algorithm>
#include <cstring>
#include <ctime>

namespace bineye::bitsmixer::doc {

namespace {

constexpr uint32_t kLocalSig = 0x04034b50;
constexpr uint32_t kCentralSig = 0x02014b50;
constexpr uint32_t kEndSig = 0x06054b50;
constexpr uint32_t kZip64EndSig = 0x06064b50;
constexpr uint32_t kZip64LocatorSig = 0x07064b50;
constexpr uint16_t kVersion = 45; // ZIP64
constexpr uint16_t kUtf8 = 0x0800;
constexpr size_t kLocalFixed = 30, kCentralFixed = 46, kEndFixed = 22, kZip64End = 56,
                 kLocator = 20;
constexpr size_t kIoPiece = 1u << 20;

uint16_t rd16(const uint8_t* p) {
    return static_cast<uint16_t>(p[0] | p[1] << 8);
}
uint32_t rd32(const uint8_t* p) {
    return uint32_t(p[0]) | uint32_t(p[1]) << 8 | uint32_t(p[2]) << 16 | uint32_t(p[3]) << 24;
}
uint64_t rd64(const uint8_t* p) {
    return uint64_t(rd32(p)) | uint64_t(rd32(p + 4)) << 32;
}

struct Out {
    std::vector<uint8_t> b;
    void u16(uint16_t v) {
        b.push_back(static_cast<uint8_t>(v));
        b.push_back(static_cast<uint8_t>(v >> 8));
    }
    void u32(uint32_t v) {
        u16(static_cast<uint16_t>(v));
        u16(static_cast<uint16_t>(v >> 16));
    }
    void u64(uint64_t v) {
        u32(static_cast<uint32_t>(v));
        u32(static_cast<uint32_t>(v >> 32));
    }
    void str(const std::string& s) { b.insert(b.end(), s.begin(), s.end()); }
};

// a + b <= limit, without overflow
bool fits(uint64_t a, uint64_t b, uint64_t limit) {
    return a <= limit && b <= limit - a;
}

uint32_t dosNow() {
    std::time_t t = std::time(nullptr);
    std::tm tm{};
#ifdef _WIN32
    localtime_s(&tm, &t);
#else
    localtime_r(&t, &tm);
#endif
    int year = std::max(1980, tm.tm_year + 1900);
    uint32_t date = static_cast<uint32_t>((year - 1980) << 9 | (tm.tm_mon + 1) << 5 | tm.tm_mday);
    uint32_t time = static_cast<uint32_t>(tm.tm_hour << 11 | tm.tm_min << 5 | tm.tm_sec / 2);
    return date << 16 | time;
}

bool validUtf8(const std::string& s) {
    size_t i = 0;
    while (i < s.size()) {
        auto c = static_cast<uint8_t>(s[i]);
        size_t n = c < 0x80 ? 1 : (c >> 5) == 6 ? 2 : (c >> 4) == 14 ? 3 : (c >> 3) == 30 ? 4 : 0;
        if (!n || i + n > s.size()) return false;
        for (size_t k = 1; k < n; ++k) {
            if ((static_cast<uint8_t>(s[i + k]) & 0xC0) != 0x80) return false;
        }
        i += n;
    }
    return true;
}

std::string hex(const uint8_t* p, size_t n) {
    static const char* d = "0123456789abcdef";
    std::string s;
    s.reserve(n * 2);
    for (size_t i = 0; i < n; ++i) {
        s.push_back(d[p[i] >> 4]);
        s.push_back(d[p[i] & 15]);
    }
    return s;
}

} // namespace

std::string Container::nameProblem(const std::string& name, uint32_t maxBytes) {
    if (name.empty()) return "an empty name";
    if (name.size() > maxBytes) return "a name longer than " + std::to_string(maxBytes) + " bytes";
    if (name[0] == '/') return "an absolute name";
    for (char ch : name) {
        auto c = static_cast<uint8_t>(ch);
        if (c < 0x20 || c == 0x7f) return "a control byte in a name";
        if (c == '\\') return "a backslash in a name";
        if (c == ':') return "a colon in a name";
    }
    if (!validUtf8(name)) return "a name that isn't UTF-8";
    // Parts between slashes: no "." or "..", none empty but the last (a folder entry, "data/")
    size_t start = 0;
    for (;;) {
        size_t slash = name.find('/', start);
        bool last = slash == std::string::npos;
        std::string part = name.substr(start, last ? std::string::npos : slash - start);
        if (part == "." || part == "..") return "a . or .. in a name";
        if (part.empty() && !(last && start > 0)) return "an empty part in a name";
        if (last) break;
        start = slash + 1;
    }
    return {};
}

int Container::jsonDepth(const std::string& text) {
    int depth = 0, most = 0;
    bool inString = false, escaped = false;
    for (char c : text) {
        if (inString) {
            if (escaped)
                escaped = false;
            else if (c == '\\')
                escaped = true;
            else if (c == '"')
                inString = false;
            continue;
        }
        if (c == '"') {
            inString = true;
        } else if (c == '[' || c == '{') {
            most = std::max(most, ++depth);
        } else if (c == ']' || c == '}') {
            --depth;
        }
    }
    return most;
}

Container::Container(plat::File f, std::shared_ptr<const void> owner, bool writable,
                     const ContainerLimits& l)
    : file_(f), owner_(std::move(owner)), writable_(writable), limits_(l) {}

std::shared_ptr<Container> Container::open(plat::File file, std::shared_ptr<const void> owner,
                                           bool writable, const ContainerLimits& limits,
                                           OpenInfo* info) {
    std::shared_ptr<Container> c(new Container(file, std::move(owner), writable, limits));
    c->load(info);
    return c;
}

std::shared_ptr<Container> Container::create(plat::File file, std::shared_ptr<const void> owner,
                                             const ContainerLimits& limits) {
    std::shared_ptr<Container> c(new Container(file, std::move(owner), true, limits));
    if (!plat::truncateFile(file, 0)) throw writeError("emptying the new file");
    return c;
}

std::vector<Entry> Container::entries() const {
    std::lock_guard<std::mutex> l(mu_);
    return dir_;
}

std::optional<Entry> Container::find(const std::string& name) const {
    std::lock_guard<std::mutex> l(mu_);
    auto it = byName_.find(name);
    if (it == byName_.end()) return std::nullopt;
    return dir_[it->second];
}

uint64_t Container::fileSize() const {
    std::lock_guard<std::mutex> l(mu_);
    return committed_;
}

bool Container::committed() const {
    std::lock_guard<std::mutex> l(mu_);
    return committed_ > 0;
}

uint64_t Container::deadBytes() const {
    std::lock_guard<std::mutex> l(mu_);
    uint64_t live = dirBytes_;
    for (auto& e : dir_) live += e.end() - e.header;
    return committed_ > live ? committed_ - live : 0;
}

void Container::load(OpenInfo* info) {
    const uint64_t size = plat::fileLength(file_);
    OpenInfo oi;
    oi.fileSize = size;
    // The first entry names the type
    uint8_t head[kLocalFixed + 8 + 64];
    if (size < kLocalFixed + kEndFixed || !plat::readAt(file_, 0, head, kLocalFixed)) {
        throw ContainerError("notContainer", "too short for a ZIP file");
    }
    if (rd32(head) != kLocalSig) throw ContainerError("notContainer", "no ZIP header at 0");
    uint16_t nlen = rd16(head + 26), xlen = rd16(head + 28);
    uint64_t mtLen = rd32(head + 18);
    const std::string mt = kMimetype;
    if (nlen != 8 || rd16(head + 8) != 0 || mtLen != mt.size() ||
        !fits(kLocalFixed + nlen + xlen, mtLen, size)) {
        throw ContainerError("notBitsMixer", "the first entry isn't a BitsMixer mimetype");
    }
    std::vector<uint8_t> first(kLocalFixed + nlen + xlen + mtLen);
    if (!plat::readAt(file_, 0, first.data(), first.size()) ||
        std::memcmp(first.data() + kLocalFixed, kMimetypeEntry, 8) != 0 ||
        std::memcmp(first.data() + kLocalFixed + nlen + xlen, mt.data(), mt.size()) != 0) {
        throw ContainerError("notBitsMixer", "the first entry isn't a BitsMixer mimetype");
    }

    // The backward scan: the last complete end record is the last commit
    std::vector<uint8_t> buf;
    uint64_t hi = size;
    std::string firstCode, firstDetail;
    std::vector<Entry> found;
    uint64_t committed = 0, dirBytes = 0;
    bool ok = false;
    while (hi > 0 && !ok) {
        uint64_t lo = hi > kIoPiece ? hi - kIoPiece : 0;
        uint64_t readEnd = std::min<uint64_t>(size, hi + 3);
        buf.resize(static_cast<size_t>(readEnd - lo));
        if (!plat::readAt(file_, lo, buf.data(), buf.size()))
            throw ContainerError("ioError", "reading the file's tail");
        for (uint64_t p = hi; p-- > lo;) {
            size_t i = static_cast<size_t>(p - lo);
            if (i + 4 > buf.size() || rd32(buf.data() + i) != kEndSig) continue;
            if (p + kEndFixed > size) continue;
            ++oi.candidates;
            std::string code, detail;
            if (tryEnd(p, size, found, committed, dirBytes, code, detail)) {
                ok = true;
                break;
            }
            if (firstCode.empty()) {
                firstCode = code;
                firstDetail = detail;
            }
            if (oi.candidates >= limits_.maxCandidates) {
                throw ContainerError(firstCode, firstDetail + " (and " +
                                                    std::to_string(oi.candidates - 1) +
                                                    " other end records refused)");
            }
        }
        hi = lo;
    }
    if (!ok) {
        if (firstCode.empty()) throw ContainerError("noDirectory", "no end record in the file");
        throw ContainerError(firstCode, firstDetail);
    }
    oi.committed = committed;
    oi.torn = size - committed;
    if (oi.torn && writable_) {
        if (!plat::truncateFile(file_, committed) || !plat::flushFile(file_)) {
            throw writeError("cutting off the torn tail");
        }
        oi.truncated = true;
    }
    std::lock_guard<std::mutex> l(mu_);
    dir_ = std::move(found);
    byName_.clear();
    for (size_t k = 0; k < dir_.size(); ++k) byName_[dir_[k].name] = k;
    committed_ = committed;
    dirBytes_ = dirBytes;
    if (info) *info = oi;
}

bool Container::tryEnd(uint64_t pos, uint64_t size, std::vector<Entry>& out, uint64_t& committed,
                       uint64_t& dirBytes, std::string& code, std::string& detail) {
    auto fail = [&](const char* c, const std::string& d) {
        code = c;
        detail = d + " (end record at " + std::to_string(pos) + ")";
        return false;
    };
    uint8_t e[kEndFixed];
    if (!plat::readAt(file_, pos, e, kEndFixed)) return fail("ioError", "reading an end record");
    if (rd16(e + 4) != 0 || rd16(e + 6) != 0) return fail("badDirectory", "a multi-disk archive");
    uint16_t commentLen = rd16(e + 20);
    if (!fits(pos + kEndFixed, commentLen, size))
        return fail("badDirectory", "the end record runs past the file");
    uint64_t total = rd16(e + 10), cdSize = rd32(e + 12), cdOff = rd32(e + 16);
    uint64_t cdEnd = pos;
    bool zip64 = total == 0xFFFF || cdSize == 0xFFFFFFFF || cdOff == 0xFFFFFFFF;
    if (zip64) {
        if (pos < kLocator + kZip64End) return fail("badZip64", "no room for the ZIP64 records");
        uint8_t loc[kLocator];
        if (!plat::readAt(file_, pos - kLocator, loc, kLocator) || rd32(loc) != kZip64LocatorSig)
            return fail("badZip64", "no ZIP64 locator before the end record");
        uint64_t z = rd64(loc + 8);
        if (rd32(loc + 4) != 0 || rd32(loc + 16) != 1 || !fits(z, kZip64End, pos - kLocator))
            return fail("badZip64", "the ZIP64 locator points outside the file");
        uint8_t r[kZip64End];
        if (!plat::readAt(file_, z, r, kZip64End) || rd32(r) != kZip64EndSig)
            return fail("badZip64", "no ZIP64 end record where the locator points");
        uint64_t recSize = rd64(r + 4);
        if (recSize < kZip64End - 12 || !fits(z + 12, recSize, size) ||
            z + 12 + recSize != pos - kLocator)
            return fail("badZip64", "the ZIP64 end record's size");
        if (rd32(r + 16) != 0 || rd32(r + 20) != 0)
            return fail("badDirectory", "a multi-disk archive");
        total = rd64(r + 32);
        cdSize = rd64(r + 40);
        cdOff = rd64(r + 48);
        cdEnd = z;
    }
    if (!fits(cdOff, cdSize, cdEnd) || cdOff + cdSize != cdEnd)
        return fail("badDirectory", "the directory doesn't end where its end records start");
    if (cdSize > limits_.maxDirectory)
        return fail("directoryTooLarge", "a directory of " + std::to_string(cdSize) + " bytes");
    if (total > limits_.maxEntries)
        return fail("tooManyEntries", std::to_string(total) + " entries");
    if (cdSize < total * kCentralFixed)
        return fail("badDirectory", "a directory too short for its entries");

    std::vector<uint8_t> cd(static_cast<size_t>(cdSize));
    if (cdSize && !plat::readAt(file_, cdOff, cd.data(), cd.size()))
        return fail("ioError", "reading the directory");
    std::vector<Entry> list;
    list.reserve(static_cast<size_t>(total));
    std::set<std::string> names;
    size_t at = 0;
    for (uint64_t k = 0; k < total; ++k) {
        if (at + kCentralFixed > cd.size() || rd32(cd.data() + at) != kCentralSig)
            return fail("badDirectory", "entry " + std::to_string(k) + " isn't a directory entry");
        const uint8_t* h = cd.data() + at;
        Entry en;
        en.flags = rd16(h + 8);
        en.method = rd16(h + 10);
        en.dosTime = rd16(h + 12);
        en.dosDate = rd16(h + 14);
        en.crc = rd32(h + 16);
        uint64_t csize = rd32(h + 20), usize = rd32(h + 24), off = rd32(h + 42);
        uint32_t disk = rd16(h + 34);
        size_t nlen = rd16(h + 28), xlen = rd16(h + 30), clen = rd16(h + 32);
        if (at + kCentralFixed + nlen + xlen + clen > cd.size())
            return fail("badDirectory", "entry " + std::to_string(k) + " runs past the directory");
        en.name.assign(reinterpret_cast<const char*>(h + kCentralFixed), nlen);
        std::string why = nameProblem(en.name, limits_.maxNameBytes);
        if (!why.empty()) return fail("badName", why + " (entry " + std::to_string(k) + ")");
        if (!names.insert(en.name).second) return fail("duplicateName", en.name);
        // The ZIP64 extra field: the 32-bit fields at their maximum, in order
        const uint8_t* x = h + kCentralFixed + nlen;
        size_t xi = 0;
        bool needU = usize == 0xFFFFFFFF, needC = csize == 0xFFFFFFFF, needO = off == 0xFFFFFFFF,
             needD = disk == 0xFFFF;
        while (xi + 4 <= xlen) {
            uint16_t id = rd16(x + xi), len = rd16(x + xi + 2);
            if (xi + 4 + len > xlen) return fail("badZip64", en.name + ": an extra field's size");
            if (id == 0x0001) {
                const uint8_t* z = x + xi + 4;
                size_t zi = 0;
                auto take = [&](uint64_t& v, size_t n) {
                    if (zi + n > len) return false;
                    v = n == 8 ? rd64(z + zi) : rd32(z + zi);
                    zi += n;
                    return true;
                };
                uint64_t dv = 0;
                if ((needU && !take(usize, 8)) || (needC && !take(csize, 8)) ||
                    (needO && !take(off, 8)) || (needD && !take(dv, 4)))
                    return fail("badZip64", en.name + ": its ZIP64 field is too short");
                needU = needC = needO = needD = false;
                disk = static_cast<uint32_t>(dv);
            }
            xi += 4 + len;
        }
        if (needU || needC || needO) return fail("badZip64", en.name + ": no ZIP64 field");
        if (disk != 0) return fail("badDirectory", en.name + ": on another disk");
        if (en.method == 0 && csize != usize)
            return fail("badZip64", en.name + ": stored, with two sizes");
        // Its local header: inside the file, before the directory, naming the same entry
        if (!fits(off, kLocalFixed, cdOff))
            return fail("entryOutside", en.name + ": its header is past the directory");
        uint8_t lh[kLocalFixed];
        if (!plat::readAt(file_, off, lh, kLocalFixed) || rd32(lh) != kLocalSig)
            return fail("badEntry", en.name + ": no local header at its offset");
        size_t lnlen = rd16(lh + 26), lxlen = rd16(lh + 28);
        if (lnlen != nlen || !fits(off + kLocalFixed, lnlen + lxlen, cdOff))
            return fail("badEntry", en.name + ": its local header differs");
        std::string lname(lnlen, '\0');
        if (lnlen && !plat::readAt(file_, off + kLocalFixed, lname.data(), lnlen))
            return fail("ioError", "reading a local header");
        if (lname != en.name) return fail("badEntry", en.name + ": its local header differs");
        en.header = off;
        en.data = off + kLocalFixed + lnlen + lxlen;
        en.size = csize;
        en.usize = usize;
        if (!fits(en.data, en.size, cdOff))
            return fail("entryOutside", en.name + ": its bytes run past the directory");
        list.push_back(std::move(en));
        at += kCentralFixed + nlen + xlen + clen;
    }
    std::sort(list.begin(), list.end(),
              [](const Entry& a, const Entry& b) { return a.header < b.header; });
    for (size_t k = 1; k < list.size(); ++k) {
        if (list[k].header < list[k - 1].end())
            return fail("entriesOverlap", list[k - 1].name + " and " + list[k].name);
    }
    if (list.empty() || list[0].name != kMimetypeEntry || list[0].header != 0)
        return fail("notBitsMixer", "the directory doesn't start with the mimetype");
    if (!names.count(kManifestEntry)) return fail("manifestMissing", "no manifest.json");
    out = std::move(list);
    committed = pos + kEndFixed + commentLen;
    dirBytes = committed - cdOff;
    return true;
}

std::string Container::readManifest() const {
    auto e = find(kManifestEntry);
    if (!e) throw ContainerError("manifestMissing", "no manifest.json");
    if (!e->plain()) throw ContainerError("manifestUnreadable", "manifest.json isn't stored");
    if (e->size > limits_.maxManifest)
        throw ContainerError("manifestTooLarge", std::to_string(e->size) + " bytes");
    std::string text(static_cast<size_t>(e->size), '\0');
    if (e->size && !plat::readAt(file_, e->data, text.data(), text.size()))
        throw ContainerError("ioError", "reading manifest.json");
    if (crc32Update(0, reinterpret_cast<const uint8_t*>(text.data()), text.size()) != e->crc)
        throw ContainerError("manifestDamaged", "manifest.json fails its CRC");
    if (jsonDepth(text) > limits_.maxManifestDepth)
        throw ContainerError("manifestTooDeep",
                             "nested past " + std::to_string(limits_.maxManifestDepth));
    return text;
}

bool Container::readEntry(const std::string& name, uint64_t offset, uint8_t* dst, size_t n) const {
    auto e = find(name);
    if (!e || !fits(offset, n, e->size)) return false;
    return n == 0 || plat::readAt(file_, e->data + offset, dst, n);
}

// Writes entries, the manifest and the directory from `at` in `f`, about as much at a time as a
// step asks for
class Container::Writer {
public:
    Writer(const plat::File& f, uint64_t at, std::vector<Entry> keep, SaveSpec spec,
           bool withMimetype, const ContainerLimits& limits)
        : f_(f),
          limits_(limits),
          spec_(std::move(spec)),
          pos_(at),
          dir_(std::move(keep)),
          stamp_(spec_.dosStamp ? spec_.dosStamp : dosNow()) {
        NewEntry manifest;
        manifest.name = kManifestEntry;
        manifest.size = spec_.manifest.size();
        manifest.read = [this](uint64_t off, uint8_t* dst, size_t n) {
            std::memcpy(dst, spec_.manifest.data() + off, n);
            return true;
        };
        spec_.add.push_back(std::move(manifest));
        // Written twice, a name makes a container that isn't opened again: refused before a byte is
        // written
        std::set<std::string> names;
        if (withMimetype) names.insert(kMimetypeEntry);
        for (const auto& en : dir_) names.insert(en.name);
        for (const auto& ne : spec_.add) {
            if (!names.insert(ne.name).second) throw ContainerError("duplicateName", ne.name);
            total_ += ne.size;
        }
        if (withMimetype) writeMimetype();
    }
    Writer(const Writer&) = delete;
    Writer& operator=(const Writer&) = delete;

    // True once the directory is written, which commits it all
    bool step(uint64_t most) {
        uint64_t left = most;
        while (next_ < spec_.add.size()) {
            const NewEntry& ne = spec_.add[next_];
            if (!open_) begin(ne);
            while (off_ < ne.size) {
                if (!left) return false;
                size_t n = static_cast<size_t>(
                    std::min({static_cast<uint64_t>(kIoPiece), ne.size - off_, left}));
                copy(ne, n);
                left -= n;
            }
            end(ne);
            ++next_;
        }
        commit();
        return true;
    }

    uint64_t done() const { return done_; }
    uint64_t total() const { return total_; }

    SaveResult res;
    uint64_t dirBytes = 0;
    uint64_t end() const { return pos_; }
    std::vector<Entry>& dir() { return dir_; }

private:
    void put(const std::vector<uint8_t>& b) {
        if (!plat::writeAt(f_, pos_, b.data(), b.size())) throw writeError("writing the file");
        pos_ += b.size();
        res.written += b.size();
    }

    static std::vector<uint8_t> localHeader(const Entry& en, bool zip64) {
        Out o;
        o.u32(kLocalSig);
        o.u16(zip64 ? kVersion : 20);
        o.u16(en.flags);
        o.u16(en.method);
        o.u16(en.dosTime);
        o.u16(en.dosDate);
        o.u32(en.crc);
        o.u32(zip64 ? 0xFFFFFFFF : static_cast<uint32_t>(en.size));
        o.u32(zip64 ? 0xFFFFFFFF : static_cast<uint32_t>(en.usize));
        o.u16(static_cast<uint16_t>(en.name.size()));
        o.u16(zip64 ? 20 : 0);
        o.str(en.name);
        if (zip64) {
            o.u16(0x0001);
            o.u16(16);
            o.u64(en.usize);
            o.u64(en.size);
        }
        return o.b;
    }

    void writeMimetype() {
        Entry mt;
        mt.name = kMimetypeEntry;
        std::string body = kMimetype;
        mt.size = mt.usize = body.size();
        mt.crc = crc32Update(0, reinterpret_cast<const uint8_t*>(body.data()), body.size());
        mt.dosTime = static_cast<uint16_t>(stamp_);
        mt.dosDate = static_cast<uint16_t>(stamp_ >> 16);
        mt.header = pos_;
        auto h = localHeader(mt, false);
        mt.data = pos_ + h.size();
        put(h);
        put(std::vector<uint8_t>(body.begin(), body.end()));
        dir_.insert(dir_.begin(), mt);
    }

    void begin(const NewEntry& ne) {
        std::string why = nameProblem(ne.name, limits_.maxNameBytes);
        if (!why.empty()) throw ContainerError("badName", why);
        if (ne.name == kMimetypeEntry)
            throw ContainerError("badName", "mimetype is the container's");
        en_ = {};
        en_.name = ne.name;
        en_.flags = ne.stored ? static_cast<uint16_t>((ne.flags & ~8u) | kUtf8) : kUtf8;
        en_.method = ne.stored ? ne.method : 0;
        en_.size = ne.size;
        en_.usize = ne.stored ? ne.usize : ne.size;
        en_.dosTime = static_cast<uint16_t>(stamp_);
        en_.dosDate = static_cast<uint16_t>(stamp_ >> 16);
        en_.header = pos_;
        auto h = localHeader(en_, true);
        en_.data = pos_ + h.size();
        put(h);
        blake3_hasher_init(&hasher_);
        crc_ = 0;
        off_ = 0;
        open_ = true;
    }

    void copy(const NewEntry& ne, size_t n) {
        if (buf_.size() < kIoPiece) buf_.resize(kIoPiece);
        if (!ne.read(off_, buf_.data(), n))
            throw ContainerError("ioError", "reading the bytes of " + ne.name);
        if (!ne.stored) {
            blake3_hasher_update(&hasher_, buf_.data(), n);
            if (ne.mask) maskXor(*ne.mask, off_, buf_.data(), n);
        }
        crc_ = crc32Update(crc_, buf_.data(), n);
        if (!plat::writeAt(f_, pos_, buf_.data(), n)) throw writeError("writing " + ne.name);
        pos_ += n;
        res.written += n;
        off_ += n;
        done_ += n;
    }

    void end(const NewEntry& ne) {
        // A copy keeps the CRC its directory gave (a damaged entry stays as it was, never blocks
        // a save)
        en_.crc = ne.stored ? ne.storedCrc : crc_;
        // The CRC, now known, into the local header
        uint32_t hc = en_.crc;
        uint8_t c[4] = {static_cast<uint8_t>(hc), static_cast<uint8_t>(hc >> 8),
                        static_cast<uint8_t>(hc >> 16), static_cast<uint8_t>(hc >> 24)};
        if (!plat::writeAt(f_, en_.header + 14, c, 4)) throw writeError("writing " + ne.name);
        WrittenEntry w;
        w.name = ne.name;
        w.size = ne.size;
        w.crc = en_.crc;
        if (!ne.stored) {
            uint8_t out[32];
            blake3_hasher_finalize(&hasher_, out, 32);
            w.blake3 = "blake3:" + hex(out, 32);
        }
        res.entries.push_back(w);
        dir_.push_back(en_);
        open_ = false;
    }

    void commit() {
        // The data reaches the disk before the directory that names it
        if (!plat::flushFile(f_)) throw writeError("flushing the entries");

        std::sort(dir_.begin(), dir_.end(),
                  [](const Entry& a, const Entry& b) { return a.header < b.header; });
        Out cd;
        for (const auto& en : dir_) {
            bool zip64 = en.name != kMimetypeEntry;
            cd.u32(kCentralSig);
            cd.u16(kVersion);
            cd.u16(zip64 ? kVersion : 20);
            cd.u16(en.flags);
            cd.u16(en.method);
            cd.u16(en.dosTime);
            cd.u16(en.dosDate);
            cd.u32(en.crc);
            cd.u32(zip64 ? 0xFFFFFFFF : static_cast<uint32_t>(en.size));
            cd.u32(zip64 ? 0xFFFFFFFF : static_cast<uint32_t>(en.usize));
            cd.u16(static_cast<uint16_t>(en.name.size()));
            cd.u16(zip64 ? 28 : 0);
            cd.u16(0); // comment
            cd.u16(0); // disk
            cd.u16(0); // internal attributes
            cd.u32(0); // external attributes
            cd.u32(zip64 ? 0xFFFFFFFF : static_cast<uint32_t>(en.header));
            cd.str(en.name);
            if (zip64) {
                cd.u16(0x0001);
                cd.u16(24);
                cd.u64(en.usize);
                cd.u64(en.size);
                cd.u64(en.header);
            }
        }
        uint64_t cdOff = pos_, cdSize = cd.b.size();
        Out tail;
        uint64_t z = cdOff + cdSize;
        tail.u32(kZip64EndSig);
        tail.u64(kZip64End - 12);
        tail.u16(kVersion);
        tail.u16(kVersion);
        tail.u32(0);
        tail.u32(0);
        tail.u64(dir_.size());
        tail.u64(dir_.size());
        tail.u64(cdSize);
        tail.u64(cdOff);
        tail.u32(kZip64LocatorSig);
        tail.u32(0);
        tail.u64(z);
        tail.u32(1);
        tail.u32(kEndSig);
        tail.u16(0);
        tail.u16(0);
        tail.u16(0xFFFF);
        tail.u16(0xFFFF);
        tail.u32(0xFFFFFFFF);
        tail.u32(0xFFFFFFFF);
        tail.u16(0);
        cd.b.insert(cd.b.end(), tail.b.begin(), tail.b.end());
        put(cd.b);
        if (!plat::flushFile(f_)) throw writeError("flushing the directory");
        dirBytes = pos_ - cdOff;
    }

    const plat::File& f_;
    ContainerLimits limits_;
    SaveSpec spec_; // its manifest as the last entry to write
    uint64_t pos_;
    std::vector<Entry> dir_;
    uint32_t stamp_;
    uint64_t done_ = 0, total_ = 0;
    std::vector<uint8_t> buf_;
    // The entry being written: spec_.add[next_], whose header is in the file when open_
    size_t next_ = 0;
    bool open_ = false;
    Entry en_;
    uint64_t off_ = 0;
    uint32_t crc_ = 0;
    blake3_hasher hasher_;
};

SaveResult Container::save(const SaveSpec& spec) {
    std::lock_guard<std::mutex> sl(saveMu_);
    if (!writable_) throw ContainerError("readOnly", "this container was opened read-only");
    std::vector<Entry> keep;
    uint64_t at;
    bool fresh;
    {
        std::lock_guard<std::mutex> l(mu_);
        fresh = committed_ == 0;
        at = committed_;
        std::set<std::string> replaced;
        for (auto& ne : spec.add) replaced.insert(ne.name);
        for (auto& e : dir_) {
            if (e.name == kManifestEntry || spec.drop.count(e.name) || replaced.count(e.name))
                continue;
            keep.push_back(e);
        }
    }
    Writer w(file_, at, std::move(keep), spec, fresh, limits_);
    w.step(UINT64_MAX);
    const uint64_t end = w.end();
    if (plat::fileLength(file_) > end && !plat::truncateFile(file_, end))
        throw writeError("cutting the file to its end");
    {
        std::lock_guard<std::mutex> l(mu_);
        dir_ = std::move(w.dir());
        byName_.clear();
        for (size_t k = 0; k < dir_.size(); ++k) byName_[dir_[k].name] = k;
        committed_ = end;
        dirBytes_ = w.dirBytes;
    }
    SaveResult r = std::move(w.res);
    r.fileSize = end;
    r.dead = deadBytes();
    return r;
}

Compaction::Compaction(std::shared_ptr<const Container> from, plat::File dst,
                       std::shared_ptr<const void> owner, const SaveSpec& spec)
    : out_(Container::create(dst, std::move(owner), from->limits_)) {
    SaveSpec copy;
    copy.manifest = spec.manifest;
    copy.dosStamp = spec.dosStamp;
    std::set<std::string> replaced;
    for (auto& ne : spec.add) replaced.insert(ne.name);
    for (const auto& e : from->entries()) {
        if (e.name == kMimetypeEntry || e.name == kManifestEntry || spec.drop.count(e.name) ||
            replaced.count(e.name))
            continue;
        NewEntry ne;
        ne.name = e.name;
        ne.size = e.size;
        ne.stored = true;
        ne.storedCrc = e.crc;
        ne.method = e.method;
        ne.flags = e.flags;
        ne.usize = e.usize;
        // By its place, not its name: a save between two steps may leave it out of the directory,
        // and its bytes stay where they are
        ne.read = [from, at = e.data](uint64_t off, uint8_t* p, size_t n) {
            return plat::readAt(from->file_, at + off, p, n);
        };
        copy.add.push_back(std::move(ne));
    }
    for (auto& ne : spec.add) copy.add.push_back(ne);
    writer_ = std::make_unique<Container::Writer>(out_->file_, 0, std::vector<Entry>{},
                                                  std::move(copy), true, out_->limits_);
}

Compaction::~Compaction() = default;

uint64_t Compaction::done() const {
    return writer_->done();
}
uint64_t Compaction::total() const {
    return writer_->total();
}

std::shared_ptr<Container> Compaction::step(uint64_t most, SaveResult* result) {
    if (!writer_->step(most)) return nullptr;
    {
        std::lock_guard<std::mutex> l(out_->mu_);
        out_->dir_ = std::move(writer_->dir());
        for (size_t k = 0; k < out_->dir_.size(); ++k) out_->byName_[out_->dir_[k].name] = k;
        out_->committed_ = writer_->end();
        out_->dirBytes_ = writer_->dirBytes;
    }
    if (result) {
        *result = std::move(writer_->res);
        result->fileSize = writer_->end();
        result->dead = out_->deadBytes();
    }
    return out_;
}

} // namespace bineye::bitsmixer::doc

// Parse media's HEIF reader: HEIC and AVIF, on the ISOBMFF box reader. ftyp's brands;
// meta's hdlr, pitm, iinf and its infe (versions 2 and 3), iloc (versions 0 to 2, its extents),
// iref (thmb, cdsc, auxl, dimg...), iprp's ipco and ipma; the properties ispe, pixi, colr (nclx or
// an ICC profile), irot and imir; the Exif item (its 4-byte offset to the TIFF header, then the
// TIFF reader) and the XMP item (by its MIME type). No image data is read or decoded. ISO/IEC
// 14496-12 for the boxes; HEIF's own boxes as the public documents describe them (SOURCES.md).
#include "media/internal.h"
#include "media/isobmff.h"

#include <algorithm>
#include <map>

namespace bineye::media {
namespace {

using isobmff::Box;
using isobmff::Read;

struct Extent {
    uint64_t offset = 0, length = 0;
};

struct Item {
    uint32_t id = 0;
    std::string type, name, contentType;
    bool hidden = false;
    uint16_t protection = 0;
    // From iloc
    bool located = false;
    int construction = 0;
    uint64_t baseOffset = 0;
    std::vector<Extent> extents;
    // From ipma: ipco's 1-based indexes
    std::vector<uint32_t> props;
};

struct Ref {
    std::string type;
    uint32_t from = 0;
    std::vector<uint32_t> to;
};

struct Prop {
    std::string type;
    uint64_t offset = 0, size = 0; // the box
    bool ispe = false;
    uint64_t width = 0, height = 0;
    std::vector<uint64_t> pixi;
    std::string colrType;
    uint16_t primaries = 0, transfer = 0, matrix = 0;
    bool fullRange = false;
    uint64_t iccAt = 0, iccSize = 0;
    int rotation = -1, mirror = -1;
};

uint64_t sized(const uint8_t* p, int n) {
    uint64_t v = 0;
    for (int k = 0; k < n; ++k) v = (v << 8) | p[k];
    return v;
}

class Heif {
public:
    explicit Heif(Ctx& c) : c_(c), in_(c.in) {}
    void run();

private:
    bool boxData(const Box& b, std::string& out, uint64_t skip = 0) {
        if (b.dataSize() < skip || b.dataSize() - skip > kMaxInflate) return false;
        out = in_.str(b.data() + skip, static_cast<size_t>(b.dataSize() - skip));
        return true;
    }
    void ftyp(const Box& b);
    void meta(const Box& b);
    void iinf(const Box& b);
    void infe(const Box& b);
    void iloc(const Box& b);
    void iref(const Box& b);
    void iprp(const Box& b);
    void ipco(const Box& b);
    void ipma(const Box& b);
    void finish();
    Item* item(uint32_t id) {
        for (auto& i : items_)
            if (i.id == id) return &i;
        return nullptr;
    }
    // An item's bytes as one range of the file, when its extents make one: false otherwise
    bool range(const Item& it, uint64_t& at, uint64_t& n);

    Ctx& c_;
    Bytes& in_;
    std::vector<Item> items_;
    std::vector<Ref> refs_;
    std::vector<Prop> props_;
    bool hasPrimary_ = false;
    uint32_t primary_ = 0;
    std::vector<std::string> brands_;
    std::string major_;
    bool idat_ = false;
    uint64_t idatAt_ = 0, idatSize_ = 0;
};

void Heif::run() {
    const uint64_t size = in_.size();
    // The structure first: every box, nested
    isobmff::structure(c_, 0, size, 0);
    uint64_t at = 0;
    bool first = true, metaSeen = false;
    while (at < size) {
        Box b;
        Read r = isobmff::readBox(in_, at, size, b);
        if (r != Read::Ok) break; // its warning is the structure's
        if (first) {
            if (!b.is("ftyp")) throw MediaError("heifFtyp");
            ftyp(b);
            first = false;
        } else if (b.is("meta") && !metaSeen) {
            metaSeen = true;
            meta(b);
        } else if (b.is("meta")) {
            c_.say("metaTwice", at, "A second meta box at {}: not read", {at});
        }
        if (b.size == 0) break;
        at = b.end();
    }
    if (!metaSeen)
        c_.say(
            "noMeta", 0,
            "No meta box at the file's top level: no items (a sequence's tracks aren't read here)");
    finish();
}

void Heif::ftyp(const Box& b) {
    std::string d;
    if (!boxData(b, d) || d.size() < 8) throw MediaError("heifFtyp");
    major_ = fourcc(reinterpret_cast<const uint8_t*>(d.data()));
    auto& det = c_.details();
    det.string("majorBrand", major_);
    det.number("minorVersion", be32(reinterpret_cast<const uint8_t*>(d.data()) + 4));
    det.beginArray("compatibleBrands");
    brands_.push_back(major_);
    for (size_t k = 8; k + 4 <= d.size(); k += 4) {
        std::string br = fourcc(reinterpret_cast<const uint8_t*>(d.data()) + k);
        det.string("", br);
        brands_.push_back(br);
    }
    det.end();
    auto has = [&](std::initializer_list<const char*> s) {
        for (auto& br : brands_)
            for (const char* x : s)
                if (br == x) return true;
        return false;
    };
    bool sequence = major_ == "msf1" || major_ == "hevc" || major_ == "hevx" || major_ == "hevm" ||
                    major_ == "hevs" || major_ == "avis";
    if (c_.word == "avif")
        c_.mime = "image/avif";
    else if (c_.word == "heic")
        c_.mime = sequence ? "image/heic-sequence" : "image/heic";
    else
        c_.mime = sequence ? "image/heif-sequence" : "image/heif";
    (void)has;
}

void Heif::meta(const Box& m) {
    uint8_t v = 0;
    uint32_t f = 0;
    if (!isobmff::fullBox(in_, m, v, f)) {
        c_.say("box", m.offset, "The meta box at {} is too short", {m.offset});
        return;
    }
    uint64_t at = m.data() + 4;
    while (at < m.end()) {
        Box b;
        if (isobmff::readBox(in_, at, m.end(), b) != Read::Ok) break;
        if (b.is("hdlr")) {
            std::string d;
            if (boxData(b, d) && d.size() >= 12)
                c_.details().string("handler",
                                    fourcc(reinterpret_cast<const uint8_t*>(d.data()) + 8));
        } else if (b.is("pitm")) {
            uint8_t pv = 0;
            uint32_t pf = 0;
            uint8_t id[4];
            if (isobmff::fullBox(in_, b, pv, pf) && in_.read(b.data() + 4, pv == 0 ? 2 : 4, id)) {
                hasPrimary_ = true;
                primary_ = pv == 0 ? be16(id) : be32(id);
            }
        } else if (b.is("iinf")) {
            iinf(b);
        } else if (b.is("iloc")) {
            iloc(b);
        } else if (b.is("iref")) {
            iref(b);
        } else if (b.is("iprp")) {
            iprp(b);
        } else if (b.is("idat")) {
            idat_ = true;
            idatAt_ = b.data();
            idatSize_ = b.dataSize();
        }
        if (b.size == 0) break;
        at = b.end();
    }
}

void Heif::iinf(const Box& b) {
    uint8_t v = 0;
    uint32_t f = 0;
    if (!isobmff::fullBox(in_, b, v, f)) return;
    uint64_t at = b.data() + 4 + (v == 0 ? 2 : 4);
    while (at < b.end()) {
        Box e;
        if (isobmff::readBox(in_, at, b.end(), e) != Read::Ok) break;
        if (e.is("infe")) infe(e);
        if (e.size == 0) break;
        at = e.end();
    }
}

void Heif::infe(const Box& b) {
    std::string d;
    if (!boxData(b, d) || d.size() < 4) return;
    const auto* p = reinterpret_cast<const uint8_t*>(d.data());
    uint8_t v = p[0];
    uint32_t flags = (uint32_t{p[1]} << 16) | (uint32_t{p[2]} << 8) | p[3];
    Item it;
    it.hidden = flags & 1;
    size_t at = 4;
    auto str = [&](std::string& out) {
        size_t z = d.find('\0', at);
        if (z == std::string::npos) {
            out = d.substr(at);
            at = d.size();
            return false;
        }
        out = d.substr(at, z - at);
        at = z + 1;
        return true;
    };
    if (v >= 2) {
        size_t idLen = v == 2 ? 2 : 4;
        if (d.size() < at + idLen + 2 + 4) return;
        it.id = static_cast<uint32_t>(sized(p + at, static_cast<int>(idLen)));
        at += idLen;
        it.protection = be16(p + at);
        at += 2;
        it.type = fourcc(p + at, 4);
        at += 4;
        str(it.name);
        if (it.type == "mime") str(it.contentType);
    } else {
        // Versions 0 and 1: an ID, a protection index, a name, a content type
        if (d.size() < at + 4) return;
        it.id = be16(p + at);
        it.protection = be16(p + at + 2);
        at += 4;
        str(it.name);
        str(it.contentType);
        it.type = "mime";
    }
    if (!record::validUtf8(it.name)) it.name.clear();
    if (!record::validUtf8(it.contentType)) it.contentType.clear();
    c_.count();
    if (item(it.id)) {
        c_.say("itemTwice", b.offset, "The item {} is described twice (infe at {})",
               {it.id, b.offset});
        return;
    }
    items_.push_back(std::move(it));
}

void Heif::iloc(const Box& b) {
    std::string d;
    if (!boxData(b, d) || d.size() < 8) return;
    const auto* p = reinterpret_cast<const uint8_t*>(d.data());
    uint8_t v = p[0];
    if (v > 2) {
        c_.say("iloc", b.offset, "The iloc box at {} is of version {}: versions 0 to 2 are read",
               {b.offset, v});
        return;
    }
    int offSize = p[4] >> 4, lenSize = p[4] & 15, baseSize = p[5] >> 4,
        idxSize = v >= 1 ? (p[5] & 15) : 0;
    auto okSize = [](int s) { return s == 0 || s == 4 || s == 8; };
    if (!okSize(offSize) || !okSize(lenSize) || !okSize(baseSize) || !okSize(idxSize)) {
        c_.say("iloc", b.offset, "The iloc box at {} has a field size that isn't 0, 4 or 8",
               {b.offset});
        return;
    }
    size_t at = 6;
    auto need = [&](size_t n) { return at + n <= d.size(); };
    uint64_t count;
    if (v < 2) {
        if (!need(2)) return;
        count = be16(p + at);
        at += 2;
    } else {
        if (!need(4)) return;
        count = be32(p + at);
        at += 4;
    }
    c_.count(count);
    for (uint64_t i = 0; i < count; ++i) {
        size_t idLen = v < 2 ? 2 : 4;
        if (!need(idLen)) goto cut;
        {
            uint32_t id = static_cast<uint32_t>(sized(p + at, static_cast<int>(idLen)));
            at += idLen;
            int method = 0;
            if (v >= 1) {
                if (!need(2)) goto cut;
                method = p[at + 1] & 15;
                at += 2;
            }
            if (!need(2 + static_cast<size_t>(baseSize) + 2)) goto cut;
            at += 2; // data_reference_index
            uint64_t base = sized(p + at, baseSize);
            at += baseSize;
            uint64_t n = be16(p + at);
            at += 2;
            c_.count(n);
            std::vector<Extent> ex;
            for (uint64_t k = 0; k < n; ++k) {
                if (!need(static_cast<size_t>(idxSize + offSize + lenSize))) goto cut;
                at += idxSize;
                Extent e;
                e.offset = sized(p + at, offSize);
                at += offSize;
                e.length = sized(p + at, lenSize);
                at += lenSize;
                ex.push_back(e);
            }
            Item* it = item(id);
            if (!it) {
                Item fresh;
                fresh.id = id;
                items_.push_back(fresh);
                it = &items_.back();
            }
            it->located = true;
            it->construction = method;
            it->baseOffset = base;
            it->extents = std::move(ex);
        }
    }
    return;
cut:
    c_.say("iloc", b.offset, "The iloc box at {} is cut short inside its items", {b.offset});
}

void Heif::iref(const Box& b) {
    uint8_t v = 0;
    uint32_t f = 0;
    if (!isobmff::fullBox(in_, b, v, f)) return;
    size_t idLen = v == 0 ? 2 : 4;
    uint64_t at = b.data() + 4;
    while (at < b.end()) {
        Box r;
        if (isobmff::readBox(in_, at, b.end(), r) != Read::Ok) break;
        std::string d;
        if (boxData(r, d) && d.size() >= idLen + 2) {
            const auto* p = reinterpret_cast<const uint8_t*>(d.data());
            Ref ref;
            ref.type = r.name;
            ref.from = static_cast<uint32_t>(sized(p, static_cast<int>(idLen)));
            uint64_t n = be16(p + idLen);
            size_t q = idLen + 2;
            for (uint64_t k = 0; k < n && q + idLen <= d.size(); ++k, q += idLen)
                ref.to.push_back(static_cast<uint32_t>(sized(p + q, static_cast<int>(idLen))));
            refs_.push_back(std::move(ref));
        }
        if (r.size == 0) break;
        at = r.end();
    }
}

void Heif::iprp(const Box& b) {
    uint64_t at = b.data();
    while (at < b.end()) {
        Box r;
        if (isobmff::readBox(in_, at, b.end(), r) != Read::Ok) break;
        if (r.is("ipco")) ipco(r);
        if (r.is("ipma")) ipma(r);
        if (r.size == 0) break;
        at = r.end();
    }
}

void Heif::ipco(const Box& b) {
    uint64_t at = b.data();
    while (at < b.end()) {
        Box r;
        if (isobmff::readBox(in_, at, b.end(), r) != Read::Ok) break;
        Prop pr;
        pr.type = r.name;
        pr.offset = r.offset;
        pr.size = r.size;
        std::string d;
        if (r.dataSize() <= 4096 && boxData(r, d)) {
            const auto* p = reinterpret_cast<const uint8_t*>(d.data());
            if (r.is("ispe") && d.size() >= 12) {
                pr.ispe = true;
                pr.width = be32(p + 4);
                pr.height = be32(p + 8);
            } else if (r.is("pixi") && d.size() >= 5) {
                for (size_t k = 0; k < p[4] && 5 + k < d.size(); ++k) pr.pixi.push_back(p[5 + k]);
            } else if (r.is("colr") && d.size() >= 4) {
                pr.colrType = fourcc(p);
                if (pr.colrType == "nclx" && d.size() >= 11) {
                    pr.primaries = be16(p + 4);
                    pr.transfer = be16(p + 6);
                    pr.matrix = be16(p + 8);
                    pr.fullRange = p[10] & 0x80;
                }
            } else if (r.is("irot") && d.size() >= 1) {
                pr.rotation = (p[0] & 3) * 90;
            } else if (r.is("imir") && d.size() >= 1) {
                pr.mirror = p[0] & 1;
            }
        }
        if (r.is("colr") && r.dataSize() >= 4) {
            uint8_t t[4];
            in_.read(r.data(), 4, t);
            pr.colrType = fourcc(t);
            if (pr.colrType == "prof" || pr.colrType == "rICC") {
                pr.iccAt = r.data() + 4;
                pr.iccSize = r.dataSize() - 4;
            }
        }
        props_.push_back(std::move(pr));
        if (r.size == 0) break;
        at = r.end();
    }
}

void Heif::ipma(const Box& b) {
    std::string d;
    if (!boxData(b, d) || d.size() < 8) return;
    const auto* p = reinterpret_cast<const uint8_t*>(d.data());
    uint8_t v = p[0];
    uint32_t flags = (uint32_t{p[1]} << 16) | (uint32_t{p[2]} << 8) | p[3];
    uint64_t count = be32(p + 4);
    c_.count(count);
    size_t at = 8;
    size_t idLen = v < 1 ? 2 : 4;
    for (uint64_t i = 0; i < count; ++i) {
        if (at + idLen + 1 > d.size()) break;
        uint32_t id = static_cast<uint32_t>(sized(p + at, static_cast<int>(idLen)));
        at += idLen;
        uint64_t n = p[at++];
        Item* it = item(id);
        for (uint64_t k = 0; k < n; ++k) {
            uint32_t idx;
            if (flags & 1) {
                if (at + 2 > d.size()) return;
                idx = be16(p + at) & 0x7FFF;
                at += 2;
            } else {
                if (at + 1 > d.size()) return;
                idx = p[at] & 0x7F;
                at += 1;
            }
            if (it && idx) it->props.push_back(idx);
        }
    }
}

bool Heif::range(const Item& it, uint64_t& at, uint64_t& n) {
    if (it.extents.empty()) return false;
    uint64_t base;
    if (it.construction == 0) {
        base = it.baseOffset;
    } else if (it.construction == 1 && idat_) {
        base = idatAt_ + it.baseOffset;
    } else {
        return false;
    }
    // One extent, or extents one after another
    uint64_t start = 0, total = 0;
    for (size_t k = 0; k < it.extents.size(); ++k) {
        const Extent& e = it.extents[k];
        uint64_t o = base + e.offset;
        if (k == 0)
            start = o;
        else if (o != start + total)
            return false;
        total += e.length;
    }
    uint64_t limit = it.construction == 1 ? idatAt_ + idatSize_ : in_.size();
    if (start > limit || total > limit - start) return false;
    at = start;
    n = total;
    return true;
}

void Heif::finish() {
    auto& det = c_.details();
    if (hasPrimary_) det.number("primaryItem", primary_);
    // Where each item's data is, checked against the file
    for (auto& it : items_) {
        if (!it.located || it.construction != 0) continue;
        for (auto& e : it.extents) {
            uint64_t o = it.baseOffset + e.offset;
            if (o < it.baseOffset || o > in_.size() || e.length > in_.size() - o) {
                c_.say("ilocOutside", o,
                       "The item {}'s data ({,} bytes at {}) runs past the end of the file ({})",
                       {it.id, e.length, o, in_.size()});
                break;
            }
        }
    }
    std::set<uint32_t> thumbs, aux;
    for (auto& r : refs_) {
        if (r.type == "thmb") thumbs.insert(r.from);
        if (r.type == "auxl") aux.insert(r.from);
    }
    static const char* const imageTypes[] = {"hvc1", "av01", "grid", "iovl", "iden",
                                             "jpeg", "j2k1", "unci", "avc1", "vvc1"};
    uint64_t frames = 0;
    det.beginArray("items");
    for (auto& it : items_) {
        uint64_t at = 0, n = 0;
        bool whole = range(it, at, n);
        if (whole)
            det.objectAt(at, n);
        else
            det.beginObject("");
        det.number("id", it.id);
        if (!it.type.empty()) det.string("type", it.type);
        if (!it.name.empty()) det.string("name", it.name);
        if (!it.contentType.empty()) det.string("contentType", it.contentType);
        det.boolean("hidden", it.hidden);
        if (hasPrimary_ && it.id == primary_) det.boolean("primary", true);
        if (it.located) {
            det.number("construction", static_cast<uint64_t>(it.construction));
            det.beginArray("extents");
            for (auto& e : it.extents) {
                det.beginObject("");
                det.number("offset", (it.construction == 0   ? it.baseOffset
                                      : it.construction == 1 ? idatAt_ + it.baseOffset
                                                             : it.baseOffset) +
                                         e.offset);
                det.number("length", e.length);
                det.end();
            }
            det.end();
        }
        if (whole) {
            det.number("start", at);
            det.number("end", at + n);
        }
        if (!it.props.empty()) {
            det.beginArray("properties");
            for (uint32_t idx : it.props)
                if (idx <= props_.size()) det.string("", props_[idx - 1].type);
            det.end();
        }
        for (auto& r : refs_) {
            if (r.from != it.id) continue;
            det.beginArray(r.type);
            for (uint32_t t : r.to) det.number("", t);
            det.end();
        }
        det.end();
        bool image = std::find_if(std::begin(imageTypes), std::end(imageTypes), [&](const char* t) {
                         return it.type == t;
                     }) != std::end(imageTypes);
        if (image && !it.hidden && !thumbs.count(it.id) && !aux.count(it.id)) ++frames;
        // A thumbnail: a range of the file
        if (thumbs.count(it.id) && whole)
            c_.picture(at, n, "thumbnail", "heif:thmb", it.type == "jpeg" ? "image/jpeg" : "");
        // The Exif item: a 4-byte offset to its TIFF header, then the Exif block
        if (it.type == "Exif") {
            if (!whole) {
                c_.say("exifItem", 0,
                       "The Exif item {}'s data isn't one range of the file: not read", {it.id});
            } else if (n < 4) {
                c_.say("exifItem", at, "The Exif item {} is too short", {it.id});
            } else {
                uint8_t o[4];
                in_.read(at, 4, o);
                uint64_t skip = be32(o);
                if (skip > n - 4) {
                    c_.say("exifItem", at,
                           "The Exif item {}'s TIFF header offset ({}) is past its end",
                           {it.id, skip});
                } else {
                    // Its TIFF's nodes after the boxes, under a node of the item's own
                    c_.openNode("Exif item " + std::to_string(it.id), at, n);
                    parseExif(c_, at + 4 + skip, n - 4 - skip);
                    c_.closeNode();
                }
            }
        }
        if (it.type == "mime" && it.contentType == "application/rdf+xml" && !c_.xmp.present &&
            whole) {
            c_.xmp.present = true;
            c_.xmp.source = "heif:item";
            c_.xmp.offset = at;
            c_.xmp.size = std::min<uint64_t>(n, kMaxXmp);
            readXmpTags(c_, in_.str(at, static_cast<size_t>(c_.xmp.size)), at);
        }
    }
    det.end();
    if (!items_.empty()) {
        c_.image.hasFrames = true;
        c_.image.frames = frames;
    }
    // The primary item's properties: its size, depth, colour, rotation and mirror
    Item* p = hasPrimary_ ? item(primary_) : nullptr;
    if (hasPrimary_ && !p)
        c_.say("primary", 0, "The primary item {} isn't described in iinf", {primary_});
    if (!p) return;
    for (uint32_t idx : p->props) {
        if (idx == 0 || idx > props_.size()) continue;
        const Prop& pr = props_[idx - 1];
        if (pr.ispe) {
            c_.image.hasWidth = c_.image.hasHeight = true;
            c_.image.width = pr.width;
            c_.image.height = pr.height;
        }
        if (!pr.pixi.empty()) {
            bool same = std::all_of(pr.pixi.begin(), pr.pixi.end(),
                                    [&](uint64_t v) { return v == pr.pixi[0]; });
            if (same) {
                c_.image.bitDepth = std::to_string(pr.pixi[0]);
            } else {
                c_.image.bitDepth = "[";
                for (size_t k = 0; k < pr.pixi.size(); ++k)
                    c_.image.bitDepth += (k ? "," : "") + std::to_string(pr.pixi[k]);
                c_.image.bitDepth += "]";
            }
        }
        if (!pr.colrType.empty()) {
            c_.image.colorKey = "colorSpace";
            if (pr.colrType == "nclx") {
                c_.image.colorText = "nclx";
                det.beginObject("nclx");
                det.number("colourPrimaries", pr.primaries);
                det.number("transferCharacteristics", pr.transfer);
                det.number("matrixCoefficients", pr.matrix);
                det.boolean("fullRange", pr.fullRange);
                det.end();
            } else if (pr.colrType == "prof" || pr.colrType == "rICC") {
                c_.image.colorText = "ICC profile";
                if (!c_.icc.present && pr.iccSize) {
                    c_.icc.present = true;
                    c_.icc.source = "heif:colr";
                    c_.icc.offset = pr.iccAt;
                    c_.icc.size = pr.iccSize;
                    c_.icc.profileSize = pr.iccSize;
                    c_.icc.parts = 1;
                    if (pr.iccSize <= kMaxInflate)
                        readIcc(c_, in_.str(pr.iccAt, static_cast<size_t>(pr.iccSize)), pr.iccAt);
                }
            } else {
                c_.image.colorText = pr.colrType;
            }
        }
        if (pr.rotation >= 0) det.number("rotation", static_cast<uint64_t>(pr.rotation));
        if (pr.mirror >= 0) det.string("mirror", pr.mirror ? "horizontal axis" : "vertical axis");
    }
}

} // namespace

void parseHeif(Ctx& c) {
    Heif h(c);
    h.run();
}

} // namespace bineye::media

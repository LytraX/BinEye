// Parse media (task 145): Detect, the context and the record's order. media.h says the rules.
#include "media/internal.h"

#include "compress/codec.h"
#include "core/floats.h"

#include <algorithm>
#include <cstdio>
#include <limits>

namespace bineye::media {

// ---- helpers -----------------------------------------------------------------------------------

std::string hex(const uint8_t* p, size_t n) {
    static const char* d = "0123456789ABCDEF";
    std::string s;
    s.reserve(n * 2);
    for (size_t i = 0; i < n; ++i) {
        s += d[p[i] >> 4];
        s += d[p[i] & 15];
    }
    return s;
}

std::string spacedHex(const uint8_t* p, size_t n) {
    static const char* d = "0123456789ABCDEF";
    std::string s;
    for (size_t i = 0; i < n; ++i) {
        if (i) s += ' ';
        s += d[p[i] >> 4];
        s += d[p[i] & 15];
    }
    return s;
}

std::string fourcc(const uint8_t* p, size_t n) {
    for (size_t i = 0; i < n; ++i)
        if (p[i] < 0x20 || p[i] > 0x7E) return "0x" + hex(p, n);
    return std::string(reinterpret_cast<const char*>(p), n);
}

std::string exactDecimal(int64_t num, uint64_t den) {
    if (den == 0) return "";
    bool neg = num < 0;
    uint64_t n = neg ? uint64_t{0} - static_cast<uint64_t>(num) : static_cast<uint64_t>(num);
    // Reduce, then the denominator must be 2^a 5^b
    uint64_t a = n, b = den;
    while (b) {
        uint64_t t = a % b;
        a = b;
        b = t;
    }
    uint64_t g = a ? a : 1;
    uint64_t rn = n / g, rd = den / g;
    uint64_t d = rd;
    while (d % 2 == 0) d /= 2;
    while (d % 5 == 0) d /= 5;
    if (d != 1) return "";
    std::string s = std::to_string(rn / rd);
    uint64_t r = rn % rd;
    if (r) {
        s += '.';
        // rd < 2^64 and r < rd: r * 10 can overflow only for rd > 2^60, which a 32-bit field
        // can't give; the loop ends since rd divides a power of ten
        while (r) {
            r *= 10;
            s += static_cast<char>('0' + r / rd);
            r %= rd;
        }
    }
    if (neg && (rn != 0)) s = "-" + s;
    return s;
}

std::string jsonDouble(double d) {
    if (d != d || d == std::numeric_limits<double>::infinity() ||
        d == -std::numeric_limits<double>::infinity())
        return "";
    std::string s = floats::shortest(d);
    if (s == "-0") s = "0";
    return s;
}

std::string grouped(uint64_t n) {
    std::string s = std::to_string(n), out;
    int k = 0;
    for (size_t i = s.size(); i-- > 0;) {
        out += s[i];
        if (++k % 3 == 0 && i) out += ',';
    }
    std::reverse(out.begin(), out.end());
    return out;
}

std::string cutUtf8(const std::string& s, size_t max) {
    if (s.size() <= max) return s;
    size_t n = max;
    // Back to a character's first byte
    while (n > 0 && (static_cast<uint8_t>(s[n]) & 0xC0) == 0x80) --n;
    return s.substr(0, n);
}

std::string latin1(std::string_view s) {
    std::string out;
    out.reserve(s.size());
    for (unsigned char c : s) {
        if (c < 0x80) {
            out += static_cast<char>(c);
        } else {
            out += static_cast<char>(0xC0 | (c >> 6));
            out += static_cast<char>(0x80 | (c & 0x3F));
        }
    }
    return out;
}

bool inflateZlib(const std::string& in, uint64_t max, std::string& out, std::string& why) {
    out.clear();
    try {
        auto dec = compress::makeDeflateDecoder(compress::Format::Zlib);
        const auto* p = reinterpret_cast<const uint8_t*>(in.data());
        size_t left = in.size();
        uint8_t buf[16384];
        for (;;) {
            auto st = dec->decode(p, left, buf, sizeof buf);
            p += st.in;
            left -= st.in;
            if (out.size() + st.out > max) {
                why = "large";
                return false;
            }
            out.append(reinterpret_cast<const char*>(buf), st.out);
            if (left == 0 && !dec->pending()) break;
            if (st.in == 0 && st.out == 0) break;
        }
        dec->finish();
    } catch (const compress::DecodeError& e) {
        why = e.failure.why == compress::Failure::Why::Truncated ? "truncated" : "damaged";
        return false;
    } catch (const compress::MemoryError&) {
        why = "large";
        return false;
    }
    return true;
}

// ---- Detect ------------------------------------------------------------------------------------

namespace {

bool brandIn(const std::vector<std::string>& brands, std::initializer_list<const char*> set) {
    for (auto& b : brands)
        for (const char* s : set)
            if (b == s) return true;
    return false;
}

} // namespace

Detected detect(const Rope& in) {
    Detected d;
    uint8_t h[32] = {};
    uint64_t n = std::min<uint64_t>(in.size(), sizeof h);
    if (n) in.read(0, static_cast<size_t>(n), h);
    auto is = [&](size_t at, const char* s, size_t len) {
        return n >= at + len && std::memcmp(h + at, s, len) == 0;
    };
    auto set = [&](Format f, const char* w) {
        d.found = true;
        d.format = f;
        d.word = w;
        return d;
    };
    if (n >= 3 && h[0] == 0xFF && h[1] == 0xD8 && h[2] == 0xFF) return set(Format::Jpeg, "jpeg");
    if (is(0, "\x89PNG\r\n\x1A\n", 8) && is(12, "IHDR", 4)) return set(Format::Png, "png");
    if (is(0, "GIF87a", 6) || is(0, "GIF89a", 6)) return set(Format::Gif, "gif");
    if (is(0, "RIFF", 4) && is(8, "WEBP", 4)) return set(Format::Webp, "webp");
    if (is(0, "II*\0", 4) || is(0, "MM\0*", 4) || is(0, "II+\0", 4) || is(0, "MM\0+", 4))
        return set(Format::Tiff, "tiff");
    if (is(0, "BM", 2) && n >= 18) {
        uint32_t dib = le32(h + 14);
        if (dib == 12 || dib == 40 || dib == 52 || dib == 56 || dib == 64 || dib == 108 ||
            dib == 124)
            return set(Format::Bmp, "bmp");
    }
    if (is(4, "ftyp", 4) && n >= 16) {
        uint64_t size = be32(h);
        uint64_t head = 8;
        if (size == 1) {
            uint8_t l[8];
            if (in.size() < 16) return d;
            in.read(8, 8, l);
            size = be64(l);
            head = 16;
        } else if (size == 0) {
            size = in.size();
        }
        size = std::min<uint64_t>({size, in.size(), 4096});
        if (size < head + 8) return d;
        std::vector<uint8_t> box(static_cast<size_t>(size));
        in.read(0, box.size(), box.data());
        std::vector<std::string> brands;
        brands.emplace_back(reinterpret_cast<const char*>(box.data() + head), 4);
        for (uint64_t at = head + 8; at + 4 <= size; at += 4)
            brands.emplace_back(reinterpret_cast<const char*>(box.data() + at), 4);
        if (brandIn(brands, {"avif", "avis", "avio"})) return set(Format::Heif, "avif");
        if (brandIn(brands, {"heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs"}))
            return set(Format::Heif, "heic");
        if (brandIn(brands, {"mif1", "mif2", "msf1"})) return set(Format::Heif, "heif");
    }
    return d;
}

const char* formatTitle(Format f) {
    switch (f) {
    case Format::Jpeg:
        return "JPEG";
    case Format::Png:
        return "PNG";
    case Format::Gif:
        return "GIF";
    case Format::Webp:
        return "WebP";
    case Format::Tiff:
        return "TIFF";
    case Format::Bmp:
        return "BMP";
    case Format::Heif:
        return "HEIC or AVIF";
    }
    return "";
}

std::string headHex(const Rope& in) {
    uint8_t h[8];
    size_t n = static_cast<size_t>(std::min<uint64_t>(in.size(), 8));
    if (n) in.read(0, n, h);
    return spacedHex(h, n);
}

// ---- the context -------------------------------------------------------------------------------

Ctx::Ctx(const Rope& r, record::TreeRecord& record, const Options& o)
    : in(r), rec(record), opt(o) {}

void Ctx::count(uint64_t n) {
    uint64_t before = entries_;
    entries_ += n;
    if (entries_ > opt.maxEntries) throw LimitReached(opt.maxEntries);
    if (opt.checkCancel && (before >> 8) != (entries_ >> 8)) opt.checkCancel();
}

void Ctx::warn(std::string code, uint64_t offset, std::string text) {
    if (warnings.size() >= kMaxWarnings) {
        ++warningsMore;
        return;
    }
    warnings.push_back({std::move(code), offset, std::move(text)});
}

void Ctx::say(std::string_view code, uint64_t offset, const char* words,
              std::initializer_list<Arg> args) {
    if (warnings.size() >= kMaxWarnings) {
        ++warningsMore;
        return;
    }
    std::string out;
    const Arg* a = args.begin();
    for (const char* p = words; *p; ++p) {
        bool group = p[0] == '{' && p[1] == ',' && p[2] == '}';
        if ((p[0] == '{' && p[1] == '}') || group) {
            if (a != args.end()) {
                switch (a->kind) {
                case Arg::Text:
                    out.append(a->text);
                    break;
                case Arg::Char:
                    out += a->ch;
                    break;
                case Arg::Unsigned:
                    out += group ? grouped(a->u) : std::to_string(a->u);
                    break;
                case Arg::Signed:
                    out += std::to_string(a->i);
                    break;
                }
                ++a;
            }
            p += group ? 2 : 1;
        } else {
            out += *p;
        }
    }
    warnings.push_back({std::string(code), offset, std::move(out)});
}

std::string Ctx::capText(const std::string& s, size_t max, uint64_t offset,
                         const std::string& where) {
    if (s.size() <= max) return s;
    warn("textCut", offset,
         where + " is " + grouped(s.size()) + " bytes long: the record keeps its first " +
             grouped(max));
    return cutUtf8(s, max);
}

void Ctx::tag(std::string source, std::string name, std::string text) {
    for (auto& t : tags)
        if (t.source == source && t.name == name) return;
    Tag t;
    t.source = std::move(source);
    t.name = std::move(name);
    t.text = std::move(text);
    tags.push_back(std::move(t));
}

void Ctx::tagNumber(std::string source, std::string name, int64_t n) {
    for (auto& t : tags)
        if (t.source == source && t.name == name) return;
    Tag t;
    t.source = std::move(source);
    t.name = std::move(name);
    t.isNumber = true;
    t.number = n;
    tags.push_back(std::move(t));
}

void Ctx::picture(uint64_t offset, uint64_t size, std::string kind, std::string source,
                  std::string type) {
    if (pictures.size() >= kMaxPictures) return;
    pictures.push_back({offset, size, std::move(kind), std::move(source), std::move(type)});
}

record::TreeBuilder& Ctx::structure() {
    if (!structure_) {
        structure_ = std::make_unique<record::TreeBuilder>(rec);
        structure_->beginDetached("structure", true);
    }
    return *structure_;
}

record::TreeBuilder& Ctx::exif() {
    if (!exif_) {
        exif_ = std::make_unique<record::TreeBuilder>(rec);
        exif_->beginDetached("exif", false);
    }
    return *exif_;
}

record::TreeBuilder& Ctx::iptc() {
    if (!iptc_) {
        iptc_ = std::make_unique<record::TreeBuilder>(rec);
        iptc_->beginDetached("iptc", true);
    }
    return *iptc_;
}

record::TreeBuilder& Ctx::comments() {
    if (!comments_) {
        comments_ = std::make_unique<record::TreeBuilder>(rec);
        comments_->beginDetached("comments", true);
    }
    return *comments_;
}

record::TreeBuilder& Ctx::details() {
    if (!details_) {
        details_ = std::make_unique<record::TreeBuilder>(rec);
        details_->beginDetached(word, false);
    }
    return *details_;
}

void Ctx::node(const std::string& name, uint64_t offset, uint64_t size) {
    auto& s = structure();
    s.objectAt(offset, size);
    s.string("name", name);
    s.number("offset", offset);
    s.number("size", size);
    s.end();
}

void Ctx::openNode(const std::string& name, uint64_t offset, uint64_t size) {
    auto& s = structure();
    s.objectAt(offset, size);
    s.string("name", name);
    s.number("offset", offset);
    s.number("size", size);
    s.beginArray("children");
}

void Ctx::closeNode() {
    auto& s = structure();
    s.end();
    s.end();
}

void Ctx::write(ChunkSink& out) {
    // The extended XMP first: its tags go into tags. Its parts must tile [0, fullLength) exactly,
    // in their offsets' order
    int extState = 0; // 1 read, 2 not UTF-8, 3 its parts don't make it
    std::string extText;
    if (xmp.present && !xmp.guid.empty()) {
        auto parts = xmp.extended;
        insertionSort(parts, [](const auto& x, const auto& y) { return x.first < y.first; });
        uint64_t at = 0;
        bool whole = !parts.empty() && xmp.fullLength <= kMaxXmp;
        for (auto& p : parts) {
            if (!whole || p.first != at) {
                whole = false;
                break;
            }
            at += p.second.second;
        }
        if (whole && at != xmp.fullLength) whole = false;
        uint64_t first = parts.empty() ? xmp.offset : parts.front().second.first;
        if (whole) {
            extText.reserve(static_cast<size_t>(xmp.fullLength));
            for (auto& p : parts)
                extText += in.str(p.second.first, static_cast<size_t>(p.second.second));
            if (record::validUtf8(extText)) {
                extState = 1;
                readXmpTags(*this, extText, first);
            } else {
                extState = 2;
                extText.clear();
                warn("xmpNotUtf8", first,
                     "The extended XMP packet isn't UTF-8: its text is left out");
            }
        } else {
            extState = 3;
            warn("xmpExtendedParts", first,
                 "The extended XMP's parts don't make its " + grouped(xmp.fullLength) +
                     " bytes, each once: its text is left out");
        }
    }
    record::TreeBuilder root(rec);
    root.beginRoot(0, in.size());
    root.string("format", word);
    if (!mime.empty()) root.string("mime", mime);
    if (!raw.empty()) root.string("raw", raw);
    if (image.hasWidth) root.number("width", image.width);
    if (image.hasHeight) root.number("height", image.height);
    if (!image.bitDepth.empty()) {
        if (image.bitDepth[0] == '[') {
            root.beginArray("bitDepth");
            std::string v = image.bitDepth.substr(1, image.bitDepth.size() - 2);
            size_t at = 0;
            while (at <= v.size()) {
                size_t comma = v.find(',', at);
                if (comma == std::string::npos) comma = v.size();
                root.numberText("", v.substr(at, comma - at), true);
                at = comma + 1;
            }
            root.end();
        } else {
            root.numberText("bitDepth", image.bitDepth, true);
        }
    }
    if (!image.colorKey.empty()) root.string(image.colorKey, image.colorText);
    if (image.hasFrames) root.number("frames", image.frames);
    if (!image.hasResolution && exifRes.present) {
        image.hasResolution = true;
        image.resX = exifRes.x;
        image.resY = exifRes.y;
        image.resUnit = exifRes.unit;
        image.resSource = "exif";
    }
    if (image.hasResolution) {
        root.beginObject("resolution");
        auto num = [&](const char* name, const std::string& v) {
            if (!v.empty() && v[0] == '{') {
                // {"num":n,"den":d}
                root.beginObject(name);
                auto nAt = v.find("\"num\":") + 6, nEnd = v.find(',', nAt);
                auto dAt = v.find("\"den\":") + 6, dEnd = v.find('}', dAt);
                root.numberText("num", v.substr(nAt, nEnd - nAt), true);
                root.numberText("den", v.substr(dAt, dEnd - dAt), true);
                root.end();
            } else {
                root.numberText(name, v, v.find('.') == std::string::npos);
            }
        };
        num("x", image.resX);
        num("y", image.resY);
        if (!image.resUnit.empty()) root.string("unit", image.resUnit);
        if (!image.resSource.empty()) root.string("source", image.resSource);
        root.end();
    }
    if (details_) {
        details_->end();
        root.attach(details_->item());
    }
    // tags: by source, in the order each first stated one
    if (!tags.empty()) {
        root.beginObject("tags");
        std::vector<std::string> sources;
        for (auto& t : tags)
            if (std::find(sources.begin(), sources.end(), t.source) == sources.end())
                sources.push_back(t.source);
        for (auto& s : sources) {
            root.beginObject(s);
            for (auto& t : tags) {
                if (t.source != s) continue;
                if (t.isNumber)
                    root.integer(t.name, t.number);
                else
                    root.string(t.name, t.text);
            }
            root.end();
        }
        root.end();
    }
    if (exif_) {
        exif_->end();
        root.attach(exif_->item());
    }
    if (hasGps) {
        root.beginObject("gps");
        if (gps.hasLatitude) root.numberText("latitude", gps.latitude, false);
        if (gps.hasLongitude) root.numberText("longitude", gps.longitude, false);
        if (gps.hasAltitude) root.numberText("altitude", gps.altitude, false);
        if (gps.hasAltitudeRef) {
            root.number("altitudeRef", static_cast<uint64_t>(gps.altitudeRef));
            static const char* refs[] = {"above sea level", "below sea level",
                                         "above the ellipsoid", "below the ellipsoid"};
            if (gps.altitudeRef >= 0 && gps.altitudeRef < 4)
                root.string("altitudeRefMeaning", refs[gps.altitudeRef]);
        }
        if (!gps.timestamp.empty()) root.string("timestamp", gps.timestamp);
        if (!gps.date.empty()) root.string("date", gps.date);
        if (!gps.time.empty()) root.string("time", gps.time);
        root.end();
    }
    if (xmp.present) {
        root.beginObject("xmp");
        std::string packet =
            xmp.hasText ? xmp.text : in.str(xmp.offset, static_cast<size_t>(xmp.size));
        if (record::validUtf8(packet)) {
            root.string("text", packet);
        } else {
            root.null("text");
            warn("xmpNotUtf8", xmp.offset,
                 "The XMP packet at " + std::to_string(xmp.offset) +
                     " isn't UTF-8: its text is left out (its bytes are at start and end)");
        }
        root.number("start", xmp.offset);
        root.number("end", xmp.offset + xmp.size);
        root.string("source", xmp.source);
        if (!xmp.guid.empty()) {
            root.beginObject("extended");
            root.string("guid", xmp.guid);
            root.number("size", xmp.fullLength);
            root.number("parts", xmp.extended.size());
            if (extState == 1)
                root.string("text", extText);
            else
                root.null("text");
            root.end();
        }
        root.end();
    }
    if (iptc_) {
        iptc_->end();
        root.attach(iptc_->item());
    }
    if (icc.present) {
        root.beginObject("icc");
        root.number("start", icc.offset);
        root.number("end", icc.offset + icc.size);
        root.number("size", icc.profileSize);
        if (icc.parts > 1) root.number("parts", static_cast<uint64_t>(icc.parts));
        if (icc.hasDescription) root.string("description", icc.description);
        root.string("source", icc.source);
        root.end();
    }
    if (comments_) {
        comments_->end();
        root.attach(comments_->item());
    }
    if (!pictures.empty()) {
        root.beginArray("pictures");
        for (auto& p : pictures) {
            root.objectAt(p.offset, p.size);
            root.string("kind", p.kind);
            root.string("source", p.source);
            if (!p.mime.empty()) root.string("mime", p.mime);
            root.number("offset", p.offset);
            root.number("size", p.size);
            root.end();
        }
        root.end();
    }
    structure();
    structure_->end();
    root.attach(structure_->item());
    // The warnings last: writing the XMP above may add one
    if (!warnings.empty()) {
        root.beginArray("warnings");
        for (auto& w : warnings) {
            root.beginObject("");
            root.string("code", w.code);
            root.number("offset", w.offset);
            root.string("text", w.text);
            root.end();
        }
        root.end();
        if (warningsMore) root.number("warningsMore", warningsMore);
    }
    root.end();
    rec.finish(out, root.item());
}

// ---- the op's entry ----------------------------------------------------------------------------

Result parse(Format format, const Rope& in, Store& store, uint64_t budget, ChunkSink& out,
             const Options& o) {
    record::TreeRecord rec(store, in, budget);
    Ctx c(in, rec, o);
    Detected d = detect(in);
    c.word = d.found && d.format == format ? d.word : "";
    switch (format) {
    case Format::Jpeg:
        c.word = "jpeg";
        c.mime = "image/jpeg";
        parseJpeg(c);
        break;
    case Format::Png:
        c.word = "png";
        c.mime = "image/png";
        parsePng(c);
        break;
    case Format::Gif:
        c.word = "gif";
        c.mime = "image/gif";
        parseGif(c);
        break;
    case Format::Webp:
        c.word = "webp";
        c.mime = "image/webp";
        parseWebp(c);
        break;
    case Format::Tiff:
        c.word = "tiff";
        c.mime = "image/tiff";
        parseTiffFile(c);
        break;
    case Format::Bmp:
        c.word = "bmp";
        c.mime = "image/bmp";
        parseBmp(c);
        break;
    case Format::Heif:
        if (c.word.empty()) c.word = "heif";
        parseHeif(c);
        break;
    }
    c.write(out);
    Result r;
    r.format = c.word;
    for (auto& p : c.pictures) r.pictures.push_back({p.offset, p.size});
    r.touched = c.in.touched();
    return r;
}

} // namespace bineye::media

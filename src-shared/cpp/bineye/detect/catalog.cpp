#include "detect/catalog.h"

#include "compress/archive_internal.h"
#include "media/internal.h"

#include <algorithm>
#include <array>
#include <bit>
#include <cstring>

namespace bineye::detect::detail {
namespace {

using media::be16;
using media::be32;
using media::be64;
using media::le16;
using media::le32;
using media::le64;
using enum Family;
using enum Strength;
using enum Verdict;

bool within(uint64_t at, uint64_t n, uint64_t end) {
    return at <= end && n <= end - at;
}

Verdict png(Reader& in, Evidence&, Profile, std::vector<Refinement>&) {
    uint8_t h[4];
    return in.read(8, sizeof h, h) && be32(h) == 13 ? Pass : ReaderOnly;
}

Verdict bmp(Reader& in, Evidence&, Profile, std::vector<Refinement>&) {
    uint8_t h[4];
    if (!in.read(14, sizeof h, h)) return Reject;
    constexpr std::array dib{12u, 40u, 52u, 56u, 64u, 108u, 124u};
    return std::ranges::find(dib, le32(h)) != dib.end() ? Pass : Reject;
}

Verdict tiff(Reader& in, Evidence&, Profile profile, std::vector<Refinement>& children) {
    if (profile == Profile::Media) return Pass;
    uint8_t h[8];
    if (!in.read(0, sizeof h, h)) return Reject;
    if (h[2] == 43 || h[3] == 43) return Pass;
    const auto u16 = h[0] == 'I' ? le16 : be16;
    const auto u32 = h[0] == 'I' ? le32 : be32;
    uint64_t ifd = u32(h + 4);
    uint8_t count[2];
    if (ifd < 8 || !in.read(ifd, sizeof count, count)) return Pass;
    const auto n = std::min<uint32_t>(u16(count), 4096);
    for (uint32_t i = 0; i < n; ++i) {
        uint8_t entry[12];
        uint64_t at = ifd + sizeof count + i * sizeof entry;
        if (!in.read(at, sizeof entry, entry)) break;
        if (u16(entry) == 50706 && u16(entry + 2) == 1 && u32(entry + 4) == 4 && entry[8] == 1) {
            children.push_back({"dng", {at, 12}});
            break;
        }
    }
    return Pass;
}

using Brands = std::vector<std::pair<std::string_view, uint64_t>>;

bool selectBrand(const Brands& brands, std::initializer_list<std::string_view> words,
                 std::vector<Refinement>& children, std::string_view id) {
    for (const auto& [b, at] : brands) {
        if (std::ranges::find(words, b) != words.end()) {
            children.push_back({id, {at, 4}});
            return true;
        }
    }
    return false;
}

Verdict movie(Reader& in, Evidence&, Profile, std::vector<Refinement>& children) {
    uint8_t h[16];
    if (!in.read(0, 8, h)) return Reject;
    media::Bytes bytes(in);
    if (std::memcmp(h + 4, "ftyp", 4) != 0) {
        if (!media::hasMoov(bytes)) return Reject;
        children.push_back({"mov", {}});
        return Pass;
    }
    uint64_t size = be32(h), head = 8;
    if (size == 1) {
        if (!in.read(8, 8, h + 8)) return Reject;
        size = be64(h + 8);
        head = 16;
    } else if (size == 0) {
        size = in.size();
    }
    size = std::min<uint64_t>({size, in.size(), 4096});
    if (size < head + 8) return Reject;
    std::array<char, 4096> data;
    if (!in.read(0, static_cast<size_t>(size), data.data())) return Reject;
    Brands brands{{std::string_view(data.data() + head, 4), head}};
    for (uint64_t at = head + 8; at + 4 <= size; at += 4)
        brands.emplace_back(std::string_view(data.data() + at, 4), at);
    if (selectBrand(brands, {"avif", "avis", "avio"}, children, "avif") ||
        selectBrand(brands, {"heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs"},
                    children, "heic") ||
        selectBrand(brands, {"mif1", "mif2", "msf1"}, children, "heif") ||
        selectBrand(brands, {"M4A ", "M4B ", "M4P "}, children, "m4a"))
        return Pass;
    constexpr std::array<std::string_view, 24> mp4{"mp41", "mp42", "isom", "iso2", "iso3", "iso4",
                                                   "iso5", "iso6", "iso7", "iso8", "iso9", "avc1",
                                                   "dash", "msdh", "msix", "M4V ", "M4VH", "M4VP",
                                                   "mp71", "f4v ", "cmfc", "cmf2", "MSNV", "XAVC"};
    for (const auto& [b, at] : brands) {
        auto first = b.substr(0, 3);
        std::string_view id;
        if (b == "qt  ")
            id = "mov";
        else if (first == "3g2")
            id = "3g2";
        else if (first.starts_with("3g") &&
                 std::string_view("prsehmt").find(first[2]) != std::string_view::npos)
            id = "3gp";
        else if (std::ranges::find(mp4, b) != mp4.end())
            id = media::mp4TrackKinds(bytes) == 1 ? "m4a" : "mp4";
        if (!id.empty()) {
            children.push_back({id, {at, 4}});
            return Pass;
        }
    }
    return Reject;
}

Verdict ebml(Reader& in, Evidence&, Profile, std::vector<Refinement>& children) {
    media::Bytes bytes(in);
    auto type = media::ebmlDocType(bytes);
    if (type == "matroska")
        children.push_back({"mkv", {}});
    else if (type == "webm")
        children.push_back({"webm", {}});
    else
        return Reject;
    return Pass;
}

Verdict asf(Reader& in, Evidence&, Profile, std::vector<Refinement>& children) {
    media::Bytes bytes(in);
    std::string type = media::asfWord(bytes);
    if (type == "wmv") children.push_back({"wmv", {}});
    if (type == "wma") children.push_back({"wma", {}});
    return Pass;
}

bool mpegFrames(Reader& in, uint64_t at) {
    uint8_t h[4];
    media::MpegHeader first, second;
    return in.read(at, sizeof h, h) && media::mpegHeader(h, first) && first.frameSize &&
           within(at, uint64_t{first.frameSize} + 4, in.size()) &&
           in.read(at + first.frameSize, sizeof h, h) && media::mpegHeader(h, second) &&
           media::sameStream(first, second);
}

Verdict mp3(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    auto& signature = evidence.range;
    if (!mpegFrames(in, 0)) return Reject;
    signature.length = 4;
    return Pass;
}

Verdict id3(Reader& in, Evidence&, Profile profile, std::vector<Refinement>& children) {
    uint8_t h[10];
    if (!in.read(0, sizeof h, h) || h[3] < 2 || h[3] > 4 || h[4] == 0xFF ||
        ((h[6] | h[7] | h[8] | h[9]) & 0x80))
        return Reject;
    uint64_t at =
        10 + ((uint64_t{h[6]} << 21) | (uint64_t{h[7]} << 14) | (uint64_t{h[8]} << 7) | h[9]);
    if (h[3] == 4 && (h[5] & 0x10)) at += 10;
    uint8_t f[4];
    if (in.read(at, sizeof f, f) && std::memcmp(f, "fLaC", sizeof f) == 0)
        children.push_back({"flac", {at, 4}});
    else if (mpegFrames(in, at))
        children.push_back({"mp3", {at, 4}});
    else if (profile == Profile::Media)
        children.push_back({"mp3", {}});
    return Pass;
}

Verdict tar(Reader& in, Evidence&, Profile, std::vector<Refinement>&) {
    uint8_t h[512];
    return in.read(0, sizeof h, h) && compress::archive::detail::tarChecksum(h) ? Pass : Reject;
}

Verdict legacy(Reader&, Evidence&, Profile, std::vector<Refinement>&) {
    return ReaderOnly;
}

void zipMime(Reader& in, uint64_t at, std::vector<Refinement>& children) {
    uint8_t local[38];
    if (!in.read(at, sizeof local, local) || le32(local) != 0x04034b50 || (le16(local + 6) & 9) ||
        le16(local + 8) || le16(local + 26) != 8 || le16(local + 28) ||
        std::memcmp(local + 30, "mimetype", 8))
        return;
    uint32_t length = le32(local + 18);
    char mime[96];
    if (length > sizeof mime || length != le32(local + 22) ||
        !in.read(at + sizeof local, length, mime))
        return;
    auto value = std::string_view(mime, length);
    if (value == "application/epub+zip") {
        children.push_back({"epub", {at + sizeof local, length}});
    } else {
        constexpr std::string_view prefix = "application/vnd.oasis.opendocument.";
        constexpr std::array types{"text",    "spreadsheet", "presentation", "graphics", "chart",
                                   "formula", "image",       "text-master",  "database"};
        if (value.starts_with(prefix)) {
            auto type = value.substr(prefix.size());
            if (type.ends_with("-template")) type.remove_suffix(9);
            if (std::ranges::find(types, type) != types.end())
                children.push_back({"odf", {at + sizeof local, length}});
        }
    }
}

void zipNames(Reader& in, uint64_t at, uint64_t end, std::vector<Refinement>& children) {
    Range types, word, excel, slides, jar, manifest, dex;
    // The directory headers and names share a small prefix even when the directory is cached.
    const uint64_t max = std::min(end, at + std::min<uint64_t>(end - at, kMaxConfirmation));
    while (within(at, 46, max)) {
        uint8_t h[46];
        if (!in.read(at, sizeof h, h) || le32(h) != 0x02014b50) break;
        uint32_t n = le16(h + 28);
        uint32_t step = 46 + n + le16(h + 30) + le16(h + 32);
        if (!within(at, step, max)) break;
        char file[64];
        if (n <= sizeof file && in.read(at + 46, n, file)) {
            const auto name = std::string_view(file, n);
            const Range range{at + 46, n};
            if (name == "[Content_Types].xml")
                types = range;
            else if (name == "word/document.xml")
                word = range;
            else if (name == "xl/workbook.xml")
                excel = range;
            else if (name == "ppt/presentation.xml")
                slides = range;
            else if (name == "META-INF/MANIFEST.MF")
                jar = range;
            else if (name == "AndroidManifest.xml")
                manifest = range;
            else if (name == "classes.dex")
                dex = range;
        }
        at += step;
    }
    if (types.length) {
        if (word.length) children.push_back({"docx", word});
        if (excel.length) children.push_back({"xlsx", excel});
        if (slides.length) children.push_back({"pptx", slides});
    }
    if (manifest.length && dex.length)
        children.push_back({"apk", manifest});
    else if (jar.length)
        children.push_back({"jar", jar});
}

Verdict zip(Reader& in, Evidence& evidence, Profile profile, std::vector<Refinement>& children) {
    const uint64_t at = evidence.range.offset;
    uint8_t end[22];
    if (!in.read(at, sizeof end, end) || in.size() - at - sizeof end != le16(end + 20))
        return Reject;
    if (profile == Profile::Archive) return Pass;
    uint64_t areaEnd = at;
    uint64_t disk = le16(end + 4), cdDisk = le16(end + 6);
    uint64_t onDisk = le16(end + 8), total = le16(end + 10);
    uint64_t size = le32(end + 12), offset = le32(end + 16);
    uint8_t locator[20];
    if (at >= sizeof locator && in.read(at - sizeof locator, sizeof locator, locator) &&
        le32(locator) == 0x07064b50) {
        const uint64_t at64 = le64(locator + 8);
        uint8_t end64[56];
        if (le32(locator + 4) || le32(locator + 16) != 1 ||
            !within(at64, sizeof end64, at - sizeof locator) ||
            !in.read(at64, sizeof end64, end64) || le32(end64) != 0x06064b50 ||
            le64(end64 + 4) != at - sizeof locator - at64 - 12)
            return Reject;
        disk = le32(end64 + 16);
        cdDisk = le32(end64 + 20);
        onDisk = le64(end64 + 24);
        total = le64(end64 + 32);
        size = le64(end64 + 40);
        offset = le64(end64 + 48);
        areaEnd = at64;
    }
    if (disk || cdDisk || onDisk != total || !within(offset, size, areaEnd)) return Reject;
    if (total == 0) return size == 0 && offset == areaEnd ? Pass : Reject;
    if (size / 46 < total) return Reject;
    uint8_t central[46];
    const auto hasDirectory = [&](uint64_t pos) {
        return in.read(pos, sizeof central, central) && le32(central) == 0x02014b50 &&
               uint64_t{46} + le16(central + 28) + le16(central + 30) + le16(central + 32) <= size;
    };
    uint64_t shift = 0;
    if (!hasDirectory(offset)) {
        // A prepended executable shifts the directory and local headers by the same amount.
        uint64_t actual = areaEnd - size;
        if (actual == offset || !hasDirectory(actual)) return Reject;
        shift = actual - offset;
        offset = actual;
    }
    zipMime(in, shift, children);
    if (children.empty()) zipNames(in, offset, offset + size, children);
    return Pass;
}

Verdict pe(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    auto& signature = evidence.range;
    uint8_t pointer[4], coff[26];
    if (!in.read(60, sizeof pointer, pointer)) return Reject;
    uint64_t at = le32(pointer);
    if (at < 64 || !in.read(at, sizeof coff, coff)) return Reject;
    const uint64_t sections = le16(coff + 6);
    uint64_t optional = le16(coff + 20);
    const uint64_t minimum = coff[25] == 2 ? 112 : 96;
    if (!sections || optional < minimum || !within(at + 24, optional + sections * 40, in.size()))
        return Reject;
    signature = {at, 4};
    return Pass;
}

Verdict ne(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    uint8_t pointer[4], h[64];
    if (!in.read(60, sizeof pointer, pointer)) return Reject;
    const uint64_t at = le32(pointer);
    if (at < 64 || !in.read(at, sizeof h, h)) return Reject;
    const auto os = h[0x36];
    const auto entry = le16(h + 4), entrySize = le16(h + 6);
    const auto segments = le16(h + 0x1c), segmentTable = le16(h + 0x22);
    if ((os != 1 && os != 2) || entry < sizeof h || !entrySize ||
        !within(at + entry, entrySize, in.size()) ||
        (segments &&
         (segmentTable < sizeof h || !within(at + segmentTable, 8ull * segments, in.size()))))
        return Reject;
    evidence.range = {at, 2};
    return Pass;
}

Verdict linear(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    uint8_t pointer[4], h[0xac];
    if (!in.read(60, sizeof pointer, pointer)) return Reject;
    const uint64_t at = le32(pointer);
    if (at < 64 || !in.read(at, sizeof h, h)) return Reject;
    const bool lx = h[1] == 'X';
    const uint32_t headerSize = lx ? 0xc4 : sizeof h;
    const auto page = le32(h + 0x28), table = le32(h + 0x40), objects = le32(h + 0x44);
    if (le16(h + 2) || le32(h + 4) || page != 4096 || table < headerSize || !objects ||
        !within(at + table, 24ull * objects, in.size()))
        return Reject;
    evidence.range = {at, 2};
    return Pass;
}

Verdict dos(Reader& in, Evidence&, Profile, std::vector<Refinement>&) {
    uint8_t h[28];
    if (!in.complete() || !in.read(0, sizeof h, h)) return Reject;
    const auto last = le16(h + 2), pages = le16(h + 4), relocations = le16(h + 6);
    const uint32_t header = 16u * le16(h + 8), table = le16(h + 24);
    if (!pages || last >= 512 || header < sizeof h) return Reject;
    const uint64_t length = 512ull * (pages - 1) + (last ? last : 512);
    if (length != in.size() || header >= length) return Reject;
    if (!table && !relocations) return Pass;
    return table >= sizeof h && within(table, 4ull * relocations, header) ? Pass : Reject;
}

Verdict elf(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    auto& signature = evidence.range;
    uint8_t h[64];
    if (!in.read(0, 16, h)) return Reject;
    const size_t length = h[4] == 1 ? 52 : 64;
    if (!in.read(16, length - 16, h + 16)) return Reject;
    const auto u16 = h[5] == 1 ? le16 : be16;
    const auto u32 = h[5] == 1 ? le32 : be32;
    uint16_t type = u16(h + 16);
    if ((type > 4 && type < 0xfe00) || u32(h + 20) != 1 ||
        u16(h + (length == 52 ? 40 : 52)) != length)
        return Reject;
    signature.length = 7;
    evidence.byteOrder = h[5] == 1 ? "little" : "big";
    constexpr std::array types{"unspecified", "relocatable", "executable", "shared", "core"};
    evidence.objectType = type < types.size() ? types[type]
                          : type < 0xff00     ? "OS-specific"
                                              : "processor-specific";
    return Pass;
}

Verdict macho(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    uint8_t h[32];
    if (!in.read(0, 28, h)) return Reject;
    bool little = h[0] == 0xCE || h[0] == 0xCF;
    uint32_t magic = little ? le32(h) : be32(h);
    uint64_t length = magic == 0xfeedfacf ? 32 : 28;
    const auto u32 = little ? le32 : be32;
    uint32_t commands = u32(h + 16), bytes = u32(h + 20);
    if (commands > bytes / 8 || !within(length, bytes, in.size())) return Reject;
    evidence.byteOrder = little ? "little" : "big";
    return Pass;
}

Verdict fat(Reader& in, Evidence&, Profile, std::vector<Refinement>&) {
    uint8_t h[8];
    if (!in.read(0, sizeof h, h)) return Reject;
    bool little = h[0] == 0xbe || h[0] == 0xbf;
    const auto u32 = little ? le32 : be32;
    const auto u64 = little ? le64 : be64;
    bool wide = u32(h) == 0xcafebabf;
    uint64_t count = u32(h + 4), stride = wide ? 32 : 20, table = 8 + count * stride;
    if (!count || count > kMaxConfirmation / stride || table > in.size()) return Reject;
    uint8_t arch[32], thin[4];
    for (uint64_t i = 0; i < count; ++i) {
        if (!in.read(8 + i * stride, static_cast<size_t>(stride), arch)) return Reject;
        uint64_t at = wide ? u64(arch + 8) : u32(arch + 8);
        uint64_t size = wide ? u64(arch + 16) : u32(arch + 12);
        if (at < table || size < 28 || !within(at, size, in.size()) ||
            !in.read(at, sizeof thin, thin))
            return Reject;
        if (le32(thin) != 0xfeedface && le32(thin) != 0xfeedfacf && be32(thin) != 0xfeedface &&
            be32(thin) != 0xfeedfacf)
            return Reject;
    }
    return Pass;
}

Verdict java(Reader& in, Evidence&, Profile, std::vector<Refinement>&) {
    uint8_t h[11];
    if (!in.read(0, sizeof h, h)) return Reject;
    uint16_t minor = be16(h + 4), major = be16(h + 6), pool = be16(h + 8);
    uint8_t tag = h[10];
    return major >= 45 && (major < 56 || minor == 0 || minor == 65535) && pool > 1 &&
                   within(10, uint64_t{pool - 1u} * 3, in.size()) && tag >= 1 && tag <= 20 &&
                   tag != 2 && tag != 13 && tag != 14
               ? Pass
               : Reject;
}

Verdict dex(Reader& in, Evidence&, Profile, std::vector<Refinement>&) {
    uint8_t h[44];
    if (!in.read(0, sizeof h, h)) return Reject;
    constexpr std::array versions{"035", "037", "038", "039", "040", "041"};
    auto version = std::string_view(reinterpret_cast<const char*>(h + 4), 3);
    if (std::ranges::find(versions, version) == versions.end()) return Reject;
    uint32_t endian = le32(h + 40);
    if (endian != 0x12345678 && endian != 0x78563412) return Reject;
    const auto u32 = endian == 0x12345678 ? le32 : be32;
    uint32_t header = version == "041" ? 120 : 112;
    return u32(h + 36) == header && header <= u32(h + 32) && u32(h + 32) <= in.size() ? Pass
                                                                                      : Reject;
}

Verdict gzip(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    auto& signature = evidence.range;
    uint8_t h[10];
    if (!in.read(0, sizeof h, h) || h[2] != 8 || (h[3] & 0xE0)) return Reject;
    signature.length = 3;
    return Pass;
}

Verdict zlib(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    auto& signature = evidence.range;
    uint8_t h[2];
    if (!in.read(0, sizeof h, h) || h[0] >> 4 > 7 || be16(h) % 31) return Reject;
    signature.length = 2;
    return Pass;
}

Verdict bzip(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    auto& signature = evidence.range;
    uint8_t h[4];
    if (!in.read(0, sizeof h, h) || h[3] < '1' || h[3] > '9') return Reject;
    signature.length = 4;
    return Pass;
}

Verdict lzma(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    auto& signature = evidence.range;
    uint8_t h[18];
    if (!in.read(0, sizeof h, h) || h[0] >= 225 || h[13]) return Reject;
    uint32_t dict = le32(h + 1);
    if (dict < 4096 ||
        !(std::has_single_bit(dict) || (dict % 3 == 0 && std::has_single_bit(dict / 3))))
        return Reject;
    signature = {0, sizeof h};
    return Pass;
}

Verdict pem(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    constexpr size_t prefix = 11;
    uint8_t line[128];
    const auto length = static_cast<size_t>(std::min<uint64_t>(sizeof line, in.size() - prefix));
    if (!in.read(prefix, length, line)) return Reject;
    auto end = std::find_if(line, line + length, [](uint8_t c) { return c == '\n' || c == '\r'; });
    if (end == line + length || end - line <= 5 || std::memcmp(end - 5, "-----", 5)) return Reject;
    bool separator = true;
    for (auto* p = line; p != end - 5; ++p) {
        if (*p == ' ' || *p == '-') {
            if (separator) return Reject;
            separator = true;
        } else {
            if (*p < 0x21 || *p > 0x7e) return Reject;
            separator = false;
        }
    }
    if (separator) return Reject;
    evidence.range.length = static_cast<uint32_t>(end - line + prefix);
    return Pass;
}

Verdict skipZstd(Reader& in, Evidence&, Profile, std::vector<Refinement>&) {
    uint8_t n[4];
    return in.read(4, sizeof n, n) && within(8, le32(n), in.size()) ? Pass : Reject;
}

Verdict pdf(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    auto& signature = evidence.range;
    uint8_t version[3];
    if (!in.read(signature.offset + signature.length, sizeof version, version)) return Reject;
    return version[1] == '.' && ((version[0] == '1' && version[2] >= '0' && version[2] <= '7') ||
                                 (version[0] == '2' && version[2] == '0'))
               ? Pass
               : Reject;
}

Verdict dmg(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    auto& signature = evidence.range;
    uint8_t h[12];
    return in.read(signature.offset, sizeof h, h) && be32(h + 4) == 4 && be32(h + 8) == 512
               ? Pass
               : Reject;
}

// An XML P-list's signature counts where the document starts: after a UTF-8 byte order mark,
// white space, the XML declaration and comments. Found further in, the P-list sits inside other
// bytes (a signed profile's CMS wrapper, for one), which a P-list reader can't read as it is.
Verdict xmlPlist(Reader& in, Evidence& evidence, Profile, std::vector<Refinement>&) {
    const uint64_t start = evidence.range.offset;
    uint8_t text[1024];
    if (start > sizeof text || !in.read(0, static_cast<size_t>(start), text)) return Reject;
    const std::string_view s(reinterpret_cast<const char*>(text), static_cast<size_t>(start));
    size_t at = s.starts_with("\xEF\xBB\xBF") ? 3 : 0;
    auto space = [&] {
        while (at < s.size() && (s[at] == ' ' || s[at] == '\t' || s[at] == '\r' || s[at] == '\n'))
            ++at;
    };
    auto skip = [&](std::string_view open, std::string_view close) {
        if (!s.substr(at).starts_with(open)) return false;
        const size_t end = s.find(close, at + open.size());
        if (end == std::string_view::npos) return false;
        at = end + close.size();
        return true;
    };
    space();
    if (skip("<?xml", "?>")) space();
    while (skip("<!--", "-->")) space();
    return at == s.size() ? Pass : Reject;
}

} // namespace

std::span<const Entry> catalog() {
    static const Entry entries[] = {
#define FORMAT(...) {__VA_ARGS__},
#include "detect/formats.inc"
#undef FORMAT
    };
    return entries;
}

} // namespace bineye::detect::detail

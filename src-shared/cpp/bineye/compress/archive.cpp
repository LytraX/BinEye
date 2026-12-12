// The archives' shared part: archive.h says what's here. zip.cpp and tar.cpp read the
// formats.
#include "compress/archive.h"

#include "compress/archive_internal.h"
#include "compress/codec.h"
#include "detect/catalog.h"
#include "text/encodings.h"
#include "text/unicode.h"

#include <cstdio>
#include <cstring>

namespace bineye::compress::archive {

const char* methodWord(uint16_t method) {
    switch (method) {
    case kStored:
        return "stored";
    case kDeflate:
        return "deflate";
    case kBzip2:
        return "bzip2";
    case kLzma:
        return "lzma";
    case kZstd:
        return "zstd";
    case kXz:
        return "xz";
    default:
        return nullptr;
    }
}

const char* encryptionWord(Encryption e) {
    switch (e) {
    case Encryption::None:
        return "none";
    case Encryption::ZipCrypto:
        return "zipcrypto";
    case Encryption::Aes128:
        return "aes-128";
    case Encryption::Aes192:
        return "aes-192";
    case Encryption::Aes256:
        return "aes-256";
    case Encryption::Strong:
        return "strong";
    }
    return "none";
}

const char* methodName(uint16_t method) {
    // APPNOTE 6.3.10, 4.4.5
    switch (method) {
    case 1:
        return "Shrunk";
    case 2:
        return "Reduced (factor 1)";
    case 3:
        return "Reduced (factor 2)";
    case 4:
        return "Reduced (factor 3)";
    case 5:
        return "Reduced (factor 4)";
    case 6:
        return "Imploded";
    case 9:
        return "Deflate64";
    case 10:
        return "IBM TERSE (old)";
    case 16:
        return "IBM z/OS CMPSC";
    case 18:
        return "IBM TERSE (new)";
    case 19:
        return "IBM LZ77 z";
    case 20:
        return "Zstandard (the deprecated number)";
    case 94:
        return "MP3";
    case 96:
        return "JPEG";
    case 97:
        return "WavPack";
    case 98:
        return "PPMd";
    case 99:
        return "AE-x (WinZip's AES)";
    default:
        return nullptr;
    }
}

namespace {
// Days since 1970-01-01 to a civil date (H. Hinnant's algorithm), for any year
void civil(int64_t days, int64_t& y, unsigned& m, unsigned& d) {
    days += 719468;
    int64_t era = (days >= 0 ? days : days - 146096) / 146097;
    auto doe = static_cast<unsigned>(days - era * 146097);
    unsigned yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    y = static_cast<int64_t>(yoe) + era * 400;
    unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    unsigned mp = (5 * doy + 2) / 153;
    d = doy - (153 * mp + 2) / 5 + 1;
    m = mp < 10 ? mp + 3 : mp - 9;
    if (m <= 2) ++y;
}
} // namespace

std::string isoUtc(int64_t seconds, const std::string& fraction) {
    int64_t days = seconds / 86400, rem = seconds % 86400;
    if (rem < 0) {
        rem += 86400;
        --days;
    }
    int64_t y;
    unsigned m, d;
    civil(days, y, m, d);
    char buf[64];
    // A year past 9999 or before 0 as ISO 8601's expanded form (a sign, more digits)
    if (y >= 0 && y <= 9999)
        std::snprintf(buf, sizeof buf, "%04lld", static_cast<long long>(y));
    else
        std::snprintf(buf, sizeof buf, "%+05lld", static_cast<long long>(y));
    std::string s = buf;
    std::snprintf(buf, sizeof buf, "-%02u-%02uT%02u:%02u:%02u", m, d,
                  static_cast<unsigned>(rem / 3600), static_cast<unsigned>(rem / 60 % 60),
                  static_cast<unsigned>(rem % 60));
    s += buf;
    if (!fraction.empty()) s += "." + fraction;
    s += 'Z';
    return s;
}

std::string fromIbm437(const uint8_t* p, size_t n) {
    static const text::Encoding* e = text::findEncoding("ibm437");
    std::string s;
    s.reserve(n);
    for (size_t i = 0; i < n; ++i) {
        uint8_t c = p[i];
        unicode::append(s, c < 0x80 ? c : e->upper[c - 0x80]);
    }
    return s;
}

namespace detail {

bool validUtf8(const uint8_t* p, size_t n) {
    for (size_t i = 0; i < n;) {
        unicode::Decoded d = unicode::decode(p + i, n - i);
        if (!d.valid) return false;
        i += static_cast<size_t>(d.len);
    }
    return true;
}

namespace {

detect::Result archiveMarks(const Rope& bytes) {
    using namespace detect::detail;
    return detect(ropeSource(bytes, true), Profile::Archive);
}

const detect::Match* mark(const detect::Result& result, std::string_view id) {
    for (const auto& m : result.matches)
        if (m.id == id) return &m;
    return nullptr;
}

const char* tarKind(const detect::Match* match) {
    return match ? (match->length == 8 ? "GNU" : "ustar") : nullptr;
}

} // namespace

Failure notFormat(const Rope& a, Format f) {
    uint8_t head[8] = {};
    size_t n = a.read(0, sizeof head, head);
    Failure x;
    x.why = Why::NotFormat;
    x.values = {{"head", headHex(head, n)}};
    auto marks = archiveMarks(a);
    if (f == Format::Zip) {
        if (const char* kind = tarKind(mark(marks, "tar"))) {
            x.why = Why::NotFormatTar;
            x.values = {{"kind", kind}};
            return x;
        }
    } else if (f == Format::Tar) {
        if (const auto* zip = mark(marks, "zip")) {
            x.why = Why::NotFormatZip;
            x.values = {{"offset", num(zip->offset)}};
            return x;
        }
    }
    std::string other = identify(head, n);
    if (const char* rar = rarSignatureAt0(a))
        other = std::strcmp(rar, "RAR5") == 0 ? "RAR5" : "RAR (1.5 to 4.x)";
    if (other.empty() && f != Format::Tar && tarKind(mark(marks, "tar"))) other = "tar";
    if ((f == Format::Zip && other == "ZIP") || (f == Format::SevenZip && other == "7z"))
        other.clear();
    if (!other.empty()) x.values.emplace_back("other", other);
    return x;
}

[[noreturn]] void fail(Why why, std::vector<std::pair<std::string, std::string>> values) {
    Failure f;
    f.why = why;
    f.values = std::move(values);
    throw ArchiveError(std::move(f));
}

} // namespace detail

bool sevenZipSignature(const Rope& archive) {
    return detail::sevenZipSignatureAt0(archive);
}

const char* rarSignature(const Rope& archive) {
    return detail::rarSignatureAt0(archive);
}

Detected detect(const Rope& archive) {
    if (archive.size() == 0) detail::fail(Why::Empty, {});
    // 7z's and RAR's signatures at 0. Bytes that are one of them and also a tar (its
    // first header) or a ZIP (an end record at the end) are both: an error asking to choose, as
    // for a ZIP and a tar
    Detected d;
    auto marks = detail::archiveMarks(archive);
    const char* kind = detail::tarKind(detail::mark(marks, "tar"));
    const auto* zip = detail::mark(marks, "zip");
    const char* sig = nullptr;
    if (detail::mark(marks, "7z"))
        sig = "7z";
    else if (detail::mark(marks, "rar4"))
        sig = "RAR4";
    else if (detail::mark(marks, "rar5"))
        sig = "RAR5";
    if (sig) {
        if (kind || zip)
            detail::fail(Why::DetectTwo, {{"one", std::strcmp(sig, "RAR4") == 0 ? "RAR" : sig},
                                          {"two", kind ? "tar" : "ZIP"}});
        d.format = std::strcmp(sig, "7z") == 0 ? Format::SevenZip : Format::Rar;
        d.kind = sig;
        return d;
    }
    if (detail::mark(marks, "rar14")) detail::fail(Why::RarOld, {});
    if (kind && zip)
        detail::fail(Why::DetectBoth, {{"offset", detail::num(zip->offset)}, {"kind", kind}});
    if (kind) {
        d.format = Format::Tar;
        d.kind = kind;
        return d;
    }
    if (zip) return d;
    uint8_t head[8] = {};
    size_t n = archive.read(0, sizeof head, head);
    // A ZIP's local header with no end record: the ZIP reader's own words (cut short)
    if (detail::mark(marks, "zip-local")) detail::fail(Why::NoEnd, {});
    std::vector<std::pair<std::string, std::string>> v = {{"head", headHex(head, n)}};
    std::string other = identify(head, n);
    if (!other.empty()) v.emplace_back("other", other);
    detail::fail(Why::DetectNone, std::move(v));
}

std::unique_ptr<Reader> openReader(Format f, const Rope& archive, uint64_t maxEntries,
                                   const Secret* secret) {
    if (archive.size() == 0) detail::fail(Why::Empty, {});
    switch (f) {
    case Format::Zip:
        return detail::openZip(archive, maxEntries);
    case Format::Tar:
        return detail::openTar(archive, maxEntries);
    case Format::SevenZip:
        return detail::openSevenZip(archive, maxEntries, secret);
    case Format::Rar:
        break;
    }
    return detail::openRar(archive, maxEntries);
}

} // namespace bineye::compress::archive

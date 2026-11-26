#pragma once
// The archive readers' shared helpers (task 141), for zip.cpp and tar.cpp only.
#include "compress/archive.h"

#include <string>

namespace bineye::compress::archive::detail {

inline std::string num(uint64_t n) {
    return std::to_string(n);
}

inline uint16_t le16(const uint8_t* p) {
    return static_cast<uint16_t>(p[0] | (p[1] << 8));
}
inline uint32_t le32(const uint8_t* p) {
    return static_cast<uint32_t>(p[0]) | (static_cast<uint32_t>(p[1]) << 8) |
           (static_cast<uint32_t>(p[2]) << 16) | (static_cast<uint32_t>(p[3]) << 24);
}
inline uint64_t le64(const uint8_t* p) {
    return static_cast<uint64_t>(le32(p)) | (static_cast<uint64_t>(le32(p + 4)) << 32);
}

// Reads exactly n bytes at `offset`; false when the archive ends before
inline bool readExact(const Rope& a, uint64_t offset, size_t n, uint8_t* dst) {
    if (offset > a.size() || a.size() - offset < n) return false;
    return a.read(offset, n, dst) == n;
}

bool validUtf8(const uint8_t* p, size_t n);
// NotFormat with the head's words (and what it is, when a header proves it)
Failure notFormat(const Rope& a, Format f);
[[noreturn]] void fail(Why why, std::vector<std::pair<std::string, std::string>> values);

// Detect's signatures (task 141 fix 1): a tar's first header, its checksum holding and its magic
// ustar's ("ustar", "00") or GNU's ("ustar  "): "ustar" or "GNU", else nullptr. A ZIP's end
// record, found as the ZIP reader finds it: its offset
const char* tarSignature(const Rope& a);
bool zipEndRecord(const Rope& a, uint64_t& at);

std::unique_ptr<Reader> openZip(const Rope& a, uint64_t maxEntries);
std::unique_ptr<Reader> openTar(const Rope& a, uint64_t maxEntries);

// 7z and RAR (task 147): their signatures at 0 (RAR's: "RAR4", "RAR5" or nullptr; RAR 1.4's older
// "RE~^" apart), and their readers
bool sevenZipSignatureAt0(const Rope& a);
const char* rarSignatureAt0(const Rope& a);
bool rar14SignatureAt0(const Rope& a);
std::unique_ptr<Reader> openSevenZip(const Rope& a, uint64_t maxEntries, const Secret* secret);
std::unique_ptr<Reader> openRar(const Rope& a, uint64_t maxEntries);

} // namespace bineye::compress::archive::detail

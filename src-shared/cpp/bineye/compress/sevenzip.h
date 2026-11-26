#pragma once
// 7z's shared names (task 147): the reader (sevenzip.cpp) and the ops' 7zAES (sevenzip_aes.h).
#include <cstdint>

namespace bineye::compress::archive {

// 7zAES: AES-256 in CBC, its key SHA-256 iterated over the salt and the UTF-16LE password
// (7zFormat.txt's Methods: 06F10701)
constexpr uint64_t kCoderAes = 0x06F10701;

// The most rounds of 7zAES's key derivation read here: 2^24, 7-Zip's own most (its default is
// 2^19)
constexpr unsigned kSevenZipMaxCyclesPower = 24;

// What sevenZipDecrypt gives
enum class SevenZipKey : uint8_t {
    Ok,
    BadProps,        // the coder's properties aren't 7zAES's
    TooManyRounds,   // 2^power rounds, past kSevenZipMaxCyclesPower
    PasswordNotUtf8, // the password's bytes aren't UTF-8 (7-Zip's is Unicode text)
    BadLength,       // the data isn't a whole number of AES blocks
};

} // namespace bineye::compress::archive

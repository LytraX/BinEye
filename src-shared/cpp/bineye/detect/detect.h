#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace bineye {
class Rope;
}

namespace bineye::detect {

enum class Strength : uint8_t { Weak, Strong, Definitive };
enum class Confirmation : uint8_t { Unchecked, Passed };
enum class Family : uint8_t {
    Image,
    Audio,
    Video,
    Archive,
    Compressed,
    Executable,
    Document,
    Database,
    Disk,
    Font,
    Key,
    Certificate
};

const char* word(Strength);
const char* word(Confirmation);
const char* word(Family);

struct Source {
    uint64_t size;
    const void* context;
    // Reads an available range and returns the number of bytes copied.
    size_t (*read)(const void*, uint64_t offset, size_t length, uint8_t* destination);
    bool complete = true;
};

struct Match {
    std::string id, title;
    Family family;
    Strength strength;
    Confirmation confirmation;
    std::vector<std::string> chain; // From the root to the parent
    uint64_t offset;
    uint32_t length;
    std::string byteOrder, objectType; // Empty when the confirmation gives no such detail
    bool operator==(const Match&) const = default;
};

struct Result {
    bool complete = true;
    std::vector<Match> matches;
    bool operator==(const Result&) const = default;
};

struct Work {
    uint64_t bytesRead = 0;
    uint64_t comparisons = 0;
    uint64_t confirmations = 0;
    bool operator==(const Work&) const = default;
};

Result detect(const Source&, Work* = nullptr);
Result detect(const Rope&, bool complete = true, Work* = nullptr);
std::vector<std::string> formatIds();

} // namespace bineye::detect

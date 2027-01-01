#include "FileMark.h"

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <system_error>
#include <vector>

namespace FileMark {

namespace {

namespace fs = std::filesystem;

constexpr uint64_t kSample = 64u << 10;

// FNV-1a, 64 bits: it tells versions of a file apart, and guards nothing
class Hash {
public:
    void add(const char* data, size_t size) {
        for (size_t k = 0; k < size; ++k) {
            value_ ^= static_cast<unsigned char>(data[k]);
            value_ *= 1099511628211ULL;
        }
    }
    std::string text() const {
        char hex[17];
        std::snprintf(hex, sizeof hex, "%016llx", static_cast<unsigned long long>(value_));
        return hex;
    }

private:
    uint64_t value_ = 14695981039346656037ULL;
};

// `<size>:<time>:`, the time in the system's own unit
std::string frontOf(uint64_t size, fs::file_time_type time) {
    return std::to_string(size) + ":" +
           std::to_string(static_cast<long long>(time.time_since_epoch().count())) + ":";
}

std::string_view sizeOf(std::string_view mark) {
    return mark.substr(0, mark.find(':'));
}

std::string_view hashOf(std::string_view mark) {
    return mark.substr(mark.rfind(':') + 1);
}

} // namespace

std::string now(const fs::path& file, Read how, const std::string& was) {
    std::error_code ec;
    const uint64_t size = fs::file_size(file, ec);
    if (ec) return {};
    const auto time = fs::last_write_time(file, ec);
    if (ec) return {};
    const std::string front = frontOf(size, time);
    if (was.compare(0, front.size(), front) == 0) return was;
    std::ifstream in(file, std::ios::binary);
    if (!in) return front;
    Hash hash;
    std::vector<char> piece(static_cast<size_t>(kSample));
    const auto read = [&](uint64_t at, uint64_t length) {
        in.seekg(static_cast<std::streamoff>(at));
        while (length > 0) {
            const auto next = static_cast<std::streamsize>(std::min(kSample, length));
            if (!in.read(piece.data(), next)) return false;
            hash.add(piece.data(), static_cast<size_t>(next));
            length -= static_cast<uint64_t>(next);
        }
        return true;
    };
    if (how == Read::whole || size <= 3 * kSample) {
        if (!read(0, size)) return front;
    } else {
        for (const uint64_t at : {uint64_t{0}, (size - kSample) / 2, size - kSample})
            if (!read(at, kSample)) return front;
    }
    return front + hash.text();
}

std::string of(const fs::path& file, std::string_view bytes) {
    std::error_code ec;
    const auto time = fs::last_write_time(file, ec);
    if (ec) return {};
    Hash hash;
    hash.add(bytes.data(), bytes.size());
    return frontOf(bytes.size(), time) + hash.text();
}

bool isChanged(const std::string& was, const std::string& now) {
    if (was.empty() || now.empty() || was == now) return false;
    return sizeOf(was) != sizeOf(now) || (!hashOf(was).empty() && hashOf(was) != hashOf(now));
}

} // namespace FileMark

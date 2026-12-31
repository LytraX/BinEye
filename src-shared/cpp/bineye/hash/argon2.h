// Argon2 (RFC 9106): Argon2id, Argon2i and Argon2d, on OpenSSL's BLAKE2b (hash/digest.h). OpenSSL's
// own Argon2 runs in one call, with no place for a cancel or a step; this one fills its memory a
// few blocks at a time and keeps its place. The lanes are filled one after another: within a slice
// none reads a block another lane writes in it, so the order, or threads, can't change the result.
// Header-only, for the ops in src-shared/ops/kdf, which link OpenSSL.
#pragma once

#include "core/alphabet.h"
#include "core/op_memory.h"
#include "hash/digest.h"

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bineye::hash {

// The type numbers of RFC 9106 section 3.1 (y)
enum class Argon2Type : uint32_t { d = 0, i = 1, id = 2 };

// The version before RFC 9106's (0x13) overwrote its blocks in later passes; old stores still
// have hashes made with it
constexpr uint32_t kArgon2Version = 0x13;
constexpr uint32_t kArgon2VersionOld = 0x10;

struct Argon2Settings {
    Argon2Type type = Argon2Type::id;
    uint32_t version = kArgon2Version;
    uint32_t memory = 0; // m, in KiB: at least 8 × lanes, which the caller checks
    uint32_t passes = 0; // t
    uint32_t lanes = 0;  // p
    size_t length = 0;   // T
};

class Argon2 {
public:
    static constexpr size_t kWords = 128; // a block of 1,024 bytes
    static constexpr size_t kBlockBytes = kWords * 8;

    // The memory's bytes: m rounded down to four slices of every lane (m', section 3.2)
    static uint64_t memoryBytes(const Argon2Settings& s) {
        return uint64_t{4} * s.lanes * (s.memory / (4 * uint64_t{s.lanes})) * kBlockBytes;
    }

    // Throws std::bad_alloc when the memory can't be had
    Argon2(const Argon2Settings& s, const std::vector<uint8_t>& password,
           const std::vector<uint8_t>& salt, const std::vector<uint8_t>& secret,
           const std::vector<uint8_t>& associated)
        : s_(s) {
        lane_ = 4 * (uint64_t{s.memory} / (4 * uint64_t{s.lanes}));
        segment_ = lane_ / 4;
        blocks_ = lane_ * s.lanes;
        memory_.resize(static_cast<size_t>(blocks_ * kWords));
        // H0 (section 3.2, step 1), then each lane's first two blocks from it
        Digest h = blake2b(64);
        for (uint32_t v : {s.lanes, static_cast<uint32_t>(s.length), s.memory, s.passes, s.version,
                           static_cast<uint32_t>(s.type)})
            put32(h, v);
        for (const std::vector<uint8_t>* v : {&password, &salt, &secret, &associated}) {
            put32(h, static_cast<uint32_t>(v->size()));
            h.update(v->data(), v->size());
        }
        std::vector<uint8_t> seed = h.final();
        seed.resize(72);
        std::vector<uint8_t> bytes(kBlockBytes);
        for (uint32_t l = 0; l < s.lanes; ++l)
            for (uint32_t c = 0; c < 2; ++c) {
                store32(seed.data() + 64, c);
                store32(seed.data() + 68, l);
                variableHash(seed.data(), seed.size(), bytes.data(), bytes.size());
                uint64_t* b = block(l * lane_ + c);
                for (size_t k = 0; k < kWords; ++k) b[k] = load64(bytes.data() + 8 * k);
            }
        OPENSSL_cleanse(seed.data(), seed.size());
        OPENSSL_cleanse(bytes.data(), bytes.size());
    }
    ~Argon2() {
        if (!memory_.empty()) OPENSSL_cleanse(memory_.data(), memory_.size() * 8);
    }
    Argon2(const Argon2&) = delete;
    Argon2& operator=(const Argon2&) = delete;

    // Blocks filled of all (m' × t), for the progress
    uint64_t done() const { return (pass_ * 4 + slice_) * segment_ * s_.lanes + inSlice(); }
    uint64_t total() const { return blocks_ * s_.passes; }

    // Fills about `budget` blocks; true once every pass is done
    bool run(uint64_t budget) {
        while (pass_ < s_.passes && budget) {
            fillNext();
            --budget;
            if (++index_ < segment_) continue;
            index_ = 0;
            if (++laneAt_ < s_.lanes) continue;
            laneAt_ = 0;
            if (++slice_ < 4) continue;
            slice_ = 0;
            ++pass_;
        }
        return pass_ >= s_.passes;
    }

    // The tag, once run() is true
    std::vector<uint8_t> tag() const {
        std::vector<uint64_t> c(kWords, 0);
        for (uint32_t l = 0; l < s_.lanes; ++l) {
            const uint64_t* last = block((l + uint64_t{1}) * lane_ - 1);
            for (size_t k = 0; k < kWords; ++k) c[k] ^= last[k];
        }
        std::vector<uint8_t> bytes(kBlockBytes), out(s_.length);
        for (size_t k = 0; k < kWords; ++k) store64(bytes.data() + 8 * k, c[k]);
        variableHash(bytes.data(), bytes.size(), out.data(), out.size());
        OPENSSL_cleanse(bytes.data(), bytes.size());
        OPENSSL_cleanse(c.data(), c.size() * 8);
        return out;
    }

private:
    static uint64_t load64(const uint8_t* p) {
        uint64_t v = 0;
        for (int i = 7; i >= 0; --i) v = v << 8 | p[i];
        return v;
    }
    static void store64(uint8_t* p, uint64_t v) {
        for (int i = 0; i < 8; ++i) p[i] = static_cast<uint8_t>(v >> (8 * i));
    }
    static void store32(uint8_t* p, uint32_t v) {
        for (int i = 0; i < 4; ++i) p[i] = static_cast<uint8_t>(v >> (8 * i));
    }
    static void put32(Digest& h, uint32_t v) {
        uint8_t b[4];
        store32(b, v);
        h.update(b, 4);
    }
    static Digest blake2b(unsigned size) {
        OSSL_PARAM params[] = {OSSL_PARAM_construct_uint(OSSL_DIGEST_PARAM_SIZE, &size),
                               OSSL_PARAM_construct_end()};
        return Digest("BLAKE2B-512", params);
    }
    // H' (section 3.3): BLAKE2b to any length
    static void variableHash(const uint8_t* p, size_t n, uint8_t* out, size_t length) {
        Digest first = blake2b(static_cast<unsigned>(std::min<size_t>(length, 64)));
        put32(first, static_cast<uint32_t>(length));
        first.update(p, n);
        std::vector<uint8_t> v = first.final();
        while (length > 64) {
            std::memcpy(out, v.data(), 32);
            out += 32;
            length -= 32;
            Digest next = blake2b(static_cast<unsigned>(std::min<size_t>(length, 64)));
            next.update(v.data(), v.size());
            v = next.final();
        }
        std::memcpy(out, v.data(), length);
        OPENSSL_cleanse(v.data(), v.size());
    }

    static uint64_t rotr(uint64_t x, int n) { return (x >> n) | (x << (64 - n)); }
    // BLAKE2b's G with the multiplications of section 3.6
    static void mix(uint64_t& a, uint64_t& b, uint64_t& c, uint64_t& d) {
        auto add = [](uint64_t x, uint64_t y) {
            return x + y + 2 * uint64_t{static_cast<uint32_t>(x)} * static_cast<uint32_t>(y);
        };
        a = add(a, b), d = rotr(d ^ a, 32);
        c = add(c, d), b = rotr(b ^ c, 24);
        a = add(a, b), d = rotr(d ^ a, 16);
        c = add(c, d), b = rotr(b ^ c, 63);
    }
    // P on eight 16-byte registers, each `Step` words after the last
    template <size_t Step>
    static void permute(uint64_t* v) {
        auto r = [v](size_t i) -> uint64_t& { return v[i / 2 * Step + i % 2]; };
        mix(r(0), r(4), r(8), r(12)), mix(r(1), r(5), r(9), r(13));
        mix(r(2), r(6), r(10), r(14)), mix(r(3), r(7), r(11), r(15));
        mix(r(0), r(5), r(10), r(15)), mix(r(1), r(6), r(11), r(12));
        mix(r(2), r(7), r(8), r(13)), mix(r(3), r(4), r(9), r(14));
    }
    // G (section 3.5) of x and y into out, over what's there or XORed with it
    static void compress(const uint64_t* x, const uint64_t* y, uint64_t* out, bool withXor) {
        uint64_t r[kWords], q[kWords];
        for (size_t k = 0; k < kWords; ++k) r[k] = q[k] = x[k] ^ y[k];
        for (size_t row = 0; row < 8; ++row) permute<2>(q + 16 * row);
        for (size_t column = 0; column < 8; ++column) permute<16>(q + 2 * column);
        for (size_t k = 0; k < kWords; ++k) {
            uint64_t v = r[k] ^ q[k];
            out[k] = withXor ? out[k] ^ v : v;
        }
    }

    uint64_t* block(uint64_t i) { return memory_.data() + i * kWords; }
    const uint64_t* block(uint64_t i) const { return memory_.data() + i * kWords; }
    uint64_t inSlice() const { return laneAt_ * segment_ + index_; }

    // The next 128 pairs J1, J2 of a segment whose reads don't depend on the data (section
    // 3.4.1.2): the counter starts again in each segment
    void nextAddresses() {
        uint64_t zero[kWords] = {}, input[kWords] = {};
        input[0] = pass_;
        input[1] = laneAt_;
        input[2] = slice_;
        input[3] = blocks_;
        input[4] = s_.passes;
        input[5] = static_cast<uint64_t>(s_.type);
        input[6] = index_ / kWords + 1;
        compress(zero, input, addresses_, false);
        compress(zero, addresses_, addresses_, false);
    }

    void fillNext() {
        const bool first = pass_ == 0 && slice_ == 0;
        const bool independent =
            s_.type == Argon2Type::i || (s_.type == Argon2Type::id && pass_ == 0 && slice_ < 2);
        if (independent && index_ % kWords == 0) nextAddresses();
        // Each lane's first two blocks are H0's
        if (first && index_ < 2) return;
        const uint64_t column = slice_ * segment_ + index_;
        const uint64_t at = laneAt_ * lane_ + column;
        const uint64_t* previous = block(column ? at - 1 : at + lane_ - 1);
        const uint64_t random = independent ? addresses_[index_ % kWords] : previous[0];
        const uint64_t from = first ? laneAt_ : (random >> 32) % s_.lanes;
        // The blocks it may read (section 3.4.2): this lane's done ones but the last, or another
        // lane's finished slices, without their last block when this is a segment's first
        const uint64_t finished = pass_ == 0 ? slice_ * segment_ : lane_ - segment_;
        const uint64_t area =
            from == laneAt_ ? finished + index_ - 1 : finished - (index_ == 0 ? 1 : 0);
        const uint64_t j = random & 0xFFFFFFFF;
        const uint64_t back = area * (j * j >> 32) >> 32;
        const uint64_t start = pass_ == 0 || slice_ == 3 ? 0 : (slice_ + 1) * segment_;
        const uint64_t z = (start + area - 1 - back) % lane_;
        compress(previous, block(from * lane_ + z), block(at),
                 pass_ > 0 && s_.version != kArgon2VersionOld);
    }

    Argon2Settings s_;
    uint64_t lane_ = 0, segment_ = 0, blocks_ = 0;
    uint64_t pass_ = 0, slice_ = 0, laneAt_ = 0, index_ = 0;
    uint64_t addresses_[kWords] = {};
    OpVector<uint64_t> memory_;
};

// ---- the encoded form password stores keep ------------------------------------------------------
// $argon2id$v=19$m=65536,t=3,p=4$<salt>$<tag>, both in Base64 without padding. It has neither the
// secret nor the associated data

inline const char* argon2Name(Argon2Type t) {
    return t == Argon2Type::d ? "argon2d" : t == Argon2Type::i ? "argon2i" : "argon2id";
}

inline std::string argon2Base64(const std::vector<uint8_t>& v) {
    std::string out;
    uint32_t acc = 0;
    int bits = 0;
    for (uint8_t b : v) {
        acc = acc << 8 | b;
        for (bits += 8; bits >= 6; bits -= 6) out += alphabet::kBase64[acc >> (bits - 6) & 63];
    }
    if (bits) out += alphabet::kBase64[acc << (6 - bits) & 63];
    return out;
}

inline std::string argon2Encode(const Argon2Settings& s, const std::vector<uint8_t>& salt,
                                const std::vector<uint8_t>& tag) {
    return std::string("$") + argon2Name(s.type) + "$v=" + std::to_string(s.version) +
           "$m=" + std::to_string(s.memory) + ",t=" + std::to_string(s.passes) +
           ",p=" + std::to_string(s.lanes) + "$" + argon2Base64(salt) + "$" + argon2Base64(tag);
}

struct Argon2Encoded {
    Argon2Settings settings;
    std::vector<uint8_t> salt, tag;
};

// Why a text isn't an encoded hash
struct Argon2Unread {
    enum Why { shape, type, version, settings, salt, tag } why;
    std::string text; // the part that doesn't read
};

// Reads the encoded form; one without `v=` is of the old version. Throws Argon2Unread
inline Argon2Encoded argon2Decode(std::string_view text) {
    using Why = Argon2Unread::Why;
    std::vector<std::string_view> parts;
    if (text.empty() || text.front() != '$') throw Argon2Unread{Why::shape, ""};
    for (size_t at = 1;;) {
        size_t end = text.find('$', at);
        parts.push_back(text.substr(at, end == std::string_view::npos ? end : end - at));
        if (end == std::string_view::npos) break;
        at = end + 1;
    }
    Argon2Encoded e;
    const std::string_view name = parts[0];
    if (name == "argon2id")
        e.settings.type = Argon2Type::id;
    else if (name == "argon2i")
        e.settings.type = Argon2Type::i;
    else if (name == "argon2d")
        e.settings.type = Argon2Type::d;
    else
        throw Argon2Unread{Why::type, std::string(name)};
    // A whole number without a sign or leading zeros, up to 2^32 - 1
    auto number = [](std::string_view s, uint32_t& out) {
        if (s.empty() || s.size() > 10 || (s.size() > 1 && s[0] == '0')) return false;
        uint64_t v = 0;
        for (char c : s) {
            if (c < '0' || c > '9') return false;
            v = v * 10 + static_cast<uint64_t>(c - '0');
        }
        out = static_cast<uint32_t>(v);
        return v <= UINT32_MAX;
    };
    size_t at = 1;
    e.settings.version = kArgon2VersionOld;
    if (parts.size() > at && parts[at].substr(0, 2) == "v=") {
        if (!number(parts[at].substr(2), e.settings.version) ||
            (e.settings.version != kArgon2Version && e.settings.version != kArgon2VersionOld))
            throw Argon2Unread{Why::version, std::string(parts[at])};
        ++at;
    }
    if (parts.size() != at + 3) throw Argon2Unread{Why::shape, ""};
    const std::string_view settings = parts[at];
    for (size_t from = 0; from <= settings.size();) {
        size_t end = std::min(settings.find(',', from), settings.size());
        std::string_view one = settings.substr(from, end - from);
        uint32_t* into = one.substr(0, 2) == "m="   ? &e.settings.memory
                         : one.substr(0, 2) == "t=" ? &e.settings.passes
                         : one.substr(0, 2) == "p=" ? &e.settings.lanes
                                                    : nullptr;
        // Each once: none of the three may be 0
        if (!into || *into || !number(one.substr(2), *into) || !*into)
            throw Argon2Unread{Why::settings, std::string(settings)};
        from = end + 1;
    }
    if (!e.settings.memory || !e.settings.passes || !e.settings.lanes)
        throw Argon2Unread{Why::settings, std::string(settings)};
    auto base64 = [](std::string_view s, std::vector<uint8_t>& out) {
        uint32_t acc = 0;
        int bits = 0;
        for (char c : s) {
            const char* found = c ? std::strchr(alphabet::kBase64, c) : nullptr;
            if (!found) return false;
            acc = acc << 6 | static_cast<uint32_t>(found - alphabet::kBase64);
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                out.push_back(static_cast<uint8_t>(acc >> bits));
                acc &= (1u << bits) - 1;
            }
        }
        // No character left alone, and no bits set past the last byte
        return bits < 6 && acc == 0;
    };
    if (!base64(parts[at + 1], e.salt)) throw Argon2Unread{Why::salt, std::string(parts[at + 1])};
    if (!base64(parts[at + 2], e.tag) || e.tag.size() < 4)
        throw Argon2Unread{Why::tag, std::string(parts[at + 2])};
    e.settings.length = e.tag.size();
    return e;
}

} // namespace bineye::hash

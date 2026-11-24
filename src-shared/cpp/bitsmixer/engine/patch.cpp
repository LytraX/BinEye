#include "patch.h"

#include <blake3.h>

#include <algorithm>
#include <cstring>

namespace bineye::bitsmixer {

std::string patchProblem(const Patch& p, uint64_t baseSize) {
    uint64_t bytes = 0;
    for (size_t i = 0; i < p.size(); ++i) {
        const PatchPiece& c = p[i];
        std::string name = "piece " + std::to_string(i);
        if (c.at > baseSize) return name + ": at is past the base's end";
        if (c.del > baseSize - c.at) return name + ": delete goes past the base's end";
        if (c.del == 0 && c.bytes.empty()) return name + ": changes nothing";
        if (i > 0) {
            const PatchPiece& prev = p[i - 1];
            if (c.at == prev.at) return name + ": at the same offset as the one before";
            if (c.at < prev.at) return name + ": before the one before (unsorted)";
            if (c.at < prev.at + prev.del) return name + ": overlaps the one before";
        }
        bytes += c.bytes.size();
        if (bytes > kPatchMaxBytes) return name + ": the patch's bytes pass 1 MiB";
    }
    return {};
}

uint64_t patchedSize(const Patch& p, uint64_t baseSize) {
    uint64_t size = baseSize;
    for (auto& c : p) size = size - c.del + c.bytes.size();
    return size;
}

std::string patchHash(const Patch& p) {
    blake3_hasher h;
    blake3_hasher_init(&h);
    auto u64 = [&](uint64_t v) {
        uint8_t b[8];
        for (int k = 0; k < 8; ++k) b[k] = static_cast<uint8_t>(v >> (8 * k));
        blake3_hasher_update(&h, b, 8);
    };
    u64(p.size());
    for (auto& c : p) {
        u64(c.at);
        u64(c.del);
        u64(c.bytes.size());
        if (!c.bytes.empty()) blake3_hasher_update(&h, c.bytes.data(), c.bytes.size());
    }
    uint8_t out[32];
    blake3_hasher_finalize(&h, out, 32);
    static const char* hx = "0123456789abcdef";
    std::string s;
    for (uint8_t b : out) {
        s.push_back(hx[b >> 4]);
        s.push_back(hx[b & 15]);
    }
    return s;
}

PatchedSource::PatchedSource(std::shared_ptr<const ChunkSource> base, Patch patch)
    : base_(std::move(base)), patch_(std::move(patch)) {
    uint64_t baseAt = 0; // the base's next unchanged byte
    uint64_t pos = 0;    // in the value
    auto fromBase = [&](uint64_t upTo) {
        if (upTo > baseAt) {
            stretches_.push_back(Stretch{pos, upTo - baseAt, baseAt, -1});
            pos += upTo - baseAt;
        }
    };
    for (size_t i = 0; i < patch_.size(); ++i) {
        const PatchPiece& c = patch_[i];
        fromBase(c.at);
        if (!c.bytes.empty()) {
            stretches_.push_back(Stretch{pos, c.bytes.size(), 0, static_cast<long>(i)});
            pos += c.bytes.size();
        }
        baseAt = c.at + c.del;
    }
    fromBase(base_->size());
    size_ = pos;
}

bool PatchedSource::readAt(uint64_t offset, uint8_t* dst, size_t n) const {
    if (offset > size_ || n > size_ - offset) return false;
    if (n == 0) return true;
    // The stretch holding `offset`: the last one starting at or before it
    auto it = std::upper_bound(stretches_.begin(), stretches_.end(), offset,
                               [](uint64_t o, const Stretch& s) { return o < s.start; });
    size_t k = static_cast<size_t>(it - stretches_.begin()) - 1;
    while (n > 0) {
        const Stretch& s = stretches_[k];
        uint64_t within = offset - s.start;
        auto take = static_cast<size_t>(std::min<uint64_t>(s.length - within, n));
        if (s.piece < 0) {
            if (!base_->readAt(s.base + within, dst, take)) return false;
        } else {
            std::memcpy(dst, patch_[static_cast<size_t>(s.piece)].bytes.data() + within, take);
        }
        dst += take;
        offset += take;
        n -= take;
        ++k;
    }
    return true;
}

} // namespace bineye::bitsmixer

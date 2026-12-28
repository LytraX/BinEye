#include "list.h"

#include "engine/errors.h"

#include <cstring>

namespace bineye::bitsmixer::list {

namespace {

uint64_t le(const uint8_t* p, int n) {
    uint64_t v = 0;
    for (int i = 0; i < n; ++i) v |= uint64_t{p[i]} << (8 * i);
    return v;
}

void put(uint8_t* p, uint64_t v, int n) {
    for (int i = 0; i < n; ++i) p[i] = static_cast<uint8_t>(v >> (8 * i));
}

[[noreturn]] void invalid(const char* what) {
    throw InputError(engine_errors::listInvalid, {{"what", what}});
}

} // namespace

uint8_t typeCode(ValueType t) {
    switch (t) {
    case ValueType::Bytes:
        return 1;
    case ValueType::Text:
        return 2;
    case ValueType::Number:
        return 3;
    case ValueType::Bool:
        return 4;
    case ValueType::Image:
        return 5;
    default:
        return 0;
    }
}

std::optional<ValueType> typeOfCode(uint8_t c) {
    switch (c) {
    case 1:
        return ValueType::Bytes;
    case 2:
        return ValueType::Text;
    case 3:
        return ValueType::Number;
    case 4:
        return ValueType::Bool;
    case 5:
        return ValueType::Image;
    default:
        return std::nullopt;
    }
}

void writeTrailer(uint8_t* t, const Info& info) {
    std::memset(t, 0, kTrailer);
    std::memcpy(t, "BML1", 4);
    put(t + 4, kVersion, 2);
    t[6] = typeCode(info.item);
    t[7] = info.flags;
    put(t + 8, info.count, 8);
    put(t + 16, info.indexOffset, 8);
    put(t + 24, info.stride, 8);
    put(t + 32, info.base, 8);
    put(t + 40, info.lastLength, 8);
    put(t + 48, info.skipped, 8);
    put(t + 56, info.firstSkipped, 8);
}

std::optional<Info> readInfo(const Rope& v) {
    uint64_t size = v.size();
    if (size < kTrailer) return std::nullopt;
    uint8_t t[kTrailer];
    if (v.read(size - kTrailer, kTrailer, t) != kTrailer) return std::nullopt;
    if (std::memcmp(t, "BML1", 4) != 0 || le(t + 4, 2) != kVersion) return std::nullopt;
    auto type = typeOfCode(t[6]);
    if (!type) return std::nullopt;
    Info info;
    info.item = *type;
    info.flags = t[7];
    info.count = le(t + 8, 8);
    info.indexOffset = le(t + 16, 8);
    info.stride = le(t + 24, 8);
    info.base = le(t + 32, 8);
    info.lastLength = le(t + 40, 8);
    info.skipped = le(t + 48, 8);
    info.firstSkipped = le(t + 56, 8);
    if (info.count > kMaxItems || info.indexOffset > size - kTrailer) return std::nullopt;
    uint64_t index = size - kTrailer - info.indexOffset;
    if (info.stride) {
        if (index != 0 || !info.count || info.lastLength > info.stride) return std::nullopt;
        // The last item's end, each step checked: a stride times the count can stay under 2^64
        // while adding the last length wraps (255 strides of 2^56 and a last length
        // of 2^56 made 0, so an item of 2^56 bytes passed)
        if ((info.count - 1) > (UINT64_MAX - info.base) / info.stride) return std::nullopt;
        uint64_t last = info.base + (info.count - 1) * info.stride;
        if (info.lastLength > UINT64_MAX - last || last + info.lastLength > info.indexOffset)
            return std::nullopt;
    } else if (index != info.count * kEntry) {
        return std::nullopt;
    }
    return info;
}

bool validUtf8(const uint8_t* p, size_t n) {
    for (size_t i = 0; i < n;) {
        uint8_t b = p[i];
        size_t len = b < 0x80             ? 1
                     : (b & 0xE0) == 0xC0 ? 2
                     : (b & 0xF0) == 0xE0 ? 3
                     : (b & 0xF8) == 0xF0 ? 4
                                          : 0;
        if (!len || i + len > n) return false;
        uint32_t cp = len == 1 ? b : len == 2 ? b & 0x1Fu : len == 3 ? b & 0x0Fu : b & 0x07u;
        for (size_t k = 1; k < len; ++k) {
            if ((p[i + k] & 0xC0) != 0x80) return false;
            cp = (cp << 6) | (p[i + k] & 0x3Fu);
        }
        static const uint32_t least[] = {0, 0, 0x80, 0x800, 0x10000};
        if (cp < least[len] || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) return false;
        i += len;
    }
    return true;
}

Reader::Reader(const Rope& v) : v_(v) {
    auto info = readInfo(v);
    if (!info) invalid("not a list this BitsMixer reads");
    info_ = *info;
}

Item Reader::item(uint64_t i) const {
    if (i >= info_.count) invalid("an item past the end");
    Item it;
    if (info_.stride) {
        it.offset = info_.base + i * info_.stride;
        it.length = i + 1 == info_.count ? info_.lastLength : info_.stride;
        return it;
    }
    uint64_t at = info_.indexOffset + i * kEntry;
    uint8_t e[kEntry];
    if (span_.data() && at >= span_.start() && at + kEntry <= span_.start() + span_.size()) {
        std::memcpy(e, span_.data() + (at - span_.start()), kEntry);
    } else {
        span_ = SpanPin(v_, at);
        if (at + kEntry <= span_.start() + span_.size()) {
            std::memcpy(e, span_.data() + (at - span_.start()), kEntry);
        } else if (v_.read(at, kEntry, e) != kEntry) {
            invalid("a short index");
        }
    }
    it.offset = le(e, 8);
    it.length = le(e + 8, 8);
    if (it.offset > info_.indexOffset || it.length > info_.indexOffset - it.offset)
        invalid("an item out of its payload");
    return it;
}

Rope Reader::itemRope(uint64_t i) const {
    Item it = item(i);
    return v_.slice(it.offset, it.offset + it.length);
}

std::vector<uint8_t> Reader::itemBytes(uint64_t i) const {
    Item it = item(i);
    std::vector<uint8_t> b(static_cast<size_t>(it.length));
    if (!b.empty()) v_.read(it.offset, b.size(), b.data());
    return b;
}

Builder::Builder(Store& store, ChunkSink& out, ValueType item, uint8_t flags)
    : out_(out), index_(store), item_(item), flags_(flags) {}

void Builder::add(uint64_t offset, uint64_t length) {
    if (count_ >= kMaxItems) {
        throw LimitError(engine_errors::limitItems, {{"max", std::to_string(kMaxItems)}});
    }
    uint8_t e[kEntry];
    put(e, offset, 8);
    put(e + 8, length, 8);
    index_.write(e, kEntry);
    // A stride: every item one length (the last one may be shorter), each where the one before
    // ended
    if (count_ == 0) {
        base_ = offset;
        stride_ = length;
    } else {
        strided_ = continuesStride(offset, length);
    }
    last_ = length;
    prevEnd_ = offset + length;
    ++count_;
}

bool Builder::continuesStride(uint64_t offset, uint64_t length) const {
    return strided_ && offset == prevEnd_ && last_ == stride_ && length <= stride_;
}

uint64_t Builder::metadataSize() const {
    return kTrailer + (strided_ && stride_ > 0 ? 0 : count_ * kEntry);
}

uint64_t Builder::metadataSizeAfter(uint64_t offset, uint64_t length) const {
    const bool packed = count_ == 0 ? length > 0 : stride_ > 0 && continuesStride(offset, length);
    return kTrailer + (packed ? 0 : (count_ + 1) * kEntry);
}

uint64_t Builder::itemCapacity(uint64_t offset, uint64_t room) const {
    const auto indexed = kTrailer + (count_ + 1) * kEntry;
    uint64_t capacity = room - std::min(room, indexed);
    const auto packed = room - std::min<uint64_t>(room, kTrailer);
    if (count_ == 0) return packed;
    if (stride_ > 0 && continuesStride(offset, stride_))
        capacity = std::max(capacity, std::min(packed, stride_));
    return capacity;
}

void Builder::finish() {
    Info info;
    info.item = item_;
    info.flags = flags_;
    info.count = count_;
    info.indexOffset = out_.written();
    info.skipped = skipped_;
    info.firstSkipped = firstSkipped_;
    Rope index = index_.finish();
    if (count_ && strided_ && stride_ > 0) {
        info.stride = stride_;
        info.base = base_;
        info.lastLength = last_;
    } else {
        out_.appendShared(index);
    }
    uint8_t t[kTrailer];
    writeTrailer(t, info);
    out_.write(t, kTrailer);
}

} // namespace bineye::bitsmixer::list

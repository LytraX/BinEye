// A record of matches (task 132): match_record.h says what's here.
#include "record/match_record.h"

#include "core/errors.h"
#include "record/format.h"

#include <limits>

namespace bineye::record {

MatchRecord::MatchRecord(Store& store, const Rope& source, uint64_t budget)
    : source_(source),
      block_(std::make_unique<ChunkSink>(store, budget)),
      members_(std::make_unique<ChunkSink>(store, budget)),
      objects_(std::make_unique<ChunkSink>(store, budget)) {}

MatchRecord::~MatchRecord() = default;

void MatchRecord::beginMatch(uint64_t offset, uint64_t length) {
    matchOffset_ = offset;
    matchLength_ = length;
    matchFirst_ = memberCount_;
    matchMembers_ = 0;
}

void MatchRecord::member(std::string_view name, Kind kind, const std::string& value,
                         uint8_t flags) {
    // "name":value, in the block; the item's range is the value's
    buf_ = jsonQuoted(name);
    auto keyLength = static_cast<uint32_t>(buf_.size());
    if (buf_.find('\\') != std::string::npos) flags |= kKeyEscapes;
    buf_ += ':';
    uint64_t valueAt = source_.size() + blockSize_ + buf_.size();
    Item it;
    it.kind = kind;
    it.flags = flags;
    it.offset = valueAt;
    it.length = value.size();
    it.keyDelta = keyLength + 1;
    it.keyLength = keyLength;
    buf_ += value;
    buf_ += ',';
    block_->write(reinterpret_cast<const uint8_t*>(buf_.data()), buf_.size());
    blockSize_ += buf_.size();
    uint8_t enc[kItemSize];
    encodeItem(it, enc);
    members_->write(enc, kItemSize);
    ++memberCount_;
    ++matchMembers_;
}

void MatchRecord::string(std::string_view name, std::string_view utf8) {
    std::string q = jsonQuoted(utf8);
    member(name, Kind::String, q, q.find('\\') != std::string::npos ? kValueEscapes : 0);
}

void MatchRecord::number(std::string_view name, uint64_t n) {
    member(name, Kind::Number, std::to_string(n), kInteger);
}

void MatchRecord::boolean(std::string_view name, bool b) {
    member(name, b ? Kind::True : Kind::False, b ? "true" : "false", 0);
}

void MatchRecord::null(std::string_view name) {
    member(name, Kind::Null, "null", 0);
}

void MatchRecord::endMatch() {
    Item it;
    it.kind = Kind::Object;
    it.offset = matchOffset_;
    it.length = matchLength_;
    it.count = matchMembers_;
    it.first = matchMembers_ ? static_cast<uint32_t>(matchFirst_) : 0;
    uint8_t enc[kItemSize];
    encodeItem(it, enc);
    objects_->write(enc, kItemSize);
    ++matches_;
    // The item indexes are 32 bits
    if (memberCount_ + matches_ + 1 >= std::numeric_limits<uint32_t>::max())
        throw LimitError(engine_errors::limitItems, {{"max", "4294967295"}});
}

void MatchRecord::finish(ChunkSink& out) {
    out.appendShared(source_);
    out.appendShared(block_->finish());
    out.appendShared(members_->finish());
    out.appendShared(objects_->finish());
    Item root;
    root.kind = Kind::Array;
    root.flags = kSynthetic;
    root.count = static_cast<uint32_t>(matches_);
    root.first = matches_ ? static_cast<uint32_t>(memberCount_) : 0;
    uint8_t enc[kItemSize];
    encodeItem(root, enc);
    out.write(enc, kItemSize);
    Trailer t;
    t.format = kFormatJson;
    t.itemCount = memberCount_ + matches_ + 1;
    t.root = memberCount_ + matches_;
    t.itemsOffset = source_.size() + blockSize_;
    t.maxDepth = matches_ ? 2 : 1;
    t.flags = kTrailerScattered;
    uint8_t tr[kTrailerSize];
    encodeTrailer(t, tr);
    out.write(tr, sizeof tr);
}

} // namespace bineye::record

// A nested record built over an input: tree_record.h says what's here.
#include "record/tree_record.h"

#include "core/errors.h"
#include "record/format.h"

#include <limits>
#include <stdexcept>

namespace bineye::record {

namespace {
// An open container's children wait in memory up to this, then in a sink of their own
constexpr size_t kSpillAt = 256 * 1024;

[[noreturn]] void misuse(const char* what) {
    throw std::logic_error(std::string("TreeBuilder: ") + what);
}

void tooMany() {
    throw LimitError(engine_errors::limitItems, {{"max", "4294967295"}});
}
} // namespace

bool validUtf8(const uint8_t* p, size_t n) {
    size_t i = 0;
    while (i < n) {
        uint8_t c = p[i];
        if (c < 0x80) {
            ++i;
            continue;
        }
        size_t len;
        uint32_t cp;
        if (c >= 0xC2 && c <= 0xDF) {
            len = 2;
            cp = c & 0x1F;
        } else if (c >= 0xE0 && c <= 0xEF) {
            len = 3;
            cp = c & 0x0F;
        } else if (c >= 0xF0 && c <= 0xF4) {
            len = 4;
            cp = c & 0x07;
        } else {
            return false;
        }
        if (n - i < len) return false;
        for (size_t k = 1; k < len; ++k) {
            uint8_t d = p[i + k];
            if ((d & 0xC0) != 0x80) return false;
            cp = (cp << 6) | (d & 0x3F);
        }
        if ((len == 3 && (cp < 0x800 || (cp >= 0xD800 && cp <= 0xDFFF))) ||
            (len == 4 && (cp < 0x10000 || cp > 0x10FFFF)))
            return false;
        i += len;
    }
    return true;
}

// ---- the record ---------------------------------------------------------------------------------

TreeRecord::TreeRecord(Store& store, const Rope& source, uint64_t budget, uint16_t format)
    : store_(store),
      source_(source),
      budget_(budget),
      block_(std::make_unique<ChunkSink>(store, budget)),
      items_(std::make_unique<ChunkSink>(store, budget)),
      format_(format) {}

TreeRecord::~TreeRecord() = default;

void TreeRecord::writeBlock(const std::string& s) {
    block_->write(reinterpret_cast<const uint8_t*>(s.data()), s.size());
    blockSize_ += s.size();
}

void TreeRecord::finish(ChunkSink& out, const Item& root) {
    out.appendShared(source_);
    out.appendShared(block_->finish());
    out.appendShared(items_->finish());
    uint8_t enc[kItemSize];
    encodeItem(root, enc);
    out.write(enc, kItemSize);
    Trailer t;
    t.format = format_;
    t.itemCount = itemsWritten_ + 1;
    t.root = itemsWritten_;
    t.itemsOffset = source_.size() + blockSize_;
    t.maxDepth = deepest_;
    t.flags = flags_;
    uint8_t tr[kTrailerSize];
    encodeTrailer(t, tr);
    out.write(tr, sizeof tr);
}

// ---- a cursor -----------------------------------------------------------------------------------

TreeBuilder::TreeBuilder(TreeRecord& record) : r_(record) {}

TreeBuilder::~TreeBuilder() = default;

bool TreeBuilder::inArray() const {
    return !open_.empty() && open_.back().array;
}

uint64_t TreeBuilder::lead(std::string_view name, Item& it, bool named) {
    buf_.clear();
    if (named) {
        buf_ = jsonQuoted(name);
        auto keyLength = static_cast<uint32_t>(buf_.size());
        if (buf_.find('\\') != std::string::npos) it.flags |= kKeyEscapes;
        buf_ += ':';
        it.keyDelta = keyLength + 1;
        it.keyLength = keyLength;
    }
    return r_.blockEnd() + buf_.size();
}

void TreeBuilder::applyMark(Item& it) {
    it.style = style_;
    it.flags = static_cast<uint8_t>(it.flags | flags_);
    style_ = 0;
    flags_ = 0;
}

void TreeBuilder::put(const Item& it) {
    if (open_.empty()) misuse("a value outside a container");
    Pending& p = open_.back();
    uint8_t enc[kItemSize];
    encodeItem(it, enc);
    p.bytes.append(reinterpret_cast<const char*>(enc), kItemSize);
    if (p.bytes.size() >= kSpillAt) {
        if (!p.spill) p.spill = std::make_unique<ChunkSink>(r_.store_, r_.budget_);
        p.spill->write(reinterpret_cast<const uint8_t*>(p.bytes.data()), p.bytes.size());
        p.bytes.clear();
    }
    if (++p.count == std::numeric_limits<uint32_t>::max()) tooMany();
}

void TreeBuilder::scalar(std::string_view name, Kind kind, const std::string& text, uint8_t flags) {
    if (inString_) misuse("a value inside a string");
    bool root = open_.empty() && scalarRoot_;
    if (open_.empty() && !root) misuse("a value outside a container");
    Item it;
    it.kind = kind;
    it.flags = flags;
    applyMark(it);
    it.offset = lead(name, it, !root && !inArray());
    it.length = text.size();
    buf_ += text;
    buf_ += ',';
    r_.writeBlock(buf_);
    if (root) {
        scalarRoot_ = false;
        item_ = it;
        done_ = true;
        return;
    }
    put(it);
}

void TreeBuilder::string(std::string_view name, std::string_view utf8) {
    std::string q = jsonQuoted(utf8);
    scalar(name, Kind::String, q, q.find('\\') != std::string::npos ? kValueEscapes : 0);
}

void TreeBuilder::number(std::string_view name, uint64_t n) {
    scalar(name, Kind::Number, std::to_string(n), kInteger);
}

void TreeBuilder::integer(std::string_view name, int64_t n) {
    scalar(name, Kind::Number, std::to_string(n), kInteger);
}

void TreeBuilder::numberText(std::string_view name, std::string_view text, bool integer) {
    scalar(name, Kind::Number, std::string(text), integer ? kInteger : 0);
}

void TreeBuilder::boolean(std::string_view name, bool b) {
    scalar(name, b ? Kind::True : Kind::False, b ? "true" : "false", 0);
}

void TreeBuilder::null(std::string_view name) {
    scalar(name, Kind::Null, "null", 0);
}

void TreeBuilder::beginString(std::string_view name) {
    if (inString_) misuse("a string inside a string");
    if (open_.empty()) misuse("a string outside a container");
    stringItem_ = Item{};
    stringItem_.kind = Kind::String;
    applyMark(stringItem_);
    stringItem_.offset = lead(name, stringItem_, !inArray());
    buf_ += '"';
    r_.writeBlock(buf_);
    inString_ = true;
}

void TreeBuilder::stringPiece(std::string_view utf8) {
    if (!inString_) misuse("a piece outside a string");
    if (utf8.empty()) return;
    std::string q = jsonQuoted(utf8);
    // Less its quotes
    std::string body = q.substr(1, q.size() - 2);
    if (body.find('\\') != std::string::npos) stringItem_.flags |= kValueEscapes;
    r_.writeBlock(body);
}

void TreeBuilder::endString() {
    if (!inString_) misuse("no string to end");
    std::string close = "\",";
    r_.writeBlock(close);
    // From its opening quote to its closing one
    stringItem_.length = r_.blockEnd() - 1 - stringItem_.offset;
    inString_ = false;
    put(stringItem_);
}

void TreeBuilder::open(Pending p) {
    open_.push_back(std::move(p));
    // A detached member is inside the root
    uint32_t depth = static_cast<uint32_t>(open_.size()) + (detached_ ? 1 : 0);
    if (depth > r_.deepest_) r_.deepest_ = depth;
}

void TreeBuilder::begin(std::string_view name, bool array, bool ranged, uint64_t offset,
                        uint64_t length) {
    if (inString_) misuse("a container inside a string");
    if (open_.empty()) misuse("a container outside the root");
    Pending p;
    p.array = array;
    p.item.kind = array ? Kind::Array : Kind::Object;
    applyMark(p.item);
    if (ranged) {
        if (!inArray()) misuse("a ranged container in an object");
        p.item.offset = offset;
        p.item.length = length;
    } else {
        // Its two bytes in the block, after its name
        p.item.offset = lead(name, p.item, !inArray());
        p.item.length = 2;
        buf_ += array ? "[]," : "{},";
        r_.writeBlock(buf_);
    }
    open(std::move(p));
}

void TreeBuilder::beginRoot(uint64_t offset, uint64_t length, bool array) {
    if (!open_.empty() || done_ || scalarRoot_) misuse("a second root");
    Pending p;
    p.array = array;
    p.item.kind = array ? Kind::Array : Kind::Object;
    p.item.offset = offset;
    p.item.length = length;
    open(std::move(p));
}

void TreeBuilder::scalarRoot() {
    if (!open_.empty() || done_) misuse("a second root");
    scalarRoot_ = true;
}

void TreeBuilder::beginDetached(std::string_view name, bool array) {
    if (!open_.empty() || done_) misuse("a second outermost container");
    detached_ = true;
    Pending p;
    p.array = array;
    p.item.kind = array ? Kind::Array : Kind::Object;
    p.item.offset = lead(name, p.item, true);
    p.item.length = 2;
    buf_ += array ? "[]," : "{},";
    r_.writeBlock(buf_);
    open(std::move(p));
}

void TreeBuilder::beginObject(std::string_view name) {
    begin(name, false, false, 0, 0);
}

void TreeBuilder::beginArray(std::string_view name) {
    begin(name, true, false, 0, 0);
}

void TreeBuilder::objectAt(uint64_t offset, uint64_t length) {
    begin({}, false, true, offset, length);
}

void TreeBuilder::arrayAt(uint64_t offset, uint64_t length) {
    begin({}, true, true, offset, length);
}

void TreeBuilder::attach(const Item& member) {
    if (inString_ || open_.empty() || inArray() || !member.hasKey())
        misuse("attach needs a named member and an open object");
    put(member);
}

void TreeBuilder::end() {
    if (open_.empty() || inString_) misuse("nothing to end");
    Pending p = std::move(open_.back());
    open_.pop_back();
    // Its children into the items, side by side
    p.item.count = p.count;
    p.item.first = p.count ? static_cast<uint32_t>(r_.itemsWritten_) : 0;
    if (p.spill) {
        if (!p.bytes.empty())
            p.spill->write(reinterpret_cast<const uint8_t*>(p.bytes.data()), p.bytes.size());
        r_.items_->appendShared(p.spill->finish());
    } else if (!p.bytes.empty()) {
        r_.items_->write(reinterpret_cast<const uint8_t*>(p.bytes.data()), p.bytes.size());
    }
    r_.itemsWritten_ += p.count;
    // The item indexes are 32 bits (the root is one more)
    if (r_.itemsWritten_ >= std::numeric_limits<uint32_t>::max() - 1) tooMany();
    if (open_.empty()) {
        item_ = p.item;
        done_ = true;
    } else {
        put(p.item);
    }
}

} // namespace bineye::record

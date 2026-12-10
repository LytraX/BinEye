// A Fields record: fields.h says what's here.
#include "record/fields.h"

#include "core/errors.h"
#include "core/floats.h"
#include "record/format.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <stdexcept>

namespace bineye::record {

namespace field {

uint8_t width(uint8_t t) {
    switch (t) {
    case kU8:
    case kI8:
        return 1;
    case kU16le:
    case kU16be:
    case kI16le:
    case kI16be:
        return 2;
    case kU32le:
    case kU32be:
    case kI32le:
    case kI32be:
    case kF32le:
    case kF32be:
        return 4;
    case kU64le:
    case kU64be:
    case kI64le:
    case kI64be:
    case kF64le:
    case kF64be:
    case kUleb128:
    case kSleb128:
        return 8;
    default:
        return 0;
    }
}

bool isSigned(uint8_t t) {
    return t == kI8 || t == kI16le || t == kI16be || t == kI32le || t == kI32be || t == kI64le ||
           t == kI64be || t == kSleb128;
}

bool isBig(uint8_t t) {
    return t == kU16be || t == kI16be || t == kU32be || t == kI32be || t == kU64be || t == kI64be ||
           t == kF32be || t == kF64be || t == kUtf16be;
}

const char* typeName(uint8_t t) {
    static const char* const names[] = {
        "",      "u8",    "i8",     "u16le", "u16be",   "i16le",   "i16be", "u32le",   "u32be",
        "i32le", "i32be", "u64le",  "u64be", "i64le",   "i64be",   "f32le", "f32be",   "f64le",
        "f64be", "ascii", "latin1", "str",   "str16le", "str16be", "bytes", "uleb128", "sleb128",
    };
    return t <= kLastType ? names[t] : "";
}

} // namespace field

namespace {

void put32(uint8_t* p, uint64_t v) {
    for (int i = 0; i < 4; ++i) p[i] = static_cast<uint8_t>(v >> (8 * i));
}
void put64(uint8_t* p, uint64_t v) {
    for (int i = 0; i < 8; ++i) p[i] = static_cast<uint8_t>(v >> (8 * i));
}
uint64_t get(const uint8_t* p, int n) {
    uint64_t v = 0;
    for (int i = n - 1; i >= 0; --i) v = (v << 8) | p[i];
    return v;
}

void putUtf8(std::string& out, uint32_t cp) {
    if (cp < 0x80) {
        out += static_cast<char>(cp);
    } else if (cp < 0x800) {
        out += static_cast<char>(0xC0 | (cp >> 6));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else if (cp < 0x10000) {
        out += static_cast<char>(0xE0 | (cp >> 12));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else {
        out += static_cast<char>(0xF0 | (cp >> 18));
        out += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    }
}

constexpr uint32_t kReplacement = 0xFFFD;

// UTF-8 as it is where it's well formed; each maximal bad subpart as U+FFFD (Unicode 3.9's
// "substitution of maximal subparts", as the WHATWG decoder does)
void utf8Text(std::string_view raw, std::string& out) {
    const auto* p = reinterpret_cast<const uint8_t*>(raw.data());
    size_t n = raw.size();
    for (size_t i = 0; i < n;) {
        uint8_t c = p[i];
        if (c < 0x80) {
            out += static_cast<char>(c);
            ++i;
            continue;
        }
        size_t need = 0;
        uint8_t lo = 0x80, hi = 0xBF;
        if (c >= 0xC2 && c <= 0xDF) {
            need = 1;
        } else if (c >= 0xE0 && c <= 0xEF) {
            need = 2;
            if (c == 0xE0) lo = 0xA0;
            if (c == 0xED) hi = 0x9F;
        } else if (c >= 0xF0 && c <= 0xF4) {
            need = 3;
            if (c == 0xF0) lo = 0x90;
            if (c == 0xF4) hi = 0x8F;
        } else {
            putUtf8(out, kReplacement);
            ++i;
            continue;
        }
        size_t k = 1;
        for (; k <= need && i + k < n; ++k) {
            uint8_t b = p[i + k];
            if (b < lo || b > hi) break;
            lo = 0x80;
            hi = 0xBF;
        }
        if (k <= need) {
            putUtf8(out, kReplacement);
            i += k;
            continue;
        }
        out.append(raw.substr(i, need + 1));
        i += need + 1;
    }
}

// UTF-16: a lone surrogate, or an odd last byte, as U+FFFD
void utf16Text(std::string_view raw, bool big, std::string& out) {
    const auto* p = reinterpret_cast<const uint8_t*>(raw.data());
    size_t units = raw.size() / 2;
    auto unit = [&](size_t k) -> uint32_t {
        return big ? (uint32_t{p[2 * k]} << 8) | p[2 * k + 1]
                   : (uint32_t{p[2 * k + 1]} << 8) | p[2 * k];
    };
    for (size_t k = 0; k < units; ++k) {
        uint32_t u = unit(k);
        if (u >= 0xD800 && u <= 0xDBFF && k + 1 < units) {
            uint32_t v = unit(k + 1);
            if (v >= 0xDC00 && v <= 0xDFFF) {
                putUtf8(out, 0x10000 + ((u - 0xD800) << 10) + (v - 0xDC00));
                ++k;
                continue;
            }
        }
        putUtf8(out, u >= 0xD800 && u <= 0xDFFF ? kReplacement : u);
    }
    if (raw.size() % 2) putUtf8(out, kReplacement);
}

} // namespace

uint64_t fieldBits(uint8_t type, std::string_view raw) {
    const auto* q = reinterpret_cast<const uint8_t*>(raw.data());
    if (field::isLeb(type)) {
        // Its seven-bit groups, lowest first; a signed one's sign is the last group's top bit
        uint64_t v = 0;
        size_t n = std::min<size_t>(raw.size(), 10);
        for (size_t k = 0; k < n; ++k) v |= uint64_t{q[k] & 0x7fu} << (7 * k);
        if (type == field::kSleb128 && n && n < 10 && (q[n - 1] & 0x40)) v |= UINT64_MAX << (7 * n);
        return v;
    }
    size_t w = field::width(type);
    if (!w || raw.size() < w) return 0;
    const auto* p = reinterpret_cast<const uint8_t*>(raw.data());
    uint64_t v = 0;
    if (field::isBig(type)) {
        for (size_t k = 0; k < w; ++k) v = (v << 8) | p[k];
    } else {
        for (size_t k = w; k-- > 0;) v = (v << 8) | p[k];
    }
    if (field::isSigned(type) && w < 8) {
        unsigned shift = static_cast<unsigned>(64 - 8 * w);
        v = static_cast<uint64_t>(static_cast<int64_t>(v << shift) >> shift);
    }
    return v;
}

double fieldFloat(uint8_t type, std::string_view raw) {
    uint64_t bits = fieldBits(type, raw);
    if (field::width(type) == 4) {
        auto w = static_cast<uint32_t>(bits);
        float f;
        std::memcpy(&f, &w, 4);
        return f;
    }
    double d;
    std::memcpy(&d, &bits, 8);
    return d;
}

uint64_t fieldInteger(const Item& it, std::string_view raw) {
    uint64_t bits = fieldBits(it.style & style::kFieldTypeMask, raw);
    if (!(it.style & style::kFieldBits)) return bits;
    uint64_t mask = it.bitWidth >= 64 ? UINT64_MAX : (uint64_t{1} << it.bitWidth) - 1;
    return (bits >> it.bitShift) & mask;
}

std::string fieldNumberText(const Item& it, std::string_view raw) {
    uint8_t type = it.style & style::kFieldTypeMask;
    if (field::isInteger(type)) {
        uint64_t bits = fieldInteger(it, raw);
        return field::isSigned(type) ? std::to_string(static_cast<int64_t>(bits))
                                     : std::to_string(bits);
    }
    if (field::isFloat(type)) {
        double d = fieldFloat(type, raw);
        if (!std::isfinite(d)) return {};
        return floats::shortest(d);
    }
    return {};
}

std::vector<uint8_t> fieldNumberValue(const Item& it, std::string_view raw) {
    uint8_t type = it.style & style::kFieldTypeMask;
    std::vector<uint8_t> v;
    if (field::isInteger(type)) {
        size_t w = field::width(type);
        uint64_t bits = fieldInteger(it, raw);
        v = {0, static_cast<uint8_t>(field::isSigned(type) ? 1 : 0),
             static_cast<uint8_t>((w * 8) & 0xFF), static_cast<uint8_t>((w * 8) >> 8)};
        for (size_t k = 0; k < w; ++k) v.push_back(static_cast<uint8_t>(bits >> (8 * k)));
    } else if (field::isFloat(type)) {
        double d = fieldFloat(type, raw);
        if (!std::isfinite(d)) return {};
        uint64_t bits;
        std::memcpy(&bits, &d, 8);
        v = {1, 1, 64, 0};
        for (int k = 0; k < 8; ++k) v.push_back(static_cast<uint8_t>(bits >> (8 * k)));
    }
    return v;
}

std::string fieldText(const Item& it, std::string_view raw) {
    uint8_t type = it.style & style::kFieldTypeMask;
    if (it.kind == Kind::Number) return fieldNumberText(it, raw);
    if (it.kind != Kind::String) return std::string(raw);
    std::string out;
    out.reserve(raw.size());
    switch (type) {
    case field::kAscii:
        for (char c : raw) {
            if (static_cast<uint8_t>(c) < 0x80)
                out += c;
            else
                putUtf8(out, kReplacement);
        }
        break;
    case field::kLatin1:
        for (char c : raw) putUtf8(out, static_cast<uint8_t>(c));
        break;
    case field::kUtf8:
        utf8Text(raw, out);
        break;
    case field::kUtf16le:
    case field::kUtf16be:
        utf16Text(raw, type == field::kUtf16be, out);
        break;
    default: {
        static const char* hex = "0123456789abcdef";
        out.reserve(raw.size() * 2);
        for (char c : raw) {
            out += hex[static_cast<uint8_t>(c) >> 4];
            out += hex[static_cast<uint8_t>(c) & 15];
        }
        break;
    }
    }
    return out;
}

uint32_t FieldsTree::add(const FieldNode& n0, uint32_t parentId) {
    FieldNode n = n0;
    n.parent = parentId;
    n.firstChild = n.lastChild = n.next = kNoField;
    n.children = 0;
    auto id = static_cast<uint32_t>(nodes.size());
    nodes.push_back(n);
    if (parentId == kNoField) {
        root = id;
    } else {
        FieldNode& p = nodes[parentId];
        if (p.lastChild == kNoField)
            p.firstChild = id;
        else
            nodes[p.lastChild].next = id;
        p.lastChild = id;
        ++p.children;
    }
    return id;
}

namespace {

class Writer {
public:
    Writer(const FieldsTree& t, Store& store, const Rope& input, uint64_t budget, ChunkSink& out)
        : t_(t), input_(input), out_(out), block_(store, budget), items_(store, budget) {}

    void run() {
        names();
        tables();
        computed();
        holders();
        bool dup = false;
        Run r = children(t_.root, 1, dup);
        Item it = item(t_.root, r);
        // The root is the whole input, and has no name; a list root has no bytes of its own
        it.offset = 0;
        it.length = t_.nodes[t_.root].kind == Kind::Array ? 0 : input_.size();
        if (t_.nodes[t_.root].kind == Kind::Array) it.flags |= kSynthetic;
        it.keyDelta = it.keyLength = 0;
        out_.appendShared(input_);
        out_.appendShared(block_.finish());
        out_.appendShared(items_.finish());
        uint8_t enc[kItemSize];
        encodeItem(it, enc);
        out_.write(enc, kItemSize);
        Trailer tr;
        tr.format = kFormatFields;
        tr.itemCount = written_ + 1;
        tr.root = written_;
        tr.itemsOffset = input_.size() + blockSize_;
        tr.maxDepth = deepest_;
        tr.flags = kTrailerScattered | (dup ? kTrailerDup : 0);
        tr.namesAt = input_.size();
        tr.tablesAt = tablesAt_;
        tr.tables = static_cast<uint32_t>(t_.tables.size());
        uint8_t tb[kTrailerSize];
        encodeTrailer(tr, tb);
        out_.write(tb, sizeof tb);
    }

private:
    struct Run {
        uint32_t first = 0, count = 0;
    };

    void block(const void* p, size_t n) {
        block_.write(static_cast<const uint8_t*>(p), n);
        blockSize_ += n;
    }

    void names() {
        nameAt_.reserve(t_.names.size());
        uint64_t at = 0;
        for (const std::string& n : t_.names) {
            std::string q = jsonQuoted(n);
            nameAt_.push_back({at, q.size()});
            block(q.data(), q.size());
            at += q.size();
        }
        tablesAt_ = input_.size() + at;
    }

    void tables() {
        // The directory, then each table
        uint64_t at = 4 * t_.tables.size();
        std::string dir;
        for (const FieldTable& tb : t_.tables) {
            uint8_t b[4];
            put32(b, at);
            dir.append(reinterpret_cast<const char*>(b), 4);
            at += 8 + 16 * tb.entries.size();
        }
        block(dir.data(), dir.size());
        for (const FieldTable& tb : t_.tables) {
            uint8_t head[8] = {};
            head[0] = tb.flags ? 1 : 0;
            put32(head + 4, tb.entries.size());
            block(head, 8);
            for (const auto& [value, name] : tb.entries) {
                uint8_t e[16];
                put64(e, value);
                put32(e + 8, name < nameAt_.size() ? nameAt_[name].first : 0);
                put32(e + 12, name < nameAt_.size() ? nameAt_[name].second : 0);
                block(e, 16);
            }
        }
    }

    // Each computed integer's eight bytes and each computed text's bytes, in the order of the
    // nodes
    void computed() {
        valueAt_.assign(t_.nodes.size(), 0);
        for (size_t k = 0; k < t_.nodes.size(); ++k) {
            const FieldNode& n = t_.nodes[k];
            if (n.hidden || !(n.marks & style::kFieldComputed)) continue;
            if (n.kind == Kind::Number) {
                valueAt_[k] = input_.size() + blockSize_;
                uint8_t b[8];
                put64(b, static_cast<uint64_t>(n.value));
                block(b, 8);
            } else if (computedText(n)) {
                valueAt_[k] = input_.size() + blockSize_;
                const std::string& text = t_.texts[static_cast<size_t>(n.value)];
                block(text.data(), text.size());
            }
        }
    }

    // The containers a field read at an offset is inside (kFieldHoldsAt): a byte's field may be
    // there though their own ranges don't hold it, so a search by range looks inside them too
    void holders() {
        holds_.assign(t_.nodes.size(), 0);
        for (size_t k = 0; k < t_.nodes.size(); ++k) {
            const FieldNode& n = t_.nodes[k];
            if (n.hidden || !(n.marks & style::kFieldAt)) continue;
            for (uint32_t p = n.parent; p != kNoField && !holds_[p]; p = t_.nodes[p].parent)
                holds_[p] = 1;
        }
    }

    bool computedText(const FieldNode& n) const {
        return n.text && n.kind == Kind::String && n.value >= 0 &&
               static_cast<uint64_t>(n.value) < t_.texts.size();
    }

    Item item(uint32_t id, const Run& r) {
        const FieldNode& n = t_.nodes[id];
        Item it;
        it.kind = n.kind;
        it.offset = n.offset;
        it.length = n.length;
        it.style = static_cast<uint16_t>(n.type | (n.marks & style::kFieldMarks));
        if (holds_[id]) it.style |= style::kFieldHoldsAt;
        if (n.kind == Kind::Number && field::isInteger(n.type)) it.flags |= kInteger;
        if ((n.marks & style::kFieldComputed) && n.kind == Kind::Number) {
            it.offset = valueAt_[id];
            it.length = 8;
        } else if (computedText(n)) {
            it.offset = valueAt_[id];
            it.length = t_.texts[static_cast<size_t>(n.value)].size();
        }
        if (it.container()) {
            it.count = r.count;
            it.first = r.count ? r.first : 0;
        } else {
            it.count = n.table;
            if (n.marks & style::kFieldBits) it.first = n.bitShift | (uint32_t{n.bitWidth} << 8);
        }
        if (n.name != kNoField && n.name < nameAt_.size()) {
            it.keyDelta = static_cast<uint32_t>(nameAt_[n.name].first);
            it.keyLength = static_cast<uint32_t>(nameAt_[n.name].second);
        }
        return it;
    }

    // A container's children's run, after their own; its first index and count
    // The kids and their runs live on two stacks shared by every level (a level's part starts at
    // `base` and is dropped on return), so a container costs no allocation of its own
    Run children(uint32_t id, uint32_t depth, bool& dup) {
        deepest_ = std::max(deepest_, depth);
        const size_t base = kids_.size();
        for (uint32_t c = t_.nodes[id].firstChild; c != kNoField; c = t_.nodes[c].next) {
            if (!t_.nodes[c].hidden) kids_.push_back(c);
        }
        const size_t n = kids_.size() - base;
        runs_.resize(base + n);
        for (size_t k = 0; k < n; ++k) {
            const FieldNode& c = t_.nodes[kids_[base + k]];
            if (c.kind == Kind::Object || c.kind == Kind::Array) {
                Run sub = children(kids_[base + k], depth + 1, dup);
                runs_[base + k] = sub;
            }
        }
        // A name a later member has too is shadowed by it (a name selector finds the last): the
        // members by name, then by place; each but the last of a name is shadowed
        shadowed_.clear();
        if (t_.nodes[id].kind == Kind::Object && n > 1) {
            named_.clear();
            for (size_t k = 0; k < n; ++k) {
                uint32_t nm = t_.nodes[kids_[base + k]].name;
                if (nm != kNoField) named_.push_back({nm, static_cast<uint32_t>(k)});
            }
            std::sort(named_.begin(), named_.end());
            for (size_t j = 1; j < named_.size(); ++j) {
                if (named_[j].first == named_[j - 1].first)
                    shadowed_.push_back(named_[j - 1].second);
            }
            if (!shadowed_.empty()) {
                dup = true;
                std::sort(shadowed_.begin(), shadowed_.end());
            }
        }
        Run r;
        r.first = written_;
        r.count = static_cast<uint32_t>(n);
        size_t next = 0;
        for (size_t k = 0; k < n; ++k) {
            Item it = item(kids_[base + k], runs_[base + k]);
            if (next < shadowed_.size() && shadowed_[next] == k) {
                it.flags |= kDupShadowed;
                ++next;
            }
            uint8_t enc[kItemSize];
            encodeItem(it, enc);
            items_.write(enc, kItemSize);
            ++written_;
        }
        kids_.resize(base);
        runs_.resize(base);
        return r;
    }

    const FieldsTree& t_;
    const Rope& input_;
    ChunkSink& out_;
    ChunkSink block_, items_;
    uint64_t blockSize_ = 0, tablesAt_ = 0;
    std::vector<std::pair<uint64_t, uint64_t>> nameAt_;
    std::vector<uint64_t> valueAt_;
    std::vector<uint8_t> holds_;
    std::vector<uint32_t> kids_, shadowed_;
    std::vector<Run> runs_;
    std::vector<std::pair<uint32_t, uint32_t>> named_; // a member's name and place
    uint32_t written_ = 0, deepest_ = 0;
};

} // namespace

void writeFieldsRecord(const FieldsTree& tree, Store& store, const Rope& input, uint64_t budget,
                       ChunkSink& out) {
    if (tree.root == kNoField ||
        (tree.nodes[tree.root].kind != Kind::Object && tree.nodes[tree.root].kind != Kind::Array))
        throw std::logic_error("a Fields record's root is a struct or a list");
    Writer(tree, store, input, budget, out).run();
}

FieldTableText fieldTable(const Reader& r, uint32_t index) {
    FieldTableText out;
    const Trailer& t = r.trailer();
    if (t.format != kFormatFields || index >= t.tables) return out;
    uint64_t room = t.itemsOffset - t.tablesAt;
    if (4ull * t.tables > room) return out;
    std::string d = r.bytes(t.tablesAt + 4ull * index, 4);
    uint64_t at = get(reinterpret_cast<const uint8_t*>(d.data()), 4);
    if (at + 8 > room) return out;
    std::string head = r.bytes(t.tablesAt + at, 8);
    const auto* h = reinterpret_cast<const uint8_t*>(head.data());
    out.flags = h[0] == 1;
    uint64_t n = get(h + 4, 4);
    if (n > (room - at - 8) / 16) return out;
    std::string body = r.bytes(t.tablesAt + at + 8, n * 16);
    const auto* b = reinterpret_cast<const uint8_t*>(body.data());
    for (uint64_t k = 0; k < n; ++k) {
        const uint8_t* e = b + 16 * k;
        uint64_t nameOff = get(e + 8, 4), nameLen = get(e + 12, 4);
        std::string name;
        if (t.namesAt + nameOff <= t.tablesAt && nameLen <= t.tablesAt - t.namesAt - nameOff)
            name = unescapeQuoted(r.bytes(t.namesAt + nameOff, nameLen));
        out.entries.emplace_back(get(e, 8), std::move(name));
    }
    return out;
}

} // namespace bineye::record

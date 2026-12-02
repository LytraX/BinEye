#include "edit.h"

#include "core/errors.h"

#include <algorithm>
#include <unordered_map>

namespace bineye::record {

namespace {

// What the buffer holds before it goes to the sink
constexpr size_t kFlushAt = 64 * 1024;
// A short value copied as it is costs a step per this many bytes: a step is otherwise an item
// looked at, which is far cheaper than copying a member's text
constexpr uint64_t kBytesPerStep = 32;

const char* kindWord(const Item& it) {
    switch (it.kind) {
    case Kind::Object:
        return "object";
    case Kind::Array:
        return "array";
    case Kind::String:
        return "string";
    case Kind::Number:
        return "number";
    case Kind::True:
    case Kind::False:
        return "bool";
    default:
        return "null";
    }
}

} // namespace

bool jsonItself(const Reader& r) {
    const Trailer& t = r.trailer();
    return r.format() == kFormatJson && r.dialect() == kDialectJson && t.comments == 0 &&
           !(t.flags & (kTrailerComments | kTrailerScattered));
}

void flushText(std::string& buf, ChunkSink& out) {
    if (buf.empty()) return;
    out.write(reinterpret_cast<const uint8_t*>(buf.data()), buf.size());
    buf.clear();
}

// ---- ItemText ---------------------------------------------------------------------------------

ItemText::ItemText(const Reader& r, const Item& it, std::string path, bool minify)
    : r_(r), it_(it), path_(std::move(path)), minify_(minify) {}

bool ItemText::step(uint64_t steps, std::string& buf, ChunkSink& out) {
    if (!run_) {
        bool own = jsonItself(r_) && !(it_.flags & kSynthetic) && !it_.alias;
        if (own && (!minify_ || !it_.container())) {
            if (it_.length >= kShareAt) {
                flushText(buf, out);
                out.appendShared(r_.rope().slice(it_.offset, it_.offset + it_.length));
            } else {
                buf += r_.raw(it_);
            }
            return true;
        }
        FormatOptions o;
        o.pretty = false;
        run_ = std::make_unique<FormatRun>(r_, o, it_, path_);
    }
    // The run writes to the sink itself: what's buffered goes first
    flushText(buf, out);
    return run_->step(steps, out);
}

// ---- EditRun ----------------------------------------------------------------------------------

bool ItemBits::any(uint64_t from, uint64_t to) const {
    to = std::min<uint64_t>(to, w_.size() * 64);
    while (from < to) {
        uint64_t w = w_[from >> 6] >> (from & 63);
        uint64_t left = 64 - (from & 63);
        if (to - from < left) w &= (uint64_t{1} << (to - from)) - 1;
        if (w) return true;
        from += left;
    }
    return false;
}

namespace {

// A short value of a strict JSON record copied straight into the buffer (no run of its own): the
// walk's common case, a member or an item it passes by. False: the caller makes an ItemText
bool copyShort(const Reader& r, bool json, const Item& it, std::string& buf) {
    if (!json || (it.flags & kSynthetic) || it.alias || it.length >= kShareAt) return false;
    buf += r.raw(it);
    return true;
}

} // namespace

EditRun::EditRun(const Reader& r, EditPlan plan)
    : r_(r),
      value_(std::move(plan.value)),
      appendKey_(std::move(plan.appendKey)),
      replaced_(r.itemCount()),
      removed_(r.itemCount()),
      appendTo_(r.itemCount()),
      marked_(r.itemCount()) {
    json_ = jsonItself(r_);
    for (uint64_t i : plan.replace) {
        if (replaced_.set(i)) ++matches_;
        anyMarked_ = marked_.set(i) || anyMarked_;
    }
    for (uint64_t i : plan.remove) {
        if (removed_.set(i)) ++matches_;
        anyMarked_ = marked_.set(i) || anyMarked_;
    }
    for (uint64_t i : plan.appendTo) {
        if (appendTo_.set(i)) ++appends_;
        anyMarked_ = marked_.set(i) || anyMarked_;
    }
    if (value_.size() < kShareAt) {
        small_.resize(static_cast<size_t>(value_.size()));
        if (!small_.empty())
            value_.read(0, small_.size(), reinterpret_cast<uint8_t*>(small_.data()));
    }
}

// The containers that hold a match, at any depth: children come before their parent (record.h),
// so one pass up the items marks a container when one of its children is marked, whatever order
// the format wrote its runs in
bool EditRun::scan(uint64_t& steps) {
    const uint64_t n = r_.itemCount();
    while (steps && scanAt_ < n) {
        --steps;
        uint64_t i = scanAt_++;
        Item it = r_.rawItem(i);
        if (!it.container() || it.count == 0) continue;
        if (marked_.any(it.first, uint64_t{it.first} + it.count)) marked_.set(i);
    }
    return scanAt_ >= n;
}

void EditRun::putValue(ChunkSink& out) {
    if (value_.size() < kShareAt) {
        buf_ += small_;
        return;
    }
    flushText(buf_, out);
    out.appendShared(value_);
}

bool EditRun::step(uint64_t steps, ChunkSink& out) {
    if (done_) return true;
    if (!scanned_) {
        scanned_ = anyMarked_ ? scan(steps) : true;
        if (!scanned_) return false;
    }
    // A value: replaced, walked into (it holds a change), or copied as it is
    auto put = [&](uint64_t index, const Item& it, std::string path) {
        if (replaced_.test(index)) {
            putValue(out);
            return;
        }
        if (it.container() && marked_.test(index)) {
            Frame f;
            f.it = it;
            f.index = index;
            f.path = std::move(path);
            if (it.kind == Kind::Object && removed_.any(it.first, uint64_t{it.first} + it.count)) {
                // Every member of a removed member's name goes (spec 9.1): a shadowed one never
                // comes back to light
                for (uint64_t k = 0; k < it.count; ++k) {
                    uint64_t at = uint64_t{it.first} + k;
                    if (removed_.test(at)) f.removeNames.insert(r_.key(r_.item(at)));
                }
            }
            buf_ += it.kind == Kind::Object ? '{' : '[';
            stack_.push_back(std::move(f));
            return;
        }
        if (copyShort(r_, json_, it, buf_))
            owed_ += it.length / kBytesPerStep; // a step per 32 bytes copied
        else
            copy_ = std::make_unique<ItemText>(r_, it, std::move(path));
    };
    if (!started_) {
        started_ = true;
        put(r_.trailer().root, r_.root(), "$");
    }
    while (steps) {
        // What short copies cost beyond their step
        if (owed_) {
            uint64_t pay = std::min(steps, owed_);
            steps -= pay;
            owed_ -= pay;
            continue;
        }
        if (copy_) {
            if (!copy_->step(steps, buf_, out)) {
                flushText(buf_, out);
                return false;
            }
            copy_.reset();
            --steps;
            continue;
        }
        if (stack_.empty()) {
            flushText(buf_, out);
            done_ = true;
            return true;
        }
        --steps;
        Frame& f = stack_.back();
        bool object = f.it.kind == Kind::Object;
        if (f.k == f.it.count) {
            if (object && !f.appended && appendTo_.test(f.index)) {
                f.appended = true;
                if (f.wrote) buf_ += ',';
                f.wrote = true;
                buf_ += appendKey_;
                buf_ += ':';
                putValue(out);
                continue;
            }
            buf_ += object ? '}' : ']';
            stack_.pop_back();
            if (buf_.size() >= kFlushAt) flushText(buf_, out);
            continue;
        }
        uint64_t at = uint64_t{f.it.first} + f.k;
        uint64_t k = f.k++;
        // Each position is its own value: an alias (which the callers expand first, Expansion) is
        // copied as its anchor's value, and the edits are keyed by the position, never the anchor
        uint64_t index = at;
        if (removed_.test(index)) continue;
        Item c = r_.item(at);
        std::string key;
        if (object && c.hasKey()) {
            if (c.complexKey() && !json_)
                throw FormatError{"complexKey", f.path, r_.raw(c).substr(0, 40)};
            if (!json_ || !f.removeNames.empty()) key = r_.key(c);
            if (!f.removeNames.empty() && f.removeNames.count(key)) continue;
        }
        if (f.wrote) buf_ += ',';
        f.wrote = true;
        // The path only for what can be refused (a converted value's words)
        std::string path;
        if (!json_) path = f.path + (object ? normalizedName(key) : "[" + std::to_string(k) + "]");
        if (object && c.hasKey()) {
            if (json_)
                buf_ += r_.bytes(c.keyOffset(), c.keyLength);
            else
                buf_ += jsonQuoted(key);
            buf_ += ':';
        }
        put(index, c, std::move(path));
        if (buf_.size() >= kFlushAt) flushText(buf_, out);
    }
    flushText(buf_, out);
    return false;
}

// ---- MergeRun ---------------------------------------------------------------------------------

struct MergeRun::Frame {
    bool object = true; // else arrays concatenated
    Item a, b;
    std::string path;
    int phase = 0;
    uint64_t k = 0;
    bool wrote = false;
    // B's names: each name's last member (its child index)
    std::unordered_map<std::string, uint64_t> bLast;
    std::unordered_set<std::string> aNames, bDone;
};

MergeRun::MergeRun(const Reader& a, const Reader& b, MergeOptions options)
    : a_(a), b_(b), opt_(options) {}

MergeRun::~MergeRun() = default;

void MergeRun::copy(const Reader& r, const Item& it, std::string path) {
    if (copyShort(r, jsonItself(r), it, buf_))
        owed_ += it.length / kBytesPerStep; // a step per 32 bytes copied
    else
        copy_ = std::make_unique<ItemText>(r, it, std::move(path));
}

void MergeRun::merge(const Item& a, const Item& b, const std::string& path) {
    bool aObj = a.kind == Kind::Object, bObj = b.kind == Kind::Object;
    bool aArr = a.kind == Kind::Array, bArr = b.kind == Kind::Array;
    if (aObj && bObj) {
        auto f = std::make_unique<Frame>();
        f->a = a;
        f->b = b;
        f->path = path;
        buf_ += '{';
        stack_.push_back(std::move(f));
        return;
    }
    if (aArr && bArr && opt_.concatArrays) {
        auto f = std::make_unique<Frame>();
        f->object = false;
        f->a = a;
        f->b = b;
        f->path = path;
        buf_ += '[';
        stack_.push_back(std::move(f));
        return;
    }
    // Arrays replaced, scalars replaced; a container against another kind is a clash
    bool clash = (aObj || aArr || bObj || bArr) && a.kind != b.kind;
    if (clash && opt_.refuseClash) throw MergeClash{path, kindWord(a), kindWord(b)};
    copy(b_, b, path);
}

bool MergeRun::step(uint64_t steps, ChunkSink& out) {
    if (!started_) {
        started_ = true;
        merge(a_.root(), b_.root(), "$");
    }
    // A member's name, as its record writes it: as written in strict JSON, else quoted again
    auto name = [&](const Reader& r, const Item& c, const std::string& key) {
        if (jsonItself(r))
            buf_ += r.bytes(c.keyOffset(), c.keyLength);
        else
            buf_ += jsonQuoted(key);
        buf_ += ':';
    };
    auto keyOf = [&](const Reader& r, const Item& c, const std::string& path) {
        if (c.complexKey()) throw FormatError{"complexKey", path, r.raw(c).substr(0, 40)};
        return r.key(c);
    };
    while (steps) {
        // What short copies cost beyond their step
        if (owed_) {
            uint64_t pay = std::min(steps, owed_);
            steps -= pay;
            owed_ -= pay;
            continue;
        }
        if (copy_) {
            if (!copy_->step(steps, buf_, out)) {
                flushText(buf_, out);
                return false;
            }
            copy_.reset();
            --steps;
            continue;
        }
        if (stack_.empty()) {
            flushText(buf_, out);
            return true;
        }
        --steps;
        Frame& f = *stack_.back();
        if (!f.object) {
            // A's items, then B's
            const Item& from = f.phase == 0 ? f.a : f.b;
            const Reader& r = f.phase == 0 ? a_ : b_;
            if (f.k == from.count) {
                f.k = 0;
                if (++f.phase == 2) {
                    buf_ += ']';
                    stack_.pop_back();
                }
                continue;
            }
            uint64_t k = f.k++;
            if (f.wrote) buf_ += ',';
            f.wrote = true;
            uint64_t index = f.phase == 0 ? k : f.a.count + k;
            copy(r, r.child(from, k), f.path + "[" + std::to_string(index) + "]");
            continue;
        }
        switch (f.phase) {
        case 0: // B's names, each to its last member
            if (f.k == f.b.count) {
                f.k = 0;
                f.phase = 1;
                continue;
            }
            {
                Item c = b_.child(f.b, f.k);
                f.bLast[keyOf(b_, c, f.path)] = f.k;
                ++f.k;
            }
            continue;
        case 1: // A's names
            if (f.k == f.a.count) {
                f.k = 0;
                f.phase = 2;
                continue;
            }
            {
                Item c = a_.child(f.a, f.k);
                f.aNames.insert(keyOf(a_, c, f.path));
                ++f.k;
            }
            continue;
        case 2: { // A's members; the last of a name merged with B's of that name
            if (f.k == f.a.count) {
                f.k = 0;
                f.phase = 3;
                continue;
            }
            Item c = a_.child(f.a, f.k++);
            std::string key = keyOf(a_, c, f.path);
            if (f.wrote) buf_ += ',';
            f.wrote = true;
            name(a_, c, key);
            std::string path = f.path + normalizedName(key);
            auto b = f.bLast.find(key);
            if (!(c.flags & kDupShadowed) && b != f.bLast.end()) {
                Item bc = b_.child(f.b, b->second);
                merge(c, bc, path); // f may be gone from here (a frame pushed)
            } else {
                copy(a_, c, std::move(path));
            }
            if (buf_.size() >= kFlushAt) flushText(buf_, out);
            continue;
        }
        default: { // B's names A hasn't: each once, at its first place, with its last value
            if (f.k == f.b.count) {
                buf_ += '}';
                stack_.pop_back();
                continue;
            }
            Item c = b_.child(f.b, f.k++);
            std::string key = keyOf(b_, c, f.path);
            if (f.aNames.count(key) || !f.bDone.insert(key).second) continue;
            Item last = b_.child(f.b, f.bLast[key]);
            if (f.wrote) buf_ += ',';
            f.wrote = true;
            name(b_, last, key);
            copy(b_, last, f.path + normalizedName(key));
            if (buf_.size() >= kFlushAt) flushText(buf_, out);
            continue;
        }
        }
    }
    flushText(buf_, out);
    return false;
}

// ---- TextRecord -------------------------------------------------------------------------------

TextRecord::TextRecord(Store& store, uint64_t budget)
    : budget_(budget), text_(std::make_unique<ChunkSink>(store, budget)) {}

void TextRecord::checkBudget() const {
    if (text_->written() > budget_)
        throw LimitError(engine_errors::limitOutput, {{"budget", byteCount(budget_)}});
}

bool TextRecord::index(uint64_t bytes, ChunkSink& out, uint32_t maxDepth) {
    if (!indexer_) {
        checkBudget();
        rope_ = text_->finish();
        // The text first, shared (no copy); the items after it
        out.appendShared(rope_);
        JsonOptions o;
        o.maxDepth = maxDepth;
        // A child's index is 32 bits
        o.maxItems = uint64_t{1} << 31;
        indexer_ = std::make_unique<JsonIndexer>(rope_, out, o);
    }
    if (!indexer_->step(bytes)) return false;
    indexer_->finish();
    return true;
}

// ---- Expansion --------------------------------------------------------------------------------

bool hasAliases(const Reader& r) {
    return (r.trailer().flags & kTrailerAliases) != 0;
}

Expansion::Expansion(Store& store, const Reader& r, uint64_t budget)
    : text_(std::make_unique<TextRecord>(store, budget)),
      sink_(std::make_unique<ChunkSink>(store, budget)) {
    FormatOptions o;
    o.pretty = false;
    run_ = std::make_unique<FormatRun>(r, o);
}

Expansion::~Expansion() = default;

bool Expansion::step(uint64_t steps) {
    if (!written_) {
        written_ = run_->step(steps, text_->text());
        text_->checkBudget();
        return false;
    }
    if (!text_->index(steps, *sink_)) return false;
    out_ = sink_->finish();
    return true;
}

} // namespace bineye::record

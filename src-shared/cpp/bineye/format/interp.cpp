// The format interpreter: interp.h says what's here.
#include "format/interp.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <exception>
#include <cstdio>
#include <cstring>
#include <set>
#include <unordered_map>

namespace bineye::format {

namespace {

using record::FieldNode;
using record::Kind;
using record::kNoField;
namespace field = record::field;
namespace style = record::style;

// A data error, and a limit: thrown inside, caught by parse()
struct DataFail {
    std::string message;
    uint64_t offset = 0, length = 0;
};
struct LimitFail {
    std::string message;
};

std::string hexOffset(uint64_t off) {
    static const char* hex = "0123456789abcdef";
    std::string s;
    do {
        s.insert(s.begin(), hex[off & 15]);
        off >>= 4;
    } while (off);
    return "0x" + s;
}

// The input, read through its rope. The last few runs of bytes read stay pinned, the least
// recently used one replaced: reading neighbouring fields costs no rope lookup each, and a
// description that goes back and forth between regions (a ZIP's central directory and each
// entry's local header) doesn't unpin a chunk each time. An input chunk read from a file is
// dropped when its last pin goes, and read whole again at the next.
class Source {
public:
    explicit Source(const Rope& r) : r_(r), size_(r.size()) {}
    uint64_t size() const { return size_; }

    // [off, off + n), inside the input (the caller checked)
    void read(uint64_t off, size_t n, uint8_t* dst) {
        if (!n) return;
        size_t k = 0;
        while (k < kPins && !inside(pins_[k], off, n)) ++k;
        if (k == kPins) {
            k = 0;
            for (size_t i = 1; i < kPins; ++i)
                if (used_[i] < used_[k]) k = i;
            pins_[k] = SpanPin(r_, off);
        }
        used_[k] = ++clock_;
        if (inside(pins_[k], off, n)) {
            std::memcpy(dst, pins_[k].data() + (off - pins_[k].start()), n);
            return;
        }
        r_.read(off, n, dst); // across two pieces
    }
    uint8_t byte(uint64_t off) {
        uint8_t b = 0;
        read(off, 1, &b);
        return b;
    }

private:
    static constexpr size_t kPins = 4;
    static bool inside(const SpanPin& p, uint64_t off, size_t n) {
        return p.data() && off >= p.start() && off + n <= p.start() + p.size();
    }
    const Rope& r_;
    uint64_t size_;
    std::array<SpanPin, kPins> pins_;
    std::array<uint64_t, kPins> used_{};
    uint64_t clock_ = 0;
};

struct Val {
    // Map: an interval lookup (map()), its index in Interp::maps_ in `i`
    enum T : uint8_t { Null, Int, Bytes, Str, Node, Map } t = Null;
    int64_t i = 0;
    uint64_t off = 0, len = 0;
    uint8_t type = field::kBytes; // Bytes: the field type it was read as
    const std::string* s = nullptr;
    uint32_t node = 0;
};

constexpr int64_t kUnregistered = -1; // an array whose items aren't indexed yet
constexpr uint8_t kHiddenMap = 1;     // a hidden `let`'s type: it names a map(), not a node

class Interp {
public:
    Interp(const Description& d, const Rope& input, const Limits& lim, ParseResult& out)
        : d_(d), src_(input), lim_(lim), out_(out), t_(out.tree) {
        t0_ = std::chrono::steady_clock::now();
        recName_.assign(d_.names.size(), kNoField);
        uint64_t size = src_.size();
        maxSteps_ = std::min<uint64_t>(
            lim_.stepsCap,
            lim_.stepsBase + std::min<uint64_t>(size, UINT64_MAX / 16) * lim_.stepsPerByte);
        maxFields_ = std::min<uint64_t>(lim_.fieldsCap, lim_.fieldsBase + size / 2);
        out_.maxSteps = maxSteps_;
        out_.maxFields = maxFields_;
        // The description's tables, their names among the record's
        for (const Table& tb : d_.tables) {
            record::FieldTable ft;
            ft.flags = tb.flags;
            for (const auto& [v, n] : tb.entries) ft.entries.emplace_back(v, nameOf(n));
            t_.tables.push_back(std::move(ft));
        }
    }

    void run() {
        try {
            FieldNode root;
            root.kind = Kind::Object;
            root.length = src_.size();
            uint32_t id = add(root, kNoField);
            uint64_t pos = 0;
            readStruct(d_.structs[d_.root], id, 0, src_.size(), pos, 0, nullptr);
        } catch (const DataFail& e) {
            out_.stop = Stop::Data;
            out_.message = e.message;
            out_.errors.push_back(placed(e));
        } catch (const LimitFail& e) {
            out_.stop = Stop::Limit;
            out_.message = e.message;
            out_.stopAt = reading_;
        }
        if (out_.stop != Stop::None && t_.root != kNoField)
            t_.nodes[t_.root].marks |= style::kFieldPartial;
        out_.steps = steps_;
    }

private:
    struct Frame {
        uint32_t node;
        uint64_t begin, end, pos;
        int8_t endian;
        const Frame* up;
        // The byte order was chosen from the data (`endian EXPR`): the structs inside take it
        bool chosen = false;
    };

    // An interval lookup: disjoint, sorted ranges, each with its value
    struct Map {
        uint32_t name = 0; // the description's name of the `let` that built it
        std::vector<uint64_t> starts, ends;
        std::vector<int64_t> values;
    };

    // ---- the counts

    // An error at its bytes; an expression's, which has none, at the statement it's in
    DataError placed(const DataFail& e) const {
        if (!e.offset && !e.length) return {here_, 0, e.message};
        return {e.offset, e.length, e.message};
    }

    void step(uint64_t n = 1) {
        steps_ += n;
        if (steps_ > maxSteps_) throw LimitFail{"Stopped at " + grouped(maxSteps_) + " steps."};
        if ((steps_ & 4095) < n || n > 4096) {
            if (lim_.check) lim_.check(lim_.checkArg);
            if (lim_.maxMs > 0) {
                double ms = std::chrono::duration<double, std::milli>(
                                std::chrono::steady_clock::now() - t0_)
                                .count();
                if (ms > lim_.maxMs)
                    throw LimitFail{"Stopped after " + grouped(static_cast<uint64_t>(lim_.maxMs)) +
                                    " ms."};
            }
        }
    }

    // An array's complete items, and its k-th of them. An array still being read has those it
    // has read so far (its open list), so an item's expressions see the items before it
    const std::vector<uint32_t>* openItems(uint32_t id) const {
        for (size_t k = open_.size(); k-- > 0;)
            if (open_[k].first == id) return open_[k].second;
        return nullptr;
    }
    uint32_t itemCount(uint32_t id) const {
        const FieldNode& a = t_.nodes[id];
        if (a.value != kUnregistered) return items_[static_cast<size_t>(a.value)];
        const std::vector<uint32_t>* o = openItems(id);
        return o ? static_cast<uint32_t>(o->size()) : 0;
    }
    uint32_t itemOf(uint32_t id, uint32_t k) const {
        const FieldNode& a = t_.nodes[id];
        if (a.value != kUnregistered) return items_[static_cast<size_t>(a.value) + 1 + k];
        return (*openItems(id))[k];
    }

    uint32_t add(const FieldNode& n, uint32_t parent) {
        reading_ = n.offset;
        if (t_.nodes.size() >= maxFields_)
            throw LimitFail{"Stopped at " + grouped(maxFields_) + " fields."};
        return t_.add(n, parent);
    }

    // The record's name for a description's name, added the first time a field has it
    uint32_t nameOf(uint32_t descName) {
        if (descName == kEmpty) return kNoField;
        if (recName_[descName] == kNoField) {
            recName_[descName] = static_cast<uint32_t>(t_.names.size());
            t_.names.push_back(d_.names[descName]);
        }
        return recName_[descName];
    }
    // The same, for a lookup: kNoField when no field has it yet
    uint32_t knownName(uint32_t descName) const {
        return descName < recName_.size() ? recName_[descName] : kNoField;
    }

    const std::string& word(uint32_t descName) const { return d_.names[descName]; }

    void need(uint64_t pos, uint64_t n, uint64_t end, const std::string& what) const {
        if (pos > end || end - pos < n) {
            uint64_t left = pos > end ? 0 : end - pos;
            throw DataFail{what + " at " + hexOffset(pos) + " needs " + grouped(n) + " byte" +
                               (n == 1 ? "" : "s") + "; " + grouped(left) + " left",
                           pos, left};
        }
    }

    uint64_t readUint(uint64_t off, unsigned w, bool big) {
        uint8_t b[8];
        src_.read(off, w, b);
        uint64_t v = 0;
        if (big) {
            for (unsigned k = 0; k < w; ++k) v = (v << 8) | b[k];
        } else {
            for (unsigned k = w; k-- > 0;) v = (v << 8) | b[k];
        }
        return v;
    }

    // ---- values

    static Val num(int64_t i) {
        Val v;
        v.t = Val::Int;
        v.i = i;
        return v;
    }
    int64_t asInt(const Val& v, const char* what) const {
        // An integer read as bit fields is its integer too
        if (v.t == Val::Node) {
            auto h = holders_.find(v.node);
            if (h != holders_.end()) {
                // A u64 of 2^63 or more has no int64, as a field's
                if (h->second > static_cast<uint64_t>(INT64_MAX)) {
                    const FieldNode& n = t_.nodes[v.node];
                    std::string name = n.name != kNoField ? t_.names[n.name] + ": " : std::string();
                    throw tooLarge(name, h->second, n.offset, n.length);
                }
                return static_cast<int64_t>(h->second);
            }
        }
        if (v.t != Val::Int) throw DataFail{std::string(what) + ": not a number", 0, 0};
        return v.i;
    }
    uint64_t asCount(const Val& v, const char* what) const {
        int64_t i = asInt(v, what);
        if (i < 0)
            throw DataFail{std::string(what) + " is negative (" + std::to_string(i) + ")", 0, 0};
        return static_cast<uint64_t>(i);
    }
    // An integer read as bit fields is its integer wherever a value is used, not a name for its
    // container; any other value as it is
    Val scalar(const Val& v) const {
        if (v.t == Val::Node && holders_.count(v.node)) return num(asInt(v, "a value"));
        return v;
    }
    bool truthy(const Val& given) const {
        const Val v = scalar(given);
        switch (v.t) {
        case Val::Null:
            return false;
        case Val::Int:
            return v.i != 0;
        case Val::Bytes:
            return v.len != 0;
        case Val::Str:
            return !v.s->empty();
        case Val::Node:
        case Val::Map:
            return true;
        }
        return false;
    }

    // An unsigned value past an expression's int64, in words: "u64le(): 0xffffffffffffffff is
    // larger than an expression can hold (2^63 - 1)"
    static DataFail tooLarge(const std::string& what, uint64_t value, uint64_t offset,
                             uint64_t length) {
        return DataFail{
            what + hexOffset(value) + " is larger than an expression can hold (2^63 - 1)", offset,
            length};
    }

    // A float as an expression's integer, its fraction dropped; NaN, the infinities and a value
    // past int64's range are a data error, never a saturated or made-up number
    int64_t floatToInt(double x, const FieldNode& n) const {
        if (std::isnan(x) || !(x >= -9223372036854775808.0 && x < 9223372036854775808.0)) {
            char text[40];
            std::snprintf(text, sizeof text, "%.17g", x);
            std::string what = n.name != kNoField ? t_.names[n.name] + ": " : std::string();
            throw DataFail{what + text + " doesn't fit an expression's integer", n.offset,
                           n.length};
        }
        return static_cast<int64_t>(x);
    }

    Val nodeVal(uint32_t id) const {
        const FieldNode& n = t_.nodes[id];
        Val v;
        if (n.hidden) {
            if (n.type == kHiddenMap) {
                v.t = Val::Map;
                v.i = n.value;
                return v;
            }
            v.t = Val::Node;
            v.node = static_cast<uint32_t>(n.value);
            return v;
        }
        switch (n.kind) {
        case Kind::Number:
            if (field::isFloat(n.type)) {
                double d;
                std::memcpy(&d, &n.value, 8);
                return num(floatToInt(d, n));
            }
            // A u64 of 2^63 or more has no int64: a data error in words, never a negative
            if (n.value < 0 && !field::isSigned(n.type) && field::width(n.type) == 8) {
                std::string what = n.name != kNoField ? t_.names[n.name] + ": " : std::string();
                throw tooLarge(what, static_cast<uint64_t>(n.value), n.offset, n.length);
            }
            return num(n.value);
        case Kind::String:
            if (n.text) {
                v.t = Val::Str;
                v.s = &t_.texts[static_cast<size_t>(n.value)];
                return v;
            }
            v.t = Val::Bytes;
            v.off = n.offset;
            v.len = n.length;
            v.type = n.type;
            return v;
        case Kind::Object:
        case Kind::Array:
            v.t = Val::Node;
            v.node = id;
            return v;
        default:
            return v; // a missing value
        }
    }

    uint32_t child(uint32_t parent, uint32_t recName) const {
        if (recName == kNoField) return kNoField;
        for (uint32_t c = t_.nodes[parent].firstChild; c != kNoField; c = t_.nodes[c].next) {
            if (t_.nodes[c].name == recName) return c;
        }
        return kNoField;
    }

    Val lookup(uint32_t name, const Frame& f) {
        switch (name) {
        case kUnderscore:
            if (curItem_ == kNoField) throw DataFail{"'_' outside an array", f.pos, 0};
            return nodeVal(curItem_);
        case kIndex:
            return num(curIndex_);
        case kPos:
            return num(static_cast<int64_t>(f.pos));
        case kStart:
            return num(static_cast<int64_t>(f.begin));
        case kEnd:
            return num(static_cast<int64_t>(f.end));
        case kSize:
            return num(static_cast<int64_t>(src_.size()));
        case kRoot: {
            Val v;
            v.t = Val::Node;
            v.node = t_.root;
            return v;
        }
        case kParent: {
            Val v;
            if (f.up) {
                v.t = Val::Node;
                v.node = f.up->node;
            }
            return v;
        }
        default:
            break;
        }
        // In a function's body: its arguments (the parser lets it name nothing else)
        if (calls_) {
            for (size_t k = 0; k < fnArgs_; ++k) {
                if (locals_[fnBase_ + k].first == name) return locals_[fnBase_ + k].second;
            }
        }
        uint32_t rn = knownName(name);
        for (const Frame* p = &f; p; p = p->up) {
            step();
            uint32_t c = child(p->node, rn);
            if (c != kNoField) return nodeVal(c);
        }
        return Val{}; // a field that isn't there (an `if` that was false)
    }

    // Two byte ranges of the input, or a range and a literal, compared in bounded reads
    bool sameBytes(uint64_t aOff, uint64_t n, const Val& b) {
        uint8_t x[4096], y[4096];
        for (uint64_t done = 0; done < n;) {
            size_t k = static_cast<size_t>(std::min<uint64_t>(n - done, sizeof x));
            src_.read(aOff + done, k, x);
            const uint8_t* other;
            if (b.t == Val::Str) {
                other = reinterpret_cast<const uint8_t*>(b.s->data()) + done;
            } else {
                src_.read(b.off + done, k, y);
                other = y;
            }
            if (std::memcmp(x, other, k) != 0) return false;
            done += k;
        }
        return true;
    }

    bool equal(const Val& givenA, const Val& givenB) {
        const Val a = scalar(givenA), b = scalar(givenB);
        if (a.t == Val::Null || b.t == Val::Null) return false;
        if (a.t == Val::Int && b.t == Val::Int) return a.i == b.i;
        auto size = [](const Val& v) -> int64_t {
            if (v.t == Val::Bytes) return static_cast<int64_t>(v.len);
            if (v.t == Val::Str) return static_cast<int64_t>(v.s->size());
            return -1;
        };
        int64_t na = size(a), nb = size(b);
        if (na >= 0 && nb >= 0) {
            step(1 + static_cast<uint64_t>(na) / 64);
            if (na != nb) return false;
            if (a.t == Val::Str && b.t == Val::Str) return *a.s == *b.s;
            const Val& r = a.t == Val::Bytes ? a : b;
            const Val& o = a.t == Val::Bytes ? b : a;
            return sameBytes(r.off, r.len, o);
        }
        if (a.t == Val::Node && b.t == Val::Node) return a.node == b.node;
        throw DataFail{"comparing values of different kinds", 0, 0};
    }

    int64_t checked(Op op, int64_t a, int64_t b) {
        int64_t r = 0;
        bool ovf = false;
        switch (op) {
        case Op::Add:
            ovf = (b > 0 && a > INT64_MAX - b) || (b < 0 && a < INT64_MIN - b);
            if (!ovf) r = a + b;
            break;
        case Op::Sub:
            ovf = (b < 0 && a > INT64_MAX + b) || (b > 0 && a < INT64_MIN + b);
            if (!ovf) r = a - b;
            break;
        case Op::Mul:
            if (a != 0 && b != 0) {
                if (a == -1 || b == -1)
                    ovf = a == INT64_MIN || b == INT64_MIN;
                else
                    ovf = (a > 0) == (b > 0) ? (a > 0 ? a > INT64_MAX / b : a < INT64_MAX / b)
                                             : (a > 0 ? b < INT64_MIN / a : a < INT64_MIN / b);
            }
            if (!ovf) r = a * b;
            break;
        case Op::Div:
        case Op::Mod:
            if (b == 0) throw DataFail{"a division by zero", 0, 0};
            if (a == INT64_MIN && b == -1)
                ovf = true;
            else
                r = op == Op::Div ? a / b : a % b;
            break;
        case Op::Shl:
            if (b < 0 || b > 63) throw DataFail{"a shift past 63", 0, 0};
            r = static_cast<int64_t>(static_cast<uint64_t>(a) << b);
            break;
        case Op::Shr:
            if (b < 0 || b > 63) throw DataFail{"a shift past 63", 0, 0};
            r = static_cast<int64_t>(static_cast<uint64_t>(a) >> b);
            break;
        default:
            break;
        }
        if (ovf) throw DataFail{"an arithmetic overflow", 0, 0};
        return r;
    }

    // A negative offset counts from the input's end
    int64_t absOffset(int64_t o) const { return o < 0 ? static_cast<int64_t>(src_.size()) + o : o; }

    Val search(const Val& nd, int64_t from, int64_t to) {
        if (nd.t != Val::Str || nd.s->empty()) throw DataFail{"search() needs a string", 0, 0};
        const std::string& n = *nd.s;
        int64_t last = static_cast<int64_t>(src_.size()) - static_cast<int64_t>(n.size());
        if (last < 0) return num(-1);
        from = std::clamp<int64_t>(absOffset(from), 0, last);
        to = std::clamp<int64_t>(absOffset(to), 0, last);
        // The positions it may look at: from `from` towards `to`, at most maxScan of them
        uint64_t span = static_cast<uint64_t>(from <= to ? to - from : from - to) + 1;
        uint64_t looked = std::min<uint64_t>(span, lim_.maxScan);
        int64_t lo = from <= to ? from : from - static_cast<int64_t>(looked) + 1;
        std::vector<uint8_t> buf(static_cast<size_t>(looked + n.size() - 1));
        src_.read(static_cast<uint64_t>(lo), buf.size(), buf.data());
        step(1 + looked / 64);
        for (uint64_t k = 0; k < looked; ++k) {
            uint64_t at = from <= to ? k : looked - 1 - k;
            if (buf[at] == static_cast<uint8_t>(n[0]) &&
                std::memcmp(buf.data() + at, n.data(), n.size()) == 0)
                return num(lo + static_cast<int64_t>(at));
        }
        if (span > lim_.maxScan)
            throw LimitFail{"Stopped: a search() looked at " + grouped(lim_.maxScan) + " bytes."};
        return num(-1);
    }

    // parse_int(text, base): the digits of a base from 2 to 36 (either case past 9), after any
    // spaces and before any spaces and NUL bytes, as tar pads its numbers ("0000644 \0", "   644
    // "); a text of only padding is 0. Anything else, and a value past 2^63 - 1, is a data error
    int64_t parseInt(const Val& v, int64_t base, const Frame& f) {
        if (base < 2 || base > 36)
            throw DataFail{"parse_int(): the base " + std::to_string(base) + " isn't 2 to 36",
                           f.pos, 0};
        uint64_t off = 0, len = 0;
        if (v.t == Val::Bytes) {
            off = v.off;
            len = v.len;
        } else if (v.t == Val::Str) {
            len = v.s->size();
        } else {
            throw DataFail{"parse_int() needs a text", f.pos, 0};
        }
        step(1 + len / 64);
        auto at = [&](uint64_t k) -> uint8_t {
            return v.t == Val::Str ? static_cast<uint8_t>((*v.s)[static_cast<size_t>(k)])
                                   : src_.byte(off + k);
        };
        // The text in words: at most 32 bytes, quoted, those that aren't printable ASCII as \xNN
        auto shown = [&]() {
            std::string s = "\"";
            for (uint64_t k = 0; k < len && k < 32; ++k) {
                uint8_t c = at(k);
                if (c >= 0x20 && c < 0x7f && c != '"' && c != '\\') {
                    s.push_back(static_cast<char>(c));
                } else {
                    static const char* hex = "0123456789abcdef";
                    s += "\\x";
                    s.push_back(hex[c >> 4]);
                    s.push_back(hex[c & 15]);
                }
            }
            return s + (len > 32 ? "...\"" : "\"");
        };
        auto bad = [&](const std::string& why) {
            return DataFail{"parse_int(): " + shown() + why, v.t == Val::Bytes ? off : f.pos,
                            v.t == Val::Bytes ? len : 0};
        };
        uint64_t k = 0;
        while (k < len && at(k) == ' ') ++k;
        uint64_t value = 0;
        for (; k < len; ++k) {
            uint8_t c = at(k);
            int d = c >= '0' && c <= '9'   ? c - '0'
                    : c >= 'a' && c <= 'z' ? c - 'a' + 10
                    : c >= 'A' && c <= 'Z' ? c - 'A' + 10
                                           : 99;
            if (d >= base) break;
            if (value > (static_cast<uint64_t>(INT64_MAX) - static_cast<uint64_t>(d)) /
                            static_cast<uint64_t>(base))
                throw bad(" is larger than an expression can hold (2^63 - 1)");
            value = value * static_cast<uint64_t>(base) + static_cast<uint64_t>(d);
        }
        for (; k < len; ++k) {
            uint8_t c = at(k);
            if (c != ' ' && c != 0) throw bad(" isn't a base-" + std::to_string(base) + " number");
        }
        return static_cast<int64_t>(value);
    }

    // uint_be(o, n) and int_be(o, n): the n bytes at o (1 to 16) as a big-endian integer, unsigned
    // or two's complement. Leading bytes that only extend the value (zeros, or a negative's 0xFF)
    // may be any number; a value outside an expression's int64 is a data error at those bytes
    int64_t bigEndian(bool sign, int64_t at, int64_t n) {
        const char* name = sign ? "int_be()" : "uint_be()";
        if (n < 1 || n > 16)
            throw DataFail{
                std::string(name) + ": the length " + std::to_string(n) + " isn't 1 to 16", 0, 0};
        int64_t o = absOffset(at);
        if (o < 0) throw DataFail{std::string(name) + " before the input's start", 0, 0};
        uint64_t off = static_cast<uint64_t>(o), len = static_cast<uint64_t>(n);
        need(off, len, src_.size(), name);
        uint8_t b[16];
        src_.read(off, static_cast<size_t>(len), b);
        bool negative = sign && (b[0] & 0x80);
        uint8_t fill = negative ? 0xFF : 0x00;
        // Past the extending bytes at most 8 remain, and their top bit must still be the sign's
        size_t k = 0;
        while (k + 8 < len && b[k] == fill) ++k;
        bool fits = len - k <= 8 && (len - k < 8 || ((b[k] & 0x80) != 0) == negative);
        if (!fits)
            throw DataFail{std::string(name) + ": the " + std::to_string(len) + " bytes at " +
                               hexOffset(off) + " are " +
                               (negative ? "below -2^63" : "larger than an expression can hold") +
                               (negative ? "" : " (2^63 - 1)"),
                           off, len};
        uint64_t u = negative ? UINT64_MAX : 0;
        for (; k < len; ++k) u = (u << 8) | b[k];
        return static_cast<int64_t>(u);
    }

    Val call(const Expr& e, const Frame& f) {
        auto arg = [&](size_t k) -> Val { return eval(*e.kids[k], f); };
        switch (e.name) {
        case kFnLen: {
            Val v = arg(0);
            if (v.t == Val::Bytes) return num(static_cast<int64_t>(v.len));
            if (v.t == Val::Str) return num(static_cast<int64_t>(v.s->size()));
            if (v.t == Val::Node && t_.nodes[v.node].kind == Kind::Array)
                return num(itemCount(v.node));
            throw DataFail{"len() of a value with no length", f.pos, 0};
        }
        case kFnExists:
            return num(arg(0).t != Val::Null);
        case kFnMin:
            return num(std::min(asInt(arg(0), "min()"), asInt(arg(1), "min()")));
        case kFnMax:
            return num(std::max(asInt(arg(0), "max()"), asInt(arg(1), "max()")));
        case kFnU8:
        case kFnU16le:
        case kFnU32le:
        case kFnU64le:
        case kFnU16be:
        case kFnU32be:
        case kFnU64be: {
            unsigned w = e.name == kFnU8                              ? 1
                         : (e.name == kFnU16le || e.name == kFnU16be) ? 2
                         : (e.name == kFnU32le || e.name == kFnU32be) ? 4
                                                                      : 8;
            bool big = e.name == kFnU16be || e.name == kFnU32be || e.name == kFnU64be;
            int64_t o = absOffset(asInt(arg(0), "an offset"));
            if (o < 0) throw DataFail{word(e.name) + "() before the input's start", 0, 0};
            need(static_cast<uint64_t>(o), w, src_.size(), word(e.name) + "()");
            uint64_t u = readUint(static_cast<uint64_t>(o), w, big);
            // A u64 of 2^63 or more has no int64: a data error in words, never a negative
            if (u > static_cast<uint64_t>(INT64_MAX))
                throw tooLarge(word(e.name) + "(): ", u, static_cast<uint64_t>(o), w);
            return num(static_cast<int64_t>(u));
        }
        case kFnParseInt:
            return num(parseInt(arg(0), asInt(arg(1), "parse_int()'s base"), f));
        case kFnUintBe:
        case kFnIntBe:
            return num(bigEndian(e.name == kFnIntBe, asInt(arg(0), "an offset"),
                                 asInt(arg(1), "a length")));
        case kFnSearch: {
            Val nd = arg(0);
            int64_t from = asInt(arg(1), "search()'s from"), to = asInt(arg(2), "search()'s to");
            return search(nd, from, to);
        }
        case kFnMap:
            return buildMap(e, f);
        case kFnFind:
        case kFnFindLast: {
            // find(): the first item for which the predicate is true; find_last(): the last
            bool last = e.name == kFnFindLast;
            Val a = arg(0);
            if (a.t == Val::Null) return Val{};
            if (a.t != Val::Node || t_.nodes[a.node].kind != Kind::Array)
                throw DataFail{word(e.name) + "() needs an array", f.pos, 0};
            // `_` and `_index` are the caller's again on every way out, a predicate that fails too
            struct Restore {
                uint32_t& item;
                int64_t& index;
                uint32_t savedItem;
                int64_t savedIndex;
                ~Restore() {
                    item = savedItem;
                    index = savedIndex;
                }
            } restore{curItem_, curIndex_, curItem_, curIndex_};
            Val out;
            for (uint32_t j = 0, n = itemCount(a.node); j < n; ++j) {
                step();
                uint32_t k = last ? n - 1 - j : j;
                curItem_ = itemOf(a.node, k);
                curIndex_ = k;
                if (truthy(eval(*e.kids[1], f))) {
                    out = nodeVal(curItem_);
                    break;
                }
            }
            return out;
        }
        default:
            break;
        }
        throw DataFail{"an unknown function", f.pos, 0};
    }

    // map(array, start, length, value): each item's interval [start, start + length) with its
    // value, worked out over `_` (the item) and `_index`; an empty one is left out. Built once
    // (a `let`'s whole expression) into disjoint ranges, sorted, so a lookup is a binary search.
    // Where intervals overlap, the one that starts last holds the address (a section inside
    // another), and of two that start together, the first in the array
    Val buildMap(const Expr& e, const Frame& f) {
        Val a = eval(*e.kids[0], f);
        if (a.t == Val::Null) return Val{};
        if (a.t != Val::Node || t_.nodes[a.node].kind != Kind::Array)
            throw DataFail{"map() needs an array", f.pos, 0};
        struct Interval {
            uint64_t start, end;
            int64_t value;
            uint32_t order;
        };
        std::vector<Interval> in;
        struct Restore {
            uint32_t& item;
            int64_t& index;
            uint32_t savedItem;
            int64_t savedIndex;
            ~Restore() {
                item = savedItem;
                index = savedIndex;
            }
        } restore{curItem_, curIndex_, curItem_, curIndex_};
        for (uint32_t k = 0, n = itemCount(a.node); k < n; ++k) {
            step();
            curItem_ = itemOf(a.node, k);
            curIndex_ = k;
            uint64_t start = asCount(eval(*e.kids[1], f), "map()'s start");
            uint64_t length = asCount(eval(*e.kids[2], f), "map()'s length");
            int64_t value = asInt(eval(*e.kids[3], f), "map()'s value");
            if (!length) continue;
            if (start > UINT64_MAX - length)
                throw DataFail{"map(): an interval past 2^64 at " + hexOffset(start), 0, 0};
            in.push_back({start, start + length, value, k});
        }
        // A sweep over the intervals' edges: at each edge, the open interval that started last
        // (the first in the array of those that start together) holds what follows it
        step(1 + in.size() * 4);
        std::vector<uint64_t> edges;
        edges.reserve(in.size() * 2);
        for (const Interval& v : in) {
            edges.push_back(v.start);
            edges.push_back(v.end);
        }
        std::sort(edges.begin(), edges.end());
        edges.erase(std::unique(edges.begin(), edges.end()), edges.end());
        std::vector<uint32_t> byStart(in.size());
        for (uint32_t k = 0; k < byStart.size(); ++k) byStart[k] = k;
        std::stable_sort(byStart.begin(), byStart.end(),
                         [&](uint32_t x, uint32_t y) { return in[x].start < in[y].start; });
        // Open intervals, the one that holds first: the latest start, then the earliest item
        auto before = [&](uint32_t x, uint32_t y) {
            if (in[x].start != in[y].start) return in[x].start > in[y].start;
            return in[x].order < in[y].order;
        };
        std::set<uint32_t, decltype(before)> open(before);
        Map m;
        size_t next = 0;
        for (size_t k = 0; k + 1 < edges.size(); ++k) {
            uint64_t at = edges[k];
            while (next < byStart.size() && in[byStart[next]].start == at)
                open.insert(byStart[next++]);
            // The first open interval that hasn't ended holds [at, the next edge): an edge is
            // every interval's end. Ended ones are dropped when they come first
            const Interval* holder = nullptr;
            for (auto it = open.begin(); it != open.end();) {
                if (in[*it].end <= at) {
                    it = open.erase(it);
                    continue;
                }
                holder = &in[*it];
                break;
            }
            if (!holder) continue;
            uint64_t to = edges[k + 1];
            if (!m.starts.empty() && m.ends.back() == at && m.values.back() == holder->value)
                m.ends.back() = to;
            else {
                m.starts.push_back(at);
                m.ends.push_back(to);
                m.values.push_back(holder->value);
            }
        }
        maps_.push_back(std::move(m));
        Val v;
        v.t = Val::Map;
        v.i = static_cast<int64_t>(maps_.size() - 1);
        return v;
    }

    // The value of the interval that holds x; an address in none is a data error, placed at the
    // statement that asked
    int64_t lookupMap(const Map& m, int64_t x) {
        step(1 + static_cast<uint64_t>(std::log2(static_cast<double>(m.starts.size() + 1))));
        if (x >= 0) {
            auto u = static_cast<uint64_t>(x);
            auto it = std::upper_bound(m.starts.begin(), m.starts.end(), u);
            if (it != m.starts.begin()) {
                size_t k = static_cast<size_t>(it - m.starts.begin()) - 1;
                if (u < m.ends[k]) return m.values[k];
            }
        }
        throw DataFail{(x < 0 ? "-" + hexOffset(static_cast<uint64_t>(0) - static_cast<uint64_t>(x))
                              : hexOffset(static_cast<uint64_t>(x))) +
                           " is in none of " + word(m.name) + "'s intervals",
                       0, 0};
    }

    // A description's function: its arguments worked out where it's called, then its body over
    // them. Calls nest at most as deep as structs do
    Val callFunction(const Expr& e, const Frame& f) {
        const Function& fn = d_.functions[static_cast<size_t>(e.num)];
        if (calls_ >= lim_.maxDepth)
            throw LimitFail{"Stopped at a depth of " + std::to_string(lim_.maxDepth) +
                            " function calls."};
        std::vector<Val> args;
        args.reserve(e.kids.size());
        for (const ExprP& k : e.kids) args.push_back(eval(*k, f));
        struct Scope {
            Interp& in;
            size_t base, count, savedBase, savedCount;
            ~Scope() {
                in.locals_.resize(base);
                in.fnBase_ = savedBase;
                in.fnArgs_ = savedCount;
                --in.calls_;
            }
        } scope{*this, locals_.size(), args.size(), fnBase_, fnArgs_};
        for (size_t k = 0; k < args.size(); ++k) locals_.emplace_back(fn.params[k], args[k]);
        fnBase_ = scope.base;
        fnArgs_ = args.size();
        ++calls_;
        return eval(*fn.body, f);
    }

    Val eval(const Expr& e, const Frame& f) {
        step();
        switch (e.op) {
        case Op::CallFn:
            return callFunction(e, f);
        case Op::Num:
            return num(e.num);
        case Op::Str: {
            Val v;
            v.t = Val::Str;
            v.s = &e.str;
            return v;
        }
        case Op::Ident:
            return lookup(e.name, f);
        case Op::Call:
            return call(e, f);
        case Op::Member: {
            Val b = eval(*e.kids[0], f);
            if (b.t == Val::Null) return b;
            if (b.t != Val::Node)
                throw DataFail{"'." + word(e.name) + "' of a value with no fields", f.pos, 0};
            uint32_t c = child(b.node, knownName(e.name));
            return c == kNoField ? Val{} : nodeVal(c);
        }
        case Op::Index: {
            Val b = eval(*e.kids[0], f);
            int64_t i = asInt(eval(*e.kids[1], f), "an index");
            if (b.t == Val::Null) return b;
            if (b.t == Val::Map) return num(lookupMap(maps_[static_cast<size_t>(b.i)], i));
            if (b.t == Val::Node && t_.nodes[b.node].kind == Kind::Array) {
                if (i < 0 || static_cast<uint64_t>(i) >= itemCount(b.node)) return Val{};
                return nodeVal(itemOf(b.node, static_cast<uint32_t>(i)));
            }
            if (b.t == Val::Bytes) {
                if (i < 0 || static_cast<uint64_t>(i) >= b.len) return Val{};
                return num(src_.byte(b.off + static_cast<uint64_t>(i)));
            }
            if (b.t == Val::Str) {
                if (i < 0 || static_cast<uint64_t>(i) >= b.s->size()) return Val{};
                return num(static_cast<uint8_t>((*b.s)[static_cast<size_t>(i)]));
            }
            throw DataFail{"an index of a value that isn't an array", f.pos, 0};
        }
        case Op::Neg:
            return num(checked(Op::Sub, 0, asInt(eval(*e.kids[0], f), "-")));
        case Op::Not:
            return num(!truthy(eval(*e.kids[0], f)));
        case Op::BitNot:
            return num(~asInt(eval(*e.kids[0], f), "~"));
        case Op::And:
            return num(truthy(eval(*e.kids[0], f)) && truthy(eval(*e.kids[1], f)));
        case Op::Or:
            return num(truthy(eval(*e.kids[0], f)) || truthy(eval(*e.kids[1], f)));
        case Op::Cond:
            return truthy(eval(*e.kids[0], f)) ? eval(*e.kids[1], f) : eval(*e.kids[2], f);
        case Op::Eq:
            return num(equal(eval(*e.kids[0], f), eval(*e.kids[1], f)));
        case Op::Ne: {
            Val a = eval(*e.kids[0], f), b = eval(*e.kids[1], f);
            if (a.t == Val::Null || b.t == Val::Null) return num(0);
            return num(!equal(a, b));
        }
        default:
            break;
        }
        Val a = eval(*e.kids[0], f), b = eval(*e.kids[1], f);
        if (a.t == Val::Null || b.t == Val::Null) {
            if (e.op >= Op::Lt && e.op <= Op::Ge) return num(0);
            throw DataFail{"a value that's missing", f.pos, 0};
        }
        int64_t x = asInt(a, "an operand"), y = asInt(b, "an operand");
        switch (e.op) {
        case Op::Lt:
            return num(x < y);
        case Op::Le:
            return num(x <= y);
        case Op::Gt:
            return num(x > y);
        case Op::Ge:
            return num(x >= y);
        case Op::BitAnd:
            return num(x & y);
        case Op::BitOr:
            return num(x | y);
        case Op::BitXor:
            return num(x ^ y);
        default:
            return num(checked(e.op, x, y));
        }
    }

    // ---- reading

    bool bigOf(int8_t e, const Frame& f) const { return e >= 0 ? e == 1 : f.endian == 1; }

    static uint8_t numberType(Base b, unsigned w, bool big) {
        if (b == Base::Float)
            return w == 4 ? (big ? field::kF32be : field::kF32le)
                          : (big ? field::kF64be : field::kF64le);
        bool s = b == Base::SInt;
        switch (w) {
        case 1:
            return s ? field::kI8 : field::kU8;
        case 2:
            return s ? (big ? field::kI16be : field::kI16le)
                     : (big ? field::kU16be : field::kU16le);
        case 4:
            return s ? (big ? field::kI32be : field::kI32le)
                     : (big ? field::kU32be : field::kU32le);
        default:
            return s ? (big ? field::kI64be : field::kI64le)
                     : (big ? field::kU64be : field::kU64le);
        }
    }

    static field::Type textType(const TypeRef& tr) {
        return tr.text == TypeRef::Ascii    ? field::kAscii
               : tr.text == TypeRef::Latin1 ? field::kLatin1
                                            : field::kUtf8;
    }

    // The first zero of `unit` bytes (aligned to them) in [pos, pos + max units), or -1
    int64_t findZero(uint64_t pos, uint64_t maxBytes, unsigned unit) {
        uint8_t buf[4096];
        for (uint64_t done = 0; done + unit <= maxBytes;) {
            size_t k = static_cast<size_t>(std::min<uint64_t>(maxBytes - done, sizeof buf));
            k -= k % unit;
            if (!k) break;
            src_.read(pos + done, k, buf);
            for (size_t i = 0; i + unit <= k; i += unit) {
                if (buf[i] == 0 && (unit == 1 || buf[i + 1] == 0))
                    return static_cast<int64_t>(done + i);
            }
            done += k;
        }
        return -1;
    }

    // An integer read as its bit fields: a container whose range is the integer's, and a field for
    // each that isn't `_`. A field's range is the bytes that hold its bits (1, 2, 4 or 8 of them,
    // inside the integer), its type their unsigned integer, and its bits their shift and count
    // there (kFieldBits)
    uint32_t readBits(const std::vector<BitField>& bits, uint32_t name, uint32_t parent, unsigned w,
                      bool big, uint64_t pos, uint64_t u) {
        FieldNode h;
        h.kind = Kind::Object;
        h.offset = pos;
        h.length = w;
        h.name = name;
        uint32_t id = add(h, parent);
        holders_[id] = u;
        unsigned shift = 0;
        for (const BitField& b : bits) {
            if (b.name != kUnderscore) {
                // The bytes that hold bits [shift, shift + width): in a little-endian integer
                // byte k holds bits 8k to 8k + 7, in a big-endian one byte w - 1 - k
                unsigned first = shift / 8, last = (shift + b.width - 1) / 8;
                unsigned lo = big ? w - 1 - last : first;
                unsigned span = last - first + 1;
                unsigned p = span <= 1 ? 1 : span <= 2 ? 2 : span <= 4 ? 4 : 8;
                lo = std::min(lo, w - p);
                // The holding bytes' lowest bit, in the integer
                unsigned base = big ? 8 * (w - lo - p) : 8 * lo;
                FieldNode n;
                n.kind = Kind::Number;
                n.type = numberType(Base::UInt, p, big);
                n.offset = pos + lo;
                n.length = p;
                n.name = nameOf(b.name);
                n.marks = style::kFieldBits;
                n.bitShift = static_cast<uint8_t>(shift - base);
                n.bitWidth = b.width;
                uint64_t mask = b.width == 64 ? UINT64_MAX : (uint64_t{1} << b.width) - 1;
                n.value = static_cast<int64_t>((u >> shift) & mask);
                if (b.table >= 0) n.table = static_cast<uint32_t>(b.table) + 1;
                add(n, id);
            }
            shift += b.width;
        }
        return id;
    }

    // An unsigned or signed LEB128 at pos: at most 10 bytes, and its value inside 64 bits
    uint32_t readLeb(bool sign, uint32_t name, uint32_t parent, uint64_t end, uint64_t& pos,
                     int table, const std::string& label) {
        const char* kind = sign ? "an SLEB128" : "a ULEB128";
        need(pos, 1, end, label);
        uint8_t b[10];
        size_t room = static_cast<size_t>(std::min<uint64_t>(end - pos, 10));
        src_.read(pos, room, b);
        size_t n = 0;
        while (n < room && (b[n] & 0x80)) ++n;
        if (n == room) {
            if (room == 10)
                throw DataFail{
                    label + " at " + hexOffset(pos) + ": " + kind + " of more than 10 bytes", pos,
                    room};
            throw DataFail{label + " at " + hexOffset(pos) + ": " + kind + " not ended in the " +
                               grouped(room) + " byte" + (room == 1 ? "" : "s") + " left",
                           pos, room};
        }
        ++n;
        // The tenth byte holds bit 63 only: an unsigned one's is 0 or 1, a signed one's the
        // sign's extension (0 or 0x7f)
        if (n == 10 && (sign ? (b[9] != 0 && b[9] != 0x7f) : b[9] > 1))
            throw DataFail{label + " at " + hexOffset(pos) + ": " + kind + " past 64 bits", pos, n};
        uint64_t v = 0;
        for (size_t k = 0; k < n; ++k) v |= uint64_t{b[k] & 0x7fu} << (7 * k);
        if (sign && n < 10 && (b[n - 1] & 0x40)) v |= UINT64_MAX << (7 * n);
        FieldNode node;
        node.kind = Kind::Number;
        node.type = sign ? field::kSleb128 : field::kUleb128;
        node.offset = pos;
        node.length = n;
        node.name = name;
        node.value = static_cast<int64_t>(v);
        if (table >= 0) node.table = static_cast<uint32_t>(table) + 1;
        uint32_t id = add(node, parent);
        pos += n;
        return id;
    }

    // One value of type `tr` at `pos` inside [.., end): its node, and pos past it. `bits`: an
    // integer's bit fields
    uint32_t readOne(const TypeRef& tr, uint32_t name, uint32_t parent, const Frame& f,
                     uint64_t end, uint64_t& pos, int table, int depth, bool sized,
                     const std::vector<BitField>* bits = nullptr) {
        step();
        const std::string& label = name == kNoField ? itemLabel_ : t_.names[name];
        switch (tr.base) {
        case Base::Uleb:
        case Base::Sleb:
            return readLeb(tr.base == Base::Sleb, name, parent, end, pos, table, label);
        case Base::UInt:
        case Base::SInt:
        case Base::Float: {
            need(pos, tr.width, end, label);
            bool big = bigOf(tr.endian, f);
            if (bits && !bits->empty()) {
                uint32_t id =
                    readBits(*bits, name, parent, tr.width, big, pos, readUint(pos, tr.width, big));
                pos += tr.width;
                return id;
            }
            FieldNode n;
            n.kind = Kind::Number;
            n.type = numberType(tr.base, tr.width, big);
            n.offset = pos;
            n.length = tr.width;
            n.name = name;
            uint64_t u = readUint(pos, tr.width, big);
            if (tr.base == Base::SInt && tr.width < 8) {
                unsigned sh = 64u - 8u * tr.width;
                n.value = static_cast<int64_t>(u << sh) >> sh;
            } else if (tr.base == Base::Float && tr.width == 4) {
                auto w = static_cast<uint32_t>(u);
                float x;
                std::memcpy(&x, &w, 4);
                double d = x;
                std::memcpy(&n.value, &d, 8);
            } else {
                n.value = static_cast<int64_t>(u);
            }
            if (table >= 0) n.table = static_cast<uint32_t>(table) + 1;
            uint32_t id = add(n, parent);
            pos += tr.width;
            return id;
        }
        case Base::Bytes:
        case Base::Str:
        case Base::Str16: {
            unsigned unit = tr.base == Base::Str16 ? 2 : 1;
            uint64_t n;
            if (!tr.args.empty()) {
                n = asCount(eval(*tr.args[0], f), "a length");
                if (n > UINT64_MAX / unit) throw DataFail{label + ": a length past 2^64", pos, 0};
                n *= unit;
            } else if (sized) {
                n = end - pos;
            } else {
                throw DataFail{label + ": bytes with no length and no size", pos, 0};
            }
            need(pos, n, end, label);
            FieldNode node;
            node.kind = Kind::String;
            node.type = tr.base == Base::Bytes ? field::kBytes
                        : tr.base == Base::Str ? textType(tr)
                        : bigOf(tr.endian, f)  ? field::kUtf16be
                                               : field::kUtf16le;
            node.offset = pos;
            node.length = n;
            node.name = name;
            uint32_t id = add(node, parent);
            pos += n;
            return id;
        }
        case Base::Strz:
        case Base::Strz16: {
            unsigned unit = tr.base == Base::Strz16 ? 2 : 1;
            uint64_t mx = std::min<uint64_t>(asCount(eval(*tr.args[0], f), "a maximum"),
                                             lim_.maxStrz / unit) *
                          unit;
            need(pos, unit, end, label);
            uint64_t room = std::min<uint64_t>(end - pos, mx);
            step(1 + room / 64);
            int64_t z = findZero(pos, room, unit);
            // In a sized window (`strz(100) name size 100`, as tar's fields are) the text that
            // fills the whole window has no zero after it, and ends at the window's end
            bool fills = z < 0 && sized && room == end - pos;
            if (z < 0 && !fills) {
                throw DataFail{
                    label + " at " + hexOffset(pos) + ": no zero in " + grouped(room) + " bytes",
                    pos, room};
            }
            FieldNode node;
            node.kind = Kind::String;
            node.type = tr.base == Base::Strz ? textType(tr)
                        : bigOf(tr.endian, f) ? field::kUtf16be
                                              : field::kUtf16le;
            node.offset = pos;
            node.name = name;
            if (fills) {
                node.length = room - room % unit;
            } else {
                node.marks = style::kFieldZeroEnded;
                node.length = static_cast<uint64_t>(z); // the text, without its zero
            }
            uint32_t id = add(node, parent);
            pos += fills ? node.length : static_cast<uint64_t>(z) + unit;
            return id;
        }
        case Base::Struct: {
            if (depth + 1 > static_cast<int>(lim_.maxDepth))
                throw LimitFail{"Stopped at a depth of " + std::to_string(lim_.maxDepth) +
                                " structs."};
            const StructDecl& sd = d_.structs[tr.structIndex];
            FieldNode node;
            node.kind = Kind::Object;
            node.offset = pos;
            node.name = name;
            uint32_t id = add(node, parent);
            uint64_t p = pos;
            // Rethrown after the handler, not inside it: a nested read's exception goes up
            // through every level, and a rethrow inside each handler keeps that handler's frame
            // on the stack while the next level unwinds (MSVC), which a description's whole
            // depth of structs and arrays would run out of
            std::exception_ptr up;
            try {
                readStruct(sd, id, pos, end, p, depth + 1, &f);
            } catch (...) {
                up = std::current_exception();
            }
            if (up) {
                t_.nodes[id].marks |= style::kFieldPartial;
                t_.nodes[id].length = p - pos;
                std::rethrow_exception(up);
            }
            t_.nodes[id].length = p - pos;
            pos = p;
            return id;
        }
        }
        return kNoField;
    }

    // One field (or match) statement: the array, `at`, `size`, and the recovery where the next
    // position is known (a sized window, or a field read at an offset)
    void readField(const Stmt& s, const TypeRef& tr, Frame& f, int depth) {
        // `bytes(n) _;`: padding, read past with no row (the parser allows nothing else named _)
        if (s.name == kUnderscore) {
            uint64_t n = tr.args.empty() ? (f.pos <= f.end ? f.end - f.pos : 0)
                                         : asCount(eval(*tr.args[0], f), "padding's length");
            need(f.pos, n, f.end, "padding");
            f.pos += n;
            return;
        }
        uint32_t name = nameOf(s.name);
        const std::string& label = word(s.name);
        uint64_t start;
        bool pointer = false;
        if (s.at) {
            // An offset that can't be worked out is a data error at this field: reading at an
            // offset leaves the position where it was, so the parse goes on
            int64_t o;
            try {
                o = asInt(eval(*s.at, f), "an offset");
            } catch (const DataFail& e) {
                out_.errors.push_back(
                    placed(DataFail{label + ": " + e.message, e.offset, e.length}));
                return;
            }
            // Reading at an offset leaves the position where it was, so the parse goes on
            if (o < 0 || static_cast<uint64_t>(o) > src_.size()) {
                out_.errors.push_back(
                    {f.pos, 0,
                     label + ": the offset " + std::to_string(o) + " is outside the input"});
                return;
            }
            start = static_cast<uint64_t>(o);
            pointer = true;
            // A pointer loop: the same struct at the same offset, already being read
            if (tr.base == Base::Struct) {
                for (const auto& [ty, off] : activePointers_) {
                    if (ty == tr.structIndex && off == start)
                        throw DataFail{label + ": a pointer loop at " + hexOffset(start), start, 0};
                }
            }
        } else {
            start = f.pos;
        }
        uint64_t end = pointer ? src_.size() : f.end;
        bool sized = false;
        if (s.size) {
            // A size that can't be worked out or doesn't fit: after a pointer the parse goes on
            // (the position is known); in sequence the next field's place isn't, so it stops
            uint64_t n;
            try {
                try {
                    n = asCount(eval(*s.size, f), "a size");
                } catch (const DataFail& e) {
                    throw DataFail{label + ": " + e.message, e.offset, e.length};
                }
                need(start, n, end, label + " (its size)");
            } catch (const DataFail& e) {
                if (!pointer) throw;
                out_.errors.push_back(placed(e));
                return;
            }
            end = start + n;
            sized = true;
        }
        // `endian EXPR`: the byte order the field is read in, and a struct's fields inside it;
        // one that can't be worked out is an error as a size's is
        Frame g = f;
        if (s.endian) {
            try {
                int64_t e;
                try {
                    e = asInt(eval(*s.endian, f), "endian");
                } catch (const DataFail& x) {
                    throw DataFail{label + ": " + x.message, x.offset, x.length};
                }
                if (e != 0 && e != 1)
                    throw DataFail{label + ": the byte order " + std::to_string(e) +
                                       " isn't 0 (little-endian) or 1 (big-endian)",
                                   0, 0};
                g.endian = static_cast<int8_t>(e);
                g.chosen = true;
            } catch (const DataFail& x) {
                if (!pointer) throw;
                out_.errors.push_back(placed(x));
                return;
            }
        }
        size_t before = t_.nodes.size();
        uint64_t pos = start;
        std::exception_ptr up;
        bool pushed = pointer && tr.base == Base::Struct;
        if (pushed) activePointers_.emplace_back(tr.structIndex, start);
        try {
            if (!s.array) {
                uint32_t id =
                    readOne(tr, name, f.node, g, end, pos, s.table, depth, sized, &s.bits);
                if (pointer) t_.nodes[id].marks |= style::kFieldAt;
            } else {
                readArray(s, tr, g, depth, name, label, start, end, pos, pointer, sized);
            }
        } catch (const DataFail& e) {
            if (pushed) activePointers_.pop_back();
            pushed = false;
            // In sequence, where the next field starts isn't known: up to the caller, after
            // this handler (as readOne's)
            if (!sized && !pointer) {
                up = std::current_exception();
            } else {
                out_.errors.push_back(placed(e));
                if (t_.nodes.size() > before) t_.nodes[before].marks |= style::kFieldPartial;
            }
        }
        if (up) std::rethrow_exception(up);
        if (pushed) activePointers_.pop_back();
        if (!pointer) f.pos = sized ? end : pos;
    }

    void readArray(const Stmt& s, const TypeRef& tr, Frame& f, int depth, uint32_t name,
                   const std::string& label, uint64_t start, uint64_t end, uint64_t& pos,
                   bool pointer, bool sized) {
        FieldNode an;
        an.kind = Kind::Array;
        an.offset = start;
        an.name = name;
        an.value = kUnregistered;
        if (pointer) an.marks |= style::kFieldAt;
        uint32_t arr = add(an, f.node);
        uint64_t count = s.count ? asCount(eval(*s.count, f), "a count") : UINT64_MAX;
        uint64_t cap = lim_.maxItems;
        if (s.max) cap = std::min<uint64_t>(cap, asCount(eval(*s.max, f), "max"));
        std::vector<uint32_t> items;
        // Open while it's read: the next item's expressions see the complete items before it
        open_.emplace_back(arr, &items);
        struct Close {
            std::vector<std::pair<uint32_t, const std::vector<uint32_t>*>>& open;
            ~Close() { open.pop_back(); }
        } closeOpen{open_};
        uint32_t savedItem = curItem_;
        int64_t savedIndex = curIndex_;
        uint64_t reading = start;
        std::exception_ptr up;
        bool failed = false;
        DataFail why;
        auto close = [&] {
            FieldNode& a = t_.nodes[arr];
            a.value = static_cast<int64_t>(items_.size());
            items_.push_back(static_cast<uint32_t>(items.size()));
            items_.insert(items_.end(), items.begin(), items.end());
            a.length = pos - start;
        };
        try {
            if (s.count && count > cap) {
                throw LimitFail{"Stopped at " + grouped(cap) + " items in one array (" + label +
                                " has " + grouped(count) + ")."};
            }
            for (uint64_t k = 0; k < count; ++k) {
                reading = pos;
                if (s.eos && pos >= end) break;
                if (k >= cap)
                    throw LimitFail{"Stopped at " + grouped(cap) + " items in one array (" + label +
                                    ")."};
                uint64_t itemStart = pos;
                uint32_t id;
                try {
                    id = readOne(tr, kNoField, arr, f, end, pos, s.table, depth, false, &s.bits);
                } catch (const DataFail& e) {
                    failed = true;
                    why = e;
                    break;
                }
                items.push_back(id);
                if ((s.until || s.eos) && pos == itemStart) {
                    failed = true;
                    why = DataFail{
                        label + ": an item of no bytes ends an open array at " + hexOffset(pos),
                        pos, 0};
                    break;
                }
                if (s.until) {
                    curItem_ = id;
                    curIndex_ = static_cast<int64_t>(k);
                    Frame g = f; // `_pos` in the condition is the position after this item
                    if (!pointer) g.pos = pos;
                    g.end = end;
                    bool stop = truthy(eval(*s.until, g));
                    curItem_ = savedItem;
                    curIndex_ = savedIndex;
                    if (stop) break;
                }
            }
        } catch (...) {
            up = std::current_exception();
        }
        if (up) {
            // A limit reached anywhere inside is placed at the item the outermost array was
            // reading: the entry, member or chunk the read stopped in, not a field it looked up
            // at an offset elsewhere. Rethrown after the handler, as readOne's
            if (open_.size() == 1) reading_ = reading;
            curItem_ = savedItem;
            curIndex_ = savedIndex;
            t_.nodes[arr].marks |= style::kFieldPartial;
            close();
            std::rethrow_exception(up);
        }
        close();
        if (failed) {
            t_.nodes[arr].marks |= style::kFieldPartial;
            // An array stops at its first broken item; where the next field starts is known only
            // when the array is sized or read at an offset
            if (!sized && !pointer) throw why;
            out_.errors.push_back(placed(why));
        }
    }

    void readLet(const Stmt& s, Frame& f, uint32_t node) {
        Val v = eval(*s.expr, f);
        // An integer read as bit fields is a number here, not a name for its container
        v = scalar(v);
        FieldNode n;
        n.name = nameOf(s.name);
        n.offset = f.pos;
        n.marks = style::kFieldComputed;
        switch (v.t) {
        case Val::Int:
            n.kind = Kind::Number;
            n.type = field::kI64le;
            n.length = 8;
            n.value = v.i;
            if (s.table >= 0) n.table = static_cast<uint32_t>(s.table) + 1;
            break;
        case Val::Bytes:
            n.kind = Kind::String;
            n.type = v.type;
            n.offset = v.off;
            n.length = v.len;
            break;
        case Val::Str:
            // A text the description gives (`let kind = cond ? "a" : "b"`): its bytes are the
            // record's, after the input
            n.kind = Kind::String;
            n.type = field::kUtf8;
            n.length = v.s->size();
            n.value = static_cast<int64_t>(t_.texts.size());
            n.text = true;
            t_.texts.push_back(*v.s);
            break;
        case Val::Node:
            // A name for a struct or an array, for the expressions after it: not a row
            n.kind = Kind::Null;
            n.hidden = true;
            n.value = v.node;
            break;
        case Val::Map:
            // A map(): for the expressions after it, not a row
            n.kind = Kind::Null;
            n.hidden = true;
            n.type = kHiddenMap;
            n.value = v.i;
            maps_[static_cast<size_t>(v.i)].name = s.name;
            break;
        default:
            n.kind = Kind::Null;
            break;
        }
        add(n, node);
    }

    void readStruct(const StructDecl& sd, uint32_t node, uint64_t begin, uint64_t end,
                    uint64_t& pos, int depth, const Frame* up) {
        // The struct's own byte order, else one its container chose from the data, else the
        // format's
        bool chosen = sd.endian < 0 && up && up->chosen;
        int8_t endian = sd.endian >= 0 ? sd.endian
                        : chosen       ? up->endian
                                       : static_cast<int8_t>(d_.big ? 1 : 0);
        Frame f{node, begin, end, pos, endian, up, chosen};
        // `pos` follows f.pos, so a container cut short by an error has the length it read
        struct Sync {
            uint64_t& pos;
            const Frame& f;
            ~Sync() { pos = f.pos; }
        } sync{pos, f};
        for (const Stmt& s : sd.body) {
            step();
            here_ = f.pos;
            switch (s.kind) {
            case StmtKind::Let:
                // A computed value doesn't move the position: one that can't be worked out is a
                // data error of its own, left out, and the statements after it are read
                try {
                    if (s.cond && !truthy(eval(*s.cond, f))) break;
                    readLet(s, f, node);
                } catch (const DataFail& e) {
                    out_.errors.push_back(
                        placed(DataFail{word(s.name) + ": " + e.message, e.offset, e.length}));
                }
                break;
            case StmtKind::Require:
                if (!truthy(eval(*s.expr, f))) {
                    throw DataFail{(s.text.empty() ? "a requirement failed" : s.text) + " (line " +
                                       std::to_string(s.line) + ")",
                                   f.pos, 0};
                }
                break;
            case StmtKind::Magic: {
                const std::string& label = word(s.name);
                need(f.pos, s.text.size(), f.end, label);
                FieldNode n;
                n.kind = Kind::String;
                n.type = field::kBytes;
                n.offset = f.pos;
                n.length = s.text.size();
                n.name = nameOf(s.name);
                add(n, node);
                Val lit;
                lit.t = Val::Str;
                lit.s = &s.text;
                if (!sameBytes(f.pos, s.text.size(), lit))
                    throw DataFail{label + " at " + hexOffset(f.pos) + " doesn't match", f.pos,
                                   s.text.size()};
                f.pos += s.text.size();
                break;
            }
            case StmtKind::Field:
                if (s.cond && !truthy(eval(*s.cond, f))) break;
                readField(s, s.type, f, depth);
                break;
            case StmtKind::Match: {
                if (s.cond && !truthy(eval(*s.cond, f))) break;
                Val sel = eval(*s.expr, f);
                const TypeRef* pick = nullptr;
                for (const auto& c : s.cases) {
                    if (!c.first || equal(sel, eval(*c.first, f))) {
                        pick = &c.second;
                        break;
                    }
                }
                if (pick) readField(s, *pick, f, depth);
                break;
            }
            }
        }
    }

    const Description& d_;
    Source src_;
    const Limits& lim_;
    ParseResult& out_;
    record::FieldsTree& t_;
    uint64_t maxSteps_ = 0, maxFields_ = 0, steps_ = 0;
    // Where the statement being read starts
    uint64_t here_ = 0;
    // A limit's place: the field last added (or refused by the fields limit), or the item the
    // outermost array was reading when the limit went through it
    uint64_t reading_ = 0;
    std::vector<uint32_t> recName_;
    // Each array's complete items, its count first: an array's `value` is where its count is. An
    // item whose read failed is in the tree (its parent's children) but not here, so an expression
    // never indexes past what was registered
    std::vector<uint32_t> items_;
    // The arrays being read, innermost last, each with its complete items so far
    std::vector<std::pair<uint32_t, const std::vector<uint32_t>*>> open_;
    uint32_t curItem_ = kNoField;
    int64_t curIndex_ = 0;
    std::vector<std::pair<uint32_t, uint64_t>> activePointers_;
    // The integers read as bit fields: each container's integer, for the expressions
    std::unordered_map<uint32_t, uint64_t> holders_;
    // The interval lookups, in the order built
    std::vector<Map> maps_;
    // The functions being called: their arguments (the innermost call's from fnBase_, fnArgs_ of
    // them), and how deep the calls are
    std::vector<std::pair<uint32_t, Val>> locals_;
    size_t fnBase_ = 0, fnArgs_ = 0;
    uint32_t calls_ = 0;
    std::chrono::steady_clock::time_point t0_;
    const std::string itemLabel_ = "an item";
};

} // namespace

std::string grouped(uint64_t n) {
    std::string s = std::to_string(n);
    for (size_t i = s.size(); i > 3; i -= 3) s.insert(i - 3, ",");
    return s;
}

ParseResult parse(const Description& d, const Rope& input, const Limits& limits) {
    ParseResult r;
    // A field per 8 input bytes, within the fields limit: a large file's nodes aren't copied
    // and faulted in again at each growth
    uint64_t fields = std::min<uint64_t>(
        256 + input.size() / 8,
        std::min<uint64_t>(limits.fieldsCap, limits.fieldsBase + input.size() / 2));
    r.tree.nodes.reserve(static_cast<size_t>(fields));
    Interp(d, input, limits, r).run();
    return r;
}

} // namespace bineye::format

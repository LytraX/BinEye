// The Diff monitor's line diff (internal: the page adds it for a Diff monitor in Lines, it isn't in
// the picker): the fewest lines to remove from a and add to make b, by Myers' O(ND) algorithm in
// linear space ("An O(ND) Difference Algorithm and Its Variations", 1986, section 4b: the middle
// snake, divide and conquer). Lines are split where the text monitor's line index splits them
// (text/line_index.h): after each LF in the value's encoding, the unit; a line holds its newline.
//
// The lines are compared as keys: a line's bytes, or its code points when white space (Unicode's
// White_Space) or case (simple case folding) is ignored, when the two sides are in different
// units, or when a side's encoding is read through its decoder. A line's ending (an LF, and a CR
// before it: a CR is an ending only before an LF) is compared unless Ignore line endings is on,
// whatever the other options: they're about the line's content. Each value is read once, a piece
// at a time: each line is keyed as it's found, and each distinct key is kept, its bytes in an
// arena of blocks (a full block never moves, so growing never holds two copies) and its number in
// a hash table, so a key is compared with the kept bytes, never read from the value again. The
// diff runs on the numbers.
//
// A side's encoding (encodingA, encodingB, wired from a Detect encoding): a UTF is read in its
// unit, after its BOM; any other encoding through its decoder, line by line. The gates (textA,
// textB, the detections' verdicts): when one is wired and false, the byte diff answers instead and
// this op reads nothing.
//
// Memory: a line takes 4 bytes (its key's number); a distinct key its bytes, 24 bytes of record
// and its table slots; the line being read is held whole until its end. Before any of these grows,
// what the diff would hold is checked against what the host gives (OpContext::memoryAvailable: a
// web worker's memory less what's in use); past it, it refuses with the lines counted to the end
// and what the diff of all of them would hold (tooLarge), never a failed allocation.
//
// The budget: past `budget` changed lines (removed plus added) the diff stops rather than run on
// (its cost grows with the square of the changes). The middle snake of the whole is searched only
// as far as a diff within the budget would need; past that, the furthest point a budget's worth of
// changes reaches from the start is found (the greedy forward pass), and the diff is the fewest
// changes up to that point: the hunks up to there, with where it stopped in the summary.
//
// Outputs:
// - Hunks: each change in order, 32 bytes: a's first line, a's line count, b's first line and b's
//   line count, four u64 LE (lines from 0; a count of 0 is a pure insertion or removal, placed
//   before that line). A hunk is a run of removed and added lines with no unchanged line in it;
// - Summary (internal): a's lines, b's lines, the hunks, the lines removed, the lines added,
//   stopped (1 when the budget stopped it), and the lines of a and of b the hunks cover (all of
//   them unless stopped), eight u64 LE;
// - Same: no hunk and not stopped;
// - Changes: the hunks; past the budget, the hunks up to where it stopped (the summary says it
//   stopped). It fails only when there are too many lines for the memory.
//
// A whole op in steps (ENGINE.md "Slices"): the reading goes a piece of the values a step; every
// search (a middle snake, the greedy pass) keeps its place (d, the diagonal, its V arrays) between
// steps and does a bounded amount of work a step, so a cancel lands within a step. The vectors are
// made by scripts/bitsmixer/diff-oracle.py, with its own Myers.
#include "bm_ops_gen.h"
#include "core/op_memory.h"
#include "core/number.h"
#include "engine/op.h"
#include "text/codec.h"
#include "text/encodings.h"
#include "text/unicode.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>
#include <new>
#include <optional>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_diff_lines;

void putU64(SinkWriter& w, uint64_t v) {
    for (int i = 0; i < 8; ++i) w.put(static_cast<uint8_t>(v >> (8 * i)));
}

void writeNumber(ChunkSink& out, uint64_t n) {
    std::vector<uint8_t> mag;
    for (uint64_t c = n; c; c >>= 8) mag.push_back(static_cast<uint8_t>(c));
    std::vector<uint8_t> v;
    number::writeInteger(mag, false, v);
    out.write(v.data(), v.size());
}

uint64_t keyHash(const uint8_t* p, size_t n) {
    uint64_t h = 0xcbf29ce484222325ull;
    for (size_t i = 0; i < n; ++i) h = (h ^ p[i]) * 0x100000001b3ull;
    h ^= h >> 33;
    h *= 0xff51afd7ed558ccdull;
    h ^= h >> 33;
    return h;
}

// A count with its thousands grouped: 25,000,000
std::string grouped(uint64_t n) {
    std::string s = std::to_string(n);
    for (int i = static_cast<int>(s.size()) - 3; i > 0; i -= 3)
        s.insert(static_cast<size_t>(i), ",");
    return s;
}

// A size in words: 1.2 GB, 640 MB (decimal units, one decimal under 10)
std::string sizeWords(uint64_t n) {
    const char* unit = "KB";
    double v = n / 1e3;
    if (n >= 1000000000ull) {
        unit = "GB";
        v = n / 1e9;
    } else if (n >= 1000000ull) {
        unit = "MB";
        v = n / 1e6;
    }
    char buf[32];
    if (v < 10)
        std::snprintf(buf, sizeof buf, "%.1f %s", v, unit);
    else
        std::snprintf(buf, sizeof buf, "%.0f %s", v, unit);
    return buf;
}

// The encoding's unit: its width, and where LF's (and CR's) byte is in it
struct Unit {
    unsigned width = 1;
    unsigned at = 0;
    bool big = false; // UTF-16/32 BE
    bool is(const uint8_t* p, uint8_t c) const {
        for (unsigned i = 0; i < width; ++i)
            if (p[i] != (i == at ? c : 0)) return false;
        return true;
    }
};

struct Hunk {
    uint64_t a = 0, an = 0, b = 0, bn = 0;
};

// One value read once: its lines' key numbers, where the reading is, and the line it's in the
// middle of (its bytes from earlier pieces)
struct Side {
    OpVector<uint32_t> ids;
    uint64_t pos = 0;
    uint64_t mark = 0; // where the line being read starts
    std::basic_string<char, std::char_traits<char>, OpAllocator<char>> carry;
    bool done = false;
    SpanPin pin;
    // How it's read: its newline's unit, and for an encoding that isn't a UTF its decoder (the
    // lines found by the byte LF, which every other encoding in the table keeps as itself)
    Unit unit;
    const text::Encoding* enc = nullptr;
    bool decode = false;
    uint64_t lines() const { return ids.size(); }
};

// A distinct key: its hash, and its bytes in the arena (`KeyArena::at`)
struct Key {
    uint64_t hash;
    uint64_t off;
    uint64_t len;
};

// The keys' bytes, in blocks. A key is written at the last block's end (the open key); kept, it
// stays where it is for good, so the arena grows a block at a time and never copies what it holds.
// Only the open key moves, to a new block, when the last one has no room for its next bytes
class KeyArena {
public:
    // A block's size, unless a key needs more
    static constexpr size_t kBlock = size_t{1} << 20;

    uint64_t capacity() const { return capacity_; }
    // The bytes kept and the open key's
    uint64_t size() const { return size_; }
    size_t openSize() const { return open_; }
    const uint8_t* openData() const {
        const Block& b = blocks_.back();
        return b.data.data() + (b.used - open_);
    }
    const uint8_t* at(uint64_t off) const {
        return blocks_[static_cast<size_t>(off >> kShift)].data.data() + (off & kMask);
    }

    // The new block `put` of n bytes needs (0: none): the open key and its next bytes, twice that
    // for a key that outgrows blocks
    size_t room(size_t n) const {
        if (!blocks_.empty() && blocks_.back().used + n <= blocks_.back().size) return 0;
        return std::max(kBlock, 2 * (open_ + n));
    }
    // A new last block of `size` bytes, the open key moved into it; the last block freed when it
    // held only that key
    void grow(size_t size) {
        Block next{OpVector<uint8_t>(size), size, open_};
        if (!blocks_.empty()) {
            Block& last = blocks_.back();
            if (open_) std::memcpy(next.data.data(), last.data.data() + (last.used - open_), open_);
            last.used -= open_;
            if (last.used == 0) {
                capacity_ -= last.size;
                blocks_.pop_back();
            }
        }
        capacity_ += size;
        blocks_.push_back(std::move(next));
    }
    // Bytes at the open key's end (room for them made)
    void put(const uint8_t* p, size_t n) {
        Block& b = blocks_.back();
        if (n) std::memcpy(b.data.data() + b.used, p, n);
        b.used += n;
        open_ += n;
        size_ += n;
    }
    // The open key kept: where it is
    uint64_t keep() {
        const Block& b = blocks_.back();
        const uint64_t off =
            (static_cast<uint64_t>(blocks_.size() - 1) << kShift) | (b.used - open_);
        open_ = 0;
        return off;
    }
    // The open key dropped (a key kept before)
    void drop() {
        blocks_.back().used -= open_;
        size_ -= open_;
        open_ = 0;
    }

private:
    static constexpr unsigned kShift = 40;
    static constexpr uint64_t kMask = (uint64_t{1} << kShift) - 1;
    struct Block {
        OpVector<uint8_t> data;
        size_t size;
        size_t used;
    };
    std::vector<Block> blocks_;
    uint64_t capacity_ = 0, size_ = 0;
    size_t open_ = 0;
};

// A sub-problem of the divide and conquer: a[a0, a1) against b[b0, b1)
struct Range {
    int64_t a0, a1, b0, b1;
};

enum class Snake : uint8_t { Found, NoCommon, OverCap, Pending };

// A search under way, kept between steps: a middle snake (of the whole, or of a range of the
// divide and conquer), or the greedy pass past the budget
struct Search {
    enum class Kind : uint8_t { None, Top, Split, Over } kind = Kind::None;
    Range r{};
    int64_t N = 0, M = 0, D = 0, maxD = 0, off = 0, len = 0, delta = 0;
    bool front = false;
    int64_t d = 0, k = 0;
    bool second = false;  // the middle snake: in its backward half of this d
    bool started = false; // k is set for this half of this d
    int64_t k1s = 0, k1e = 0, k2s = 0, k2e = 0;
    // The greedy pass: the point furthest along at this d, and at the last d that had one
    int64_t reachX = -1, reachY = -1, bestX = 0, bestY = 0;
};

class DiffLines : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    // Every buffer is counted against what the host gives, but the heap may still not have a
    // block that size in one piece (freed buffers leave holes, other nodes take their share): a
    // failed allocation is the same refusal, with its figure, never the engine's failure
    bool step(OpContext& ctx, uint64_t bytes) override {
        try {
            return advance(ctx, bytes);
        } catch (const std::bad_alloc&) {
            refuse(ctx);
        }
    }

private:
    bool advance(OpContext& ctx, uint64_t bytes) {
        if (phase_ == Phase::Start) start(ctx);
        const Value& a = ctx.input(spec::inputs::a);
        const Value& b = ctx.input(spec::inputs::b);
        if (phase_ == Phase::Read) {
            const uint64_t total = a.size() + b.size();
            uint64_t left = bytes;
            if (!read(ctx, a, 0, left) || !read(ctx, b, 1, left)) {
                ctx.progress.set(sides_[0].pos + sides_[1].pos, 2 * total);
                return false;
            }
            ctx.progress.set(total, 2 * total);
            phase_ = Phase::Diff;
            return false;
        }
        if (phase_ == Phase::Diff) {
            if (!diff(ctx, bytes)) return false;
            phase_ = Phase::Done;
        }
        finish(ctx);
        return true;
    }

    enum class Phase : uint8_t { Start, Read, Diff, Done };

    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        Unit given;
        switch (p.unit) {
        case spec::Unit::byte:
            given = {1, 0, false};
            break;
        case spec::Unit::utf16le:
            given = {2, 0, false};
            break;
        case spec::Unit::utf16be:
            given = {2, 1, true};
            break;
        case spec::Unit::utf32le:
            given = {4, 0, false};
            break;
        case spec::Unit::utf32be:
            given = {4, 3, true};
            break;
        }
        ignoreSpace_ = p.ignoreWhitespace;
        ignoreCase_ = p.ignoreCase;
        ignoreEnds_ = p.ignoreLineEndings;
        budget_ = static_cast<uint64_t>(p.budget);
        // A gate wired and false (an empty verdict is not text): the other diff (the byte diff)
        // answers, this one reads nothing
        for (size_t gate : {spec::inputs::textA, spec::inputs::textB}) {
            const Value& g = ctx.input(gate);
            uint8_t on = 0;
            if (g.present() && g.size()) g.read(0, 1, &on);
            if (g.present() && !on) gated_ = true;
        }
        if (gated_) {
            phase_ = Phase::Done;
            return;
        }
        const std::string encodings[2] = {p.encodingA, p.encodingB};
        for (int which = 0; which < 2; ++which) {
            Side& s = sides_[which];
            s.unit = given;
            if (encodings[which].empty()) continue;
            const text::Encoding* e = text::findEncoding(encodings[which]);
            if (!e) continue; // not one this build has: read as the unit says
            s.enc = e;
            switch (e->kind) {
            case text::Kind::Utf8:
                s.unit = {1, 0, false};
                break;
            case text::Kind::Utf16le:
                s.unit = {2, 0, false};
                break;
            case text::Kind::Utf16be:
                s.unit = {2, 1, true};
                break;
            case text::Kind::Utf32le:
                s.unit = {4, 0, false};
                break;
            case text::Kind::Utf32be:
                s.unit = {4, 3, true};
                break;
            default:
                s.unit = {1, 0, false};
                s.decode = true;
                break;
            }
            skipBom(ctx.input(which == 0 ? spec::inputs::a : spec::inputs::b), s);
        }
        // Keys as code points when the sides can't be compared byte for byte: white space or
        // case ignored, two different units, or an encoding read through its decoder
        normalized_ = ignoreSpace_ || ignoreCase_ || sides_[0].decode || sides_[1].decode ||
                      sides_[0].unit.width != sides_[1].unit.width ||
                      sides_[0].unit.big != sides_[1].unit.big;
        // What the host gives, less a margin for the inputs' pieces and the outputs
        const uint64_t avail = ctx.memoryAvailable();
        allowance_ = avail > kMargin ? avail - kMargin : 0;
        phase_ = Phase::Read;
    }

    // A side read in a detected UTF starts after its BOM, as Decode text reads it
    static void skipBom(const Value& v, Side& s) {
        if (!s.enc || !text::isUtf(*s.enc)) return;
        uint8_t head[4] = {};
        const uint64_t n = std::min<uint64_t>(v.size(), 4);
        if (n) v.read(0, static_cast<size_t>(n), head);
        uint64_t bom = 0;
        switch (s.enc->kind) {
        case text::Kind::Utf8:
            if (n >= 3 && head[0] == 0xEF && head[1] == 0xBB && head[2] == 0xBF) bom = 3;
            break;
        case text::Kind::Utf16le:
            if (n >= 2 && head[0] == 0xFF && head[1] == 0xFE) bom = 2;
            break;
        case text::Kind::Utf16be:
            if (n >= 2 && head[0] == 0xFE && head[1] == 0xFF) bom = 2;
            break;
        case text::Kind::Utf32le:
            if (n >= 4 && head[0] == 0xFF && head[1] == 0xFE && !head[2] && !head[3]) bom = 4;
            break;
        case text::Kind::Utf32be:
            if (n >= 4 && !head[0] && !head[1] && head[2] == 0xFE && head[3] == 0xFF) bom = 4;
            break;
        default:
            break;
        }
        s.pos = s.mark = bom;
    }

    // ---- Memory --------------------------------------------------------------------------------

    // Kept back from what the host gives: the pieces of the inputs read, the outputs
    static constexpr uint64_t kMargin = 32ull << 20;

    // The searches' V arrays at most: the middle snake's two, of half the budget, or the greedy
    // pass's one, of the whole budget
    uint64_t searchBytes() const { return (2 * budget_ + 8) * sizeof(int64_t); }

    // What the diff holds now: every buffer of its own, the line being read included
    uint64_t held() const {
        uint64_t n = keys_.capacity() * sizeof(Key) + slots_.capacity() * sizeof(uint32_t) +
                     arena_.capacity() + hunks_.capacity() * sizeof(Hunk) +
                     stack_.capacity() * sizeof(Range) + searchBytes();
        for (const Side& s : sides_) n += s.ids.capacity() * sizeof(uint32_t) + s.carry.capacity();
        return n;
    }

    // A buffer's next capacity for `want` items: twice what it has when that fits beside what's
    // held (the old block lives until the new one is filled), else an eighth more than wanted;
    // neither fitting, the diff refuses
    uint64_t grown(OpContext& ctx, uint64_t have, uint64_t want, uint64_t item) {
        const uint64_t base = held();
        const uint64_t twice = std::max<uint64_t>({want, have * 2, 4096});
        if (base + twice * item <= allowance_) return twice;
        const uint64_t some = want + want / 8;
        if (base + some * item <= allowance_) return some;
        refuse(ctx);
    }

    // Room for `extra` more of a vector's items
    template <class V>
    void ensure(OpContext& ctx, V& v, size_t extra) {
        if (v.size() + extra <= v.capacity()) return;
        v.reserve(static_cast<size_t>(
            grown(ctx, v.capacity(), v.size() + extra, sizeof(typename V::value_type))));
    }

    // Past what the host gives: the lines counted to the end (no more memory taken), and what the
    // diff of all of them would hold, from what the bytes read so far took
    [[noreturn]] void refuse(OpContext& ctx) {
        uint64_t lines = sides_[0].lines() + sides_[1].lines();
        uint64_t total = 0, read = 0, open = 0;
        for (int which = 0; which < 2; ++which) {
            const Value& v = ctx.input(which == 0 ? spec::inputs::a : spec::inputs::b);
            const Side& s = sides_[which];
            lines += countRest(ctx, v, s);
            total += v.size();
            read += s.done ? v.size() : s.pos;
            open += s.carry.size();
        }
        throw InputError(
            spec::errors::tooLarge,
            {{"lines", grouped(lines)}, {"size", sizeWords(needFor(lines, total, read, open))}});
    }

    // What the diff of `lines` lines holds: 4 bytes a line, and each distinct key's record, slots
    // and bytes in proportion to the bytes read (`read` of `total`, `open` of them in the line
    // being read), the searches' arrays besides; no buffer's spare room
    uint64_t needFor(uint64_t lines, uint64_t total, uint64_t read, uint64_t open) const {
        const double scale = read ? static_cast<double>(total) / static_cast<double>(read) : 1.0;
        const double keys = std::min(static_cast<double>(lines),
                                     static_cast<double>(keys_.size() + (open ? 1 : 0)) * scale);
        const double bytes = static_cast<double>(arena_.size() + open) * scale;
        uint64_t slots = 4096;
        while (static_cast<double>(slots) < 2 * keys) slots *= 2;
        return lines * sizeof(uint32_t) + static_cast<uint64_t>(keys * sizeof(Key) + bytes) +
               slots * sizeof(uint32_t) + searchBytes();
    }

    // The lines of `v` not keyed yet (from the one being read), counted without keeping anything
    uint64_t countRest(OpContext& ctx, const Value& v, const Side& s) const {
        if (s.done) return 0;
        const uint64_t size = v.size();
        const unsigned w = s.unit.width;
        const uint64_t end = size - size % w;
        uint64_t n = 0, at = s.mark;
        bool open = false;
        SpanPin pin;
        while (at < end) {
            ctx.checkCancel();
            pin = v.span(at);
            const uint8_t* base = pin.data() - pin.start();
            const uint64_t stop = std::min<uint64_t>(pin.start() + pin.size(), end);
            if (w == 1) {
                while (at < stop) {
                    const void* nl = std::memchr(base + at, 0x0A, static_cast<size_t>(stop - at));
                    if (!nl) {
                        open = true;
                        at = stop;
                        break;
                    }
                    at = static_cast<uint64_t>(static_cast<const uint8_t*>(nl) - base) + 1;
                    ++n;
                    open = false;
                }
                continue;
            }
            while (at < stop) {
                uint8_t tmp[4];
                const uint8_t* u = base + at;
                if (at + w > stop) {
                    v.read(at, w, tmp);
                    u = tmp;
                }
                at += w;
                if (s.unit.is(u, 0x0A)) {
                    ++n;
                    open = false;
                } else {
                    open = true;
                }
            }
        }
        if (open || size > end) ++n;
        return n;
    }

    // ---- Reading: each line found and keyed in one pass -------------------------------------

    // Room in the side's carry for `extra` more bytes, counted with the rest
    void ensureCarry(OpContext& ctx, Side& s, uint64_t extra) {
        const uint64_t want = s.carry.size() + extra;
        if (want <= s.carry.capacity()) return;
        s.carry.reserve(static_cast<size_t>(grown(ctx, s.carry.capacity(), want, 1)));
    }

    // Appends bytes [from, to) of the value to the side's carry: what the piece holds of them,
    // then the rest read (a unit cut by the piece's end)
    void carry(OpContext& ctx, const Value& v, Side& s, uint64_t from, uint64_t to) {
        ensureCarry(ctx, s, to - from);
        const SpanPin& p = s.pin;
        const uint64_t pinEnd = p.start() + p.size();
        if (from < pinEnd) {
            const uint64_t upTo = std::min(to, pinEnd);
            s.carry.append(reinterpret_cast<const char*>(p.data() + (from - p.start())),
                           static_cast<size_t>(upTo - from));
            from = upTo;
        }
        if (to > from) {
            size_t at = s.carry.size();
            s.carry.resize(at + static_cast<size_t>(to - from));
            v.read(from, static_cast<size_t>(to - from),
                   reinterpret_cast<uint8_t*>(s.carry.data() + at));
        }
    }

    // A whole line: [from, to) of the value, after what the carry holds of it
    void line(OpContext& ctx, const Value& v, Side& s, uint64_t from, uint64_t to) {
        const SpanPin& p = s.pin;
        if (s.carry.empty() && to <= p.start() + p.size()) {
            key(ctx, s, p.data() + (from - p.start()), static_cast<size_t>(to - from));
        } else {
            carry(ctx, v, s, from, to);
            key(ctx, s, reinterpret_cast<const uint8_t*>(s.carry.data()), s.carry.size());
            s.carry.clear();
        }
        s.mark = to;
    }

    // Reads up to `left` bytes of side `which`, keying each line it ends; true when the value is
    // done
    bool read(OpContext& ctx, const Value& v, int which, uint64_t& left) {
        Side& s = sides_[which];
        if (s.done) return true;
        const uint64_t size = v.size();
        const unsigned w = s.unit.width;
        // Whole units only: a last, partial unit belongs to the last line
        const uint64_t end = size - size % w;
        while (s.pos < end) {
            if (!left) return false;
            ctx.checkCancel();
            if (!s.pin.data() || s.pos < s.pin.start() || s.pos >= s.pin.start() + s.pin.size())
                s.pin = v.span(s.pos);
            const uint8_t* base = s.pin.data() - s.pin.start();
            const uint64_t spanEnd = std::min<uint64_t>(s.pin.start() + s.pin.size(), end);
            // `left` may be UINT64_MAX (a run whole): never added to the position
            const uint64_t room = std::max<uint64_t>(left, w);
            const uint64_t stop = room >= spanEnd - s.pos ? spanEnd : s.pos + room;
            uint64_t from = s.pos, at = s.pos;
            if (w == 1) {
                while (at < stop) {
                    const void* nl = std::memchr(base + at, 0x0A, static_cast<size_t>(stop - at));
                    if (!nl) break;
                    at = static_cast<uint64_t>(static_cast<const uint8_t*>(nl) - base) + 1;
                    line(ctx, v, s, from, at);
                    from = at;
                }
                at = stop;
            } else {
                // A unit cut by the piece's end is read whole
                while (at < stop) {
                    uint8_t tmp[4];
                    const uint8_t* u = base + at;
                    if (at + w > spanEnd) {
                        v.read(at, w, tmp);
                        u = tmp;
                    }
                    at += w;
                    if (s.unit.is(u, 0x0A)) {
                        line(ctx, v, s, from, at);
                        from = at;
                    }
                }
            }
            if (at > from) carry(ctx, v, s, from, at);
            left -= std::min(left, at - s.pos);
            s.pos = at;
        }
        // The last line: what's carried, and a partial unit after the whole ones
        if (size > end && end >= s.pos) {
            ensureCarry(ctx, s, size - end);
            const size_t at = s.carry.size();
            s.carry.resize(at + static_cast<size_t>(size - end));
            v.read(end, static_cast<size_t>(size - end),
                   reinterpret_cast<uint8_t*>(s.carry.data() + at));
        }
        if (!s.carry.empty()) {
            key(ctx, s, reinterpret_cast<const uint8_t*>(s.carry.data()), s.carry.size());
            s.carry.clear();
            s.carry.shrink_to_fit();
        }
        s.pin = SpanPin();
        s.done = true;
        return true;
    }

    // ---- The keys ----------------------------------------------------------------------------

    // Each code point of a line's bytes in the unit: UTF-8 with each byte of an invalid sequence
    // as U+DC00 + the byte (Python's surrogateescape), UTF-16 with its pairs joined and a lone
    // surrogate as itself, UTF-32 as its units; a cut unit's bytes as U+DC00 + byte
    template <class F>
    static void eachCodePoint(const Unit& unit, const uint8_t* p, size_t n, F&& f) {
        size_t i = 0;
        if (unit.width == 1) {
            while (i < n) {
                auto d = unicode::decode(p + i, n - i);
                if (d.valid) {
                    f(d.cp);
                    i += static_cast<size_t>(d.len);
                } else {
                    f(0xDC00u + p[i]);
                    ++i;
                }
            }
            return;
        }
        const unsigned w = unit.width;
        auto unitAt = [&](size_t k) {
            uint32_t u = 0;
            for (unsigned j = 0; j < w; ++j) {
                uint32_t byte = p[k + j];
                u |= unit.big ? byte << (8 * (w - 1 - j)) : byte << (8 * j);
            }
            return u;
        };
        while (i + w <= n) {
            uint32_t u = unitAt(i);
            i += w;
            if (w == 2 && u >= 0xD800 && u <= 0xDBFF && i + 2 <= n) {
                uint32_t lo = unitAt(i);
                if (lo >= 0xDC00 && lo <= 0xDFFF) {
                    f(0x10000 + ((u - 0xD800) << 10) + (lo - 0xDC00));
                    i += 2;
                    continue;
                }
            }
            f(u);
        }
        for (; i < n; ++i) f(0xDC00u + p[i]);
    }

    // A code point of a key, at the arena's end: as UTF-8 (a surrogate too), one past U+10FFFF
    // (a UTF-32 unit) as FF and its four bytes, which no UTF-8 byte starts
    void putCodePoint(OpContext& ctx, uint32_t cp) {
        uint8_t buf[5];
        size_t n;
        if (cp > 0x10FFFF) {
            buf[0] = 0xFF;
            for (int k = 0; k < 4; ++k) buf[1 + k] = static_cast<uint8_t>(cp >> (8 * k));
            n = 5;
        } else {
            n = text::utf8Of(cp, buf);
        }
        arenaPut(ctx, buf, n);
    }

    // Bytes at the open key's end; a new block counted before it's taken
    void arenaPut(OpContext& ctx, const uint8_t* p, size_t n) {
        if (const size_t want = arena_.room(n)) {
            if (held() + want > allowance_) refuse(ctx);
            arena_.grow(want);
        }
        arena_.put(p, n);
    }

    // A code point of the line's content: dropped when it's white space and that's ignored,
    // folded when case is
    void contentPoint(OpContext& ctx, uint32_t cp) {
        const bool real = cp <= 0x10FFFF;
        if (ignoreSpace_ && real && unicode::whiteSpace(cp)) return;
        if (ignoreCase_ && real) cp = unicode::fold(cp);
        putCodePoint(ctx, cp);
    }

    // A line's key number. Its ending (an LF, and a CR before it; a CR with no LF after it is the
    // line's own) is compared unless line endings are ignored, whatever the other options: white
    // space and case are the content's. Byte for byte, the key is the line's bytes; as code
    // points, UTF-8 as above. Either is written as the arena's open key, kept there when it's new
    void key(OpContext& ctx, Side& s, const uint8_t* p, size_t n) {
        // The arena's first block before the first key: an empty key (a blank line, or one of
        // white space ignored) writes no bytes, and is kept in a block like any other
        if (!arena_.capacity()) arenaPut(ctx, nullptr, 0);
        const unsigned w = s.unit.width;
        size_t ending = 0;
        if (n % w == 0 && n >= w && s.unit.is(p + n - w, 0x0A)) {
            ending = w;
            if (n >= 2 * w && s.unit.is(p + n - 2 * w, 0x0D)) ending = 2 * w;
        }
        uint32_t id;
        if (!normalized_) {
            arenaPut(ctx, p, ignoreEnds_ ? n - ending : n);
        } else {
            const size_t content = n - ending;
            if (s.decode) {
                struct Sink {
                    DiffLines* op;
                    OpContext* ctx;
                    void codePoint(uint32_t cp) { op->contentPoint(*ctx, cp); }
                    void invalid(const uint8_t* q, size_t len, uint64_t) {
                        for (size_t k = 0; k < len; ++k) op->putCodePoint(*ctx, 0xDC00u + q[k]);
                    }
                } sink{this, &ctx};
                // Each line decoded on its own: a sequence a line's end cuts is its errors
                text::Decoder dec(*s.enc);
                dec.push(p, content, sink);
                dec.end(sink);
            } else {
                eachCodePoint(s.unit, p, content, [&](uint32_t cp) { contentPoint(ctx, cp); });
            }
            if (!ignoreEnds_ && ending) {
                if (ending == 2 * w) putCodePoint(ctx, 0x0D);
                putCodePoint(ctx, 0x0A);
            }
        }
        id = intern(ctx);
        ensure(ctx, s.ids, 1);
        s.ids.push_back(id);
        if ((s.ids.size() & 4095) == 0) ctx.checkCancel();
    }

    // The number of the arena's open key: the one it had when it came before (the open bytes
    // dropped), else the next (kept)
    uint32_t intern(OpContext& ctx) {
        if (slots_.empty()) {
            ensure(ctx, slots_, 1u << 12);
            slots_.assign(1u << 12, 0);
        }
        const uint8_t* p = arena_.openData();
        const size_t n = arena_.openSize();
        const uint64_t h = keyHash(p, n);
        size_t mask = slots_.size() - 1;
        size_t i = static_cast<size_t>(h) & mask;
        while (slots_[i]) {
            const Key& k = keys_[slots_[i] - 1];
            if (k.hash == h && k.len == n && std::memcmp(arena_.at(k.off), p, n) == 0) {
                arena_.drop();
                return slots_[i] - 1;
            }
            i = (i + 1) & mask;
        }
        const uint32_t id = static_cast<uint32_t>(keys_.size());
        ensure(ctx, keys_, 1);
        keys_.push_back({h, arena_.keep(), static_cast<uint64_t>(n)});
        slots_[i] = id + 1;
        // At half full the table doubles: every key placed again by its hash
        if (keys_.size() * 2 > slots_.size()) {
            const size_t grownSlots = slots_.size() * 2;
            if (held() + grownSlots * sizeof(uint32_t) > allowance_) refuse(ctx);
            OpVector<uint32_t> next(grownSlots, 0);
            mask = grownSlots - 1;
            for (uint32_t k = 0; k < keys_.size(); ++k) {
                size_t j = static_cast<size_t>(keys_[k].hash) & mask;
                while (next[j]) j = (j + 1) & mask;
                next[j] = k + 1;
            }
            slots_.swap(next);
        }
        return id;
    }

    // ---- The diff ----------------------------------------------------------------------------

    // The middle snake's search goes this far for a diff within the budget
    int64_t halfBudget() const { return static_cast<int64_t>((budget_ + 1) / 2); }

    // A middle snake of a[a0, a1) and b[b0, b1) (both non-empty, ends differing) to search, to
    // d = cap
    void beginMiddle(Search::Kind kind, const Range& r, int64_t cap) {
        Search& s = search_;
        s = Search{};
        s.kind = kind;
        s.r = r;
        s.N = r.a1 - r.a0;
        s.M = r.b1 - r.b0;
        s.maxD = (s.N + s.M + 1) / 2;
        s.D = std::min(s.maxD, cap + 1);
        s.off = s.D + 1;
        s.len = 2 * s.D + 3;
        v1_.assign(static_cast<size_t>(s.len), -1);
        v2_.assign(static_cast<size_t>(s.len), -1);
        v1_[static_cast<size_t>(s.off + 1)] = 0;
        v2_[static_cast<size_t>(s.off + 1)] = 0;
        s.delta = s.N - s.M;
        s.front = (s.delta & 1) != 0;
    }

    // The middle snake's search, from where it was, until it ends or `work` reaches `limit`
    // (Pending): where the two halves of a shortest path meet, and that path's edits (`dist`)
    Snake middle(OpContext& ctx, uint64_t& work, uint64_t limit, int64_t& sx, int64_t& sy,
                 int64_t& dist) {
        Search& s = search_;
        const uint32_t* A = sides_[0].ids.data() + s.r.a0;
        const uint32_t* B = sides_[1].ids.data() + s.r.b0;
        const int64_t N = s.N, M = s.M, off = s.off, len = s.len, delta = s.delta;
        while (s.d < s.D) {
            const int64_t d = s.d;
            if (!s.second) {
                if (!s.started) {
                    s.k = -d + s.k1s;
                    s.started = true;
                }
                for (; s.k <= d - s.k1e; s.k += 2) {
                    if (work >= limit) return Snake::Pending;
                    if ((++ticks_ & 4095) == 0) ctx.checkCancel();
                    const int64_t k1 = s.k;
                    const int64_t o = off + k1;
                    int64_t x1 = (k1 == -d || (k1 != d && v1_[o - 1] < v1_[o + 1]))
                                     ? v1_[o + 1]
                                     : v1_[o - 1] + 1;
                    int64_t y1 = x1 - k1;
                    while (x1 < N && y1 < M && A[x1] == B[y1]) ++x1, ++y1, ++work;
                    ++work;
                    v1_[o] = x1;
                    if (x1 > N) {
                        s.k1e += 2;
                    } else if (y1 > M) {
                        s.k1s += 2;
                    } else if (s.front) {
                        const int64_t o2 = off + delta - k1;
                        if (o2 >= 0 && o2 < len && v2_[o2] != -1 && x1 >= N - v2_[o2]) {
                            sx = x1;
                            sy = y1;
                            dist = 2 * d - 1;
                            return Snake::Found;
                        }
                    }
                }
                s.second = true;
                s.started = false;
            }
            if (!s.started) {
                s.k = -d + s.k2s;
                s.started = true;
            }
            for (; s.k <= d - s.k2e; s.k += 2) {
                if (work >= limit) return Snake::Pending;
                if ((++ticks_ & 4095) == 0) ctx.checkCancel();
                const int64_t k2 = s.k;
                const int64_t o = off + k2;
                int64_t x2 = (k2 == -d || (k2 != d && v2_[o - 1] < v2_[o + 1])) ? v2_[o + 1]
                                                                                : v2_[o - 1] + 1;
                int64_t y2 = x2 - k2;
                while (x2 < N && y2 < M && A[N - x2 - 1] == B[M - y2 - 1]) ++x2, ++y2, ++work;
                ++work;
                v2_[o] = x2;
                if (x2 > N) {
                    s.k2e += 2;
                } else if (y2 > M) {
                    s.k2s += 2;
                } else if (!s.front) {
                    const int64_t o1 = off + delta - k2;
                    if (o1 >= 0 && o1 < len && v1_[o1] != -1) {
                        int64_t x1 = v1_[o1];
                        if (x1 >= N - x2) {
                            sx = x1;
                            sy = off + x1 - o1;
                            dist = 2 * d;
                            return Snake::Found;
                        }
                    }
                }
            }
            s.second = false;
            s.started = false;
            ++s.d;
        }
        dist = N + M;
        return s.D < s.maxD ? Snake::OverCap : Snake::NoCommon;
    }

    // A range with its common start and end taken off
    void trim(Range& r) const {
        const auto& A = sides_[0].ids;
        const auto& B = sides_[1].ids;
        while (r.a0 < r.a1 && r.b0 < r.b1 && A[r.a0] == B[r.b0]) ++r.a0, ++r.b0;
        while (r.a0 < r.a1 && r.b0 < r.b1 && A[r.a1 - 1] == B[r.b1 - 1]) --r.a1, --r.b1;
    }

    // Lines a[a0, a1) removed and b[b0, b1) added, at the same place: joined to the hunk before
    // when nothing unchanged is between them
    void edit(OpContext& ctx, const Range& r) {
        if (r.a0 == r.a1 && r.b0 == r.b1) return;
        removed_ += r.a1 - r.a0;
        added_ += r.b1 - r.b0;
        if (!hunks_.empty()) {
            Hunk& h = hunks_.back();
            if (h.a + h.an == static_cast<uint64_t>(r.a0) &&
                h.b + h.bn == static_cast<uint64_t>(r.b0)) {
                h.an += r.a1 - r.a0;
                h.bn += r.b1 - r.b0;
                return;
            }
        }
        ensure(ctx, hunks_, 1);
        hunks_.push_back({static_cast<uint64_t>(r.a0), static_cast<uint64_t>(r.a1 - r.a0),
                          static_cast<uint64_t>(r.b0), static_cast<uint64_t>(r.b1 - r.b0)});
    }

    // Past the budget: the greedy forward pass to d = budget, from the range's start
    void beginOver(const Range& r) {
        Search& s = search_;
        s = Search{};
        s.kind = Search::Kind::Over;
        s.r = r;
        s.N = r.a1 - r.a0;
        s.M = r.b1 - r.b0;
        s.D = static_cast<int64_t>(budget_);
        s.off = s.D + 1;
        v1_.assign(static_cast<size_t>(2 * s.D + 3), -1);
        v2_.clear();
        v2_.shrink_to_fit();
    }

    // The greedy pass, from where it was; true when it's done. The point furthest along (x + y
    // largest) is where the diff stops. Points as far along tie when few lines match (none:
    // every diagonal is), and the one nearest the line from the start to the range's end wins, so
    // the stop takes from A and B in proportion to their lengths rather than only adding B's
    // lines
    bool over(OpContext& ctx, uint64_t& work, uint64_t limit) {
        Search& s = search_;
        const uint32_t* A = sides_[0].ids.data() + s.r.a0;
        const uint32_t* B = sides_[1].ids.data() + s.r.b0;
        const int64_t N = s.N, M = s.M, off = s.off;
        // How far a point is off the line from (0, 0) to (N, M), scaled by N + M: |x·M − y·N|, in
        // doubles (the products can pass 64 bits)
        auto offLine = [&](int64_t x, int64_t y) {
            return std::fabs(static_cast<double>(x) * static_cast<double>(M) -
                             static_cast<double>(y) * static_cast<double>(N));
        };
        while (s.d <= s.D) {
            const int64_t d = s.d;
            if (!s.started) {
                // Only the diagonals inside the grid, -M to N
                int64_t lo = -d;
                if (lo < -M) lo += ((-M - lo + 1) / 2) * 2;
                s.k = lo;
                s.reachX = -1;
                s.reachY = -1;
                s.started = true;
            }
            for (; s.k <= std::min(d, N); s.k += 2) {
                if (work >= limit) return false;
                if ((++ticks_ & 4095) == 0) ctx.checkCancel();
                const int64_t k = s.k;
                int64_t x = -1;
                if (d == 0) {
                    x = 0;
                } else {
                    // Down from diagonal k + 1 (a line of b added), or right from k - 1 (a line
                    // of a removed), whichever reaches further and stays inside the grid
                    int64_t down = v1_[static_cast<size_t>(off + k + 1)];
                    int64_t right = v1_[static_cast<size_t>(off + k - 1)];
                    if (down >= 0 && down - k <= M) x = down;
                    if (right >= 0 && right + 1 <= N && right + 1 > x) x = right + 1;
                }
                ++work;
                if (x < 0) continue;
                int64_t y = x - k;
                while (x < N && y < M && A[x] == B[y]) ++x, ++y, ++work;
                v1_[static_cast<size_t>(off + k)] = x;
                if (x + y > s.reachX + s.reachY ||
                    (x + y == s.reachX + s.reachY && offLine(x, y) < offLine(s.reachX, s.reachY)))
                    s.reachX = x, s.reachY = y;
            }
            if (s.reachX >= 0) s.bestX = s.reachX, s.bestY = s.reachY;
            s.started = false;
            ++s.d;
        }
        stopped_ = true;
        stopA_ = static_cast<uint64_t>(s.r.a0 + s.bestX);
        stopB_ = static_cast<uint64_t>(s.r.b0 + s.bestY);
        ensure(ctx, stack_, 1);
        stack_.push_back({s.r.a0, s.r.a0 + s.bestX, s.r.b0, s.r.b0 + s.bestY});
        s.kind = Search::Kind::None;
        v1_.clear();
        v1_.shrink_to_fit();
        return true;
    }

    // The diff, a bounded amount of work a step; true when it's done.
    // The whole first: within the budget, the divide and conquer from its middle snake; past it,
    // the furthest point the budget reaches, and the divide and conquer up to there. Then each
    // range on the stack: its edits, or its middle snake and its two halves
    bool diff(OpContext& ctx, uint64_t limit) {
        uint64_t work = 0;
        for (;;) {
            if (search_.kind == Search::Kind::None) {
                if (!began_) {
                    began_ = true;
                    Range r{0, static_cast<int64_t>(sides_[0].lines()), 0,
                            static_cast<int64_t>(sides_[1].lines())};
                    trim(r);
                    if (r.a0 == r.a1 || r.b0 == r.b1) {
                        if (static_cast<uint64_t>((r.a1 - r.a0) + (r.b1 - r.b0)) > budget_)
                            beginOver(r);
                        else
                            edit(ctx, r);
                        continue;
                    }
                    // Found within half the budget is not yet within the budget: the path's own
                    // count says
                    beginMiddle(Search::Kind::Top, r, halfBudget());
                } else {
                    if (stack_.empty()) return true;
                    Range r = stack_.back();
                    stack_.pop_back();
                    trim(r);
                    ++work;
                    if (r.a0 == r.a1 || r.b0 == r.b1) {
                        edit(ctx, r);
                        if (work >= limit) return false;
                        continue;
                    }
                    // Any part of a diff within the budget is within it too: its search stops
                    // by then
                    beginMiddle(Search::Kind::Split, r, halfBudget());
                }
            }
            if (search_.kind == Search::Kind::Over) {
                if (!over(ctx, work, limit)) return false;
                continue;
            }
            int64_t sx = 0, sy = 0, dist = 0;
            Snake found = middle(ctx, work, limit, sx, sy, dist);
            if (found == Snake::Pending) return false;
            const Search::Kind kind = search_.kind;
            const Range r = search_.r;
            search_.kind = Search::Kind::None;
            if (kind == Search::Kind::Top &&
                (found == Snake::OverCap || static_cast<uint64_t>(dist) > budget_)) {
                beginOver(r);
                continue;
            }
            if (found != Snake::Found) {
                edit(ctx, r);
            } else {
                ensure(ctx, stack_, 2);
                stack_.push_back({r.a0 + sx, r.a1, r.b0 + sy, r.b1});
                stack_.push_back({r.a0, r.a0 + sx, r.b0, r.b0 + sy});
            }
            if (work >= limit) return false;
        }
    }

    void finish(OpContext& ctx) {
        const uint64_t linesA = sides_[0].lines(), linesB = sides_[1].lines();
        {
            SinkWriter w(ctx.out(spec::outputs::out));
            for (const Hunk& h : hunks_) {
                putU64(w, h.a);
                putU64(w, h.an);
                putU64(w, h.b);
                putU64(w, h.bn);
            }
            w.flush();
        }
        {
            SinkWriter s(ctx.out(spec::outputs::summary));
            putU64(s, linesA);
            putU64(s, linesB);
            putU64(s, hunks_.size());
            putU64(s, removed_);
            putU64(s, added_);
            putU64(s, stopped_ ? 1 : 0);
            putU64(s, stopped_ ? stopA_ : linesA);
            putU64(s, stopped_ ? stopB_ : linesB);
            s.flush();
        }
        ctx.out(spec::outputs::same).put(!gated_ && hunks_.empty() && !stopped_ ? 1 : 0);
        writeNumber(ctx.out(spec::outputs::changes), hunks_.size());
    }

    Phase phase_ = Phase::Start;
    bool gated_ = false;
    bool normalized_ = false;
    bool ignoreSpace_ = false, ignoreCase_ = false, ignoreEnds_ = false;
    uint64_t budget_ = 0;
    uint64_t allowance_ = UINT64_MAX;
    Side sides_[2];
    // The distinct keys: their records, their bytes, and the open-addressing table of their
    // numbers + 1 (0: empty)
    OpVector<Key> keys_;
    KeyArena arena_;
    OpVector<uint32_t> slots_;
    OpVector<int64_t> v1_, v2_;
    Search search_;
    bool began_ = false;
    uint64_t ticks_ = 0;
    OpVector<Range> stack_;
    OpVector<Hunk> hunks_;
    uint64_t removed_ = 0, added_ = 0;
    bool stopped_ = false;
    uint64_t stopA_ = 0, stopB_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_diff_lines, DiffLines)

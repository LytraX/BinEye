// The Diff monitor's line diff (internal: the page adds it for a Diff monitor in Lines, it isn't in
// the picker): the fewest lines to remove from a and add to make b, by Myers' O(ND) algorithm in
// linear space ("An O(ND) Difference Algorithm and Its Variations", 1986, section 4b: the middle
// snake, divide and conquer). Lines are split where the text monitor's line index splits them
// (text/line_index.h): after each LF in the value's encoding, the unit; a line holds its newline.
//
// The lines are compared as keys: a line's bytes, or with an option its code points, ignoring
// white space (Unicode's White_Space), case (simple case folding) or the line ending (an LF, and a
// CR before it: a CR is an ending only before an LF). Each value is read once, a piece at a time:
// each line is keyed as it's found, and each distinct key is kept, its bytes in one arena and its
// number in a hash table, so a key is compared with the kept bytes, never read from the value
// again. The diff runs on the numbers.
//
// Memory: a line takes 4 bytes (its key's number); a distinct key its bytes, 24 bytes of record
// and its table slots. When what the diff needs passes what the host gives (OpContext::
// memoryAvailable: a web worker's memory less what's in use), it refuses before allocating more,
// with the lines counted to the end and what they'd need (tooManyLines).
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
#include "core/number.h"
#include "engine/op.h"
#include "text/unicode.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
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
    std::vector<uint32_t> ids;
    uint64_t pos = 0;
    uint64_t mark = 0; // where the line being read starts
    std::string carry;
    bool done = false;
    SpanPin pin;
    uint64_t lines() const { return ids.size(); }
};

// A distinct key: its hash, and its bytes in the arena
struct Key {
    uint64_t hash;
    uint64_t off;
    uint64_t len;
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

    bool step(OpContext& ctx, uint64_t bytes) override {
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

private:
    enum class Phase : uint8_t { Start, Read, Diff, Done };

    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        switch (p.unit) {
        case spec::Unit::byte:
            unit_ = {1, 0, false};
            break;
        case spec::Unit::utf16le:
            unit_ = {2, 0, false};
            break;
        case spec::Unit::utf16be:
            unit_ = {2, 1, true};
            break;
        case spec::Unit::utf32le:
            unit_ = {4, 0, false};
            break;
        case spec::Unit::utf32be:
            unit_ = {4, 3, true};
            break;
        }
        ignoreSpace_ = p.ignoreWhitespace;
        ignoreCase_ = p.ignoreCase;
        ignoreEnds_ = p.ignoreLineEndings;
        budget_ = static_cast<uint64_t>(p.budget);
        // What the host gives, less a margin for the inputs' pieces and the outputs
        const uint64_t avail = ctx.memoryAvailable();
        allowance_ = avail > kMargin ? avail - kMargin : 0;
        phase_ = Phase::Read;
    }

    // ---- Memory --------------------------------------------------------------------------------

    // Kept back from what the host gives: the pieces of the inputs read, the outputs
    static constexpr uint64_t kMargin = 32ull << 20;

    // The searches' V arrays at most: the middle snake's two, of half the budget, or the greedy
    // pass's one, of the whole budget
    uint64_t searchBytes() const { return (2 * budget_ + 8) * sizeof(int64_t); }

    // What the diff holds now
    uint64_t held() const {
        return (sides_[0].ids.capacity() + sides_[1].ids.capacity()) * sizeof(uint32_t) +
               keys_.capacity() * sizeof(Key) + slots_.capacity() * sizeof(uint32_t) +
               arena_.capacity() + searchBytes();
    }

    // Room for `extra` more of a vector's items: grown to twice, after checking what that takes
    // beside what's held (the old block lives until the new one is filled)
    template <class V>
    void ensure(OpContext& ctx, V& v, size_t extra) {
        if (v.size() + extra <= v.capacity()) return;
        size_t cap = std::max<size_t>({v.size() + extra, v.capacity() * 2, 4096});
        uint64_t grow = static_cast<uint64_t>(cap) * sizeof(typename V::value_type);
        if (held() + grow > allowance_) refuse(ctx, held() + grow);
        v.reserve(cap);
    }

    // Past what the host gives: the lines counted to the end (no more memory taken), and what all
    // of them would need, in proportion to what the lines read so far took
    [[noreturn]] void refuse(OpContext& ctx, uint64_t need) {
        const uint64_t seen = sides_[0].lines() + sides_[1].lines();
        uint64_t lines = seen;
        for (int which = 0; which < 2; ++which) {
            const Value& v = ctx.input(which == 0 ? spec::inputs::a : spec::inputs::b);
            lines += countRest(ctx, v, sides_[which]);
        }
        uint64_t all = seen ? static_cast<uint64_t>(static_cast<double>(need) *
                                                    (static_cast<double>(lines) / seen))
                            : need;
        throw InputError(spec::errors::tooManyLines,
                         {{"lines", grouped(lines)}, {"size", sizeWords(all)}});
    }

    // The lines of `v` not keyed yet (from the one being read), counted without keeping anything
    uint64_t countRest(OpContext& ctx, const Value& v, const Side& s) const {
        if (s.done) return 0;
        const uint64_t size = v.size();
        const unsigned w = unit_.width;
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
                if (unit_.is(u, 0x0A)) {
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

    // Appends bytes [from, to) of the value to the side's carry: what the piece holds of them,
    // then the rest read (a unit cut by the piece's end)
    void carry(const Value& v, Side& s, uint64_t from, uint64_t to) {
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
            carry(v, s, from, to);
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
        const unsigned w = unit_.width;
        // Whole units only: a last, partial unit belongs to the last line
        const uint64_t end = size - size % w;
        while (s.pos < end) {
            if (!left) return false;
            ctx.checkCancel();
            if (!s.pin.data() || s.pos < s.pin.start() || s.pos >= s.pin.start() + s.pin.size())
                s.pin = v.span(s.pos);
            const uint8_t* base = s.pin.data() - s.pin.start();
            const uint64_t spanEnd = std::min<uint64_t>(s.pin.start() + s.pin.size(), end);
            const uint64_t stop = std::min<uint64_t>(spanEnd, s.pos + std::max<uint64_t>(left, w));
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
                    if (unit_.is(u, 0x0A)) {
                        line(ctx, v, s, from, at);
                        from = at;
                    }
                }
            }
            if (at > from) carry(v, s, from, at);
            left -= std::min(left, at - s.pos);
            s.pos = at;
        }
        // The last line: what's carried, and a partial unit after the whole ones
        if (size > end) {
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

    // Code points of a line's bytes in the unit: UTF-8 with each byte of an invalid sequence as
    // U+DC00 + the byte (Python's surrogateescape), UTF-16 with its pairs joined and a lone
    // surrogate as itself, UTF-32 as its units; a cut unit's bytes as U+DC00 + byte
    void codePoints(const uint8_t* p, size_t n, std::vector<uint32_t>& out) const {
        out.clear();
        size_t i = 0;
        if (unit_.width == 1) {
            while (i < n) {
                auto d = unicode::decode(p + i, n - i);
                if (d.valid) {
                    out.push_back(d.cp);
                    i += static_cast<size_t>(d.len);
                } else {
                    out.push_back(0xDC00u + p[i]);
                    ++i;
                }
            }
            return;
        }
        const unsigned w = unit_.width;
        auto unitAt = [&](size_t k) {
            uint32_t u = 0;
            for (unsigned j = 0; j < w; ++j) {
                uint32_t byte = p[k + j];
                u |= unit_.big ? byte << (8 * (w - 1 - j)) : byte << (8 * j);
            }
            return u;
        };
        while (i + w <= n) {
            uint32_t u = unitAt(i);
            i += w;
            if (w == 2 && u >= 0xD800 && u <= 0xDBFF && i + 2 <= n) {
                uint32_t lo = unitAt(i);
                if (lo >= 0xDC00 && lo <= 0xDFFF) {
                    out.push_back(0x10000 + ((u - 0xD800) << 10) + (lo - 0xDC00));
                    i += 2;
                    continue;
                }
            }
            out.push_back(u);
        }
        for (; i < n; ++i) out.push_back(0xDC00u + p[i]);
    }

    // A line's key number: its bytes, without the ending when that's ignored (an LF, and a CR
    // before it; a CR with no LF after it is the line's own); with white space or case ignored,
    // its code points (4 bytes each), folded, white space dropped
    void key(OpContext& ctx, Side& s, const uint8_t* p, size_t n) {
        const unsigned w = unit_.width;
        if (ignoreEnds_ && n % w == 0 && n >= w && unit_.is(p + n - w, 0x0A)) {
            n -= w;
            if (n >= w && unit_.is(p + n - w, 0x0D)) n -= w;
        }
        if (ignoreSpace_ || ignoreCase_) {
            codePoints(p, n, cps_);
            key_.clear();
            for (uint32_t cp : cps_) {
                bool real = cp <= 0x10FFFF;
                if (ignoreSpace_ && real && unicode::whiteSpace(cp)) continue;
                if (ignoreCase_ && real) cp = unicode::fold(cp);
                for (int k = 0; k < 4; ++k) key_.push_back(static_cast<char>(cp >> (8 * k)));
            }
            p = reinterpret_cast<const uint8_t*>(key_.data());
            n = key_.size();
        }
        ensure(ctx, s.ids, 1);
        s.ids.push_back(intern(ctx, p, n));
        if ((s.ids.size() & 4095) == 0) ctx.checkCancel();
    }

    // The number of a key: the one it had when it came before, else the next
    uint32_t intern(OpContext& ctx, const uint8_t* p, size_t n) {
        if (slots_.empty()) {
            ensure(ctx, slots_, 1u << 12);
            slots_.assign(1u << 12, 0);
        }
        const uint64_t h = keyHash(p, n);
        size_t mask = slots_.size() - 1;
        size_t i = static_cast<size_t>(h) & mask;
        while (slots_[i]) {
            const Key& k = keys_[slots_[i] - 1];
            if (k.hash == h && k.len == n && std::memcmp(arena_.data() + k.off, p, n) == 0)
                return slots_[i] - 1;
            i = (i + 1) & mask;
        }
        const uint32_t id = static_cast<uint32_t>(keys_.size());
        ensure(ctx, keys_, 1);
        ensure(ctx, arena_, n);
        keys_.push_back({h, static_cast<uint64_t>(arena_.size()), static_cast<uint64_t>(n)});
        arena_.insert(arena_.end(), p, p + n);
        slots_[i] = id + 1;
        // At half full the table doubles: every key placed again by its hash
        if (keys_.size() * 2 > slots_.size()) {
            const size_t grown = slots_.size() * 2;
            const uint64_t grow = static_cast<uint64_t>(grown) * sizeof(uint32_t);
            if (held() + grow > allowance_) refuse(ctx, held() + grow);
            std::vector<uint32_t> next(grown, 0);
            mask = grown - 1;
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
    void edit(const Range& r) {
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
                            edit(r);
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
                        edit(r);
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
                edit(r);
            } else {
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
        ctx.out(spec::outputs::same).put(hunks_.empty() && !stopped_ ? 1 : 0);
        writeNumber(ctx.out(spec::outputs::changes), hunks_.size());
    }

    Phase phase_ = Phase::Start;
    Unit unit_;
    bool ignoreSpace_ = false, ignoreCase_ = false, ignoreEnds_ = false;
    uint64_t budget_ = 0;
    uint64_t allowance_ = UINT64_MAX;
    Side sides_[2];
    // The distinct keys: their records, their bytes, and the open-addressing table of their
    // numbers + 1 (0: empty)
    std::vector<Key> keys_;
    std::vector<uint8_t> arena_;
    std::vector<uint32_t> slots_;
    std::string key_;
    std::vector<uint32_t> cps_;
    std::vector<int64_t> v1_, v2_;
    Search search_;
    bool began_ = false;
    uint64_t ticks_ = 0;
    std::vector<Range> stack_;
    std::vector<Hunk> hunks_;
    uint64_t removed_ = 0, added_ = 0;
    bool stopped_ = false;
    uint64_t stopA_ = 0, stopB_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_diff_lines, DiffLines)

// The Diff monitor's line diff (internal: the page adds it for a Diff monitor in Lines, it isn't in
// the picker): the fewest lines to remove from a and add to make b, by Myers' O(ND) algorithm in
// linear space ("An O(ND) Difference Algorithm and Its Variations", 1986, section 4b: the middle
// snake, divide and conquer). Lines are split where the text monitor's line index splits them
// (text/line_index.h): after each LF in the value's encoding, the unit; a line holds its newline.
//
// The lines are compared as keys: a line's bytes, or with an option its code points, ignoring
// white space (Unicode's White_Space), case (simple case folding) or the line ending (the LF and a
// CR before it). Each distinct key gets a number (a hash, checked against the first line that had
// it, so two keys never share one by a collision) and the diff runs on the numbers.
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
//   stopped). It never fails, so the op runs per item on lists by the lifting rule.
//
// A whole op in steps (ENGINE.md "Slices"): the scan and the keys go a piece of the value a step,
// the diff a bounded amount of work a step, so a new edit cancels it between steps. The vectors
// are made by scripts/bitsmixer/diff-oracle.py, with its own Myers.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"
#include "text/unicode.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <string>
#include <unordered_map>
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

uint64_t keyHash(const std::string& k) {
    uint64_t h = 0xcbf29ce484222325ull;
    for (unsigned char c : k) h = (h ^ c) * 0x100000001b3ull;
    h ^= h >> 33;
    h *= 0xff51afd7ed558ccdull;
    h ^= h >> 33;
    return h;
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

// One value's lines: line i is [starts[i], starts[i + 1]), and its key's number
struct Side {
    std::vector<uint64_t> starts{0};
    std::vector<uint32_t> ids;
    uint64_t scanned = 0; // bytes scanned for newlines
    size_t keyed = 0;     // lines given a number
    // The pieces of the value read last, for its own lines and for the lines other lines are
    // compared with: held between the op's steps, so a piece is read from its file once, not
    // once a step
    SpanPin pin, repPin;
    uint64_t lines() const { return starts.size() - 1; }
};

// A sub-problem of the divide and conquer: a[a0, a1) against b[b0, b1)
struct Range {
    int64_t a0, a1, b0, b1;
};

enum class Snake : uint8_t { Found, NoCommon, OverCap };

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
        uint64_t total = a.size() + b.size();
        if (phase_ == Phase::Scan) {
            uint64_t left = bytes;
            if (!scan(ctx, a, sides_[0], left) || !scan(ctx, b, sides_[1], left)) {
                ctx.progress.set(sides_[0].scanned + sides_[1].scanned, 2 * total);
                return false;
            }
            phase_ = Phase::Keys;
        }
        if (phase_ == Phase::Keys) {
            uint64_t left = bytes;
            if (!keys(ctx, a, 0, left) || !keys(ctx, b, 1, left)) return false;
            ctx.progress.set(2 * total, 2 * total);
            phase_ = Phase::Top;
            return false;
        }
        if (phase_ == Phase::Top) {
            top(ctx);
            phase_ = Phase::Split;
            return false;
        }
        if (phase_ == Phase::Split) {
            uint64_t work = 0;
            while (!stack_.empty()) {
                ctx.checkCancel();
                Range r = stack_.back();
                stack_.pop_back();
                work += split(ctx, r);
                if (work >= bytes) return false;
            }
            phase_ = Phase::Done;
        }
        finish(ctx);
        return true;
    }

private:
    enum class Phase : uint8_t { Start, Scan, Keys, Top, Split, Done };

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
        phase_ = Phase::Scan;
    }

    // ---- The lines: where each one starts --------------------------------------------------

    // Scans up to `left` bytes of `v` for newlines; true when the value is done
    bool scan(OpContext& ctx, const Value& v, Side& s, uint64_t& left) {
        const uint64_t size = v.size();
        const unsigned w = unit_.width;
        // Whole units only: a last, partial unit belongs to the last line
        const uint64_t end = size - size % w;
        while (s.scanned < end) {
            if (!left) return false;
            ctx.checkCancel();
            if (!s.pin.data() || s.scanned < s.pin.start() ||
                s.scanned >= s.pin.start() + s.pin.size())
                s.pin = v.span(s.scanned);
            const SpanPin& sp = s.pin;
            uint64_t spanEnd = std::min<uint64_t>(sp.start() + sp.size(), end);
            uint64_t stop = std::min<uint64_t>(spanEnd, s.scanned + std::max<uint64_t>(left, w));
            const uint8_t* base = sp.data() - sp.start();
            if (w == 1) {
                uint64_t at = s.scanned;
                while (at < stop) {
                    const void* nl = std::memchr(base + at, 0x0A, static_cast<size_t>(stop - at));
                    if (!nl) break;
                    at = static_cast<uint64_t>(static_cast<const uint8_t*>(nl) - base) + 1;
                    s.starts.push_back(at);
                }
                left -= std::min(left, stop - s.scanned);
                s.scanned = stop;
                continue;
            }
            // A unit inside the span is read in place; one cut by the span's end is copied
            uint64_t at = s.scanned;
            while (at < stop) {
                uint8_t tmp[4];
                const uint8_t* u = base + at;
                if (at + w > spanEnd) {
                    v.read(at, w, tmp);
                    u = tmp;
                }
                at += w;
                if (unit_.is(u, 0x0A)) s.starts.push_back(at);
            }
            left -= std::min(left, at - s.scanned);
            s.scanned = at;
        }
        if (s.starts.back() != size) s.starts.push_back(size);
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

    // Line `i` of a side as its key: its bytes, without the ending when that's ignored; with
    // white space or case ignored, its code points (4 bytes each), folded, white space dropped.
    // The bytes come from `pin`, the piece of the value the last line read was in: the lines are
    // read in order, so the value is read once a piece rather than once a line (a read of a
    // file's value is a call to the host)
    void lineKey(const Value& v, const Side& s, size_t i, std::string& key, SpanPin& pin) {
        uint64_t from = s.starts[i], to = s.starts[i + 1];
        key.resize(static_cast<size_t>(to - from));
        if (to > from) {
            if (!pin.data() || from < pin.start() || from >= pin.start() + pin.size())
                pin = v.span(from);
            if (to <= pin.start() + pin.size())
                std::memcpy(key.data(), pin.data() + (from - pin.start()),
                            static_cast<size_t>(to - from));
            else
                v.read(from, static_cast<size_t>(to - from),
                       reinterpret_cast<uint8_t*>(key.data()));
        }
        const unsigned w = unit_.width;
        if (ignoreEnds_ && key.size() % w == 0) {
            auto* p = reinterpret_cast<const uint8_t*>(key.data());
            if (key.size() >= w && unit_.is(p + key.size() - w, 0x0A)) key.resize(key.size() - w);
            if (key.size() >= w && unit_.is(p + key.size() - w, 0x0D)) key.resize(key.size() - w);
        }
        if (!ignoreSpace_ && !ignoreCase_) return;
        codePoints(reinterpret_cast<const uint8_t*>(key.data()), key.size(), cps_);
        key.clear();
        for (uint32_t cp : cps_) {
            bool real = cp <= 0x10FFFF;
            if (ignoreSpace_ && real && unicode::whiteSpace(cp)) continue;
            if (ignoreCase_ && real) cp = unicode::fold(cp);
            for (int k = 0; k < 4; ++k) key.push_back(static_cast<char>(cp >> (8 * k)));
        }
    }

    // Numbers the lines of side `which`, up to `left` bytes of them; true when done
    bool keys(OpContext& ctx, const Value& v, int which, uint64_t& left) {
        Side& s = sides_[which];
        s.ids.reserve(static_cast<size_t>(s.lines()));
        while (s.keyed < s.lines()) {
            if (!left) return false;
            if ((s.keyed & 1023) == 0) ctx.checkCancel();
            size_t i = s.keyed;
            uint64_t len = s.starts[i + 1] - s.starts[i];
            left -= std::min<uint64_t>(left, std::max<uint64_t>(len, 1));
            lineKey(v, s, i, key_, s.pin);
            uint64_t h = keyHash(key_);
            uint32_t id = UINT32_MAX;
            auto [lo, hi] = byHash_.equal_range(h);
            for (auto it = lo; it != hi && id == UINT32_MAX; ++it) {
                const auto& rep = reps_[it->second];
                const Value& rv = ctx.input(rep.first == 0 ? spec::inputs::a : spec::inputs::b);
                lineKey(rv, sides_[rep.first], rep.second, other_, sides_[rep.first].repPin);
                if (other_ == key_) id = it->second;
            }
            if (id == UINT32_MAX) {
                id = static_cast<uint32_t>(reps_.size());
                reps_.emplace_back(which, i);
                byHash_.emplace(h, id);
            }
            s.ids.push_back(id);
            ++s.keyed;
        }
        return true;
    }

    // ---- The diff ----------------------------------------------------------------------------

    // The middle snake of a[a0, a1) and b[b0, b1) (both non-empty, ends differing), searched to
    // d = cap: where the two halves of a shortest path meet, and that path's edits (`dist`)
    Snake middle(OpContext& ctx, const Range& r, int64_t cap, int64_t& sx, int64_t& sy,
                 int64_t& dist, uint64_t& work) {
        const uint32_t* A = sides_[0].ids.data() + r.a0;
        const uint32_t* B = sides_[1].ids.data() + r.b0;
        const int64_t N = r.a1 - r.a0, M = r.b1 - r.b0;
        const int64_t maxD = (N + M + 1) / 2;
        const int64_t D = std::min(maxD, cap + 1);
        const int64_t off = D + 1, len = 2 * D + 3;
        v1_.assign(static_cast<size_t>(len), -1);
        v2_.assign(static_cast<size_t>(len), -1);
        v1_[static_cast<size_t>(off + 1)] = 0;
        v2_[static_cast<size_t>(off + 1)] = 0;
        const int64_t delta = N - M;
        const bool front = (delta & 1) != 0;
        int64_t k1s = 0, k1e = 0, k2s = 0, k2e = 0;
        for (int64_t d = 0; d < D; ++d) {
            if ((d & 63) == 0) ctx.checkCancel();
            for (int64_t k1 = -d + k1s; k1 <= d - k1e; k1 += 2) {
                const int64_t o = off + k1;
                int64_t x1 = (k1 == -d || (k1 != d && v1_[o - 1] < v1_[o + 1])) ? v1_[o + 1]
                                                                                : v1_[o - 1] + 1;
                int64_t y1 = x1 - k1;
                while (x1 < N && y1 < M && A[x1] == B[y1]) ++x1, ++y1, ++work;
                ++work;
                v1_[o] = x1;
                if (x1 > N) {
                    k1e += 2;
                } else if (y1 > M) {
                    k1s += 2;
                } else if (front) {
                    const int64_t o2 = off + delta - k1;
                    if (o2 >= 0 && o2 < len && v2_[o2] != -1 && x1 >= N - v2_[o2]) {
                        sx = x1;
                        sy = y1;
                        dist = 2 * d - 1;
                        return Snake::Found;
                    }
                }
            }
            for (int64_t k2 = -d + k2s; k2 <= d - k2e; k2 += 2) {
                const int64_t o = off + k2;
                int64_t x2 = (k2 == -d || (k2 != d && v2_[o - 1] < v2_[o + 1])) ? v2_[o + 1]
                                                                                : v2_[o - 1] + 1;
                int64_t y2 = x2 - k2;
                while (x2 < N && y2 < M && A[N - x2 - 1] == B[M - y2 - 1]) ++x2, ++y2, ++work;
                ++work;
                v2_[o] = x2;
                if (x2 > N) {
                    k2e += 2;
                } else if (y2 > M) {
                    k2s += 2;
                } else if (!front) {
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
        }
        dist = N + M;
        return D < maxD ? Snake::OverCap : Snake::NoCommon;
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

    // The middle snake's search goes this far for a diff within the budget
    int64_t halfBudget() const { return static_cast<int64_t>((budget_ + 1) / 2); }

    // The whole: within the budget, the divide and conquer from its middle snake; past it, the
    // furthest point the budget reaches, and the divide and conquer up to there
    void top(OpContext& ctx) {
        Range r{0, static_cast<int64_t>(sides_[0].lines()), 0,
                static_cast<int64_t>(sides_[1].lines())};
        trim(r);
        if (r.a0 == r.a1 || r.b0 == r.b1) {
            if (static_cast<uint64_t>((r.a1 - r.a0) + (r.b1 - r.b0)) > budget_) {
                over(ctx, r);
                return;
            }
            edit(r);
            return;
        }
        int64_t sx = 0, sy = 0, dist = 0;
        uint64_t work = 0;
        // Found within half the budget is not yet within the budget: the path's own count says
        Snake s = middle(ctx, r, halfBudget(), sx, sy, dist, work);
        if (s == Snake::OverCap || static_cast<uint64_t>(dist) > budget_) {
            over(ctx, r);
            return;
        }
        if (s == Snake::NoCommon) {
            edit(r);
            return;
        }
        stack_.push_back({r.a0 + sx, r.a1, r.b0 + sy, r.b1});
        stack_.push_back({r.a0, r.a0 + sx, r.b0, r.b0 + sy});
    }

    // Past the budget: the greedy forward pass to d = budget, from the range's start; the point
    // furthest along (x + y largest) is where the diff stops. Points as far along tie when few
    // lines match (none: every diagonal is), and the one nearest the line from the start to the
    // range's end wins, so the stop takes from A and B in proportion to their lengths rather than
    // only adding B's lines
    void over(OpContext& ctx, const Range& r) {
        stopped_ = true;
        const uint32_t* A = sides_[0].ids.data() + r.a0;
        const uint32_t* B = sides_[1].ids.data() + r.b0;
        const int64_t N = r.a1 - r.a0, M = r.b1 - r.b0;
        const int64_t D = static_cast<int64_t>(budget_);
        const int64_t off = D + 1;
        std::vector<int64_t> v(static_cast<size_t>(2 * D + 3), -1);
        int64_t bestX = 0, bestY = 0;
        // How far a point is off the line from (0, 0) to (N, M), scaled by N + M: |x·M − y·N|, in
        // doubles (the products can pass 64 bits)
        auto offLine = [&](int64_t x, int64_t y) {
            return std::fabs(static_cast<double>(x) * static_cast<double>(M) -
                             static_cast<double>(y) * static_cast<double>(N));
        };
        for (int64_t d = 0; d <= D; ++d) {
            if ((d & 63) == 0) ctx.checkCancel();
            int64_t reachX = -1, reachY = -1;
            for (int64_t k = -d; k <= d; k += 2) {
                if (k < -M || k > N) continue;
                int64_t x = -1;
                if (d == 0) {
                    x = 0;
                } else {
                    // Down from diagonal k + 1 (a line of b added), or right from k - 1 (a line
                    // of a removed), whichever reaches further and stays inside the grid
                    int64_t down = v[static_cast<size_t>(off + k + 1)];
                    int64_t right = v[static_cast<size_t>(off + k - 1)];
                    if (down >= 0 && down - k <= M) x = down;
                    if (right >= 0 && right + 1 <= N && right + 1 > x) x = right + 1;
                }
                if (x < 0) continue;
                int64_t y = x - k;
                while (x < N && y < M && A[x] == B[y]) ++x, ++y;
                v[static_cast<size_t>(off + k)] = x;
                if (x + y > reachX + reachY ||
                    (x + y == reachX + reachY && offLine(x, y) < offLine(reachX, reachY)))
                    reachX = x, reachY = y;
            }
            if (reachX >= 0) bestX = reachX, bestY = reachY;
        }
        stopA_ = static_cast<uint64_t>(r.a0 + bestX);
        stopB_ = static_cast<uint64_t>(r.b0 + bestY);
        stack_.push_back({r.a0, r.a0 + bestX, r.b0, r.b0 + bestY});
    }

    // One range of the divide and conquer: its edits, or its two halves on the stack; the work
    // it took
    uint64_t split(OpContext& ctx, Range r) {
        trim(r);
        if (r.a0 == r.a1 || r.b0 == r.b1) {
            edit(r);
            return 1;
        }
        int64_t sx = 0, sy = 0, dist = 0;
        uint64_t work = 0;
        // Any part of a diff within the budget is within it too: its search stops by then
        Snake s = middle(ctx, r, halfBudget(), sx, sy, dist, work);
        if (s != Snake::Found) {
            edit(r);
            return work;
        }
        stack_.push_back({r.a0 + sx, r.a1, r.b0 + sy, r.b1});
        stack_.push_back({r.a0, r.a0 + sx, r.b0, r.b0 + sy});
        return work;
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
    Side sides_[2];
    // Each key's number: by its hash, the first line that had it (side, line)
    std::unordered_multimap<uint64_t, uint32_t> byHash_;
    std::vector<std::pair<int, size_t>> reps_;
    std::string key_, other_;
    std::vector<uint32_t> cps_;
    std::vector<int64_t> v1_, v2_;
    std::vector<Range> stack_;
    std::vector<Hunk> hunks_;
    uint64_t removed_ = 0, added_ = 0;
    bool stopped_ = false;
    uint64_t stopA_ = 0, stopB_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_diff_lines, DiffLines)

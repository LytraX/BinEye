// A Diff monitor's Patch (internal: the page adds it for every Diff): the line diff's hunks as a
// unified diff, as POSIX's `diff -u` writes one: `--- A`, `+++ B`, each group of changes under
// `@@ -a,n +b,n @@` with 3 lines of context, and `\ No newline at end of file` after a last line
// without a line break. Applied to A it gives B, when the line diff ignored nothing that differs.
//
// The line diff keeps lines equal that a patch can't: it skips a BOM, and with line endings ignored
// it pairs a last line without a line break with one that has it. A patch writes A's line of a pair
// as context, so such a pair is taken into the hunks (removed and added) first. The hunks as the
// patch has them are an output too, for what reads the pairs the patch keeps.
//
// No hunk is no patch: the text is empty, also when only a BOM differs, as the Diff says *same*.
// Half a patch would apply and be wrong, so a diff its budget stopped gives none, with where it
// stopped; neither does a Diff that compares bytes (no hunks wired, or a gate wired and false).
//
// The text is UTF-8. A side in UTF-8 is written as its own bytes, a BOM and invalid bytes
// included, so the patch applies to them; a side in another encoding is decoded line by line, as
// the line diff reads it, each error a U+FFFD, its BOM left out.
//
// In steps (ENGINE.md, "Slices"): each side is read once, front to back, up to its last line in the
// patch, and a line is written as it's read, however long. Memory: the hunks, 32 bytes each, at
// most one for each changed line of the line diff's budget.
#include "bm_ops_gen.h"
#include "core/op_memory.h"
#include "engine/op.h"
#include "text/codec.h"
#include "text/encodings.h"

#include <algorithm>
#include <cstring>
#include <optional>
#include <string>
#include <string_view>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_diff_patch;

constexpr uint64_t kContext = 3;
constexpr size_t kHunkSize = 32;
constexpr size_t kSummarySize = 64;

struct Hunk {
    uint64_t a = 0, an = 0, b = 0, bn = 0;
    uint64_t endA() const { return a + an; }
    uint64_t endB() const { return b + bn; }
    // Takes in what `h` covers too
    void cover(const Hunk& h) {
        an = std::max(endA(), h.endA()) - a;
        bn = std::max(endB(), h.endB()) - b;
    }
};

uint64_t u64At(const uint8_t* p) {
    uint64_t v = 0;
    for (int i = 7; i >= 0; --i) v = (v << 8) | p[i];
    return v;
}

void putU64(SinkWriter& w, uint64_t v) {
    for (int i = 0; i < 8; ++i) w.put(static_cast<uint8_t>(v >> (8 * i)));
}

void putText(SinkWriter& w, std::string_view s) {
    w.write(reinterpret_cast<const uint8_t*>(s.data()), s.size());
}

// What the line diff left out of a side: nothing, its BOM, or the whole side, a BOM alone
enum class Skipped : uint8_t { None, Bom, Alone };

// A side read front to back, its lines counted as they pass
struct Side {
    const Value* value = nullptr;
    // Its encoding's code unit: the width, and where LF's byte is in it
    unsigned width = 1, at = 0;
    // Not UTF-8: written as decoded
    const text::Encoding* decode = nullptr;
    std::optional<text::Decoder> decoder;
    Skipped skipped = Skipped::None;
    uint64_t pos = 0;
    uint64_t line = 0;
    bool open = false; // inside `line`
    SpanPin pin;

    bool isLf(const uint8_t* p) const {
        for (unsigned i = 0; i < width; ++i)
            if (p[i] != (i == at ? 0x0A : 0)) return false;
        return true;
    }
};

struct Written {
    SinkWriter* w;
    void codePoint(uint32_t cp) {
        uint8_t b[4];
        w->write(b, text::utf8Of(cp, b));
    }
    void invalid(const uint8_t*, size_t, uint64_t) { codePoint(0xFFFD); }
};

class DiffPatch : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!started_) start(ctx);
        SinkWriter w(ctx.out(spec::outputs::out));
        const bool done = write(ctx, w, bytes);
        w.flush();
        ctx.progress.set(done ? 1 : sides_[0].pos + sides_[1].pos,
                         done ? 1 : sides_[0].value->size() + sides_[1].value->size());
        return done;
    }

private:
    // ---- What the line diff found, and the hunks the patch has ----------------------------------

    void start(OpContext& ctx) {
        started_ = true;
        const Value& hunks = ctx.input(spec::inputs::hunks);
        const Value& summary = ctx.input(spec::inputs::summary);
        bool compared = hunks.present() && summary.present();
        for (size_t gate : {spec::inputs::textA, spec::inputs::textB}) {
            const Value& g = ctx.input(gate);
            uint8_t on = 0;
            if (g.present() && g.size()) g.read(0, 1, &on);
            if (g.present() && !on) compared = false;
        }
        uint8_t facts[kSummarySize] = {};
        if (!compared || summary.size() < kSummarySize) throw InputError(spec::errors::bytes, {});
        summary.read(0, kSummarySize, facts);
        lines_[0] = u64At(facts);
        lines_[1] = u64At(facts + 8);
        if (u64At(facts + 40))
            throw InputError(spec::errors::stopped, {{"a", std::to_string(u64At(facts + 48) + 1)},
                                                     {"b", std::to_string(u64At(facts + 56) + 1)}});
        readHunks(ctx, hunks);
        const auto p = spec::readParams(ctx.params);
        names_[0] = oneLine(p.nameA);
        names_[1] = oneLine(p.nameB);
        open(sides_[0], ctx.input(spec::inputs::a), p.encodingA, lines_[0]);
        open(sides_[1], ctx.input(spec::inputs::b), p.encodingB, lines_[1]);
        if (!hunks_.empty()) {
            matchBoms();
            matchEnds();
        }
        SinkWriter w(ctx.out(spec::outputs::patchHunks));
        for (const Hunk& h : hunks_)
            for (uint64_t v : {h.a, h.an, h.b, h.bn}) putU64(w, v);
        w.flush();
    }

    // The hunks in order and inside the sides' lines; what isn't, no line diff wrote
    void readHunks(OpContext& ctx, const Value& v) {
        const uint64_t count = v.size() / kHunkSize;
        hunks_.reserve(static_cast<size_t>(count) + 2);
        uint64_t endA = 0, endB = 0;
        for (uint64_t i = 0; i < count; ++i) {
            if ((i & 4095) == 0) ctx.checkCancel();
            uint8_t raw[kHunkSize];
            v.read(i * kHunkSize, kHunkSize, raw);
            const Hunk h{u64At(raw), u64At(raw + 8), u64At(raw + 16), u64At(raw + 24)};
            if (h.a < endA || h.a > lines_[0] || h.an > lines_[0] - h.a) return;
            if (h.b < endB || h.b > lines_[1] || h.bn > lines_[1] - h.b) return;
            if (h.a - endA != h.b - endB) return;
            hunks_.push_back(h);
            endA = h.endA();
            endB = h.endB();
        }
    }

    // A name with a line break would end the patch's line
    static std::string oneLine(std::string name) {
        for (char& c : name)
            if (c == '\n' || c == '\r') c = ' ';
        return name;
    }

    static void open(Side& s, const Value& v, const std::string& encoding, uint64_t& lines) {
        s.value = &v;
        const text::Encoding* e = encoding.empty() ? nullptr : text::findEncoding(encoding);
        if (!e) return;
        uint8_t head[4] = {};
        const size_t n = static_cast<size_t>(std::min<uint64_t>(v.size(), 4));
        if (n) v.read(0, n, head);
        const auto starts = [&](std::string_view bom) {
            return n >= bom.size() && std::memcmp(head, bom.data(), bom.size()) == 0;
        };
        using namespace std::string_view_literals;
        std::string_view bom;
        switch (e->kind) {
        case text::Kind::Utf8:
            // Its BOM is part of its first line in the patch; a BOM alone is a line the line diff
            // never saw
            if (starts("\xEF\xBB\xBF"sv)) s.skipped = v.size() == 3 ? Skipped::Alone : Skipped::Bom;
            if (s.skipped == Skipped::Alone) lines = 1;
            return;
        case text::Kind::Utf16le:
            s.width = 2;
            bom = "\xFF\xFE"sv;
            break;
        case text::Kind::Utf16be:
            s.width = 2;
            s.at = 1;
            bom = "\xFE\xFF"sv;
            break;
        case text::Kind::Utf32le:
            s.width = 4;
            bom = "\xFF\xFE\0\0"sv;
            break;
        case text::Kind::Utf32be:
            s.width = 4;
            s.at = 3;
            bom = "\0\0\xFE\xFF"sv;
            break;
        default:
            break;
        }
        s.decode = e;
        if (!bom.empty() && starts(bom)) s.pos = bom.size();
    }

    // A BOM is part of its side's first line, so that line is context only beside a first line
    // with a BOM too
    void matchBoms() {
        const Skipped a = sides_[0].skipped, b = sides_[1].skipped;
        if (a == Skipped::Alone || b == Skipped::Alone) {
            hunks_.assign(1, Hunk{0, lines_[0], 0, lines_[1]});
            return;
        }
        // The first pair of lines kept equal: past the first hunk, when that one opens both sides
        const Hunk& first = hunks_.front();
        const bool atStart = first.a == 0 && first.b == 0;
        const uint64_t pairA = atStart ? first.an : 0, pairB = atStart ? first.bn : 0;
        if (pairA >= lines_[0] || pairB >= lines_[1]) return;
        const bool bomA = pairA == 0 && a == Skipped::Bom, bomB = pairB == 0 && b == Skipped::Bom;
        if (bomA != bomB) takePair(pairA, pairB);
    }

    // Whether a side's last line has no line break
    static bool unbroken(const Side& s, uint64_t lines) {
        const uint64_t size = s.value->size();
        if (!lines || size < s.width || size % s.width) return lines != 0;
        uint8_t last[4];
        s.value->read(size - s.width, s.width, last);
        return !s.isLf(last);
    }

    // A last line without a line break is context only beside another
    void matchEnds() {
        const bool cut[2] = {unbroken(sides_[0], lines_[0]), unbroken(sides_[1], lines_[1])};
        if (!lines_[0] || !lines_[1]) return;
        const uint64_t lastA = lines_[0] - 1, lastB = lines_[1] - 1;
        if (cut[0]) {
            const std::optional<uint64_t> b = partnerOf(true, lastA);
            if (b && !(*b == lastB && cut[1])) takePair(lastA, *b);
        }
        if (cut[1]) {
            const std::optional<uint64_t> a = partnerOf(false, lastB);
            if (a && !(*a == lastA && cut[0])) takePair(*a, lastB);
        }
    }

    // The line of the other side kept equal with line `n` of A (or of B); none: it's in a hunk
    std::optional<uint64_t> partnerOf(bool ofA, uint64_t n) const {
        uint64_t end = 0, otherEnd = 0;
        for (const Hunk& h : hunks_) {
            const uint64_t start = ofA ? h.a : h.b;
            if (n < start) break;
            end = ofA ? h.endA() : h.endB();
            otherEnd = ofA ? h.endB() : h.endA();
            if (n < end) return std::nullopt;
        }
        return otherEnd + (n - end);
    }

    // The lines `a` and `b`, kept equal, taken into the hunks, joined to those they touch
    void takePair(uint64_t a, uint64_t b) {
        size_t i = 0;
        while (i < hunks_.size() && hunks_[i].endA() <= a && hunks_[i].endB() <= b) ++i;
        hunks_.insert(hunks_.begin() + static_cast<std::ptrdiff_t>(i), Hunk{a, 1, b, 1});
        const auto touch = [&](size_t k) {
            return hunks_[k].endA() == hunks_[k + 1].a && hunks_[k].endB() == hunks_[k + 1].b;
        };
        const auto join = [&](size_t k) {
            hunks_[k].cover(hunks_[k + 1]);
            hunks_.erase(hunks_.begin() + static_cast<std::ptrdiff_t>(k) + 1);
        };
        if (i + 1 < hunks_.size() && touch(i)) join(i);
        if (i > 0 && touch(i - 1)) join(i - 1);
    }

    // ---- The text -------------------------------------------------------------------------------

    enum class Stage : uint8_t { Names, Group, Skip, Context, Removed, SkipB, Added, Trail, Done };

    // The patch from where it was, until it's whole (true) or about `left` bytes were read
    bool write(OpContext& ctx, SinkWriter& w, uint64_t left) {
        Side& a = sides_[0];
        Side& b = sides_[1];
        for (;;) {
            switch (stage_) {
            case Stage::Names:
                if (hunks_.empty()) return true;
                putText(w, "--- " + names_[0] + "\n+++ " + names_[1] + "\n");
                stage_ = Stage::Group;
                break;
            case Stage::Group:
                if (at_ == hunks_.size()) {
                    stage_ = Stage::Done;
                    break;
                }
                beginGroup(w);
                stage_ = Stage::Skip;
                break;
            case Stage::Skip:
                if (!pass(ctx, a, fromA_, 0, w, left)) return false;
                stage_ = Stage::Context;
                break;
            case Stage::Context:
                if (!pass(ctx, a, hunks_[at_].a, ' ', w, left)) return false;
                stage_ = Stage::Removed;
                break;
            case Stage::Removed:
                if (!pass(ctx, a, hunks_[at_].endA(), '-', w, left)) return false;
                stage_ = Stage::SkipB;
                break;
            case Stage::SkipB:
                if (!pass(ctx, b, hunks_[at_].b, 0, w, left)) return false;
                stage_ = Stage::Added;
                break;
            case Stage::Added:
                if (!pass(ctx, b, hunks_[at_].endB(), '+', w, left)) return false;
                ++at_;
                stage_ = at_ < groupEnd_ ? Stage::Context : Stage::Trail;
                break;
            case Stage::Trail:
                if (!pass(ctx, a, toA_, ' ', w, left)) return false;
                stage_ = Stage::Group;
                break;
            case Stage::Done:
                return true;
            }
        }
    }

    // The next hunks that share their context, and their line of numbers
    void beginGroup(SinkWriter& w) {
        groupEnd_ = at_ + 1;
        while (groupEnd_ < hunks_.size() &&
               hunks_[groupEnd_].a - hunks_[groupEnd_ - 1].endA() <= 2 * kContext)
            ++groupEnd_;
        const Hunk& first = hunks_[at_];
        const Hunk& last = hunks_[groupEnd_ - 1];
        const uint64_t lead = std::min(kContext, first.a);
        fromA_ = first.a - lead;
        toA_ = std::min(lines_[0], last.endA() + kContext);
        // Equal lines before the first hunk are as many in B
        const uint64_t fromB = first.b - lead;
        const uint64_t toB = last.endB() + (toA_ - last.endA());
        putText(w,
                "@@ -" + range(fromA_, toA_ - fromA_) + " +" + range(fromB, toB - fromB) + " @@\n");
    }

    // Lines as `diff -u` numbers them: from 1, a count of 1 left out; no line names the one before
    static std::string range(uint64_t start, uint64_t count) {
        if (count == 1) return std::to_string(start + 1);
        return std::to_string(count ? start + 1 : start) + "," + std::to_string(count);
    }

    // Reads a side up to its line `to`, each line written after `prefix` (0: passed over); false
    // when `left` ran out first
    bool pass(OpContext& ctx, Side& s, uint64_t to, char prefix, SinkWriter& w, uint64_t& left) {
        const uint64_t size = s.value->size();
        while (s.line < to) {
            if (s.pos >= size) {
                if (!s.open) return true;
                endLine(s, prefix, w);
                if (prefix) putText(w, "\n\\ No newline at end of file\n");
                continue;
            }
            if (!left) return false;
            ctx.checkCancel();
            if (!s.pin.data() || s.pos < s.pin.start() || s.pos >= s.pin.start() + s.pin.size())
                s.pin = s.value->span(s.pos);
            const uint8_t* p = s.pin.data() + (s.pos - s.pin.start());
            uint64_t n = s.pin.start() + s.pin.size() - s.pos;
            uint8_t unit[4];
            if (n < s.width) {
                // A unit the piece's end cuts, or the value's
                n = std::min<uint64_t>(s.width, size - s.pos);
                s.value->read(s.pos, static_cast<size_t>(n), unit);
                p = unit;
            } else {
                n = std::min(n, std::max<uint64_t>(left, s.width));
                n -= n % s.width;
            }
            const uint64_t taken = lineIn(s, p, n);
            const bool ends = taken != 0;
            const size_t length = static_cast<size_t>(ends ? taken : n);
            if (prefix) {
                if (!s.open) {
                    w.put(static_cast<uint8_t>(prefix));
                    if (s.decode) s.decoder.emplace(*s.decode);
                }
                if (s.decode) {
                    Written out{&w};
                    s.decoder->push(p, length, out);
                } else {
                    w.write(p, length);
                }
            }
            s.open = true;
            s.pos += length;
            left -= std::min<uint64_t>(left, length);
            if (ends) endLine(s, prefix, w);
        }
        return true;
    }

    // The bytes up to and with the first LF of p[0, n); 0: none in it
    static uint64_t lineIn(const Side& s, const uint8_t* p, uint64_t n) {
        if (s.width == 1) {
            const void* lf = std::memchr(p, 0x0A, static_cast<size_t>(n));
            return lf ? static_cast<uint64_t>(static_cast<const uint8_t*>(lf) - p) + 1 : 0;
        }
        for (uint64_t i = 0; i + s.width <= n; i += s.width)
            if (s.isLf(p + i)) return i + s.width;
        return 0;
    }

    static void endLine(Side& s, char prefix, SinkWriter& w) {
        if (prefix && s.decoder) {
            Written out{&w};
            s.decoder->end(out);
        }
        s.decoder.reset();
        s.open = false;
        ++s.line;
    }

    bool started_ = false;
    Side sides_[2];
    uint64_t lines_[2] = {};
    std::string names_[2];
    OpVector<Hunk> hunks_;
    Stage stage_ = Stage::Names;
    // The hunk being written, the end of its group, and the group's lines of A
    size_t at_ = 0, groupEnd_ = 0;
    uint64_t fromA_ = 0, toA_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_diff_patch, DiffPatch)

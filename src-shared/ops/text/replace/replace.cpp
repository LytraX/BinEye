// Replace (task 132; ENGINE.md, "The text ops"): a text's matches of Find, as written, replaced by
// another; all of them, left to right and not overlapping, or the first. Ignore case compares code
// points by Unicode's simple case folding (CaseFolding.txt's C and S rows): one code point to one,
// so a match has as many code points as Find. A byte that isn't UTF-8 matches only itself. The
// vectors are made by scripts/bitsmixer/text-oracle.py (Python's str.replace, and a casefolded
// search of its own for Ignore case).
//
// Knuth-Morris-Pratt over code points, so the time is linear whatever Find is. A whole op in steps,
// about `bytes` of the input a step; the text between matches is copied as it is.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/unicode.h"

#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_replace_literal;

// A byte that isn't UTF-8, kept apart from every code point
constexpr uint32_t kBadByte = 0x110000;

class Replace : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (!reader_) start(ctx, in);
        uint64_t stop = bytes == UINT64_MAX ? UINT64_MAX : reader_->position() + bytes;
        unicode::Decoded d;
        uint64_t at = 0;
        size_t m = find_.size();
        while (!done_ && reader_->position() < stop) {
            if (!reader_->next(d, at)) {
                done_ = true;
                break;
            }
            uint32_t c = key(d);
            starts_[i_ % m] = at;
            ++i_;
            while (j_ > 0 && find_[j_] != c) j_ = fail_[j_ - 1];
            if (find_[j_] == c) ++j_;
            if (j_ < m) continue;
            // A match: the code points [i - m, i), the first of them at starts_[(i - m) % m]
            uint64_t b = starts_[(i_ - m) % m];
            unicode::copyRange(in, copied_, b, out);
            out.write(reinterpret_cast<const uint8_t*>(with_.data()), with_.size());
            copied_ = reader_->position();
            j_ = 0;
            if (first_) done_ = true;
        }
        if (done_) {
            unicode::copyRange(in, copied_, in.size(), out);
            return true;
        }
        // What can't be part of a match any more goes out now
        uint64_t safe = j_ ? starts_[(i_ - j_) % m] : reader_->position();
        unicode::copyRange(in, copied_, safe, out);
        copied_ = safe;
        ctx.checkCancel();
        return false;
    }

private:
    void start(OpContext& ctx, const Value& in) {
        auto p = spec::readParams(ctx.params);
        if (p.find.empty()) throw InputError(spec::errors::findEmpty);
        fold_ = p.ignoreCase;
        first_ = p.which == spec::Which::first;
        with_ = p.with;
        std::vector<bool> bad;
        std::vector<uint32_t> cps = unicode::codePoints(p.find, &bad);
        for (size_t i = 0; i < cps.size(); ++i) {
            unicode::Decoded d;
            d.cp = cps[i];
            d.valid = !bad[i];
            find_.push_back(key(d));
        }
        // The failure function: the longest proper prefix of find_[0..k] that's also its suffix
        fail_.assign(find_.size(), 0);
        for (size_t k = 1, j = 0; k < find_.size(); ++k) {
            while (j > 0 && find_[k] != find_[j]) j = fail_[j - 1];
            if (find_[k] == find_[j]) ++j;
            fail_[k] = j;
        }
        starts_.assign(find_.size(), 0);
        reader_ = std::make_unique<unicode::Reader>(in);
    }

    uint32_t key(const unicode::Decoded& d) const {
        if (!d.valid) return kBadByte + d.cp;
        return fold_ ? unicode::fold(d.cp) : d.cp;
    }

    bool fold_ = false, first_ = false, done_ = false;
    std::string with_;
    std::vector<uint32_t> find_;
    std::vector<size_t> fail_;
    std::vector<uint64_t> starts_; // the last m code points' offsets, a ring
    std::unique_ptr<unicode::Reader> reader_;
    size_t j_ = 0;
    uint64_t i_ = 0, copied_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_replace_literal, Replace)

// Contains text (task 133; ENGINE.md, "Contains text"): whether a text contains Find, as written,
// anywhere, at its start or at its end; a bool. The plain-text partner of Matches regex, for
// Filter. Ignore case compares code points by Unicode's simple case folding, as Replace does
// (CaseFolding.txt's C and S rows: one code point to one). A byte that isn't UTF-8 matches only
// itself. The vectors are made by scripts/bitsmixer/text-oracle.py (Python's `in`, startswith and
// endswith, and its own folded search for Ignore case).
//
// Anywhere: Knuth-Morris-Pratt over code points, linear whatever Find is, ending at the first
// match. At the start: Find's code points from the front. At the end: from the back (UTF-8 read
// backwards). A whole op in steps, about `bytes` of the input a step; it never reads the input
// whole.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/unicode.h"

#include <memory>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_test_contains;

// A byte that isn't UTF-8, kept apart from every code point
constexpr uint32_t kBadByte = 0x110000;

class Contains : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        if (!reader_) start(ctx, in);
        bool done = false, hit = false;
        switch (where_) {
        case spec::Where::anywhere:
            done = anywhere(bytes, hit);
            break;
        case spec::Where::start:
            done = atStart(bytes, hit);
            break;
        case spec::Where::end:
            done = atEnd(in, bytes, hit);
            break;
        }
        if (!done) {
            ctx.checkCancel();
            return false;
        }
        ctx.out(spec::outputs::out).put(hit ? 1 : 0);
        return true;
    }

private:
    void start(OpContext& ctx, const Value& in) {
        auto p = spec::readParams(ctx.params);
        if (p.find.empty()) throw InputError(spec::errors::findEmpty);
        fold_ = p.ignoreCase;
        where_ = p.where;
        std::vector<bool> bad;
        std::vector<uint32_t> cps = unicode::codePoints(p.find, &bad);
        for (size_t i = 0; i < cps.size(); ++i) {
            unicode::Decoded d;
            d.cp = cps[i];
            d.valid = !bad[i];
            find_.push_back(key(d));
        }
        fail_.assign(find_.size(), 0);
        for (size_t k = 1, j = 0; k < find_.size(); ++k) {
            while (j > 0 && find_[k] != find_[j]) j = fail_[j - 1];
            if (find_[k] == find_[j]) ++j;
            fail_[k] = j;
        }
        reader_ = std::make_unique<unicode::Reader>(in);
        end_ = in.size();
    }

    uint32_t key(const unicode::Decoded& d) const {
        if (!d.valid) return kBadByte + d.cp;
        return fold_ ? unicode::fold(d.cp) : d.cp;
    }

    uint64_t stopAt(uint64_t bytes) const {
        return bytes == UINT64_MAX ? UINT64_MAX : reader_->position() + bytes;
    }

    bool anywhere(uint64_t bytes, bool& hit) {
        uint64_t stop = stopAt(bytes);
        unicode::Decoded d;
        uint64_t at = 0;
        while (reader_->position() < stop) {
            if (!reader_->next(d, at)) return true;
            uint32_t c = key(d);
            while (j_ > 0 && find_[j_] != c) j_ = fail_[j_ - 1];
            if (find_[j_] == c) ++j_;
            if (j_ == find_.size()) {
                hit = true;
                return true;
            }
        }
        return false;
    }

    bool atStart(uint64_t bytes, bool& hit) {
        uint64_t stop = stopAt(bytes);
        unicode::Decoded d;
        uint64_t at = 0;
        while (reader_->position() < stop) {
            if (j_ == find_.size()) {
                hit = true;
                return true;
            }
            if (!reader_->next(d, at) || key(d) != find_[j_]) return true;
            ++j_;
        }
        if (j_ == find_.size()) {
            hit = true;
            return true;
        }
        return false;
    }

    bool atEnd(const Value& in, uint64_t bytes, bool& hit) {
        uint64_t budget = bytes;
        while (budget > 0) {
            if (j_ == find_.size()) {
                hit = true;
                return true;
            }
            if (end_ == 0) return true;
            uint64_t from = 0;
            unicode::Decoded d = unicode::before(in, end_, from);
            if (key(d) != find_[find_.size() - 1 - j_]) return true;
            uint64_t used = end_ - from;
            end_ = from;
            ++j_;
            budget = budget > used ? budget - used : 0;
        }
        if (j_ == find_.size()) {
            hit = true;
            return true;
        }
        return false;
    }

    bool fold_ = false;
    spec::Where where_ = spec::Where::anywhere;
    std::vector<uint32_t> find_;
    std::vector<size_t> fail_;
    std::unique_ptr<unicode::Reader> reader_;
    size_t j_ = 0;
    uint64_t end_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_test_contains, Contains)

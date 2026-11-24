// Pad text (task 132; ENGINE.md, "The text ops"): a text to a length in code points, the fill at
// its start or its end, repeated and cut at the length. A text already at the length or past it is
// unchanged, never cut. A byte that isn't UTF-8 counts as one character. The vectors are made by
// scripts/bitsmixer/text-oracle.py (Python's str.rjust and str.ljust for a fill of one character,
// the repeat-and-cut rule for longer ones).
//
// The text itself is shared, beside the fill, when it's large (unicode::emitRange). A whole op in
// steps: the count takes about `bytes` a step.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/unicode.h"

#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_pad_pad;

class PadText : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        if (!reader_) {
            p_ = spec::readParams(ctx.params);
            if (p_.fill.empty()) throw InputError(spec::errors::fillEmpty);
            reader_ = std::make_unique<unicode::Reader>(in);
        }
        // Count the text's characters, up to the length (past it, nothing is added)
        auto want = static_cast<uint64_t>(p_.length);
        uint64_t stop = bytes == UINT64_MAX ? UINT64_MAX : reader_->position() + bytes;
        unicode::Decoded d;
        uint64_t at = 0;
        while (count_ < want && reader_->position() < stop && reader_->next(d, at)) ++count_;
        if (count_ < want && reader_->position() < reader_->size()) {
            ctx.checkCancel();
            return false;
        }
        ChunkSink& out = ctx.out(spec::outputs::out);
        uint64_t add = count_ < want ? want - count_ : 0;
        if (add && p_.side == spec::Side::end) unicode::emitRange(in, 0, in.size(), out);
        if (add) fill(out, add);
        if (!add || p_.side == spec::Side::start) unicode::emitRange(in, 0, in.size(), out);
        return true;
    }

private:
    // `n` characters of the fill, repeated and cut there
    void fill(ChunkSink& out, uint64_t n) {
        std::vector<bool> bad;
        std::vector<uint32_t> cps = unicode::codePoints(p_.fill, &bad);
        // The fill's characters as bytes (a byte that isn't UTF-8 as itself)
        std::vector<std::string> chars;
        for (size_t i = 0; i < cps.size(); ++i) {
            std::string c;
            if (bad[i])
                c.push_back(static_cast<char>(cps[i]));
            else
                unicode::append(c, cps[i]);
            chars.push_back(std::move(c));
        }
        // A whole run of the fill at a time
        std::string run;
        for (auto& c : chars) run += c;
        uint64_t whole = n / cps.size();
        SinkWriter w(out);
        for (uint64_t k = 0; k < whole; ++k) {
            w.write(reinterpret_cast<const uint8_t*>(run.data()), run.size());
            if ((k & 0xFFFF) == 0xFFFF) w.flush();
        }
        for (uint64_t k = 0; k < n % cps.size(); ++k)
            w.write(reinterpret_cast<const uint8_t*>(chars[k].data()), chars[k].size());
        w.flush();
    }

    spec::Params p_;
    std::unique_ptr<unicode::Reader> reader_;
    uint64_t count_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_pad_pad, PadText)

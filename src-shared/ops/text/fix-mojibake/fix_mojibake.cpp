// Fix mojibake (task 135; ENGINE.md, "Fix mojibake"): text that was bytes in one encoding read with
// another, read back (text/mojibake.h: the steps, the badness, the words). Two outputs: the text,
// fixed or as it was, and what was fixed in words.
//
// - Wrong encoding: Auto (its list) or one chosen; Right encoding: UTF-8 or one chosen.
// - A step fixes every stretch that comes back cleanly and leaves the others as they were (fix 1).
// - A text that isn't valid UTF-8 (it can't come from a `text` port, but a fuzzer sends anything)
//   is read as WHATWG's UTF-8 decode reads it, U+FFFD per error unit.
// A whole op that runs in steps (fix 1; ENGINE.md, "Slices"): on the web one thread does
// everything and a cancel gets in only between steps, so each step does about its budget of work:
// a part of the input read, a part of the fix (text/mojibake.h's Fixer), a part of the output
// written. Before, the whole ran in one slice, and a cancel of a long one passed the page's 1 s
// deadline, which terminates the worker. At most 256 MiB (maxInput).
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/codec.h"
#include "text/mojibake.h"

#include <algorithm>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_encoding_fix_mojibake;

struct Collect {
    std::vector<uint32_t>* out;
    void codePoint(uint32_t cp) { out->push_back(cp); }
    void invalid(const uint8_t*, size_t, uint64_t) { out->push_back(0xFFFD); }
};

class FixMojibake : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, static_cast<uint64_t>(-1))) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        size_t budget = static_cast<size_t>(std::clamp<uint64_t>(bytes, 1u << 16, 1u << 30));
        const Value& in = ctx.input(spec::inputs::in);
        switch (phase_) {
        case Phase::Read: {
            // The text's code points, a part a step
            if (!decoder_) {
                params_ = spec::readParams(ctx.params);
                decoder_.emplace(*text::findEncoding("utf-8"));
                cps_.reserve(static_cast<size_t>(in.size()));
            }
            Collect c{&cps_};
            std::vector<uint8_t> buf;
            uint64_t stop = std::min<uint64_t>(in.size(), at_ + budget);
            while (at_ < stop) {
                size_t n = static_cast<size_t>(std::min<uint64_t>(1u << 20, stop - at_));
                buf.resize(n);
                in.read(at_, n, buf.data());
                decoder_->push(buf.data(), n, c);
                at_ += n;
            }
            if (at_ < in.size()) return false;
            decoder_->end(c);
            std::vector<const text::Encoding*> wrong;
            if (params_->wrong != "auto") wrong.push_back(text::findEncoding(params_->wrong));
            right_ = text::findEncoding(params_->right);
            fixer_ =
                std::make_unique<text::mojibake::Fixer>(std::move(cps_), std::move(wrong), *right_);
            cps_ = {};
            phase_ = Phase::Fix;
            return false;
        }
        case Phase::Fix: {
            // A text's characters cost about their UTF-8 bytes: the budget in characters
            if (!fixer_->run(budget, [&] { ctx.checkCancel(); })) return false;
            fixed_ = fixer_->take();
            fixer_.reset();
            at_ = 0;
            phase_ = Phase::Write;
            return false;
        }
        case Phase::Write: {
            ChunkSink& out = ctx.out(spec::outputs::out);
            if (fixed_.steps.empty()) {
                // Nothing fixed: the text as it came
                std::vector<uint8_t> buf;
                uint64_t stop = std::min<uint64_t>(in.size(), at_ + budget);
                while (at_ < stop) {
                    size_t n = static_cast<size_t>(std::min<uint64_t>(1u << 20, stop - at_));
                    buf.resize(n);
                    in.read(at_, n, buf.data());
                    out.write(buf.data(), n);
                    at_ += n;
                }
                if (at_ < in.size()) return false;
            } else {
                SinkWriter w(out);
                uint8_t b[4];
                size_t stop =
                    std::min(fixed_.cps.size(), static_cast<size_t>(at_) + budget / 4 + 1);
                for (size_t i = static_cast<size_t>(at_); i < stop; ++i)
                    w.write(b, text::utf8Of(fixed_.cps[i], b));
                w.flush();
                at_ = stop;
                if (at_ < fixed_.cps.size()) return false;
            }
            std::string what = text::mojibake::describe(fixed_, *right_);
            ctx.out(spec::outputs::what)
                .write(reinterpret_cast<const uint8_t*>(what.data()), what.size());
            return true;
        }
        }
        return true;
    }

private:
    enum class Phase { Read, Fix, Write };
    Phase phase_ = Phase::Read;
    std::optional<spec::Params> params_;
    std::optional<text::Decoder> decoder_;
    std::vector<uint32_t> cps_;
    uint64_t at_ = 0;
    const text::Encoding* right_ = nullptr;
    std::unique_ptr<text::mojibake::Fixer> fixer_;
    text::mojibake::Fixed fixed_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_encoding_fix_mojibake, FixMojibake)

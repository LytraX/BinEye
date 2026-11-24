// Matches regex (task 132; ENGINE.md, "Regex (RE2)"): whether a pattern matches anywhere in a text,
// as a bool. On a list of texts, a list of bools (for Filter, later). ^ and $ make it the whole
// text (or a whole line, with Multi-line). On bytes (task 135), each byte a character (RE2's
// Latin-1 mode, regex.h).
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/regex.h"

#include <re2/re2.h>

#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_regex_test;

#include "text/regex_errors.inc"

class MatchesRegex : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        std::unique_ptr<regex::Regex> re;
        try {
            bool bytes = ctx.inputType(spec::inputs::in) == ValueType::Bytes;
            re = std::make_unique<regex::Regex>(
                p.pattern, regex::Flags{p.ignoreCase, p.multiLine, p.dotAll, bytes});
        } catch (const regex::RegexError& e) {
            throwRegex(e);
        }
        regex::Contiguous text(ctx.input(spec::inputs::in));
        text.fill(UINT64_MAX);
        std::string_view t = text.view();
        bool hit = re->re().Match(t, 0, t.size(), RE2::UNANCHORED, nullptr, 0);
        ctx.out(spec::outputs::out).put(hit ? 1 : 0);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_regex_test, MatchesRegex)

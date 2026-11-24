// Replace by regex (task 132; ENGINE.md, "Regex (RE2)"): each match of a pattern (all, left to
// right and not overlapping, or the first) replaced by a template: $1 .. $99 or ${1} a group,
// ${name} a named one, $0 or $& the whole match, $$ a dollar (regex::Template). $, not RE2's \1:
// it's what editors and JavaScript write, and a backslash is already the pattern's escape. A group
// that took no part gives nothing.
//
// On bytes (task 135): each byte a character (RE2's Latin-1 mode, regex.h), the output bytes; the
// replacement's characters are bytes as the pattern's are (U+0000 to U+00FF).
//
// A whole op in steps: about `bytes` of the text a step, a cancel between matches.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/regex.h"

#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_regex_replace;

#include "text/regex_errors.inc"

class ReplaceRegex : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!view_) start(ctx);
        if (!view_->fill(bytes)) {
            ctx.checkCancel();
            return false;
        }
        if (!matcher_) matcher_ = std::make_unique<regex::Matcher>(*re_, view_->view());
        std::string_view text = view_->view();
        ChunkSink& out = ctx.out(spec::outputs::out);
        bool all = bytes >= text.size();
        size_t stop = all ? text.size() : matcher_->position() + static_cast<size_t>(bytes);
        std::vector<regex::Span> m;
        std::string rep;
        unsigned n = 0;
        const auto* data = reinterpret_cast<const uint8_t*>(text.data());
        while (!done_ && (all || matcher_->position() < stop)) {
            if (!matcher_->next(m)) {
                done_ = true;
                break;
            }
            out.write(data + copied_, m[0].begin - copied_);
            rep.clear();
            template_->expand(text, m, rep);
            out.write(reinterpret_cast<const uint8_t*>(rep.data()), rep.size());
            copied_ = m[0].end;
            if (first_) done_ = true;
            if ((++n & 255) == 0) ctx.checkCancel();
        }
        if (done_) {
            out.write(data + copied_, text.size() - copied_);
            return true;
        }
        ctx.progress.set(matcher_->position(), text.size());
        ctx.checkCancel();
        return false;
    }

private:
    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        try {
            bool bytes = ctx.inputType(spec::inputs::in) == ValueType::Bytes;
            re_ = std::make_unique<regex::Regex>(
                p.pattern, regex::Flags{p.ignoreCase, p.multiLine, p.dotAll, bytes});
        } catch (const regex::RegexError& e) {
            throwRegex(e);
        }
        try {
            template_ = std::make_unique<regex::Template>(p.with, *re_);
        } catch (const regex::TemplateError& e) {
            ErrorId id = e.name == "replacementGroup"  ? spec::errors::replacementGroup
                         : e.name == "replacementByte" ? spec::errors::replacementByte
                                                       : spec::errors::replacementDollar;
            throw InputError(id, {{"at", std::to_string(e.at)}, {"fragment", e.fragment}});
        }
        first_ = p.which == spec::Which::first;
        view_ = std::make_unique<regex::Contiguous>(ctx.input(spec::inputs::in));
    }

    std::unique_ptr<regex::Regex> re_;
    std::unique_ptr<regex::Template> template_;
    std::unique_ptr<regex::Contiguous> view_;
    std::unique_ptr<regex::Matcher> matcher_;
    bool first_ = false, done_ = false;
    size_t copied_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_regex_replace, ReplaceRegex)

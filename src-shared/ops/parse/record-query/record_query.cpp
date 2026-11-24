// Query (task 121; ENGINE.md, "Query"): every value a JSONPath (RFC 9535) selects in a record, as
// a record whose root is an array of the matches, in the query's order, and their count. Nothing
// is copied: the output shares the input record's source and items, then adds one item per match
// and a root (record/query.h).
//
// A whole op run in steps (WholeOp::step): the evaluation stops anywhere in a long selector, so a
// filter over a million items never holds the web worker's one thread for long, and a newer
// expression (live typing) cancels the older run between steps. The language follows the record's
// format: XPath 1.0 on XML (task 125); CSS selectors on HTML, or XPath when the expression starts
// with `/`, `(` or a function call (task 129); JSONPath (RFC 9535) on the others.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/query.h"
#include "record/select.h"
#include "engine/record_values.h"

#include <algorithm>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_record_query;

#include "record/path_errors.inc"

void cancelCheck(void* ctx) {
    static_cast<OpContext*>(ctx)->checkCancel();
}

// A step's budget in the evaluation's steps, from the slice's bytes: about 16 bytes of the
// slice a step (a child looked at, a filter's test, a match written), measured so a slice stays
// near its 10 ms in the web worker (ENGINE.md, "Query")
constexpr uint64_t kBytesPerStep = 16;

class Query : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx.checkCancel();
        try {
            // Once: XML's and HTML's runs are xml_ and css_, not run_ (task 131: a run that took
            // more than one step started again at each one)
            if (!run_ && !xml_ && !css_) start(ctx);
            uint64_t steps =
                bytes == UINT64_MAX ? UINT64_MAX : std::max<uint64_t>(bytes / kBytesPerStep, 256);
            // A cancel natively lands within a chunk of steps (the token is set from another
            // thread); the evaluation checks it too, every 4096 steps
            while (steps) {
                ctx.checkCancel();
                uint64_t take = std::min<uint64_t>(steps, 1u << 16);
                if (!matched_) {
                    matched_ = css_   ? css_->step(take, ctx.out(spec::outputs::out))
                               : xml_ ? xml_->step(take, ctx.out(spec::outputs::out))
                                      : run_->step(take, ctx.out(spec::outputs::out));
                } else if (values(ctx, take)) {
                    finish(ctx);
                    return true;
                }
                steps -= take;
            }
            return false;
        } catch (const record::SelectError& e) {
            rethrow(e);
        } catch (const jsonpath::PathError& e) {
            if (e.name == "pathMaxResults") {
                throw LimitError(spec::errors::limitMatches, {{"limit", std::to_string(limit_)}});
            }
            throw LimitError(spec::errors::pathTooMany, {});
        } catch (const xpath::XPathError& e) {
            if (e.name == "xpathMaxResults") {
                throw LimitError(spec::errors::limitMatches, {{"limit", std::to_string(limit_)}});
            }
            rethrow(record::selectError(e, expression_));
        } catch (const css::CssError& e) {
            if (e.name == "cssMaxResults") {
                throw LimitError(spec::errors::limitMatches, {{"limit", std::to_string(limit_)}});
            }
            rethrow(record::selectError(e, expression_));
        }
    }

private:
    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        reader_ = std::make_unique<record::Reader>(ctx.input(spec::inputs::in).rope());
        if (!reader_->valid()) throw InputError(spec::errors::notRecord, {});
        limit_ = static_cast<uint64_t>(p.maxMatches);
        // No expression (the default, task 125 fix 1): the format's root, `/` on XML, `$` on the
        // others, so a new Query works on whatever tree is wired in
        expression_ = p.expression;
        bool markup = record::markupFormat(reader_->format());
        if (expression_.empty()) expression_ = markup ? "/" : "$";
        // HTML (task 129): CSS selectors, or XPath when the expression starts with `/`, `(` or a
        // function call (no CSS selector does)
        if (reader_->format() == record::kFormatHtml && !css::isXPath(expression_)) {
            auto c = record::checkCss(expression_);
            css::EvalLimits cl;
            cl.maxMatches = limit_;
            cl.check = cancelCheck;
            cl.checkArg = &ctx;
            css_ = std::make_unique<record::CssQueryRun>(*reader_, std::move(c), cl);
            return;
        }
        // The expression's own errors first, with their position (the same parser as the pins')
        if (markup) {
            auto x = record::checkXPath(expression_);
            xpath::EvalLimits xl;
            xl.check = cancelCheck;
            xl.checkArg = &ctx;
            xml_ = std::make_unique<record::XPathQueryRun>(*reader_, std::move(x), xl, limit_);
            return;
        }
        auto q = record::checkPath(expression_);
        jsonpath::EvalLimits lim;
        lim.maxResults = limit_;
        lim.check = cancelCheck;
        lim.checkArg = &ctx;
        run_ = std::make_unique<record::QueryRun>(*reader_, std::move(q), lim);
    }

    // Values (task 131): the matches as a list of the item type, `steps` matches a step; a match
    // that doesn't fit fails Values alone (its matches and count stay), naming it, unless Skip
    bool values(OpContext& ctx, uint64_t steps) {
        uint64_t n = css_ ? css_->matches() : xml_ ? xml_->matches() : run_->matches();
        if (!values_) {
            auto p = spec::readParams(ctx.params);
            ValuesOptions o;
            o.type = p.itemType == spec::ItemType::number  ? ValueType::Number
                     : p.itemType == spec::ItemType::bool_ ? ValueType::Bool
                     : p.itemType == spec::ItemType::bytes ? ValueType::Bytes
                                                           : ValueType::Text;
            o.number.mark = p.mark == spec::Mark::comma ? number::Mark::Comma : number::Mark::Dot;
            static const number::Group groups[] = {
                number::Group::None,  number::Group::Comma,      number::Group::Dot,
                number::Group::Space, number::Group::Apostrophe, number::Group::Underscore};
            o.number.group = groups[static_cast<int>(p.group)];
            o.number.as = p.as == spec::As::integer    ? number::As::Integer
                          : p.as == spec::As::floating ? number::As::Float
                                                       : number::As::Auto;
            o.skip = p.misfit == spec::Misfit::skip;
            values_ = std::make_unique<ValuesWriter>(*reader_, ctx.store(),
                                                     ctx.out(spec::outputs::values), o);
        }
        if (valuesFailed_) return true;
        for (; nextValue_ < n && steps; ++nextValue_, --steps) {
            record::Item it;
            std::string text;
            const std::string* markup = nullptr;
            if (css_) {
                it = css_->match(nextValue_);
                text = record::markupText(*reader_, it);
                markup = &text;
            } else if (xml_ && xml_->nodeSet()) {
                it = xml_->match(nextValue_);
                text = xml_->matchText(nextValue_);
                markup = &text;
            } else if (xml_) {
                // A string, a number or a bool: one value with no bytes of its own
                text = xml_->valueText();
                markup = &text;
                it.kind = record::Kind::String;
                it.length = 0;
            } else {
                it = run_->match(nextValue_);
            }
            ValuesMisfit why;
            if (values_->add(it, markup, why)) continue;
            std::vector<ErrorValue> v;
            for (auto& [k, x] : why.values) v.push_back({k, x});
            v.push_back({"item", std::to_string(nextValue_ + 1)});
            v.push_back({"items", std::to_string(n)});
            ctx.failOutput(spec::outputs::values, InputError(misfitError(why.why), std::move(v)));
            valuesFailed_ = true;
            return true;
        }
        if (nextValue_ < n) return false;
        values_->finish();
        return true;
    }

    static ErrorId misfitError(const std::string& why) {
        if (why == "itemKind") return spec::errors::itemKind;
        if (why == "sameMarks") return spec::errors::sameMarks;
        if (why == "empty") return spec::errors::empty;
        if (why == "fraction") return spec::errors::fraction;
        if (why == "tooWide") return spec::errors::tooWide;
        if (why == "floatRange") return spec::errors::floatRange;
        return spec::errors::notNumber;
    }

    void finish(OpContext& ctx) {
        // The count, as a number value (ENGINE.md, "The number value"): an integer
        auto n = record::numberValue(std::to_string(css_   ? css_->matches()
                                                    : xml_ ? xml_->matches()
                                                           : run_->matches()));
        ctx.out(spec::outputs::count).write(n.value.data(), n.value.size());
    }

    std::unique_ptr<record::Reader> reader_;
    std::unique_ptr<record::QueryRun> run_;
    std::unique_ptr<record::XPathQueryRun> xml_;
    std::unique_ptr<record::CssQueryRun> css_;
    std::string expression_;
    uint64_t limit_ = 0;
    bool matched_ = false, valuesFailed_ = false;
    std::unique_ptr<ValuesWriter> values_;
    uint64_t nextValue_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_record_query, Query)

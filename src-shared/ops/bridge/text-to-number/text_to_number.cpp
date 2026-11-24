// Text to number (task 131; bitsmixer-lists.md 5.1a): the one number reader (core/number.h) on a
// text: white space around it, a sign, decimal digits with a fraction and an exponent, or 0x, 0o,
// 0b; the decimal mark and the group separator chosen, never guessed; As Auto, Integer or Float.
// The vectors are made by scripts/bitsmixer/number-oracle.py, its own reader of the same rules
// over Python's int() and float().
//
// On a list of texts it runs per item (the evaluator's rule); its Items that don't fit: Skip
// leaves the texts that aren't numbers out there (op.json's skipItems). On one text a misfit is
// always the error.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bridge_text_to_number;

ErrorId errorOf(const std::string& why) {
    if (why == "sameMarks") return spec::errors::sameMarks;
    if (why == "empty") return spec::errors::empty;
    if (why == "fraction") return spec::errors::fraction;
    if (why == "tooWide") return spec::errors::tooWide;
    if (why == "floatRange") return spec::errors::floatRange;
    return spec::errors::notNumber;
}

class TextToNumber : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const Value& in = ctx.input(spec::inputs::in);
        std::string text(static_cast<size_t>(in.size()), '\0');
        if (!text.empty()) in.read(0, text.size(), reinterpret_cast<uint8_t*>(text.data()));
        number::Options o;
        o.mark = p.mark == spec::Mark::comma ? number::Mark::Comma : number::Mark::Dot;
        switch (p.group) {
        case spec::Group::none:
            o.group = number::Group::None;
            break;
        case spec::Group::comma:
            o.group = number::Group::Comma;
            break;
        case spec::Group::dot:
            o.group = number::Group::Dot;
            break;
        case spec::Group::space:
            o.group = number::Group::Space;
            break;
        case spec::Group::apostrophe:
            o.group = number::Group::Apostrophe;
            break;
        case spec::Group::underscore:
            o.group = number::Group::Underscore;
            break;
        }
        o.as = p.as == spec::As::integer    ? number::As::Integer
               : p.as == spec::As::floating ? number::As::Float
                                            : number::As::Auto;
        number::TextResult r = number::fromText(text, o);
        if (!r.why.empty()) {
            std::vector<ErrorValue> values;
            for (auto& [k, v] : r.values) values.push_back({k, v});
            throw InputError(errorOf(r.why), std::move(values));
        }
        ctx.out(spec::outputs::out).write(r.value.data(), r.value.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bridge_text_to_number, TextToNumber)

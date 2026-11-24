// Is number (task 133; bitsmixer-lists.md 5.1a): whether Text to number would read a text, with
// the same parameters (the one reader, core/number.h). True or false, never an error but for
// the parameters themselves (the decimal mark and the group separator one character). A text
// past 64 KiB is false: Text to number takes at most that, and no number is that long. On a list
// of texts it gives a list of bools, for Filter. The vectors are made by
// scripts/bitsmixer/number-oracle.py's reader (the same cases as Text to number's).
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"

#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bridge_number_is;

constexpr uint64_t kMaxText = 65536;

class IsNumber : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const Value& in = ctx.input(spec::inputs::in);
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
        bool yes = false;
        if (in.size() <= kMaxText) {
            std::string text(static_cast<size_t>(in.size()), '\0');
            if (!text.empty()) in.read(0, text.size(), reinterpret_cast<uint8_t*>(text.data()));
            number::TextResult r = number::fromText(text, o);
            if (r.why == "sameMarks") {
                std::vector<ErrorValue> values;
                for (auto& [k, v] : r.values) values.push_back({k, v});
                throw InputError(spec::errors::sameMarks, std::move(values));
            }
            yes = r.why.empty();
        }
        ctx.out(spec::outputs::out).put(yes ? 1 : 0);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bridge_number_is, IsNumber)

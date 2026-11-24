// Number to text (task 133; bitsmixer-lists.md 5.4): a number written as text through the one
// place decimals and their rounding live (core/number_text.h): base 10, 16, 2 or 8; a float's
// Shortest (Python's repr) or a fixed count of decimals (the exact binary64 rounded half to even);
// the decimal mark and group separator chosen. The vectors are made by
// scripts/bitsmixer/number-text-oracle.py (Python's repr and format; the separators by hand).
#include "bm_ops_gen.h"
#include "core/number.h"
#include "core/number_text.h"
#include "engine/op.h"

#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bridge_number_to_text;

class NumberToText : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const Value& in = ctx.input(spec::inputs::in);
        std::vector<uint8_t> bytes(static_cast<size_t>(in.size()));
        if (!bytes.empty()) in.read(0, bytes.size(), bytes.data());
        number::ReadResult r = number::read(bytes);
        if (r.why == "numberKind")
            throw InputError(engine_errors::numberKind, {{"kind", std::to_string(r.kind)}});
        if (!r.why.empty()) throw InputError(engine_errors::numberInvalid, {});
        number::TextOptions o;
        o.base = p.base == spec::Base::hex   ? number::Base::Hex
                 : p.base == spec::Base::bin ? number::Base::Binary
                 : p.base == spec::Base::oct ? number::Base::Octal
                                             : number::Base::Decimal;
        o.fixed = p.decimals == spec::Decimals::fixed;
        o.places = static_cast<unsigned>(p.places);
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
        o.prefix = p.prefix;
        std::string out;
        std::string why = number::toText(r.value, o, out);
        if (why == "sameMarks") throw InputError(spec::errors::sameMarks);
        if (why == "floatBase")
            throw InputError(spec::errors::floatBase, {{"value", number::text(bytes)}});
        ctx.out(spec::outputs::out).write(reinterpret_cast<const uint8_t*>(out.data()), out.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bridge_number_to_text, NumberToText)

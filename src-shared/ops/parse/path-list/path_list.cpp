// Pin as a list (task 131; bitsmixer-lists.md 3): the array a pin's path finds, as a list of its
// items, each the item type the pin's chip says (engine/record_values.h, Query's Values' rules):
// text, number (the one number reader), bool, or bytes (each item's own range in the source,
// shared). A Tree monitor's pin (UI.md, "Pins"): internal, the page adds it per pin. Its path must
// find one array of a JSON, YAML or TOML record; an XML or HTML record has no arrays (Query's
// Values lists its nodes). An item that doesn't fit stops the pin, naming it, unless Skip leaves it
// out.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/select.h"
#include "engine/record_values.h"

#include <map>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_path_list;

#include "record/pin_errors.inc"

void cancelCheck(void* ctx) {
    static_cast<OpContext*>(ctx)->checkCancel();
}

ErrorId misfitError(const std::string& why) {
    if (why == "itemKind") return spec::errors::itemKind;
    if (why == "sameMarks") return spec::errors::sameMarks;
    if (why == "empty") return spec::errors::empty;
    if (why == "fraction") return spec::errors::fraction;
    if (why == "tooWide") return spec::errors::tooWide;
    if (why == "floatRange") return spec::errors::floatRange;
    return spec::errors::notNumber;
}

class PinList : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        record::Reader r(ctx.input(spec::inputs::in).rope());
        record::Item array;
        try {
            if (!r.valid()) throw record::SelectError{"notRecord", {}};
            if (record::markupFormat(r.format()))
                throw record::SelectError{"wrongKind", {{"found", "node"}, {"want", "a list"}}};
            jsonpath::EvalLimits lim;
            lim.check = cancelCheck;
            lim.checkArg = &ctx;
            uint64_t index = 0;
            array = record::selectOne(r, p.path, p.first, index, lim);
            if (array.kind != record::Kind::Array) {
                throw record::SelectError{
                    "wrongKind", {{"found", record::kindName(array.kind)}, {"want", "a list"}}};
            }
        } catch (const record::SelectError& e) {
            rethrow(e);
        }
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
        ValuesWriter w(r, ctx.store(), ctx.out(spec::outputs::out), o);
        for (uint64_t k = 0; k < array.count; ++k) {
            if ((k & 4095) == 0) ctx.checkCancel();
            ValuesMisfit why;
            if (w.add(r.child(array, k), nullptr, why)) continue;
            std::vector<ErrorValue> v;
            for (auto& [name, x] : why.values) v.push_back({name, x});
            v.push_back({"item", std::to_string(k + 1)});
            v.push_back({"items", std::to_string(array.count)});
            throw InputError(misfitError(why.why), std::move(v));
        }
        w.finish();
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_path_list, PinList)

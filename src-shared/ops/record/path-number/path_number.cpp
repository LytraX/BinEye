// Pin as a number: an integer exactly (up to 1024 bits), else binary64 (ENGINE.md, "The number
// value"). A Tree monitor's pin (UI.md, "Pins"): internal, the page adds it per pin. Its
// path must find one item of the record (record/select.h); `first` takes the first of several.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/fields.h"
#include "record/select.h"

#include <cmath>
#include <map>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::record_path_number;

#include "record/pin_errors.inc"

void cancelCheck(void* ctx) {
    static_cast<OpContext*>(ctx)->checkCancel();
}

// An XML record's pin: its XPath's node or value
record::XmlPick pickedXml(OpContext& ctx, const record::Reader& r) {
    auto p = spec::readParams(ctx.params);
    xpath::EvalLimits lim;
    lim.check = cancelCheck;
    lim.checkArg = &ctx;
    return record::selectXml(r, p.path, p.first, lim);
}

// The one item the path finds
record::Item selected(OpContext& ctx, const record::Reader& r) {
    auto p = spec::readParams(ctx.params);
    if (!r.valid()) throw record::SelectError{"notRecord", {}};
    jsonpath::EvalLimits lim;
    lim.check = cancelCheck;
    lim.checkArg = &ctx;
    uint64_t index = 0;
    return record::selectOne(r, p.path, p.first, index, lim);
}

[[noreturn]] void wrongKind(const record::Item& it, const char* want) {
    throw record::SelectError{"wrongKind", {{"found", record::kindName(it.kind)}, {"want", want}}};
}

class PinNumber : public WholeOp {
public:
    void run(OpContext& ctx) override {
        record::Reader r(ctx.input(spec::inputs::in).rope());
        try {
            // XML: number() of the node or the value; NaN is refused, as JSON's
            // numbers can't be one
            if (r.valid() && record::markupFormat(r.format())) {
                record::XmlPick pk = pickedXml(ctx, r);
                if (std::isnan(pk.number)) {
                    throw record::SelectError{"notANumber", {{"text", pk.text.substr(0, 64)}}};
                }
                if (std::isinf(pk.number)) throw record::SelectError{"floatOverflow", {}};
                record::NumberResult n = record::numberValue(xpath::numberToString(pk.number));
                if (n.why == "integerTooWide")
                    throw record::SelectError{"integerTooWide", {{"bits", n.detail}}};
                if (!n.why.empty()) throw record::SelectError{n.why, {}};
                ctx.out(spec::outputs::out).write(n.value.data(), n.value.size());
                return;
            }
            record::Item it = selected(ctx, r);
            if (it.kind != record::Kind::Number) wrongKind(it, "a number");
            // A field's integer keeps its width and sign (a u16 is a 16-bit number)
            if (r.format() == record::kFormatFields) {
                std::vector<uint8_t> v = record::fieldNumberValue(it, r.raw(it));
                if (v.empty()) throw record::SelectError{"floatOverflow", {}};
                ctx.out(spec::outputs::out).write(v.data(), v.size());
                return;
            }
            // As JSON writes it (YAML's 0x1F, TOML's 1_000); .inf and nan are past binary64's
            // finite range, as 1e400 is
            std::string text = r.numberText(it);
            if (text.empty()) throw record::SelectError{"floatOverflow", {}};
            record::NumberResult n = record::numberValue(text);
            if (n.why == "integerTooWide")
                throw record::SelectError{"integerTooWide", {{"bits", n.detail}}};
            if (!n.why.empty()) throw record::SelectError{n.why, {}};
            ctx.out(spec::outputs::out).write(n.value.data(), n.value.size());
        } catch (const record::SelectError& e) {
            rethrow(e);
        }
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(record_path_number, PinNumber)

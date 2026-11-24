// Pin as true or false: one byte, 1 or 0.
// A Tree monitor's pin (task 120; UI.md, "Pins"): internal, the page adds it per pin. Its path must
// find one item of the record (record/select.h); `first` takes the first of several.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/select.h"

#include <map>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_path_bool;

#include "record/pin_errors.inc"

void cancelCheck(void* ctx) {
    static_cast<OpContext*>(ctx)->checkCancel();
}

// An XML record's pin (task 125): its XPath's node or value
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

class PinBool : public WholeOp {
public:
    void run(OpContext& ctx) override {
        record::Reader r(ctx.input(spec::inputs::in).rope());
        try {
            // XML (task 125): an XPath bool as it is; a node's or a string's text when it's a
            // bool's (true, false, 1, 0: XML Schema's), else refused
            if (r.valid() && record::markupFormat(r.format())) {
                record::XmlPick pk = pickedXml(ctx, r);
                int b = -1;
                if (pk.type == xpath::Type::Boolean) {
                    b = pk.boolean ? 1 : 0;
                } else if (pk.type != xpath::Type::Number) {
                    std::string t = pk.text;
                    size_t f = t.find_first_not_of(" \t\r\n"), l = t.find_last_not_of(" \t\r\n");
                    t = f == std::string::npos ? "" : t.substr(f, l - f + 1);
                    if (t == "true" || t == "1") b = 1;
                    if (t == "false" || t == "0") b = 0;
                }
                if (b < 0) record::xmlWrongKind(pk, "true or false (true, false, 1 or 0)");
                ctx.out(spec::outputs::out).put(static_cast<uint8_t>(b));
                return;
            }
            record::Item it = selected(ctx, r);
            if (it.kind != record::Kind::True && it.kind != record::Kind::False)
                wrongKind(it, "true or false");
            ctx.out(spec::outputs::out).put(it.kind == record::Kind::True ? 1 : 0);
        } catch (const record::SelectError& e) {
            rethrow(e);
        }
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_path_bool, PinBool)

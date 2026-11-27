// Pin as text: a string's text, its escapes read (a lone surrogate as U+FFFD). An object or an
// array says to pin it as a tree, which Format JSON turns into JSON text (task 159).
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
namespace spec = bineye::bitsmixer::ops::parse_path_text;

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

class PinText : public WholeOp {
public:
    void run(OpContext& ctx) override {
        record::Reader r(ctx.input(spec::inputs::in).rope());
        try {
            // XML (task 125): the string-value of the node, or string() of the value
            if (r.valid() && record::markupFormat(r.format())) {
                std::string s = pickedXml(ctx, r).text;
                ctx.out(spec::outputs::out)
                    .write(reinterpret_cast<const uint8_t*>(s.data()), s.size());
                return;
            }
            record::Item it = selected(ctx, r);
            if (it.kind == record::Kind::Object || it.kind == record::Kind::Array)
                throw InputError(spec::errors::treeAsText, {{"found", record::kindName(it.kind)}});
            if (it.kind != record::Kind::String) wrongKind(it, "text");
            std::string s = r.text(it);
            ctx.out(spec::outputs::out).write(reinterpret_cast<const uint8_t*>(s.data()), s.size());
        } catch (const record::SelectError& e) {
            rethrow(e);
        }
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_path_text, PinText)

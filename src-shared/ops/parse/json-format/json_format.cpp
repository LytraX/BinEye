// Format JSON (task 121; ENGINE.md, "Format JSON"): a record back into JSON text, pretty or
// minified (record/format.h). Every value of a JSON tree keeps its own source text byte for byte
// (a string's escapes, a number as written); only the whitespace between tokens is the layout's.
// A YAML or TOML tree (task 124) is written as JSON writes its values: strings quoted with JSON's
// escapes, numbers as JSON writes them, date-times as strings, aliases as their anchors' values;
// .inf, nan and a name that is a mapping or a list are refused with their path. A Query's matches
// (a root with no bytes of its own) come out as an array.
//
// A whole op run in steps (WholeOp::step): a token at a time, so a 100 MB tree never holds a slice
// for long. Vectors: records from Python's json module (json-oracle.py), the expected text from
// json-oracle.py's own layout of json's tokens by their spans.
#include "bm_ops_gen.h"
#include "core/op.h"
#include "record/format.h"

#include <algorithm>
#include <memory>
#include <string>

namespace {

using namespace bm;
namespace spec = bm::ops::parse_json_format;

// A step's budget in tokens, from the slice's bytes (a token is a value or a name, its bytes
// copied, and the whitespace around it)
constexpr uint64_t kBytesPerToken = 32;

class FormatJson : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx.checkCancel();
        try {
            if (!run_) start(ctx);
            uint64_t tokens =
                bytes == UINT64_MAX ? UINT64_MAX : std::max<uint64_t>(bytes / kBytesPerToken, 64);
            while (tokens) {
                ctx.checkCancel();
                uint64_t take = std::min<uint64_t>(tokens, 1u << 15);
                if (run_->step(take, ctx.out(spec::outputs::out))) return true;
                tokens -= take;
            }
            return false;
        } catch (const record::FormatError& e) {
            if (e.name == "nonFinite") {
                throw InputError(spec::errors::nonFinite, {{"path", e.path}, {"text", e.text}});
            }
            if (e.name == "complexKey") {
                throw InputError(spec::errors::complexKey, {{"path", e.path}, {"text", e.text}});
            }
            throw InputError(spec::errors::tooDeep,
                             {{"limit", std::to_string(record::kMaxWalkDepth)}});
        }
    }

private:
    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        reader_ = std::make_unique<record::Reader>(ctx.input(spec::inputs::in).rope());
        if (!reader_->valid()) throw InputError(spec::errors::notRecord, {});
        // XML's tree isn't JSON's (task 125): elements, attributes and mixed content map onto JSON
        // in several ways, none of them the one
        if (reader_->format() == record::kFormatXml) throw InputError(spec::errors::xmlTree, {});
        // HTML (task 129): as XML
        if (reader_->format() == record::kFormatHtml) throw InputError(spec::errors::htmlTree, {});
        record::FormatOptions o;
        o.pretty = p.style == spec::Style::pretty;
        o.indent = p.indent == spec::Indent::four  ? "    "
                   : p.indent == spec::Indent::tab ? "\t"
                                                   : "  ";
        run_ = std::make_unique<record::FormatRun>(*reader_, o);
    }

    std::unique_ptr<record::Reader> reader_;
    std::unique_ptr<record::FormatRun> run_;
};

} // namespace

BM_OP(parse_json_format, FormatJson)

// XML to JSON (ENGINE.md, "XML to JSON"): an XML or HTML record as JSON text by the
// convention the user picks (record/convert.h): xmltodict-style, BadgerFish or JsonML, with
// *Always arrays for*, *Guess numbers and bools* and *Trim text*; the layout Format JSON's. Any
// other record is refused: Format JSON writes those.
//
// A whole op run in steps (WholeOp::step): an attribute, a group or a child at a time. Vectors:
// XML records from xml-oracle.py and HTML records from html-records.py, each convention's expected
// text written by hand from its description and checked by convert-oracle.py's own converter
// (xml.etree) for xmltodict-style and JsonML.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/convert.h"

#include <algorithm>
#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::record_xml_to_json;

constexpr uint64_t kBytesPerToken = 32;

std::string formatWords(const record::Reader& r) {
    switch (r.format()) {
    case record::kFormatYaml:
        return "YAML";
    case record::kFormatToml:
        return "TOML";
    case record::kFormatCsv:
        return "CSV";
    case record::kFormatPlist:
        return "a P-list";
    default:
        return r.dialect() == record::kDialectJson5   ? "JSON5"
               : r.dialect() == record::kDialectJsonc ? "JSONC"
                                                      : "JSON";
    }
}

class XmlToJson : public WholeOp {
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
        } catch (const record::ConvertError& e) {
            if (e.name == "notMarkup")
                throw InputError(spec::errors::notMarkup, {{"format", formatWords(*reader_)}});
            if (e.name == "nonFinite")
                throw InputError(spec::errors::nonFinite, {{"text", e.text}});
            throw InputError(spec::errors::tooDeep,
                             {{"limit", std::to_string(record::kMaxWalkDepth)}});
        }
    }

private:
    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        reader_ = std::make_unique<record::Reader>(ctx.input(spec::inputs::in).rope());
        if (!reader_->valid()) throw InputError(spec::errors::notRecord, {});
        record::XmlJsonOptions o;
        o.convention =
            p.convention == spec::Convention::badgerfish ? record::XmlConvention::BadgerFish
            : p.convention == spec::Convention::jsonml   ? record::XmlConvention::JsonML
                                                         : record::XmlConvention::XmlToDict;
        o.alwaysArrays = record::splitNames(p.alwaysArrays);
        o.guess = p.guess;
        o.trim = p.trim;
        o.pretty = p.style == spec::Style::pretty;
        o.indent = p.indent == spec::Indent::four  ? "    "
                   : p.indent == spec::Indent::tab ? "\t"
                                                   : "  ";
        run_ = std::make_unique<record::XmlJsonRun>(*reader_, o);
    }

    std::unique_ptr<record::Reader> reader_;
    std::unique_ptr<record::XmlJsonRun> run_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(record_xml_to_json, XmlToJson)

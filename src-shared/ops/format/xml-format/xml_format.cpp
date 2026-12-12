#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/convert.h"

#include <algorithm>
#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::format_xml_format;

class FormatXml : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx.checkCancel();
        try {
            if (!writer_) start(ctx);
            // The budget in writer steps (an item, a tag, or a piece of a long text): one per 64
            // bytes keeps a step near half the evaluator's slice time, so a slice stays under
            // 10 ms by the work done, never by the clock
            uint64_t steps = bytes == UINT64_MAX ? bytes : std::max<uint64_t>(1, bytes / 64);
            while (steps) {
                ctx.checkCancel();
                const uint64_t batch = std::min<uint64_t>(steps, 128);
                if (writer_->step(batch, ctx.out(spec::outputs::out))) return true;
                steps -= batch;
            }
            return false;
        } catch (const record::ConvertError& e) {
            refuse(e);
        }
    }

private:
    void start(OpContext& ctx) {
        const auto p = spec::readParams(ctx.params);
        reader_ = std::make_unique<record::Reader>(ctx.input(spec::inputs::in).rope());
        if (!reader_->valid()) throw InputError(spec::errors::notRecord, {});
        record::XmlWriteOptions o;
        if (p.convention == spec::Convention::badgerfish)
            o.convention = record::XmlConvention::BadgerFish;
        else if (p.convention == spec::Convention::jsonml)
            o.convention = record::XmlConvention::JsonML;
        if (p.style == spec::Style::asWritten) o.layout = record::XmlLayout::AsWritten;
        if (p.style == spec::Style::minified) o.layout = record::XmlLayout::Minified;
        if (p.indent == spec::Indent::four) o.indent = "    ";
        if (p.indent == spec::Indent::tab) o.indent = "\t";
        o.rootName = p.rootName;
        o.declaration = p.declaration;
        writer_ = std::make_unique<record::XmlWriteRun>(*reader_, std::move(o));
    }

    [[noreturn]] static void refuse(const record::ConvertError& e) {
        using namespace spec::errors;
        const auto& n = e.name;
        if (n == "htmlTree") throw InputError(htmlTree, {});
        if (n == "xmlStyle") throw InputError(xmlStyle, {});
        if (n == "tooDeep")
            throw InputError(tooDeep, {{"limit", std::to_string(record::kMaxWalkDepth)}});
        if (n == "xmlName")
            throw InputError(xmlName,
                             {{"path", e.path, e.pathLength}, {"text", e.text, e.textLength}});
        if (n == "xmlChar")
            throw InputError(xmlChar,
                             {{"path", e.path, e.pathLength}, {"text", e.text, e.textLength}});
        if (n == "nonFinite")
            throw InputError(nonFinite,
                             {{"path", e.path, e.pathLength}, {"text", e.text, e.textLength}});
        if (n == "complexKey")
            throw InputError(complexKey,
                             {{"path", e.path, e.pathLength}, {"text", e.text, e.textLength}});
        if (n == "xmlDuplicateAttribute")
            throw InputError(xmlDuplicateAttribute,
                             {{"path", e.path, e.pathLength}, {"text", e.text, e.textLength}});
        if (n == "xmlArray") throw InputError(xmlArray, {{"path", e.path, e.pathLength}});
        if (n == "xmlAttribute") throw InputError(xmlAttribute, {{"path", e.path, e.pathLength}});
        if (n == "xmlText") throw InputError(xmlText, {{"path", e.path, e.pathLength}});
        if (n == "xmlBadgerFish") throw InputError(xmlBadgerFish, {{"path", e.path, e.pathLength}});
        if (n == "xmlJsonML") throw InputError(xmlJsonML, {{"path", e.path, e.pathLength}});
        if (n == "xmlRoot") throw InputError(xmlRoot, {{"path", e.path, e.pathLength}});
        throw InputError(xmlDocument, {{"path", e.path, e.pathLength}});
    }

    std::unique_ptr<record::Reader> reader_;
    std::unique_ptr<record::XmlWriteRun> writer_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(format_xml_format, FormatXml)

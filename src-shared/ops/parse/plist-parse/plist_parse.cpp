// Parse P-list (ENGINE.md, "Parse P-list"): an Apple property list, binary or XML, into a record
// built over the input. record/plist.h reads the formats and says the rules; this op reads its
// parameters, words the failures, and names what bytes that aren't a P-list look like (Detect
// format's catalog).
#include "bm_ops_gen.h"
#include "detect/detect.h"
#include "engine/op.h"
#include "record/plist.h"

#include <map>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_plist_parse;

const std::map<std::string, ErrorId>& errorIds() {
    static const std::map<std::string, ErrorId> ids = {
        {"empty", spec::errors::empty},
        {"notPlist", spec::errors::notPlist},
        {"plistAt", spec::errors::plistAt},
        {"binaryShort", spec::errors::binaryShort},
        {"binaryVersion", spec::errors::binaryVersion},
        {"trailerSizes", spec::errors::trailerSizes},
        {"trailerCount", spec::errors::trailerCount},
        {"trailerTable", spec::errors::trailerTable},
        {"offsetPast", spec::errors::offsetPast},
        {"refPast", spec::errors::refPast},
        {"objectPast", spec::errors::objectPast},
        {"badCount", spec::errors::badCount},
        {"unknownMarker", spec::errors::unknownMarker},
        {"binarySet", spec::errors::binarySet},
        {"notAscii", spec::errors::notAscii},
        {"loneSurrogate", spec::errors::loneSurrogate},
        {"binaryDate", spec::errors::binaryDate},
        {"uidRange", spec::errors::uidRange},
        {"keyNotString", spec::errors::keyNotString},
        {"cycle", spec::errors::cycle},
        {"tooManyCopies", spec::errors::tooManyCopies},
        {"limitDepth", spec::errors::limitDepth},
        {"limitItems", spec::errors::limitItems},
        {"badXml", spec::errors::badXml},
        {"notPlistXml", spec::errors::notPlistXml},
        {"emptyPlist", spec::errors::emptyPlist},
        {"plistTwo", spec::errors::plistTwo},
        {"keyOutside", spec::errors::keyOutside},
        {"strayText", spec::errors::strayText},
        {"textOnly", spec::errors::textOnly},
        {"keyMissing", spec::errors::keyMissing},
        {"valueMissing", spec::errors::valueMissing},
        {"badInteger", spec::errors::badInteger},
        {"integerRange", spec::errors::integerRange},
        {"badReal", spec::errors::badReal},
        {"notEmpty", spec::errors::notEmpty},
        {"badDate", spec::errors::badDate},
        {"badBase64", spec::errors::badBase64},
        {"unknownElement", spec::errors::unknownElement},
    };
    return ids;
}

class ParsePlist : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const Value& in = ctx.input(spec::inputs::in);
        auto p = spec::readParams(ctx.params);
        record::plist::Options o;
        o.maxDepth = static_cast<uint32_t>(p.maxDepth);
        o.maxItems = static_cast<uint64_t>(p.maxItems);
        o.checkCancel = [&ctx]() { ctx.checkCancel(); };
        try {
            record::plist::parse(in.rope(), ctx.store(), ctx.limits.outputBudget,
                                 ctx.out(spec::outputs::out), o);
        } catch (const record::ParseError& e) {
            // Bytes of a format Detect knows are named by it
            if (e.name == "notPlist") {
                detect::Result d = detect::detect(in.rope());
                if (!d.matches.empty())
                    throw InputError(spec::errors::notPlistIs,
                                     {{"format", d.matches.front().title}});
            }
            std::vector<ErrorValue> values;
            for (auto& [k, v] : e.values) values.push_back({k, v});
            const ErrorId& id = errorIds().at(e.name);
            if (e.limit) throw LimitError(id, std::move(values));
            throw InputError(id, std::move(values));
        }
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_plist_parse, ParsePlist)

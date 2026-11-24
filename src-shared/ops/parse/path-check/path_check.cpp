// Check a pin's path (task 120; UI.md, "The path field"): a JSONPath, or an XPath (task 125): the
// engine's own parser checks a pin's path as it's typed, so the page and the engine can't disagree
// on what's valid. No input; gives nothing, or the path's error with its position. Internal: the
// page adds one per Tree monitor while a path is being edited.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/select.h"

#include <map>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_path_check;

#include "record/path_errors.inc"

class CheckPath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        try {
            // A Query's CSS selector on an HTML tree (task 129)
            if (p.language == spec::Language::css) {
                record::checkCss(p.path);
                return;
            }
            // On an XML tree a pin's path is an XPath (task 125)
            if (p.language == spec::Language::xpath) {
                record::checkXPath(p.path);
                return;
            }
            record::checkPath(p.path);
        } catch (const record::SelectError& e) {
            rethrow(e);
        }
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_path_check, CheckPath)

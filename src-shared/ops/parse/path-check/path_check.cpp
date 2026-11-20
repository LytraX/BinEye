// Check a JSONPath (task 120; UI.md, "The path field"): the engine's own parser checks a pin's
// path as it's typed, so the page and the engine can't disagree on what's valid. No input; gives
// nothing, or the path's error with its position. Internal: the page adds one per Tree monitor
// while a path is being edited.
#include "bm_ops_gen.h"
#include "core/op.h"
#include "record/select.h"

#include <map>
#include <string>
#include <vector>

namespace {

using namespace bm;
namespace spec = bm::ops::parse_path_check;

#include "record/path_errors.inc"

class CheckPath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        try {
            record::checkPath(p.path);
        } catch (const record::SelectError& e) {
            rethrow(e);
        }
    }
};

} // namespace

BM_OP(parse_path_check, CheckPath)

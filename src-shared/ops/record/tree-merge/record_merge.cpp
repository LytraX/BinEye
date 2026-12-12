// Merge (ENGINE.md, "Trees: built and changed"): record B merged into record A, deeply. Any
// records in (JSON, YAML, TOML), a JSON record out (record/edit.h).
//
// - Objects by name: A's members in A's order, the last of each name merged with B's value of
//   that name; then B's names A hasn't, each once, at its first place in B, with its last value.
//   A shadowed member of A stays as it was (spec 9.1).
// - Arrays: B's replaces A's, or B's items follow A's (*Arrays*). Two values otherwise: B's.
// - An object or an array against another kind: B's wins, or the merge is refused naming the
//   place (*Type clash*).
// - A run in steps, a member or an item a step, then the items over the new text.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/edit.h"
#include "record/parse_error.h"

#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::record_tree_merge;

// About 64 bytes of the slice's budget a step (a member looked at or written), as Set's
constexpr uint64_t kBytesPerStep = 64;

class Merge : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx.checkCancel();
        try {
            if (!run_) start(ctx);
            uint64_t steps =
                bytes == UINT64_MAX ? UINT64_MAX : std::max<uint64_t>(bytes / kBytesPerStep, 256);
            while (steps) {
                ctx.checkCancel();
                uint64_t take = std::min<uint64_t>(steps, 1u << 16);
                steps -= take;
                if (!written_) {
                    written_ = run_->step(take, text_->text());
                    text_->checkBudget();
                } else if (text_->index(take * kBytesPerStep, ctx.out(spec::outputs::out))) {
                    return true;
                }
            }
            return false;
        } catch (const record::MergeClash& e) {
            throw InputError(spec::errors::mergeClash, {{"path", e.path}, {"a", e.a}, {"b", e.b}});
        } catch (const record::FormatError& e) {
            if (e.name == "nonFinite")
                throw InputError(spec::errors::nonFinite, {{"path", e.path}, {"text", e.text}});
            if (e.name == "complexKey")
                throw InputError(spec::errors::complexKey, {{"path", e.path}, {"text", e.text}});
            throw LimitError(spec::errors::tooDeep,
                             {{"limit", std::to_string(record::kMaxWalkDepth)}});
        } catch (const record::ParseError& e) {
            if (e.name == "limitDepth")
                throw LimitError(spec::errors::tooDeep,
                                 {{"limit", std::to_string(record::kMaxWalkDepth)}});
            if (e.name == "limitItems")
                throw LimitError(spec::errors::tooManyValues,
                                 {{"limit", std::to_string(uint64_t{1} << 31)}});
            // The new text is copied from the input's values as its items place them: it is JSON
            // unless those items don't describe the input's text, which no parser writes (a value
            // with a record's trailer and anything before it)
            throw InputError(spec::errors::notRecord);
        }
    }

private:
    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        a_ = std::make_unique<record::Reader>(ctx.input(spec::inputs::a).rope());
        b_ = std::make_unique<record::Reader>(ctx.input(spec::inputs::b).rope());
        if (!a_->valid() || !b_->valid()) throw InputError(spec::errors::notRecord);
        if (record::markupFormat(a_->format()) || record::markupFormat(b_->format()))
            throw InputError(spec::errors::treeXmlRecord);
        record::MergeOptions o;
        o.concatArrays = p.arrays == spec::Arrays::concat;
        o.refuseClash = p.clash == spec::Clash::refuse;
        text_ = std::make_unique<record::TextRecord>(ctx.store(), ctx.limits.outputBudget);
        run_ = std::make_unique<record::MergeRun>(*a_, *b_, o);
    }

    std::unique_ptr<record::Reader> a_, b_;
    std::unique_ptr<record::MergeRun> run_;
    std::unique_ptr<record::TextRecord> text_;
    bool written_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(record_tree_merge, Merge)

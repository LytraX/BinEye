// Delete at path (ENGINE.md, "Trees: built and changed"): every value a JSONPath finds removed, a
// member from its object, an item from its array. Any record in (JSON, YAML, TOML), a JSON record
// out (record/edit.h).
//
// - A name twice: every member of a name the path finds goes, so a shadowed member never comes
//   back to light (spec 9.1).
// - A path that finds nothing isn't an error: the tree comes out as it was (as JSON), Count 0.
//   An empty path is refused (pathEmpty); the root, `$`, can't be removed (deleteRoot).
// - YAML's aliases: the record is expanded first (record::Expansion), so each position is its own
//   value: deleting an alias leaves its anchor, deleting an anchor leaves its aliases' copies.
// - A run in steps: the path's evaluation, the edit (a scan up the items, then the walk down to
//   the changes, the rest shared or copied), then the items over the new text.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"
#include "record/edit.h"
#include "record/parse_error.h"
#include "record/select.h"

#include <map>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::record_path_delete;

#include "record/path_errors.inc"

void cancelCheck(void* ctx) {
    static_cast<OpContext*>(ctx)->checkCancel();
}

// About 64 bytes of the slice's budget a step (an item looked at, scanned or written), measured
// so a slice lasts about as long as Format JSON's over the same record (ENGINE.md, "Trees: built
// and changed")
constexpr uint64_t kBytesPerStep = 64;

void writeCount(ChunkSink& out, uint64_t n) {
    std::vector<uint8_t> mag;
    for (uint64_t c = n; c; c >>= 8) mag.push_back(static_cast<uint8_t>(c));
    std::vector<uint8_t> v;
    number::writeInteger(mag, false, v);
    out.write(v.data(), v.size());
}

class DeleteAtPath : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx.checkCancel();
        try {
            if (phase_ == Phase::Start) start(ctx);
            uint64_t steps =
                bytes == UINT64_MAX ? UINT64_MAX : std::max<uint64_t>(bytes / kBytesPerStep, 256);
            while (steps) {
                ctx.checkCancel();
                uint64_t take = std::min<uint64_t>(steps, 1u << 16);
                steps -= take;
                switch (phase_) {
                case Phase::Expand:
                    if (expansion_->step(take * kBytesPerStep)) {
                        expanded_ = expansion_->record();
                        expansion_.reset();
                        reader_ = std::make_unique<record::Reader>(expanded_);
                        beginFind();
                    }
                    break;
                case Phase::Find:
                    if (find_->step(take)) found();
                    break;
                case Phase::Edit:
                    if (edit_->step(take, text_->text())) phase_ = Phase::Index;
                    text_->checkBudget();
                    break;
                default:
                    if (text_->index(take * kBytesPerStep, ctx.out(spec::outputs::out))) {
                        writeCount(ctx.out(spec::outputs::count), count_);
                        return true;
                    }
                }
            }
            return false;
        } catch (const record::SelectError& e) {
            rethrow(e);
        } catch (const jsonpath::PathError&) {
            throw LimitError(spec::errors::pathTooMany, {});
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
    enum class Phase { Start, Expand, Find, Edit, Index };

    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        reader_ = std::make_unique<record::Reader>(ctx.input(spec::inputs::in).rope());
        if (!reader_->valid()) throw InputError(spec::errors::notRecord);
        if (record::markupFormat(reader_->format())) throw InputError(spec::errors::treeXmlRecord);
        // The path's own errors first (an empty one included: `$` is the root)
        query_ = record::checkPath(p.path);
        limits_.check = cancelCheck;
        limits_.checkArg = &ctx;
        text_ = std::make_unique<record::TextRecord>(ctx.store(), ctx.limits.outputBudget);
        if (record::hasAliases(*reader_)) {
            expansion_ =
                std::make_unique<record::Expansion>(ctx.store(), *reader_, ctx.limits.outputBudget);
            phase_ = Phase::Expand;
            return;
        }
        beginFind();
    }

    void beginFind() {
        find_ = std::make_unique<jsonpath::Evaluation>(query_, *reader_, false, limits_);
        phase_ = Phase::Find;
    }

    void found() {
        record::EditPlan plan;
        plan.remove.reserve(find_->size());
        for (size_t i = 0; i < find_->size(); ++i) plan.remove.push_back(find_->item(i));
        find_.reset();
        edit_ = std::make_unique<record::EditRun>(*reader_, std::move(plan));
        if (edit_->removesRoot()) throw InputError(spec::errors::deleteRoot);
        count_ = edit_->count();
        phase_ = Phase::Edit;
    }

    Phase phase_ = Phase::Start;
    // A record with aliases, expanded: what the reader reads then (declared first, so it
    // outlives the reader and the runs that read it)
    Rope expanded_;
    std::unique_ptr<record::Expansion> expansion_;
    std::unique_ptr<record::Reader> reader_;
    std::shared_ptr<const jsonpath::Query> query_;
    jsonpath::EvalLimits limits_;
    std::unique_ptr<jsonpath::Evaluation> find_;
    std::unique_ptr<record::EditRun> edit_;
    std::unique_ptr<record::TextRecord> text_;
    uint64_t count_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(record_path_delete, DeleteAtPath)

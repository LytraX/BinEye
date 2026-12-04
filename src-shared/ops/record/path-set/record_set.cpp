// Set at path (ENGINE.md, "Trees: built and changed"): every value a JSONPath finds in a record
// replaced by a wired value; with *Create missing*, a path that ends in a name an object hasn't
// adds the member at the object's end. Any record in (JSON, YAML, TOML), a JSON record out
// (record/edit.h): YAML's and TOML's comments and styles aren't kept.
//
// - The value is any wired type (engine/tree_value.h): a text, a number exact, a bool, bytes by
//   the bytes rule, a record's root, a list as an array. It's written once, and shared at every
//   place the path finds.
// - A name twice: the path names the last member of the name, as JSONPath's name selector does.
// - An empty path is refused (pathEmpty); `$` is the root, and Set there replaces the whole tree.
// - YAML's aliases: the record is expanded first (record::Expansion), so each position is its own
//   value: a path through an alias changes that alias only, one through its anchor the anchor only.
// - A run in steps: the path's evaluation, the value, the edit (a scan up the items, then the
//   walk down to the changes, the rest shared or copied), then the items over the new text.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/op.h"
#include "engine/tree_value.h"
#include "record/edit.h"
#include "record/parse_error.h"
#include "record/select.h"

#include <algorithm>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::record_path_set;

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

class SetAtPath : public WholeOp {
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
                case Phase::Parents:
                    if (parents_->step(take)) phase_ = Phase::Check;
                    break;
                case Phase::Check:
                    if (checkParents(take)) beginValue();
                    break;
                case Phase::Value:
                    if (value_->step(take, *valueSink_)) {
                        plan_.value = valueSink_->finish();
                        value_.reset();
                        edit_ = std::make_unique<record::EditRun>(*reader_, std::move(plan_));
                        count_ = edit_->count();
                        phase_ = Phase::Edit;
                    }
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
        } catch (const tree::Refusal& e) {
            refuse(e.name, e.values);
        } catch (const record::FormatError& e) {
            refuse(e.name, {{"path", e.path}, {"text", e.text}});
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
    enum class Phase { Start, Expand, Find, Parents, Check, Value, Edit, Index };

    [[noreturn]] void refuse(const std::string& name,
                             const std::vector<std::pair<std::string, std::string>>& v) {
        std::vector<ErrorValue> values;
        for (auto& [k, x] : v) values.push_back({k, x});
        if (name == "treeNotUtf8") throw InputError(spec::errors::treeNotUtf8);
        if (name == "treeNonFinite") throw InputError(spec::errors::treeNonFinite);
        if (name == "nonFinite") throw InputError(spec::errors::nonFinite, std::move(values));
        if (name == "complexKey") throw InputError(spec::errors::complexKey, std::move(values));
        if (name == "notRecord") throw InputError(spec::errors::notRecord);
        if (name == "tooDeep" || name == "treeDepth")
            throw LimitError(spec::errors::tooDeep,
                             {{"limit", std::to_string(record::kMaxWalkDepth)}});
        throw std::logic_error("a refusal without words: " + name);
    }

    void start(OpContext& ctx) {
        p_ = spec::readParams(ctx.params);
        reader_ = std::make_unique<record::Reader>(ctx.input(spec::inputs::in).rope());
        if (!reader_->valid()) throw InputError(spec::errors::notRecord);
        if (record::markupFormat(reader_->format())) throw InputError(spec::errors::treeXmlRecord);
        // The path's own errors first (an empty one included: `$` is the root)
        query_ = record::checkPath(p_.path);
        limits_.check = cancelCheck;
        limits_.checkArg = &ctx;
        text_ = std::make_unique<record::TextRecord>(ctx.store(), ctx.limits.outputBudget);
        store_ = &ctx.store();
        valueType_ = ctx.inputType(spec::inputs::value);
        valueRope_ = ctx.input(spec::inputs::value).rope();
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
        plan_.replace.reserve(find_->size());
        for (size_t i = 0; i < find_->size(); ++i) plan_.replace.push_back(find_->item(i));
        find_.reset();
        std::shared_ptr<const jsonpath::Query> parent;
        if (p_.create && jsonpath::splitLastName(*query_, parent, name_)) {
            parentQuery_ = parent;
            parents_ =
                std::make_unique<jsonpath::Evaluation>(parentQuery_, *reader_, false, limits_);
            phase_ = Phase::Parents;
            return;
        }
        beginValue();
    }

    // The objects the path's parent finds that haven't the name: each gets the member. About a
    // member looked at a step; true once every parent is checked
    bool checkParents(uint64_t steps) {
        while (parentAt_ < parents_->size()) {
            if (!steps) return false;
            uint64_t index = parents_->item(parentAt_++);
            record::Item it = reader_->item(index);
            if (it.kind != record::Kind::Object) continue;
            bool has = false;
            for (uint64_t k = 0; k < it.count && !has; ++k) {
                record::Item c = reader_->child(it, k);
                has = c.hasKey() && !c.complexKey() && reader_->key(c) == name_;
            }
            steps -= std::min<uint64_t>(steps, uint64_t{it.count} + 1);
            if (!has) plan_.appendTo.push_back(index);
        }
        parents_.reset();
        plan_.appendName = name_;
        plan_.appendKey = record::jsonQuoted(name_);
        return true;
    }

    void beginValue() {
        tree::BytesRule rule = p_.bytes == spec::Bytes::hex    ? tree::BytesRule::Hex
                               : p_.bytes == spec::Bytes::text ? tree::BytesRule::Text
                                                               : tree::BytesRule::Base64;
        // Its own bytes where they're JSON already: a long record value is shared, not copied
        value_ = std::make_unique<tree::ValueJson>(valueRope_, valueType_, rule, false);
        valueSink_ = std::make_unique<ChunkSink>(*store_, UINT64_MAX);
        phase_ = Phase::Value;
    }

    Phase phase_ = Phase::Start;
    spec::Params p_;
    // A record with aliases, expanded: what the reader reads then (declared first, so it
    // outlives the reader and the runs that read it)
    Rope expanded_;
    std::unique_ptr<record::Expansion> expansion_;
    std::unique_ptr<record::Reader> reader_;
    std::shared_ptr<const jsonpath::Query> query_, parentQuery_;
    jsonpath::EvalLimits limits_;
    std::unique_ptr<jsonpath::Evaluation> find_, parents_;
    std::string name_;
    size_t parentAt_ = 0;
    record::EditPlan plan_;
    ValueType valueType_ = ValueType::Bytes;
    Rope valueRope_;
    std::unique_ptr<tree::ValueJson> value_;
    std::unique_ptr<ChunkSink> valueSink_;
    std::unique_ptr<record::EditRun> edit_;
    std::unique_ptr<record::TextRecord> text_;
    Store* store_ = nullptr;
    uint64_t count_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(record_path_set, SetAtPath)

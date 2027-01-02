// Fake data: a table of made-up values as a record, a list of objects, as Parse CSV gives a table.
// The draw and the lists are fake/fake.h's; the rows are written as JSON text, and the record's
// items go over it (record/edit.h's TextRecord), so there is one writer of that layout.
//
// A whole op with no input, in steps: rows until about the step's budget is written, then the
// items. Seeded: its value is a function of its parameters alone.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "fake/fake.h"
#include "record/edit.h"

#include <algorithm>
#include <map>
#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::generate_fake_data;

// The most text a step writes, so that Cancel is quick whatever a row holds
constexpr uint64_t kStepBytes = 1u << 20;

[[noreturn]] void rethrow(const fake::Problem& p) {
    static const std::map<std::string, ErrorId> ids = {
        {"fieldsInvalid", spec::errors::fieldsInvalid},
        {"fieldsLong", spec::errors::fieldsLong},
        {"fieldsVersion", spec::errors::fieldsVersion},
        {"tooManyFields", spec::errors::tooManyFields},
        {"nameEmpty", spec::errors::nameEmpty},
        {"nameTwice", spec::errors::nameTwice},
        {"settingRange", spec::errors::settingRange},
        {"numberInvalid", spec::errors::numberInvalid},
        {"tooPrecise", spec::errors::tooPrecise},
        {"rangeReversed", spec::errors::rangeReversed},
        {"dateInvalid", spec::errors::dateInvalid},
        {"listEmpty", spec::errors::listEmpty},
        {"tooManyItems", spec::errors::tooManyItems},
        {"patternLong", spec::errors::patternLong},
        {"patternEnd", spec::errors::patternEnd},
        {"noCharacters", spec::errors::noCharacters},
        {"lowerEmpty", spec::errors::lowerEmpty},
        {"upperEmpty", spec::errors::upperEmpty},
        {"digitsEmpty", spec::errors::digitsEmpty},
        {"symbolsEmpty", spec::errors::symbolsEmpty},
        {"ownEmpty", spec::errors::ownEmpty},
        {"ownInvalid", spec::errors::ownInvalid},
        {"noLetters", spec::errors::noLetters},
        {"separatorInvalid", spec::errors::separatorInvalid},
        {"separatorLetters", spec::errors::separatorLetters},
        {"separatorNeeded", spec::errors::separatorNeeded},
        {"tooShort", spec::errors::tooShort},
    };
    std::vector<ErrorValue> values;
    for (const auto& [key, value] : p.values) values.push_back({key, value});
    throw InputError(ids.at(p.key), std::move(values));
}

class FakeData : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx.checkCancel();
        if (!table_) start(ctx);
        const uint64_t budget = std::min(bytes, kStepBytes);
        if (!written_) {
            while (at_ < rows_ && buf_.size() < budget) {
                if (at_) buf_ += ',';
                table_->row(at_++, buf_);
            }
            written_ = at_ == rows_;
            if (written_) buf_ += ']';
            record::flushText(buf_, text_->text());
            text_->checkBudget();
            // The items over the text are the other half of the work, about as long
            ctx.progress.set(at_, rows_ * 2);
            return false;
        }
        const bool done = text_->index(budget, ctx.out(spec::outputs::out));
        indexed_ = std::min(indexed_ + budget, text_->textSize());
        ctx.progress.set(rows_ + indexed_ * rows_ / text_->textSize(), rows_ * 2);
        return done;
    }

private:
    void start(OpContext& ctx) {
        const auto p = spec::readParams(ctx.params);
        rows_ = static_cast<uint64_t>(p.rows);
        try {
            table_ = std::make_unique<fake::Table>(static_cast<uint64_t>(p.seed),
                                                   ctx.params.get("country").s,
                                                   fake::readFields(p.fields));
        } catch (const fake::Problem& problem) {
            rethrow(problem);
        }
        text_ = std::make_unique<record::TextRecord>(ctx.store(), ctx.limits.outputBudget);
        buf_ = "[";
    }

    std::unique_ptr<fake::Table> table_;
    std::unique_ptr<record::TextRecord> text_;
    std::string buf_;
    uint64_t rows_ = 0, at_ = 0, indexed_ = 0;
    bool written_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(generate_fake_data, FakeData)

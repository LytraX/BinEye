// Parse TOML (task 124): TOML 1.0 text into a record (record/record.h), whose leaves are byte
// ranges of the input. The value is the input itself, shared (no byte is copied), then the
// items, then the trailer: ENGINE.md, "Records" and "Parse TOML".
//
// A whole op run in steps (WholeOp::step): the parser (record/toml_index.h, our own) copies the
// input, parses a few statements, then writes a few items a step, so a slice stays short. Vectors:
// toml-test's valid and invalid files for TOML 1.0.0, compared with its JSON and with Python's
// tomllib, and made cases.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/toml_index.h"

#include <map>
#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_toml_parse;

const std::map<std::string, ErrorId>& errorIds() {
    static const std::map<std::string, ErrorId> ids = {
        {"notUtf8Bom", spec::errors::notUtf8Bom},
        {"notUtf8Zeros", spec::errors::notUtf8Zeros},
        {"badUtf8", spec::errors::badUtf8},
        {"controlChar", spec::errors::controlChar},
        {"expectedKey", spec::errors::expectedKey},
        {"expectedEquals", spec::errors::expectedEquals},
        {"expectedValue", spec::errors::expectedValue},
        {"expectedNewline", spec::errors::expectedNewline},
        {"expectedArrayEnd", spec::errors::expectedArrayEnd},
        {"expectedInlineEnd", spec::errors::expectedInlineEnd},
        {"unclosedArray", spec::errors::unclosedArray},
        {"unclosedInline", spec::errors::unclosedInline},
        {"badHeader", spec::errors::badHeader},
        {"unterminatedString", spec::errors::unterminatedString},
        {"badEscape", spec::errors::badEscape},
        {"badNumber", spec::errors::badNumber},
        {"integerRange", spec::errors::integerRange},
        {"badDate", spec::errors::badDate},
        {"duplicateKey", spec::errors::duplicateKey},
        {"duplicateTable", spec::errors::duplicateTable},
        {"tableDefined", spec::errors::tableDefined},
        {"notATable", spec::errors::notATable},
        {"inlineFrozen", spec::errors::inlineFrozen},
        {"appendToStatic", spec::errors::appendToStatic},
        {"limitDepth", spec::errors::limitDepth},
        {"limitItems", spec::errors::limitItems},
        {"limitComments", spec::errors::limitComments},
    };
    return ids;
}

[[noreturn]] void rethrow(const record::ParseError& e) {
    std::vector<ErrorValue> values;
    for (auto& [k, v] : e.values) values.push_back({k, v});
    const ErrorId& id = errorIds().at(e.name);
    if (e.limit) throw LimitError(id, std::move(values));
    throw InputError(id, std::move(values));
}

class ParseToml : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        try {
            if (!indexer_) {
                auto p = spec::readParams(ctx.params);
                record::TomlOptions opt;
                opt.maxDepth = static_cast<uint32_t>(p.maxDepth);
                ChunkSink& out = ctx.out(spec::outputs::out);
                // The source first: the input's own chunks, no copy
                out.appendShared(in.rope());
                indexer_ = std::make_unique<record::TomlIndexer>(in.rope(), out, opt);
            }
            // At most a megabyte's work between cancel checks
            uint64_t budget = bytes;
            while (budget) {
                ctx.checkCancel();
                uint64_t take = std::min<uint64_t>(budget, 1u << 20);
                bool done = indexer_->step(take);
                ctx.progress.set(indexer_->position(), in.size());
                if (done) {
                    indexer_->finish();
                    // The comments, from the same run (task 127)
                    record::writeCommentsRecord(in.rope(), indexer_->comments().all(),
                                                record::kFormatToml, record::kDialectJson, 0,
                                                ctx.out(spec::outputs::comments));
                    return true;
                }
                budget -= take;
            }
            return false;
        } catch (const record::ParseError& e) {
            rethrow(e);
        }
    }

private:
    std::unique_ptr<record::TomlIndexer> indexer_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_toml_parse, ParseToml)

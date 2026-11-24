// Parse JSON (RFC 8259; JSONC and JSON5, task 127): JSON text into a record (record/record.h),
// whose leaves are byte ranges of the input. The value is the input itself, shared (no byte is
// copied), then the items, then the comment table (JSONC, JSON5), then the trailer: ENGINE.md,
// "Records". The Comments output is a record of the comments as strings, from the same run.
//
// A whole op, run in steps (WholeOp::step): the tokenizer (record/json_index.h) keeps its place
// between them, so a 100 MB input never holds a slice for long. Vectors: RFC 8259's examples and
// JSONTestSuite's files as inputs, the expected records from Python's json module
// (scripts/bitsmixer/json-oracle.py), run apart.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/json_index.h"

#include <map>
#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_json_parse;

const std::map<std::string, ErrorId>& errorIds() {
    static const std::map<std::string, ErrorId> ids = {
        {"empty", spec::errors::empty},
        {"notUtf8Bom", spec::errors::notUtf8Bom},
        {"notUtf8Zeros", spec::errors::notUtf8Zeros},
        {"badUtf8", spec::errors::badUtf8},
        {"expectedValue", spec::errors::expectedValue},
        {"expectedNameOrEnd", spec::errors::expectedNameOrEnd},
        {"expectedName", spec::errors::expectedName},
        {"expectedColon", spec::errors::expectedColon},
        {"expectedMemberEnd", spec::errors::expectedMemberEnd},
        {"expectedItemEnd", spec::errors::expectedItemEnd},
        {"trailingData", spec::errors::trailingData},
        {"controlChar", spec::errors::controlChar},
        {"badEscape", spec::errors::badEscape},
        {"badUnicodeEscape", spec::errors::badUnicodeEscape},
        {"numberDigit", spec::errors::numberDigit},
        {"numberLeadingZero", spec::errors::numberLeadingZero},
        {"numberEnd", spec::errors::numberEnd},
        {"badLiteral", spec::errors::badLiteral},
        {"literalEnd", spec::errors::literalEnd},
        {"unterminatedString", spec::errors::unterminatedString},
        {"unclosedObject", spec::errors::unclosedObject},
        {"unclosedArray", spec::errors::unclosedArray},
        {"limitDepth", spec::errors::limitDepth},
        {"limitItems", spec::errors::limitItems},
        {"commentNotJson", spec::errors::commentNotJson},
        {"trailingCommaNotJson", spec::errors::trailingCommaNotJson},
        {"singleQuoteNotJson", spec::errors::singleQuoteNotJson},
        {"unquotedNameNotJson", spec::errors::unquotedNameNotJson},
        {"commentStart", spec::errors::commentStart},
        {"unclosedComment", spec::errors::unclosedComment},
        {"badEscapeJson5", spec::errors::badEscapeJson5},
        {"badHexEscape", spec::errors::badHexEscape},
        {"badIdentifier", spec::errors::badIdentifier},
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

class ParseJson : public WholeOp {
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
                record::JsonOptions opt;
                opt.maxDepth = static_cast<uint32_t>(p.maxDepth);
                opt.maxItems = static_cast<uint64_t>(p.maxItems);
                opt.dialect = p.dialect == spec::Dialect::jsonc   ? record::kDialectJsonc
                              : p.dialect == spec::Dialect::json5 ? record::kDialectJson5
                                                                  : record::kDialectJson;
                dialect_ = opt.dialect;
                ChunkSink& out = ctx.out(spec::outputs::out);
                // The source first: the input's own chunks, no copy
                out.appendShared(in.rope());
                indexer_ = std::make_unique<record::JsonIndexer>(in.rope(), out, opt);
            }
            // At most a chunk at a time between cancel checks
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
                                                record::kFormatJson, dialect_, 0,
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
    std::unique_ptr<record::JsonIndexer> indexer_;
    uint8_t dialect_ = record::kDialectJson;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_json_parse, ParseJson)

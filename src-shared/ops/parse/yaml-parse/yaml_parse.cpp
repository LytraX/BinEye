// Parse YAML (task 124): YAML 1.2 text into a record (record/record.h), whose leaves are byte
// ranges of the input. The value is the input itself, shared (no byte is copied), then the
// items, then the trailer: ENGINE.md, "Records" and "Parse YAML".
//
// A whole op: the input is copied into one buffer a megabyte a step (cancellable), then
// rapidyaml parses it in one go (record/yaml_index.h), its events writing the items as each
// container closes; a cancel lands every few thousand events. Vectors: the YAML test suite's
// cases that have a JSON form, compared with that JSON, and made cases.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/yaml_index.h"

#include <map>
#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_yaml_parse;

const std::map<std::string, ErrorId>& errorIds() {
    static const std::map<std::string, ErrorId> ids = {
        {"empty", spec::errors::empty},
        {"notUtf8Bom", spec::errors::notUtf8Bom},
        {"notUtf8Zeros", spec::errors::notUtf8Zeros},
        {"badUtf8", spec::errors::badUtf8},
        {"syntax", spec::errors::syntax},
        {"unreadable", spec::errors::unreadable},
        {"invalid", spec::errors::invalid},
        {"aliasUnknown", spec::errors::aliasUnknown},
        {"aliasCycle", spec::errors::aliasCycle},
        {"tagMismatch", spec::errors::tagMismatch},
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

void cancelCheck(void* ctx) {
    static_cast<OpContext*>(ctx)->checkCancel();
}

class ParseYaml : public WholeOp {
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
                record::YamlOptions opt;
                opt.maxDepth = static_cast<uint32_t>(p.maxDepth);
                opt.maxItems = static_cast<uint64_t>(p.maxItems);
                opt.allDocuments = p.document == spec::Document::all;
                opt.check = cancelCheck;
                opt.checkArg = &ctx;
                ChunkSink& out = ctx.out(spec::outputs::out);
                // The source first: the input's own chunks, no copy
                out.appendShared(in.rope());
                indexer_ = std::make_unique<record::YamlIndexer>(in.rope(), out, opt);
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
                                                record::kFormatYaml, record::kDialectJson, 0,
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
    std::unique_ptr<record::YamlIndexer> indexer_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_yaml_parse, ParseYaml)

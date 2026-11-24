// Parse HTML (task 129): HTML text into a record (record/record.h, format 5) whose nodes are byte
// ranges of the input, as browsers build the tree (the WHATWG HTML Standard's 13.2). The value is
// the input itself, shared (no byte is copied), then the items, the parse errors and the trailer:
// ENGINE.md, "Records" and "Parse HTML".
//
// A whole op run in steps (WholeOp::step): the parser (record/html_index.h, our own) copies the
// input, checks it's UTF-8, tokenizes and builds the tree a few tokens a step, then writes it a
// few nodes a step, so a slice stays short. Malformed HTML is never refused: its parse errors are
// kept in the record. Vectors: html5lib-tests' tokenizer and the tree construction suite (the
// engine's runner, tests/html_tests.cpp), and made cases (scripts/bitsmixer/html-records.py).
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/html_index.h"

#include <map>
#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_html_parse;

const std::map<std::string, ErrorId>& errorIds() {
    static const std::map<std::string, ErrorId> ids = {
        {"notUtf8Bom", spec::errors::notUtf8Bom},
        {"notUtf8Zeros", spec::errors::notUtf8Zeros},
        {"badUtf8", spec::errors::badUtf8},
        {"badUtf16", spec::errors::badUtf16},
        {"encodingOther", spec::errors::encodingOther},
        {"limitDepth", spec::errors::limitDepth},
        {"limitItems", spec::errors::limitItems},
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

class ParseHtml : public WholeOp {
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
                record::HtmlOptions opt;
                opt.maxDepth = static_cast<uint32_t>(p.maxDepth);
                opt.maxItems = static_cast<uint64_t>(p.maxItems);
                ChunkSink& out = ctx.out(spec::outputs::out);
                // The source first: the input's own chunks, no copy
                out.appendShared(in.rope());
                indexer_ = std::make_unique<record::HtmlIndexer>(in.rope(), out, opt);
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
                    // The comments, from the same run (task 127): its comment nodes
                    record::writeCommentsRecord(in.rope(), indexer_->comments().all(),
                                                record::kFormatHtml, record::kDialectJson,
                                                indexer_->trailerFlags(),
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
    std::unique_ptr<record::HtmlIndexer> indexer_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_html_parse, ParseHtml)

// Parse XML (task 125): XML 1.0 text into a record (record/record.h) whose nodes are byte ranges
// of the input. The value is the input itself, shared (no byte is copied), then the items, then
// the trailer: ENGINE.md, "Records" and "Parse XML".
//
// A whole op run in steps (WholeOp::step): the parser (record/xml_index.h, our own) copies the
// input, checks its characters, then parses a few constructs a step, so a slice stays short.
// Vectors: the W3C XML Conformance Test Suite's valid and not-well-formed cases for XML 1.0 (fifth
// edition), compared with its canonical output, and made cases (scripts/bitsmixer/xml-oracle.py).
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/xml_index.h"

#include <map>
#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_xml_parse;

const std::map<std::string, ErrorId>& errorIds() {
    static const std::map<std::string, ErrorId> ids = {
        {"empty", spec::errors::empty},
        {"notUtf8Bom", spec::errors::notUtf8Bom},
        {"notUtf8Zeros", spec::errors::notUtf8Zeros},
        {"badUtf8", spec::errors::badUtf8},
        {"badUtf16", spec::errors::badUtf16},
        {"encodingOther", spec::errors::encodingOther},
        {"encodingMismatch", spec::errors::encodingMismatch},
        {"badEncodingName", spec::errors::badEncodingName},
        {"notChar", spec::errors::notChar},
        {"expected", spec::errors::expected},
        {"badVersion", spec::errors::badVersion},
        {"xml11", spec::errors::xml11},
        {"badStandalone", spec::errors::badStandalone},
        {"piReserved", spec::errors::piReserved},
        {"doctypePlace", spec::errors::doctypePlace},
        {"beforeRoot", spec::errors::beforeRoot},
        {"afterRoot", spec::errors::afterRoot},
        {"unterminated", spec::errors::unterminated},
        {"doubleHyphen", spec::errors::doubleHyphen},
        {"cdataEnd", spec::errors::cdataEnd},
        {"ltInAttribute", spec::errors::ltInAttribute},
        {"attributeTwice", spec::errors::attributeTwice},
        {"badCharRef", spec::errors::badCharRef},
        {"undeclaredEntity", spec::errors::undeclaredEntity},
        {"entityNotExpanded", spec::errors::entityNotExpanded},
        {"entityUnread", spec::errors::entityUnread},
        {"unparsedEntity", spec::errors::unparsedEntity},
        {"externalInAttribute", spec::errors::externalInAttribute},
        {"peInMarkup", spec::errors::peInMarkup},
        {"conditionalSection", spec::errors::conditionalSection},
        {"badPubid", spec::errors::badPubid},
        {"unclosed", spec::errors::unclosed},
        {"unclosedTag", spec::errors::unclosedTag},
        {"tagMismatch", spec::errors::tagMismatch},
        {"nsQName", spec::errors::nsQName},
        {"nsColon", spec::errors::nsColon},
        {"nsUnbound", spec::errors::nsUnbound},
        {"nsReserved", spec::errors::nsReserved},
        {"nsReservedName", spec::errors::nsReservedName},
        {"nsUndeclare", spec::errors::nsUndeclare},
        {"nsAttributeTwice", spec::errors::nsAttributeTwice},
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

class ParseXml : public WholeOp {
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
                record::XmlOptions opt;
                opt.maxDepth = static_cast<uint32_t>(p.maxDepth);
                opt.maxItems = static_cast<uint64_t>(p.maxItems);
                ChunkSink& out = ctx.out(spec::outputs::out);
                // The source first: the input's own chunks, no copy
                out.appendShared(in.rope());
                indexer_ = std::make_unique<record::XmlIndexer>(in.rope(), out, opt);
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
                                                record::kFormatXml, record::kDialectJson,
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
    std::unique_ptr<record::XmlIndexer> indexer_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_xml_parse, ParseXml)

// Parse CSV (RFC 4180): CSV text into a record (record/record.h, format 6), whose leaves are
// byte ranges of the input. The value is the input itself, shared (no byte is copied), then the
// items, then the trailer: ENGINE.md, "Records" and "Parse CSV". With a header the root is a list
// of records keyed by its names (or, as Lists, of lists, the names on Header alone), without one
// a list of lists; every value is a string.
//
// A whole op run in steps (WholeOp::step): the reader (record/csv_index.h) keeps its place at any
// byte, so a slice stays short; Detect reads its bounded sample once, at the header's line, inside
// the same run. The delimiter read with is the Chosen output, which the node shows ("semicolon",
// or "semicolon sep" when a `sep=` line declared it). Vectors: the
// expected records from Python's csv module, its header and row rules and Detect's
// (scripts/bitsmixer/csv-oracle.py), run apart.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"
#include "record/csv_index.h"

#include <map>
#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_csv_parse;

// The most bytes a step reads (or the rows' items it writes after the last byte)
constexpr uint64_t kStepBytes = 512u << 10;

const std::map<std::string, ErrorId>& errorIds() {
    static const std::map<std::string, ErrorId> ids = {
        {"notUtf8Bom", spec::errors::notUtf8Bom},
        {"badUtf8", spec::errors::badUtf8},
        {"unclosedQuote", spec::errors::unclosedQuote},
        {"quoteInField", spec::errors::quoteInField},
        {"afterQuote", spec::errors::afterQuote},
        {"fieldCountHeader", spec::errors::fieldCountHeader},
        {"fieldCountFirst", spec::errors::fieldCountFirst},
        {"duplicateName", spec::errors::duplicateName},
        {"emptyName", spec::errors::emptyName},
        {"headerPast", spec::errors::headerPast},
        {"detectTie", spec::errors::detectTie},
        {"detectNone", spec::errors::detectNone},
        {"detectOneColumn", spec::errors::detectOneColumn},
        {"sepUnknown", spec::errors::sepUnknown},
        {"sepConflict", spec::errors::sepConflict},
        {"limitDistance", spec::errors::limitDistance},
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

uint8_t delimiterOf(spec::Delimiter d) {
    switch (d) {
    case spec::Delimiter::comma:
        return ',';
    case spec::Delimiter::semicolon:
        return ';';
    case spec::Delimiter::tab:
        return '\t';
    case spec::Delimiter::pipe:
        return '|';
    default:
        return 0; // Detect
    }
}

class ParseCsv : public WholeOp {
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
                record::CsvOptions opt;
                opt.headerLine = p.header ? static_cast<uint64_t>(p.headerLine) : 0;
                opt.delimiter = delimiterOf(p.delimiter);
                opt.oneColumn = p.delimiter == spec::Delimiter::none;
                opt.lists = p.header && p.rows == spec::Rows::lists;
                header_ = p.header;
                ChunkSink& out = ctx.out(spec::outputs::out);
                // The source first: the input's own chunks, no copy
                out.appendShared(in.rope());
                indexer_ = std::make_unique<record::CsvIndexer>(in.rope(), out, opt);
            }
            // At most half a megabyte a step, whatever the slice offers: a slice of short fields
            // stays a few milliseconds long
            ctx.checkCancel();
            bool done = indexer_->step(std::min<uint64_t>(bytes, kStepBytes));
            ctx.progress.set(indexer_->position(), in.size());
            if (!done) return false;
            // The header's names as a list of text; nothing without a header (the port is hidden)
            if (header_) {
                ChunkSink& names = ctx.out(spec::outputs::names);
                list::Builder list(ctx.store(), names, ValueType::Text);
                for (const std::string& name : indexer_->names()) {
                    const uint64_t at = names.written();
                    names.write(reinterpret_cast<const uint8_t*>(name.data()), name.size());
                    list.add(at, name.size());
                }
                list.finish();
            }
            std::string chosen = record::csv::delimiterId(indexer_->delimiter());
            if (indexer_->declared()) chosen += " sep";
            ctx.out(spec::outputs::chosen)
                .write(reinterpret_cast<const uint8_t*>(chosen.data()), chosen.size());
            return true;
        } catch (const record::ParseError& e) {
            rethrow(e);
        }
    }

private:
    std::unique_ptr<record::CsvIndexer> indexer_;
    bool header_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_csv_parse, ParseCsv)

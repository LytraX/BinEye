// Format CSV (ENGINE.md, "Format CSV"): a tree as CSV text (RFC 4180), a list of records or a
// list of lists, a row a line (record/csv_write.h): the records' columns their names in the
// order first seen, a header row of them when asked; text as it is, numbers as JSON writes them,
// null empty, a record or a list in a cell as compact JSON; quotes only where a field needs them.
//
// A whole op run in steps (WholeOp::step): a few rows a step, so a 100 MB tree never holds a
// slice for long. Vectors: the expected text from Python's csv.writer (QUOTE_MINIMAL, the line
// ending asked), with the quoting rules it lacks (scripts/bitsmixer/csv-oracle.py), run apart.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/csv_write.h"

#include <algorithm>
#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::format_csv_format;

// A step's work: a cell, a name or 32 bytes written are a unit (record/csv_write.h); the most
// bytes' worth a step does
constexpr uint64_t kBytesPerUnit = 32;
constexpr uint64_t kStepBytes = 512u << 10;

uint8_t delimiterOf(spec::Delimiter d) {
    switch (d) {
    case spec::Delimiter::semicolon:
        return ';';
    case spec::Delimiter::tab:
        return '\t';
    case spec::Delimiter::pipe:
        return '|';
    default:
        return ',';
    }
}

class FormatCsv : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx.checkCancel();
        try {
            if (!run_) start(ctx);
            // At most half a megabyte's work a step, whatever the slice offers
            ctx.checkCancel();
            uint64_t work = std::max<uint64_t>(std::min(bytes, kStepBytes) / kBytesPerUnit, 64);
            return run_->step(work, ctx.out(spec::outputs::out));
        } catch (const record::CsvWriteError& e) {
            if (e.name == "notTable") throw InputError(spec::errors::notTable, {{"kind", e.what}});
            if (e.name == "firstRow") throw InputError(spec::errors::firstRow, {{"kind", e.what}});
            if (e.name == "rowNotRecord") {
                throw InputError(spec::errors::rowNotRecord, {{"path", e.path}, {"kind", e.what}});
            }
            if (e.name == "rowNotList") {
                throw InputError(spec::errors::rowNotList, {{"path", e.path}, {"kind", e.what}});
            }
            if (e.name == "nonFinite") {
                throw InputError(spec::errors::nonFinite, {{"path", e.path}, {"text", e.what}});
            }
            if (e.name == "complexKey") {
                throw InputError(spec::errors::complexKey, {{"path", e.path}, {"text", e.what}});
            }
            throw InputError(spec::errors::tooDeep,
                             {{"limit", std::to_string(record::kMaxWalkDepth)}});
        }
    }

private:
    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        reader_ = std::make_unique<record::Reader>(ctx.input(spec::inputs::in).rope());
        if (!reader_->valid()) throw InputError(spec::errors::notRecord, {});
        if (reader_->format() == record::kFormatXml) throw InputError(spec::errors::xmlTree, {});
        if (reader_->format() == record::kFormatHtml) throw InputError(spec::errors::htmlTree, {});
        record::CsvWriteOptions o;
        o.delimiter = delimiterOf(p.delimiter);
        o.header = p.header;
        o.crlf = p.lineEnding == spec::LineEnding::crlf;
        o.endLine = p.endLine;
        run_ = std::make_unique<record::CsvWriteRun>(*reader_, o);
    }

    std::unique_ptr<record::Reader> reader_;
    std::unique_ptr<record::CsvWriteRun> run_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(format_csv_format, FormatCsv)

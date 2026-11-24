// Format TOML (task 130; ENGINE.md, "Format TOML"): a data record whose root is a map as TOML 1.0
// text (record/convert.h): a table's values, then its sub-tables, then its arrays of tables;
// arrays on one line until they're long; dates and times from TOML kept. null, an integer past 64
// bits, a root that isn't a map are refused with their path. XML and HTML: XML to JSON first.
//
// A whole op run in steps (WholeOp::step): a member or an item at a time. Vectors: JSON records
// with their expected texts written by hand from TOML 1.0, each read back by Python's tomllib
// (convert-oracle.py); the round trips over the suites (suite_tests.cpp, "convert-suite").
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/convert.h"

#include <algorithm>
#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_toml_format;

constexpr uint64_t kBytesPerToken = 32;

// What a root that isn't a map is, for rootNotTable's words
std::string kindWords(const record::Item& it) {
    switch (it.kind) {
    case record::Kind::Array:
        return "a list";
    case record::Kind::String:
        return "a string";
    case record::Kind::Number:
        return "a number";
    case record::Kind::Null:
        return "null";
    default:
        return "true or false";
    }
}

class FormatToml : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx.checkCancel();
        try {
            if (!run_) start(ctx);
            uint64_t tokens =
                bytes == UINT64_MAX ? UINT64_MAX : std::max<uint64_t>(bytes / kBytesPerToken, 64);
            while (tokens) {
                ctx.checkCancel();
                uint64_t take = std::min<uint64_t>(tokens, 1u << 15);
                if (run_->step(take, ctx.out(spec::outputs::out))) return true;
                tokens -= take;
            }
            return false;
        } catch (const record::ConvertError& e) {
            const std::string& n = e.name;
            if (n == "markupTree") throw InputError(spec::errors::markupTree, {});
            if (n == "rootNotTable") {
                throw InputError(spec::errors::rootNotTable,
                                 {{"text", kindWords(reader_->root())}});
            }
            if (n == "nullValue") throw InputError(spec::errors::nullValue, {{"path", e.path}});
            if (n == "intRange")
                throw InputError(spec::errors::intRange, {{"path", e.path}, {"text", e.text}});
            if (n == "complexKey")
                throw InputError(spec::errors::complexKey, {{"path", e.path}, {"text", e.text}});
            if (n == "dupName") throw InputError(spec::errors::dupName, {{"path", e.path}});
            if (n == "loneSurrogate") {
                throw InputError(spec::errors::loneSurrogate, {{"path", e.path}, {"text", e.text}});
            }
            throw InputError(spec::errors::tooDeep,
                             {{"limit", std::to_string(record::kMaxWalkDepth)}});
        }
    }

private:
    void start(OpContext& ctx) {
        reader_ = std::make_unique<record::Reader>(ctx.input(spec::inputs::in).rope());
        if (!reader_->valid()) throw InputError(spec::errors::notRecord, {});
        run_ = std::make_unique<record::TomlRun>(*reader_);
    }

    std::unique_ptr<record::Reader> reader_;
    std::unique_ptr<record::TomlRun> run_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_toml_format, FormatToml)

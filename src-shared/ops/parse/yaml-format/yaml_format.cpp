// Format YAML (task 130; ENGINE.md, "Format YAML"): a data record (JSON and its dialects, YAML,
// TOML) as YAML 1.2 text in block style (record/convert.h). Strings are quoted only when they need
// it, a multi-line string is a literal block, numbers keep their digits; comments, tags and
// anchors aren't written. XML and HTML are refused: XML to JSON first.
//
// A whole op run in steps (WholeOp::step): a member or an item at a time. Vectors: JSON and YAML
// records with their expected texts written by hand from YAML 1.2.2 (convert-oracle.py); the
// round trips over the suites (suite_tests.cpp, "convert-suite").
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/convert.h"

#include <algorithm>
#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_yaml_format;

// A step's budget in members, from the slice's bytes
constexpr uint64_t kBytesPerToken = 32;

class FormatYaml : public WholeOp {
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
            if (e.name == "markupTree") throw InputError(spec::errors::markupTree, {});
            if (e.name == "complexKey")
                throw InputError(spec::errors::complexKey, {{"path", e.path}, {"text", e.text}});
            if (e.name == "dupName") throw InputError(spec::errors::dupName, {{"path", e.path}});
            if (e.name == "loneSurrogate") {
                throw InputError(spec::errors::loneSurrogate, {{"path", e.path}, {"text", e.text}});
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
        record::YamlWriteOptions o;
        o.indent = p.indent == spec::Indent::four ? 4 : 2;
        run_ = std::make_unique<record::YamlRun>(*reader_, o);
    }

    std::unique_ptr<record::Reader> reader_;
    std::unique_ptr<record::YamlRun> run_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_yaml_format, FormatYaml)

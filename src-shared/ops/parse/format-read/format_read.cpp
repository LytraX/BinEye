// Read format (ENGINE.md, "Read format"): bytes read by a format description (src-shared/formats/,
// run by format/interp.h) into a Fields record (record/fields.h) whose every field is a range of
// the input. Format is *Detected* or one of the descriptions; Detected takes the detection
// catalog's best match (detect/) that has one, in the badge's order: each match, then the formats
// it refines (a DOCX is a ZIP).
//
// The outputs: the fields; the parse's data errors, as a Fields record of its own (a list whose
// items are each error's range in the input, with its words), so a row marks its bytes; and the
// id of the description that ran. A parse that a data error or a limit stopped keeps what it read:
// its tree so far, marked partial, and the words in the errors. Only a format that can't be read
// at all is refused: nothing recognised, or a format with no description yet.
#include "bm_ops_gen.h"
#include "detect/detect.h"
#include "engine/format_descriptions.h"
#include "engine/op.h"
#include "format/interp.h"
#include "record/fields.h"

#include <algorithm>
#include <string>
#include <string_view>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_format_read;

// A description's id as the Format parameter's value, as gen-format-read.mjs makes it: `macho-fat`
// is `machoFat`, `pe32+` is `pe32Plus`
std::string paramValueOf(std::string_view id) {
    std::string s;
    for (char c : id) {
        if (c == '+')
            s += "-plus";
        else
            s.push_back(c);
    }
    std::string out;
    bool up = false;
    for (char c : s) {
        if (c == '-') {
            up = true;
            continue;
        }
        bool alnum = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
        if (!alnum) continue;
        if (up && c >= 'a' && c <= 'z') c = static_cast<char>(c - 'a' + 'A');
        up = false;
        out.push_back(c);
    }
    return out;
}

// The description that reads the detection catalog's format `id`, if it's one of Format's: the
// description of that id, or one whose `detects` names it (pe.bmf reads pe32 and pe32+)
const char* descriptionForDetected(const OpSpec& op, std::string_view id) {
    for (const std::string& v : op.params[0].values) {
        for (size_t k = 0; k < formats::kShippedCount; ++k) {
            if (paramValueOf(formats::kShipped[k].id) != v) continue;
            if (id == formats::kShipped[k].id) return formats::kShipped[k].id;
            auto d = formatDescription(formats::kShipped[k].id);
            if (d && std::find(d->detects.begin(), d->detects.end(), id) != d->detects.end())
                return formats::kShipped[k].id;
        }
    }
    return nullptr;
}

// The description whose parameter value is `value`, if it's one of Format's
const char* descriptionFor(const OpSpec& op, std::string_view value) {
    bool listed = false;
    for (const std::string& v : op.params[0].values) listed = listed || v == value;
    if (!listed) return nullptr;
    for (size_t k = 0; k < formats::kShippedCount; ++k) {
        if (paramValueOf(formats::kShipped[k].id) == value) return formats::kShipped[k].id;
    }
    return nullptr;
}

void cancelCheck(void* ctx) {
    static_cast<OpContext*>(ctx)->checkCancel();
}

// The errors as a Fields record: a list of the errors, each the bytes it's about with its words
// as a computed text
void writeErrors(const format::ParseResult& r, const Rope& input, OpContext& ctx) {
    record::FieldsTree t;
    record::FieldNode root;
    root.kind = record::Kind::Array;
    uint32_t list = t.add(root, record::kNoField);
    t.names.push_back("message");
    // A limit has no bytes of its own: it's placed at the field being read when it was reached
    auto add = [&](uint64_t offset, uint64_t length, const std::string& words) {
        record::FieldNode e;
        e.kind = record::Kind::Object;
        e.offset = std::min(offset, input.size());
        e.length = std::min(length, input.size() - e.offset);
        uint32_t item = t.add(e, list);
        record::FieldNode m;
        m.kind = record::Kind::String;
        m.type = record::field::kUtf8;
        m.marks = record::style::kFieldComputed;
        m.name = 0;
        m.text = true;
        m.value = static_cast<int64_t>(t.texts.size());
        m.length = words.size();
        t.texts.push_back(words);
        t.add(m, item);
    };
    for (const format::DataError& e : r.errors) add(e.offset, e.length, e.message);
    if (r.stop == format::Stop::Limit) add(r.stopAt, 0, r.message);
    record::writeFieldsRecord(t, ctx.store(), input, ctx.limits.outputBudget,
                              ctx.out(spec::outputs::errors));
}

class ReadFormat : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const Value& in = ctx.input(spec::inputs::in);
        const Rope& input = in.rope();
        const std::string& chosen = ctx.params.at(0).s;
        const char* id = nullptr;
        if (chosen == "detected") {
            detect::Result found = detect::detect(input);
            for (const detect::Match& m : found.matches) {
                // The match, then the formats it refines, nearest first
                id = descriptionForDetected(ctx.spec, m.id);
                for (size_t k = m.chain.size(); !id && k-- > 0;)
                    id = descriptionForDetected(ctx.spec, m.chain[k]);
                if (id) break;
            }
            if (!id && !found.matches.empty())
                throw InputError(spec::errors::noView, {{"format", found.matches[0].title}});
            if (!id) throw InputError(spec::errors::notRecognised);
        } else {
            id = descriptionFor(ctx.spec, chosen);
            if (!id) throw std::logic_error("Read format: no description for " + chosen);
        }
        auto desc = formatDescription(id);
        if (!desc) throw std::logic_error(std::string("Read format: no description ") + id);
        format::Limits lim;
        lim.check = cancelCheck;
        lim.checkArg = &ctx;
        format::ParseResult r = format::parse(*desc, input, lim);
        record::writeFieldsRecord(r.tree, ctx.store(), input, ctx.limits.outputBudget,
                                  ctx.out(spec::outputs::fields));
        writeErrors(r, input, ctx);
        std::string_view name(id);
        ctx.out(spec::outputs::formatName)
            .write(reinterpret_cast<const uint8_t*>(name.data()), name.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_format_read, ReadFormat)

// Format JSON (task 121; ENGINE.md, "Format JSON"): a record back into JSON text, pretty or
// minified (record/format.h). Every value of a JSON tree keeps its own source text byte for byte
// (a string's escapes, a number as written); only the whitespace between tokens is the layout's.
// A YAML or TOML tree (task 124) is written as JSON writes its values: strings quoted with JSON's
// escapes, numbers as JSON writes them, date-times as strings, aliases as their anchors' values;
// .inf, nan and a name that is a mapping or a list are refused with their path. A Query's matches
// (a root with no bytes of its own) come out as an array.
//
// A whole op run in steps (WholeOp::step): a token at a time, so a 100 MB tree never holds a slice
// for long. Vectors: records from Python's json module (json-oracle.py), the expected text from
// json-oracle.py's own layout of json's tokens by their spans.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "core/number.h"
#include "engine/op.h"
#include "record/format.h"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_json_format;

// A step's budget in tokens, from the slice's bytes (a token is a value or a name, its bytes
// copied, and the whitespace around it)
constexpr uint64_t kBytesPerToken = 32;

// A list (task 131; bitsmixer-lists.md 4) as a JSON array: a text as a string with JSON's escapes,
// a number as JSON writes it (an integer's digits; a float's shortest digits that read back the
// same, with ".0" when they'd read as an integer), a bool as true or false, bytes as a Base64
// string only when asked. The layout is the record's: one item a line when pretty, "[]" when
// empty.
class ListJson {
public:
    ListJson(const Rope& v, bool pretty, std::string indent, bool base64)
        : list_(v), pretty_(pretty), indent_(std::move(indent)), base64_(base64) {}

    // About `items` items; true at the end
    bool step(uint64_t items, ChunkSink& out) {
        uint64_t n = list_.count();
        if (next_ == 0 && !open_) {
            out.write(reinterpret_cast<const uint8_t*>("["), 1);
            open_ = true;
        }
        for (; next_ < n && items; ++next_, --items) {
            std::string s = next_ ? "," : "";
            if (pretty_) s += "\n" + indent_;
            s += item(next_);
            out.write(reinterpret_cast<const uint8_t*>(s.data()), s.size());
        }
        if (next_ < n) return false;
        std::string end = pretty_ && n ? "\n]" : "]";
        out.write(reinterpret_cast<const uint8_t*>(end.data()), end.size());
        return true;
    }

private:
    std::string path(uint64_t i) const { return "$[" + std::to_string(i) + "]"; }

    std::string item(uint64_t i) {
        std::vector<uint8_t> b = list_.itemBytes(i);
        switch (list_.itemType()) {
        case ValueType::Text:
            return record::jsonQuoted(
                std::string_view(reinterpret_cast<const char*>(b.data()), b.size()));
        case ValueType::Bool:
            return !b.empty() && b[0] ? "true" : "false";
        case ValueType::Number: {
            number::ReadResult r = number::read(b);
            if (r.why == "numberKind")
                throw InputError(engine_errors::numberKind, {{"kind", std::to_string(r.kind)}});
            if (!r.why.empty()) throw InputError(engine_errors::numberInvalid, {});
            std::string t = number::text(b);
            if (r.value.kind == number::Kind::Float) {
                if (!std::isfinite(r.value.f))
                    throw InputError(spec::errors::nonFinite, {{"path", path(i)}, {"text", t}});
                if (t.find_first_of(".en") == std::string::npos) t += ".0";
            }
            return t;
        }
        default:
            if (!base64_) throw InputError(spec::errors::bytesItem, {{"path", path(i)}});
            return "\"" + base64(b) + "\"";
        }
    }

    static std::string base64(const std::vector<uint8_t>& b) {
        static const char* a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        std::string out;
        size_t i = 0;
        for (; i + 3 <= b.size(); i += 3) {
            uint32_t v = (uint32_t{b[i]} << 16) | (uint32_t{b[i + 1]} << 8) | b[i + 2];
            out += a[v >> 18];
            out += a[(v >> 12) & 63];
            out += a[(v >> 6) & 63];
            out += a[v & 63];
        }
        if (b.size() - i == 1) {
            uint32_t v = uint32_t{b[i]} << 16;
            out += a[v >> 18];
            out += a[(v >> 12) & 63];
            out += "==";
        } else if (b.size() - i == 2) {
            uint32_t v = (uint32_t{b[i]} << 16) | (uint32_t{b[i + 1]} << 8);
            out += a[v >> 18];
            out += a[(v >> 12) & 63];
            out += a[(v >> 6) & 63];
            out += '=';
        }
        return out;
    }

    list::Reader list_;
    bool pretty_;
    std::string indent_;
    bool base64_;
    uint64_t next_ = 0;
    bool open_ = false;
};

class FormatJson : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx.checkCancel();
        try {
            if (!run_ && !list_) start(ctx);
            uint64_t tokens =
                bytes == UINT64_MAX ? UINT64_MAX : std::max<uint64_t>(bytes / kBytesPerToken, 64);
            while (tokens) {
                ctx.checkCancel();
                uint64_t take = std::min<uint64_t>(tokens, 1u << 15);
                if (list_ ? list_->step(take, ctx.out(spec::outputs::out))
                          : run_->step(take, ctx.out(spec::outputs::out)))
                    return true;
                tokens -= take;
            }
            return false;
        } catch (const record::FormatError& e) {
            if (e.name == "nonFinite") {
                throw InputError(spec::errors::nonFinite, {{"path", e.path}, {"text", e.text}});
            }
            if (e.name == "complexKey") {
                throw InputError(spec::errors::complexKey, {{"path", e.path}, {"text", e.text}});
            }
            throw InputError(spec::errors::tooDeep,
                             {{"limit", std::to_string(record::kMaxWalkDepth)}});
        }
    }

private:
    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        const Rope& in = ctx.input(spec::inputs::in).rope();
        std::string indent = p.indent == spec::Indent::four  ? "    "
                             : p.indent == spec::Indent::tab ? "\t"
                                                             : "  ";
        if (list::readInfo(in)) {
            // A list (task 131): a JSON array of its items
            list_ = std::make_unique<ListJson>(in, p.style == spec::Style::pretty, indent,
                                               p.bytesItems == spec::BytesItems::base64);
            return;
        }
        reader_ = std::make_unique<record::Reader>(in);
        if (!reader_->valid()) throw InputError(spec::errors::notRecord, {});
        // XML's tree isn't JSON's (task 125): elements, attributes and mixed content map onto JSON
        // in several ways, none of them the one
        if (reader_->format() == record::kFormatXml) throw InputError(spec::errors::xmlTree, {});
        // HTML (task 129): as XML
        if (reader_->format() == record::kFormatHtml) throw InputError(spec::errors::htmlTree, {});
        record::FormatOptions o;
        o.pretty = p.style == spec::Style::pretty;
        o.indent = p.indent == spec::Indent::four  ? "    "
                   : p.indent == spec::Indent::tab ? "\t"
                                                   : "  ";
        run_ = std::make_unique<record::FormatRun>(*reader_, o);
    }

    std::unique_ptr<record::Reader> reader_;
    std::unique_ptr<record::FormatRun> run_;
    std::unique_ptr<ListJson> list_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_json_format, FormatJson)

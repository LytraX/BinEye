// Detect encoding (ENGINE.md, "Detect encoding"): which of the table's encodings bytes
// are in, from their first 64 KiB (text/detect.h, the method and its words).
// - Encoding: the best candidate's id, as a text (what Decode text's encoding takes);
// - Candidates: a record (record/match_record.h's shape: an array of objects), each candidate's
//   encoding, score (0 to 100), errors and why, best first; each object's range is the bytes read,
//   so a Tree view's row marks them in the input's views;
// - Found (internal): false when the detector named no encoding (an empty input, or its
//   "no encoding reads it as text": UTF-8's reading with score 0). A Text view's Auto reads it and
//   Encoding, never the record, which shares the whole input.
// Only the window is read: a value of any size costs its first 64 KiB.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/json_index.h"
#include "record/match_record.h"
#include "text/codec.h"
#include "text/detect.h"

#include <algorithm>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_encoding_detect;

bool validUtf8Sample(const std::vector<uint8_t>& head, bool truncated) {
    struct Check {
        bool valid = true;
        void codePoint(uint32_t cp) {
            if ((cp < 32 && cp != '\t' && cp != '\r' && cp != '\n') || (cp >= 0x7f && cp <= 0x9f))
                valid = false;
        }
        void invalid(const uint8_t*, size_t, uint64_t) { valid = false; }
    } check;
    text::Decoder decoder(*text::findEncoding("utf-8"));
    decoder.push(head.data(), head.size(), check);
    if (!truncated) decoder.end(check);
    return check.valid;
}

bool looksLikeJson(OpContext& ctx, const Value& in) {
    try {
        ChunkSink scratch(ctx.store());
        scratch.appendShared(in.rope());
        record::JsonIndexer json(in.rope(), scratch, {});
        while (!json.step(text::detect::kWindow)) {
            ctx.checkCancel();
        }
        json.finish();
        return true;
    } catch (const record::ParseError&) {
        return false;
    }
}

class DetectEncoding : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const Value& in = ctx.input(spec::inputs::in);
        uint64_t size = in.size();
        size_t n = static_cast<size_t>(std::min<uint64_t>(size, text::detect::kWindow));
        std::vector<uint8_t> head(n);
        if (n) in.read(0, n, head.data());
        text::detect::Result r = text::detect::detect(head.data(), n, size > n);
        std::string best = r.candidates.empty() ? "utf-8" : r.candidates[0].encoding->id;
        ctx.out(spec::outputs::encoding)
            .write(reinterpret_cast<const uint8_t*>(best.data()), best.size());
        bool found = !r.candidates.empty() && r.candidates[0].score > 0;
        ctx.out(spec::outputs::found).put(found ? 1 : 0);
        if (n && validUtf8Sample(head, size > n)) {
            const std::string_view content = size == n && looksLikeJson(ctx, in) ? "json" : "text";
            ctx.out(spec::outputs::content)
                .write(reinterpret_cast<const uint8_t*>(content.data()), content.size());
        }
        record::MatchRecord rec(ctx.store(), in.rope(), ctx.limits.outputBudget);
        for (const auto& c : r.candidates) {
            rec.beginMatch(0, n);
            rec.string("encoding", c.encoding->id);
            rec.number("score", static_cast<uint64_t>(c.score));
            rec.number("errors", c.errors);
            rec.string("why", c.why);
            rec.endMatch();
        }
        rec.finish(ctx.out(spec::outputs::candidates));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_encoding_detect, DetectEncoding)

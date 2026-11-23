// Fix mojibake (task 135; ENGINE.md, "Fix mojibake"): text that was bytes in one encoding read with
// another, read back (text/mojibake.h: the steps, the badness, the words). Two outputs: the text,
// fixed or as it was, and what was fixed in words.
//
// - Wrong encoding: Auto (its list) or one chosen; Right encoding: UTF-8 or one chosen.
// - The whole text is one unit: each step encodes all of it. A text that isn't valid UTF-8 (it
//   can't come from a `text` port, but a fuzzer sends anything) is read as WHATWG's UTF-8 decode
//   reads it, U+FFFD per error unit.
// A whole op: the text is read whole (at most 256 MiB, maxInput), a cancel lands between the
// candidates.
#include "bm_ops_gen.h"
#include "core/op.h"
#include "text/codec.h"
#include "text/mojibake.h"

#include <string>
#include <vector>

namespace {

using namespace bm;
namespace spec = bm::ops::text_encoding_fix_mojibake;

struct Collect {
    std::vector<uint32_t>* out;
    void codePoint(uint32_t cp) { out->push_back(cp); }
    void invalid(const uint8_t*, size_t, uint64_t) { out->push_back(0xFFFD); }
};

class FixMojibake : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const Value& in = ctx.input(spec::inputs::in);
        // The text's code points, read in blocks
        std::vector<uint32_t> cps;
        cps.reserve(static_cast<size_t>(in.size()));
        {
            text::Decoder d(*text::findEncoding("utf-8"));
            Collect c{&cps};
            std::vector<uint8_t> buf;
            for (uint64_t at = 0; at < in.size();) {
                size_t n = static_cast<size_t>(std::min<uint64_t>(1u << 20, in.size() - at));
                buf.resize(n);
                in.read(at, n, buf.data());
                d.push(buf.data(), n, c);
                at += n;
                ctx.checkCancel();
            }
            d.end(c);
        }
        std::vector<const text::Encoding*> wrong;
        if (p.wrong != "auto") wrong.push_back(text::findEncoding(p.wrong));
        const text::Encoding& right = *text::findEncoding(p.right);
        text::mojibake::Fixed f =
            text::mojibake::fix(cps, wrong, right, [&] { ctx.checkCancel(); });
        // The text: as it came when nothing was fixed, else the fixed one's UTF-8
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (f.steps.empty()) {
            std::vector<uint8_t> buf;
            for (uint64_t at = 0; at < in.size();) {
                size_t n = static_cast<size_t>(std::min<uint64_t>(1u << 20, in.size() - at));
                buf.resize(n);
                in.read(at, n, buf.data());
                out.write(buf.data(), n);
                at += n;
            }
        } else {
            SinkWriter w(out);
            uint8_t b[4];
            for (uint32_t cp : f.cps) w.write(b, text::utf8Of(cp, b));
            w.flush();
        }
        std::string what = text::mojibake::describe(f, right);
        ctx.out(spec::outputs::what)
            .write(reinterpret_cast<const uint8_t*>(what.data()), what.size());
    }
};

} // namespace

BM_OP(text_encoding_fix_mojibake, FixMojibake)

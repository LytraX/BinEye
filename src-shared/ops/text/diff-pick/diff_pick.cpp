// A Diff monitor's outputs (internal: the page adds it for every Diff, its outputs are the
// monitor's): the line diff's Same and Changes when they're wired and both values read as text
// (each gate wired and true, or not wired: a text), else the byte diff's. A Diff in Lines or Bytes
// wires only its one diff; in Auto on bytes, both, and the same gates, so the one not chosen
// reads nothing and its outputs are only passed over. Lines (internal) says which answered, for
// the view.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_diff_pick;

void copy(OpContext& ctx, size_t from, size_t to) {
    const Value& v = ctx.input(from);
    std::vector<uint8_t> bytes(static_cast<size_t>(v.size()));
    if (!bytes.empty()) v.read(0, bytes.size(), bytes.data());
    ctx.out(to).write(bytes.data(), bytes.size());
}

class DiffPick : public WholeOp {
public:
    void run(OpContext& ctx) override {
        bool lines = ctx.input(spec::inputs::linesSame).present();
        for (size_t gate : {spec::inputs::textA, spec::inputs::textB}) {
            const Value& g = ctx.input(gate);
            uint8_t on = 0;
            if (g.present() && g.size()) g.read(0, 1, &on);
            if (g.present() && !on) lines = false;
        }
        copy(ctx, lines ? spec::inputs::linesSame : spec::inputs::bytesSame, spec::outputs::same);
        copy(ctx, lines ? spec::inputs::linesChanges : spec::inputs::bytesChanges,
             spec::outputs::changes);
        ctx.out(spec::outputs::lines).put(lines ? 1 : 0);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_diff_pick, DiffPick)

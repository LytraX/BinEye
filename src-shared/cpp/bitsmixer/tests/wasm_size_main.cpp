// The engine alone in WebAssembly, for the size report (scripts/bitsmixer/wasm-size.mjs): one
// exported entry that reaches the store, the evaluator with its sliced executor (the web's), and
// every op through the table, so the linker keeps them all and nothing else.
#include "engine/evaluator.h"
#include "engine/run.h"
#include "core/store.h"

#include <emscripten/emscripten.h>

using namespace bineye;
using namespace bineye::bitsmixer;

extern "C" EMSCRIPTEN_KEEPALIVE int bm_size_probe(int index, const uint8_t* data, int size) {
    static Store* store = new Store(StoreConfig{});
    static SlicedExecutor* exec = new SlicedExecutor();
    static Evaluator* ev = new Evaluator(*store, *exec);
    const auto& table = opTable();
    if (index < 0 || static_cast<size_t>(index) >= table.size()) return -1;
    const OpSpec& spec = table[static_cast<size_t>(index)];
    try {
        // One op on its own, then the same op in a graph
        RunInputs in{{"in", ropeFromBytes(*store, data, static_cast<size_t>(size))}};
        RunResult r = runOp(*store, spec, {}, in);
        Graph g;
        Node input;
        input.id = "in";
        input.kind = Node::Kind::Input;
        input.value = InputValue::bytes(*store, data, static_cast<size_t>(size));
        g.addNode(input);
        Node op;
        op.id = "op";
        op.op = spec.id;
        g.addNode(op);
        g.connect({{"in", "out"}, {"op", spec.inputs.empty() ? "in" : spec.inputs[0].id}});
        ev->load(g);
        Request rq;
        rq.node = "op";
        TicketPtr t = ev->request(rq);
        while (!t->done() && exec->pump(16)) {
        }
        return static_cast<int>(r.outputs.empty() ? 0 : r.outputs[0].size()) +
               static_cast<int>(t->window().size());
    } catch (const OpError&) {
        return -2;
    }
}

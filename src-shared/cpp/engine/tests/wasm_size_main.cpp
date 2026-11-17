// The engine alone in WebAssembly, for the size report (scripts/bitsmixer/wasm-size.mjs): one
// exported entry that reaches the store and every op through the table, so the linker keeps them
// all and nothing else.
#include "core/run.h"
#include "core/store.h"

#include <emscripten/emscripten.h>

using namespace bm;

extern "C" EMSCRIPTEN_KEEPALIVE int bm_size_probe(int index, const uint8_t* data, int size) {
    static Store* store = new Store(StoreConfig{});
    const auto& table = opTable();
    if (index < 0 || static_cast<size_t>(index) >= table.size()) return -1;
    try {
        RunInputs in{{"in", ropeFromBytes(*store, data, static_cast<size_t>(size))}};
        RunResult r = runOp(*store, table[static_cast<size_t>(index)], {}, in);
        return static_cast<int>(r.outputs.empty() ? 0 : r.outputs[0].size());
    } catch (const OpError&) {
        return -2;
    }
}

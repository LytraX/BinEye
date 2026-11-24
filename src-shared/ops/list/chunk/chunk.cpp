// Chunk (task 131; bitsmixer-lists.md 3): bytes cut into chunks of one size, in order, the last one
// shorter when the size doesn't divide the input. No standard; the vectors are made by
// scripts/bitsmixer/list-oracle.py.
//
// The list shares its input as its payload (list::kSource) and needs no index: its items are a
// stride (list.h), so a 2 GB input in chunks of 1 byte is the input and 64 bytes of trailer.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_split_chunk;

class ChunkList : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const Value& in = ctx.input(spec::inputs::in);
        uint64_t n = in.size(), size = static_cast<uint64_t>(p.size);
        uint64_t count = n ? (n - 1) / size + 1 : 0;
        if (count > list::kMaxItems) {
            throw LimitError(engine_errors::limitItems, {{"max", std::to_string(list::kMaxItems)}});
        }
        ChunkSink& out = ctx.out(spec::outputs::out);
        out.appendShared(in.rope());
        list::Info info;
        info.item = ValueType::Bytes;
        info.flags = list::kSource;
        info.count = count;
        info.indexOffset = n;
        if (count) {
            info.stride = size;
            info.lastLength = n - (count - 1) * size;
        }
        uint8_t t[list::kTrailer];
        list::writeTrailer(t, info);
        out.write(t, sizeof t);
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_split_chunk, ChunkList)

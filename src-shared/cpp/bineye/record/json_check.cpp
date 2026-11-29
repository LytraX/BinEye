#include "json_check.h"

#include "json_index.h"
#include "tree_record.h"

#include "core/chunk_sink.h"
#include "core/rope.h"
#include "core/store.h"

#include <algorithm>

namespace bineye::record {

bool isStrictJson(std::string_view bytes, uint32_t maxDepth) {
    // JsonIndexer skips a byte order mark, as Parse JSON does for a file; JSON.parse, given the
    // text, doesn't
    if (bytes.size() >= 3 && static_cast<uint8_t>(bytes[0]) == 0xEF &&
        static_cast<uint8_t>(bytes[1]) == 0xBB && static_cast<uint8_t>(bytes[2]) == 0xBF)
        return false;
    // A store of its own, in memory: the text and its items, a few times the text's size
    StoreConfig config;
    config.spill = false;
    config.memoryBudget = std::max<uint64_t>(64ull << 20, uint64_t(bytes.size()) * 8);
    Store store(config);
    try {
        Rope in =
            ropeFromBytes(store, reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size());
        ChunkSink sink(store);
        sink.appendShared(in);
        JsonOptions options;
        options.maxDepth = maxDepth;
        options.dialect = kDialectJson;
        JsonIndexer reader(in, sink, options);
        while (!reader.step(1u << 20)) {
        }
        reader.finish();
        Rope items = sink.finish();
        return true;
    } catch (const ParseError&) {
        return false;
    } catch (...) {
        // Out of memory, or the store's own refusal: not a text this check accepts
        return false;
    }
}

bool isUtf8(std::string_view bytes) {
    return validUtf8(bytes);
}

} // namespace bineye::record

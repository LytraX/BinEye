// Parse YAML and Parse TOML (record/yaml_index.h, record/toml_index.h) under libFuzzer +
// AddressSanitizer (task 124): built twice, as `bm-fuzz-yaml` (BM_FUZZ_YAML) and `bm-fuzz-toml`.
// The fuzzer's first byte picks the options (YAML: Document All or First), the rest is the text.
// It's parsed in steps of a size the text's length picks; the record must be valid; every item is
// read raw and through the reader (an alias followed), with its name, its text and its number as
// JSON writes it; Format JSON writes it, minified and pretty; JSONPath's `$..*` runs on it in
// steps, then the Query node's record of it; the root, a container, is written as a sub-record (a
// pin's) and read back. The rules: no crash, no leak, no hang, and no exception but the typed ones
// (ParseError, FormatError, PathError, and OpError: the alias limit, the store's and the sink's).
#include "core/chunk_sink.h"
#include "core/errors.h"
#include "core/store.h"
#include "record/format.h"
#include "record/jsonpath.h"
#include "record/query.h"
#include "record/select.h"
#ifdef BM_FUZZ_YAML
#include "record/yaml_index.h"
#else
#include "record/toml_index.h"
#endif

#include <cstdlib>
#include <cstring>
#include <string_view>
#include <vector>

using namespace bm;

namespace {

Store* gStore = nullptr;

void closeStore() {
    if (gStore && gStore->stats().chunksLive == 0) {
        delete gStore;
        gStore = nullptr;
    }
}

Store& store() {
    static Store* s = [] {
        StoreConfig c;
        c.memoryBudget = 16u << 20;
        c.chunkSize = 4u << 10; // small: the text and the items cross chunks
        c.spill = false;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 1) return 0;
    uint8_t mode = data[0];
    const uint8_t* text = data + 1;
    size_t len = size - 1;
    uint64_t budget = 1 + len % 61;
    try {
        Rope in = ropeFromBytes(store(), text, len);
        ChunkSink sink(store(), 8u << 20);
        sink.appendShared(in);
#ifdef BM_FUZZ_YAML
        record::YamlOptions opt;
        opt.maxDepth = 64;
        opt.maxItems = 100000;
        opt.allDocuments = (mode & 1) != 0;
        record::YamlIndexer ix(in, sink, opt);
#else
        (void)mode;
        record::TomlOptions opt;
        opt.maxDepth = 64;
        opt.maxItems = 100000;
        record::TomlIndexer ix(in, sink, opt);
#endif
        while (!ix.step(budget)) {
        }
        ix.finish();
        Rope rec = sink.finish();
        record::Reader r(rec);
        if (!r.valid()) std::abort(); // a record the parser wrote is always one
        // Every item, raw and followed
        for (uint64_t i = 0; i < r.itemCount(); ++i) {
            record::Item raw = r.rawItem(i);
            record::Item it = r.item(i);
            if (raw.kind != record::Kind::Alias && raw.kind != it.kind) std::abort();
            if (it.kind == record::Kind::Alias) std::abort(); // an alias is always followed
            (void)r.key(it);
            (void)r.text(it);
            (void)r.numberText(it);
        }
        for (bool pretty : {false, true}) {
            try {
                ChunkSink fs(store(), 8u << 20);
                record::FormatOptions fo;
                fo.pretty = pretty;
                record::FormatRun fmt(r, fo);
                while (!fmt.step(budget, fs)) {
                }
                (void)fs.finish();
            } catch (const record::FormatError&) {
            }
        }
        try {
            auto q = jsonpath::parse("$..*");
            jsonpath::EvalLimits lim;
            lim.maxNodes = 100000;
            lim.maxSteps = 200000;
            jsonpath::Evaluation ev(q, r, true, lim);
            while (!ev.step(budget)) {
            }
            ChunkSink qs(store(), 8u << 20);
            record::QueryRun run(r, q, lim);
            while (!run.step(budget, qs)) {
            }
            Rope qrec = qs.finish();
            record::Reader qr(qrec);
            if (!qr.valid() || qr.root().count != ev.size()) std::abort();
        } catch (const jsonpath::PathError&) {
        }
        record::Item root = r.root();
        if (root.container()) {
            ChunkSink sub(store(), 8u << 20);
            record::writeSubRecord(r, r.trailer().root, sub);
            Rope s = sub.finish();
            record::Reader sr(s);
            if (!sr.valid()) std::abort();
            for (uint64_t i = 0; i < sr.itemCount(); ++i) (void)sr.text(sr.item(i));
        }
    } catch (const record::ParseError&) {
    } catch (const record::SelectError&) {
    } catch (const OpError&) {
        // The alias limit, or a limit of the store or the sink
    }
    return 0;
}

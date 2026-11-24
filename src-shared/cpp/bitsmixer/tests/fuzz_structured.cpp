// Parse YAML and Parse TOML (record/yaml_index.h, record/toml_index.h) under libFuzzer +
// AddressSanitizer (task 124): built as `bm-fuzz-yaml` (BM_FUZZ_YAML) and `bm-fuzz-toml`, and as
// `bm-fuzz-json5` (BM_FUZZ_JSON5, task 127: Parse JSON's tokenizer in its three dialects).
// The fuzzer's first byte picks the options (YAML: Document All or First; JSON: the dialect), the
// rest is the text.
// It's parsed in steps of a size the text's length picks; the record must be valid; every item is
// read raw and through the reader (an alias followed), with its name, its text and its number as
// JSON writes it; Format JSON writes it, minified and pretty; JSONPath's `$..*` runs on it in
// steps, then the Query node's record of it; the root, a container, is written as a sub-record (a
// pin's) and read back. The comments (task 127): the table holds what the parser found, in file
// order, each inside the source and starting with its marker; the Comments output is a record of
// as many strings, each with the same range. The rules: no crash, no leak, no hang, and no
// exception but the typed ones (ParseError, FormatError, PathError, and OpError: the alias limit,
// the store's and the sink's).
#include "core/chunk_sink.h"
#include "engine/errors.h"
#include "core/store.h"
#include "record/comments.h"
#include "record/format.h"
#include "record/jsonpath.h"
#include "record/query.h"
#include "record/select.h"
#if defined(BM_FUZZ_YAML)
#include "record/yaml_index.h"
#elif defined(BM_FUZZ_JSON5)
#include "record/json_index.h"
#else
#include "record/toml_index.h"
#endif

#include <cstdlib>
#include <cstring>
#include <string_view>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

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
#if defined(BM_FUZZ_YAML)
        record::YamlOptions opt;
        opt.maxDepth = 64;
        opt.maxItems = 100000;
        opt.allDocuments = (mode & 1) != 0;
        record::YamlIndexer ix(in, sink, opt);
        constexpr uint16_t format = record::kFormatYaml;
        const uint8_t dialect = record::kDialectJson;
#elif defined(BM_FUZZ_JSON5)
        record::JsonOptions opt;
        opt.maxDepth = 64;
        opt.maxItems = 100000;
        opt.dialect = static_cast<uint8_t>(mode % 3);
        const uint8_t dialect = opt.dialect;
        record::JsonIndexer ix(in, sink, opt);
        constexpr uint16_t format = record::kFormatJson;
#else
        (void)mode;
        record::TomlOptions opt;
        opt.maxDepth = 64;
        opt.maxItems = 100000;
        record::TomlIndexer ix(in, sink, opt);
        constexpr uint16_t format = record::kFormatToml;
        const uint8_t dialect = record::kDialectJson;
#endif
        while (!ix.step(budget)) {
        }
        ix.finish();
        Rope rec = sink.finish();
        record::Reader r(rec);
        if (!r.valid()) std::abort(); // a record the parser wrote is always one
        // The comments: the table is what the parser found, in file order, inside the source
        const std::vector<record::Comment>& found = ix.comments().all();
        if (r.commentCount() != found.size() || r.dialect() != dialect) std::abort();
        uint64_t after = 0;
        for (uint64_t i = 0; i < found.size(); ++i) {
            record::Comment c = r.comment(i);
            if (c.offset != found[i].offset || c.length != found[i].length || c.offset < after ||
                c.length < 1 || c.offset + c.length > len || c.textLength() > c.length) {
                std::abort();
            }
            after = c.offset + c.length;
            char marker = format == record::kFormatJson ? '/' : '#';
            if (r.bytes(c.offset, 1) != std::string(1, marker)) std::abort();
        }
        {
            ChunkSink cs(store(), 8u << 20);
            record::writeCommentsRecord(in, found, format, dialect, 0, cs);
            Rope crec = cs.finish();
            record::Reader cr(crec);
            if (!cr.valid() || cr.root().count != found.size() || cr.commentCount() != 0)
                std::abort();
            for (uint64_t k = 0; k < found.size(); ++k) {
                record::Item it = cr.child(cr.root(), k);
                if (it.kind != record::Kind::String || it.offset != found[k].offset) std::abort();
                (void)cr.text(it);
            }
        }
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

// JSONPath (record/jsonpath.h) under libFuzzer + AddressSanitizer (task 120): the fuzzer's bytes up
// to the first zero byte are a query, the rest a JSON document. The query is parsed; the document
// read into a record by Parse JSON's tokenizer; the query run on it with small limits, with every
// match's normalized path; the first match that's a container written as a sub-record (a pin's)
// and read back. The rules: no crash, no leak, no hang, and no exception but the typed ones
// (PathError, ParseError, LimitError, FormatError).
//
// Task 121: the query runs again in steps of a budget the document's length picks (1 to 64), and
// must find the same nodes; then as the Query node runs it (record/query.h), and its record goes
// through Format (record/format.h), minified and pretty, with every query of the query's result
// read back: a valid record, its root an array of the matches.
#include "core/chunk_sink.h"
#include "engine/errors.h"
#include "core/store.h"
#include "record/format.h"
#include "record/json_index.h"
#include "record/jsonpath.h"
#include "record/query.h"
#include "record/select.h"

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
        c.chunkSize = 4u << 10; // small: tokens and items cross chunks
        c.spill = false;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    const uint8_t* zero = static_cast<const uint8_t*>(std::memchr(data, 0, size));
    size_t qlen = zero ? static_cast<size_t>(zero - data) : size;
    std::string_view query(reinterpret_cast<const char*>(data), qlen);
    std::shared_ptr<const jsonpath::Query> q;
    try {
        q = jsonpath::parse(query);
        (void)jsonpath::charPosition(query, qlen);
    } catch (const jsonpath::PathError&) {
        return 0;
    }
    if (!zero) return 0;
    const uint8_t* doc = zero + 1;
    size_t dlen = size - qlen - 1;
    try {
        Rope in = ropeFromBytes(store(), doc, dlen);
        ChunkSink sink(store(), 8u << 20);
        sink.appendShared(in);
        record::JsonOptions opt;
        opt.maxDepth = 64;
        opt.maxItems = 100000;
        record::JsonIndexer ix(in, sink, opt);
        while (!ix.step(4096)) {
        }
        ix.finish();
        Rope rec = sink.finish();
        record::Reader r(rec);
        if (!r.valid()) std::abort(); // a record the tokenizer wrote is always one
        jsonpath::EvalLimits lim;
        lim.maxNodes = 100000;
        lim.maxSteps = 200000;
        auto found = jsonpath::evaluate(*q, r, true, lim);
        for (const auto& m : found) {
            if (m.item >= r.itemCount() || m.path.empty() || m.path[0] != '$') std::abort();
        }
        // In steps: the same nodes
        uint64_t budget = 1 + dlen % 64;
        {
            jsonpath::Evaluation ev(q, r, true, lim);
            while (!ev.step(budget)) {
            }
            if (ev.size() != found.size()) std::abort();
            for (size_t i = 0; i < found.size(); ++i) {
                if (ev.item(i) != found[i].item || ev.path(i) != found[i].path) std::abort();
            }
        }
        // The Query node's record, and Format of it
        {
            ChunkSink qs(store(), 8u << 20);
            record::QueryRun run(r, q, lim);
            while (!run.step(budget, qs)) {
            }
            Rope qrec = qs.finish();
            record::Reader qr(qrec);
            if (!qr.valid() || qr.root().kind != record::Kind::Array ||
                qr.root().count != found.size())
                std::abort();
            for (bool pretty : {false, true}) {
                ChunkSink fs(store(), 8u << 20);
                record::FormatOptions fo;
                fo.pretty = pretty;
                record::FormatRun fmt(qr, fo);
                while (!fmt.step(budget, fs)) {
                }
                Rope text = fs.finish();
                if (text.size() < 2) std::abort(); // at least []
            }
        }
        if (!found.empty() && r.item(found[0].item).container()) {
            ChunkSink sub(store(), 8u << 20);
            record::writeSubRecord(r, found[0].item, sub);
            Rope s = sub.finish();
            record::Reader sr(s);
            if (!sr.valid()) std::abort();
            std::vector<uint8_t> back(static_cast<size_t>(s.size()));
            s.read(0, back.size(), back.data());
        }
    } catch (const record::ParseError&) {
    } catch (const record::FormatError&) {
    } catch (const jsonpath::PathError&) {
    } catch (const OpError&) {
        // A limit of the store or the sink
    }
    return 0;
}

// Parse XML and XPath (record/xml_index.h, record/xpath.h) under libFuzzer + AddressSanitizer
// (task 125). One source, built twice:
//
// - **xml** (BM_FUZZ_XPATH unset): the bytes are a document. It's parsed in steps of a size its
//   first byte picks; every item is read and its text decoded; the whole tree is walked by XPath
//   (`//node()`, `//@*`, `//namespace::*`, `string(/)`), in steps, as the Query node runs it, and
//   the root's first element written as a sub-record and read back.
// - **xpath** (BM_FUZZ_XPATH=1): the bytes up to the first zero byte are an expression, the rest a
//   document. The expression is parsed; the document read (if it is one); the expression run
//   whole and in steps of a budget the document's length picks, which must agree; then as the
//   Query node runs it.
//
// The rules: no crash, no leak, no hang, and no exception but the typed ones (ParseError,
// XPathError, LimitError).
#include "core/chunk_sink.h"
#include "engine/errors.h"
#include "core/store.h"
#include "record/query.h"
#include "record/select.h"
#include "record/xml_index.h"
#include "record/xpath.h"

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
        c.chunkSize = 4u << 10;
        c.spill = false;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

bool parseDoc(const uint8_t* d, size_t n, uint64_t steps, Rope& rec) {
    Rope in = ropeFromBytes(store(), d, n);
    ChunkSink sink(store(), 8u << 20);
    sink.appendShared(in);
    record::XmlOptions opt;
    opt.maxDepth = 64;
    opt.maxItems = 100000;
    try {
        record::XmlIndexer ix(in, sink, opt);
        while (!ix.step(steps)) {
        }
        ix.finish();
    } catch (const record::ParseError&) {
        return false;
    }
    rec = sink.finish();
    return true;
}

xpath::EvalLimits limits() {
    xpath::EvalLimits lim;
    lim.maxNodes = 100000;
    lim.maxSteps = 400000;
    return lim;
}

// Runs an expression whole and in steps: the same result
void run(const record::Reader& r, std::shared_ptr<const xpath::Expr> e, uint64_t budget) {
    std::unique_ptr<xpath::Evaluation> whole;
    try {
        whole = xpath::evaluate(e, r, limits());
    } catch (const xpath::XPathError&) {
        return;
    }
    xpath::Evaluation ev(e, r, limits());
    try {
        while (!ev.step(budget)) {
        }
    } catch (const xpath::XPathError& x) {
        // Only a limit can differ: the steps a budget takes aren't the same work
        if (x.name != "xpathTooMany") std::abort();
        return;
    }
    if (ev.type() != whole->type()) std::abort();
    if (ev.type() == xpath::Type::NodeSet) {
        if (!(ev.nodes() == whole->nodes())) std::abort();
        for (const auto& n : ev.nodes()) {
            (void)ev.stringValue(n);
            (void)ev.pathOf(n);
            bool declared;
            record::Item it = ev.matchItem(n, declared);
            if (declared && it.offset + it.length > r.trailer().itemsOffset) std::abort();
        }
    } else if (ev.string() != whole->string()) {
        std::abort();
    }
    // As the Query node runs it
    try {
        ChunkSink qs(store(), 8u << 20);
        record::XPathQueryRun q(r, e, limits(), 100000);
        while (!q.step(budget, qs)) {
        }
        Rope out = qs.finish();
        record::Reader qr(out);
        if (!qr.valid()) std::abort();
        if (ev.type() == xpath::Type::NodeSet && qr.root().count != ev.nodes().size()) std::abort();
    } catch (const xpath::XPathError&) {
    }
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    try {
#if BM_FUZZ_XPATH
        const uint8_t* zero = static_cast<const uint8_t*>(std::memchr(data, 0, size));
        size_t qlen = zero ? static_cast<size_t>(zero - data) : size;
        std::string_view text(reinterpret_cast<const char*>(data), qlen);
        std::shared_ptr<const xpath::Expr> e;
        try {
            e = xpath::parse(text);
            (void)xpath::charPosition(text, qlen);
        } catch (const xpath::XPathError& x) {
            if (x.pos > qlen) std::abort();
            return 0;
        }
        if (!zero) return 0;
        size_t dlen = size - qlen - 1;
        Rope rec;
        if (!parseDoc(zero + 1, dlen, 4096, rec)) return 0;
        record::Reader r(rec);
        if (!r.valid()) std::abort();
        run(r, e, 1 + dlen % 64);
#else
        if (size == 0) return 0;
        uint64_t steps = 1 + data[0] % 97;
        Rope rec;
        if (!parseDoc(data + 1, size - 1, steps, rec)) return 0;
        record::Reader r(rec);
        if (!r.valid()) std::abort(); // a record the parser wrote is always one
        for (uint64_t i = 0; i < r.itemCount(); ++i) {
            record::Item it = r.rawItem(i);
            (void)r.key(it);
            (void)r.text(it);
        }
        for (const char* q : {"//node()", "//@*", "//namespace::*", "string(/)", "count(//text())",
                              "//*[last()]/preceding::node()", "//comment()/following::*"}) {
            run(r, xpath::parse(q), steps);
        }
        record::Item root = r.root();
        for (uint64_t k = 0; k < root.count; ++k) {
            record::Item c = r.child(root, k);
            if (c.kind != record::Kind::Element) continue;
            ChunkSink sub(store(), 8u << 20);
            record::writeSubRecord(r, c, sub);
            Rope s = sub.finish();
            record::Reader sr(s);
            if (!sr.valid()) std::abort();
            run(sr, xpath::parse("//*"), steps);
        }
#endif
    } catch (const OpError&) {
        // A limit of the store or the sink
    }
    return 0;
}

// Parse HTML and CSS selectors (record/html_index.h, record/css_select.h) under libFuzzer +
// AddressSanitizer (task 129). One source, built twice:
//
// - **html** (BM_FUZZ_CSS unset): the bytes are a page. It's parsed in steps of a size its first
//   byte picks; every item is read and its name and text decoded, every parse error read; the
//   tree walked by XPath (`//node()`, `//@*`) and by CSS (`*`, `:has(*)`), in steps, as the Query
//   node runs them; the root's first element written as a sub-record and read back; the Comments
//   output read.
// - **css** (BM_FUZZ_CSS=1): the bytes up to the first zero byte are a selector, the rest a page.
//   The selector is parsed; the page read; the selector run whole and in steps of a budget the
//   page's length picks, which must agree; then as the Query node runs it.
//
// The rules: no crash, no leak, no hang, and no exception but the typed ones (ParseError,
// CssError, XPathError, LimitError).
#include "core/chunk_sink.h"
#include "engine/errors.h"
#include "core/store.h"
#include "record/comments.h"
#include "record/css_select.h"
#include "record/html_index.h"
#include "record/query.h"
#include "record/select.h"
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

bool parsePage(const uint8_t* d, size_t n, uint64_t steps, Rope& rec, Rope* comments = nullptr) {
    Rope in = ropeFromBytes(store(), d, n);
    ChunkSink sink(store(), 8u << 20);
    sink.appendShared(in);
    record::HtmlOptions opt;
    opt.maxDepth = 256;
    opt.maxItems = 200000;
    try {
        record::HtmlIndexer ix(in, sink, opt);
        while (!ix.step(steps)) {
        }
        ix.finish();
        if (comments) {
            ChunkSink cs(store(), 8u << 20);
            record::writeCommentsRecord(in, ix.comments().all(), record::kFormatHtml,
                                        record::kDialectJson, ix.trailerFlags(), cs);
            *comments = cs.finish();
        }
    } catch (const record::ParseError&) {
        return false;
    }
    rec = sink.finish();
    return true;
}

css::EvalLimits cssLimits() {
    css::EvalLimits lim;
    lim.maxSteps = 400000;
    lim.maxMatches = 100000;
    return lim;
}

void runCss(const record::Reader& r, std::shared_ptr<const css::SelectorList> s, uint64_t budget) {
    std::unique_ptr<css::Evaluation> whole;
    try {
        whole = css::evaluate(s, r, cssLimits());
    } catch (const css::CssError&) {
        return;
    }
    css::Evaluation ev(s, r, cssLimits());
    try {
        while (!ev.step(budget)) {
        }
    } catch (const css::CssError& x) {
        if (x.name != "cssTooMany") std::abort();
        return;
    }
    if (ev.matches() != whole->matches()) std::abort();
    for (uint32_t m : ev.matches()) {
        record::Item it = r.rawItem(m);
        if (it.kind != record::Kind::Element) std::abort();
        if (it.offset + it.length > r.trailer().itemsOffset) std::abort();
    }
    try {
        ChunkSink qs(store(), 8u << 20);
        record::CssQueryRun q(r, s, cssLimits());
        while (!q.step(budget, qs)) {
        }
        Rope out = qs.finish();
        record::Reader qr(out);
        if (!qr.valid()) std::abort();
        if (qr.root().count != ev.matches().size()) std::abort();
    } catch (const css::CssError&) {
    }
}

void runXPath(const record::Reader& r, const char* q, uint64_t budget) {
    xpath::EvalLimits lim;
    lim.maxNodes = 100000;
    lim.maxSteps = 400000;
    try {
        xpath::Evaluation ev(xpath::parse(q), r, lim);
        while (!ev.step(budget)) {
        }
        if (ev.type() == xpath::Type::NodeSet) {
            for (const auto& n : ev.nodes()) {
                (void)ev.stringValue(n);
                (void)ev.pathOf(n);
                bool declared;
                record::Item it = ev.matchItem(n, declared);
                if (declared && it.offset + it.length > r.trailer().itemsOffset) std::abort();
            }
        }
    } catch (const xpath::XPathError&) {
    }
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    try {
#if BM_FUZZ_CSS
        const uint8_t* zero = static_cast<const uint8_t*>(std::memchr(data, 0, size));
        size_t qlen = zero ? static_cast<size_t>(zero - data) : size;
        std::string_view text(reinterpret_cast<const char*>(data), qlen);
        std::shared_ptr<const css::SelectorList> s;
        try {
            s = css::parse(text);
            (void)css::isXPath(text);
        } catch (const css::CssError& x) {
            if (x.pos > qlen) std::abort();
            return 0;
        }
        if (!zero) return 0;
        size_t dlen = size - qlen - 1;
        Rope rec;
        if (!parsePage(zero + 1, dlen, 4096, rec)) return 0;
        record::Reader r(rec);
        if (!r.valid()) std::abort();
        runCss(r, s, 1 + dlen % 64);
#else
        if (size == 0) return 0;
        uint64_t steps = 1 + data[0] % 97;
        Rope rec, comments;
        if (!parsePage(data + 1, size - 1, steps, rec, &comments)) return 0;
        record::Reader r(rec);
        if (!r.valid()) std::abort(); // a record the parser wrote is always one
        for (uint64_t i = 0; i < r.itemCount(); ++i) {
            record::Item it = r.rawItem(i);
            (void)r.key(it);
            (void)r.text(it);
        }
        for (uint64_t i = 0; i < r.htmlErrorCount(); ++i) {
            record::HtmlError e = r.htmlError(i);
            if (e.offset > r.trailer().itemsOffset || e.line == 0 || e.column == 0) std::abort();
        }
        record::Reader cr(comments);
        if (!cr.valid()) std::abort();
        for (uint64_t i = 0; i < cr.itemCount(); ++i) (void)cr.text(cr.rawItem(i));
        for (const char* q : {"//node()", "//@*", "string(/)", "count(//text())"}) {
            runXPath(r, q, steps);
        }
        for (const char* q : {"*", ":has(*)", "p:nth-child(2n+1 of :not(:empty))", "[id] ~ *"}) {
            runCss(r, css::parse(q), steps);
        }
        record::Item root = r.root();
        for (uint64_t k = 0; k < root.count; ++k) {
            record::Item c = r.child(root, k);
            if (c.kind != record::Kind::Element) continue;
            ChunkSink sub(store(), 8u << 20);
            record::writeSubRecord(r, c, sub);
            Rope sr = sub.finish();
            record::Reader srr(sr);
            if (!srr.valid()) std::abort();
            runCss(srr, css::parse("*"), steps);
        }
#endif
    } catch (const OpError&) {
        // A limit of the store or the sink
    } catch (const record::SelectError&) {
        // A sub-record deeper than the walks go
    }
    return 0;
}

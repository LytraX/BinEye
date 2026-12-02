// The trees (ENGINE.md, "Trees: built and changed") under libFuzzer + AddressSanitizer. The first
// byte picks the mode:
// - even: the Tree op's rows. The bytes up to the next zero are the template (forged JSON: any
//   shape, depth, size, slot index); after it, a document read by Parse JSON's tokenizer, and the
//   same bytes as the slots' values: slot1 a text, slot2 a number, slot3 a bool, slot4 bytes,
//   slot5 the document's record, slot6 a list of texts, slot7 a list of numbers; the mode's bits
//   leave some out, so the missing rules act;
// - odd: Set at path, Delete at path and Merge. The bytes up to the next zero are a path, the rest
//   a document: Set with the document's record as the value and with a text, Delete, and Merge of
//   the document with itself, the mode's bits picking Create missing and Merge's choices.
// Every output must be a record whose Format JSON text is JSON again. The rules: no crash, no
// leak, no hang, and no exception but the typed op errors.
#include "core/chunk_sink.h"
#include "core/number.h"
#include "core/store.h"
#include "engine/errors.h"
#include "engine/list.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "record/format.h"
#include "record/json_index.h"
#include "record/json_value.h"
#include "record/record.h"

#include <cstdlib>
#include <cstring>
#include <string>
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
        c.memoryBudget = 32u << 20;
        c.chunkSize = 4u << 10; // small: the texts and items cross chunks
        c.spill = false;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

Rope ropeOf(const std::vector<uint8_t>& b) {
    return ropeFromBytes(store(), b.data(), b.size());
}

Rope ropeOf(std::string_view s) {
    return ropeFromBytes(store(), reinterpret_cast<const uint8_t*>(s.data()), s.size());
}

// The document's record, or an empty rope when it isn't JSON
Rope recordOf(const uint8_t* p, size_t n) {
    try {
        Rope in = ropeFromBytes(store(), p, n);
        ChunkSink sink(store(), 8u << 20);
        sink.appendShared(in);
        record::JsonOptions o;
        o.maxDepth = 64;
        o.maxItems = 100000;
        record::JsonIndexer ix(in, sink, o);
        while (!ix.step(4096)) {
        }
        ix.finish();
        return sink.finish();
    } catch (const record::ParseError&) {
        return {};
    }
}

// A list's bytes: its items back to back, the index, the trailer (engine/list.h)
Rope listOf(ValueType item, const std::vector<std::vector<uint8_t>>& items) {
    std::vector<uint8_t> out, index;
    for (auto& it : items) {
        uint64_t off = out.size(), len = it.size();
        out.insert(out.end(), it.begin(), it.end());
        for (int i = 0; i < 8; ++i) index.push_back(static_cast<uint8_t>(off >> (8 * i)));
        for (int i = 0; i < 8; ++i) index.push_back(static_cast<uint8_t>(len >> (8 * i)));
    }
    list::Info info;
    info.item = item;
    info.count = items.size();
    info.indexOffset = out.size();
    out.insert(out.end(), index.begin(), index.end());
    uint8_t t[list::kTrailer];
    list::writeTrailer(t, info);
    out.insert(out.end(), t, t + sizeof t);
    return ropeOf(out);
}

std::vector<uint8_t> integer(uint64_t x) {
    std::vector<uint8_t> mag;
    for (uint64_t c = x; c; c >>= 8) mag.push_back(static_cast<uint8_t>(c));
    std::vector<uint8_t> v;
    number::writeInteger(mag, false, v);
    return v;
}

// The output must be a record whose Format JSON text reads back as JSON
void checkRecord(const Rope& rec) {
    record::Reader r(rec);
    if (!r.valid()) std::abort();
    ChunkSink fs(store(), 64u << 20);
    record::FormatOptions fo;
    fo.pretty = false;
    record::FormatRun fmt(r, fo);
    while (!fmt.step(37, fs)) {
    }
    Rope t = fs.finish();
    std::string text(static_cast<size_t>(t.size()), '\0');
    if (!text.empty()) t.read(0, text.size(), reinterpret_cast<uint8_t*>(text.data()));
    try {
        record::parseJsonValue(text, 8192);
    } catch (const record::JsonValueError&) {
        std::abort();
    }
}

void run(const char* op, const RawParams& params, const RunInputs& in,
         const std::map<std::string, VType>& types) {
    const OpSpec* spec = findOp(op);
    if (!spec) std::abort();
    RunOptions o;
    o.inputTypes = types;
    try {
        RunResult r = runOp(store(), *spec, params, in, o);
        checkRecord(r.outputs.at(0));
    } catch (const OpError&) {
        // A refusal in words, or a limit
    }
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 1) return 0;
    uint8_t mode = data[0];
    ++data;
    --size;
    const uint8_t* zero = static_cast<const uint8_t*>(std::memchr(data, 0, size));
    size_t head = zero ? static_cast<size_t>(zero - data) : size;
    std::string first(reinterpret_cast<const char*>(data), head);
    const uint8_t* rest = zero ? zero + 1 : data + size;
    size_t restLen = zero ? size - head - 1 : 0;
    Rope doc = recordOf(rest, restLen);
    if ((mode & 1) == 0) {
        RawParams p;
        p["template"] = RawParam::ofString(first);
        RunInputs in;
        std::map<std::string, VType> types;
        std::vector<uint8_t> bytes(rest, rest + restLen);
        auto give = [&](int k, Rope v, VType t) {
            if (mode & (2 << (k % 7))) return; // left out: the missing rule acts
            in["slot" + std::to_string(k)] = std::move(v);
            types["slot" + std::to_string(k)] = t;
        };
        give(1, ropeOf(bytes), ValueType::Text);
        uint64_t x = 0;
        std::memcpy(&x, bytes.data(), std::min<size_t>(bytes.size(), 8));
        give(2, ropeOf(integer(x)), ValueType::Number);
        give(3, ropeOf(std::vector<uint8_t>{static_cast<uint8_t>(restLen & 1)}), ValueType::Bool);
        give(4, ropeOf(bytes), ValueType::Bytes);
        if (doc.size()) give(5, doc, ValueType::Record);
        std::vector<std::vector<uint8_t>> items, nums;
        for (size_t i = 0; i < bytes.size(); i += 3) {
            items.emplace_back(
                bytes.begin() + static_cast<ptrdiff_t>(i),
                bytes.begin() + static_cast<ptrdiff_t>(std::min(i + 3, bytes.size())));
            nums.push_back(integer(bytes[i]));
        }
        give(6, listOf(ValueType::Text, items), VType::listOf(ValueType::Text));
        give(7, listOf(ValueType::Number, nums), VType::listOf(ValueType::Number));
        run("parse.record.build", p, in, types);
        return 0;
    }
    if (!doc.size()) return 0;
    RawParams set;
    set["path"] = RawParam::ofString(first);
    set["create"] = RawParam::ofBool((mode & 2) != 0);
    run("parse.record.set", set, {{"in", doc}, {"value", doc}},
        {{"in", ValueType::Record}, {"value", ValueType::Record}});
    run("parse.record.set", set, {{"in", doc}, {"value", ropeOf(std::string_view("v\"\n"))}},
        {{"in", ValueType::Record}, {"value", ValueType::Text}});
    RawParams del;
    del["path"] = RawParam::ofString(first);
    run("parse.record.delete", del, {{"in", doc}}, {{"in", ValueType::Record}});
    RawParams merge;
    merge["arrays"] = RawParam::ofString((mode & 4) ? "concat" : "replace");
    merge["clash"] = RawParam::ofString((mode & 8) ? "refuse" : "bWins");
    run("parse.record.merge", merge, {{"a", doc}, {"b", doc}},
        {{"a", ValueType::Record}, {"b", ValueType::Record}});
    return 0;
}

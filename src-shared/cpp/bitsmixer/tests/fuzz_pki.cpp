// The keys and certificates ops: a libFuzzer target. The fuzzer's bytes: a mode byte, three
// parameter bytes, then the rest.
// - Mode 0: the bytes into Parse ASN.1, nested on or off: a record or one of its errors, whole and
//   in pieces the same.
// - Mode 1: the bytes as text into PEM decode (a block from the parameters): bytes, a label and
//   the lists of every block and label, or one of its errors, the same in pieces. The block it
//   picks, written again by PEM encode under its label (typed, or wired from Label) with LF or
//   CR LF line ends, reads back to the same Bytes and Label, or PEM encode refuses the label in
//   the words for where it came from. Unless a block it can't read fails Blocks alone (with a
//   PEM refusal), the whole file, Blocks and Labels wired into PEM encode as lists, reads back to
//   the same Blocks and Labels, or PEM encode refuses a label item.
// - Mode 2: the bytes into PEM encode (a label from the parameters, LF or CR LF), then PEM
//   decode: the same bytes and label. The label wired gives the same text; a list of labels for
//   the one block is refused (labelsForOne).
// - Mode 3: the bytes into OID decode as content or as an element: dotted text or one of its
//   errors; text it gives goes back through OID encode to the same bytes. Auto gives what Element
//   only gives when the bytes are one element by their header (06, then a length of at least 1
//   covering exactly the rest), even when that reading then refuses, else what Content only
//   gives. The bytes as text into OID encode,
//   with tag or not: bytes or one of its errors; bytes it gives decode to the text without its
//   white space.
// - Mode 4: the bytes into Parse X.509 (a kind from the parameters) and Public key: a record (and
//   the key's PEM and DER) or one of their errors, the same in pieces; a key's PEM output, read by
//   PEM decode, is its DER output.
// - Mode 5: the bytes into Open key, or, asked by the parameters, as a PEM block's: a key, whose
// PEM
//   is its DER and which opens again as a plain one, or one of its errors, the same in pieces.
// - Mode 6: the bytes into Open PKCS #12: keys and certificates, each PEM of blocks that read
//   back, or one of its errors, the same in pieces.
// Modes 5 and 6 run in steps and are cancelled after a set number: the iterations are the bytes'.
// The rules: no crash, no leak, no hang.
#include "engine/list.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"
#include "pki/der.h"
#include "pki/pem.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <map>
#include <string>
#include <utility>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "pki: %s\n", what);
    std::abort();
}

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
        c.chunkSize = 4u << 10;
        c.spillLimit = 64u << 20;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

std::vector<uint8_t> readAll(const Rope& r) {
    std::vector<uint8_t> b(static_cast<size_t>(r.size()));
    if (!b.empty()) r.read(0, b.size(), b.data());
    return b;
}

std::vector<size_t> cutsOf(size_t n, uint64_t seed) {
    std::vector<size_t> cuts;
    if (n < 2) return cuts;
    uint64_t x = seed * 0x9E3779B97F4A7C15ull + 1;
    size_t count = static_cast<size_t>(seed % 9);
    for (size_t k = 0; k < count; ++k) {
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        cuts.push_back(1 + static_cast<size_t>((x * 0x2545F4914F6CDD1Dull) % (n - 1)));
    }
    std::sort(cuts.begin(), cuts.end());
    cuts.erase(std::unique(cuts.begin(), cuts.end()), cuts.end());
    return cuts;
}

struct Out {
    std::vector<std::vector<uint8_t>> values; // by output, in the spec's order
    std::string error;                        // an OpError's name, else empty
    // An output's own error by its index (OpContext::failOutput): its name. The output is empty
    std::map<size_t, std::string> failed;
};

// A run's outputs, and the names of the outputs' own errors
Out outOf(const RunResult& res) {
    Out r;
    for (auto& v : res.outputs) r.values.push_back(readAll(v));
    for (const auto& [index, f] : res.failures)
        r.failed[index] = f.first.substr(f.first.rfind('.') + 1);
    return r;
}

// One run: the input whole (`pieces` 0) or fed in pieces on a rope cut at places
Out run(const char* id, const RawParams& params, const std::vector<uint8_t>& in, ValueType type,
        size_t pieces, uint8_t seed) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    RunInputs inputs;
    inputs["in"] = ropeFromBytesCut(store(), in.data(), in.size(),
                                    pieces ? cutsOf(in.size(), seed) : std::vector<size_t>{});
    RunOptions o;
    o.inputTypes["in"] = VType(type);
    if (pieces) {
        o.feed.kind = FeedPlan::Kind::Random;
        o.feed.size = pieces;
        o.feed.seed = seed;
    }
    Out r;
    try {
        r = outOf(runOp(store(), *op, params, inputs, o));
    } catch (const OpError& e) {
        r.error = e.id().name;
    }
    return r;
}

// One run in steps of 64 KiB hashed, `error` "cancelled" once there were 64 of them: a mutated
// count may ask for seconds of work
Out runSteps(const char* id, const RawParams& params, const std::vector<uint8_t>& in, size_t pieces,
             uint8_t seed) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    RunInputs inputs;
    inputs["in"] = ropeFromBytesCut(store(), in.data(), in.size(),
                                    pieces ? cutsOf(in.size(), seed) : std::vector<size_t>{});
    CancelToken cancel;
    int steps = 0;
    RunOptions o;
    o.inputTypes["in"] = VType(ValueType::Bytes);
    o.cancel = &cancel;
    o.stepBytes = 64 << 10;
    o.afterStep = [&] {
        if (++steps == 64) cancel.cancel();
    };
    Out r;
    try {
        r = outOf(runOp(store(), *op, params, inputs, o));
    } catch (const Cancelled&) {
        r.error = "cancelled";
    } catch (const OpError& e) {
        r.error = e.id().name;
    }
    return r;
}

// One whole run with these values on these ports (a wired parameter by its id), of these types
Out runPorts(const char* id, const RawParams& params,
             const std::vector<std::pair<std::string, std::vector<uint8_t>>>& ports,
             const std::map<std::string, VType>& types) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    RunInputs inputs;
    for (const auto& [port, bytes] : ports)
        inputs[port] = ropeFromBytesCut(store(), bytes.data(), bytes.size(), {});
    RunOptions o;
    o.inputTypes = types;
    Out r;
    try {
        r = outOf(runOp(store(), *op, params, inputs, o));
    } catch (const OpError& e) {
        r.error = e.id().name;
    }
    return r;
}

// A list output's items; an output that isn't a list fails the target in words
std::vector<std::vector<uint8_t>> itemsOf(const std::vector<uint8_t>& value, const char* whose) {
    Rope v = ropeFromBytesCut(store(), value.data(), value.size(), {});
    if (!list::readInfo(v)) {
        std::fprintf(stderr, "pki: %s\n", whose);
        fail("an output that should be a list isn't one");
    }
    list::Reader r(v);
    std::vector<std::vector<uint8_t>> out;
    for (uint64_t i = 0; i < r.count(); ++i) out.push_back(r.itemBytes(i));
    return out;
}

bool oneOf(const std::string& e, std::initializer_list<const char*> names) {
    for (const char* n : names)
        if (e == n) return true;
    return false;
}

// Whole and in pieces: the same outputs or the same error
Out both(const char* id, const RawParams& p, const std::vector<uint8_t>& in, ValueType type,
         size_t pieces, uint8_t seed, const char* differs) {
    Out w = run(id, p, in, type, 0, seed);
    Out q = run(id, p, in, type, pieces, seed);
    if (w.error != q.error || w.values != q.values || w.failed != q.failed) fail(differs);
    return w;
}

const char* const kPemErrors[] = {"noBegin",   "badLabel",   "noEnd",     "endMismatch",
                                  "badBase64", "badPadding", "badLength", "encrypted"};
bool pemError(const std::string& e) {
    for (const char* n : kPemErrors)
        if (e == n) return true;
    return false;
}

const char* const kLabels[] = {"CERTIFICATE", "PUBLIC KEY", "X509 CRL", "PRIVATE KEY", "A", "z 9"};

std::vector<uint8_t> bytesOf(const std::string& s) {
    return {s.begin(), s.end()};
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 4) return 0;
    uint8_t mode = data[0] % 7, a = data[1], b = data[2], c = data[3];
    std::vector<uint8_t> in(data + 4, data + size);
    size_t pieces = 1 + (static_cast<size_t>(b) * 13 + c) % 300;

    switch (mode) {
    case 0: {
        RawParams p;
        p["nested"] = RawParam::ofBool(a & 1);
        Out w = both("parse.asn1.parse", p, in, ValueType::Bytes, pieces, c,
                     "Parse ASN.1 in pieces differs");
        if (!w.error.empty() &&
            !oneOf(w.error, {"empty", "headerCut", "tagHuge", "lengthReserved", "lengthHuge",
                             "indefinitePrimitive", "lengthPastEnd", "lengthPastParent",
                             "eocMissing", "depth", "limitElements", "limitInput", "limitOutput"}))
            fail("Parse ASN.1 refused with another error");
        break;
    }
    case 1: {
        RawParams p;
        p["block"] = RawParam::ofInt(1 + a % 4);
        Out w = both("encode.pem.decode", p, in, ValueType::Text, pieces, c,
                     "PEM decode in pieces differs");
        if (!w.error.empty()) {
            if (!pemError(w.error) && w.error != "noBlock" && w.error != "escapedLineEnd")
                fail("PEM decode refused with another error");
            break;
        }
        RawParams e;
        e["lineEnds"] = RawParam::ofString(a & 8 ? "crlf" : "lf");
        // The picked block, under its label (typed, or wired from Label), written again: read
        // back, its Bytes and Label are the same
        const std::string label(w.values.at(1).begin(), w.values.at(1).end());
        const bool wired = a & 16;
        Out enc;
        if (wired) {
            enc = runPorts("encode.pem.encode", e,
                           {{"in", w.values.at(0)}, {"label", w.values.at(1)}},
                           {{"in", VType(ValueType::Bytes)}, {"label", VType(ValueType::Text)}});
        } else {
            RawParams typed = e;
            typed["label"] = RawParam::ofString(label);
            enc = run("encode.pem.encode", typed, w.values.at(0), ValueType::Bytes, 0, c);
        }
        if (!enc.error.empty()) {
            if (enc.error != (wired ? "badLabelWired" : "badLabel"))
                fail("PEM encode of a block refused with another error");
        } else {
            Out back = run("encode.pem.decode", {}, enc.values.at(0), ValueType::Text, 0, c);
            if (!back.error.empty() || back.values.at(0) != w.values.at(0) ||
                back.values.at(1) != w.values.at(1))
                fail("PEM decode of PEM encode differs");
        }
        // Only Blocks fails alone: a block other than the picked one PEM decode can't read
        for (const auto& [index, name] : w.failed) {
            if (index != 2 || !pemError(name)) {
                std::fprintf(stderr, "pki: output %zu, %s\n", index, name.c_str());
                fail("PEM decode failed an output with another error");
            }
        }
        if (w.failed.count(2)) break;
        // The whole file: Blocks and Labels into PEM encode as lists, read back the same lists
        Out all = runPorts(
            "encode.pem.encode", e, {{"in", w.values.at(2)}, {"label", w.values.at(3)}},
            {{"in", VType::listOf(ValueType::Bytes)}, {"label", VType::listOf(ValueType::Text)}});
        if (!all.error.empty()) {
            // Only a label PEM decode reads that PEM encode doesn't write
            if (all.error != "badLabelItem") {
                std::fprintf(stderr, "pki: %s\n", all.error.c_str());
                fail("PEM encode of the blocks refused with another error");
            }
            break;
        }
        Out again = run("encode.pem.decode", {}, all.values.at(0), ValueType::Text, 0, c);
        if (!again.error.empty() ||
            itemsOf(again.values.at(2), "Blocks read again") != itemsOf(w.values.at(2), "Blocks") ||
            itemsOf(again.values.at(3), "Labels read again") != itemsOf(w.values.at(3), "Labels"))
            fail("PEM decode of PEM encode's blocks differs");
        break;
    }
    case 2: {
        RawParams e;
        e["label"] = RawParam::ofString(kLabels[a % 6]);
        e["lineEnds"] = RawParam::ofString(a & 8 ? "crlf" : "lf");
        Out enc = both("encode.pem.encode", e, in, ValueType::Bytes, pieces, c,
                       "PEM encode in pieces differs");
        if (!enc.error.empty()) fail("PEM encode refused a label it takes");
        Out back = run("encode.pem.decode", {}, enc.values.at(0), ValueType::Text, 0, c);
        if (!back.error.empty() || back.values.at(0) != in ||
            back.values.at(1) != bytesOf(kLabels[a % 6]))
            fail("PEM encode then decode isn't the bytes and the label");
        // The same label wired, which wins over the typed one: the same text
        RawParams other = e;
        other["label"] = RawParam::ofString("OTHER");
        Out wired =
            runPorts("encode.pem.encode", other, {{"in", in}, {"label", bytesOf(kLabels[a % 6])}},
                     {{"in", VType(ValueType::Bytes)}, {"label", VType(ValueType::Text)}});
        if (!wired.error.empty() || wired.values != enc.values)
            fail("PEM encode with its label wired differs");
        // A list of labels for one block: refused, it would have to guess which
        Out many =
            runPorts("encode.pem.encode", e, {{"in", in}, {"label", back.values.at(3)}},
                     {{"in", VType(ValueType::Bytes)}, {"label", VType::listOf(ValueType::Text)}});
        if (many.error != "labelsForOne") fail("PEM encode took a list of labels for one block");
        break;
    }
    case 3: {
        bool element = a & 1;
        RawParams t;
        t["withTag"] = RawParam::ofBool(element);
        RawParams form;
        form["form"] = RawParam::ofString(element ? "element" : "content");
        Out d = both("encode.oid.decode", form, in, ValueType::Bytes, pieces, c,
                     "OID decode in pieces differs");
        // Auto: the element's reading when the header says the bytes are one element, else the
        // content's
        {
            RawParams other;
            other["form"] = RawParam::ofString(element ? "content" : "element");
            Out o = run("encode.oid.decode", other, in, ValueType::Bytes, 0, c);
            const Out& asElement = element ? d : o;
            const Out& asContent = element ? o : d;
            RawParams au;
            au["form"] = RawParam::ofString("auto");
            Out a2 = run("encode.oid.decode", au, in, ValueType::Bytes, 0, c);
            bool one = false;
            if (in.size() >= 3 && in[0] == 0x06) {
                try {
                    pki::Header h = pki::readHeader(in.data(), 0, in.size(), false);
                    one = h.length > 0 && h.headerLength + h.length == in.size();
                } catch (const pki::PkiError&) {
                }
            }
            const Out& want = one ? asElement : asContent;
            if (a2.error != want.error || a2.values != want.values)
                fail("OID decode's Auto isn't the reading its header picks");
        }
        if (d.error.empty()) {
            // The content again (with tag, after a header whose length may be BER's long form)
            Out e = run("encode.oid.encode", {}, d.values.at(0), ValueType::Text, 0, c);
            size_t header = !(a & 1) ? 0 : in.at(1) < 0x80 ? 2 : 2 + (in[1] & 0x7F);
            if (!e.error.empty() ||
                e.values.at(0) !=
                    std::vector<uint8_t>(in.begin() + static_cast<long>(header), in.end()))
                fail("OID encode of OID decode differs");
        } else if (!oneOf(d.error, {"empty", "nonMinimal", "truncated", "notOidTag", "headerCut",
                                    "lengthUnread", "elementLength", "limitInput"})) {
            fail("OID decode refused with another error");
        }
        Out e = both("encode.oid.encode", t, in, ValueType::Text, pieces, c,
                     "OID encode in pieces differs");
        if (e.error.empty()) {
            Out back = run("encode.oid.decode", form, e.values.at(0), ValueType::Bytes, 0, c);
            std::string text(in.begin(), in.end());
            const char* space = " \t\r\n";
            size_t from = text.find_first_not_of(space), to = text.find_last_not_of(space);
            text = from == std::string::npos ? "" : text.substr(from, to - from + 1);
            if (!back.error.empty() || back.values.at(0) != bytesOf(text))
                fail("OID decode of OID encode isn't the text");
        } else if (!oneOf(e.error, {"empty", "oneArc", "badDotted", "firstArc", "secondArc",
                                    "limitInput"})) {
            fail("OID encode refused with another error");
        }
        break;
    }
    case 5: {
        if (a & 2) {
            static const char* const labels[] = {"ENCRYPTED PRIVATE KEY", "PRIVATE KEY",
                                                 "RSA PRIVATE KEY", "EC PRIVATE KEY"};
            const std::string text = pki::encode(labels[(a >> 2) % 4], in.data(), in.size());
            in = bytesOf(text);
        }
        RawParams p;
        if (a & 1) p["password"] = RawParam::ofString("test-passphrase-not-a-secret");
        Out w = runSteps("pki.key.open", p, in, 0, c);
        Out q = runSteps("pki.key.open", p, in, pieces, c);
        if (w.error != q.error || w.values != q.values) fail("Open key in pieces differs");
        if (w.error.empty()) {
            Out pem = run("encode.pem.decode", {}, w.values.at(0), ValueType::Text, 0, c);
            if (!pem.error.empty() || pem.values.at(0) != w.values.at(1))
                fail("Open key's PEM isn't its DER");
            Out again = runSteps("pki.key.open", {}, w.values.at(0), 0, c);
            if (!again.error.empty() || again.values.at(1) != w.values.at(1))
                fail("Open key's key doesn't pass through");
        } else if (!pemError(w.error) &&
                   !oneOf(w.error, {"cancelled",  "empty",      "trailingBytes",  "noKey",
                                    "notKey",     "otherItem",  "badKey",         "isPkcs12",
                                    "openssh",    "badDekInfo", "unknownScheme",  "badScheme",
                                    "iterations", "scryptWork", "scryptNumbers",  "memory",
                                    "cutData",    "noPassword", "wrongPassword",  "notDer",
                                    "derHeader",  "derCut",     "escapedLineEnd", "limitInput"})) {
            std::fprintf(stderr, "pki: %s\n", w.error.c_str());
            fail("Open key refused with another error");
        }
        break;
    }
    case 6: {
        RawParams p;
        if (a & 1) p["password"] = RawParam::ofString("test-passphrase-not-a-secret");
        Out w = runSteps("pki.pkcs12.open", p, in, 0, c);
        Out q = runSteps("pki.pkcs12.open", p, in, pieces, c);
        if (w.error != q.error || w.values != q.values || w.failed != q.failed)
            fail("Open PKCS #12 in pieces differs");
        if (w.error.empty()) {
            for (size_t output : {size_t{0}, size_t{1}}) {
                if (w.failed.count(output)) continue;
                Out pem = run("encode.pem.decode", {}, w.values.at(output), ValueType::Text, 0, c);
                if (!pem.error.empty()) fail("Open PKCS #12's PEM doesn't read");
            }
        } else if (!oneOf(w.error,
                          {"cancelled",     "empty",         "isPem",           "notDer",
                           "notPkcs12",     "otherItem",     "encryptedKey",    "version",
                           "cut",           "trailingBytes", "badStructure",    "badMac",
                           "signedFile",    "envelopedPart", "unknownScheme",   "badScheme",
                           "iterations",    "scryptNumbers", "scryptWork",      "memory",
                           "cutData",       "noPassword",    "wrongPassword",   "damaged",
                           "partNotOpened", "limitInput",    "iterationsInAll", "limitOutput"})) {
            std::fprintf(stderr, "pki: %s\n", w.error.c_str());
            fail("Open PKCS #12 refused with another error");
        }
        break;
    }
    default: {
        static const char* const kinds[] = {"auto", "certificate", "crl", "csr"};
        RawParams k;
        k["kind"] = RawParam::ofString(kinds[a % 4]);
        Out x = both("pki.x509.parse", k, in, ValueType::Bytes, pieces, c,
                     "Parse X.509 in pieces differs");
        if (!x.error.empty() && !pemError(x.error) &&
            !oneOf(x.error, {"empty", "trailingBytes", "otherLabel", "notPki", "notKind",
                             "otherKind", "isKey", "notDer", "derHeader", "derCut",
                             "escapedLineEnd", "limitInput", "limitOutput"}))
            fail("Parse X.509 refused with another error");
        Out key = both("pki.key.public", {}, in, ValueType::Bytes, pieces, c,
                       "Public key in pieces differs");
        if (key.error.empty()) {
            Out pem = run("encode.pem.decode", {}, key.values.at(0), ValueType::Text, 0, c);
            if (!pem.error.empty() || pem.values.at(0) != key.values.at(1) ||
                pem.values.at(1) != bytesOf("PUBLIC KEY"))
                fail("Public key's PEM isn't its DER");
        } else if (!pemError(key.error) &&
                   !oneOf(key.error, {"empty", "trailingBytes", "noKey", "unsupported", "badKey",
                                      "notKey", "isCrl", "notDer", "derHeader", "derCut",
                                      "escapedLineEnd", "limitInput"})) {
            fail("Public key refused with another error");
        }
        break;
    }
    }
    return 0;
}

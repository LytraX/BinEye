// The web values ops: a libFuzzer target, built twice (BM_FUZZ_COOKIE: the target `cookie`,
// BM_FUZZ_URI: `uri`). The fuzzer's bytes: a mode byte, a parameter byte, then the rest.
//
// cookie:
// - Mode 0: the bytes as text into Parse cookies (a form from the parameter): its two records or
//   one of its errors, whole and in pieces the same; as many Pairs as Cookies, each pair the
//   cookie's name and value.
// - Mode 1: Parse cookies, then its Cookies wired into Compose cookie in the same form: a text or
//   a refusal of the strict syntax. A text it writes reads back (Parse cookies, the same form) to
//   the same names and values, and composes again to the same text. When no cookie has a problem
//   noted, the text written is the input's lines byte for byte (each attribute's spelling, the
//   places of the ones in other, the separators).
// - Mode 2: the bytes as JSON text into Compose cookie (a form from the parameter): a text or one
//   of its errors; a text reads back and composes again to the same text.
// uri:
// - Mode 0: the bytes as text into Parse URI (+ as a space or not): its two records or one of
//   its errors, whole and in pieces the same.
// - Mode 1: Parse URI, then its URI record wired into Compose URI: never refused (a record Parse
//   URI makes composes, but an IPv6 host whose address holds a character an IP literal can't,
//   which Parse URI notes), and the text reads back to the same scheme, port, IPv6 flag and
//   decoded parts, and composes again to the same text.
// - Mode 2: the same with Parse URI's Query wired into Compose URI's Query: the pairs read back
//   the same.
// The rules: no crash, no leak, no hang.
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"
#include "record/record.h"

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <map>
#include <optional>
#include <string>
#include <utility>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "web: %s\n", what);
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
};

// One run with these values on these ports, of these types; `pieces` feeds the first port's
// value in pieces on a rope cut at places
Out run(const char* id, const RawParams& params,
        const std::vector<std::pair<std::string, std::vector<uint8_t>>>& ports,
        const std::map<std::string, VType>& types, size_t pieces = 0, uint8_t seed = 0) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    RunInputs inputs;
    for (size_t k = 0; k < ports.size(); ++k) {
        const auto& [port, bytes] = ports[k];
        inputs[port] =
            ropeFromBytesCut(store(), bytes.data(), bytes.size(),
                             pieces && k == 0 ? cutsOf(bytes.size(), seed) : std::vector<size_t>{});
    }
    RunOptions o;
    o.inputTypes = types;
    if (pieces) {
        o.feed.kind = FeedPlan::Kind::Random;
        o.feed.size = pieces;
        o.feed.seed = seed;
    }
    Out r;
    try {
        RunResult res = runOp(store(), *op, params, inputs, o);
        if (!res.failures.empty()) fail("an output failed alone");
        for (auto& v : res.outputs) r.values.push_back(readAll(v));
    } catch (const OpError& e) {
        r.error = e.id().name;
    }
    return r;
}

const VType kText(ValueType::Text);
const VType kRecord(ValueType::Record);

bool oneOf(const std::string& e, std::initializer_list<const char*> names) {
    for (const char* n : names)
        if (e == n) return true;
    return false;
}

// A record's item as JSON-like text (a number as written, a string quoted as it is)
void dump(const record::Reader& r, const record::Item& it, std::string& out, int depth) {
    if (depth > 64) fail("a record nested deeper than these ops write");
    switch (it.kind) {
    case record::Kind::Null:
        out += "null";
        return;
    case record::Kind::True:
        out += "true";
        return;
    case record::Kind::False:
        out += "false";
        return;
    case record::Kind::Number:
        out += r.numberText(it);
        return;
    case record::Kind::String:
        out += "\"" + r.text(it) + "\"";
        return;
    case record::Kind::Array:
    case record::Kind::Object: {
        const bool obj = it.kind == record::Kind::Object;
        out += obj ? '{' : '[';
        for (uint32_t k = 0; k < it.count; ++k) {
            const record::Item c = r.child(it, k);
            if (k) out += ',';
            if (obj) out += "\"" + r.key(c) + "\":";
            dump(r, c, out, depth + 1);
        }
        out += obj ? '}' : ']';
        return;
    }
    default:
        fail("a record holds markup");
    }
}

std::string dumpOf(const std::vector<uint8_t>& value) {
    Rope v = ropeFromBytesCut(store(), value.data(), value.size(), {});
    record::Reader r(v);
    if (!r.valid()) fail("an output that should be a record isn't one");
    std::string s;
    dump(r, r.root(), s, 0);
    return s;
}

// A member of the root object, dumped; "" when it isn't there
std::string member(const std::vector<uint8_t>& value, std::string_view name,
                   std::string_view inner = {}) {
    Rope v = ropeFromBytesCut(store(), value.data(), value.size(), {});
    record::Reader r(v);
    if (!r.valid() || r.root().kind != record::Kind::Object) fail("a record isn't an object");
    const record::Item root = r.root();
    for (uint32_t k = 0; k < root.count; ++k) {
        const record::Item c = r.child(root, k);
        if (r.key(c) != name) continue;
        if (inner.empty()) {
            std::string s;
            dump(r, c, s, 0);
            return s;
        }
        for (uint32_t m = 0; m < c.count; ++m) {
            const record::Item d = r.child(c, m);
            if (r.key(d) != inner) continue;
            std::string s;
            dump(r, d, s, 0);
            return s;
        }
    }
    return {};
}

// Whole and in pieces: the same outputs or the same error
Out both(const char* id, const RawParams& p, const std::vector<uint8_t>& in, size_t pieces,
         uint8_t seed, const char* differs) {
    Out w = run(id, p, {{"in", in}}, {{"in", kText}});
    Out q = run(id, p, {{"in", in}}, {{"in", kText}}, pieces, seed);
    if (w.error != q.error || w.values != q.values) fail(differs);
    return w;
}

#if defined(BM_FUZZ_COOKIE)

const char* const kForms[] = {"auto", "cookie", "setCookie"};

bool parseError(const std::string& e) {
    return oneOf(e, {"empty", "noPair", "limitOutput", "limitInput"});
}

bool composeError(const std::string& e) {
    return oneOf(
        e, {"notJson",     "notCookie",     "headerNeedsPairs", "itemNotRecord", "unknownMember",
            "memberType",  "noName",        "noValue",          "nameEmpty",     "nameChar",
            "valueChar",   "valueQuote",    "attrChar",         "attrSpace",     "otherNoName",
            "maxAge",      "expiresNoDate", "expiresDate",      "expiresOffset", "expiresFraction",
            "expiresYear", "sameSite",      "spelling",         "limitOutput",   "limitInput"});
}

// The names and values of a Pairs record, in order
std::string namesAndValues(const std::vector<uint8_t>& cookies) {
    Rope v = ropeFromBytesCut(store(), cookies.data(), cookies.size(), {});
    record::Reader r(v);
    if (!r.valid() || r.root().kind != record::Kind::Array) fail("Cookies isn't a list");
    std::string s;
    const record::Item root = r.root();
    for (uint32_t k = 0; k < root.count; ++k) {
        const record::Item c = r.child(root, k);
        if (c.kind != record::Kind::Object || c.count < 2) fail("a cookie isn't a record");
        const record::Item n = r.child(c, 0), val = r.child(c, 1);
        if (r.key(n) != "name" || r.key(val) != "value")
            fail("a cookie doesn't start with its pair");
        s += r.text(n) + "\x01" + r.text(val) + "\x02";
    }
    return s;
}

// Whether every cookie of a Cookies record has an empty problems list
bool noProblems(const std::vector<uint8_t>& cookies) {
    Rope v = ropeFromBytesCut(store(), cookies.data(), cookies.size(), {});
    record::Reader r(v);
    const record::Item root = r.root();
    for (uint32_t k = 0; k < root.count; ++k) {
        const record::Item c = r.child(root, k);
        for (uint32_t m = 0; m < c.count; ++m) {
            const record::Item it = r.child(c, m);
            if (r.key(it) == "problems" && it.count) return false;
        }
    }
    return true;
}

// The text's lines as Parse cookies reads them (a byte order mark, blank lines and header names
// left out), joined as Compose cookie writes them; none when a byte isn't ASCII
std::optional<std::string> linesWritten(const std::vector<uint8_t>& in, bool set) {
    std::string t(in.begin(), in.end());
    for (char c : t)
        if (static_cast<uint8_t>(c) >= 0x80) return std::nullopt;
    auto trim = [](std::string s) {
        size_t a = s.find_first_not_of(" \t"), b = s.find_last_not_of(" \t");
        return a == std::string::npos ? std::string() : s.substr(a, b - a + 1);
    };
    std::string out;
    size_t i = 0;
    while (i <= t.size()) {
        size_t j = t.find_first_of("\r\n", i);
        if (j == std::string::npos) j = t.size();
        std::string l = trim(t.substr(i, j - i));
        for (std::string name : {"set-cookie", "cookie"}) {
            if (l.size() <= name.size()) continue;
            std::string head = l.substr(0, name.size());
            for (char& c : head) c = static_cast<char>(std::tolower(static_cast<uint8_t>(c)));
            std::string rest = trim(l.substr(name.size()));
            if (head == name && !rest.empty() && rest.front() == ':') {
                l = trim(rest.substr(1));
                break;
            }
        }
        if (!l.empty()) out += (out.empty() ? "" : set ? "\n" : "; ") + l;
        if (j < t.size() && t[j] == '\r' && j + 1 < t.size() && t[j + 1] == '\n') ++j;
        i = j + 1;
    }
    return out;
}

// A composed text read back in the same form: the same names and values, and the same text again
void readBack(const std::string& form, const std::vector<uint8_t>& text, const std::string& pairs) {
    RawParams p;
    p["form"] = RawParam::ofString(form);
    Out back = run("web.cookie.parse", p, {{"in", text}}, {{"in", kText}});
    if (!back.error.empty()) {
        // A Cookie header of no pairs is empty text, which Parse cookies refuses
        if (text.empty() && back.error == "empty" && pairs.empty()) return;
        fail("a composed cookie doesn't read back");
    }
    if (!pairs.empty() && namesAndValues(back.values.at(0)) != pairs)
        fail("a composed cookie reads back to other names or values");
    Out again = run("web.cookie.compose", p, {{"in", back.values.at(0)}}, {{"in", kRecord}});
    if (!again.error.empty() || again.values.at(0) != text)
        fail("a composed cookie read back composes to another text");
}

void fuzz(uint8_t mode, uint8_t a, const std::vector<uint8_t>& in, size_t pieces) {
    const std::string form = kForms[a % 3];
    RawParams p;
    p["form"] = RawParam::ofString(form);
    switch (mode % 3) {
    case 0: {
        Out w = both("web.cookie.parse", p, in, pieces, a, "Parse cookies in pieces differs");
        if (!w.error.empty()) {
            if (!parseError(w.error)) fail("Parse cookies refused with another error");
            break;
        }
        // Pairs are the cookies' names and values
        std::string pairs;
        Rope v = ropeFromBytesCut(store(), w.values.at(1).data(), w.values.at(1).size(), {});
        record::Reader r(v);
        if (!r.valid() || r.root().kind != record::Kind::Array) fail("Pairs isn't a list");
        for (uint32_t k = 0; k < r.root().count; ++k) {
            const record::Item c = r.child(r.root(), k);
            pairs += r.text(r.child(c, 0)) + "\x01" + r.text(r.child(c, 1)) + "\x02";
        }
        if (pairs != namesAndValues(w.values.at(0))) fail("Pairs aren't the cookies' pairs");
        break;
    }
    case 1: {
        // A form chosen, so the text composed reads back in the same one
        const std::string f = form != "auto" ? form : a & 4 ? "cookie" : "setCookie";
        p["form"] = RawParam::ofString(f);
        Out w = run("web.cookie.parse", p, {{"in", in}}, {{"in", kText}});
        if (!w.error.empty()) {
            if (!parseError(w.error)) fail("Parse cookies refused with another error");
            break;
        }
        Out c = run("web.cookie.compose", p, {{"in", w.values.at(0)}}, {{"in", kRecord}});
        if (!c.error.empty()) {
            if (!composeError(c.error)) fail("Compose cookie refused with another error");
            break;
        }
        readBack(f, c.values.at(0), namesAndValues(w.values.at(0)));
        // Text with no problem noted comes back byte for byte: each attribute's spelling, other's
        // places, the separators
        if (noProblems(w.values.at(0))) {
            auto want = linesWritten(in, f == "setCookie");
            if (want && std::string(c.values.at(0).begin(), c.values.at(0).end()) != *want)
                fail("text with no problem noted composes to other text");
        }
        break;
    }
    case 2: {
        Out c = run("web.cookie.compose", p, {{"in", in}}, {{"in", kText}});
        if (!c.error.empty()) {
            if (!composeError(c.error)) fail("Compose cookie refused with another error");
            break;
        }
        // Auto's form, as the text shows it: lines (Set-Cookie) or a Cookie header
        std::string f = form;
        if (f == "auto") {
            const std::string t(c.values.at(0).begin(), c.values.at(0).end());
            f = t.find("; ") != std::string::npos || t.find('\n') != std::string::npos ? ""
                                                                                       : "cookie";
            if (f.empty()) break;
        }
        readBack(f, c.values.at(0), {});
        break;
    }
    }
}

#elif defined(BM_FUZZ_URI)

bool parseError(const std::string& e) {
    return oneOf(e, {"emptyScheme", "badScheme", "unclosedBracket", "afterBracket", "portDigits",
                     "portIpv6", "portRange", "limitOutput", "limitInput"});
}

// Whether a URI record lists problems
bool problemsNoted(const std::vector<uint8_t>& uri) {
    Rope v = ropeFromBytesCut(store(), uri.data(), uri.size(), {});
    record::Reader r(v);
    const record::Item root = r.root();
    for (uint32_t m = 0; m < root.count; ++m) {
        const record::Item it = r.child(root, m);
        if (r.key(it) == "problems") return it.count > 0;
    }
    return false;
}

void fuzz(uint8_t mode, uint8_t a, const std::vector<uint8_t>& in, size_t pieces) {
    RawParams p;
    p["plus"] = RawParam::ofBool(a & 1);
    Out w = mode % 3 == 0 ? both("web.uri.parse", p, in, pieces, a, "Parse URI in pieces differs")
                          : run("web.uri.parse", p, {{"in", in}}, {{"in", kText}});
    if (!w.error.empty()) {
        if (!parseError(w.error)) fail("Parse URI refused with another error");
        return;
    }
    const std::vector<uint8_t>& uri = w.values.at(0);
    dumpOf(uri);
    dumpOf(w.values.at(1));
    if (mode % 3 == 0) return;
    const bool pairs = mode % 3 == 2;
    std::vector<std::pair<std::string, std::vector<uint8_t>>> ports{{"in", uri}};
    std::map<std::string, VType> types{{"in", kRecord}};
    if (pairs) {
        ports.push_back({"query", w.values.at(1)});
        types["query"] = kRecord;
    }
    Out c = run("web.uri.compose", p, ports, types);
    if (!c.error.empty()) {
        // An IPv6 host whose address holds what an IP literal can't, which Parse URI notes
        if (c.error == "ipLiteralChar" && problemsNoted(uri)) return;
        fail("Compose URI refused what Parse URI made");
    }
    Out back = run("web.uri.parse", p, {{"in", c.values.at(0)}}, {{"in", kText}});
    if (!back.error.empty()) fail("a composed URI doesn't read back");
    for (const char* m : {"scheme", "port", "ipv6", "ipvFuture"})
        if (member(uri, m) != member(back.values.at(0), m))
            fail("a composed URI reads back other parts");
    for (const char* m : {"user", "password", "host", "path", "fragment"})
        if (member(uri, "decoded", m) != member(back.values.at(0), "decoded", m))
            fail("a composed URI reads back to other decoded parts");
    if (pairs && dumpOf(back.values.at(1)) != dumpOf(w.values.at(1)))
        fail("a composed URI's pairs read back to other pairs");
    std::vector<std::pair<std::string, std::vector<uint8_t>>> again{{"in", back.values.at(0)}};
    if (pairs) again.push_back({"query", back.values.at(1)});
    Out c2 = run("web.uri.compose", p, again, types);
    if (!c2.error.empty() || c2.values.at(0) != c.values.at(0))
        fail("a composed URI read back composes to another text");
}

#else
#error "build with BM_FUZZ_COOKIE or BM_FUZZ_URI"
#endif

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 2) return 0;
    const uint8_t mode = data[0], a = data[1];
    std::vector<uint8_t> in(data + 2, data + size);
    const size_t pieces = 1 + (static_cast<size_t>(a) * 13 + mode) % 300;
    fuzz(mode, a, in, pieces);
    return 0;
}

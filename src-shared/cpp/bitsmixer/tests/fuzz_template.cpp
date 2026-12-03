// Template (ENGINE.md, "Template") under libFuzzer + AddressSanitizer, against a plain reference
// written here: the slots' parser, the rules, each escaping, the bytes rules and the missing
// rules, run in steps of a size the input picks.
//
// The input: a mode byte, a rules byte, then the template up to the next zero, then the slots'
// values one after another, each up to the next zero. The rules byte gives the first four slots'
// escapings (two bits each; the others repeat them). The mode's bits:
// - 1: the values are bytes, read by the bytes rule in bits 2 and 4 (Base64, Hex, Text, Detect);
// - 8: a slot with no value is written as nothing (else the run fails naming it);
// - 16 and 32: the step's budget (1, 7, 4096 bytes of work, or the whole run);
// - 64: the first slot's value is a number made from its bytes, and 128 a bool (compared only
//   for no crash).
// The rules: no crash, no leak, no hang, the reference's text or its refusal's key exactly, and no
// exception but the typed op errors.
#include "core/chunk_sink.h"
#include "core/errors.h"
#include "core/number.h"
#include "core/store.h"
#include "engine/op.h"
#include "engine/op_spec.h"
#include "engine/params.h"
#include "engine/run.h"
#include "record/text_slots.h"
#include "text/detect.h"

#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

constexpr const char* kOp = "text.template.fill";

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
        c.chunkSize = 4u << 10; // small: the texts cross chunks
        c.spill = false;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

const char* kEscapes[4] = {"none", "json", "xml", "url"};
const char* kBytes[4] = {"base64", "hex", "text", "detect"};

// The reference's answer: the text, or the error key's last word
struct Expect {
    std::string text;
    std::string error;
};

// A text's code points up to its first sequence that isn't UTF-8 (RFC 3629), and whether there's
// none
struct Decoded {
    std::vector<uint32_t> cps;
    bool whole = true;
};

Decoded decode(const std::string& s) {
    Decoded d;
    std::vector<uint32_t>& out = d.cps;
    size_t i = 0;
    while (i < s.size()) {
        const uint8_t a = static_cast<uint8_t>(s[i]);
        if (a < 0x80) {
            out.push_back(a);
            ++i;
            continue;
        }
        size_t len;
        uint32_t cp, min;
        if (a >= 0xC2 && a <= 0xDF) {
            len = 2, cp = a & 0x1F, min = 0x80;
        } else if (a >= 0xE0 && a <= 0xEF) {
            len = 3, cp = a & 0x0F, min = 0x800;
        } else if (a >= 0xF0 && a <= 0xF4) {
            len = 4, cp = a & 0x07, min = 0x10000;
        } else {
            d.whole = false;
            return d;
        }
        bool ok = i + len <= s.size();
        for (size_t k = 1; ok && k < len; ++k) {
            const uint8_t b = static_cast<uint8_t>(s[i + k]);
            ok = (b & 0xC0) == 0x80;
            cp = (cp << 6) | (b & 0x3F);
        }
        if (!ok || cp < min || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) {
            d.whole = false;
            return d;
        }
        out.push_back(cp);
        i += len;
    }
    return d;
}

bool xmlChar(uint32_t cp) {
    return cp == 0x9 || cp == 0xA || cp == 0xD || (cp >= 0x20 && cp <= 0xD7FF) ||
           (cp >= 0xE000 && cp <= 0xFFFD) || (cp >= 0x10000 && cp <= 0x10FFFF);
}

std::string utf8(uint32_t cp) {
    std::string o;
    if (cp < 0x80) {
        o += static_cast<char>(cp);
    } else if (cp < 0x800) {
        o += static_cast<char>(0xC0 | (cp >> 6));
        o += static_cast<char>(0x80 | (cp & 0x3F));
    } else if (cp < 0x10000) {
        o += static_cast<char>(0xE0 | (cp >> 12));
        o += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        o += static_cast<char>(0x80 | (cp & 0x3F));
    } else {
        o += static_cast<char>(0xF0 | (cp >> 18));
        o += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
        o += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        o += static_cast<char>(0x80 | (cp & 0x3F));
    }
    return o;
}

std::string hexOf(const std::string& s, const char* digits) {
    std::string o;
    for (unsigned char c : s) {
        o += digits[c >> 4];
        o += digits[c & 15];
    }
    return o;
}

std::string base64Of(const std::string& s) {
    static const char* abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string o;
    size_t i = 0;
    for (; i + 3 <= s.size(); i += 3) {
        uint32_t x = (uint32_t{static_cast<uint8_t>(s[i])} << 16) |
                     (uint32_t{static_cast<uint8_t>(s[i + 1])} << 8) |
                     static_cast<uint8_t>(s[i + 2]);
        for (int k = 18; k >= 0; k -= 6) o += abc[(x >> k) & 63];
    }
    if (i < s.size()) {
        uint32_t x = uint32_t{static_cast<uint8_t>(s[i])} << 16;
        if (i + 1 < s.size()) x |= uint32_t{static_cast<uint8_t>(s[i + 1])} << 8;
        o += abc[x >> 18];
        o += abc[(x >> 12) & 63];
        o += i + 1 < s.size() ? abc[(x >> 6) & 63] : '=';
        o += '=';
    }
    return o;
}

// One value's text escaped, or the refusal's word
Expect escaped(const std::string& text, int escape, bool bytesAsText) {
    if (escape == 3) {
        std::string o;
        if (bytesAsText && !decode(text).whole) return {"", "slotBytesNotUtf8"};
        for (unsigned char c : text) {
            const bool unreserved = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
                                    (c >= '0' && c <= '9') || c == '-' || c == '.' || c == '_' ||
                                    c == '~';
            if (unreserved)
                o += static_cast<char>(c);
            else
                o += "%" + hexOf(std::string(1, static_cast<char>(c)), "0123456789ABCDEF");
        }
        return {o, ""};
    }
    if (escape == 0 && !bytesAsText) return {text, ""};
    // The first problem in the text's order is the refusal: a character XML can't hold before a
    // sequence that isn't UTF-8, or the other way round
    const Decoded d = decode(text);
    std::string o;
    for (uint32_t cp : d.cps) {
        if (escape == 1) {
            switch (cp) {
            case '"':
                o += "\\\"";
                break;
            case '\\':
                o += "\\\\";
                break;
            case '\b':
                o += "\\b";
                break;
            case '\f':
                o += "\\f";
                break;
            case '\n':
                o += "\\n";
                break;
            case '\r':
                o += "\\r";
                break;
            case '\t':
                o += "\\t";
                break;
            default:
                if (cp < 0x20)
                    o += "\\u00" + hexOf(std::string(1, static_cast<char>(cp)), "0123456789abcdef");
                else
                    o += utf8(cp);
            }
        } else if (escape == 2) {
            if (!xmlChar(cp)) return {"", "slotXmlChar"};
            switch (cp) {
            case '&':
                o += "&amp;";
                break;
            case '<':
                o += "&lt;";
                break;
            case '>':
                o += "&gt;";
                break;
            case '"':
                o += "&quot;";
                break;
            default:
                o += utf8(cp);
            }
        } else {
            o += utf8(cp);
        }
    }
    if (!d.whole) return {"", bytesAsText ? "slotBytesNotUtf8" : "slotNotUtf8"};
    return {o, ""};
}

std::vector<uint8_t> integer(uint64_t x) {
    std::vector<uint8_t> mag;
    for (uint64_t c = x; c; c >>= 8) mag.push_back(static_cast<uint8_t>(c));
    std::vector<uint8_t> v;
    number::writeInteger(mag, false, v);
    return v;
}

std::string quoted(const std::string& s) {
    std::string o = "\"";
    for (unsigned char c : s) {
        if (c == '"' || c == '\\') {
            o += '\\';
            o += static_cast<char>(c);
        } else if (c < 0x20) {
            o += "\\u00" + hexOf(std::string(1, static_cast<char>(c)), "0123456789abcdef");
        } else {
            o += static_cast<char>(c);
        }
    }
    return o + "\"";
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 2 || size > 64 * 1024) return 0;
    const uint8_t mode = data[0], rulesByte = data[1];
    data += 2;
    size -= 2;
    const uint8_t* zero = static_cast<const uint8_t*>(std::memchr(data, 0, size));
    const size_t head = zero ? static_cast<size_t>(zero - data) : size;
    const std::string tpl(reinterpret_cast<const char*>(data), head);
    std::vector<std::string> values;
    for (size_t at = zero ? head + 1 : size; at < size;) {
        const uint8_t* end = static_cast<const uint8_t*>(std::memchr(data + at, 0, size - at));
        const size_t len = end ? static_cast<size_t>(end - (data + at)) : size - at;
        values.emplace_back(reinterpret_cast<const char*>(data + at), len);
        at += len + 1;
    }

    const bool asBytes = mode & 1;
    const int bytesRule = ((mode >> 1) & 1) | (((mode >> 2) & 1) << 1);
    const bool empty = mode & 8;
    const uint64_t steps[4] = {1, 7, 4096, UINT64_MAX};
    const uint64_t step = steps[(mode >> 4) & 3];
    const bool number = mode & 64, boolean = mode & 128;

    // The reference: the slots, then each one's rules
    Expect expect;
    record::TextSlots parsed;
    std::string rules = "[]";
    try {
        parsed = record::parseTextSlots(tpl);
    } catch (const record::SlotError& e) {
        expect.error = e.name;
    }
    if (expect.error.empty() && parsed.names.size() > 256) expect.error = "templateSlotsMax";
    if (expect.error.empty()) {
        rules = "[";
        for (size_t k = 0; k < parsed.names.size(); ++k) {
            const int escape = (rulesByte >> (2 * (k % 4))) & 3;
            rules += std::string(k ? "," : "") + "{\"name\":" + quoted(parsed.names[k]) +
                     ",\"escape\":\"" + kEscapes[escape] + "\",\"bytes\":\"" + kBytes[bytesRule] +
                     "\",\"missing\":\"" + (empty ? "empty" : "fail") + "\"}";
        }
        rules += "]";
        for (size_t k = 0; k < parsed.names.size() && expect.error.empty(); ++k) {
            if (k >= values.size() && !empty) expect.error = "slotMissing";
        }
    }
    const bool compare = !(number || boolean) || parsed.names.empty();
    if (expect.error.empty()) {
        std::vector<Expect> made(parsed.names.size());
        for (size_t k = 0; k < parsed.names.size(); ++k) {
            if (k >= values.size()) continue;
            const int escape = (rulesByte >> (2 * (k % 4))) & 3;
            std::string text = values[k];
            bool asText = false;
            if (asBytes) {
                int rule = bytesRule;
                if (rule == 3) {
                    const size_t n = std::min(text.size(), text::detect::kWindow);
                    rule = text::detect::isPlainUtf8(reinterpret_cast<const uint8_t*>(text.data()),
                                                     n, text.size() > n)
                               ? 2
                               : 0;
                }
                if (rule == 0) text = base64Of(text);
                if (rule == 1) text = hexOf(text, "0123456789abcdef");
                asText = rule == 2;
            }
            made[k] = escaped(text, escape, asText);
        }
        for (const auto& p : parsed.pieces) {
            if (!p.slot) {
                expect.text += p.text;
                continue;
            }
            if (p.index >= values.size()) continue;
            if (!made[p.index].error.empty()) {
                expect.error = made[p.index].error;
                break;
            }
            expect.text += made[p.index].text;
        }
    }

    // The op, in steps
    const OpSpec* spec = findOp(kOp);
    if (!spec) std::abort();
    RawParams params;
    params["template"] = RawParam::ofString(tpl);
    params["slots"] = RawParam::ofString(rules);
    RunInputs inputs;
    std::vector<ValueType> types;
    for (size_t k = 0; k < values.size() && k < 256; ++k) {
        std::vector<uint8_t> b(values[k].begin(), values[k].end());
        if (k == 0 && number) {
            uint64_t x = 0;
            std::memcpy(&x, b.data(), std::min<size_t>(b.size(), 8));
            b = integer(x);
        } else if (k == 0 && boolean) {
            b = {static_cast<uint8_t>(b.size() & 1)};
        }
        inputs["slot" + std::to_string(k + 1)] = ropeFromBytes(store(), b.data(), b.size());
    }
    std::string got, error;
    try {
        PreparedRun pr = prepareRun(*spec, params, inputs, effectiveLimits(*spec, {}));
        std::vector<ChunkSink> sinks = makeSinks(store(), *spec, pr.limits);
        for (size_t k = 0; k < spec->inputs.size(); ++k) {
            ValueType t = asBytes ? ValueType::Bytes : ValueType::Text;
            if (k == 0 && number) t = ValueType::Number;
            if (k == 0 && boolean && !number) t = ValueType::Bool;
            types.push_back(t);
        }
        CancelToken never;
        Progress progress;
        OpContext ctx(*spec, pr.params, pr.inputs, sinks, progress, never, pr.limits, &store(),
                      {VType{ValueType::Text}}, types);
        std::unique_ptr<Op> op = spec->make();
        auto* whole = dynamic_cast<WholeOp*>(op.get());
        if (!whole) std::abort();
        while (!whole->step(ctx, step)) {
        }
        Rope r = sinks[0].finish();
        got.resize(static_cast<size_t>(r.size()));
        if (!got.empty()) r.read(0, got.size(), reinterpret_cast<uint8_t*>(got.data()));
    } catch (const OpError& e) {
        error = e.key(kOp);
        const size_t dot = error.rfind('.');
        error = dot == std::string::npos ? error : error.substr(dot + 1);
    }
    if (!compare) return 0;
    if (error != expect.error) std::abort();
    if (error.empty() && got != expect.text) std::abort();
    return 0;
}

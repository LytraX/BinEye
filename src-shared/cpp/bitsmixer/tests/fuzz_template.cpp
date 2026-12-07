// Template (ENGINE.md, "Template") under libFuzzer + AddressSanitizer, against a plain reference
// written here: the slots' parser in each syntax, the rules, each escaping, the bytes rules and the
// missing rules, run in steps of a size the input picks.
//
// The input: a mode byte, a rules byte, a syntax byte, then the template up to the next zero, then
// the slots' values one after another, each up to the next zero. The syntax byte's low three bits
// pick the syntax (of five, wrapping); the first four slots' escapings (of five, wrapping; the
// others repeat them) are two bits each of the rules byte and one bit each of the syntax byte's
// four high bits. The mode's bits:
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

#include <algorithm>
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

const char* kEscapes[5] = {"none", "json", "xmlText", "xmlAttribute", "url"};
const char* kSyntaxes[5] = {"dollar", "shell", "brace", "mustache", "percent"};
enum { kNone, kJson, kXmlText, kXmlAttribute, kUrl };
enum { kDollar, kShell, kBrace, kMustache, kPercent };
const char* kBytes[4] = {"base64", "hex", "text", "detect"};

// The reference's reading of a template: its pieces (a literal text, or a slot's index) and
// names, or the refusal's word
struct RefPiece {
    bool slot = false;
    std::string text;
    size_t index = 0;
};
struct RefSlots {
    std::vector<RefPiece> pieces;
    std::vector<std::string> names;
    std::string error;
};

bool isName(const std::string& n) {
    if (n.empty()) return false;
    for (size_t i = 0; i < n.size(); ++i) {
        const char c = n[i];
        const bool letter = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_';
        if (!letter && !(i > 0 && c >= '0' && c <= '9')) return false;
    }
    return true;
}

std::string_view trimmed(std::string_view word) {
    const auto first = word.find_first_not_of(" \t");
    if (first == std::string_view::npos) return {};
    return word.substr(first, word.find_last_not_of(" \t") - first + 1);
}

bool refPercentValue(std::string_view field) {
    const auto eq = field.find('=');
    if (eq == std::string_view::npos) return false;
    const auto key = trimmed(field.substr(0, eq));
    const auto digits = field.substr(eq + 1);
    const auto first = digits.find_first_not_of(" \t");
    return (key == "height" || key == "width") && first != std::string_view::npos &&
           digits.find_first_not_of("0123456789", first) == std::string_view::npos;
}

RefSlots refParse(const std::string& s, int syntax) {
    RefSlots r;
    std::string lit;
    auto add = [&](const std::string& name) {
        if (!lit.empty()) r.pieces.push_back({false, lit, 0});
        lit.clear();
        size_t k = 0;
        while (k < r.names.size() && r.names[k] != name) ++k;
        if (k == r.names.size()) r.names.push_back(name);
        r.pieces.push_back({true, "", k});
    };
    // Closed slots have a name and optional single-line metadata after a pipe.
    auto take = [&](size_t& i, size_t from, const std::string& close, bool trim) {
        size_t end = s.find(close, from);
        if (end == std::string::npos) {
            r.error = "slotUnclosed";
            return false;
        }
        const auto pipe = s.find('|', from);
        const auto lineEnd = s.find_first_of("\r\n", from);
        if (pipe < end && syntax == kPercent) {
            for (size_t field = pipe + 1; end < lineEnd;) {
                std::string_view option(s.data() + field, end - field);
                const auto comma = option.rfind(',');
                if (comma != std::string_view::npos) option.remove_prefix(comma + 1);
                if (!refPercentValue(option)) break;
                const auto after = s.find_first_not_of(" \t", end + 1);
                if (after == std::string::npos) break;
                if (s[after] == '%') {
                    end = after;
                    break;
                }
                if (s[after] != ',') break;
                field = after + 1;
                end = s.find('%', field);
                if (end == std::string::npos) {
                    r.error = "slotUnclosed";
                    return false;
                }
            }
        }
        const bool options = pipe < end && end < lineEnd;
        const std::string_view word(s.data() + from, (options ? pipe : end) - from);
        const std::string name(trim || options ? trimmed(word) : word);
        if (!isName(name)) {
            r.error = "slotName";
            return false;
        }
        add(name);
        i = end + close.size();
        return true;
    };
    auto starts = [&](size_t i, const char* w) { return s.compare(i, std::strlen(w), w) == 0; };
    size_t i = 0;
    while (i < s.size() && r.error.empty()) {
        const char c = s[i];
        if (syntax == kDollar) {
            if (starts(i, "$${")) {
                lit += "${";
                i += 3;
            } else if (starts(i, "${")) {
                take(i, i + 2, "}", false);
            } else {
                lit += c;
                ++i;
            }
        } else if (syntax == kShell) {
            if (starts(i, "$$")) {
                lit += '$';
                i += 2;
            } else if (starts(i, "${")) {
                take(i, i + 2, "}", false);
            } else if (c == '$' && i + 1 < s.size() && isName(std::string(1, s[i + 1]))) {
                size_t e = i + 1;
                while (e < s.size() && isName("a" + std::string(1, s[e]))) ++e;
                add(s.substr(i + 1, e - i - 1));
                i = e;
            } else {
                lit += c;
                ++i;
            }
        } else if (syntax == kBrace) {
            if (starts(i, "{{") || starts(i, "}}")) {
                lit += c;
                i += 2;
            } else if (c == '}') {
                r.error = "slotStray";
            } else if (c == '{') {
                take(i, i + 1, "}", false);
            } else {
                lit += c;
                ++i;
            }
        } else if (syntax == kMustache) {
            if (starts(i, "{{{")) {
                r.error = "slotTag";
            } else if (starts(i, "{{")) {
                size_t f = i + 2;
                while (f < s.size() && (s[f] == ' ' || s[f] == '\t')) ++f;
                if (f < s.size() && std::strchr("#^/>!=&", s[f]) && s[f] != 0)
                    r.error = "slotTag";
                else
                    take(i, i + 2, "}}", true);
            } else {
                lit += c;
                ++i;
            }
        } else {
            if (starts(i, "%%")) {
                lit += '%';
                i += 2;
            } else if (c == '%') {
                take(i, i + 1, "%", false);
            } else {
                lit += c;
                ++i;
            }
        }
    }
    if (!lit.empty()) r.pieces.push_back({false, lit, 0});
    return r;
}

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
    if (escape == kUrl) {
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
    if (escape == kNone && !bytesAsText) return {text, ""};
    // The first problem in the text's order is the refusal: a character XML can't hold before a
    // sequence that isn't UTF-8, or the other way round
    const Decoded d = decode(text);
    std::string o;
    for (uint32_t cp : d.cps) {
        if (escape == kJson) {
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
        } else if (escape == kXmlText || escape == kXmlAttribute) {
            if (!xmlChar(cp)) return {"", "slotXmlChar"};
            const bool attribute = escape == kXmlAttribute;
            if (cp == '&')
                o += "&amp;";
            else if (cp == '<')
                o += "&lt;";
            else if (cp == '>')
                o += "&gt;";
            else if (cp == '\r')
                o += "&#13;";
            else if (attribute && cp == '"')
                o += "&quot;";
            else if (attribute && cp == '\'')
                o += "&apos;";
            else if (attribute && cp == '\t')
                o += "&#9;";
            else if (attribute && cp == '\n')
                o += "&#10;";
            else
                o += utf8(cp);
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
    if (size < 3 || size > 64 * 1024) return 0;
    const uint8_t mode = data[0], rulesByte = data[1], syntaxByte = data[2];
    data += 3;
    size -= 3;
    const int syntax = (syntaxByte & 7) % 5;
    auto escapeOf = [&](size_t k) {
        const int low = (rulesByte >> (2 * (k % 4))) & 3;
        const int high = (syntaxByte >> (3 + k % 4)) & 1;
        return (low | (high << 2)) % 5;
    };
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
    const RefSlots parsed = refParse(tpl, syntax);
    std::string rules = "[]";
    expect.error = parsed.error;
    // Mustache's unclosed slot has its own words: there's no literal to write instead
    if (expect.error == "slotUnclosed" && syntax == kMustache) expect.error = "slotUnclosedTag";
    // The engine's parser must read the template as the reference does
    try {
        const record::TextSlots engine =
            record::parseTextSlots(tpl, static_cast<record::SlotSyntax>(syntax), true);
        const auto samePiece = [](const record::TextSlots::Piece& a, const RefPiece& b) {
            return a.slot == b.slot && (a.slot ? a.index == b.index : a.text == b.text);
        };
        if (!parsed.error.empty() || engine.names != parsed.names ||
            !std::equal(engine.pieces.begin(), engine.pieces.end(), parsed.pieces.begin(),
                        parsed.pieces.end(), samePiece))
            std::abort();
    } catch (const record::SlotError& e) {
        if (e.name != parsed.error) std::abort();
    }
    if (expect.error.empty() && parsed.names.size() > 256) expect.error = "templateSlotsMax";
    if (expect.error.empty()) {
        rules = "[";
        for (size_t k = 0; k < parsed.names.size(); ++k) {
            const int escape = escapeOf(k);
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
            const int escape = escapeOf(k);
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
    params["syntax"] = RawParam::ofString(kSyntaxes[syntax]);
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

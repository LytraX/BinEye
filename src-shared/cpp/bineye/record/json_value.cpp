#include "json_value.h"

#include "convert.h"
#include "format.h"
#include "tree_record.h"

#include <algorithm>

namespace bineye::record {

const JsonValue* JsonValue::find(std::string_view name) const {
    const JsonValue* found = nullptr;
    for (const auto& [k, v] : members) {
        if (k == name) found = &v;
    }
    return found;
}

namespace {

class Parser {
public:
    Parser(std::string_view s, const JsonValueLimits& limits) : s_(s), lim_(limits) {}

    JsonValue document() {
        space();
        JsonValue v = value(0, false);
        space();
        if (i_ != s_.size()) fail("text after the value");
        return v;
    }

private:
    [[noreturn]] void fail(const char* why) { throw JsonValueError{why, i_}; }

    void space() {
        while (i_ < s_.size() &&
               (s_[i_] == ' ' || s_[i_] == '\t' || s_[i_] == '\n' || s_[i_] == '\r'))
            ++i_;
    }

    bool literal(std::string_view word) {
        if (s_.compare(i_, word.size(), word) != 0) return false;
        i_ += word.size();
        return true;
    }

    JsonValue value(uint32_t depth, bool inArray) {
        if (i_ >= s_.size()) fail("a value is missing");
        if (++values_ > lim_.maxValues)
            fail(("more than " + std::to_string(lim_.maxValues) + " values").c_str());
        JsonValue v;
        char c = s_[i_];
        if (c == '{' || c == '[') {
            if (depth >= lim_.maxDepth) fail("nested too deep");
            bool object = c == '{';
            if (object && inArray && lim_.onArrayObject) lim_.onArrayObject(lim_.arg);
            v.type = object ? JsonValue::Type::Object : JsonValue::Type::Array;
            ++i_;
            space();
            if (i_ < s_.size() && s_[i_] == (object ? '}' : ']')) {
                ++i_;
                return v;
            }
            for (;;) {
                space();
                if (object) {
                    if (i_ >= s_.size() || s_[i_] != '"') fail("a name is expected");
                    std::string name = string();
                    space();
                    if (i_ >= s_.size() || s_[i_] != ':') fail("`:` is expected");
                    ++i_;
                    space();
                    v.members.push_back({std::move(name), value(depth + 1, false)});
                } else {
                    v.items.push_back(value(depth + 1, true));
                }
                space();
                if (i_ < s_.size() && s_[i_] == ',') {
                    ++i_;
                    continue;
                }
                if (i_ < s_.size() && s_[i_] == (object ? '}' : ']')) {
                    ++i_;
                    return v;
                }
                fail(object ? "`,` or `}` is expected" : "`,` or `]` is expected");
            }
        }
        if (c == '"') {
            v.type = JsonValue::Type::String;
            v.text = string();
            return v;
        }
        if (literal("true")) {
            v.type = JsonValue::Type::True;
            return v;
        }
        if (literal("false")) {
            v.type = JsonValue::Type::False;
            return v;
        }
        if (literal("null")) return v;
        size_t start = i_;
        while (i_ < s_.size() &&
               (std::string_view("+-.eE0123456789").find(s_[i_]) != std::string_view::npos))
            ++i_;
        std::string_view n = s_.substr(start, i_ - start);
        if (n.empty() || !convert::isJsonNumber(n)) {
            i_ = start;
            fail("not a JSON value");
        }
        v.type = JsonValue::Type::Number;
        v.text = std::string(n);
        return v;
    }

    uint32_t hex4() {
        if (i_ + 4 > s_.size()) fail("a \\u escape is cut short");
        uint32_t x = 0;
        for (int k = 0; k < 4; ++k) {
            char c = s_[i_++];
            x <<= 4;
            if (c >= '0' && c <= '9')
                x |= static_cast<uint32_t>(c - '0');
            else if (c >= 'a' && c <= 'f')
                x |= static_cast<uint32_t>(c - 'a' + 10);
            else if (c >= 'A' && c <= 'F')
                x |= static_cast<uint32_t>(c - 'A' + 10);
            else
                fail("a \\u escape needs four hex digits");
        }
        return x;
    }

    static void put(std::string& out, uint32_t cp) {
        if (cp < 0x80) {
            out += static_cast<char>(cp);
        } else if (cp < 0x800) {
            out += static_cast<char>(0xC0 | (cp >> 6));
            out += static_cast<char>(0x80 | (cp & 0x3F));
        } else if (cp < 0x10000) {
            out += static_cast<char>(0xE0 | (cp >> 12));
            out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
            out += static_cast<char>(0x80 | (cp & 0x3F));
        } else {
            out += static_cast<char>(0xF0 | (cp >> 18));
            out += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
            out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
            out += static_cast<char>(0x80 | (cp & 0x3F));
        }
    }

    std::string string() {
        ++i_; // the opening quote
        std::string out;
        size_t runStart = i_;
        auto flushRun = [&](size_t end) {
            std::string_view run = s_.substr(runStart, end - runStart);
            if (!validUtf8(run)) {
                i_ = runStart;
                fail("not valid UTF-8");
            }
            out += run;
        };
        while (i_ < s_.size()) {
            auto c = static_cast<unsigned char>(s_[i_]);
            if (c == '"') {
                flushRun(i_);
                ++i_;
                return out;
            }
            if (c < 0x20) fail("a control character in a string");
            if (c != '\\') {
                ++i_;
                continue;
            }
            flushRun(i_);
            ++i_;
            if (i_ >= s_.size()) break;
            char e = s_[i_++];
            switch (e) {
            case '"':
                out += '"';
                break;
            case '\\':
                out += '\\';
                break;
            case '/':
                out += '/';
                break;
            case 'b':
                out += '\b';
                break;
            case 'f':
                out += '\f';
                break;
            case 'n':
                out += '\n';
                break;
            case 'r':
                out += '\r';
                break;
            case 't':
                out += '\t';
                break;
            case 'u': {
                uint32_t cp = hex4();
                // A pair is one character; any other surrogate stays itself
                if (cp >= 0xD800 && cp <= 0xDBFF && s_.compare(i_, 2, "\\u") == 0) {
                    const size_t next = i_;
                    i_ += 2;
                    const uint32_t lo = hex4();
                    if (lo >= 0xDC00 && lo <= 0xDFFF)
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                    else
                        i_ = next; // read on its own
                }
                put(out, cp);
                break;
            }
            default:
                --i_;
                fail("an unknown escape");
            }
            runStart = i_;
        }
        fail("a string isn't closed");
    }

    std::string_view s_;
    JsonValueLimits lim_;
    uint64_t values_ = 0;
    size_t i_ = 0;
};

void dump(const JsonValue& v, std::string& out) {
    switch (v.type) {
    case JsonValue::Type::Null:
        out += "null";
        return;
    case JsonValue::Type::False:
        out += "false";
        return;
    case JsonValue::Type::True:
        out += "true";
        return;
    case JsonValue::Type::Number:
        out += v.text;
        return;
    case JsonValue::Type::String:
        out += quotedKept(v.text);
        return;
    case JsonValue::Type::Array:
        out += '[';
        for (size_t i = 0; i < v.items.size(); ++i) {
            if (i) out += ',';
            dump(v.items[i], out);
        }
        out += ']';
        return;
    case JsonValue::Type::Object: {
        // By the names' bytes; a name twice keeps its order (a stable sort)
        std::vector<size_t> order(v.members.size());
        for (size_t i = 0; i < order.size(); ++i) order[i] = i;
        std::stable_sort(order.begin(), order.end(), [&](size_t a, size_t b) {
            return v.members[a].first < v.members[b].first;
        });
        out += '{';
        for (size_t k = 0; k < order.size(); ++k) {
            if (k) out += ',';
            const auto& [name, value] = v.members[order[k]];
            out += quotedKept(name);
            out += ':';
            dump(value, out);
        }
        out += '}';
        return;
    }
    }
}

} // namespace

JsonValue parseJsonValue(std::string_view text, const JsonValueLimits& limits) {
    return Parser(text, limits).document();
}

JsonValue parseJsonValue(std::string_view text, uint32_t maxDepth) {
    JsonValueLimits l;
    l.maxDepth = maxDepth;
    return parseJsonValue(text, l);
}

std::string quotedKept(std::string_view s) {
    static const char* hex = "0123456789abcdef";
    std::string out = "\"";
    size_t from = 0;
    // The characters up to `end`, escaped, without their quotes
    auto plain = [&](size_t end) {
        const std::string quoted = jsonQuoted(s.substr(from, end - from));
        out.append(quoted, 1, quoted.size() - 2);
    };
    // A surrogate's code is ED A0 80 to ED BF BF, which no UTF-8 has
    for (size_t i = 0; i + 2 < s.size(); ++i) {
        if (static_cast<unsigned char>(s[i]) != 0xED ||
            (static_cast<unsigned char>(s[i + 1]) & 0xE0) != 0xA0)
            continue;
        plain(i);
        const uint32_t cp = 0xD000u | ((static_cast<unsigned char>(s[i + 1]) & 0x3Fu) << 6) |
                            (static_cast<unsigned char>(s[i + 2]) & 0x3Fu);
        out += "\\u";
        for (int shift = 12; shift >= 0; shift -= 4) out += hex[(cp >> shift) & 15];
        i += 2;
        from = i + 1;
    }
    plain(s.size());
    out += '"';
    return out;
}

std::string canonicalJson(const JsonValue& v) {
    std::string out;
    dump(v, out);
    return out;
}

} // namespace bineye::record

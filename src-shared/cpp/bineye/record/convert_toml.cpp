// Format TOML (task 130; convert.h, ENGINE.md "Format TOML"): a data record whose root is a map,
// as TOML 1.0.
//
// - **A table** is written as its own values first (`key = value`, in the record's order), then
//   its sub-tables (`[a.b]`, each followed by its own), then its arrays of tables (`[[a.c]]`, an
//   element a header). A table with no values of its own but with sub-tables or arrays of tables
//   gets no header (`[a.b]` defines `a`); an empty one does (`[a]`).
// - **An array of tables** is an array of maps only, with at least one; any other array is a value.
// - **An array** is on one line (`[1, 2, 3]`) unless the line would pass 80 characters; then it's
//   an item a line, indented by 2, a comma after each. Inside an array, a map is an inline table
//   (`{ x = 1, y = 2 }`, always on one line) and an array is on one line.
// - **Keys** are bare when they can be (A-Za-z0-9_-), else basic strings; a header's keys joined
//   by dots.
// - **Strings** are basic (`"..."`, with escapes); a table's value with a line break is a
//   multi-line basic string. **Dates and times** from a TOML record keep their type and text; from
//   any other record they're strings.
// - **Numbers** as JSON writes them, an integer for a text without a fraction or an exponent (64
//   bits at most: intRange past them); `inf`, `-inf` and `nan` for YAML's, JSON5's and TOML's.
// - **Refused, with the path:** null (TOML has none), a root that isn't a map, a name twice, a
//   complex name, a lone surrogate. TOML 1.0 lets an array mix types, so a mixed array is written.
#include "convert_internal.h"

#include <algorithm>

namespace bineye::record {

using namespace convert;

namespace {

// The widest an array's line may be before it's an item a line
constexpr size_t kLineWidth = 80;

enum class Class : uint8_t { Value, Table, Tables };

} // namespace

struct TomlRun::Impl {
    // A table being written: its own values (phase 0), its sub-tables (1), its arrays of tables
    // (2). `cur`: the member being written (the path); `elem`: its index when it's an array of
    // tables' element; `j`: phase 2's next element
    struct Table {
        Item it;
        std::string header;
        uint8_t phase = 0;
        uint64_t k = 0, j = 0, cur = UINT64_MAX;
        int64_t elem = -1;
    };
    // An array or an inline table being written: `multi` an item a line
    struct Inline {
        Item it;
        uint64_t k = 0, cur = UINT64_MAX;
        bool multi = false;
    };

    const Reader& r;
    bool toml; // the record is TOML's (its date-times keep their type)
    std::vector<Table> tables;
    std::vector<Inline> inl;
    std::string buf;
    bool any = false; // a line written
    bool started = false;
    size_t lineStart = 0;

    explicit Impl(const Reader& reader) : r(reader), toml(reader.format() == kFormatToml) {}

    [[noreturn]] void refuse(const char* name, const Item& it) {
        std::string path = "$";
        for (const Table& t : tables) {
            if (t.elem >= 0) path += "[" + std::to_string(t.elem) + "]";
            if (t.cur != UINT64_MAX) path += segment(r, t.it, t.cur);
        }
        for (const Inline& f : inl) {
            if (f.cur != UINT64_MAX) path += segment(r, f.it, f.cur);
        }
        throw ConvertError{name, path, refusedText(r, it, std::string_view(name) == "complexKey")};
    }

    static Class classify(const Reader& r, const Item& v) {
        if (v.kind == Kind::Object) return Class::Table;
        if (v.kind != Kind::Array || v.count == 0) return Class::Value;
        for (uint64_t k = 0; k < v.count; ++k) {
            if (r.child(v, k).kind != Kind::Object) return Class::Value;
        }
        return Class::Tables;
    }

    // An integer in 64 bits (TOML 1.0: "Arbitrary 64-bit signed integers")
    static bool fits64(std::string_view n) {
        bool negative = !n.empty() && n[0] == '-';
        if (negative) n.remove_prefix(1);
        while (n.size() > 1 && n[0] == '0') n.remove_prefix(1);
        std::string_view most = negative ? "9223372036854775808" : "9223372036854775807";
        return n.size() < most.size() || (n.size() == most.size() && n <= most);
    }

    std::string number(const Item& v) {
        std::string n = r.numberText(v);
        if (n.empty()) {
            // TOML's nan keeps its sign (`-nan`), as YAML's `.nan` can't
            std::string raw = r.raw(v);
            int s = nonFiniteSign(raw);
            if (s == 0) return !raw.empty() && raw[0] == '-' ? "-nan" : "nan";
            return s < 0 ? "-inf" : "inf";
        }
        if (n.find_first_of(".eE") == std::string::npos && !fits64(n)) refuse("intRange", v);
        return n;
    }

    // A scalar's text; `top`: a table's own value, where a string with a line break is a
    // multi-line string
    std::string scalar(const Item& v, bool top) {
        if (v.kind == Kind::Null) refuse("nullValue", v);
        switch (v.kind) {
        case Kind::True:
            return "true";
        case Kind::False:
            return "false";
        case Kind::Number:
            return number(v);
        default:
            break;
        }
        if (const char* why = valueRefusal(v)) refuse(why, v);
        // A TOML date-time keeps its type and its text
        if (toml && style::date(v.style)) return r.raw(v);
        std::string s = r.text(v);
        return top && s.find('\n') != std::string::npos ? tomlMultiline(s) : tomlBasic(s);
    }

    // The length of a value on one line, or more than `budget` once it passes it
    size_t width(const Item& v, size_t budget, uint32_t depth) {
        if (depth > 64) return budget + 1;
        if (v.kind == Kind::Array || v.kind == Kind::Object) {
            size_t n = 2;
            for (uint64_t k = 0; k < v.count && n <= budget; ++k) {
                Item c = r.child(v, k);
                if (k) n += 2;
                if (v.kind == Kind::Object) n += tomlKey(r.key(c)).size() + 3;
                n += width(c, budget - std::min(n, budget), depth + 1);
            }
            if (v.kind == Kind::Object && v.count) n += 2;
            return n;
        }
        if (v.kind == Kind::String) {
            // An escape's bytes (`A`) are at most 6 a character
            if (v.length > budget * 6 + 2) return budget + 1;
            if (toml && style::date(v.style)) return v.length;
            return tomlBasic(r.text(v)).size();
        }
        if (v.kind == Kind::Null) return 4;
        return v.kind == Kind::Number ? std::max<size_t>(r.numberText(v).size(), 3)
                                      : (v.kind == Kind::True ? 4 : 5);
    }

    // A value in an array or an inline table (or a table's own value): a scalar written, or an
    // array's or inline table's frame pushed
    void value(const Item& v, bool top) {
        if (v.kind == Kind::Array || v.kind == Kind::Object) {
            if (v.count == 0) {
                buf += v.kind == Kind::Array ? "[]" : "{}";
                return;
            }
            if (tables.size() + inl.size() >= kMaxWalkDepth) throw ConvertError{"tooDeep"};
            bool multi = false;
            if (top && v.kind == Kind::Array) {
                size_t used = buf.size() - lineStart;
                multi = used + width(v, kLineWidth, 0) > kLineWidth;
            }
            buf += v.kind == Kind::Array ? "[" : "{";
            inl.push_back(Inline{v, 0, UINT64_MAX, multi});
            return;
        }
        buf += scalar(v, top);
    }

    void line() {
        buf += '\n';
        lineStart = buf.size();
        any = true;
    }

    void header(const std::string& h, bool array) {
        if (any) line();
        buf += array ? "[[" : "[";
        buf += h;
        buf += array ? "]]" : "]";
        line();
    }

    // Pushes the table `v` (the member `k` of the table on top): its header unless it needs none
    void pushTable(const Item& v, const std::string& h, int64_t elem) {
        if (tables.size() >= kMaxWalkDepth) throw ConvertError{"tooDeep"};
        bool own = false, nested = false;
        for (uint64_t k = 0; k < v.count; ++k) {
            Class c = classify(r, r.child(v, k));
            if (c == Class::Value)
                own = true;
            else
                nested = true;
        }
        if (elem >= 0 || own || !nested) header(h, elem >= 0);
        tables.push_back(Table{v, h, 0, 0, 0, UINT64_MAX, elem});
    }

    std::string joined(const Table& t, const Item& member) {
        std::string k = tomlKey(r.key(member));
        return t.header.empty() ? k : t.header + "." + k;
    }

    void flush(ChunkSink& out) {
        if (buf.empty()) return;
        out.write(reinterpret_cast<const uint8_t*>(buf.data()), buf.size());
        buf.clear();
        lineStart = 0;
    }

    // One step of the innermost array or inline table
    void inlineStep() {
        Inline& f = inl.back();
        bool object = f.it.kind == Kind::Object;
        if (f.k == f.it.count) {
            bool multi = f.multi;
            inl.pop_back();
            if (object) {
                buf += " }";
            } else if (multi) {
                buf += ",\n]";
            } else {
                buf += ']';
            }
            if (inl.empty()) line(); // the end of a table's value
            return;
        }
        Item c = r.child(f.it, f.k);
        f.cur = f.k;
        if (object) {
            buf += f.k ? ", " : " ";
            if (const char* why = memberRefusal(c)) refuse(why, c);
            buf += tomlKey(r.key(c));
            buf += " = ";
        } else if (f.multi) {
            buf += f.k ? ",\n  " : "\n  ";
        } else if (f.k) {
            buf += ", ";
        }
        ++f.k;
        value(c, false); // f may be gone from here (a frame pushed)
    }

    void tableStep() {
        Table& t = tables.back();
        if (t.phase == 0) {
            if (t.k == t.it.count) {
                t.phase = 1;
                t.k = 0;
                t.cur = UINT64_MAX;
                return;
            }
            uint64_t k = t.k++;
            Item c = r.child(t.it, k);
            t.cur = k;
            if (const char* why = memberRefusal(c)) refuse(why, c);
            if (classify(r, c) != Class::Value) return;
            buf += tomlKey(r.key(c));
            buf += " = ";
            value(c, true);
            if (inl.empty()) line();
            return;
        }
        if (t.phase == 1) {
            while (t.k < t.it.count) {
                uint64_t k = t.k++;
                Item c = r.child(t.it, k);
                if (classify(r, c) != Class::Table) continue;
                t.cur = k;
                std::string h = joined(t, c);
                pushTable(c, h, -1); // t may be gone from here
                return;
            }
            t.phase = 2;
            t.k = 0;
            t.cur = UINT64_MAX;
            return;
        }
        if (t.phase == 2) {
            while (t.k < t.it.count) {
                Item c = r.child(t.it, t.k);
                // Classified once, before its first element
                if (t.j == 0 && classify(r, c) != Class::Tables) {
                    ++t.k;
                    continue;
                }
                if (t.j == c.count) {
                    ++t.k;
                    t.j = 0;
                    continue;
                }
                t.cur = t.k;
                int64_t j = static_cast<int64_t>(t.j++);
                std::string h = joined(t, c);
                pushTable(r.child(c, static_cast<uint64_t>(j)), h, j); // t may be gone from here
                return;
            }
        }
        tables.pop_back();
    }

    bool run(uint64_t steps, ChunkSink& out) {
        if (!started) {
            started = true;
            Item root = r.root();
            if (root.kind != Kind::Object) refuse("rootNotTable", root);
            tables.push_back(Table{root, "", 0, 0, 0, UINT64_MAX, -1});
        }
        while (steps--) {
            if (!inl.empty()) {
                inlineStep();
            } else if (!tables.empty()) {
                tableStep();
            } else {
                flush(out);
                return true;
            }
            if (buf.size() >= kFlushAt) flush(out);
        }
        flush(out);
        return false;
    }
};

TomlRun::TomlRun(const Reader& r) : impl_(std::make_unique<Impl>(r)) {
    if (markupFormat(r.format())) throw ConvertError{"markupTree"};
}

TomlRun::~TomlRun() = default;

bool TomlRun::step(uint64_t steps, ChunkSink& out) {
    return impl_->run(steps, out);
}

} // namespace bineye::record

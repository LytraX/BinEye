// A format description's lexer and parser: description.h says what's here.
#include "format/description.h"

#include <algorithm>
#include <cstring>
#include <unordered_set>

namespace bineye::format {

namespace {

const char* const kSpecialNames[] = {
    "",      "_",     "_index", "_pos",   "_start",    "_end",    "_size",  "_root",     "_parent",
    "find",  "len",   "min",    "max",    "search",    "u8",      "u16le",  "u32le",     "u64le",
    "u16be", "u32be", "u64be",  "exists", "parse_int", "uint_be", "int_be", "find_last", "map",
};
static_assert(sizeof kSpecialNames / sizeof kSpecialNames[0] == kSpecialCount);

// The deepest an expression nests: a description is ours, but the parser is recursive
constexpr int kMaxNesting = 64;

struct LoadError {
    int line = 0, column = 0;
    std::string message;
};

enum class Tok : uint8_t { End, Ident, Num, Str, Punct };

struct Token {
    Tok t = Tok::End;
    std::string s;
    uint64_t n = 0;
    int line = 1, col = 1;
};

bool isAlpha(char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
}
bool isDigit(char c) {
    return c >= '0' && c <= '9';
}
bool isSpace(char c) {
    return c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\f' || c == '\v';
}
int hexValue(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

class Lexer {
public:
    explicit Lexer(std::string_view src) : s_(src) {}

    std::vector<Token> run() {
        std::vector<Token> out;
        for (;;) {
            skip();
            Token k;
            k.line = line_;
            k.col = static_cast<int>(i_ - bol_) + 1;
            if (i_ >= s_.size()) {
                out.push_back(k);
                return out;
            }
            char c = s_[i_];
            if (isAlpha(c) || c == '_') {
                size_t b = i_;
                while (i_ < s_.size() && (isAlpha(s_[i_]) || isDigit(s_[i_]) || s_[i_] == '_'))
                    ++i_;
                k.t = Tok::Ident;
                k.s = std::string(s_.substr(b, i_ - b));
            } else if (isDigit(c)) {
                number(k);
            } else if (c == '"') {
                string(k);
            } else {
                static const char* const two[] = {"==", "!=", "<=", ">=", "&&",
                                                  "||", "<<", ">>", "=>"};
                k.t = Tok::Punct;
                k.s = std::string(1, c);
                for (const char* t : two) {
                    if (s_.compare(i_, 2, t) == 0) k.s = t;
                }
                if (!std::strchr("{}()[];,.=<>!~+-*/%&|^?:", c) || c == '\0')
                    fail(k, std::string("unexpected '") + c + "'");
                i_ += k.s.size();
            }
            out.push_back(std::move(k));
        }
    }

private:
    void number(Token& k) {
        k.t = Tok::Num;
        uint64_t v = 0;
        if (s_[i_] == '0' && i_ + 1 < s_.size() && (s_[i_ + 1] == 'x' || s_[i_ + 1] == 'X')) {
            i_ += 2;
            int digits = 0;
            while (i_ < s_.size() && (hexValue(s_[i_]) >= 0 || s_[i_] == '_')) {
                if (s_[i_] != '_') {
                    if (++digits > 16) fail(k, "a number past 64 bits");
                    v = v * 16 + static_cast<uint64_t>(hexValue(s_[i_]));
                }
                ++i_;
            }
            if (!digits) fail(k, "0x with no hex digits");
        } else {
            while (i_ < s_.size() && (isDigit(s_[i_]) || s_[i_] == '_')) {
                if (s_[i_] != '_') {
                    auto d = static_cast<uint64_t>(s_[i_] - '0');
                    if (v > (UINT64_MAX - d) / 10) fail(k, "a number past 64 bits");
                    v = v * 10 + d;
                }
                ++i_;
            }
        }
        if (i_ < s_.size() && (isAlpha(s_[i_]) || s_[i_] == '_'))
            fail(k, "a letter right after a number");
        k.n = v;
    }

    void string(Token& k) {
        k.t = Tok::Str;
        ++i_;
        while (i_ < s_.size() && s_[i_] != '"') {
            char ch = s_[i_++];
            if (ch == '\n') fail(k, "a string that doesn't end on its line");
            if (ch != '\\') {
                k.s.push_back(ch);
                continue;
            }
            if (i_ >= s_.size()) break;
            char e = s_[i_++];
            switch (e) {
            case 'x': {
                int hi = i_ < s_.size() ? hexValue(s_[i_]) : -1;
                int lo = i_ + 1 < s_.size() ? hexValue(s_[i_ + 1]) : -1;
                if (hi < 0 || lo < 0) fail(k, "\\x needs two hex digits");
                k.s.push_back(static_cast<char>(hi * 16 + lo));
                i_ += 2;
                break;
            }
            case 'n':
                k.s.push_back('\n');
                break;
            case 'r':
                k.s.push_back('\r');
                break;
            case 't':
                k.s.push_back('\t');
                break;
            case '0':
                k.s.push_back('\0');
                break;
            case '\\':
            case '"':
                k.s.push_back(e);
                break;
            default:
                fail(k, std::string("an unknown escape \\") + e);
            }
        }
        if (i_ >= s_.size()) fail(k, "a string that doesn't end");
        ++i_;
    }

    void skip() {
        while (i_ < s_.size()) {
            char c = s_[i_];
            if (c == '\n') {
                ++line_;
                bol_ = ++i_;
            } else if (isSpace(c)) {
                ++i_;
            } else if (c == '#' || (c == '/' && i_ + 1 < s_.size() && s_[i_ + 1] == '/')) {
                while (i_ < s_.size() && s_[i_] != '\n') ++i_;
            } else {
                break;
            }
        }
    }

    [[noreturn]] void fail(const Token& k, const std::string& m) {
        throw LoadError{k.line, k.col, m};
    }

    std::string_view s_;
    size_t i_ = 0, bol_ = 0;
    int line_ = 1;
};

class Parser {
public:
    Parser(std::vector<Token> toks, Description& d) : t_(std::move(toks)), d_(d) {}

    void run() {
        bool formatSeen = false;
        while (peek().t != Tok::End) {
            if (isKw("format")) {
                if (formatSeen) fail("a second format block");
                formatSeen = true;
                ++p_;
                format();
            } else if (isKw("struct")) {
                ++p_;
                structure();
            } else if (isKw("enum") || isKw("flags")) {
                bool flags = isKw("flags");
                ++p_;
                table(flags);
            } else if (isKw("fn")) {
                ++p_;
                function();
            } else {
                fail("expected format, struct, enum, flags or fn");
            }
        }
        resolveCalls();
        if (!formatSeen) throw LoadError{1, 1, "no format block (format id { ... })"};
        if (!d_.version)
            throw LoadError{formatLine_, formatCol_, "the format block needs a version"};
        // The struct each type names
        std::unordered_map<uint32_t, uint32_t> idx;
        for (uint32_t i = 0; i < d_.structs.size(); ++i) {
            if (!idx.emplace(d_.structs[i].name, i).second) {
                throw LoadError{structLines_[i].first, structLines_[i].second,
                                "a second struct named " + d_.names[d_.structs[i].name]};
            }
        }
        auto resolve = [&](TypeRef& tr, const Stmt& st) {
            if (tr.base != Base::Struct) return;
            auto it = idx.find(tr.typeName);
            if (it == idx.end())
                throw LoadError{st.line, st.column, "an unknown type " + d_.names[tr.typeName]};
            tr.structIndex = it->second;
        };
        for (auto& s : d_.structs) {
            for (auto& st : s.body) {
                resolve(st.type, st);
                for (auto& c : st.cases) resolve(c.second, st);
            }
        }
        if (d_.root == UINT32_MAX)
            throw LoadError{formatLine_, formatCol_, "no root struct (root name;)"};
        auto it = idx.find(d_.root);
        if (it == idx.end())
            throw LoadError{formatLine_, formatCol_,
                            "the root struct " + d_.names[d_.root] + " isn't defined"};
        d_.root = it->second;
    }

private:
    const Token& peek(size_t k = 0) const { return t_[std::min(p_ + k, t_.size() - 1)]; }
    Token next() { return t_[p_ < t_.size() - 1 ? p_++ : p_]; }
    bool is(const char* punct) const { return peek().t == Tok::Punct && peek().s == punct; }
    bool isKw(const char* kw) const { return peek().t == Tok::Ident && peek().s == kw; }
    bool accept(const char* punct) {
        if (!is(punct)) return false;
        ++p_;
        return true;
    }
    void expect(const char* punct) {
        if (!accept(punct)) fail(std::string("expected '") + punct + "'");
    }
    std::string expectIdent() {
        if (peek().t != Tok::Ident) fail("expected a name");
        return next().s;
    }
    [[noreturn]] void fail(const std::string& m) const {
        const Token& k = peek();
        throw LoadError{k.line, k.col,
                        m + (k.t == Tok::End ? " (at the end)" : " (at '" + k.s + "')")};
    }

    void format() {
        formatLine_ = peek().line;
        formatCol_ = peek().col;
        // The detection catalog's ids have dashes and pluses (`macho-fat`, `pe32+`): a string then
        if (peek().t == Tok::Str)
            d_.id = next().s;
        else
            d_.id = expectIdent();
        if (d_.id.empty()) fail("an empty format id");
        expect("{");
        while (!accept("}")) {
            std::string k = expectIdent();
            if (k == "title") {
                if (peek().t != Tok::Str) fail("expected a string");
                d_.title = next().s;
            } else if (k == "version") {
                if (peek().t != Tok::Num || peek().n == 0 || peek().n > UINT32_MAX)
                    fail("expected a version from 1");
                d_.version = static_cast<uint32_t>(next().n);
            } else if (k == "endian") {
                d_.big = endianWord() == 1;
            } else if (k == "root") {
                d_.root = d_.intern(expectIdent());
            } else if (k == "detects") {
                // The catalog's ids this description reads, when they aren't its own one
                do {
                    if (peek().t != Tok::Str || peek().s.empty()) fail("expected a format id");
                    d_.detects.push_back(next().s);
                } while (accept(","));
            } else {
                --p_;
                fail("expected title, version, endian, root or detects");
            }
            expect(";");
        }
    }

    int8_t endianWord() {
        if (isKw("le") || isKw("be")) return next().s == "be" ? 1 : 0;
        fail("expected le or be");
    }

    void table(bool flags) {
        Table tb;
        tb.flags = flags;
        tb.name = d_.intern(expectIdent());
        for (const Table& o : d_.tables) {
            if (o.name == tb.name) fail("a second enum or flags named " + d_.names[tb.name]);
        }
        expect("{");
        while (!accept("}")) {
            if (peek().t != Tok::Num) fail("expected a number");
            uint64_t v = next().n;
            expect("=");
            tb.entries.emplace_back(v, d_.intern(expectIdent()));
            if (!accept(",") && !is("}")) fail("expected ',' or '}'");
        }
        d_.tables.push_back(std::move(tb));
    }

    // `fn name(a, b) = EXPR;`
    void function() {
        Function fn;
        fn.line = peek().line;
        fn.column = peek().col;
        fn.name = d_.intern(expectIdent());
        if (fn.name < kSpecialCount) {
            --p_;
            fail("a function can't take a built-in's name");
        }
        for (const Function& o : d_.functions) {
            if (o.name == fn.name) {
                --p_;
                fail("a second function named " + d_.names[fn.name]);
            }
        }
        expect("(");
        if (!accept(")")) {
            do {
                uint32_t a = d_.intern(expectIdent());
                if (a < kSpecialCount) {
                    --p_;
                    fail("an argument can't take a built-in's name");
                }
                if (std::find(fn.params.begin(), fn.params.end(), a) != fn.params.end()) {
                    --p_;
                    fail("a second argument named " + d_.names[a]);
                }
                fn.params.push_back(a);
            } while (accept(","));
            expect(")");
        }
        expect("=");
        fn.body = expr();
        expect(";");
        d_.functions.push_back(std::move(fn));
    }

    // Each call of a description's function names one, with its arguments; a function's body
    // sees its arguments, `_root`, `_size`, and `_` and `_index` (a find()'s predicate), never the
    // fields where it's called from; map() is only a `let`'s whole expression (built once there)
    void resolveCalls() {
        for (const auto& [e, where] : calls_) {
            size_t k = 0;
            while (k < d_.functions.size() && d_.functions[k].name != e->name) ++k;
            if (k == d_.functions.size())
                throw LoadError{where.first, where.second,
                                "an unknown function " + d_.names[e->name]};
            if (e->kids.size() != d_.functions[k].params.size()) {
                size_t want = d_.functions[k].params.size();
                throw LoadError{where.first, where.second,
                                d_.names[e->name] + " takes " + std::to_string(want) + " argument" +
                                    (want == 1 ? "" : "s")};
            }
            e->num = static_cast<int64_t>(k);
        }
        for (const Function& fn : d_.functions) {
            checkBody(*fn.body, fn);
        }
        for (const auto& [e, where] : maps_) {
            if (!letMaps_.count(e))
                throw LoadError{where.first, where.second,
                                "map() is a let's whole expression: let name = map(...);"};
        }
    }

    void checkBody(const Expr& e, const Function& fn) {
        if (e.op == Op::Ident && e.name != kRoot && e.name != kSize && e.name != kUnderscore &&
            e.name != kIndex &&
            std::find(fn.params.begin(), fn.params.end(), e.name) == fn.params.end()) {
            throw LoadError{fn.line, fn.column,
                            d_.names[fn.name] + ": " + d_.names[e.name] +
                                " isn't one of its arguments (a function sees its arguments, "
                                "_root and _size)"};
        }
        for (const ExprP& k : e.kids) checkBody(*k, fn);
    }

    int tableRef() {
        uint32_t n = d_.intern(expectIdent());
        for (size_t i = 0; i < d_.tables.size(); ++i) {
            if (d_.tables[i].name == n) return static_cast<int>(i);
        }
        --p_;
        fail("an unknown enum or flags (declare it before its use)");
    }

    void structure() {
        StructDecl s;
        structLines_.emplace_back(peek().line, peek().col);
        s.name = d_.intern(expectIdent());
        if (isKw("le") || isKw("be")) s.endian = endianWord();
        expect("{");
        while (!accept("}")) s.body.push_back(statement());
        d_.structs.push_back(std::move(s));
    }

    // A number type's name: u8, u16, u32le, i64be, f32 ...
    static bool numberType(const std::string& n, TypeRef& tr) {
        char c = n.empty() ? 0 : n[0];
        Base b = c == 'u'   ? Base::UInt
                 : c == 'i' ? Base::SInt
                 : c == 'f' ? Base::Float
                            : Base::Bytes;
        if (b == Base::Bytes) return false;
        std::string rest = n.substr(1);
        int8_t e = -1;
        if (rest.size() > 2) {
            std::string tail = rest.substr(rest.size() - 2);
            if (tail == "le" || tail == "be") {
                e = tail == "be" ? 1 : 0;
                rest.resize(rest.size() - 2);
            }
        }
        int bits = rest == "8" ? 8 : rest == "16" ? 16 : rest == "32" ? 32 : rest == "64" ? 64 : 0;
        if (!bits || (b == Base::Float && bits < 32) || (bits == 8 && e != -1)) return false;
        tr.base = b;
        tr.width = static_cast<uint8_t>(bits / 8);
        tr.endian = e;
        return true;
    }

    static TypeRef::Text textOf(const std::string& n) {
        return n.rfind("ascii", 0) == 0    ? TypeRef::Ascii
               : n.rfind("latin1", 0) == 0 ? TypeRef::Latin1
                                           : TypeRef::Utf8;
    }

    TypeRef typeref() {
        TypeRef tr;
        std::string n = expectIdent();
        tr.typeName = d_.intern(n);
        if (numberType(n, tr)) {
        } else if (n == "bytes") {
            tr.base = Base::Bytes;
        } else if (n == "str" || n == "ascii" || n == "latin1") {
            tr.base = Base::Str;
            tr.text = textOf(n);
        } else if (n == "strz" || n == "asciiz" || n == "latin1z") {
            tr.base = Base::Strz;
            tr.text = textOf(n);
        } else if (n == "str16" || n == "str16le" || n == "str16be") {
            tr.base = Base::Str16;
            tr.endian = n == "str16" ? -1 : n == "str16be" ? 1 : 0;
        } else if (n == "strz16" || n == "strz16le" || n == "strz16be") {
            tr.base = Base::Strz16;
            tr.endian = n == "strz16" ? -1 : n == "strz16be" ? 1 : 0;
        } else if (n == "uleb128" || n == "sleb128") {
            tr.base = n == "uleb128" ? Base::Uleb : Base::Sleb;
        } else {
            tr.base = Base::Struct;
        }
        if (accept("(")) {
            if (!accept(")")) {
                do tr.args.push_back(expr());
                while (accept(","));
                expect(")");
            }
        }
        if ((tr.base == Base::Strz || tr.base == Base::Strz16) && tr.args.empty())
            fail(n + " needs the most it scans: " + n + "(N)");
        bool sized = tr.base == Base::Bytes || tr.base == Base::Str || tr.base == Base::Str16 ||
                     tr.base == Base::Strz || tr.base == Base::Strz16;
        if (tr.args.size() > (sized ? 1u : 0u))
            fail(n + " takes " + (sized ? "one argument" : "no arguments"));
        return tr;
    }

    void modifiers(Stmt& s) {
        for (;;) {
            if (isKw("if")) {
                ++p_;
                s.cond = expr();
            } else if (isKw("at")) {
                ++p_;
                s.at = expr();
            } else if (isKw("size")) {
                ++p_;
                s.size = expr();
            } else if (isKw("until")) {
                ++p_;
                s.until = expr();
            } else if (isKw("eos")) {
                ++p_;
                s.eos = true;
            } else if (isKw("max")) {
                ++p_;
                s.max = expr();
            } else if (isKw("enum") || isKw("flags")) {
                ++p_;
                s.table = tableRef();
            } else if (isKw("endian")) {
                ++p_;
                s.endian = expr();
            } else {
                break;
            }
        }
    }

    Stmt statement() {
        Stmt s;
        s.line = peek().line;
        s.column = peek().col;
        if (isKw("let")) {
            ++p_;
            s.kind = StmtKind::Let;
            s.name = d_.intern(expectIdent());
            expect("=");
            s.expr = expr();
            if (s.expr->op == Op::Call && s.expr->name == kFnMap) letMaps_.insert(s.expr.get());
            modifiers(s);
        } else if (isKw("require")) {
            ++p_;
            s.kind = StmtKind::Require;
            s.expr = expr();
            if (peek().t == Tok::Str) s.text = next().s;
        } else if (isKw("magic")) {
            ++p_;
            s.kind = StmtKind::Magic;
            s.name = d_.intern(expectIdent());
            expect("=");
            if (peek().t != Tok::Str) fail("expected a string");
            s.text = next().s;
            if (s.text.empty()) fail("an empty magic");
        } else if (isKw("match")) {
            ++p_;
            s.kind = StmtKind::Match;
            expect("(");
            s.expr = expr();
            expect(")");
            s.name = d_.intern(expectIdent());
            modifiers(s);
            expect("{");
            while (!accept("}")) {
                ExprP c;
                if (isKw("_"))
                    ++p_;
                else
                    c = expr();
                expect("=>");
                TypeRef tr = typeref();
                expect(";");
                s.cases.emplace_back(std::move(c), std::move(tr));
            }
            return s;
        } else {
            s.kind = StmtKind::Field;
            s.type = typeref();
            s.name = d_.intern(expectIdent());
            if (accept("[")) {
                s.array = true;
                if (!accept("]")) {
                    s.count = expr();
                    expect("]");
                }
            }
            if (is("{")) bitFields(s);
            modifiers(s);
            if (s.array && !s.count && !s.until && !s.eos)
                fail("an array needs [count], until or eos");
            if (!s.array && (s.until || s.eos)) fail("until and eos need an array: name[]");
            if (s.name == kUnderscore &&
                (s.type.base != Base::Bytes || s.array || s.at || s.size || s.table >= 0))
                fail("a field named _ is padding, read past with no row: bytes(n) _");
            if (!s.bits.empty() && s.table >= 0)
                fail("an integer read as bit fields has its enums and flags on its fields");
            // A block of bit fields ends the statement; a `;` after it is allowed
            if (!s.bits.empty()) {
                accept(";");
                return s;
            }
        }
        expect(";");
        return s;
    }

    // `u16 name { 1 a; 3 b enum t; 4 _; }`: an unsigned integer's bits, from the lowest, each a
    // field (`_` read past); at most the integer's bits
    void bitFields(Stmt& s) {
        if (s.type.base != Base::UInt)
            fail("only an unsigned integer (u8 ... u64) is read as bit fields");
        expect("{");
        unsigned total = 0;
        bool named = false;
        while (!accept("}")) {
            if (peek().t != Tok::Num || peek().n == 0 || peek().n > 64)
                fail("expected a bit field's bits (1 to 64)");
            BitField b;
            b.width = static_cast<uint8_t>(next().n);
            b.name = d_.intern(expectIdent());
            if (isKw("enum") || isKw("flags")) {
                ++p_;
                b.table = tableRef();
            }
            if (b.name == kUnderscore && b.table >= 0)
                fail("bits named _ are read past, with no row");
            for (const BitField& o : s.bits) {
                if (o.name == b.name && b.name != kUnderscore)
                    fail("a second bit field named " + d_.names[b.name]);
            }
            named = named || b.name != kUnderscore;
            total += b.width;
            if (total > 8u * s.type.width)
                fail("bit fields of " + std::to_string(total) + " bits in a " +
                     std::to_string(8 * s.type.width) + "-bit integer");
            s.bits.push_back(b);
            expect(";");
        }
        if (!named) fail("bit fields need one that isn't _");
    }

    ExprP mk(Op op, ExprP a = nullptr, ExprP b = nullptr) {
        auto e = std::make_unique<Expr>();
        e->op = op;
        if (a) e->kids.push_back(std::move(a));
        if (b) e->kids.push_back(std::move(b));
        return e;
    }

    ExprP expr() {
        if (++nesting_ > kMaxNesting) fail("an expression nested past 64 levels");
        ExprP c = binary(0);
        if (accept("?")) {
            auto e = mk(Op::Cond, std::move(c), expr());
            expect(":");
            e->kids.push_back(expr());
            --nesting_;
            return e;
        }
        --nesting_;
        return c;
    }

    ExprP binary(int level) {
        static const std::vector<std::vector<std::pair<const char*, Op>>> levels = {
            {{"||", Op::Or}},
            {{"&&", Op::And}},
            {{"|", Op::BitOr}},
            {{"^", Op::BitXor}},
            {{"&", Op::BitAnd}},
            {{"==", Op::Eq}, {"!=", Op::Ne}},
            {{"<", Op::Lt}, {"<=", Op::Le}, {">", Op::Gt}, {">=", Op::Ge}},
            {{"<<", Op::Shl}, {">>", Op::Shr}},
            {{"+", Op::Add}, {"-", Op::Sub}},
            {{"*", Op::Mul}, {"/", Op::Div}, {"%", Op::Mod}},
        };
        if (level == static_cast<int>(levels.size())) return unary();
        ExprP a = binary(level + 1);
        for (;;) {
            bool hit = false;
            for (const auto& [p, op] : levels[static_cast<size_t>(level)]) {
                if (is(p)) {
                    ++p_;
                    a = mk(op, std::move(a), binary(level + 1));
                    hit = true;
                    break;
                }
            }
            if (!hit) return a;
        }
    }

    ExprP unary() {
        if (++nesting_ > kMaxNesting) fail("an expression nested past 64 levels");
        ExprP e;
        if (accept("-"))
            e = mk(Op::Neg, unary());
        else if (accept("!"))
            e = mk(Op::Not, unary());
        else if (accept("~"))
            e = mk(Op::BitNot, unary());
        else
            e = postfix();
        --nesting_;
        return e;
    }

    ExprP postfix() {
        ExprP e = primary();
        for (;;) {
            if (accept(".")) {
                auto m = mk(Op::Member, std::move(e));
                m->name = d_.intern(expectIdent());
                e = std::move(m);
            } else if (accept("[")) {
                e = mk(Op::Index, std::move(e), expr());
                expect("]");
            } else if (e->op == Op::Ident && is("(")) {
                if (e->name < kFnFind) fail("an unknown function");
                std::pair<int, int> where{peek().line, peek().col};
                ++p_;
                e->op = e->name >= kSpecialCount ? Op::CallFn : Op::Call;
                if (!accept(")")) {
                    do e->kids.push_back(expr());
                    while (accept(","));
                    expect(")");
                }
                // A description's own function: its name and arguments are checked once all are
                // read (it may be written after its use)
                if (e->op == Op::CallFn) {
                    calls_.emplace_back(e.get(), where);
                    continue;
                }
                if (e->name == kFnMap) maps_.emplace_back(e.get(), where);
                size_t want = e->name == kFnMap      ? 4
                              : e->name == kFnSearch ? 3
                              : (e->name == kFnFind || e->name == kFnFindLast ||
                                 e->name == kFnMin || e->name == kFnMax || e->name == kFnParseInt ||
                                 e->name == kFnUintBe || e->name == kFnIntBe)
                                  ? 2
                                  : 1;
                if (e->kids.size() != want)
                    fail(d_.names[e->name] + " takes " + std::to_string(want) + " argument" +
                         (want == 1 ? "" : "s"));
            } else {
                return e;
            }
        }
    }

    ExprP primary() {
        const Token& k = peek();
        if (k.t == Tok::Num) {
            if (k.n > static_cast<uint64_t>(INT64_MAX)) fail("a number past 2^63 - 1");
            auto e = mk(Op::Num);
            e->num = static_cast<int64_t>(next().n);
            return e;
        }
        if (k.t == Tok::Str) {
            auto e = mk(Op::Str);
            e->str = next().s;
            return e;
        }
        if (k.t == Tok::Ident) {
            auto e = mk(Op::Ident);
            e->name = d_.intern(next().s);
            return e;
        }
        if (accept("(")) {
            ExprP e = expr();
            expect(")");
            return e;
        }
        fail("expected an expression");
    }

    std::vector<Token> t_;
    size_t p_ = 0;
    Description& d_;
    int nesting_ = 0;
    int formatLine_ = 1, formatCol_ = 1;
    std::vector<std::pair<int, int>> structLines_;
    // The calls of the description's own functions and of map(), with where each is
    std::vector<std::pair<Expr*, std::pair<int, int>>> calls_, maps_;
    // The map() calls that are a let's whole expression
    std::unordered_set<const Expr*> letMaps_;
};

} // namespace

uint32_t Description::intern(const std::string& s) {
    auto it = nameIds.find(s);
    if (it != nameIds.end()) return it->second;
    names.push_back(s);
    auto index = static_cast<uint32_t>(names.size() - 1);
    nameIds.emplace(s, index);
    return index;
}

std::string LoadResult::where() const {
    return std::to_string(line) + ":" + std::to_string(column) + ": " + error;
}

LoadResult loadDescription(std::string_view source) {
    LoadResult r;
    auto d = std::make_shared<Description>();
    for (const char* n : kSpecialNames) d->intern(n);
    try {
        Parser(Lexer(source).run(), *d).run();
        r.desc = std::move(d);
    } catch (const LoadError& e) {
        r.line = e.line;
        r.column = e.column;
        r.error = e.message;
    }
    return r;
}

} // namespace bineye::format

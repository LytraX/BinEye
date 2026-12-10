#pragma once
// A format description (ENGINE.md, "Format descriptions"): the text of a `.bmf` file read into the
// tree the interpreter (format/interp.h) runs. The language is bitsmixer-nodes.md 5.2's, with
// UTF-16 strings: a `format` block (its id, title, version, endianness and root struct), `enum` and
// `flags` tables, functions (`fn`), and `struct`s of statements (fields, arrays, `if`, `match`,
// `size`, `at`, `endian`, `let`, `require`, `magic`, bit fields) over expressions with peek
// functions and the interval lookup (`map()`).
//
// A description is parsed once and kept: nothing in it changes while it's read.
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bineye::format {

enum class Op : uint8_t {
    Num,
    Str,
    Ident,
    Member,
    Index,
    Call,
    CallFn, // a description's own function: `num` is its index in Description::functions
    Neg,
    Not,
    BitNot,
    Mul,
    Div,
    Mod,
    Add,
    Sub,
    Shl,
    Shr,
    Lt,
    Le,
    Gt,
    Ge,
    Eq,
    Ne,
    BitAnd,
    BitXor,
    BitOr,
    And,
    Or,
    Cond,
};

struct Expr {
    Op op = Op::Num;
    int64_t num = 0;
    std::string str;   // a string literal's bytes
    uint32_t name = 0; // Ident, Member, Call: an interned name
    std::vector<std::unique_ptr<Expr>> kids;
};
using ExprP = std::unique_ptr<Expr>;

// What a field's type reads
enum class Base : uint8_t {
    UInt,
    SInt,
    Float,
    Bytes,
    Str,    // text of a length (or the rest of a sized window), UTF-8 unless `text` says
    Strz,   // the same, ending at a zero byte, at most N bytes scanned
    Str16,  // UTF-16 text of N code units (2N bytes)
    Strz16, // UTF-16 text ending at a zero code unit, at most N units scanned
    Uleb,   // an unsigned LEB128, 1 to 10 bytes
    Sleb,   // a signed LEB128, 1 to 10 bytes
    Struct,
};

struct TypeRef {
    Base base = Base::Bytes;
    uint8_t width = 0;  // a number's bytes
    int8_t endian = -1; // -1: the struct's (or the format's), 0 little, 1 big
    // Str and Strz: the text's encoding (`str`, `ascii`, `latin1` and their `z` forms)
    enum Text : uint8_t { Utf8, Ascii, Latin1 } text = Utf8;
    uint32_t typeName = 0;
    uint32_t structIndex = UINT32_MAX;
    std::vector<ExprP> args;
};

enum class StmtKind : uint8_t { Field, Let, Require, Magic, Match };

// One of an integer's bit fields (`u16 flags { 1 a; 3 b enum t; 4 _; }`): its bits, from the
// lowest after the ones before it
struct BitField {
    uint8_t width = 0;
    uint32_t name = 0; // `_`: bits read past, with no row
    int table = -1;
};

struct Stmt {
    StmtKind kind = StmtKind::Field;
    int line = 0, column = 0;
    uint32_t name = 0;
    TypeRef type;
    bool array = false, eos = false;
    ExprP count, until, cond, at, size, expr, max;
    // `endian EXPR`: the byte order (0 little, 1 big) for this field and, a struct, what it holds
    ExprP endian;
    int table = -1;
    // An integer read as its bit fields: a container of them, its range the integer's
    std::vector<BitField> bits;
    std::string text;                             // a require's message, a magic's bytes
    std::vector<std::pair<ExprP, TypeRef>> cases; // a match's: a null expression is `_`
};

struct StructDecl {
    uint32_t name = 0;
    int8_t endian = -1;
    std::vector<Stmt> body;
};

// `fn name(a, b) = EXPR;`: an expression over its arguments, `_root` and `_size` (and `_` and
// `_index` in a find()'s predicate), called as `name(x, y)`
struct Function {
    uint32_t name = 0;
    std::vector<uint32_t> params;
    ExprP body;
    int line = 0, column = 0;
};

struct Table {
    uint32_t name = 0;
    bool flags = false;
    std::vector<std::pair<uint64_t, uint32_t>> entries;
};

// The names the interpreter knows, interned first, so their ids are fixed
enum Special : uint32_t {
    kEmpty,
    kUnderscore,
    kIndex,
    kPos,
    kStart,
    kEnd,
    kSize,
    kRoot,
    kParent,
    kFnFind,
    kFnLen,
    kFnMin,
    kFnMax,
    kFnSearch,
    kFnU8,
    kFnU16le,
    kFnU32le,
    kFnU64le,
    kFnU16be,
    kFnU32be,
    kFnU64be,
    kFnExists,
    kFnParseInt,
    kFnUintBe,
    kFnIntBe,
    kFnFindLast,
    kFnMap,
    kSpecialCount
};

struct Description {
    std::string id, title;
    // The detection catalog's ids it reads (`detects "pe32", "pe32+";`); none: its own id
    std::vector<std::string> detects;
    uint32_t version = 0;
    bool big = false;
    uint32_t root = UINT32_MAX; // an index into structs
    std::vector<StructDecl> structs;
    std::vector<Table> tables;
    std::vector<Function> functions;
    std::vector<std::string> names;
    std::unordered_map<std::string, uint32_t> nameIds;

    uint32_t intern(const std::string& s);
};

struct LoadResult {
    std::shared_ptr<const Description> desc;
    // When it doesn't parse: where (1-based; 0 when the whole text is at fault) and why
    int line = 0, column = 0;
    std::string error;
    // "line:column: message"
    std::string where() const;
};

LoadResult loadDescription(std::string_view source);

} // namespace bineye::format

#pragma once
// A YAML, TOML or JSON5 scalar's text decoded a piece at a time, as scalar_text.h decodes the
// whole: the same text from any cut of its bytes. What a piece can't finish (an escape, a line
// end, a character cut short) is left for the next; what depends on what follows (a fold's line
// breaks, a surrogate waiting for its pair, white space a break would drop) is held as state, not
// as bytes, so nothing held grows with the scalar. The Format XML writer reads long names with it.
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>

namespace bineye::record {

class ScalarPieces {
public:
    enum class Kind : uint8_t {
        // YAML (record.h's styles): plain, single-quoted, double-quoted, literal and folded block
        YamlPlain,
        YamlSingle,
        YamlDouble,
        YamlLiteral,
        YamlFolded,
        // TOML: a bare key, a literal and a basic string, and their multi-line forms
        TomlBare,
        TomlLiteral,
        TomlBasic,
        TomlMultiLiteral,
        TomlMultiBasic,
        // JSON5: an identifier (its \uHHHH escapes), a string in either quotes
        Json5Ident,
        Json5String,
    };
    // The most bytes a piece can leave for the next: an escape, a line end, a character
    static constexpr size_t kHold = 12;

    // `indent`: a block scalar's content indentation (0: its first line with text says)
    explicit ScalarPieces(Kind kind, uint32_t indent = 0) : kind_(kind), indent_(indent) {}
    ScalarPieces() : ScalarPieces(Kind::YamlPlain) {}

    // Decodes a prefix of `s` onto `out`: the scalar's next bytes (between its quotes; a block
    // scalar's from its indicator), `last` when they end it. Returns the bytes taken; short of
    // `last`, it leaves no more than kHold. With `last`, it takes them all and the text is whole
    size_t feed(std::string_view s, bool last, std::string& out);
    // How much of `out` no later piece changes (past it: white space a line break would drop)
    size_t settled() const { return keep_; }
    Kind kind() const { return kind_; }

    // The most bytes `n` source bytes of a scalar of `kind` decode to: YAML's \L and \P are two
    // bytes that write three; any other escape, fold or line end writes no more than it reads,
    // and a block scalar's final line feed one more
    static size_t most(Kind kind, size_t n) {
        return n + (kind == Kind::YamlDouble ? n / 2 : 0) + 4;
    }

private:
    enum class Mode : uint8_t {
        Text,
        // YAML: after a line break, its white space and further breaks counted
        Fold,
        // YAML double-quoted: after an escaped line break
        EscapedFold,
        // A block scalar: its header's indicators, the rest of its line, a line's indentation
        Header,
        HeaderLine,
        Indent,
        // TOML multi-line basic: after a backslash and white space (a break makes it a line-ending
        // backslash), and after a line-ending backslash
        BackslashWhite,
        SkipWhite,
        // TOML multi-line: before its first byte (a line break there goes)
        Start,
        Done,
    };

    size_t yamlFlow(std::string_view s, bool last, std::string& out);
    size_t yamlBlock(std::string_view s, bool last, std::string& out);
    size_t toml(std::string_view s, bool last, std::string& out);
    size_t json5(std::string_view s, bool last, std::string& out);
    void flushHigh(std::string& out);
    void blockLine(char first, std::string& out);
    void blockEnd(std::string& out);

    Kind kind_;
    uint32_t indent_;
    Mode mode_ = Mode::Text;
    bool started_ = false;
    size_t keep_ = 0;
    // A fold's line breaks so far
    uint64_t breaks_ = 0;
    // A high surrogate's escape waiting for its low one (0: none)
    uint32_t high_ = 0;
    // A block scalar: its chomping ('c' clip, 's' strip, 'k' keep), its header's indicators read,
    // the indentation found (`indent_` once known), the current line's spaces, its lines, the empty
    // lines since the last with text, whether one had text and the last's kind (0 normal, 1 more
    // indented), and whether the current line has begun and has text
    char chomp_ = 'c';
    uint8_t headerChars_ = 0;
    bool indentKnown_ = false;
    uint64_t spaces_ = 0;
    uint64_t lines_ = 0;
    uint64_t empties_ = 0;
    bool anyText_ = false;
    int prev_ = -1;
    bool lineOpen_ = false;
    bool lineText_ = false;
};

} // namespace bineye::record

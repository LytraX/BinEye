#include "scalar_pieces.h"

#include "scalar_text.h"

namespace bineye::record {

namespace {

int digitValue(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

// `n` hex digits at s[i]; -1 when they aren't
int64_t hexAt(std::string_view s, size_t i, size_t n) {
    if (i + n > s.size()) return -1;
    int64_t v = 0;
    for (size_t k = 0; k < n; ++k) {
        const int d = digitValue(s[i + k]);
        if (d < 0) return -1;
        v = v * 16 + d;
    }
    return v;
}

bool isWhite(char c) {
    return c == ' ' || c == '\t';
}
bool isBreak(char c) {
    return c == '\n' || c == '\r';
}
size_t pastBreak(std::string_view s, size_t i) {
    if (s[i] == '\r' && i + 1 < s.size() && s[i + 1] == '\n') return i + 2;
    return i + 1;
}
bool highSurrogate(int64_t v) {
    return v >= 0xD800 && v <= 0xDBFF;
}
bool lowSurrogate(int64_t v) {
    return v >= 0xDC00 && v <= 0xDFFF;
}
uint32_t joined(uint32_t high, int64_t low) {
    return 0x10000 + ((high - 0xD800) << 10) + (static_cast<uint32_t>(low) - 0xDC00);
}

// `s` less a character its last bytes start but don't finish
size_t wholeCharacters(std::string_view s) {
    size_t j = s.size();
    for (size_t k = 0; k < 4 && j > 0; ++k) {
        const auto c = static_cast<unsigned char>(s[j - 1]);
        if ((c & 0xC0) != 0x80) {
            const size_t need = c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : c >= 0xC0 ? 2 : 1;
            return k + 1 >= need ? s.size() : j - 1;
        }
        --j;
    }
    return s.size();
}

} // namespace

size_t ScalarPieces::feed(std::string_view s, bool last, std::string& out) {
    if (!started_) {
        started_ = true;
        if (kind_ == Kind::YamlLiteral || kind_ == Kind::YamlFolded) {
            mode_ = Mode::Header;
            indentKnown_ = indent_ > 0;
        } else if (kind_ == Kind::TomlMultiLiteral || kind_ == Kind::TomlMultiBasic) {
            mode_ = Mode::Start;
        }
    }
    if (!last) s = s.substr(0, wholeCharacters(s));
    size_t taken;
    if (mode_ == Mode::Done) {
        taken = s.size();
    } else {
        switch (kind_) {
        case Kind::YamlPlain:
        case Kind::YamlSingle:
        case Kind::YamlDouble:
            taken = yamlFlow(s, last, out);
            break;
        case Kind::YamlLiteral:
        case Kind::YamlFolded:
            taken = yamlBlock(s, last, out);
            break;
        case Kind::Json5Ident:
        case Kind::Json5String:
            taken = json5(s, last, out);
            break;
        default:
            taken = toml(s, last, out);
            break;
        }
        if (mode_ == Mode::Done) taken = s.size();
    }
    if (last) {
        // The scalar's end: what waited for more is written as its end writes it
        flushHigh(out);
        if (mode_ == Mode::Fold) {
            out.append(breaks_ == 1 ? 1 : breaks_ - 1, breaks_ == 1 ? ' ' : '\n');
        } else if (kind_ == Kind::YamlLiteral || kind_ == Kind::YamlFolded) {
            blockEnd(out);
        }
        mode_ = Mode::Done;
        keep_ = out.size();
    }
    return taken;
}

void ScalarPieces::flushHigh(std::string& out) {
    if (!high_) return;
    // A high surrogate without its low one: U+FFFD
    appendUtf8(out, high_);
    high_ = 0;
    keep_ = out.size();
}

// YAML's flow scalars (scalar_text.cpp's flowText): a line break and the white space around it
// fold, each empty line a line feed; single-quoted '' is '; double-quoted escapes
size_t ScalarPieces::yamlFlow(std::string_view s, bool last, std::string& out) {
    const bool single = kind_ == Kind::YamlSingle, dbl = kind_ == Kind::YamlDouble;
    const size_t end = s.size();
    size_t i = 0;
    while (i < end) {
        const char c = s[i];
        if (mode_ == Mode::Fold) {
            if (isWhite(c)) {
                ++i;
            } else if (isBreak(c)) {
                if (c == '\r' && i + 1 >= end && !last) return i;
                i = pastBreak(s, i);
                ++breaks_;
            } else {
                // One break is a space, each more a line feed
                out.append(breaks_ == 1 ? 1 : breaks_ - 1, breaks_ == 1 ? ' ' : '\n');
                keep_ = out.size();
                mode_ = Mode::Text;
            }
            continue;
        }
        if (mode_ == Mode::EscapedFold) {
            if (isWhite(c)) {
                ++i;
            } else if (isBreak(c)) {
                if (c == '\r' && i + 1 >= end && !last) return i;
                out += '\n';
                i = pastBreak(s, i);
            } else {
                keep_ = out.size();
                mode_ = Mode::Text;
            }
            continue;
        }
        if (high_) {
            // A high surrogate's escape joins a \u low one right after it
            if (c == '\\' && i + 6 > end && !last) return i;
            if (c == '\\' && i + 6 <= end && s[i + 1] == 'u') {
                const int64_t lo = hexAt(s, i + 2, 4);
                if (lowSurrogate(lo)) {
                    appendUtf8(out, joined(high_, lo));
                    high_ = 0;
                    keep_ = out.size();
                    i += 6;
                    continue;
                }
            }
            flushHigh(out);
        }
        if (isBreak(c)) {
            if (c == '\r' && i + 1 >= end && !last) return i;
            // The white space before it goes
            out.resize(keep_);
            i = pastBreak(s, i);
            breaks_ = 1;
            mode_ = Mode::Fold;
            continue;
        }
        if (dbl && c == '\\') {
            if (i + 1 >= end) {
                if (!last) return i;
                out += c;
                keep_ = out.size();
                ++i;
                continue;
            }
            const char e = s[i + 1];
            if (isBreak(e)) {
                // An escaped line break: nothing, the next line's leading white space goes, the
                // empty lines after it are line feeds
                if (e == '\r' && i + 2 >= end && !last) return i;
                i = pastBreak(s, i + 1);
                mode_ = Mode::EscapedFold;
                continue;
            }
            const size_t n = e == 'x' ? 2 : e == 'u' ? 4 : e == 'U' ? 8 : 0;
            if (i + 2 + n > end && !last) return i;
            i += 2;
            if (n) {
                const int64_t v = hexAt(s, i, n);
                if (v < 0) {
                    // Only bytes cut short have one: they end there
                    out += "\xEF\xBF\xBD";
                    keep_ = out.size();
                    mode_ = Mode::Done;
                    return end;
                }
                i += n;
                if (e == 'u' && highSurrogate(v)) {
                    high_ = static_cast<uint32_t>(v);
                    continue;
                }
                appendUtf8(out, static_cast<uint32_t>(v));
            } else {
                switch (e) {
                case '0':
                    out += '\0';
                    break;
                case 'a':
                    out += '\a';
                    break;
                case 'b':
                    out += '\b';
                    break;
                case 't':
                case '\t':
                    out += '\t';
                    break;
                case 'n':
                    out += '\n';
                    break;
                case 'v':
                    out += '\v';
                    break;
                case 'f':
                    out += '\f';
                    break;
                case 'r':
                    out += '\r';
                    break;
                case 'e':
                    out += '\x1B';
                    break;
                case ' ':
                    out += ' ';
                    break;
                case 'N':
                    appendUtf8(out, 0x85);
                    break;
                case '_':
                    appendUtf8(out, 0xA0);
                    break;
                case 'L':
                    appendUtf8(out, 0x2028);
                    break;
                case 'P':
                    appendUtf8(out, 0x2029);
                    break;
                default:
                    out += e;
                    break;
                }
            }
            // White space an escape wrote stays
            keep_ = out.size();
            continue;
        }
        if (single && c == '\'') {
            if (i + 1 >= end && !last) return i;
            out += '\'';
            i += i + 1 < end && s[i + 1] == '\'' ? 2 : 1;
            keep_ = out.size();
            continue;
        }
        out += c;
        if (!isWhite(c)) keep_ = out.size();
        ++i;
    }
    return i;
}

// A block scalar (scalar_text.cpp's blockText): its header's chomping, then each line with its
// indentation taken off; a line with text writes the line feeds (or, folded, the space) the
// lines before it give
size_t ScalarPieces::yamlBlock(std::string_view s, bool last, std::string& out) {
    const size_t end = s.size();
    size_t i = 0;
    while (i < end) {
        const char c = s[i];
        switch (mode_) {
        case Mode::Header:
            if (headerChars_ == 0) {
                // The indicator, `|` or `>`
                ++headerChars_;
                ++i;
            } else if (headerChars_ <= 2 && (c == '-' || c == '+' || (c >= '1' && c <= '9'))) {
                if (c == '-') chomp_ = 's';
                if (c == '+') chomp_ = 'k';
                ++headerChars_;
                ++i;
            } else {
                mode_ = Mode::HeaderLine;
            }
            continue;
        case Mode::HeaderLine:
            // The rest of the header's line (its comment)
            if (isBreak(c)) {
                if (c == '\r' && i + 1 >= end && !last) return i;
                i = pastBreak(s, i);
                mode_ = Mode::Indent;
                lineOpen_ = false;
            } else {
                ++i;
            }
            continue;
        case Mode::Indent:
            if (!lineOpen_) {
                lineOpen_ = true;
                lineText_ = false;
                spaces_ = 0;
                ++lines_;
            }
            if (c == ' ' && (!indentKnown_ || spaces_ < indent_)) {
                ++spaces_;
                ++i;
            } else if (isBreak(c)) {
                if (c == '\r' && i + 1 >= end && !last) return i;
                // No text past the indentation
                ++empties_;
                i = pastBreak(s, i);
                lineOpen_ = false;
            } else {
                if (!indentKnown_) {
                    // The first line with text gives the indentation
                    indent_ = static_cast<uint32_t>(spaces_);
                    indentKnown_ = true;
                }
                blockLine(c, out);
                lineText_ = true;
                mode_ = Mode::Text;
            }
            continue;
        default:
            if (isBreak(c)) {
                if (c == '\r' && i + 1 >= end && !last) return i;
                i = pastBreak(s, i);
                mode_ = Mode::Indent;
                lineOpen_ = false;
            } else {
                out += c;
                ++i;
            }
            continue;
        }
    }
    keep_ = out.size();
    return i;
}

void ScalarPieces::blockLine(char first, std::string& out) {
    if (kind_ == Kind::YamlLiteral) {
        // Lines join with line feeds; an empty line's text is nothing
        out.append(anyText_ ? empties_ + 1 : empties_, '\n');
    } else {
        // Folded: two normal lines join with a space; an empty line, or a more-indented line on
        // either side, is a line feed
        const int cur = first == ' ' || first == '\t' ? 1 : 0;
        if (prev_ < 0)
            out.append(empties_, '\n');
        else if (prev_ == 0 && cur == 0)
            out.append(empties_ ? empties_ : 1, empties_ ? '\n' : ' ');
        else
            out.append(empties_ + 1, '\n');
        prev_ = cur;
    }
    empties_ = 0;
    anyText_ = true;
}

void ScalarPieces::blockEnd(std::string& out) {
    // A last line the input's end closes, as a break does
    if (mode_ == Mode::Indent && lineOpen_ && !lineText_) ++empties_;
    if (!anyText_) {
        if (chomp_ == 'k') out.append(lines_, '\n');
        return;
    }
    if (chomp_ == 's') return;
    out += '\n';
    if (chomp_ == 'k') out.append(empties_, '\n');
}

// TOML's strings (scalar_text.cpp's stringText): a bare key and a literal string as they are, a
// basic string's escapes; a multi-line one's first line break goes and CR LF is LF; in a
// multi-line basic string a line-ending backslash takes the white space and breaks after it
size_t ScalarPieces::toml(std::string_view s, bool last, std::string& out) {
    const size_t end = s.size();
    const bool basic = kind_ == Kind::TomlBasic || kind_ == Kind::TomlMultiBasic;
    const bool multi = kind_ == Kind::TomlMultiBasic;
    size_t i = 0;
    while (i < end) {
        const char c = s[i];
        if (mode_ == Mode::Start) {
            if (c == '\r' && i + 1 >= end && !last) return i;
            if (c == '\n')
                i += 1;
            else if (c == '\r' && i + 1 < end && s[i + 1] == '\n')
                i += 2;
            mode_ = Mode::Text;
            continue;
        }
        if (mode_ == Mode::SkipWhite) {
            if (isWhite(c) || isBreak(c)) {
                ++i;
            } else {
                mode_ = Mode::Text;
            }
            continue;
        }
        if (mode_ == Mode::BackslashWhite) {
            if (isWhite(c)) {
                out += c;
                ++i;
            } else if (isBreak(c)) {
                // A line-ending backslash after all: its white space goes too
                out.resize(keep_);
                mode_ = Mode::SkipWhite;
            } else {
                keep_ = out.size();
                mode_ = Mode::Text;
            }
            continue;
        }
        if (!basic || c != '\\') {
            if (c == '\r' && kind_ != Kind::TomlBare && kind_ != Kind::TomlLiteral) {
                // CR LF is LF
                if (i + 1 >= end && !last) return i;
                if (i + 1 < end && s[i + 1] == '\n') {
                    ++i;
                    continue;
                }
            }
            out += c;
            keep_ = out.size();
            ++i;
            continue;
        }
        if (i + 1 >= end) {
            if (!last) return i;
            out += c;
            keep_ = out.size();
            ++i;
            continue;
        }
        const char e = s[i + 1];
        if (multi && isBreak(e)) {
            i += 1;
            mode_ = Mode::SkipWhite;
            continue;
        }
        if (multi && isWhite(e)) {
            // White space after a backslash: written, unless a line break follows it
            keep_ = out.size();
            out += e;
            i += 2;
            mode_ = Mode::BackslashWhite;
            continue;
        }
        const size_t n = e == 'x' ? 2 : e == 'u' ? 4 : e == 'U' ? 8 : 0;
        if (i + 2 + n > end && !last) return i;
        i += 2;
        if (n) {
            const int64_t v = hexAt(s, i, n);
            if (v < 0) {
                out += "\xEF\xBF\xBD";
                keep_ = out.size();
                mode_ = Mode::Done;
                return end;
            }
            i += n;
            appendUtf8(out, static_cast<uint32_t>(v));
        } else {
            switch (e) {
            case 'b':
                out += '\b';
                break;
            case 't':
                out += '\t';
                break;
            case 'n':
                out += '\n';
                break;
            case 'f':
                out += '\f';
                break;
            case 'r':
                out += '\r';
                break;
            case 'e':
                out += '\x1B';
                break;
            default:
                out += e;
                break;
            }
        }
        keep_ = out.size();
    }
    return i;
}

// JSON5 (scalar_text.cpp's stringText and keyText): an identifier's \uHHHH escapes; a string's
// escapes and line continuations, a surrogate pair joined across continuations
size_t ScalarPieces::json5(std::string_view s, bool last, std::string& out) {
    const size_t end = s.size();
    const bool ident = kind_ == Kind::Json5Ident;
    size_t i = 0;
    const auto unicode = [&](int64_t v) {
        if (high_ && lowSurrogate(v)) {
            appendUtf8(out, joined(high_, v));
            high_ = 0;
            return;
        }
        flushHigh(out);
        if (highSurrogate(v))
            high_ = static_cast<uint32_t>(v);
        else
            appendUtf8(out, static_cast<uint32_t>(v)); // a lone low one: U+FFFD
    };
    while (i < end) {
        const char c = s[i];
        if (c != '\\') {
            flushHigh(out);
            out += c;
            ++i;
            continue;
        }
        if (i + 1 >= end) {
            if (!last) return i;
            flushHigh(out);
            out += c;
            ++i;
            continue;
        }
        const char e = s[i + 1];
        if (ident) {
            if (e == 'u') {
                if (i + 6 > end && !last) return i;
                const int64_t v = hexAt(s, i + 2, 4);
                if (v >= 0) {
                    // An identifier's pair is two escapes side by side
                    unicode(v);
                    i += 6;
                    continue;
                }
            }
            flushHigh(out);
            out += c;
            ++i;
            continue;
        }
        switch (e) {
        case '\n':
            // A line continuation: nothing, and a pair joins across it
            i += 2;
            continue;
        case '\r':
            if (i + 2 >= end && !last) return i;
            i += i + 2 < end && s[i + 2] == '\n' ? 3 : 2;
            continue;
        case 'u': {
            if (i + 6 > end && !last) return i;
            const int64_t v = hexAt(s, i + 2, 4);
            if (v < 0) {
                flushHigh(out);
                i += 2;
                continue;
            }
            unicode(v);
            i += 6;
            continue;
        }
        case 'x': {
            if (i + 4 > end && !last) return i;
            flushHigh(out);
            const int64_t v = hexAt(s, i + 2, 2);
            if (v < 0) {
                i += 2;
                continue;
            }
            appendUtf8(out, static_cast<uint32_t>(v));
            i += 4;
            continue;
        }
        default:
            break;
        }
        if (static_cast<unsigned char>(e) == 0xE2) {
            // U+2028 and U+2029 continue the line too
            if (i + 4 > end && !last) return i;
            if (i + 3 < end && static_cast<unsigned char>(s[i + 2]) == 0x80 &&
                (static_cast<unsigned char>(s[i + 3]) == 0xA8 ||
                 static_cast<unsigned char>(s[i + 3]) == 0xA9)) {
                i += 4;
                continue;
            }
        }
        flushHigh(out);
        switch (e) {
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
        case 'v':
            out += '\v';
            break;
        case '0':
            out += '\0';
            break;
        default:
            out += e;
            break;
        }
        i += 2;
    }
    keep_ = out.size();
    return i;
}

} // namespace bineye::record

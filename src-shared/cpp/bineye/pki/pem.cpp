// PEM read and written: pem.h says what's here.
#include "pki/pem.h"

namespace bineye::pki {

namespace {

constexpr std::string_view kBegin = "-----BEGIN ";
constexpr std::string_view kEnd = "-----END ";
constexpr std::string_view kDashes = "-----";

bool blank(char c) {
    return c == ' ' || c == '\t';
}

std::string_view trimmed(std::string_view s) {
    while (!s.empty() && (blank(s.front()) || s.front() == '\r' || s.front() == '\n'))
        s.remove_prefix(1);
    while (!s.empty() && (blank(s.back()) || s.back() == '\r' || s.back() == '\n'))
        s.remove_suffix(1);
    return s;
}

// The text's lines: each without its line end (CR LF, LF or CR), numbered from `first`
class Lines {
public:
    Lines(std::string_view text, size_t base, size_t first) : s_(text), base_(base), n_(first) {}
    // The next line, its offset in the whole text and its number; false at the end
    bool next(std::string_view& line, size_t& offset, size_t& number) {
        if (at_ > s_.size() || (at_ == s_.size() && ended_)) return false;
        size_t i = at_;
        while (i < s_.size() && s_[i] != '\n' && s_[i] != '\r') ++i;
        line = s_.substr(at_, i - at_);
        offset = base_ + at_;
        number = n_++;
        if (i == s_.size()) {
            ended_ = true;
            at_ = i + 1;
        } else {
            at_ = i + ((s_[i] == '\r' && i + 1 < s_.size() && s_[i + 1] == '\n') ? 2 : 1);
            if (at_ == s_.size()) ended_ = true;
        }
        return true;
    }
    size_t offset() const { return base_ + (at_ > s_.size() ? s_.size() : at_); }

private:
    std::string_view s_;
    size_t base_, at_ = 0, n_;
    bool ended_ = false;
};

// A marker ("-----BEGIN " or "-----END ") at `at` in s: its label runs to the first "-----" after
// it, and `end` is past those dashes. False when no "-----" follows. The loose reading and the
// line reading both find markers this way
struct Marker {
    std::string_view label;
    size_t end = 0;
};
bool markerAt(std::string_view s, size_t at, std::string_view kind, Marker& m) {
    size_t from = at + kind.size();
    size_t close = s.find(kDashes, from);
    if (close == std::string_view::npos) return false;
    m.label = s.substr(from, close - from);
    m.end = close + kDashes.size();
    return true;
}

// RFC 7468's label: printable ASCII, not empty, no "--" (its labelchars with single hyphens or
// spaces between them)
bool goodLabel(std::string_view l) {
    if (l.empty() || l.find("--") != std::string_view::npos) return false;
    for (char c : l)
        if (static_cast<uint8_t>(c) < 0x20 || static_cast<uint8_t>(c) > 0x7E) return false;
    return true;
}

// The first BEGIN marker in s with a good label: its position and the marker
bool findBegin(std::string_view s, size_t& pos, Marker& m) {
    for (size_t at = s.find(kBegin); at != std::string_view::npos; at = s.find(kBegin, at + 1)) {
        if (markerAt(s, at, kBegin, m) && goodLabel(m.label)) {
            pos = at;
            return true;
        }
    }
    return false;
}

// The line of the first BEGIN marker whose label isn't one (goodLabel), when no marker has a
// good one; 0 when there is none. Lines end at CR LF, LF or CR, as Lines reads them
size_t badBeginLine(std::string_view s) {
    Marker m;
    for (size_t at = s.find(kBegin); at != std::string_view::npos; at = s.find(kBegin, at + 1)) {
        if (!markerAt(s, at, kBegin, m) || goodLabel(m.label)) continue;
        size_t line = 1;
        for (size_t i = 0; i < at; ++i) {
            if (s[i] == '\n' || (s[i] == '\r' && (i + 1 >= at || s[i + 1] != '\n'))) ++line;
        }
        return line;
    }
    return 0;
}

int base64Value(char c) {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+') return 62;
    if (c == '/') return 63;
    return -1;
}

// A character for an error's words: printable ASCII in quotes, any other byte in hex
std::string shown(char c) {
    auto b = static_cast<uint8_t>(c);
    if (b > 0x20 && b < 0x7F) return std::string("\"") + c + "\"";
    static const char* kHex = "0123456789ABCDEF";
    return std::string("0x") + kHex[b >> 4] + kHex[b & 15];
}

} // namespace

std::string_view withoutBom(std::string_view s) {
    if (s.size() >= 3 && static_cast<uint8_t>(s[0]) == 0xEF && static_cast<uint8_t>(s[1]) == 0xBB &&
        static_cast<uint8_t>(s[2]) == 0xBF)
        s.remove_prefix(3);
    return s;
}

bool holdsAnyPem(std::string_view s) {
    for (size_t at = s.find(kBegin); at != std::string_view::npos; at = s.find(kBegin, at + 1)) {
        size_t i = at + kBegin.size();
        size_t start = i;
        while (i < s.size() && s[i] >= 0x20 && s[i] <= 0x7E && s[i] != '-') ++i;
        if (i > start && s.substr(i, 5) == kDashes) return true;
    }
    return false;
}

std::vector<LooseBlock> looseBlocks(std::string_view s) {
    std::vector<LooseBlock> out;
    size_t at = 0;
    while (true) {
        size_t b = s.find(kBegin, at);
        if (b == std::string_view::npos) break;
        Marker m;
        if (!markerAt(s, b, kBegin, m)) break;
        std::string label(m.label);
        std::string end = "-----END " + label + "-----";
        size_t e = s.find(end, m.end);
        if (e == std::string_view::npos) break;
        out.push_back({label, s.substr(b, e + end.size() - b)});
        at = e + end.size();
    }
    return out;
}

std::vector<Block> blocks(std::string_view text) {
    std::vector<Block> out;
    Lines lines(text, 0, 1);
    std::string_view line;
    size_t offset = 0, number = 0;
    bool inside = false;
    bool data = false; // a Base64 line seen in the open block: no more headers
    Block b;
    // A part of the line's offset in the whole text
    auto at = [&](std::string_view part) {
        return offset + static_cast<size_t>(part.data() - line.data());
    };
    while (lines.next(line, offset, number)) {
        // The first line may start with a byte order mark
        std::string_view t = number == 1 ? withoutBom(line) : line;
        // A line may hold several markers: a PEM on one line holds its BEGIN marker, its Base64
        // and its END marker. Text before a BEGIN marker is not the PEM's
        while (true) {
            Marker m;
            size_t pos = 0;
            if (!inside) {
                if (!findBegin(t, pos, m)) break;
                b = Block{};
                b.label.assign(m.label);
                b.beginLine = number;
                b.beginOffset = at(t.substr(pos));
                b.encrypted = b.label == "ENCRYPTED PRIVATE KEY";
                inside = true;
                data = false;
                t = t.substr(m.end);
                if (trimmed(t).empty()) {
                    b.bodyOffset = lines.offset();
                    b.bodyLine = number + 1;
                    break;
                }
                b.bodyOffset = at(t);
                b.bodyLine = number;
                continue;
            }
            size_t e = t.find(kEnd);
            std::string_view before = trimmed(e == std::string_view::npos ? t : t.substr(0, e));
            if (findBegin(before, pos, m))
                throw PkiError("noEnd",
                               {{"label", b.label}, {"line", std::to_string(b.beginLine)}});
            // RFC 1421's headers come before the Base64: "Proc-Type: 4,ENCRYPTED", "DEK-Info: ..."
            if (!before.empty()) {
                if (!data && before.find(':') != std::string_view::npos) {
                    if (before.substr(0, 10) == "Proc-Type:" &&
                        before.find("ENCRYPTED") != std::string_view::npos)
                        b.encrypted = true;
                } else {
                    data = true;
                }
            }
            if (e == std::string_view::npos) break;
            // The END marker's label: to its closing dashes, or to the line's end without them
            std::string_view rest = t.substr(e);
            std::string_view label;
            size_t length = 0;
            if (markerAt(rest, 0, kEnd, m)) {
                label = m.label;
                length = m.end;
            } else {
                label = trimmed(rest.substr(kEnd.size()));
                length = static_cast<size_t>(label.data() - rest.data()) + label.size();
            }
            if (label != b.label)
                throw PkiError("endMismatch", {{"label", b.label},
                                               {"end", std::string(label)},
                                               {"line", std::to_string(number)}});
            b.endLine = number;
            b.bodyEnd = at(rest);
            b.endOffset = at(rest) + length;
            out.push_back(b);
            inside = false;
            t = rest.substr(length);
        }
    }
    if (inside)
        throw PkiError("noEnd", {{"label", b.label}, {"line", std::to_string(b.beginLine)}});
    if (out.empty()) {
        size_t bad = badBeginLine(text);
        if (bad) throw PkiError("badLabel", {{"line", std::to_string(bad)}});
        throw PkiError("noBegin");
    }
    return out;
}

std::vector<uint8_t> decode(std::string_view text, const Block& b) {
    if (b.encrypted) throw PkiError("encrypted");
    // Room for every byte at once: the bytes may be a private key's, which a reallocation would
    // leave behind in freed memory
    std::vector<uint8_t> out;
    out.reserve((b.bodyEnd - b.bodyOffset) / 4 * 3 + 3);
    Lines lines(text.substr(b.bodyOffset, b.bodyEnd - b.bodyOffset), b.bodyOffset, b.bodyLine);
    std::string_view line;
    size_t offset = 0, number = 0;
    bool data = false;
    size_t count = 0, pad = 0, last = b.beginLine;
    uint32_t acc = 0;
    int bits = 0;
    while (lines.next(line, offset, number)) {
        std::string_view t = trimmed(line);
        if (t.empty()) continue;
        if (!data && t.find(':') != std::string_view::npos) continue;
        data = true;
        last = number;
        for (size_t i = 0; i < t.size(); ++i) {
            char c = t[i];
            if (blank(c)) continue;
            if (c == '=') {
                if (++pad > 2) throw PkiError("badPadding", {{"line", std::to_string(number)}});
                continue;
            }
            int v = base64Value(c);
            // Text copied out of JSON or YAML holds its line breaks as \n, two characters
            if (v < 0 && c == '\\' && i + 1 < t.size() && (t[i + 1] == 'n' || t[i + 1] == 'r'))
                throw PkiError("escapedLineEnd", {{"line", std::to_string(number)}});
            if (v < 0)
                throw PkiError("badBase64", {{"line", std::to_string(number)}, {"char", shown(c)}});
            if (pad) throw PkiError("badPadding", {{"line", std::to_string(number)}});
            ++count;
            acc = (acc << 6) | static_cast<uint32_t>(v);
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                out.push_back(static_cast<uint8_t>(acc >> bits));
                acc &= (1u << bits) - 1;
            }
        }
    }
    if ((count + pad) % 4 != 0) throw PkiError("badLength", {{"line", std::to_string(last)}});
    return out;
}

bool plainLabel(std::string_view label) {
    if (label.empty() || label.front() == ' ' || label.back() == ' ') return false;
    char prev = 'x';
    for (char c : label) {
        bool ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
                  (c == ' ' && prev != ' ');
        if (!ok) return false;
        prev = c;
    }
    return true;
}

std::string encode(std::string_view label, const uint8_t* p, size_t n, bool crlf) {
    static const char* kAlphabet =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    out.reserve(n / 48 * 66 + 2 * label.size() + 64);
    auto eol = [&] {
        if (crlf) out.push_back('\r');
        out.push_back('\n');
    };
    out.append(kBegin).append(label).append(kDashes);
    eol();
    size_t col = 0;
    auto put = [&](char c) {
        out.push_back(c);
        if (++col == 64) {
            eol();
            col = 0;
        }
    };
    size_t i = 0;
    for (; i + 3 <= n; i += 3) {
        uint32_t v = (uint32_t{p[i]} << 16) | (uint32_t{p[i + 1]} << 8) | p[i + 2];
        put(kAlphabet[v >> 18]);
        put(kAlphabet[(v >> 12) & 63]);
        put(kAlphabet[(v >> 6) & 63]);
        put(kAlphabet[v & 63]);
    }
    if (n - i == 1) {
        uint32_t v = uint32_t{p[i]} << 16;
        put(kAlphabet[v >> 18]);
        put(kAlphabet[(v >> 12) & 63]);
        put('=');
        put('=');
    } else if (n - i == 2) {
        uint32_t v = (uint32_t{p[i]} << 16) | (uint32_t{p[i + 1]} << 8);
        put(kAlphabet[v >> 18]);
        put(kAlphabet[(v >> 12) & 63]);
        put(kAlphabet[(v >> 6) & 63]);
        put('=');
    }
    if (col) eol();
    out.append(kEnd).append(label).append(kDashes);
    eol();
    return out;
}

} // namespace bineye::pki

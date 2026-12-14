#include "convert_internal.h"

#include "core/errors.h"
#include "scalar_pieces.h"
#include "scalar_text.h"
#include "xml_chars.h"
#include "xml_text.h"

#include <algorithm>
#include <array>
#include <memory>
#include <utility>
#include <vector>

namespace bineye::record {
namespace {

constexpr std::string_view kDeclaration = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>";
constexpr size_t kPiece = 4096;
// Work besides a step's item (a piece's bytes written; a long name read, checked, copied; a table
// filled) costs a step for this many bytes: reading and checking that many bytes of a name takes
// about as long as an item's step
constexpr uint64_t kWorkPerStep = 8;
// Attributes and content items an element's layout check reads in one step
constexpr uint64_t kScanBudget = 256;
// Attribute names compared one by one while there are up to this many, each up to kShortAttribute
// bytes; then hashed
constexpr size_t kLinearAttributes = 32;
constexpr size_t kShortAttribute = 64;
// A member's name longer than this is read, checked and hashed over several steps, kNameChunk
// bytes a step; its path is spelled out only for a refusal
constexpr size_t kLongName = 16 << 10;
constexpr size_t kNameChunk = 64 << 10;
// Bytes read past a JSON name's piece so it can end past a whole escape (a surrogate pair's two)
constexpr size_t kHoldJson = 12;
// An xml:space value up to this many source bytes is read at once; a longer one (padding,
// references) a piece a step
constexpr uint64_t kShortSpace = 64;

constexpr uint64_t kFnvSeed = 1469598103934665603ull;
uint64_t fnv(uint64_t h, std::string_view s) {
    for (const unsigned char c : s) h = (h ^ c) * 1099511628211ull;
    return h;
}

bool xmlSpace(char c) {
    return c == ' ' || c == '\r' || c == '\n' || c == '\t';
}

// The bytes the escaper stops at: markup characters, controls (checked against XML's characters)
// and every byte of a multi-byte sequence (decoded and checked). A run of other bytes is copied
// whole
struct EscapeStops {
    std::array<bool, 256> text{}, attribute{};
};
constexpr EscapeStops makeStops() {
    EscapeStops s;
    for (int c = 0; c < 256; ++c) {
        const bool other = c < 0x20 || c >= 0x80 || c == '&' || c == '<';
        s.text[c] = other || c == '>';
        s.attribute[c] = other || c == '"';
    }
    return s;
}
constexpr EscapeStops kStops = makeStops();

// Whether a name is an XML name (`whole`), and whether it is one after its first byte (`rest`: an
// attribute's member `@name`). Read in pieces: `check` reads [from, s.size()), which ends on a
// character's end, and `finish` closes it
struct NameCheck {
    bool whole = true, rest = true;

    void check(std::string_view s, size_t from) {
        size_t n;
        for (size_t i = from; i < s.size() && (whole || rest); i += n) {
            const auto c = static_cast<unsigned char>(s[i]);
            uint32_t cp = c;
            n = 1;
            if (c >= 0x80) {
                cp = convert::decodeAt(s, i, n);
                if (n == 1) {
                    whole = rest = false;
                    return;
                }
            }
            if (i == 0) {
                whole = xml::nameStart(cp);
            } else {
                whole = whole && xml::nameChar(cp);
                rest = rest && (i == 1 ? xml::nameStart(cp) : xml::nameChar(cp));
            }
        }
    }
    void finish(size_t size) {
        whole = whole && size > 0;
        rest = rest && size > 1;
    }
};

bool validName(std::string_view name) {
    NameCheck k;
    k.check(name, 0);
    k.finish(name.size());
    return k.whole;
}

using SharedText = std::shared_ptr<const std::string>;

// A name held once however many keep it (the path, an element's frame, the attribute table, the
// piece writing it): a short one copied, a long one (over kLongName bytes) shared
struct NameText {
    std::string small;
    SharedText big;
    // A long one's characters, and those its normalized path name spells between ['...']: counted
    // as it is read, so an error's capped values never count it again
    uint64_t chars = 0, spelled = 0;

    NameText() = default;
    explicit NameText(std::string_view s) : small(s) {}
    std::string_view view() const { return big ? std::string_view(*big) : std::string_view(small); }
    void share(SharedText text) {
        chars = utf8Chars(*text);
        spelled = normalizedNameChars(*text);
        big = std::move(text);
    }
    void assign(const NameText& o) {
        if (&o == this) return;
        big = o.big;
        chars = o.chars;
        spelled = o.spelled;
        if (big)
            small.clear();
        else
            small.assign(o.small);
    }
};

// A member's name (or JsonML's tag) as the writer reads it: its text, whether it is an XML name,
// and the hash of the attribute name it gives (its text from `from`, after the prefix the seed
// holds). A long one is read, decoded, checked and hashed a piece a step, into one string
struct Name {
    static constexpr uint64_t kNone = UINT64_MAX;
    // Whose name it is (its source offset); kNone: none being read
    uint64_t item = kNone;
    NameText text;
    // A long name as it is read
    std::shared_ptr<std::string> building;
    NameCheck check;
    uint64_t hash = kFnvSeed;
    size_t from = 0;
    // The text checked and hashed so far: what no later piece changes; its characters, and those
    // its normalized path name spells
    size_t checked = 0;
    uint64_t chars = 0, spelled = 0;
    // The source bytes still to read
    uint64_t at = 0, end = 0;
    // JSON's text (its escapes read by `unescape`, a piece ending past a whole escape), or the
    // format's scalar decoded by ScalarPieces
    bool json = false;
    bool jsonEscapes = false;
    ScalarPieces pieces;
    // Only its first character is wanted (`first`, -1: it has none)
    bool peek = false;
    int first = -1;
    bool ready = false;

    bool pending() const { return item != kNone && !ready; }
};

bool sameName(std::string_view a1, std::string_view a2, std::string_view b1, std::string_view b2) {
    if (a1.size() + a2.size() != b1.size() + b2.size()) return false;
    while (!a1.empty() || !a2.empty()) {
        if (a1.empty()) std::swap(a1, a2);
        if (b1.empty()) std::swap(b1, b2);
        const size_t n = std::min(a1.size(), b1.size());
        if (a1.substr(0, n) != b1.substr(0, n)) return false;
        a1.remove_prefix(n);
        b1.remove_prefix(n);
    }
    return true;
}

// The current element's attribute names, for duplicates: a name is a fixed prefix (`xmlns:`) and
// its own part, copied into blocks or (a long one) kept by its shared text. Compared one by one
// while they are few and short, then found through a table sized by the names seen: it doubles
// when half full, the names moving to the new table a few each insert, so no step rehashes them
// all. Nothing is reserved for the element's members, and starting the next element clears
// nothing
struct AttributeNames {
    struct Entry {
        uint64_t hash;
        std::string_view prefix, rest;
    };
    static constexpr size_t kEntries = 4096;
    static constexpr size_t kBytes = 64 << 10;
    // Table slots a moving table hands over each insert: it is done before the new one is half full
    static constexpr size_t kMoves = 8;

    std::vector<std::unique_ptr<Entry[]>> entries;
    std::vector<std::unique_ptr<char[]>> bytes;
    size_t block = 0, used = 0;
    std::vector<SharedText> owners;
    std::vector<uint32_t> slots; // a name's index + 1; 0: empty
    std::vector<uint32_t> old;   // the table being moved from
    size_t moved = 0;
    size_t count = 0;
    bool hashed = false;

    void reset() {
        count = 0;
        block = used = 0;
        owners.clear();
        hashed = false;
        // A large element's table and blocks go with it, freed whole
        if (slots.capacity() > 1024) std::vector<uint32_t>().swap(slots);
        std::vector<uint32_t>().swap(old);
        moved = 0;
        if (entries.size() > 1) entries.resize(1);
        if (bytes.size() > 1) bytes.resize(1);
    }
    // Adds a name (`owner` holds `rest` when it is long); false when the element has it already.
    // `charge` hears the bytes of work done
    template <class Charge>
    bool insert(std::string_view prefix, std::string_view rest, const SharedText& owner,
                uint64_t hash, Charge charge) {
        if (!hashed) {
            if (count < kLinearAttributes && prefix.size() + rest.size() <= kShortAttribute) {
                for (size_t k = 0; k < count; ++k)
                    if (same(at(k), prefix, rest)) return false;
                add(prefix, rest, owner, hash);
                return true;
            }
            hashed = true;
            slots.assign(64, 0);
            charge(slots.size() * sizeof(uint32_t));
            for (size_t k = 0; k < count; ++k) place(slots, k);
        } else if (2 * (count + 1) > slots.size()) {
            while (!old.empty()) move();
            old.swap(slots);
            slots.assign(old.size() * 2, 0);
            moved = 0;
            charge(slots.size() * sizeof(uint32_t));
        }
        if (!old.empty()) {
            move();
            charge(kMoves * sizeof(uint32_t));
        }
        const auto found = [&](const std::vector<uint32_t>& t) {
            const size_t mask = t.size() - 1;
            for (size_t i = hash & mask; t[i]; i = (i + 1) & mask) {
                const Entry& e = at(t[i] - 1);
                if (e.hash != hash) continue;
                charge(rest.size());
                if (sameName(e.prefix, e.rest, prefix, rest)) return true;
            }
            return false;
        };
        if (found(slots) || (!old.empty() && found(old))) return false;
        add(prefix, rest, owner, hash);
        if (!owner) charge(rest.size());
        place(slots, count - 1);
        return true;
    }

private:
    Entry& at(size_t k) { return entries[k / kEntries][k % kEntries]; }
    bool same(const Entry& e, std::string_view prefix, std::string_view rest) const {
        return sameName(e.prefix, e.rest, prefix, rest);
    }
    void place(std::vector<uint32_t>& t, size_t k) {
        const size_t mask = t.size() - 1;
        size_t i = at(k).hash & mask;
        while (t[i]) i = (i + 1) & mask;
        t[i] = static_cast<uint32_t>(k + 1);
    }
    void move() {
        for (size_t k = 0; k < kMoves && moved < old.size(); ++k, ++moved)
            if (old[moved]) place(slots, old[moved] - 1);
        if (moved == old.size()) std::vector<uint32_t>().swap(old);
    }
    void add(std::string_view prefix, std::string_view rest, const SharedText& owner,
             uint64_t hash) {
        if (count / kEntries == entries.size())
            entries.push_back(std::make_unique_for_overwrite<Entry[]>(kEntries));
        std::string_view kept = rest;
        if (owner) {
            owners.push_back(owner);
        } else if (!rest.empty()) {
            // A short name is at most kLongName bytes: it fits a block
            if (used + rest.size() > kBytes) {
                ++block;
                used = 0;
            }
            if (block == bytes.size())
                bytes.push_back(std::make_unique_for_overwrite<char[]>(kBytes));
            char* p = bytes[block].get() + used;
            std::copy(rest.begin(), rest.end(), p);
            used += rest.size();
            kept = std::string_view(p, rest.size());
        }
        at(count++) = {hash, prefix, kept};
    }
};

std::string charHex(uint32_t cp) {
    static constexpr char digits[] = "0123456789ABCDEF";
    std::string s;
    do {
        s += digits[cp & 15];
        cp >>= 4;
    } while (cp);
    while (s.size() < 4) s += '0';
    s += "+U";
    std::reverse(s.begin(), s.end());
    return s;
}

void appendIndex(std::string& out, uint64_t i) {
    char digits[24];
    size_t n = 0;
    do {
        digits[n++] = static_cast<char>('0' + i % 10);
        i /= 10;
    } while (i);
    out += '[';
    while (n) out += digits[--n];
    out += ']';
}

enum class Phase : uint8_t { Open, Attributes, Content, Namespaces, Repeat, Close };

// An element being written from a data record. Frames are kept for reuse, so their strings keep
// their capacity from one element to the next
struct Frame {
    Item value;
    Item group;
    Item elementText;
    NameText name;
    // A repeat's element name; BadgerFish's `@xmlns` member for its namespaces
    NameText groupName;
    // The length of the run's path that is this element's, and its long names' count
    size_t pathLen = 0;
    size_t deferLen = 0;
    uint64_t next = 0;
    uint64_t textScan = 0;
    uint64_t groupNext = 0;
    Phase phase = Phase::Open;
    bool wrapper = false;
    bool inlineContent = false;
    bool openContent = false;
    bool blockChild = false;
    bool hasText = false;
};

// A long xml:space value read a character at a time, as the reader reads it (references, line ends
// as spaces; for a type the DTD declares, its spaces trimmed and collapsed), to tell whether it is
// "preserve". What it holds doesn't grow with the value: the text so far (no more than
// "preserve"'s 8 bytes), a character reference's value (its leading zeros counted, not kept) and
// an entity's name up to the longest the reader knows. Any reference the reader keeps as written
// starts with `&`, which "preserve" hasn't: the value is known not to be it
struct SpaceValue {
    enum class Ref : uint8_t { None, Amp, Hash, Decimal, Hex, Entity };
    static constexpr size_t kEntity = 4; // "apos", "quot"
    std::string text;
    Ref ref = Ref::None;
    uint32_t cp = 0;
    bool digits = false;
    std::array<char, kEntity> entity{};
    uint8_t entityLength = 0;
    bool tokens = false;
    bool cr = false;
    bool trailing = false;
    bool over = false;

    void feed(char c) {
        switch (ref) {
        case Ref::None:
            if (cr) {
                // CR LF is one line end
                cr = false;
                if (c == '\n') return;
            }
            if (c == '&')
                ref = Ref::Amp;
            else if (c == '\r') {
                put(' ');
                cr = true;
            } else
                put(c == '\n' || c == '\t' ? ' ' : c);
            return;
        case Ref::Amp:
            if (c == '#') {
                ref = Ref::Hash;
                cp = 0;
                digits = false;
            } else if (c == ';') {
                over = true;
            } else {
                entity[0] = c;
                entityLength = 1;
                ref = Ref::Entity;
            }
            return;
        case Ref::Entity:
            if (c == ';') {
                const char e = xml::predefined(std::string_view(entity.data(), entityLength));
                if (e)
                    put(e);
                else
                    over = true;
                ref = Ref::None;
            } else if (entityLength == kEntity) {
                over = true;
            } else {
                entity[entityLength++] = c;
            }
            return;
        case Ref::Hash:
            if (c == 'x') {
                ref = Ref::Hex;
                return;
            }
            ref = Ref::Decimal;
            [[fallthrough]];
        default: {
            if (c == ';') {
                if (!digits) {
                    over = true;
                } else {
                    std::string u;
                    appendUtf8(u, cp);
                    for (const char b : u) put(b);
                }
                ref = Ref::None;
                return;
            }
            const bool hex = ref == Ref::Hex;
            uint32_t d;
            if (c >= '0' && c <= '9')
                d = static_cast<uint32_t>(c - '0');
            else if (hex && c >= 'a' && c <= 'f')
                d = static_cast<uint32_t>(c - 'a' + 10);
            else if (hex && c >= 'A' && c <= 'F')
                d = static_cast<uint32_t>(c - 'A' + 10);
            else {
                over = true;
                return;
            }
            cp = cp * (hex ? 16 : 10) + d;
            if (cp > 0x10FFFF) cp = 0x110000; // stays past the range
            digits = true;
            return;
        }
        }
    }
    // A character of the value's text
    void put(char c) {
        if (tokens && c == ' ') {
            trailing = !text.empty();
            return;
        }
        if ((tokens && trailing) || text.size() == 8) {
            over = true;
            return;
        }
        text += c;
    }
    // At the value's end: a reference without its `;` is kept as written
    bool preserve() const { return !over && ref == Ref::None && text == "preserve"; }
};

// An element of a parsed XML record being laid out
struct Node {
    Item element;
    uint64_t next = 0;
    // The attributes read for xml:space so far
    uint64_t attrScan = 0;
    // A long xml:space value being read: its source bytes still to read, and what is read so far
    uint64_t spaceAt = 0, spaceEnd = 0;
    SpaceValue space{};
    bool attrsRead = false;
    bool preserve = false;
    bool scanning = true;
    bool markup = false;
};

struct Piece {
    enum class Mode : uint8_t { Raw, Text, Attribute };
    // A nonempty range reads from the source. Otherwise the piece writes its decoded bytes, or a
    // long name's shared text
    uint64_t from = 0, to = 0;
    std::string bytes;
    SharedText shared;
    size_t next = 0;
    Mode mode = Mode::Raw;
    bool jsonEscapes = false;
    // Written after it: an attribute value's closing quote, a tag's end
    std::string_view tail;

    std::string_view own() const { return shared ? std::string_view(*shared) : bytes; }
    bool active() const { return from < to || next < own().size() || !tail.empty(); }
    // Empties the piece and keeps its buffer's capacity
    void reset(Mode m = Mode::Raw) {
        from = to = 0;
        bytes.clear();
        shared.reset();
        next = 0;
        mode = m;
        jsonEscapes = false;
        tail = {};
    }
};

// A UTF-8 scalar or a JSON escape can straddle the last few bytes of a source piece.
size_t jsonPrefix(std::string_view source, size_t limit, bool escapes) {
    if (!escapes) {
        while (limit < source.size() && (static_cast<unsigned char>(source[limit]) & 0xC0) == 0x80)
            ++limit;
        return limit;
    }
    size_t i = 0;
    while (i < limit) {
        size_t n;
        if (source[i] == '\\' && i + 1 < source.size()) {
            n = source[i + 1] == 'u' ? 6 : 2;
            if (n == 6 && i + 12 <= source.size() && (source[i + 2] | 0x20) == 'd' &&
                std::string_view("89abAB").find(source[i + 3]) != std::string_view::npos &&
                source.substr(i + 6, 2) == "\\u") {
                n = 12;
            }
        } else {
            convert::decodeAt(source, i, n);
        }
        i += std::min(n, source.size() - i);
    }
    return i;
}

} // namespace

struct XmlWriteRun::Impl {
    const Reader& r;
    XmlWriteOptions opt;
    // The data record's open elements: the first `top` of `stack`
    std::vector<Frame> stack;
    size_t top = 0;
    // The normalized path of what is being written: the top element's, then while a step runs the
    // member or item it is on. A refusal reads it; nothing builds a path otherwise. A long name
    // is kept aside (`deferred`, with the place it goes) and spelled out only for a refusal
    std::string where = "$";
    struct Deferred {
        size_t pos;
        SharedText name;
        // The characters its normalized name spells between ['...']
        uint64_t spelled;
    };
    std::vector<Deferred> deferred;
    AttributeNames attrs;
    // The member name being read, over several steps when it is long
    Name nm;
    // Bytes of work the current step did besides its one item or piece, and steps owed from a step
    // that cost more than it was given: both count against the step budget
    uint64_t work = 0;
    uint64_t owed = 0;
    // An attribute's value, written after its long name's piece
    Item afterName;
    bool valueAfterName = false;
    const NameText itemName{"item"};
    const NameText noName;
    std::vector<Node> nodes;
    std::string buffer;
    std::string source;
    std::string peek;
    Piece piece;
    Item document;
    uint64_t docNext = 0;
    uint64_t declarationCursor = 0;
    std::string declaration;
    bool scanningDeclaration = false;
    bool started = false;
    bool markup = false;
    bool wroteTop = false;
    bool done = false;
    // JSON's own text (not JSON5): a name without escapes is its bytes between the quotes
    bool jsonText = false;

    Impl(const Reader& reader, XmlWriteOptions options) : r(reader), opt(std::move(options)) {
        buffer.reserve(convert::kFlushAt + kPiece);
        stack.reserve(16);
        jsonText = r.format() == kFormatJson && r.dialect() != kDialectJson5;
    }

    bool pretty() const { return opt.layout == XmlLayout::Pretty; }
    bool badger() const { return opt.convention == XmlConvention::BadgerFish; }
    bool jsonml() const { return opt.convention == XmlConvention::JsonML; }

    void charge(uint64_t bytes) { work += bytes; }

    // The path as an error keeps it (kErrorValueChars): its long names spelled out only up to
    // there, the rest counted, not written. `length` is its full length in characters when the
    // text returned is only its start (0: it is all of it)
    std::string path(uint64_t& length) const {
        length = 0;
        if (deferred.empty()) return where;
        std::string out;
        uint64_t chars = 0;
        bool cut = false;
        size_t at = 0;
        for (const auto& [pos, name, spelled] : deferred) {
            if (pos > where.size()) break;
            const std::string_view between(where.data() + at, pos - at);
            chars += utf8Chars(between) + 4 + spelled;
            if (!cut) {
                out += between;
                // Its first kErrorValueChars characters spell at least as many: past them, its
                // closing and all that follows are beyond what the error keeps
                const std::string_view s = *name;
                const size_t keep = utf8Prefix(s, kErrorValueChars);
                appendNormalizedName(out, s.substr(0, keep));
                cut = keep < s.size();
            }
            at = pos;
        }
        const std::string_view rest(where.data() + at, where.size() - at);
        chars += utf8Chars(rest);
        if (cut)
            length = chars;
        else
            out += rest;
        return out;
    }
    [[noreturn]] void fail(const char* name, std::string text = {}, uint64_t textLength = 0) const {
        uint64_t pathLength = 0;
        std::string p = path(pathLength);
        throw ConvertError{name, std::move(p), std::move(text), pathLength, textLength};
    }
    // A name refused for what it is: a long one's text only as far as the error keeps it
    [[noreturn]] void failName(const char* key, const NameText& name) const {
        if (!name.big) fail(key, name.small);
        const std::string_view s = *name.big;
        fail(key, std::string(s.substr(0, utf8Prefix(s, kErrorValueChars))), name.chars);
    }
    // The path back to the top element's
    void here() {
        where.resize(top ? stack[top - 1].pathLen : 1);
        deferred.resize(top ? stack[top - 1].deferLen : 0);
    }
    void member(const NameText& name) {
        if (name.big)
            deferred.push_back({where.size(), name.big, name.spelled});
        else
            appendNormalizedName(where, name.small);
    }
    // A name that only a refusal reads
    void member(std::string_view name) {
        if (name.size() <= kLongName)
            appendNormalizedName(where, name);
        else
            deferred.push_back({where.size(), std::make_shared<const std::string>(name),
                                normalizedNameChars(name)});
    }
    void index(uint64_t i) { appendIndex(where, i); }
    void requireName(std::string_view name) {
        charge(name.size());
        if (!validName(name)) fail("xmlName", std::string(name));
    }

    void flush(ChunkSink& out) {
        if (buffer.empty()) return;
        out.write(reinterpret_cast<const uint8_t*>(buffer.data()), buffer.size());
        buffer.clear();
    }

    void line(size_t depth) {
        buffer += '\n';
        for (size_t i = 0; i < depth; ++i) buffer += opt.indent;
    }

    void raw(uint64_t from, uint64_t to) {
        piece.reset();
        piece.from = from;
        piece.to = std::min(to, r.trailer().itemsOffset);
    }

    bool utf16() const { return (r.trailer().flags & (kTrailerUtf16LE | kTrailerUtf16BE)) != 0; }

    void writePiece() {
        std::string_view bytes;
        if (piece.from < piece.to) {
            uint64_t n = std::min<uint64_t>(piece.to - piece.from, kPiece);
            if (piece.mode == Piece::Mode::Raw) {
                r.bytesTo(piece.from, n, source);
                if (utf16() && source.size() >= 2 && piece.to - piece.from > n) {
                    const size_t high =
                        source.size() - ((r.trailer().flags & kTrailerUtf16LE) ? 1 : 2);
                    const auto b = static_cast<unsigned char>(source[high]);
                    if (b >= 0xD8 && b <= 0xDB) source.resize(source.size() - 2);
                }
                piece.from += source.size();
                if (utf16()) source = r.source(source);
            } else {
                r.bytesTo(piece.from, std::min<uint64_t>(piece.to - piece.from, n + 12), source);
                n = jsonPrefix(source, std::min<size_t>(source.size(), static_cast<size_t>(n)),
                               piece.jsonEscapes);
                source.resize(static_cast<size_t>(n));
                piece.from += n;
                if (piece.jsonEscapes) source = unescape(source, true);
            }
            // Every range was bounded against the source before it was queued.
            bytes = source;
        } else {
            bytes = piece.own().substr(piece.next);
            bytes = bytes.substr(0, jsonPrefix(bytes, std::min(bytes.size(), kPiece), false));
            piece.next += bytes.size();
        }

        if (piece.mode == Piece::Mode::Raw) {
            buffer += bytes;
        } else {
            escape(bytes);
        }
        // Its bytes are work like a name's: a slice writes no more than its budget's worth
        charge(bytes.size());
        if (!piece.tail.empty() && piece.from >= piece.to && piece.next == piece.own().size()) {
            buffer += piece.tail;
            piece.tail = {};
        }
    }

    // A checked name into the output, `tail` after it: a short one at once, a long one a piece a
    // step from its shared text (false: the piece is queued)
    bool writeName(const NameText& name, size_t from, std::string_view tail) {
        if (!name.big) {
            buffer.append(name.small, from);
            charge(name.small.size());
            buffer += tail;
            return true;
        }
        piece.reset();
        piece.shared = name.big;
        piece.next = from;
        piece.tail = tail;
        return false;
    }

    void escape(std::string_view bytes) {
        const bool attr = piece.mode == Piece::Mode::Attribute;
        const std::array<bool, 256>& stops = attr ? kStops.attribute : kStops.text;
        const auto* p = reinterpret_cast<const unsigned char*>(bytes.data());
        const size_t size = bytes.size();
        size_t start = 0;
        for (size_t i = 0;;) {
            while (i < size && !stops[p[i]]) ++i;
            if (i == size) break;
            size_t n = 1;
            const unsigned char c = p[i];
            std::string_view replacement;
            switch (c) {
            case '&':
                replacement = "&amp;";
                break;
            case '<':
                replacement = "&lt;";
                break;
            case '>':
                replacement = "&gt;";
                break;
            case '"':
                replacement = "&quot;";
                break;
            case '\r':
                replacement = "&#13;";
                break;
            case '\n':
                if (attr) replacement = "&#10;";
                break;
            case '\t':
                if (attr) replacement = "&#9;";
                break;
            default: {
                uint32_t cp = convert::decodeAt(bytes, i, n);
                if (!xml::isChar(cp) || (c >= 0x80 && n == 1)) fail("xmlChar", charHex(cp));
                break;
            }
            }
            if (!replacement.empty()) {
                buffer.append(bytes.substr(start, i - start));
                buffer += replacement;
                start = i + n;
            }
            i += n;
        }
        buffer.append(bytes.substr(start));
    }

    // A member's name; `where` is its parent's path
    std::string key(const Item& it) {
        if (it.complexKey()) {
            where += "['']";
            fail("complexKey", convert::refusedText(r, it, true));
        }
        std::string name = r.key(it);
        if (it.flags & kKeyLoneSurrogate) {
            member(name);
            fail("xmlChar", "unpaired surrogate");
        }
        return name;
    }

    // Where a long name's text is in the source and how it decodes (a key's, or a string value's:
    // JsonML's tag); false when it is read whole: a short one, or one refused at once (a complex
    // key, refused from its first bytes; a comment)
    bool longSource(const Item& it, bool isKey, Name& n) const {
        const uint64_t offset = isKey ? it.keyOffset() : it.offset;
        const uint64_t length = isKey ? it.keyLength : it.length;
        if (length <= kLongName) return false;
        if (isKey ? it.complexKey() : (it.style & style::kComment) != 0) return false;
        using K = ScalarPieces::Kind;
        const uint16_t st = isKey ? style::key(it.style) : style::value(it.style);
        uint64_t quotes = 0;
        K kind = K::YamlPlain;
        n.json = false;
        switch (r.format()) {
        case kFormatJson:
            if (jsonText) {
                n.json = true;
                n.jsonEscapes = (it.flags & (isKey ? kKeyEscapes : kValueEscapes)) != 0;
                quotes = 1;
            } else {
                // JSON5: an identifier's \uHHHH escapes, a string's in either quotes
                kind = isKey && st == style::kPlain ? K::Json5Ident : K::Json5String;
                quotes = kind == K::Json5Ident ? 0 : 1;
            }
            break;
        case kFormatYaml:
            switch (st) {
            case style::kPlain:
                break;
            case style::kSingle:
                kind = K::YamlSingle;
                quotes = 1;
                break;
            case style::kDouble:
                kind = K::YamlDouble;
                quotes = 1;
                break;
            case style::kLiteral:
                kind = K::YamlLiteral;
                break;
            case style::kFolded:
                kind = K::YamlFolded;
                break;
            default:
                return false;
            }
            break;
        case kFormatToml:
            switch (st) {
            case style::kPlain:
                kind = K::TomlBare;
                break;
            case style::kSingle:
                kind = K::TomlLiteral;
                quotes = 1;
                break;
            case style::kDouble:
                kind = K::TomlBasic;
                quotes = 1;
                break;
            case style::kLiteral:
                kind = K::TomlMultiLiteral;
                quotes = 3;
                break;
            case style::kFolded:
                kind = K::TomlMultiBasic;
                quotes = 3;
                break;
            default:
                return false;
            }
            break;
        default:
            return false;
        }
        // A block scalar's indentation: a value's as the reader gives it, a name's from its lines
        if (!n.json) n.pieces = ScalarPieces(kind, isKey ? 0 : static_cast<uint32_t>(it.count));
        // A damaged record can state a name that starts in the source and runs past it, or whose
        // quote is all that is left of it: what isn't there is cut off, as the reader cuts a short
        // one
        n.end = std::min(offset + length - quotes, r.trailer().itemsOffset);
        n.at = std::min(offset + quotes, n.end);
        return true;
    }

    // A member's name with its check and its attribute hash (`seed`: the hash of a prefix the
    // attribute name has, `from`: where in the name the attribute name starts). A short one is read
    // at once; a long one a piece a step: null until it is all read, and the step that asked runs
    // again (the member not passed) and gets it. The name stays until the next one is asked
    const Name* takeName(const Item& it, uint64_t seed = kFnvSeed, size_t from = 0) {
        return take(it, true, seed, from, false);
    }
    // A string value read as a name (JsonML's tag), the same way
    const Name* takeTag(const Item& it) { return take(it, false, kFnvSeed, 0, false); }

    // A long member name's first character, read a piece a step until one is settled: '@' tells an
    // attribute's member without its whole name. -1 while it is being read; kWhole for a name read
    // whole (a short one)
    static constexpr int kWhole = -2;
    int firstOfLong(const Item& it) {
        if (it.keyLength <= kLongName || it.complexKey()) return kWhole;
        // Its whole name is being read already: its first character was not '@'
        if (nm.item == it.keyOffset() && !nm.peek) return kWhole;
        const Name* n = take(it, true, kFnvSeed, 0, true);
        if (!n) return -1;
        return n->first < 0 ? kWhole : n->first;
    }

    const Name* take(const Item& it, bool isKey, uint64_t seed, size_t from, bool firstOnly) {
        const uint64_t id = isKey ? it.keyOffset() : it.offset;
        if (nm.item == id && nm.ready && nm.peek == firstOnly) {
            nm.item = Name::kNone;
            if (!firstOnly && isKey && (it.flags & kKeyLoneSurrogate)) {
                // Read as the reader reads it (U+FFFD), then refused as a short one is
                member(nm.text);
                fail("xmlChar", "unpaired surrogate");
            }
            return &nm;
        }
        nm.check = {};
        nm.hash = seed;
        nm.from = from;
        nm.checked = 0;
        nm.chars = nm.spelled = 0;
        nm.peek = firstOnly;
        nm.first = -1;
        nm.ready = false;
        nm.text.big.reset();
        if (!longSource(it, isKey, nm)) {
            std::string text = isKey ? key(it) : r.text(it);
            charge(text.size());
            nm.check.check(text, 0);
            nm.check.finish(text.size());
            nm.hash = fnv(seed, std::string_view(text).substr(std::min(from, text.size())));
            nm.first = text.empty() ? -1 : static_cast<unsigned char>(text[0]);
            if (text.size() > kLongName)
                nm.text.share(std::make_shared<const std::string>(std::move(text)));
            else
                nm.text.small = std::move(text);
            nm.item = Name::kNone;
            return &nm;
        }
        // One allocation, never grown: the most its source decodes to (JSON's escapes write no more
        // than they read; ScalarPieces::most says the formats'), or for its first character a piece
        const auto read = static_cast<size_t>(
            firstOnly ? std::min<uint64_t>(nm.end - nm.at, kNameChunk + kHoldJson)
                      : nm.end - nm.at);
        nm.building = std::make_shared<std::string>();
        nm.building->reserve(nm.json ? read : ScalarPieces::most(nm.pieces.kind(), read));
        nm.item = id;
        return nullptr;
    }

    // A piece of the long name being read: its source's next bytes, decoded as the reader decodes
    // the whole (what a piece can't finish is left for the next), then checked and hashed as far as
    // no later piece changes it; once all are read, the name is shared as it is
    void stepName() {
        std::string& text = *nm.building;
        if (nm.at < nm.end) {
            const uint64_t left = nm.end - nm.at;
            const size_t before = text.size();
            size_t m;
            size_t settled;
            if (nm.json) {
                const uint64_t n = std::min<uint64_t>(left, kNameChunk);
                r.bytesTo(nm.at, std::min<uint64_t>(left, n + kHoldJson), source);
                m = jsonPrefix(source, std::min<size_t>(source.size(), static_cast<size_t>(n)),
                               nm.jsonEscapes);
                source.resize(m);
                if (nm.jsonEscapes)
                    text += unescape(source);
                else
                    text += source;
                settled = text.size();
            } else {
                const uint64_t n = std::min<uint64_t>(left, kNameChunk);
                r.bytesTo(nm.at, n, source);
                m = nm.pieces.feed(source, n == left, text);
                settled = nm.pieces.settled();
            }
            nm.at += m;
            charge(m + (text.size() > before ? text.size() - before : 0));
            settleSome(text, settled);
            if (nm.peek && nm.checked > 0) {
                nm.first = static_cast<unsigned char>(text[0]);
                nm.ready = true;
            }
            return;
        }
        // What is still to settle (a run a fold held back until the end) takes more steps
        if (nm.checked < text.size()) {
            settleSome(text, text.size());
            return;
        }
        nm.check.finish(text.size());
        if (nm.peek) {
            nm.first = text.empty() ? -1 : static_cast<unsigned char>(text[0]);
            nm.building.reset();
        } else {
            nm.text.big = std::move(nm.building);
            nm.text.chars = nm.chars;
            nm.text.spelled = nm.spelled;
        }
        nm.ready = true;
    }

    // The long name's text settled up to `upTo`, no more than two pieces' worth a step (a run a
    // fold held back settles over the next steps), never inside a character
    void settleSome(const std::string& text, size_t upTo) {
        size_t to = std::min(upTo, nm.checked + 2 * kNameChunk);
        while (to < upTo && (static_cast<unsigned char>(text[to]) & 0xC0) == 0x80) ++to;
        if (to > nm.checked) charge(to - nm.checked);
        settleName(text, to);
    }

    // The long name's text up to `upTo` checked, hashed and counted
    void settleName(const std::string& text, size_t upTo) {
        if (upTo <= nm.checked) return;
        const std::string_view t(text.data(), upTo);
        nm.check.check(t, nm.checked);
        nm.chars += utf8Chars(t.substr(nm.checked));
        nm.spelled += normalizedNameChars(t.substr(nm.checked));
        const size_t h = std::max(nm.checked, nm.from);
        if (upTo > h) nm.hash = fnv(nm.hash, t.substr(h));
        nm.checked = upTo;
    }

    // A member whose name can't be an attribute or an element's text: in JSON, a name without
    // escapes is known from its first byte
    bool plainMember(const Item& it) {
        if (!jsonText || (it.flags & kKeyEscapes) || it.keyLength < 3) return false;
        r.bytesTo(it.keyOffset() + 1, 1, peek);
        return !peek.empty() && peek[0] != '@' && peek[0] != '#' && peek[0] != '$';
    }

    // A scalar as text or an attribute's value; `where` is its path until it is written
    void scalar(const Item& it, bool attribute) {
        piece.reset(attribute ? Piece::Mode::Attribute : Piece::Mode::Text);
        if (attribute) piece.tail = "\"";
        switch (it.kind) {
        case Kind::Null:
            break;
        case Kind::True:
            piece.bytes = "true";
            break;
        case Kind::False:
            piece.bytes = "false";
            break;
        case Kind::Number:
            if (jsonText) {
                piece.from = it.offset;
                piece.to = std::min(it.offset + it.length, r.trailer().itemsOffset);
            } else {
                piece.bytes = r.numberText(it);
                if (piece.bytes.empty()) fail("nonFinite", convert::refusedText(r, it));
            }
            break;
        case Kind::String:
            if (it.flags & kLoneSurrogate) fail("xmlChar", "unpaired surrogate");
            if (jsonText && !(it.style & style::kComment) && it.length >= 2) {
                piece.from = it.offset + 1;
                piece.to = std::min(it.offset + it.length - 1, r.trailer().itemsOffset);
                piece.jsonEscapes = (it.flags & kValueEscapes) != 0;
            } else {
                piece.bytes = r.text(it);
            }
            break;
        default:
            fail(attribute ? "xmlAttribute" : "xmlText");
        }
    }

    // `where` is the attribute's path. Its name is `prefix` (a literal) and `name` from `from`;
    // `valid`: whether that is an XML name, `hash` its hash
    void attribute(std::string_view prefix, const NameText& name, size_t from, bool valid,
                   uint64_t hash, const Item& it) {
        const std::string_view rest = name.view().substr(std::min(from, name.view().size()));
        if (!valid && name.big) {
            // As an error keeps it: the long rest's start, and the whole's length in characters
            fail("xmlName",
                 std::string(prefix) +
                     std::string(rest.substr(0, utf8Prefix(rest, kErrorValueChars))),
                 utf8Chars(prefix) + name.chars - utf8Chars(name.view().substr(0, from)));
        }
        if (!valid) fail("xmlName", std::string(prefix) + std::string(rest));
        if (!attrs.insert(prefix, rest, name.big, hash, [this](uint64_t n) { charge(n); }))
            fail("xmlDuplicateAttribute", std::string(prefix) + std::string(rest));
        buffer += ' ';
        buffer += prefix;
        if (writeName(name, from, "=\"")) {
            scalar(it, true);
        } else {
            afterName = it;
            valueAfterName = true;
        }
    }

    // An element; `where` is its path. A member's name was checked as it was read; the wrapper's
    // (the Root name) is checked here
    void push(Item value, const NameText& name, bool wrapper = false, bool inlineContent = false) {
        if (top >= kMaxWalkDepth) throw ConvertError{"tooDeep"};
        if (!jsonml()) {
            if (wrapper) requireName(name.view());
            if (badger() && !wrapper && value.kind != Kind::Object) fail("xmlBadgerFish");
        }
        // A long name is shared, a short one copied
        if (!name.big) charge(name.small.size());
        if (top == stack.size()) {
            // The name may be a frame's own, which growing the stack moves
            NameText copy;
            copy.assign(name);
            stack.emplace_back().name = std::move(copy);
        } else {
            stack[top].name.assign(name);
        }
        Frame& f = stack[top++];
        f.value = value;
        f.group = Item{};
        f.elementText = Item{};
        f.groupName.small.clear();
        f.groupName.big.reset();
        f.pathLen = where.size();
        f.deferLen = deferred.size();
        f.next = f.textScan = f.groupNext = 0;
        f.phase = Phase::Open;
        f.wrapper = wrapper;
        f.inlineContent = inlineContent;
        f.openContent = f.blockChild = f.hasText = false;
    }

    void push(Item value, std::string_view name, bool wrapper = false) {
        push(value, NameText(name), wrapper);
    }

    // False while the root's one member's name is still being read (the step runs again)
    bool startData(Item root) {
        if (opt.layout == XmlLayout::AsWritten) throw ConvertError{"xmlStyle"};
        const Name* single = nullptr;
        if (!jsonml() && root.kind == Kind::Object && root.count == 1) {
            single = takeName(r.child(root, 0));
            if (!single) return false;
        }
        if (opt.declaration) {
            buffer += kDeclaration;
            if (pretty()) line(0);
        }
        if (jsonml()) {
            push(root, noName);
        } else if (root.kind != Kind::Object && root.kind != Kind::Array) {
            fail("xmlRoot");
        } else if (single) {
            Item child = r.child(root, 0);
            const NameText& name = single->text;
            member(name);
            if (!single->check.whole) failName("xmlName", name);
            if (child.kind != Kind::Array) {
                push(child, name);
            } else if (child.count == 1) {
                Item item = r.child(child, 0);
                index(0);
                if (item.kind == Kind::Array) fail("xmlArray");
                push(item, name);
            } else {
                where = "$";
                deferred.clear();
                push(root, opt.rootName, true);
            }
        } else {
            push(root, opt.rootName, true);
        }
        return true;
    }

    void startMarkup(Item root) {
        if (root.kind != Kind::Document && root.kind != Kind::Element) fail("xmlDocument");
        document = root;
        if (opt.layout == XmlLayout::AsWritten && opt.declaration && !utf16()) {
            raw(root.kind == Kind::Document ? 0 : root.offset, root.offset + root.length);
            done = true;
            return;
        }
        const uint64_t probe = std::min<uint64_t>(root.length, utf16() ? 12 : 6);
        std::string head = r.sourceBytes(root.offset, probe);
        scanningDeclaration = head.size() == 6 && head.starts_with("<?xml") && xmlSpace(head[5]);
        if (scanningDeclaration) {
            declarationCursor = root.offset;
        } else if (opt.declaration && opt.layout != XmlLayout::AsWritten) {
            buffer += kDeclaration;
            wroteTop = true;
        } else if (opt.layout == XmlLayout::AsWritten && !utf16() && root.kind == Kind::Document) {
            raw(0, root.offset + root.length);
            done = true;
        }
    }

    void scanDeclaration() {
        const uint64_t end = document.offset + document.length;
        const uint64_t n = std::min<uint64_t>(end - declarationCursor, kPiece);
        if (!n) fail("xmlDocument");
        const size_t width = utf16() ? 2 : 1;
        std::string s = r.sourceBytes(declarationCursor, n);
        const size_t from = declaration.empty() ? 0 : declaration.size() - 1;
        declaration += s;
        const size_t close = declaration.find("?>", from);
        declarationCursor += n;
        if (close == std::string::npos) return;

        declaration.resize(close + 2);
        const uint64_t after = document.offset + declaration.size() * width;
        if (after > end) fail("xmlDocument");
        scanningDeclaration = false;

        if (opt.declaration) {
            if (utf16()) {
                // A text port is UTF-8 even when the parsed source was UTF-16.
                const size_t encoding = declaration.find("encoding");
                if (encoding != std::string::npos) {
                    const size_t quote = declaration.find_first_of("\"'", encoding);
                    if (quote != std::string::npos) {
                        const size_t endQuote = declaration.find(declaration[quote], quote + 1);
                        if (endQuote != std::string::npos)
                            declaration.replace(quote + 1, endQuote - quote - 1, "UTF-8");
                    }
                }
            }
            piece.bytes = std::move(declaration);
            wroteTop = true;
        } else if (opt.layout == XmlLayout::AsWritten && !utf16() && document.offset) {
            raw(0, document.offset);
        }
        if (opt.layout == XmlLayout::AsWritten) {
            document.offset = after;
            document.length = end - after;
        }
    }

    void markupNext() {
        if (!nodes.empty()) {
            elementStep();
        } else if (opt.layout == XmlLayout::AsWritten) {
            if (pretty() && wroteTop) line(0);
            raw(document.offset, document.offset + document.length);
            done = true;
        } else if (document.kind == Kind::Element) {
            if (docNext++) {
                done = true;
                return;
            }
            if (pretty() && wroteTop) line(0);
            nodes.push_back({document});
        } else if (docNext < document.count) {
            Item node = r.child(document, docNext++);
            if (node.kind == Kind::Text) return;
            if (pretty() && wroteTop) line(0);
            if (node.kind == Kind::Element)
                nodes.push_back({node});
            else
                raw(node.offset, node.offset + node.length);
            wroteTop = true;
        } else {
            done = true;
        }
    }

    // xml:space="preserve" on the element itself, written or supplied by the DTD's default: its
    // attributes read kScanBudget a step. A short value is read at once, a longer one a piece a
    // step. False while some are still to read
    bool readSpace(Node& n) {
        const Item& e = n.element;
        if (n.spaceAt < n.spaceEnd) {
            spacePiece(n);
            return false;
        }
        for (uint64_t budget = kScanBudget; n.attrScan < e.attrs && budget; --budget) {
            Item a = r.child(e, n.attrScan++);
            if (a.keyLength == 9 && r.key(a) == "xml:space") {
                n.attrScan = e.attrs;
                const uint64_t quote = utf16() ? 2 : 1;
                if (a.length <= kShortSpace * quote) {
                    n.preserve = r.text(a) == "preserve";
                } else {
                    n.spaceAt = a.offset + quote;
                    n.spaceEnd = std::min(a.offset + a.length - quote, r.trailer().itemsOffset);
                    n.space = SpaceValue{};
                    n.space.tokens = (a.style & style::kXmlTokens) != 0;
                    return false;
                }
            }
        }
        return n.attrScan == e.attrs;
    }

    // A piece of a long xml:space value, read until it can no longer be "preserve"
    void spacePiece(Node& n) {
        const uint64_t left = n.spaceEnd - n.spaceAt;
        r.bytesTo(n.spaceAt, std::min<uint64_t>(left, kPiece), source);
        if (utf16()) {
            // Whole code units, and a surrogate pair together
            source.resize(source.size() & ~size_t{1});
            if (source.size() < left && source.size() >= 2) {
                const auto b = static_cast<unsigned char>(
                    source[source.size() - ((r.trailer().flags & kTrailerUtf16LE) ? 1 : 2)]);
                if (b >= 0xD8 && b <= 0xDB) source.resize(source.size() - 2);
            }
        }
        n.spaceAt += source.size();
        charge(source.size());
        if (utf16()) source = r.source(source);
        for (const char c : source) {
            n.space.feed(c);
            if (n.space.over) break;
        }
        if (n.space.over || n.spaceAt >= n.spaceEnd) {
            n.preserve = n.space.preserve();
            n.spaceAt = n.spaceEnd;
        }
    }

    // Pretty and Minified lay out only element content: an element whose content is elements,
    // comments, processing instructions and white-space-only texts, at least one of them markup.
    // That white space is the layout's to replace. Any other element (a text with other than white
    // space, a CDATA section, an empty or white-space-only content, xml:space="preserve") is
    // written as parsed with everything inside it, as its white space may be data.
    void elementStep() {
        Node& n = nodes.back();
        const Item& e = n.element;
        if (n.scanning) {
            if (!n.attrsRead) {
                if (e.count != e.attrs && !readSpace(n)) return;
                n.attrsRead = true;
                n.next = e.count == e.attrs || n.preserve ? UINT64_MAX : e.attrs;
            }
            bool layout = n.next != UINT64_MAX;
            for (uint64_t budget = kScanBudget; layout && n.next < e.count && budget; --budget) {
                Item c = r.child(e, n.next++);
                if (c.kind == Kind::Element || c.kind == Kind::Comment || c.kind == Kind::PI)
                    n.markup = true;
                else if (c.kind != Kind::Text || !(c.style & style::kXmlSpace))
                    layout = false;
            }
            if (layout && n.next < e.count) return;
            if (!layout || !n.markup) {
                raw(e.offset, e.offset + e.length);
                nodes.pop_back();
                return;
            }
            n.scanning = false;
            n.next = e.attrs;
            raw(e.offset, r.child(e, e.attrs).offset);
            return;
        }
        const size_t depth = nodes.size();
        if (n.next == e.count) {
            if (pretty()) line(depth - 1);
            Item last = r.child(e, e.count - 1);
            raw(last.offset + last.length, e.offset + e.length);
            nodes.pop_back();
            return;
        }
        Item c = r.child(e, n.next++);
        if (c.kind == Kind::Text) return;
        if (pretty()) line(depth);
        if (c.kind == Kind::Element)
            nodes.push_back({c});
        else
            raw(c.offset, c.offset + c.length);
    }

    // The start tag. JsonML's tag is read first, a long one over several steps (this step runs
    // again until it is read)
    void open(Frame& f) {
        if (jsonml()) {
            if (f.value.kind != Kind::Array || !f.value.count) fail("xmlJsonML");
            Item tag = r.child(f.value, 0);
            index(0);
            if (tag.kind != Kind::String) fail("xmlJsonML");
            if (tag.flags & kLoneSurrogate) fail("xmlChar", "unpaired surrogate");
            const Name* n = takeTag(tag);
            if (!n) return;
            if (!n->check.whole) failName("xmlName", n->text);
            f.name.assign(n->text);
        }
        // Its attributes: an object's members, or JsonML's attributes item
        attrs.reset();
        buffer += '<';
        writeName(f.name, 0, {});
        if (jsonml()) {
            f.next = 1;
            if (f.value.count > 1) {
                f.group = r.child(f.value, 1);
                if (f.group.kind == Kind::Object) {
                    f.next = 2;
                    f.phase = Phase::Namespaces;
                    return;
                }
            }
        } else if (!f.wrapper && f.value.kind == Kind::Object) {
            f.phase = Phase::Attributes;
            return;
        }
        f.phase = Phase::Content;
    }

    void scanAttribute(Frame& f) {
        if (f.next == f.value.count) {
            f.next = 0;
            f.phase = Phase::Content;
            if (badger() && f.hasText) textContent(f, f.elementText, true);
            return;
        }
        Item child = r.child(f.value, f.next);
        if (plainMember(child)) {
            ++f.next;
            return;
        }
        // An attribute's name is the member's after its `@`
        const Name* n = takeName(child, kFnvSeed, 1);
        if (!n) return;
        ++f.next;
        const NameText& name = n->text;
        const std::string_view text = name.view();
        member(name);
        if (text == (badger() ? "$" : "#text")) {
            if (f.hasText) fail("xmlText");
            f.hasText = true;
            f.inlineContent |= child.kind != Kind::Null;
            f.elementText = child;
        } else if (badger() && text == "@xmlns") {
            if (child.kind != Kind::Object) fail("xmlAttribute");
            f.group = child;
            f.groupName.assign(name);
            f.groupNext = 0;
            f.phase = Phase::Namespaces;
        } else if (text.starts_with('@')) {
            attribute({}, name, 1, n->check.rest, n->hash, child);
        }
    }

    // The group's own path: BadgerFish's `@xmlns` member, JsonML's attributes item
    void groupPath(const Frame& f) {
        if (jsonml())
            index(1);
        else
            member(f.groupName);
    }

    void groupedAttributes(Frame& f) {
        if (f.groupNext == f.group.count) {
            f.phase = jsonml() ? Phase::Content : Phase::Attributes;
            return;
        }
        Item child = r.child(f.group, f.groupNext);
        groupPath(f);
        // BadgerFish's names are prefixes: the attribute is `xmlns:` and the name (`$`: `xmlns`)
        static const uint64_t prefixed = fnv(kFnvSeed, "xmlns:");
        const Name* n = takeName(child, jsonml() ? kFnvSeed : prefixed);
        if (!n) return;
        ++f.groupNext;
        const NameText& name = n->text;
        member(name);
        if (jsonml()) {
            attribute({}, name, 0, n->check.whole, n->hash, child);
        } else if (name.view() == "$") {
            attribute("xmlns", noName, 0, true, fnv(kFnvSeed, "xmlns"), child);
        } else {
            if (!n->check.whole) failName("xmlName", name);
            attribute("xmlns:", name, 0, true, n->hash, child);
        }
    }

    void beginContent(Frame& f) {
        if (!f.openContent) buffer += '>';
        f.openContent = true;
    }

    // `where` is the child's path
    void elementChild(Frame& f, Item it, const NameText& name) {
        beginContent(f);
        const bool inlineContent = f.inlineContent;
        if (pretty() && !inlineContent) {
            line(top);
            f.blockChild = true;
        }
        push(it, name, false, inlineContent);
    }

    void jsonmlContent(Frame& f) {
        // The whole content must be classified before adding any indentation.
        if (pretty() && !f.inlineContent && f.textScan < f.value.count) {
            f.textScan = std::max(f.textScan, f.next);
            if (f.textScan < f.value.count)
                f.inlineContent = r.child(f.value, f.textScan++).kind == Kind::String;
            return;
        }
        if (f.next == f.value.count) {
            f.phase = Phase::Close;
            return;
        }
        const uint64_t i = f.next++;
        Item child = r.child(f.value, i);
        index(i);
        if (child.kind == Kind::Array) {
            elementChild(f, child, noName);
        } else if (child.kind == Kind::String) {
            beginContent(f);
            scalar(child, false);
        } else {
            fail("xmlJsonML");
        }
    }

    // The element's text: its value, or its text member's
    void textContent(Frame& f, const Item& text, bool textMember) {
        if (text.kind == Kind::Null) return;
        if (textMember) member(badger() ? "$" : "#text");
        beginContent(f);
        scalar(text, false);
    }

    void dictContent(Frame& f) {
        if (!f.wrapper && f.value.kind != Kind::Object) {
            textContent(f, f.value, false);
            f.phase = Phase::Close;
            return;
        }
        if (f.next == f.value.count) {
            if (!badger() && f.hasText) textContent(f, f.elementText, true);
            f.phase = Phase::Close;
            return;
        }
        if (f.value.kind == Kind::Array) {
            const uint64_t i = f.next++;
            Item child = r.child(f.value, i);
            index(i);
            if (child.kind == Kind::Array) fail("xmlArray");
            elementChild(f, child, itemName);
            return;
        }
        Item child = r.child(f.value, f.next);
        if (!f.wrapper) {
            // The attributes' members were written with the start tag: a long one is told by its
            // first character, not read whole again
            const int first = firstOfLong(child);
            if (first == -1) return;
            if (first == '@') {
                ++f.next;
                return;
            }
        }
        const Name* n = takeName(child);
        if (!n) return;
        ++f.next;
        const NameText& name = n->text;
        const std::string_view text = name.view();
        if (!f.wrapper && text.starts_with('@')) return;
        if (!f.wrapper && text == (badger() ? "$" : "#text")) return;
        member(name);
        if (!n->check.whole) failName("xmlName", name);
        if (child.kind != Kind::Array) {
            elementChild(f, child, name);
        } else {
            f.group = child;
            f.groupName.assign(name);
            if (!name.big) charge(name.small.size());
            f.groupNext = 0;
            f.phase = Phase::Repeat;
        }
    }

    void repeat(Frame& f) {
        if (f.groupNext == f.group.count) {
            f.phase = Phase::Content;
            return;
        }
        const uint64_t i = f.groupNext++;
        Item child = r.child(f.group, i);
        member(f.groupName);
        index(i);
        if (child.kind == Kind::Array) fail("xmlArray");
        elementChild(f, child, f.groupName);
    }

    void advance() {
        if (nm.pending()) {
            stepName();
            return;
        }
        if (valueAfterName) {
            valueAfterName = false;
            scalar(afterName, true);
            return;
        }
        if (!started) {
            Item root = r.root();
            markup = r.format() == kFormatXml;
            if (r.format() == kFormatHtml) throw ConvertError{"htmlTree"};
            if (markup) {
                startMarkup(root);
                started = true;
            } else {
                started = startData(root);
            }
            return;
        }

        if (markup) {
            if (scanningDeclaration)
                scanDeclaration();
            else
                markupNext();
            return;
        }
        if (!top) {
            done = true;
            return;
        }
        here();
        Frame& f = stack[top - 1];
        switch (f.phase) {
        case Phase::Open:
            open(f);
            break;
        case Phase::Attributes:
            scanAttribute(f);
            break;
        case Phase::Namespaces:
            groupedAttributes(f);
            break;
        case Phase::Content:
            if (jsonml())
                jsonmlContent(f);
            else
                dictContent(f);
            break;
        case Phase::Repeat:
            repeat(f);
            break;
        case Phase::Close:
            if (f.openContent) {
                if (f.blockChild) line(top - 1);
                buffer += "</";
                writeName(f.name, 0, ">");
            } else {
                buffer += "/>";
            }
            --top;
            break;
        }
    }

    // A step is an item, a tag or a piece of up to kPiece bytes; work besides it, and a piece's
    // bytes, cost a step more per kWorkPerStep bytes. What a step cost past the steps given is
    // owed, and paid from the next call's before it works
    bool step(uint64_t steps, ChunkSink& out) {
        if (owed >= steps) {
            owed -= steps;
            return false;
        }
        steps -= owed;
        owed = 0;
        while (steps && (!done || piece.active())) {
            if (piece.active())
                writePiece();
            else
                advance();
            if (buffer.size() >= convert::kFlushAt) flush(out);
            const uint64_t cost = 1 + work / kWorkPerStep;
            work = 0;
            if (cost > steps) {
                owed = cost - steps;
                steps = 0;
            } else {
                steps -= cost;
            }
        }
        if (!done || piece.active()) return false;
        flush(out);
        return true;
    }
};

XmlWriteRun::XmlWriteRun(const Reader& r, XmlWriteOptions options)
    : impl_(std::make_unique<Impl>(r, std::move(options))) {}
XmlWriteRun::~XmlWriteRun() = default;
bool XmlWriteRun::step(uint64_t steps, ChunkSink& out) {
    return impl_->step(std::max<uint64_t>(steps, 1), out);
}

} // namespace bineye::record

#include "json_index.h"

#include "scalar_text.h"

#include <algorithm>
#include <cstring>

namespace bineye::record {

namespace {

// JSON5's identifier characters past ASCII (task 127): gen-json5-ident.py's ranges
struct IdentRange {
    uint32_t lo, hi;
};
#include "json5_ident.inc"

template <size_t N>
bool inRanges(const IdentRange (&t)[N], uint32_t cp) {
    size_t lo = 0, hi = N;
    while (lo < hi) {
        size_t mid = (lo + hi) / 2;
        if (cp < t[mid].lo)
            hi = mid;
        else if (cp > t[mid].hi)
            lo = mid + 1;
        else
            return true;
    }
    return false;
}

bool idStartAscii(uint8_t c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '$' || c == '_';
}
bool idPartAscii(uint8_t c) {
    return idStartAscii(c) || (c >= '0' && c <= '9');
}
// ECMAScript 5.1's IdentifierStart and IdentifierPart (7.6), without the escapes
bool idStart(uint32_t cp) {
    return cp < 0x80 ? idStartAscii(static_cast<uint8_t>(cp)) : inRanges(kIdentStart, cp);
}
bool idPart(uint32_t cp) {
    if (cp < 0x80) return idPartAscii(static_cast<uint8_t>(cp));
    return inRanges(kIdentStart, cp) || inRanges(kIdentPart, cp);
}
// JSON5's white space past ASCII (JSON5 1.0 8): NBSP, the BOM, Unicode Zs, LS and PS
bool space5(uint32_t cp) {
    return cp == 0xA0 || cp == 0xFEFF || cp == 0x1680 || (cp >= 0x2000 && cp <= 0x200A) ||
           cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000;
}

std::string cpText(uint32_t cp) {
    static const char* hex = "0123456789ABCDEF";
    std::string s = "U+";
    int digits = cp > 0xFFFF ? (cp > 0xFFFFF ? 6 : 5) : 4;
    for (int k = digits - 1; k >= 0; --k) s += hex[(cp >> (4 * k)) & 15];
    return s;
}

constexpr uint64_t kFnvOffset = 0xcbf29ce484222325ull;
constexpr uint64_t kFnvPrime = 0x100000001b3ull;

uint64_t fnv(std::string_view s) {
    uint64_t h = kFnvOffset;
    for (unsigned char c : s) h = (h ^ c) * kFnvPrime;
    return h;
}

bool isWs(uint8_t c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r';
}
bool isDigit(uint8_t c) {
    return c >= '0' && c <= '9';
}
bool isHex(uint8_t c) {
    return isDigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}
uint32_t hexOf(uint8_t c) {
    if (isDigit(c)) return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10u;
    return c - 'A' + 10u;
}

// How far to read a name for an error's words
constexpr uint64_t kNameRead = 160;
constexpr size_t kNameChars = 40;

} // namespace

JsonIndexer::JsonIndexer(const Rope& input, ChunkSink& out, JsonOptions opt)
    : in_(input), out_(out), opt_(opt), size_(input.size()) {
    buf_.resize(kItemSize * 1024);
    dialect_ = opt.dialect <= kDialectJson5 ? opt.dialect : kDialectJson;
    json5_ = dialect_ == kDialectJson5;
    comments_ = CommentList(opt.maxItems);
}

std::string JsonIndexer::found(uint8_t c) const {
    static const char* hex = "0123456789ABCDEF";
    if (c >= 0x21 && c <= 0x7E) {
        if (c == '`') return "a backtick";
        return std::string("`") + static_cast<char>(c) + "`";
    }
    return std::string("0x") + hex[c >> 4] + hex[c & 15];
}

void JsonIndexer::lineColumn(uint64_t offset, uint64_t& line, uint64_t& column) const {
    uint64_t from = 0;
    line = 1;
    if (offset >= lineStart_) {
        line = line_;
        from = lineStart_;
    } else {
        // An earlier offset (where a string or a container began): count from the start
        uint8_t block[65536];
        uint64_t start = 0;
        for (uint64_t at = 0; at < offset;) {
            size_t n = static_cast<size_t>(std::min<uint64_t>(sizeof block, offset - at));
            in_.read(at, n, block);
            for (size_t i = 0; i < n; ++i) {
                if (block[i] == '\n') {
                    ++line;
                    start = at + i + 1;
                }
            }
            at += n;
        }
        from = start;
    }
    // The column in characters: the bytes that start one
    column = 1;
    uint8_t block[65536];
    for (uint64_t at = from; at < offset;) {
        size_t n = static_cast<size_t>(std::min<uint64_t>(sizeof block, offset - at));
        in_.read(at, n, block);
        for (size_t i = 0; i < n; ++i) {
            if ((block[i] & 0xC0) != 0x80) ++column;
        }
        at += n;
    }
}

void JsonIndexer::fail(const std::string& name,
                       std::vector<std::pair<std::string, std::string>> more, uint64_t at) {
    if (at == UINT64_MAX) at = pos_;
    uint64_t line, column;
    lineColumn(at, line, column);
    ParseError e;
    e.name = name;
    e.values = {{"line", std::to_string(line)},
                {"column", std::to_string(column)},
                {"offset", std::to_string(at)}};
    for (auto& v : more) e.values.push_back(std::move(v));
    throw e;
}

std::string JsonIndexer::nameAt(uint64_t offset, uint64_t length) const {
    uint64_t n = std::min(length, kNameRead);
    std::string raw(static_cast<size_t>(n), '\0');
    in_.read(offset, raw.size(), reinterpret_cast<uint8_t*>(raw.data()));
    // Inside the quotes; a name cut short loses its closing quote. JSON5's (task 127): single
    // quotes too, or none (an identifier)
    std::string_view inner(raw);
    char q = inner.empty() ? 0 : inner.front();
    bool quoted = q == '"' || (json5_ && q == '\'');
    if (quoted) inner.remove_prefix(1);
    if (quoted && n == length && !inner.empty() && inner.back() == q) inner.remove_suffix(1);
    std::string s;
    if (!json5_)
        s = unescape(inner);
    else if (quoted)
        s = json5::stringText("'" + std::string(inner) + "'");
    else
        s = json5::keyText(inner, style::kPlain);
    // At most kNameChars characters
    size_t chars = 0, i = 0;
    for (; i < s.size(); ++i) {
        if ((static_cast<uint8_t>(s[i]) & 0xC0) != 0x80) {
            if (chars == kNameChars) break;
            ++chars;
        }
    }
    if (i < s.size() || n < length) return s.substr(0, i) + "\xE2\x80\xA6";
    return s;
}

#if defined(_MSC_VER)
#define BINEYE_NOINLINE __declspec(noinline)
#else
#define BINEYE_NOINLINE __attribute__((noinline))
#endif

// Past Most values: out of line, as the hot path's other errors are (task 127)
[[noreturn]] BINEYE_NOINLINE static void failItems(uint64_t limit) {
    ParseError e;
    e.name = "limitItems";
    e.values = {{"limit", std::to_string(limit)}};
    e.limit = true;
    throw e;
}

void JsonIndexer::countItem() {
    if (++items_ > opt_.maxItems) failItems(opt_.maxItems);
}

void JsonIndexer::startItem(Kind kind) {
    countItem();
    cur_ = Item{};
    cur_.kind = kind;
    cur_.offset = pos_;
    if (haveName_) {
        cur_.keyDelta = static_cast<uint32_t>(std::min<uint64_t>(pos_ - nameOffset_, UINT32_MAX));
        cur_.keyLength = static_cast<uint32_t>(std::min<uint64_t>(nameLength_, UINT32_MAX));
        cur_.flags = nameFlags_;
        // JSON5's name: an identifier (kPlain), or a string in single or double quotes
        if (json5_) cur_.style = static_cast<uint16_t>(nameStyle_ << style::kKeyShift);
    }
}

std::string JsonIndexer::keyTextOf(const Item& it, const std::string& raw,
                                   bool keepSurrogates) const {
    if (json5_) return json5::keyText(raw, style::key(it.style), keepSurrogates);
    return unescapeQuoted(raw, keepSurrogates);
}

void JsonIndexer::flushRun(size_t from, size_t to) {
    for (size_t i = from; i < to; ++i) {
        encodeItem(pending_[i], buf_.data() + bufLen_);
        bufLen_ += kItemSize;
        if (bufLen_ == buf_.size()) {
            out_.write(buf_.data(), bufLen_);
            bufLen_ = 0;
        }
    }
    written_ += to - from;
}

void JsonIndexer::endScalar(uint64_t endOffset) {
    cur_.length = endOffset - cur_.offset;
    bool member = haveName_;
    uint64_t hash = member ? lastNameHash_ : 0;
    haveName_ = false;
    if (stack_.empty()) {
        root_ = written_;
        haveRoot_ = true;
        pending_.push_back(cur_);
        flushRun(pending_.size() - 1, pending_.size());
        pending_.pop_back();
    } else {
        pending_.push_back(cur_);
        keyHash_.push_back(hash);
    }
    afterValue();
}

void JsonIndexer::afterValue() {
    if (stack_.empty()) {
        st_ = St::Done;
        return;
    }
    ++stack_.back().count;
    st_ = St::After;
}

void JsonIndexer::markDuplicates(size_t from, size_t to) {
    size_t n = to - from;
    if (n < 2) return;
    // Most objects are small, with names of no escape: pairs of hashes, no allocation
    if (n <= 16) {
        bool escapes = false, equal = false;
        for (size_t i = from; i < to && !escapes; ++i) escapes = pending_[i].flags & kKeyEscapes;
        for (size_t i = from; i < to && !escapes && !equal; ++i) {
            for (size_t k = i + 1; k < to; ++k) {
                if (keyHash_[i] == keyHash_[k]) {
                    equal = true;
                    break;
                }
            }
        }
        if (!escapes && !equal) return;
    }
    // A name with an escape is compared by its text: hash that
    std::vector<std::pair<uint64_t, size_t>>& order = order_;
    order.clear();
    order.reserve(n);
    for (size_t i = from; i < to; ++i) {
        const Item& it = pending_[i];
        uint64_t h = keyHash_[i];
        if (it.flags & kKeyEscapes) {
            std::string raw(it.keyLength, '\0');
            in_.read(it.keyOffset(), raw.size(), reinterpret_cast<uint8_t*>(raw.data()));
            h = fnv(keyTextOf(it, raw, true));
        }
        order.emplace_back(h, i);
    }
    std::sort(order.begin(), order.end());
    auto nameOf = [&](size_t i) {
        const Item& it = pending_[i];
        std::string raw(it.keyLength, '\0');
        in_.read(it.keyOffset(), raw.size(), reinterpret_cast<uint8_t*>(raw.data()));
        if (it.flags & kKeyEscapes) return keyTextOf(it, raw, true);
        // JSON5's identifier has no quotes
        if (json5_ && style::key(it.style) == style::kPlain) return raw;
        return raw.substr(1, raw.size() - 2);
    };
    for (size_t a = 0; a < order.size();) {
        size_t b = a + 1;
        while (b < order.size() && order[b].first == order[a].first) ++b;
        if (b - a > 1) {
            // Equal hashes: group by the names themselves; in each name, all but the last are
            // shadowed
            std::vector<std::pair<std::string, size_t>> names;
            for (size_t k = a; k < b; ++k)
                names.emplace_back(nameOf(order[k].second), order[k].second);
            std::sort(names.begin(), names.end());
            for (size_t k = 0; k + 1 < names.size(); ++k) {
                if (names[k].first == names[k + 1].first) {
                    pending_[names[k].second].flags |= kDupShadowed;
                    trailerFlags_ |= 1;
                }
            }
        }
        a = b;
    }
}

void JsonIndexer::closeContainer() {
    Frame f = stack_.back();
    stack_.pop_back();
    size_t from = f.pendingStart, to = pending_.size();
    if (f.kind == Kind::Object) markDuplicates(from, to);
    Item it;
    it.kind = f.kind;
    it.offset = f.offset;
    it.length = pos_ + 1 - f.offset;
    it.count = static_cast<uint32_t>(to - from);
    it.first = to > from ? static_cast<uint32_t>(written_) : 0;
    it.keyDelta = f.keyDelta;
    it.keyLength = f.keyLength;
    it.flags = f.keyFlags;
    it.style = f.keyStyle;
    flushRun(from, to);
    pending_.resize(from);
    keyHash_.resize(from);
    if (stack_.empty()) {
        root_ = written_;
        haveRoot_ = true;
        pending_.push_back(it);
        flushRun(pending_.size() - 1, pending_.size());
        pending_.pop_back();
    } else {
        pending_.push_back(it);
        keyHash_.push_back(f.keyHash);
    }
    afterValue();
}

#if defined(_MSC_VER)
#define BINEYE_COLD __declspec(noinline)
#else
#define BINEYE_COLD __attribute__((noinline))
#endif

// ---- The errors, out of line (task 127): their words' strings and vectors never weigh on the hot
// loop's frame

BINEYE_COLD void JsonIndexer::unexpectedByte(uint8_t c) {
    unexpected(found(c), pos_);
}
BINEYE_COLD void JsonIndexer::failAt(const char* name, uint64_t at) {
    fail(name, {}, at);
}
BINEYE_COLD void JsonIndexer::failByte(const char* name, uint8_t c) {
    fail(name, {{"found", found(c)}});
}
BINEYE_COLD void JsonIndexer::failDigit(const char* after, uint8_t c) {
    fail("numberDigit", {{"after", after}, {"found", found(c)}});
}
BINEYE_COLD void JsonIndexer::failLiteral(uint8_t c) {
    fail("badLiteral", {{"expected", lit_}, {"found", found(c)}});
}
BINEYE_COLD void JsonIndexer::failControl(uint8_t c) {
    fail("controlChar", {{"char", "U+00" + found(c).substr(2)}});
}
BINEYE_COLD void JsonIndexer::failEscape(uint8_t c) {
    fail("badEscape",
         {{"escape",
           c >= 0x21 && c <= 0x7E ? std::string("\\") + static_cast<char>(c) : "\\ " + found(c)}},
         pos_ - 1);
}
BINEYE_COLD void JsonIndexer::failQuote() {
    fail("singleQuoteNotJson", {{"dialect", dialect_ == kDialectJsonc ? "JSONC" : "JSON"}});
}
BINEYE_COLD void JsonIndexer::failDepth() {
    ParseError e;
    e.name = "limitDepth";
    e.values = {{"limit", std::to_string(opt_.maxDepth)}};
    e.limit = true;
    throw e;
}

template <uint8_t D>
void JsonIndexer::beginValueT(uint8_t c) {
    constexpr bool j5 = D == kDialectJson5;
    switch (c) {
    case '{':
    case '[': {
        Kind k = c == '{' ? Kind::Object : Kind::Array;
        if (stack_.size() >= opt_.maxDepth) failDepth();
        startItem(k);
        Frame f{k, pos_, pending_.size()};
        f.keyDelta = cur_.keyDelta;
        f.keyLength = cur_.keyLength;
        f.keyFlags = cur_.flags;
        f.keyStyle = cur_.style;
        f.keyHash = haveName_ ? lastNameHash_ : 0;
        haveName_ = false;
        stack_.push_back(f);
        maxDepth_ = std::max<uint32_t>(maxDepth_, static_cast<uint32_t>(stack_.size()));
        st_ = k == Kind::Object ? St::ObjFirst : St::ArrFirst;
        return;
    }
    case '\'':
        // JSON5's single-quoted string; JSON's and JSONC's error names it (task 127)
        if (!j5) failQuote();
        [[fallthrough]];
    case '"':
        startItem(Kind::String);
        inName_ = false;
        strStart_ = pos_;
        strFlags_ = 0;
        highPending_ = false;
        strQuote_ = c;
        st_ = St::Str;
        return;
    case 't':
    case 'f':
    case 'n':
        startItem(c == 't' ? Kind::True : c == 'f' ? Kind::False : Kind::Null);
        lit_ = c == 't' ? "true" : c == 'f' ? "false" : "null";
        litAt_ = 1;
        st_ = St::Lit;
        return;
    default:
        // JSON5's numbers (task 127) may start with `+` or `.`
        if (c == '-' || isDigit(c) || (j5 && (c == '+' || c == '.'))) {
            startItem(Kind::Number);
            numInteger_ = c != '.';
            numSt_ = c == '-' || c == '+' ? NumSt::Sign
                     : c == '0'           ? NumSt::Zero
                     : c == '.'           ? NumSt::Dot
                                          : NumSt::Int;
            st_ = St::Num;
            return;
        }
        // JSON5's Infinity and NaN: numbers JSON can't hold
        if (j5 && (c == 'I' || c == 'N')) {
            startItem(Kind::Number);
            lit_ = c == 'I' ? "Infinity" : "NaN";
            litAt_ = 1;
            st_ = St::Lit;
            return;
        }
        unexpectedByte(c);
    }
}

// ---- The dialects (task 127) ----------------------------------------------------------------

// What a dialect takes where white space may be: a comment (JSONC, JSON5) and JSON5's own white
// space. True: c is taken; false: it's the token it is. Strict JSON's `/` names the dialects
bool JsonIndexer::extraSpace(uint8_t c) {
    if (c == '/') {
        if (dialect_ == kDialectJson) fail("commentNotJson");
        comFrom_ = st_;
        comStart_ = pos_;
        st_ = St::Slash;
        return true;
    }
    if (!json5_) return false;
    if (c == 0x0B || c == 0x0C) return true; // VT, FF
    if (c >= 0x80) {
        beginCp(c); // white space, or a name's first character: decided when it's whole
        return true;
    }
    return false;
}

// A member's name at c: in quotes (double, or JSON5's single), or JSON5's identifier
void JsonIndexer::startName(uint8_t c) {
    inName_ = true;
    strStart_ = pos_;
    strFlags_ = 0;
    highPending_ = false;
    nameHash_ = kFnvOffset;
    if (c == '"' || c == '\'') {
        strQuote_ = c;
        st_ = St::Str;
        return;
    }
    if (c == '\\') {
        strFlags_ |= kValueEscapes;
        identFirst_ = true;
        st_ = St::IdentEsc;
        return;
    }
    hashName(c);
    st_ = St::Ident;
}

void JsonIndexer::endIdent(uint64_t endOffset) {
    nameOffset_ = strStart_;
    nameLength_ = endOffset - strStart_;
    nameFlags_ = static_cast<uint8_t>((strFlags_ & kValueEscapes) ? kKeyEscapes : 0);
    nameStyle_ = style::kPlain;
    lastNameHash_ = nameHash_;
    haveName_ = true;
    stack_.back().nameOffset = nameOffset_;
    stack_.back().nameLength = nameLength_;
    inName_ = false;
    st_ = St::Colon;
}

void JsonIndexer::endComment(uint64_t endOffset, uint8_t kind) {
    comments_.add(comStart_, endOffset - comStart_, kind);
    st_ = comFrom_;
}

// A multi-byte character outside a string, checked as UTF-8 (strings have their own, StrUtf8)
void JsonIndexer::beginCp(uint8_t c) {
    cpFrom_ = st_;
    cpStart_ = pos_;
    cpBytes_[0] = c;
    cpLen_ = 1;
    utf8Lo_ = 0x80;
    utf8Hi_ = 0xBF;
    if (c >= 0xC2 && c <= 0xDF) {
        cpLeft_ = 1;
        cpValue_ = c & 0x1Fu;
    } else if (c >= 0xE0 && c <= 0xEF) {
        cpLeft_ = 2;
        cpValue_ = c & 0x0Fu;
        if (c == 0xE0) utf8Lo_ = 0xA0;
        if (c == 0xED) utf8Hi_ = 0x9F;
    } else if (c >= 0xF0 && c <= 0xF4) {
        cpLeft_ = 3;
        cpValue_ = c & 0x07u;
        if (c == 0xF0) utf8Lo_ = 0x90;
        if (c == 0xF4) utf8Hi_ = 0x8F;
    } else {
        fail("badUtf8");
    }
    st_ = St::Cp;
}

// The character Cp read, back where it began
void JsonIndexer::onCodePoint() {
    St from = cpFrom_;
    uint32_t cp = cpValue_;
    switch (from) {
    case St::LineCom:
        st_ = St::LineCom;
        // JSON5's line terminators end a line comment too
        if (json5_ && (cp == 0x2028 || cp == 0x2029)) endComment(cpStart_, kCommentLine);
        return;
    case St::BlockCom:
        st_ = St::BlockCom;
        star_ = false;
        return;
    case St::Ident:
        if (idPart(cp)) {
            for (int k = 0; k < cpLen_; ++k) hashName(cpBytes_[k]);
            st_ = St::Ident;
            return;
        }
        // The name ends before it, which is read after the name
        st_ = St::Ident;
        endIdent(cpStart_);
        from = St::Colon;
        break;
    default:
        break;
    }
    st_ = from;
    if (space5(cp)) return;
    if ((from == St::ObjFirst || from == St::ObjName) && idStart(cp)) {
        startName('a');
        strStart_ = cpStart_;
        nameHash_ = kFnvOffset;
        for (int k = 0; k < cpLen_; ++k) hashName(cpBytes_[k]);
        return;
    }
    unexpected(cpText(cp), cpStart_);
}

// The error of the state st_ for what was found at `at`
void JsonIndexer::unexpected(const std::string& f, uint64_t at) {
    switch (st_) {
    case St::ObjFirst:
        fail("expectedNameOrEnd", {{"found", f}}, at);
    case St::ObjName:
        fail("expectedName", {{"found", f}}, at);
    case St::Colon: {
        const Frame& fr = stack_.back();
        fail("expectedColon", {{"name", nameAt(fr.nameOffset, fr.nameLength)}, {"found", f}}, at);
    }
    case St::After: {
        const Frame& fr = stack_.back();
        if (fr.kind == Kind::Object) {
            fail("expectedMemberEnd",
                 {{"name", nameAt(fr.nameOffset, fr.nameLength)}, {"found", f}}, at);
        }
        fail("expectedItemEnd", {{"index", std::to_string(fr.count - 1)}, {"found", f}}, at);
    }
    case St::Done:
        fail("trailingData", {{"found", f}}, at);
    default:
        fail("expectedValue", {{"found", f}}, at);
    }
}

void JsonIndexer::endString() {
    if (highPending_) {
        strFlags_ |= kLoneSurrogate;
        highPending_ = false;
    }
    // JSON5's strings are styled by their quotes (task 127)
    uint16_t quoted = !json5_ ? 0 : strQuote_ == '\'' ? style::kSingle : style::kDouble;
    if (inName_) {
        nameOffset_ = strStart_;
        nameLength_ = pos_ + 1 - strStart_;
        nameStyle_ = quoted;
        nameFlags_ = static_cast<uint8_t>(((strFlags_ & kValueEscapes) ? kKeyEscapes : 0) |
                                          ((strFlags_ & kLoneSurrogate) ? kKeyLoneSurrogate : 0));
        lastNameHash_ = nameHash_;
        haveName_ = true;
        stack_.back().nameOffset = nameOffset_;
        stack_.back().nameLength = nameLength_;
        inName_ = false;
        st_ = St::Colon;
        return;
    }
    cur_.flags |= strFlags_;
    cur_.style |= quoted;
    endScalar(pos_ + 1);
}

void JsonIndexer::endNumber() {
    if (numInteger_) cur_.flags |= kInteger;
    endScalar(pos_);
}

// What strict JSON has where a dialect takes more white space: a `/` names the dialects
template <uint8_t D>
bool JsonIndexer::extra(uint8_t c) {
    if constexpr (D == kDialectJson) {
        if (c == '/') failAt("commentNotJson", pos_);
        return false;
    } else {
        return extraSpace(c);
    }
}

// The state machine as it was (RFC 8259's), compiled for each dialect (task 127): what the
// dialects add is in the cold functions below (extraSpace, nameOther, escapeOther, utf8Escaped,
// consumeOther), out of line, so strict JSON's hot loop stays as small and as fast as it was
template <uint8_t D>
void JsonIndexer::consumeT(uint8_t c) {
    constexpr bool j5 = D == kDialectJson5;
    switch (st_) {
    case St::Start:
    case St::Value:
        if (isWs(c)) break;
        if (extra<D>(c)) break;
        // A value is due after `,` in an array: a `]` there follows a trailing comma
        if (c == ']' && !stack_.empty() && stack_.back().kind == Kind::Array) {
            trailingComma(c);
            break;
        }
        beginValueT<D>(c);
        break;
    case St::ArrFirst:
        if (isWs(c)) break;
        if (extra<D>(c)) break;
        if (c == ']') {
            closeContainer();
            break;
        }
        beginValueT<D>(c);
        break;
    case St::ObjFirst:
    case St::ObjName:
        if (isWs(c)) break;
        if (extra<D>(c)) break;
        if (c == '}' && st_ == St::ObjFirst) {
            closeContainer();
            break;
        }
        if (c != '"') {
            nameOther(c); // a trailing comma, JSON5's names, or the error
            break;
        }
        inName_ = true;
        strStart_ = pos_;
        strFlags_ = 0;
        highPending_ = false;
        nameHash_ = kFnvOffset;
        strQuote_ = '"';
        st_ = St::Str;
        break;
    case St::Colon:
        if (isWs(c)) break;
        if (extra<D>(c)) break;
        if (c != ':') unexpectedByte(c);
        st_ = St::Value;
        break;
    case St::After: {
        if (isWs(c)) break;
        if (extra<D>(c)) break;
        Frame& f = stack_.back();
        if (f.kind == Kind::Object) {
            if (c == ',')
                st_ = St::ObjName;
            else if (c == '}')
                closeContainer();
            else
                unexpectedByte(c);
        } else {
            if (c == ',')
                st_ = St::Value;
            else if (c == ']')
                closeContainer();
            else
                unexpectedByte(c);
        }
        break;
    }
    case St::Done:
        if (isWs(c)) break;
        if (extra<D>(c)) break;
        unexpectedByte(c);
    case St::Str:
        if (c == (j5 ? strQuote_ : '"')) {
            endString();
            break;
        }
        if (c == '\\') {
            st_ = St::StrEsc;
            break;
        }
        if (highPending_) {
            strFlags_ |= kLoneSurrogate;
            highPending_ = false;
        }
        // JSON5's strings may hold a control character as it is, but a line break
        if (c < 0x20 && (!j5 || c == '\n' || c == '\r')) failControl(c);
        if (inName_) nameHash_ = (nameHash_ ^ c) * kFnvPrime;
        if (c >= 0x80) {
            utf8Start_ = pos_;
            utf8Lo_ = 0x80;
            utf8Hi_ = 0xBF;
            if (c >= 0xC2 && c <= 0xDF)
                utf8Left_ = 1;
            else if (c >= 0xE0 && c <= 0xEF) {
                utf8Left_ = 2;
                if (c == 0xE0) utf8Lo_ = 0xA0;
                if (c == 0xED) utf8Hi_ = 0x9F;
            } else if (c >= 0xF0 && c <= 0xF4) {
                utf8Left_ = 3;
                if (c == 0xF0) utf8Lo_ = 0x90;
                if (c == 0xF4) utf8Hi_ = 0x8F;
            } else {
                failAt("badUtf8", pos_);
            }
            if (j5 && escCp_) utf8Cp_ = c & (c >= 0xF0 ? 0x07u : c >= 0xE0 ? 0x0Fu : 0x1Fu);
            st_ = St::StrUtf8;
        }
        break;
    case St::StrUtf8:
        if (c < utf8Lo_ || c > utf8Hi_) failAt("badUtf8", utf8Start_);
        if (inName_) nameHash_ = (nameHash_ ^ c) * kFnvPrime;
        utf8Lo_ = 0x80;
        utf8Hi_ = 0xBF;
        if (j5 && escCp_) utf8Cp_ = (utf8Cp_ << 6) | (c & 0x3Fu);
        if (--utf8Left_ == 0) {
            st_ = St::Str;
            if (j5 && escCp_) utf8Escaped();
        }
        break;
    case St::StrEsc:
        strFlags_ |= kValueEscapes;
        if (c == 'u') {
            hexLeft_ = 4;
            hexValue_ = 0;
            hexX_ = false;
            st_ = St::StrHex;
            break;
        }
        if constexpr (j5) {
            // A line continuation keeps a pending high surrogate: before its check
            if (c == '\n' || c == '\r' || c >= 0x80) {
                escapeOther(c);
                break;
            }
        }
        if (highPending_) {
            strFlags_ |= kLoneSurrogate;
            highPending_ = false;
        }
        if (c == '"' || c == '\\' || c == '/' || c == 'b' || c == 'f' || c == 'n' || c == 'r' ||
            c == 't') {
            st_ = St::Str;
            break;
        }
        if constexpr (j5) {
            escapeOther(c);
            break;
        } else {
            failEscape(c);
        }
    case St::StrHex:
        if (!isHex(c)) failByte(hexX_ ? "badHexEscape" : "badUnicodeEscape", c);
        hexValue_ = (hexValue_ << 4) | hexOf(c);
        if (--hexLeft_ == 0) {
            uint32_t cp = hexValue_;
            if (j5 && hexX_) {
                // \xHH: never a surrogate
            } else if (cp >= 0xD800 && cp <= 0xDBFF) {
                if (highPending_) strFlags_ |= kLoneSurrogate;
                highPending_ = true;
            } else if (cp >= 0xDC00 && cp <= 0xDFFF) {
                if (!highPending_) strFlags_ |= kLoneSurrogate;
                highPending_ = false;
            } else if (highPending_) {
                strFlags_ |= kLoneSurrogate;
                highPending_ = false;
            }
            st_ = St::Str;
        }
        break;
    case St::Num:
        switch (numSt_) {
        case NumSt::Sign:
            if (c == '0')
                numSt_ = NumSt::Zero;
            else if (isDigit(c))
                numSt_ = NumSt::Int;
            else
                numberOther(c);
            return;
        case NumSt::Zero:
            if (j5 && (c == 'x' || c == 'X')) {
                numSt_ = NumSt::HexFirst;
                return;
            }
            if (isDigit(c)) failAt("numberLeadingZero", cur_.offset);
            [[fallthrough]];
        case NumSt::Int:
            if (isDigit(c)) return;
            if (c == '.') {
                // JSON5's `5.` may have no digit after its dot: its JSON is `5`
                if (j5) {
                    numSt_ = NumSt::DotOpt;
                } else {
                    numSt_ = NumSt::Dot;
                    numInteger_ = false;
                }
                return;
            }
            if (c == 'e' || c == 'E') {
                numSt_ = NumSt::Exp;
                numInteger_ = false;
                return;
            }
            break;
        case NumSt::Dot:
            if (isDigit(c))
                numSt_ = NumSt::Frac;
            else
                failDigit(".", c);
            return;
        case NumSt::Frac:
            if (isDigit(c)) return;
            if (c == 'e' || c == 'E') {
                numSt_ = NumSt::Exp;
                return;
            }
            break;
        case NumSt::Exp:
            if (c == '+' || c == '-') {
                numSt_ = NumSt::ExpSign;
                return;
            }
            [[fallthrough]];
        case NumSt::ExpSign:
            if (isDigit(c))
                numSt_ = NumSt::ExpDigits;
            else
                failDigit("e", c);
            return;
        case NumSt::ExpDigits:
            if (isDigit(c)) return;
            break;
        default:
            // JSON5's: DotOpt, HexFirst, Hex
            if (numberOther(c)) return;
            break;
        }
        // The number ended before this byte, which is read again after it
        endNumber();
        consumeT<D>(c);
        return;
    case St::Lit:
        if (c != static_cast<uint8_t>(lit_[litAt_])) failLiteral(c);
        if (lit_[++litAt_] == 0) {
            // JSON5's Infinity and NaN: numbers JSON can't hold
            if (j5 && cur_.kind == Kind::Number) cur_.style |= style::kNonFinite;
            endScalar(pos_ + 1);
        }
        break;
    default:
        // The dialects' own states: comments, a character outside a string, JSON5's names
        consumeOther(c);
        break;
    }
}

// ---- What the dialects add to the state machine (task 127): out of line --------------------

// The state machine for the dialect (the cold paths' way back in)
void JsonIndexer::consume(uint8_t c) {
    switch (dialect_) {
    case kDialectJsonc:
        consumeT<kDialectJsonc>(c);
        return;
    case kDialectJson5:
        consumeT<kDialectJson5>(c);
        return;
    default:
        consumeT<kDialectJson>(c);
    }
}

// A `]` or `}` after a comma: JSONC's and JSON5's trailing comma; strict JSON's names them
BINEYE_COLD void JsonIndexer::trailingComma(uint8_t c) {
    if (dialect_ == kDialectJson) fail("trailingCommaNotJson", {{"found", found(c)}});
    closeContainer();
}

// In an object, where a name is due, anything but `"`: a trailing comma's `}`, JSON5's names
// (single quotes, identifiers), or the error, which names JSON5 for what it would read
BINEYE_COLD void JsonIndexer::nameOther(uint8_t c) {
    if (c == '}') {
        trailingComma(c);
        return;
    }
    if (json5_ && (c == '\'' || c == '\\' || idStartAscii(c))) {
        startName(c);
        return;
    }
    const char* dialect = dialect_ == kDialectJsonc ? "JSONC" : "JSON";
    if (c == '\'') fail("singleQuoteNotJson", {{"dialect", dialect}});
    if (idStartAscii(c)) fail("unquotedNameNotJson", {{"dialect", dialect}});
    fail(st_ == St::ObjFirst ? "expectedNameOrEnd" : "expectedName", {{"found", found(c)}});
}

// JSON5's escapes past JSON's (5.1): a line continuation (LF, CR, CR LF; an escaped U+2028 or
// U+2029, which utf8Escaped tells), \xHH, \0, and any other character but a digit itself. A
// continuation adds no character, so a pending high surrogate still pairs after it
BINEYE_COLD void JsonIndexer::escapeOther(uint8_t c) {
    if (c == '\n') {
        st_ = St::Str;
        return;
    }
    if (c == '\r') {
        st_ = St::StrCR;
        return;
    }
    if (c >= 0x80) {
        // A multi-byte character, checked as the string's are
        escCp_ = true;
        escHigh_ = highPending_;
        highPending_ = false;
        st_ = St::Str;
        consume(c);
        return;
    }
    if (c == 'x') {
        hexLeft_ = 2;
        hexValue_ = 0;
        hexX_ = true;
        st_ = St::StrHex;
    } else if (c == '0') {
        st_ = St::StrZero;
    } else if (!isDigit(c)) {
        st_ = St::Str;
    } else {
        fail("badEscapeJson5", {{"escape", std::string("\\") + static_cast<char>(c)}}, pos_ - 1);
    }
}

// An escaped multi-byte character's end: U+2028 and U+2029 continue the line; any other breaks a
// pending pair
BINEYE_COLD void JsonIndexer::utf8Escaped() {
    escCp_ = false;
    if (utf8Cp_ == 0x2028 || utf8Cp_ == 0x2029)
        highPending_ = escHigh_;
    else if (escHigh_)
        strFlags_ |= kLoneSurrogate;
}

// JSON5's numbers past JSON's: `.`, Infinity or NaN after a sign, `5.`, hex. True: c is taken;
// false: the number ended before it. Strict JSON's sign before anything but a digit is the error
BINEYE_COLD bool JsonIndexer::numberOther(uint8_t c) {
    switch (numSt_) {
    case NumSt::Sign:
        if (json5_ && c == '.') {
            numSt_ = NumSt::Dot;
            numInteger_ = false;
        } else if (json5_ && (c == 'I' || c == 'N')) {
            lit_ = c == 'I' ? "Infinity" : "NaN";
            litAt_ = 1;
            st_ = St::Lit;
        } else {
            uint8_t sign = '-';
            in_.read(cur_.offset, 1, &sign);
            fail("numberDigit",
                 {{"after", std::string(1, static_cast<char>(sign))}, {"found", found(c)}});
        }
        return true;
    case NumSt::DotOpt:
        if (isDigit(c)) {
            numSt_ = NumSt::Frac;
            numInteger_ = false;
            return true;
        }
        if (c == 'e' || c == 'E') {
            numSt_ = NumSt::Exp;
            numInteger_ = false;
            return true;
        }
        return false;
    case NumSt::HexFirst:
        if (!isHex(c)) fail("numberDigit", {{"after", "0x"}, {"found", found(c)}});
        numSt_ = NumSt::Hex;
        return true;
    case NumSt::Hex:
        return isHex(c);
    default:
        return false;
    }
}

// The dialects' own states
BINEYE_COLD void JsonIndexer::consumeOther(uint8_t c) {
    switch (st_) {
    case St::StrZero:
        // \0 is NUL; \0 and a digit would be an octal escape, which JSON5 hasn't
        if (isDigit(c)) {
            fail("badEscapeJson5", {{"escape", std::string("\\0") + static_cast<char>(c)}},
                 pos_ - 2);
        }
        st_ = St::Str;
        consume(c);
        return;
    case St::StrCR:
        st_ = St::Str;
        if (c == '\n') return; // CR LF: one line continuation
        consume(c);
        return;
    case St::Slash:
        if (c == '/') {
            st_ = St::LineCom;
        } else if (c == '*') {
            st_ = St::BlockCom;
            star_ = false;
        } else {
            fail("commentStart", {{"found", found(c)}}, comStart_);
        }
        return;
    case St::LineCom:
        // To the line's end (the break is white space where the comment was)
        if (c == '\n' || c == '\r') {
            endComment(pos_, kCommentLine);
        } else if (c >= 0x80) {
            beginCp(c);
        }
        return;
    case St::BlockCom:
        if (c == '/' && star_) {
            endComment(pos_ + 1, kCommentBlock);
            return;
        }
        star_ = c == '*';
        if (c >= 0x80) beginCp(c);
        return;
    case St::Cp:
        if (c < utf8Lo_ || c > utf8Hi_) fail("badUtf8", {}, cpStart_);
        utf8Lo_ = 0x80;
        utf8Hi_ = 0xBF;
        cpValue_ = (cpValue_ << 6) | (c & 0x3Fu);
        cpBytes_[cpLen_++] = c;
        if (--cpLeft_ == 0) onCodePoint();
        return;
    case St::Ident:
        if (idPartAscii(c)) {
            hashName(c);
            return;
        }
        if (c == '\\') {
            strFlags_ |= kValueEscapes;
            identFirst_ = false;
            st_ = St::IdentEsc;
            return;
        }
        if (c >= 0x80) {
            beginCp(c);
            return;
        }
        // The name ended before this byte, which is read again after it
        endIdent(pos_);
        consume(c);
        return;
    case St::IdentEsc:
        if (c != 'u') fail("badIdentifier", {{"found", found(c)}}, pos_ - 1);
        hexLeft_ = 4;
        hexValue_ = 0;
        st_ = St::IdentHex;
        return;
    case St::IdentHex:
        if (!isHex(c)) fail("badUnicodeEscape", {{"found", found(c)}});
        hexValue_ = (hexValue_ << 4) | hexOf(c);
        if (--hexLeft_ == 0) {
            // The escape must be of a character a name may have there
            if (!(identFirst_ ? idStart(hexValue_) : idPart(hexValue_))) {
                fail("badIdentifier", {{"found", "\\u" + cpText(hexValue_).substr(2)}}, pos_ - 5);
            }
            st_ = St::Ident;
        }
        return;
    default:
        return;
    }
}

bool JsonIndexer::step(uint64_t bytes) {
    if (st_ == St::Start) {
        uint8_t head[4] = {1, 1, 1, 1};
        size_t n = in_.read(0, std::min<uint64_t>(4, size_), head);
        // At the start always: no position in the words
        auto refuse = [](const char* name, const char* enc) {
            ParseError e;
            e.name = name;
            e.values = {{"encoding", enc}};
            throw e;
        };
        auto bom = [&](const char* enc) { refuse("notUtf8Bom", enc); };
        auto zeros = [&](const char* enc) { refuse("notUtf8Zeros", enc); };
        if (n >= 4 && head[0] == 0xFF && head[1] == 0xFE && head[2] == 0 && head[3] == 0)
            bom("UTF-32 LE");
        if (n >= 4 && head[0] == 0 && head[1] == 0 && head[2] == 0xFE && head[3] == 0xFF)
            bom("UTF-32 BE");
        if (n >= 2 && head[0] == 0xFF && head[1] == 0xFE) bom("UTF-16 LE");
        if (n >= 2 && head[0] == 0xFE && head[1] == 0xFF) bom("UTF-16 BE");
        // RFC 4627 3: the zero bytes of the first two characters, which ASCII JSON always has
        if (n >= 4 && head[0] == 0 && head[1] == 0 && head[2] == 0 && head[3] != 0)
            zeros("UTF-32 BE");
        if (n >= 4 && head[0] != 0 && head[1] == 0 && head[2] == 0 && head[3] == 0)
            zeros("UTF-32 LE");
        if (n >= 2 && head[0] == 0 && head[1] != 0) zeros("UTF-16 BE");
        if (n >= 2 && head[0] != 0 && head[1] == 0) zeros("UTF-16 LE");
        if (n >= 3 && head[0] == 0xEF && head[1] == 0xBB && head[2] == 0xBF) {
            pos_ = 3;
            lineStart_ = 3;
        }
        st_ = St::Value;
    }
    switch (dialect_) {
    case kDialectJsonc:
        return stepT<kDialectJsonc>(bytes);
    case kDialectJson5:
        return stepT<kDialectJson5>(bytes);
    default:
        return stepT<kDialectJson>(bytes);
    }
}

template <uint8_t D>
bool JsonIndexer::stepT(uint64_t bytes) {
    uint64_t stop = bytes >= size_ - pos_ ? size_ : pos_ + bytes;
    while (pos_ < stop) {
        SpanPin span(in_, pos_);
        const uint8_t* d = span.data() + (pos_ - span.start());
        size_t n = static_cast<size_t>(std::min<uint64_t>(span.start() + span.size(), stop) - pos_);
        size_t i = 0;
        while (i < n) {
            // The common runs, read without the state machine: a string's plain characters, and
            // whitespace between tokens
            if (st_ == St::Str && !highPending_) {
                size_t j = i;
                const uint8_t q = D == kDialectJson5 ? strQuote_ : '"'; // JSON5's may be '
                if (inName_) {
                    while (j < n && d[j] >= 0x20 && d[j] < 0x80 && d[j] != q && d[j] != '\\') {
                        nameHash_ = (nameHash_ ^ d[j]) * kFnvPrime;
                        ++j;
                    }
                } else {
                    while (j < n && d[j] >= 0x20 && d[j] < 0x80 && d[j] != q && d[j] != '\\') ++j;
                }
                pos_ += j - i;
                i = j;
                if (i == n) break;
            } else if (st_ == St::Num) {
                if (numSt_ == NumSt::Int || numSt_ == NumSt::Frac || numSt_ == NumSt::ExpDigits) {
                    size_t j = i;
                    while (j < n && isDigit(d[j])) ++j;
                    pos_ += j - i;
                    i = j;
                    if (i == n) break;
                }
            } else if (st_ == St::After || st_ == St::Value || st_ == St::ObjName ||
                       st_ == St::Colon || st_ == St::ArrFirst || st_ == St::ObjFirst ||
                       st_ == St::Done) {
                size_t j = i;
                while (j < n && isWs(d[j])) {
                    if (d[j] == '\n') {
                        ++line_;
                        lineStart_ = pos_ + (j - i) + 1;
                    }
                    ++j;
                }
                pos_ += j - i;
                i = j;
                if (i == n) break;
            } else if (D != kDialectJson && st_ == St::LineCom) {
                // A comment's plain characters (task 127)
                size_t j = i;
                while (j < n && d[j] != '\n' && d[j] != '\r' && d[j] < 0x80) ++j;
                pos_ += j - i;
                i = j;
                if (i == n) break;
            } else if (D != kDialectJson && st_ == St::BlockCom) {
                size_t j = i;
                while (j < n && d[j] != '*' && d[j] != '/' && d[j] < 0x80) {
                    if (d[j] == '\n') {
                        ++line_;
                        lineStart_ = pos_ + (j - i) + 1;
                    }
                    ++j;
                }
                if (j > i) star_ = false;
                pos_ += j - i;
                i = j;
                if (i == n) break;
            }
            uint8_t c = d[i];
            consumeT<D>(c);
            // A line break consume took is whitespace (anywhere else it's an error)
            if (c == '\n') {
                ++line_;
                lineStart_ = pos_ + 1;
            }
            ++pos_;
            ++i;
        }
    }
    return pos_ >= size_;
}

void JsonIndexer::failEnd() {
    const Frame& f = stack_.back();
    fail(f.kind == Kind::Object ? "unclosedObject" : "unclosedArray", {}, f.offset);
}

void JsonIndexer::finish() {
    if (st_ == St::Start) step(0);
    // A line comment ends with the input (task 127)
    if (st_ == St::LineCom) endComment(pos_, kCommentLine);
    switch (st_) {
    case St::Num:
        if (numSt_ == NumSt::Zero || numSt_ == NumSt::Int || numSt_ == NumSt::Frac ||
            numSt_ == NumSt::ExpDigits || numSt_ == NumSt::DotOpt || numSt_ == NumSt::Hex) {
            endNumber();
        } else {
            fail("numberEnd", {}, cur_.offset);
        }
        break;
    case St::Str:
    case St::StrEsc:
    case St::StrHex:
    case St::StrUtf8:
    case St::StrZero:
    case St::StrCR:
        fail("unterminatedString", {}, strStart_);
    case St::Lit:
        if (!stack_.empty()) failEnd();
        fail("literalEnd", {{"expected", lit_}}, cur_.offset);
    case St::Slash:
        fail("commentStart", {{"found", "the end of the input"}}, comStart_);
    case St::BlockCom:
        fail("unclosedComment", {}, comStart_);
    case St::Cp:
        fail("badUtf8", {}, cpStart_);
    default:
        break;
    }
    if (!stack_.empty()) failEnd();
    if (!haveRoot_) {
        ParseError e;
        e.name = "empty";
        throw e;
    }
    if (bufLen_) {
        out_.write(buf_.data(), bufLen_);
        bufLen_ = 0;
    }
    // The comment table, after the items (task 127)
    comments_.writeTable(out_);
    Trailer t;
    t.itemCount = written_;
    t.root = root_;
    t.itemsOffset = size_;
    t.maxDepth = maxDepth_;
    t.flags = trailerFlags_;
    t.dialect = dialect_;
    t.comments = comments_.size();
    uint8_t tr[kTrailerSize];
    encodeTrailer(t, tr);
    out_.write(tr, sizeof tr);
}

} // namespace bineye::record

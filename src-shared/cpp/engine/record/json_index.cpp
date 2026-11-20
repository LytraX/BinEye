#include "json_index.h"

#include <algorithm>
#include <cstring>

namespace bm::record {

namespace {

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
    // Inside the quotes; a name cut short loses its closing quote
    std::string_view inner(raw);
    if (!inner.empty() && inner.front() == '"') inner.remove_prefix(1);
    if (n == length && !inner.empty() && inner.back() == '"') inner.remove_suffix(1);
    std::string s = unescape(inner);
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

void JsonIndexer::countItem() {
    if (++items_ > opt_.maxItems) {
        ParseError e;
        e.name = "limitItems";
        e.values = {{"limit", std::to_string(opt_.maxItems)}};
        e.limit = true;
        throw e;
    }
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
    }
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
            h = fnv(unescapeQuoted(raw, true));
        }
        order.emplace_back(h, i);
    }
    std::sort(order.begin(), order.end());
    auto nameOf = [&](size_t i) {
        const Item& it = pending_[i];
        std::string raw(it.keyLength, '\0');
        in_.read(it.keyOffset(), raw.size(), reinterpret_cast<uint8_t*>(raw.data()));
        return (it.flags & kKeyEscapes) ? unescapeQuoted(raw, true) : raw.substr(1, raw.size() - 2);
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

void JsonIndexer::beginValue(uint8_t c) {
    switch (c) {
    case '{':
    case '[': {
        Kind k = c == '{' ? Kind::Object : Kind::Array;
        if (stack_.size() >= opt_.maxDepth) {
            ParseError e;
            e.name = "limitDepth";
            e.values = {{"limit", std::to_string(opt_.maxDepth)}};
            e.limit = true;
            throw e;
        }
        startItem(k);
        Frame f{k, pos_, pending_.size()};
        f.keyDelta = cur_.keyDelta;
        f.keyLength = cur_.keyLength;
        f.keyFlags = cur_.flags;
        f.keyHash = haveName_ ? lastNameHash_ : 0;
        haveName_ = false;
        stack_.push_back(f);
        maxDepth_ = std::max<uint32_t>(maxDepth_, static_cast<uint32_t>(stack_.size()));
        st_ = k == Kind::Object ? St::ObjFirst : St::ArrFirst;
        return;
    }
    case '"':
        startItem(Kind::String);
        inName_ = false;
        strStart_ = pos_;
        strFlags_ = 0;
        highPending_ = false;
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
        if (c == '-' || isDigit(c)) {
            startItem(Kind::Number);
            numInteger_ = true;
            numSt_ = c == '-' ? NumSt::Sign : c == '0' ? NumSt::Zero : NumSt::Int;
            st_ = St::Num;
            return;
        }
        fail("expectedValue", {{"found", found(c)}});
    }
}

void JsonIndexer::endString() {
    if (highPending_) {
        strFlags_ |= kLoneSurrogate;
        highPending_ = false;
    }
    if (inName_) {
        nameOffset_ = strStart_;
        nameLength_ = pos_ + 1 - strStart_;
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
    endScalar(pos_ + 1);
}

void JsonIndexer::endNumber() {
    if (numInteger_) cur_.flags |= kInteger;
    endScalar(pos_);
}

void JsonIndexer::consume(uint8_t c) {
    switch (st_) {
    case St::Start:
    case St::Value:
        if (isWs(c)) break;
        beginValue(c);
        break;
    case St::ArrFirst:
        if (isWs(c)) break;
        if (c == ']') {
            closeContainer();
            break;
        }
        beginValue(c);
        break;
    case St::ObjFirst:
    case St::ObjName:
        if (isWs(c)) break;
        if (c == '}' && st_ == St::ObjFirst) {
            closeContainer();
            break;
        }
        if (c != '"') {
            fail(st_ == St::ObjFirst ? "expectedNameOrEnd" : "expectedName", {{"found", found(c)}});
        }
        inName_ = true;
        strStart_ = pos_;
        strFlags_ = 0;
        highPending_ = false;
        nameHash_ = kFnvOffset;
        st_ = St::Str;
        break;
    case St::Colon:
        if (isWs(c)) break;
        if (c != ':') {
            const Frame& f = stack_.back();
            fail("expectedColon",
                 {{"name", nameAt(f.nameOffset, f.nameLength)}, {"found", found(c)}});
        }
        st_ = St::Value;
        break;
    case St::After: {
        if (isWs(c)) break;
        Frame& f = stack_.back();
        if (f.kind == Kind::Object) {
            if (c == ',')
                st_ = St::ObjName;
            else if (c == '}')
                closeContainer();
            else
                fail("expectedMemberEnd",
                     {{"name", nameAt(f.nameOffset, f.nameLength)}, {"found", found(c)}});
        } else {
            if (c == ',')
                st_ = St::Value;
            else if (c == ']')
                closeContainer();
            else
                fail("expectedItemEnd",
                     {{"index", std::to_string(f.count - 1)}, {"found", found(c)}});
        }
        break;
    }
    case St::Done:
        if (isWs(c)) break;
        fail("trailingData", {{"found", found(c)}});
    case St::Str:
        if (c == '"') {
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
        if (c < 0x20) fail("controlChar", {{"char", "U+00" + found(c).substr(2)}});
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
                fail("badUtf8");
            }
            st_ = St::StrUtf8;
        }
        break;
    case St::StrUtf8:
        if (c < utf8Lo_ || c > utf8Hi_) fail("badUtf8", {}, utf8Start_);
        if (inName_) nameHash_ = (nameHash_ ^ c) * kFnvPrime;
        utf8Lo_ = 0x80;
        utf8Hi_ = 0xBF;
        if (--utf8Left_ == 0) st_ = St::Str;
        break;
    case St::StrEsc:
        strFlags_ |= kValueEscapes;
        if (c == 'u') {
            hexLeft_ = 4;
            hexValue_ = 0;
            st_ = St::StrHex;
            break;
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
        fail("badEscape",
             {{"escape", c >= 0x21 && c <= 0x7E ? std::string("\\") + static_cast<char>(c)
                                                : "\\ " + found(c)}},
             pos_ - 1);
    case St::StrHex:
        if (!isHex(c)) fail("badUnicodeEscape", {{"found", found(c)}});
        hexValue_ = (hexValue_ << 4) | hexOf(c);
        if (--hexLeft_ == 0) {
            uint32_t cp = hexValue_;
            if (cp >= 0xD800 && cp <= 0xDBFF) {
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
                fail("numberDigit", {{"after", "-"}, {"found", found(c)}});
            return;
        case NumSt::Zero:
            if (isDigit(c)) fail("numberLeadingZero", {}, cur_.offset);
            [[fallthrough]];
        case NumSt::Int:
            if (isDigit(c)) return;
            if (c == '.') {
                numSt_ = NumSt::Dot;
                numInteger_ = false;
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
                fail("numberDigit", {{"after", "."}, {"found", found(c)}});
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
                fail("numberDigit", {{"after", "e"}, {"found", found(c)}});
            return;
        case NumSt::ExpDigits:
            if (isDigit(c)) return;
            break;
        }
        // The number ended before this byte, which is read again after it
        endNumber();
        consume(c);
        return;
    case St::Lit:
        if (c != static_cast<uint8_t>(lit_[litAt_])) {
            fail("badLiteral", {{"expected", lit_}, {"found", found(c)}});
        }
        if (lit_[++litAt_] == 0) endScalar(pos_ + 1);
        break;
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
                if (inName_) {
                    while (j < n && d[j] >= 0x20 && d[j] < 0x80 && d[j] != '"' && d[j] != '\\') {
                        nameHash_ = (nameHash_ ^ d[j]) * kFnvPrime;
                        ++j;
                    }
                } else {
                    while (j < n && d[j] >= 0x20 && d[j] < 0x80 && d[j] != '"' && d[j] != '\\') ++j;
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
            }
            uint8_t c = d[i];
            consume(c);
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
    switch (st_) {
    case St::Num:
        if (numSt_ == NumSt::Zero || numSt_ == NumSt::Int || numSt_ == NumSt::Frac ||
            numSt_ == NumSt::ExpDigits) {
            endNumber();
        } else {
            fail("numberEnd", {}, cur_.offset);
        }
        break;
    case St::Str:
    case St::StrEsc:
    case St::StrHex:
    case St::StrUtf8:
        fail("unterminatedString", {}, strStart_);
    case St::Lit:
        if (!stack_.empty()) failEnd();
        fail("literalEnd", {{"expected", lit_}}, cur_.offset);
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
    Trailer t;
    t.itemCount = written_;
    t.root = root_;
    t.itemsOffset = size_;
    t.maxDepth = maxDepth_;
    t.flags = trailerFlags_;
    uint8_t tr[kTrailerSize];
    encodeTrailer(t, tr);
    out_.write(tr, sizeof tr);
}

} // namespace bm::record

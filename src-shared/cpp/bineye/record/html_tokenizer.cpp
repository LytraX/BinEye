#include "html_tokenizer.h"

#include <algorithm>
#include <cstring>

namespace bineye::html {

namespace {

constexpr int32_t kEof = -1;

bool alpha(int32_t c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
}
bool upper(int32_t c) {
    return c >= 'A' && c <= 'Z';
}
bool alnum(int32_t c) {
    return alpha(c) || (c >= '0' && c <= '9');
}
bool space(int32_t c) {
    return c == 0x09 || c == 0x0A || c == 0x0C || c == 0x20;
}
int32_t lowerCp(int32_t c) {
    return upper(c) ? c + 0x20 : c;
}

bool ieq(std::string_view a, std::string_view b) {
    if (a.size() != b.size()) return false;
    for (size_t i = 0; i < a.size(); ++i) {
        char x = a[i], y = b[i];
        if (x >= 'A' && x <= 'Z') x = static_cast<char>(x + 0x20);
        if (y >= 'A' && y <= 'Z') y = static_cast<char>(y + 0x20);
        if (x != y) return false;
    }
    return true;
}
bool istarts(std::string_view s, std::string_view p) {
    return s.size() >= p.size() && ieq(s.substr(0, p.size()), p);
}

void appendCp(std::string& out, int32_t c) {
    if (c == 0) {
        out += "\xEF\xBF\xBD";
    } else {
        appendUtf8(out, static_cast<uint32_t>(c));
    }
}

} // namespace

Tokenizer::Tokenizer(std::string_view text, std::vector<ErrorAt>& errors)
    : s_(text), errors_(errors) {}

int32_t Tokenizer::peekAt(size_t p, size_t& len) const {
    if (p >= s_.size()) {
        len = 0;
        return kEof;
    }
    auto c = static_cast<uint8_t>(s_[p]);
    if (c < 0x80) {
        if (c == '\r') {
            len = p + 1 < s_.size() && s_[p + 1] == '\n' ? 2 : 1;
            return '\n';
        }
        len = 1;
        return c;
    }
    // The text is UTF-8 already (the indexer checks it)
    size_t n = c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : 2;
    n = std::min(n, s_.size() - p);
    uint32_t cp = c & (n == 2 ? 0x1F : n == 3 ? 0x0F : 0x07);
    for (size_t k = 1; k < n; ++k) cp = (cp << 6) | (static_cast<uint8_t>(s_[p + k]) & 0x3F);
    len = n;
    return static_cast<int32_t>(cp);
}

int32_t Tokenizer::consume() {
    size_t len;
    cur_ = pos_;
    int32_t c = peekAt(pos_, len);
    pos_ += len;
    return c;
}

void Tokenizer::chars(size_t from, size_t to, bool raw, bool cdata) {
    if (from >= to) return;
    if (head_ < queue_.size()) {
        Token& last = queue_.back();
        if (last.kind == TK::Chars && last.end == from && last.raw == raw && last.cdata == cdata) {
            last.end = to;
            return;
        }
    }
    Token t;
    t.kind = TK::Chars;
    t.start = from;
    t.end = to;
    t.raw = raw;
    t.cdata = cdata;
    queue_.push_back(std::move(t));
}

void Tokenizer::emit(Token&& t) {
    queue_.push_back(std::move(t));
}

void Tokenizer::emitTag() {
    tag_.end = pos_;
    if (tag_.kind == TK::StartTag) {
        lastStart_ = tag_.name;
    } else {
        // 13.2.5: an end tag with attributes or a trailing solidus
        if (!tag_.attrs.empty()) errorAt(Err::EndTagWithAttributes, cur_);
        if (tag_.selfClosing) errorAt(Err::EndTagWithTrailingSolidus, cur_);
    }
    emit(std::move(tag_));
    tag_ = Token();
}

void Tokenizer::emitComment(size_t dataEnd, size_t end) {
    tag_.kind = TK::Comment;
    tag_.dataEnd = std::max(dataEnd, tag_.dataAt);
    tag_.end = end;
    emit(std::move(tag_));
    tag_ = Token();
}

void Tokenizer::emitDoctype(size_t end) {
    tag_.end = end;
    emit(std::move(tag_));
    tag_ = Token();
}

void Tokenizer::emitPi(size_t dataEnd, size_t end) {
    tag_.dataEnd = std::max(dataEnd, tag_.dataAt);
    tag_.end = end;
    emit(std::move(tag_));
    tag_ = Token();
}

void Tokenizer::emitEof() {
    Token t;
    t.kind = TK::Eof;
    t.start = t.end = s_.size();
    eof_ = true;
    emit(std::move(t));
}

void Tokenizer::startAttr(size_t at) {
    TAttr a;
    a.nameAt = at;
    a.nameEnd = at;
    tag_.attrs.push_back(std::move(a));
}

void Tokenizer::finishAttrName() {
    TAttr& a = tag_.attrs.back();
    if (a.valAt == 0 && a.valEnd == 0) a.valAt = a.valEnd = a.nameEnd;
    for (size_t k = 0; k + 1 < tag_.attrs.size(); ++k) {
        if (!tag_.attrs[k].dup && tag_.attrs[k].name == a.name) {
            // Checked as the name ends (13.2.5.33): at the character that ends it
            errorAt(Err::DuplicateAttribute, cur_);
            a.dup = true;
            break;
        }
    }
}

void Tokenizer::refInAttr() {
    // The reference's errors; its characters stay in the value's range (the reader reads them
    // with the same function)
    Ref r = charRef(s_, cur_, true);
    for (int k = 0; k < 2; ++k) {
        if (r.err[k] != Err::None) errorAt(r.err[k], r.errAt[k]);
    }
    pos_ = r.decoded ? r.end : cur_ + 1;
}

void Tokenizer::next(Token& t) {
    while (head_ >= queue_.size()) {
        queue_.clear();
        head_ = 0;
        if (eof_) {
            t = Token();
            t.kind = TK::Eof;
            t.start = t.end = s_.size();
            return;
        }
        run();
    }
    t = std::move(queue_[head_++]);
}

// Runs the state machine until a token is queued
void Tokenizer::run() {
    size_t len;
    while (head_ >= queue_.size()) {
        switch (state_) {
        // ---- text ---------------------------------------------------------------------------
        case TState::Data: {
            // A run of characters up to `<`, `&`, NUL or the end
            size_t p = pos_;
            while (p < s_.size()) {
                char c = s_[p];
                if (c == '<' || c == '&' || c == '\0') break;
                ++p;
            }
            if (p > pos_) {
                chars(pos_, p);
                pos_ = p;
                break;
            }
            int32_t c = consume();
            if (c == '&') {
                Ref r = charRef(s_, cur_, false);
                for (int k = 0; k < 2; ++k) {
                    if (r.err[k] != Err::None) errorAt(r.err[k], r.errAt[k]);
                }
                if (r.decoded) {
                    Token rt;
                    rt.kind = TK::Ref;
                    rt.start = cur_;
                    rt.end = r.end;
                    rt.cp[0] = r.cp[0];
                    rt.cp[1] = r.cp[1];
                    rt.n = r.n;
                    emit(std::move(rt));
                    pos_ = r.end;
                } else {
                    chars(cur_, cur_ + 1);
                }
            } else if (c == '<') {
                state_ = TState::TagOpen;
            } else if (c == 0) {
                error(Err::UnexpectedNullCharacter);
                Token nt;
                nt.kind = TK::Null;
                nt.start = cur_;
                nt.end = pos_;
                emit(std::move(nt));
            } else {
                emitEof();
            }
            break;
        }
        case TState::Rcdata:
        case TState::Rawtext:
        case TState::ScriptData:
        case TState::Plaintext: {
            bool refs = state_ == TState::Rcdata;
            bool raw = !refs;
            size_t p = pos_;
            while (p < s_.size()) {
                char c = s_[p];
                if (c == '\0') {
                    // U+FFFD in the token; the range keeps the NUL, which the reader reads so
                    errorAt(Err::UnexpectedNullCharacter, p);
                    ++p;
                    continue;
                }
                if ((c == '<' && state_ != TState::Plaintext) || (c == '&' && refs)) break;
                ++p;
            }
            if (p > pos_) {
                chars(pos_, p, raw);
                pos_ = p;
                break;
            }
            int32_t c = consume();
            if (c == kEof) {
                emitEof();
            } else if (c == '&') {
                Ref r = charRef(s_, cur_, false);
                for (int k = 0; k < 2; ++k) {
                    if (r.err[k] != Err::None) errorAt(r.err[k], r.errAt[k]);
                }
                if (r.decoded) {
                    Token rt;
                    rt.kind = TK::Ref;
                    rt.start = cur_;
                    rt.end = r.end;
                    rt.cp[0] = r.cp[0];
                    rt.cp[1] = r.cp[1];
                    rt.n = r.n;
                    emit(std::move(rt));
                    pos_ = r.end;
                } else {
                    chars(cur_, cur_ + 1);
                }
            } else {
                // `<`
                mark_ = cur_;
                state_ = state_ == TState::Rcdata    ? TState::RcdataLessThan
                         : state_ == TState::Rawtext ? TState::RawtextLessThan
                                                     : TState::ScriptLessThan;
            }
            break;
        }
        // ---- tags -----------------------------------------------------------------------------
        case TState::TagOpen: {
            int32_t c = consume();
            if (c == '!') {
                state_ = TState::MarkupDeclarationOpen;
            } else if (c == '/') {
                state_ = TState::EndTagOpen;
            } else if (alpha(c)) {
                tag_ = Token();
                tag_.kind = TK::StartTag;
                tag_.start = cur_ - 1;
                tag_.nameAt = cur_;
                reconsume();
                state_ = TState::TagName;
            } else if (c == '?') {
                temp_.clear();
                tag_ = Token();
                tag_.start = cur_ - 1;
                tag_.nameAt = pos_;
                state_ = TState::PiOpen;
            } else if (c == kEof) {
                error(Err::EofBeforeTagName);
                chars(cur_ - 1, cur_);
                emitEof();
            } else {
                error(Err::InvalidFirstCharacterOfTagName);
                chars(cur_ - 1, cur_);
                reconsume();
                state_ = TState::Data;
            }
            break;
        }
        case TState::EndTagOpen: {
            int32_t c = consume();
            if (alpha(c)) {
                tag_ = Token();
                tag_.kind = TK::EndTag;
                tag_.start = cur_ - 2;
                tag_.nameAt = cur_;
                reconsume();
                state_ = TState::TagName;
            } else if (c == '>') {
                error(Err::MissingEndTagName);
                state_ = TState::Data;
            } else if (c == kEof) {
                error(Err::EofBeforeTagName);
                chars(cur_ - 2, cur_);
                emitEof();
            } else {
                error(Err::InvalidFirstCharacterOfTagName);
                tag_ = Token();
                tag_.kind = TK::Comment;
                tag_.start = cur_ - 2;
                tag_.dataAt = cur_;
                reconsume();
                state_ = TState::BogusComment;
            }
            break;
        }
        case TState::TagName: {
            // The name's characters, lowercased, in one go
            size_t p = pos_;
            while (p < s_.size()) {
                char c = s_[p];
                if (c == '\t' || c == '\n' || c == '\f' || c == ' ' || c == '/' || c == '>' ||
                    c == '\0' || c == '\r')
                    break;
                tag_.name += (c >= 'A' && c <= 'Z') ? static_cast<char>(c + 0x20) : c;
                ++p;
            }
            pos_ = p;
            int32_t c = consume();
            if (space(c)) {
                tag_.nameEnd = cur_;
                state_ = TState::BeforeAttrName;
            } else if (c == '/') {
                tag_.nameEnd = cur_;
                state_ = TState::SelfClosingStartTag;
            } else if (c == '>') {
                tag_.nameEnd = cur_;
                state_ = TState::Data;
                emitTag();
            } else if (c == 0) {
                error(Err::UnexpectedNullCharacter);
                tag_.name += "\xEF\xBF\xBD";
            } else if (c == kEof) {
                error(Err::EofInTag);
                emitEof();
            }
            break;
        }
        // ---- RCDATA, RAWTEXT, script data: their end tags ------------------------------------
        case TState::RcdataLessThan:
        case TState::RawtextLessThan: {
            bool rc = state_ == TState::RcdataLessThan;
            int32_t c = consume();
            if (c == '/') {
                temp_.clear();
                state_ = rc ? TState::RcdataEndTagOpen : TState::RawtextEndTagOpen;
            } else {
                chars(mark_, mark_ + 1, !rc);
                reconsume();
                state_ = rc ? TState::Rcdata : TState::Rawtext;
            }
            break;
        }
        case TState::RcdataEndTagOpen:
        case TState::RawtextEndTagOpen:
        case TState::ScriptEndTagOpen:
        case TState::ScriptEscapedEndTagOpen: {
            int32_t c = consume();
            TState back = state_ == TState::RcdataEndTagOpen    ? TState::Rcdata
                          : state_ == TState::RawtextEndTagOpen ? TState::Rawtext
                          : state_ == TState::ScriptEndTagOpen  ? TState::ScriptData
                                                                : TState::ScriptEscaped;
            if (alpha(c)) {
                tag_ = Token();
                tag_.kind = TK::EndTag;
                tag_.start = mark_;
                tag_.nameAt = cur_;
                reconsume();
                state_ = back == TState::Rcdata       ? TState::RcdataEndTagName
                         : back == TState::Rawtext    ? TState::RawtextEndTagName
                         : back == TState::ScriptData ? TState::ScriptEndTagName
                                                      : TState::ScriptEscapedEndTagName;
            } else {
                chars(mark_, cur_, back != TState::Rcdata);
                reconsume();
                state_ = back;
            }
            break;
        }
        case TState::RcdataEndTagName:
        case TState::RawtextEndTagName:
        case TState::ScriptEndTagName:
        case TState::ScriptEscapedEndTagName: {
            TState back = state_ == TState::RcdataEndTagName    ? TState::Rcdata
                          : state_ == TState::RawtextEndTagName ? TState::Rawtext
                          : state_ == TState::ScriptEndTagName  ? TState::ScriptData
                                                                : TState::ScriptEscaped;
            int32_t c = consume();
            if ((space(c) || c == '/' || c == '>') && appropriateEnd()) {
                tag_.nameEnd = cur_;
                if (space(c)) {
                    state_ = TState::BeforeAttrName;
                } else if (c == '/') {
                    state_ = TState::SelfClosingStartTag;
                } else {
                    state_ = TState::Data;
                    emitTag();
                }
            } else if (alpha(c)) {
                tag_.name += static_cast<char>(lowerCp(c));
                temp_ += static_cast<char>(c);
            } else {
                // Not an end tag after all: `</` and the buffer are characters
                chars(mark_, cur_, back != TState::Rcdata);
                tag_ = Token();
                reconsume();
                state_ = back;
            }
            break;
        }
        case TState::ScriptLessThan: {
            int32_t c = consume();
            if (c == '/') {
                temp_.clear();
                state_ = TState::ScriptEndTagOpen;
            } else if (c == '!') {
                chars(mark_, pos_, true);
                state_ = TState::ScriptEscapeStart;
            } else {
                chars(mark_, mark_ + 1, true);
                reconsume();
                state_ = TState::ScriptData;
            }
            break;
        }
        case TState::ScriptEscapeStart:
        case TState::ScriptEscapeStartDash: {
            int32_t c = consume();
            if (c == '-') {
                chars(cur_, pos_, true);
                state_ = state_ == TState::ScriptEscapeStart ? TState::ScriptEscapeStartDash
                                                             : TState::ScriptEscapedDashDash;
            } else {
                reconsume();
                state_ = TState::ScriptData;
            }
            break;
        }
        case TState::ScriptEscaped:
        case TState::ScriptDoubleEscaped: {
            bool dbl = state_ == TState::ScriptDoubleEscaped;
            int32_t c = consume();
            if (c == '-') {
                chars(cur_, pos_, true);
                state_ = dbl ? TState::ScriptDoubleEscapedDash : TState::ScriptEscapedDash;
            } else if (c == '<') {
                if (dbl) chars(cur_, pos_, true);
                mark_ = cur_;
                state_ = dbl ? TState::ScriptDoubleEscapedLessThan : TState::ScriptEscapedLessThan;
            } else if (c == 0) {
                error(Err::UnexpectedNullCharacter);
                chars(cur_, pos_, true);
            } else if (c == kEof) {
                error(Err::EofInScriptHtmlCommentLikeText);
                emitEof();
            } else {
                chars(cur_, pos_, true);
            }
            break;
        }
        case TState::ScriptEscapedDash:
        case TState::ScriptDoubleEscapedDash: {
            bool dbl = state_ == TState::ScriptDoubleEscapedDash;
            int32_t c = consume();
            if (c == '-') {
                chars(cur_, pos_, true);
                state_ = dbl ? TState::ScriptDoubleEscapedDashDash : TState::ScriptEscapedDashDash;
            } else if (c == '<') {
                if (dbl) chars(cur_, pos_, true);
                mark_ = cur_;
                state_ = dbl ? TState::ScriptDoubleEscapedLessThan : TState::ScriptEscapedLessThan;
            } else if (c == 0) {
                error(Err::UnexpectedNullCharacter);
                chars(cur_, pos_, true);
                state_ = dbl ? TState::ScriptDoubleEscaped : TState::ScriptEscaped;
            } else if (c == kEof) {
                error(Err::EofInScriptHtmlCommentLikeText);
                emitEof();
            } else {
                chars(cur_, pos_, true);
                state_ = dbl ? TState::ScriptDoubleEscaped : TState::ScriptEscaped;
            }
            break;
        }
        case TState::ScriptEscapedDashDash:
        case TState::ScriptDoubleEscapedDashDash: {
            bool dbl = state_ == TState::ScriptDoubleEscapedDashDash;
            int32_t c = consume();
            if (c == '-') {
                chars(cur_, pos_, true);
            } else if (c == '<') {
                if (dbl) chars(cur_, pos_, true);
                mark_ = cur_;
                state_ = dbl ? TState::ScriptDoubleEscapedLessThan : TState::ScriptEscapedLessThan;
            } else if (c == '>') {
                chars(cur_, pos_, true);
                state_ = TState::ScriptData;
            } else if (c == 0) {
                error(Err::UnexpectedNullCharacter);
                chars(cur_, pos_, true);
                state_ = dbl ? TState::ScriptDoubleEscaped : TState::ScriptEscaped;
            } else if (c == kEof) {
                error(Err::EofInScriptHtmlCommentLikeText);
                emitEof();
            } else {
                chars(cur_, pos_, true);
                state_ = dbl ? TState::ScriptDoubleEscaped : TState::ScriptEscaped;
            }
            break;
        }
        case TState::ScriptEscapedLessThan: {
            int32_t c = consume();
            if (c == '/') {
                temp_.clear();
                state_ = TState::ScriptEscapedEndTagOpen;
            } else if (alpha(c)) {
                temp_.clear();
                chars(mark_, mark_ + 1, true);
                reconsume();
                state_ = TState::ScriptDoubleEscapeStart;
            } else {
                chars(mark_, mark_ + 1, true);
                reconsume();
                state_ = TState::ScriptEscaped;
            }
            break;
        }
        case TState::ScriptDoubleEscapeStart:
        case TState::ScriptDoubleEscapeEnd: {
            bool start = state_ == TState::ScriptDoubleEscapeStart;
            int32_t c = consume();
            if (space(c) || c == '/' || c == '>') {
                chars(cur_, pos_, true);
                if (temp_ == "script") {
                    state_ = start ? TState::ScriptDoubleEscaped : TState::ScriptEscaped;
                } else {
                    state_ = start ? TState::ScriptEscaped : TState::ScriptDoubleEscaped;
                }
            } else if (alpha(c)) {
                temp_ += static_cast<char>(lowerCp(c));
                chars(cur_, pos_, true);
            } else {
                reconsume();
                state_ = start ? TState::ScriptEscaped : TState::ScriptDoubleEscaped;
            }
            break;
        }
        case TState::ScriptDoubleEscapedLessThan: {
            int32_t c = consume();
            if (c == '/') {
                temp_.clear();
                chars(cur_, pos_, true);
                state_ = TState::ScriptDoubleEscapeEnd;
            } else {
                reconsume();
                state_ = TState::ScriptDoubleEscaped;
            }
            break;
        }
        // ---- attributes ---------------------------------------------------------------------
        case TState::BeforeAttrName: {
            int32_t c = consume();
            if (space(c)) break;
            if (c == '/' || c == '>' || c == kEof) {
                reconsume();
                state_ = TState::AfterAttrName;
            } else if (c == '=') {
                error(Err::UnexpectedEqualsSignBeforeAttributeName);
                startAttr(cur_);
                tag_.attrs.back().name = "=";
                tag_.attrs.back().nameEnd = pos_;
                state_ = TState::AttrName;
            } else {
                startAttr(cur_);
                reconsume();
                state_ = TState::AttrName;
            }
            break;
        }
        case TState::AttrName: {
            TAttr& a = tag_.attrs.back();
            int32_t c = consume();
            if (space(c) || c == '/' || c == '>' || c == kEof) {
                a.nameEnd = cur_;
                finishAttrName();
                reconsume();
                state_ = TState::AfterAttrName;
            } else if (c == '=') {
                a.nameEnd = cur_;
                finishAttrName();
                state_ = TState::BeforeAttrValue;
            } else if (upper(c)) {
                a.name += static_cast<char>(c + 0x20);
            } else if (c == 0) {
                error(Err::UnexpectedNullCharacter);
                a.name += "\xEF\xBF\xBD";
            } else {
                if (c == '"' || c == '\'' || c == '<')
                    error(Err::UnexpectedCharacterInAttributeName);
                a.name.append(s_.substr(cur_, pos_ - cur_));
            }
            break;
        }
        case TState::AfterAttrName: {
            int32_t c = consume();
            if (space(c)) break;
            if (c == '/') {
                state_ = TState::SelfClosingStartTag;
            } else if (c == '=') {
                state_ = TState::BeforeAttrValue;
            } else if (c == '>') {
                state_ = TState::Data;
                emitTag();
            } else if (c == kEof) {
                error(Err::EofInTag);
                emitEof();
            } else {
                startAttr(cur_);
                reconsume();
                state_ = TState::AttrName;
            }
            break;
        }
        case TState::BeforeAttrValue: {
            int32_t c = consume();
            if (space(c)) break;
            TAttr& a = tag_.attrs.back();
            if (c == '"') {
                a.valAt = cur_;
                state_ = TState::AttrValueDouble;
            } else if (c == '\'') {
                a.valAt = cur_;
                state_ = TState::AttrValueSingle;
            } else if (c == '>') {
                error(Err::MissingAttributeValue);
                a.valAt = a.valEnd = a.nameEnd;
                state_ = TState::Data;
                emitTag();
            } else {
                a.valAt = cur_;
                reconsume();
                state_ = TState::AttrValueUnquoted;
            }
            break;
        }
        case TState::AttrValueDouble:
        case TState::AttrValueSingle: {
            char q = state_ == TState::AttrValueDouble ? '"' : '\'';
            size_t p = pos_;
            while (p < s_.size() && s_[p] != q && s_[p] != '&' && s_[p] != '\0') ++p;
            pos_ = p;
            int32_t c = consume();
            if (c == q) {
                tag_.attrs.back().valEnd = pos_;
                state_ = TState::AfterAttrValueQuoted;
            } else if (c == '&') {
                refInAttr();
            } else if (c == 0) {
                error(Err::UnexpectedNullCharacter);
            } else if (c == kEof) {
                error(Err::EofInTag);
                emitEof();
            }
            break;
        }
        case TState::AttrValueUnquoted: {
            int32_t c = consume();
            TAttr& a = tag_.attrs.back();
            if (space(c)) {
                a.valEnd = cur_;
                state_ = TState::BeforeAttrName;
            } else if (c == '&') {
                refInAttr();
            } else if (c == '>') {
                a.valEnd = cur_;
                state_ = TState::Data;
                emitTag();
            } else if (c == 0) {
                error(Err::UnexpectedNullCharacter);
            } else if (c == kEof) {
                error(Err::EofInTag);
                emitEof();
            } else if (c == '"' || c == '\'' || c == '<' || c == '=' || c == '`') {
                error(Err::UnexpectedCharacterInUnquotedAttributeValue);
            }
            break;
        }
        case TState::AfterAttrValueQuoted: {
            int32_t c = consume();
            if (space(c)) {
                state_ = TState::BeforeAttrName;
            } else if (c == '/') {
                state_ = TState::SelfClosingStartTag;
            } else if (c == '>') {
                state_ = TState::Data;
                emitTag();
            } else if (c == kEof) {
                error(Err::EofInTag);
                emitEof();
            } else {
                error(Err::MissingWhitespaceBetweenAttributes);
                reconsume();
                state_ = TState::BeforeAttrName;
            }
            break;
        }
        case TState::SelfClosingStartTag: {
            int32_t c = consume();
            if (c == '>') {
                tag_.selfClosing = true;
                state_ = TState::Data;
                emitTag();
            } else if (c == kEof) {
                error(Err::EofInTag);
                emitEof();
            } else {
                error(Err::UnexpectedSolidusInTag);
                reconsume();
                state_ = TState::BeforeAttrName;
            }
            break;
        }
        // ---- comments -----------------------------------------------------------------------
        case TState::BogusComment: {
            size_t p = pos_;
            while (p < s_.size() && s_[p] != '>' && s_[p] != '\0') ++p;
            pos_ = p;
            int32_t c = consume();
            if (c == '>') {
                state_ = TState::Data;
                emitComment(cur_, pos_);
            } else if (c == kEof) {
                emitComment(s_.size(), s_.size());
                emitEof();
            } else {
                error(Err::UnexpectedNullCharacter);
            }
            break;
        }
        case TState::MarkupDeclarationOpen: {
            std::string_view rest = s_.substr(pos_);
            size_t lt = pos_ - 2; // the `<!`
            if (rest.substr(0, 2) == "--") {
                tag_ = Token();
                tag_.kind = TK::Comment;
                tag_.start = lt;
                pos_ += 2;
                tag_.dataAt = pos_;
                state_ = TState::CommentStart;
            } else if (istarts(rest, "doctype")) {
                tag_ = Token();
                tag_.kind = TK::Doctype;
                tag_.start = lt;
                pos_ += 7;
                state_ = TState::Doctype;
            } else if (rest.substr(0, 7) == "[CDATA[") {
                pos_ += 7;
                if (cdata_) {
                    // A CDATA section: its characters are a run of their own (a CData item)
                    tag_ = Token();
                    tag_.start = lt;
                    state_ = TState::CdataSection;
                    mark_ = lt;
                } else {
                    cur_ = pos_ - 1; // the last character of `[CDATA[`
                    error(Err::CdataInHtmlContent);
                    tag_ = Token();
                    tag_.kind = TK::Comment;
                    tag_.start = lt;
                    tag_.dataAt = lt + 2;
                    state_ = TState::BogusComment;
                }
            } else {
                cur_ = pos_;
                error(Err::IncorrectlyOpenedComment);
                tag_ = Token();
                tag_.kind = TK::Comment;
                tag_.start = lt;
                tag_.dataAt = pos_;
                state_ = TState::BogusComment;
            }
            break;
        }
        case TState::CommentStart: {
            int32_t c = consume();
            if (c == '-') {
                state_ = TState::CommentStartDash;
            } else if (c == '>') {
                error(Err::AbruptClosingOfEmptyComment);
                state_ = TState::Data;
                emitComment(tag_.dataAt, pos_);
            } else {
                reconsume();
                state_ = TState::Comment;
            }
            break;
        }
        case TState::CommentStartDash: {
            int32_t c = consume();
            if (c == '-') {
                state_ = TState::CommentEnd;
            } else if (c == '>') {
                error(Err::AbruptClosingOfEmptyComment);
                state_ = TState::Data;
                emitComment(tag_.dataAt, pos_);
            } else if (c == kEof) {
                error(Err::EofInComment);
                emitComment(tag_.dataAt, s_.size());
                emitEof();
            } else {
                reconsume();
                state_ = TState::Comment;
            }
            break;
        }
        case TState::Comment: {
            size_t p = pos_;
            while (p < s_.size() && s_[p] != '<' && s_[p] != '-' && s_[p] != '\0') ++p;
            pos_ = p;
            int32_t c = consume();
            if (c == '<') {
                state_ = TState::CommentLessThan;
            } else if (c == '-') {
                state_ = TState::CommentEndDash;
            } else if (c == 0) {
                error(Err::UnexpectedNullCharacter);
            } else if (c == kEof) {
                error(Err::EofInComment);
                emitComment(s_.size(), s_.size());
                emitEof();
            }
            break;
        }
        case TState::CommentLessThan: {
            int32_t c = consume();
            if (c == '!') {
                state_ = TState::CommentLessThanBang;
            } else if (c != '<') {
                reconsume();
                state_ = TState::Comment;
            }
            break;
        }
        case TState::CommentLessThanBang: {
            int32_t c = consume();
            if (c == '-') {
                state_ = TState::CommentLessThanBangDash;
            } else {
                reconsume();
                state_ = TState::Comment;
            }
            break;
        }
        case TState::CommentLessThanBangDash: {
            int32_t c = consume();
            if (c == '-') {
                state_ = TState::CommentLessThanBangDashDash;
            } else {
                reconsume();
                state_ = TState::CommentEndDash;
            }
            break;
        }
        case TState::CommentLessThanBangDashDash: {
            int32_t c = consume();
            if (c != '>' && c != kEof) error(Err::NestedComment);
            reconsume();
            state_ = TState::CommentEnd;
            break;
        }
        case TState::CommentEndDash: {
            int32_t c = consume();
            if (c == '-') {
                state_ = TState::CommentEnd;
            } else if (c == kEof) {
                error(Err::EofInComment);
                emitComment(s_.size() - 1, s_.size());
                emitEof();
            } else {
                reconsume();
                state_ = TState::Comment;
            }
            break;
        }
        case TState::CommentEnd: {
            int32_t c = consume();
            if (c == '>') {
                state_ = TState::Data;
                emitComment(cur_ - 2, pos_);
            } else if (c == '!') {
                state_ = TState::CommentEndBang;
            } else if (c == '-') {
                // A dash more: the data has the one before it
            } else if (c == kEof) {
                error(Err::EofInComment);
                emitComment(s_.size() - 2, s_.size());
                emitEof();
            } else {
                reconsume();
                state_ = TState::Comment;
            }
            break;
        }
        case TState::CommentEndBang: {
            int32_t c = consume();
            if (c == '-') {
                state_ = TState::CommentEndDash;
            } else if (c == '>') {
                error(Err::IncorrectlyClosedComment);
                state_ = TState::Data;
                emitComment(cur_ - 3, pos_);
            } else if (c == kEof) {
                error(Err::EofInComment);
                emitComment(s_.size() - 3, s_.size());
                emitEof();
            } else {
                reconsume();
                state_ = TState::Comment;
            }
            break;
        }
        // ---- doctype ------------------------------------------------------------------------
        case TState::Doctype: {
            int32_t c = consume();
            if (space(c)) {
                state_ = TState::BeforeDoctypeName;
            } else if (c == '>') {
                reconsume();
                state_ = TState::BeforeDoctypeName;
            } else if (c == kEof) {
                error(Err::EofInDoctype);
                tag_.forceQuirks = true;
                emitDoctype(s_.size());
                emitEof();
            } else {
                error(Err::MissingWhitespaceBeforeDoctypeName);
                reconsume();
                state_ = TState::BeforeDoctypeName;
            }
            break;
        }
        case TState::BeforeDoctypeName: {
            int32_t c = consume();
            if (space(c)) break;
            if (c == '>') {
                error(Err::MissingDoctypeName);
                tag_.forceQuirks = true;
                state_ = TState::Data;
                emitDoctype(pos_);
            } else if (c == kEof) {
                error(Err::EofInDoctype);
                tag_.forceQuirks = true;
                emitDoctype(s_.size());
                emitEof();
            } else {
                tag_.hasName = true;
                tag_.nameAt = cur_;
                if (c == 0) {
                    error(Err::UnexpectedNullCharacter);
                    tag_.name += "\xEF\xBF\xBD";
                } else {
                    appendCp(tag_.name, lowerCp(c));
                }
                state_ = TState::DoctypeName;
            }
            break;
        }
        case TState::DoctypeName: {
            int32_t c = consume();
            if (space(c)) {
                tag_.nameEnd = cur_;
                state_ = TState::AfterDoctypeName;
            } else if (c == '>') {
                tag_.nameEnd = cur_;
                state_ = TState::Data;
                emitDoctype(pos_);
            } else if (c == kEof) {
                tag_.nameEnd = cur_;
                error(Err::EofInDoctype);
                tag_.forceQuirks = true;
                emitDoctype(s_.size());
                emitEof();
            } else if (c == 0) {
                error(Err::UnexpectedNullCharacter);
                tag_.name += "\xEF\xBF\xBD";
            } else {
                appendCp(tag_.name, lowerCp(c));
            }
            break;
        }
        case TState::AfterDoctypeName: {
            int32_t c = consume();
            if (space(c)) break;
            if (c == '>') {
                state_ = TState::Data;
                emitDoctype(pos_);
            } else if (c == kEof) {
                error(Err::EofInDoctype);
                tag_.forceQuirks = true;
                emitDoctype(s_.size());
                emitEof();
            } else {
                std::string_view rest = s_.substr(cur_);
                if (istarts(rest, "public")) {
                    pos_ = cur_ + 6;
                    state_ = TState::AfterDoctypePublicKeyword;
                } else if (istarts(rest, "system")) {
                    pos_ = cur_ + 6;
                    state_ = TState::AfterDoctypeSystemKeyword;
                } else {
                    error(Err::InvalidCharacterSequenceAfterDoctypeName);
                    tag_.forceQuirks = true;
                    reconsume();
                    state_ = TState::BogusDoctype;
                }
            }
            break;
        }
        case TState::AfterDoctypePublicKeyword:
        case TState::AfterDoctypeSystemKeyword: {
            bool pub = state_ == TState::AfterDoctypePublicKeyword;
            int32_t c = consume();
            if (space(c)) {
                state_ = pub ? TState::BeforeDoctypePublicId : TState::BeforeDoctypeSystemId;
            } else if (c == '"' || c == '\'') {
                error(pub ? Err::MissingWhitespaceAfterDoctypePublicKeyword
                          : Err::MissingWhitespaceAfterDoctypeSystemKeyword);
                (pub ? tag_.hasPublic : tag_.hasSystem) = true;
                (pub ? tag_.publicId : tag_.systemId).clear();
                state_ =
                    pub ? (c == '"' ? TState::DoctypePublicIdDouble : TState::DoctypePublicIdSingle)
                        : (c == '"' ? TState::DoctypeSystemIdDouble
                                    : TState::DoctypeSystemIdSingle);
            } else if (c == '>') {
                error(pub ? Err::MissingDoctypePublicIdentifier
                          : Err::MissingDoctypeSystemIdentifier);
                tag_.forceQuirks = true;
                state_ = TState::Data;
                emitDoctype(pos_);
            } else if (c == kEof) {
                error(Err::EofInDoctype);
                tag_.forceQuirks = true;
                emitDoctype(s_.size());
                emitEof();
            } else {
                error(pub ? Err::MissingQuoteBeforeDoctypePublicIdentifier
                          : Err::MissingQuoteBeforeDoctypeSystemIdentifier);
                tag_.forceQuirks = true;
                reconsume();
                state_ = TState::BogusDoctype;
            }
            break;
        }
        case TState::BeforeDoctypePublicId:
        case TState::BeforeDoctypeSystemId: {
            bool pub = state_ == TState::BeforeDoctypePublicId;
            int32_t c = consume();
            if (space(c)) break;
            if (c == '"' || c == '\'') {
                (pub ? tag_.hasPublic : tag_.hasSystem) = true;
                (pub ? tag_.publicId : tag_.systemId).clear();
                state_ =
                    pub ? (c == '"' ? TState::DoctypePublicIdDouble : TState::DoctypePublicIdSingle)
                        : (c == '"' ? TState::DoctypeSystemIdDouble
                                    : TState::DoctypeSystemIdSingle);
            } else if (c == '>') {
                error(pub ? Err::MissingDoctypePublicIdentifier
                          : Err::MissingDoctypeSystemIdentifier);
                tag_.forceQuirks = true;
                state_ = TState::Data;
                emitDoctype(pos_);
            } else if (c == kEof) {
                error(Err::EofInDoctype);
                tag_.forceQuirks = true;
                emitDoctype(s_.size());
                emitEof();
            } else {
                error(pub ? Err::MissingQuoteBeforeDoctypePublicIdentifier
                          : Err::MissingQuoteBeforeDoctypeSystemIdentifier);
                tag_.forceQuirks = true;
                reconsume();
                state_ = TState::BogusDoctype;
            }
            break;
        }
        case TState::DoctypePublicIdDouble:
        case TState::DoctypePublicIdSingle:
        case TState::DoctypeSystemIdDouble:
        case TState::DoctypeSystemIdSingle: {
            bool pub =
                state_ == TState::DoctypePublicIdDouble || state_ == TState::DoctypePublicIdSingle;
            char q =
                state_ == TState::DoctypePublicIdDouble || state_ == TState::DoctypeSystemIdDouble
                    ? '"'
                    : '\'';
            std::string& id = pub ? tag_.publicId : tag_.systemId;
            int32_t c = consume();
            if (c == q) {
                state_ = pub ? TState::AfterDoctypePublicId : TState::AfterDoctypeSystemId;
            } else if (c == 0) {
                error(Err::UnexpectedNullCharacter);
                id += "\xEF\xBF\xBD";
            } else if (c == '>') {
                error(pub ? Err::AbruptDoctypePublicIdentifier
                          : Err::AbruptDoctypeSystemIdentifier);
                tag_.forceQuirks = true;
                state_ = TState::Data;
                emitDoctype(pos_);
            } else if (c == kEof) {
                error(Err::EofInDoctype);
                tag_.forceQuirks = true;
                emitDoctype(s_.size());
                emitEof();
            } else {
                appendCp(id, c);
            }
            break;
        }
        case TState::AfterDoctypePublicId:
        case TState::BetweenDoctypePublicAndSystem: {
            bool after = state_ == TState::AfterDoctypePublicId;
            int32_t c = consume();
            if (space(c)) {
                if (after) state_ = TState::BetweenDoctypePublicAndSystem;
            } else if (c == '>') {
                state_ = TState::Data;
                emitDoctype(pos_);
            } else if (c == '"' || c == '\'') {
                if (after) error(Err::MissingWhitespaceBetweenDoctypePublicAndSystemIdentifiers);
                tag_.hasSystem = true;
                tag_.systemId.clear();
                state_ = c == '"' ? TState::DoctypeSystemIdDouble : TState::DoctypeSystemIdSingle;
            } else if (c == kEof) {
                error(Err::EofInDoctype);
                tag_.forceQuirks = true;
                emitDoctype(s_.size());
                emitEof();
            } else {
                error(Err::MissingQuoteBeforeDoctypeSystemIdentifier);
                tag_.forceQuirks = true;
                reconsume();
                state_ = TState::BogusDoctype;
            }
            break;
        }
        case TState::AfterDoctypeSystemId: {
            int32_t c = consume();
            if (space(c)) break;
            if (c == '>') {
                state_ = TState::Data;
                emitDoctype(pos_);
            } else if (c == kEof) {
                error(Err::EofInDoctype);
                tag_.forceQuirks = true;
                emitDoctype(s_.size());
                emitEof();
            } else {
                // Not a quirk (13.2.5.67)
                error(Err::UnexpectedCharacterAfterDoctypeSystemIdentifier);
                reconsume();
                state_ = TState::BogusDoctype;
            }
            break;
        }
        case TState::BogusDoctype: {
            int32_t c = consume();
            if (c == '>') {
                state_ = TState::Data;
                emitDoctype(pos_);
            } else if (c == 0) {
                error(Err::UnexpectedNullCharacter);
            } else if (c == kEof) {
                emitDoctype(s_.size());
                emitEof();
            }
            break;
        }
        // ---- CDATA sections ------------------------------------------------------------------
        case TState::CdataSection: {
            // The section whole, to its `]]>` or the end (13.2.5.69 .. 71): one token over it
            // with its characters' range (a CData item; its markers are its own)
            size_t e = s_.find("]]>", pos_);
            Token t;
            t.kind = TK::Chars;
            t.cdata = true;
            t.start = mark_;
            t.dataAt = pos_;
            if (e == std::string_view::npos) {
                cur_ = s_.size();
                error(Err::EofInCdata);
                t.dataEnd = t.end = s_.size();
                pos_ = s_.size();
                emit(std::move(t));
                emitEof();
            } else {
                t.dataEnd = e;
                t.end = e + 3;
                pos_ = e + 3;
                state_ = TState::Data;
                emit(std::move(t));
            }
            break;
        }
        // ---- processing instructions --------------------------------------------------------
        case TState::PiOpen: {
            int32_t c = consume();
            if (alpha(c) || c == '_') {
                reconsume();
                state_ = TState::PiTarget;
            } else if (c == kEof) {
                error(Err::EofInProcessingInstruction);
                emitEof();
            } else {
                error(Err::InvalidFirstCharacterOfProcessingInstructionTarget);
                // "Convert the temporary buffer to a comment": `?` and the buffer
                tag_.kind = TK::Comment;
                tag_.dataAt = tag_.start + 1;
                reconsume();
                state_ = TState::BogusComment;
            }
            break;
        }
        case TState::PiTarget: {
            int32_t c = consume();
            if (space(c) || c == '?' || c == '>') {
                if (ieq(temp_, "xml") || ieq(temp_, "xml-stylesheet")) {
                    error(Err::DisallowedProcessingInstructionTarget);
                    tag_.kind = TK::Comment;
                    tag_.dataAt = tag_.start + 1;
                    reconsume();
                    state_ = TState::BogusComment;
                } else {
                    tag_.kind = TK::PI;
                    tag_.name = temp_;
                    tag_.nameEnd = cur_;
                    tag_.dataAt = cur_;
                    reconsume();
                    state_ = TState::AfterPiTarget;
                }
            } else if (alnum(c) || c == '-' || c == '_') {
                temp_ += static_cast<char>(c);
            } else if (c == kEof) {
                error(Err::EofInProcessingInstruction);
                emitEof();
            } else {
                error(Err::InvalidProcessingInstructionTarget);
                tag_.kind = TK::Comment;
                tag_.dataAt = tag_.start + 1;
                reconsume();
                state_ = TState::BogusComment;
            }
            break;
        }
        case TState::AfterPiTarget: {
            int32_t c = consume();
            if (space(c)) break;
            tag_.dataAt = cur_;
            reconsume();
            state_ = TState::PiData;
            break;
        }
        case TState::PiData: {
            size_t p = pos_;
            while (p < s_.size() && s_[p] != '?' && s_[p] != '>') ++p;
            pos_ = p;
            int32_t c = consume();
            if (c == '?') {
                state_ = TState::PiQuestionable;
            } else if (c == '>') {
                state_ = TState::Data;
                emitPi(cur_, pos_);
            } else {
                error(Err::EofInProcessingInstruction);
                emitEof();
            }
            break;
        }
        case TState::PiQuestionable: {
            int32_t c = consume();
            if (c == '>') {
                state_ = TState::Data;
                emitPi(cur_ - 1, pos_);
            } else if (c == kEof) {
                error(Err::EofInProcessingInstruction);
                emitEof();
            } else {
                reconsume();
                state_ = TState::PiData;
            }
            break;
        }
        }
        (void)len;
    }
}

void inputStreamErrors(std::string_view s, size_t from, size_t to, std::vector<ErrorAt>& errors) {
    for (size_t i = from; i < to;) {
        auto c = static_cast<uint8_t>(s[i]);
        if (c < 0x80) {
            if ((c >= 0x01 && c <= 0x08) || c == 0x0B || (c >= 0x0E && c <= 0x1F) || c == 0x7F)
                errors.push_back({Err::ControlCharacterInInputStream, i});
            ++i;
            continue;
        }
        size_t n = c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : 2;
        n = std::min(n, s.size() - i);
        uint32_t cp = c & (n == 2 ? 0x1F : n == 3 ? 0x0F : 0x07);
        for (size_t k = 1; k < n; ++k) cp = (cp << 6) | (static_cast<uint8_t>(s[i + k]) & 0x3F);
        if (cp >= 0x80 && cp <= 0x9F) {
            errors.push_back({Err::ControlCharacterInInputStream, i});
        } else if ((cp >= 0xFDD0 && cp <= 0xFDEF) || (cp & 0xFFFE) == 0xFFFE) {
            errors.push_back({Err::NoncharacterInInputStream, i});
        }
        i += n;
    }
}

Quirks doctypeQuirks(const Token& t) {
    static const char* const kQuirkStarts[] = {
        "+//Silmaril//dtd html Pro v0r11 19970101//",
        "-//AS//DTD HTML 3.0 asWedit + extensions//",
        "-//AdvaSoft Ltd//DTD HTML 3.0 asWedit + extensions//",
        "-//IETF//DTD HTML 2.0 Level 1//",
        "-//IETF//DTD HTML 2.0 Level 2//",
        "-//IETF//DTD HTML 2.0 Strict Level 1//",
        "-//IETF//DTD HTML 2.0 Strict Level 2//",
        "-//IETF//DTD HTML 2.0 Strict//",
        "-//IETF//DTD HTML 2.0//",
        "-//IETF//DTD HTML 2.1E//",
        "-//IETF//DTD HTML 3.0//",
        "-//IETF//DTD HTML 3.2 Final//",
        "-//IETF//DTD HTML 3.2//",
        "-//IETF//DTD HTML 3//",
        "-//IETF//DTD HTML Level 0//",
        "-//IETF//DTD HTML Level 1//",
        "-//IETF//DTD HTML Level 2//",
        "-//IETF//DTD HTML Level 3//",
        "-//IETF//DTD HTML Strict Level 0//",
        "-//IETF//DTD HTML Strict Level 1//",
        "-//IETF//DTD HTML Strict Level 2//",
        "-//IETF//DTD HTML Strict Level 3//",
        "-//IETF//DTD HTML Strict//",
        "-//IETF//DTD HTML//",
        "-//Metrius//DTD Metrius Presentational//",
        "-//Microsoft//DTD Internet Explorer 2.0 HTML Strict//",
        "-//Microsoft//DTD Internet Explorer 2.0 HTML//",
        "-//Microsoft//DTD Internet Explorer 2.0 Tables//",
        "-//Microsoft//DTD Internet Explorer 3.0 HTML Strict//",
        "-//Microsoft//DTD Internet Explorer 3.0 HTML//",
        "-//Microsoft//DTD Internet Explorer 3.0 Tables//",
        "-//Netscape Comm. Corp.//DTD HTML//",
        "-//Netscape Comm. Corp.//DTD Strict HTML//",
        "-//O'Reilly and Associates//DTD HTML 2.0//",
        "-//O'Reilly and Associates//DTD HTML Extended 1.0//",
        "-//O'Reilly and Associates//DTD HTML Extended Relaxed 1.0//",
        "-//SQ//DTD HTML 2.0 HoTMetaL + extensions//",
        "-//SoftQuad Software//DTD HoTMetaL PRO 6.0::19990601::extensions to HTML 4.0//",
        "-//SoftQuad//DTD HoTMetaL PRO 4.0::19971010::extensions to HTML 4.0//",
        "-//Spyglass//DTD HTML 2.0 Extended//",
        "-//Sun Microsystems Corp.//DTD HotJava HTML//",
        "-//Sun Microsystems Corp.//DTD HotJava Strict HTML//",
        "-//W3C//DTD HTML 3 1995-03-24//",
        "-//W3C//DTD HTML 3.2 Draft//",
        "-//W3C//DTD HTML 3.2 Final//",
        "-//W3C//DTD HTML 3.2//",
        "-//W3C//DTD HTML 3.2S Draft//",
        "-//W3C//DTD HTML 4.0 Frameset//",
        "-//W3C//DTD HTML 4.0 Transitional//",
        "-//W3C//DTD HTML Experimental 19960712//",
        "-//W3C//DTD HTML Experimental 970421//",
        "-//W3C//DTD W3 HTML//",
        "-//W3O//DTD W3 HTML 3.0//",
        "-//WebTechs//DTD Mozilla HTML 2.0//",
        "-//WebTechs//DTD Mozilla HTML//",
    };
    const std::string& p = t.publicId;
    const std::string& s = t.systemId;
    bool pub = t.hasPublic;
    if (t.forceQuirks || t.name != "html") return Quirks::Quirks;
    if (pub && (ieq(p, "-//W3O//DTD W3 HTML Strict 3.0//EN//") ||
                ieq(p, "-/W3C/DTD HTML 4.0 Transitional/EN") || ieq(p, "HTML")))
        return Quirks::Quirks;
    if (t.hasSystem && ieq(s, "http://www.ibm.com/data/dtd/v11/ibmxhtml1-transitional.dtd"))
        return Quirks::Quirks;
    if (pub) {
        for (const char* q : kQuirkStarts) {
            if (istarts(p, q)) return Quirks::Quirks;
        }
        bool html401 = istarts(p, "-//W3C//DTD HTML 4.01 Frameset//") ||
                       istarts(p, "-//W3C//DTD HTML 4.01 Transitional//");
        bool noSystem = !t.hasSystem || s.empty();
        if (noSystem && html401) return Quirks::Quirks;
        if (istarts(p, "-//W3C//DTD XHTML 1.0 Frameset//") ||
            istarts(p, "-//W3C//DTD XHTML 1.0 Transitional//"))
            return Quirks::Limited;
        if (!noSystem && html401) return Quirks::Limited;
    }
    return Quirks::No;
}

} // namespace bineye::html

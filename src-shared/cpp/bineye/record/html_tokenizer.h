#pragma once
// Parse HTML's tokenizer (task 129): the WHATWG HTML Standard's tokenization (13.2.5), every state,
// over UTF-8 text, with each token's exact range in it. Own code from the spec, no library.
//
// - **Ranges, not copies:** a run of characters is a range of the text (its line ends and NULs as
//   they are: the reader reads them by 13.2.3.5), a character reference a token of its own with
//   its code points; a tag its range, its name, and each attribute's name and value ranges.
// - **The input stream's preprocessing** (13.2.3.5): a CR LF or a lone CR is read as one LF.
// - **Errors** go to a list with the offset the spec's states find them at (the current input
//   character, or the end), as html5lib-tests place them.
// - The tree construction sets the state (13.2.6.2: RCDATA, RAWTEXT, script data, PLAINTEXT) and
//   says whether a CDATA section can start (the adjusted current node isn't HTML's).
#include "html_text.h"

#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bineye::html {

enum class TK : uint8_t { Chars, Ref, Null, StartTag, EndTag, Comment, PI, Doctype, Eof };

struct TAttr {
    size_t nameAt = 0, nameEnd = 0;
    // The value's bytes: with its quotes when it has them; empty at the name's end when it has none
    size_t valAt = 0, valEnd = 0;
    std::string name; // lowercased, NUL as U+FFFD
    bool dup = false; // a name the tag has already: the spec drops it
};

struct Token {
    TK kind = TK::Eof;
    size_t start = 0, end = 0;
    // Chars: the text [start, end); raw: no references read (RAWTEXT, script data, PLAINTEXT);
    // cdata: a CDATA section, its markers included, its characters [dataAt, dataEnd)
    bool raw = false, cdata = false;
    // Ref: its code points
    uint32_t cp[2] = {0, 0};
    uint8_t n = 0;
    // A tag's name (lowercased), a doctype's, a processing instruction's target, and its range
    std::string name;
    size_t nameAt = 0, nameEnd = 0;
    bool selfClosing = false;
    std::vector<TAttr> attrs;
    // A comment's data, a processing instruction's
    size_t dataAt = 0, dataEnd = 0;
    // A doctype's
    bool forceQuirks = false, hasName = false, hasPublic = false, hasSystem = false;
    std::string publicId, systemId;
    // The tree construction's: the name's interned id, the self-closing flag acknowledged
    uint16_t tag = 0;
    bool ack = false;

    const TAttr* attr(std::string_view want) const {
        for (const TAttr& a : attrs) {
            if (!a.dup && a.name == want) return &a;
        }
        return nullptr;
    }
};

enum class TState : uint8_t {
    Data,
    Rcdata,
    Rawtext,
    ScriptData,
    Plaintext,
    TagOpen,
    EndTagOpen,
    TagName,
    RcdataLessThan,
    RcdataEndTagOpen,
    RcdataEndTagName,
    RawtextLessThan,
    RawtextEndTagOpen,
    RawtextEndTagName,
    ScriptLessThan,
    ScriptEndTagOpen,
    ScriptEndTagName,
    ScriptEscapeStart,
    ScriptEscapeStartDash,
    ScriptEscaped,
    ScriptEscapedDash,
    ScriptEscapedDashDash,
    ScriptEscapedLessThan,
    ScriptEscapedEndTagOpen,
    ScriptEscapedEndTagName,
    ScriptDoubleEscapeStart,
    ScriptDoubleEscaped,
    ScriptDoubleEscapedDash,
    ScriptDoubleEscapedDashDash,
    ScriptDoubleEscapedLessThan,
    ScriptDoubleEscapeEnd,
    BeforeAttrName,
    AttrName,
    AfterAttrName,
    BeforeAttrValue,
    AttrValueDouble,
    AttrValueSingle,
    AttrValueUnquoted,
    AfterAttrValueQuoted,
    SelfClosingStartTag,
    BogusComment,
    MarkupDeclarationOpen,
    CommentStart,
    CommentStartDash,
    Comment,
    CommentLessThan,
    CommentLessThanBang,
    CommentLessThanBangDash,
    CommentLessThanBangDashDash,
    CommentEndDash,
    CommentEnd,
    CommentEndBang,
    Doctype,
    BeforeDoctypeName,
    DoctypeName,
    AfterDoctypeName,
    AfterDoctypePublicKeyword,
    BeforeDoctypePublicId,
    DoctypePublicIdDouble,
    DoctypePublicIdSingle,
    AfterDoctypePublicId,
    BetweenDoctypePublicAndSystem,
    AfterDoctypeSystemKeyword,
    BeforeDoctypeSystemId,
    DoctypeSystemIdDouble,
    DoctypeSystemIdSingle,
    AfterDoctypeSystemId,
    BogusDoctype,
    CdataSection,
    PiOpen,
    PiTarget,
    AfterPiTarget,
    PiData,
    PiQuestionable,
};

// A parse error at an offset of the text
struct ErrorAt {
    Err err;
    size_t at;
};

class Tokenizer {
public:
    // The text and the error list must outlive the tokenizer
    Tokenizer(std::string_view text, std::vector<ErrorAt>& errors);

    // The next token; Eof once at the end (and again after it)
    void next(Token& t);

    void setState(TState s) { state_ = s; }
    TState state() const { return state_; }
    // "An appropriate end tag token" (13.2.5): the last start tag's name
    void setLastStartTag(std::string_view n) { lastStart_ = n; }
    // Whether a CDATA section can start: the adjusted current node isn't in the HTML namespace
    void setCdataAllowed(bool yes) { cdata_ = yes; }
    size_t position() const { return pos_; }

private:
    // The next character: its code point (a CR LF or CR is LF; -1 at the end), where it starts
    // and its length
    int32_t peekAt(size_t p, size_t& len) const;
    int32_t consume();
    void reconsume() { pos_ = cur_; }
    void error(Err e) { errors_.push_back({e, cur_}); }
    void errorAt(Err e, size_t at) { errors_.push_back({e, at}); }

    // Queue a token, or a run of characters [from, to) (merged into the run before it)
    void chars(size_t from, size_t to, bool raw = false, bool cdata = false);
    void emit(Token&& t);
    void emitTag();
    void emitComment(size_t dataEnd, size_t end);
    void emitDoctype(size_t end);
    void emitPi(size_t dataEnd, size_t end);
    void emitEof();
    bool appropriateEnd() const { return !lastStart_.empty() && tag_.name == lastStart_; }
    void startAttr(size_t at);
    void finishAttrName();
    void refInAttr();
    void run();

    std::string_view s_;
    std::vector<ErrorAt>& errors_;
    TState state_ = TState::Data;
    size_t pos_ = 0, cur_ = 0;
    bool cdata_ = false;
    bool eof_ = false;
    std::string lastStart_;
    std::string temp_; // the temporary buffer (13.2.5)
    Token tag_;        // the current tag, comment, doctype or processing instruction
    size_t mark_ = 0;  // where a `</` or `<` of an RCDATA/RAWTEXT/script end tag started
    std::vector<Token> queue_;
    size_t head_ = 0;
};

// The input stream's errors (13.2.3.5) in s[from, to): controls and noncharacters (the text is
// UTF-8, so it has no surrogate)
void inputStreamErrors(std::string_view s, size_t from, size_t to, std::vector<ErrorAt>& errors);

// Doctype checks of the tree construction's "initial" insertion mode (13.2.6.4.1)
enum class Quirks : uint8_t { No, Quirks, Limited };
Quirks doctypeQuirks(const Token& t);

} // namespace bineye::html

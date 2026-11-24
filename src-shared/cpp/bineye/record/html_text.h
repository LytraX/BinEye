#pragma once
// HTML's text (task 129; ENGINE.md, "HTML in the record"): what Parse HTML's tokenizer and the
// record's reader share, from the WHATWG HTML Standard (13.2, 13.5):
//
// - **Character references:** the named table (13.5, all 2,231 names: html_entities.inc, made by
//   scripts/bitsmixer/gen-html-entities.py from the standard's entities.json), the numeric ones
//   and their fixes (13.2.5.80 .. 84), and the rule for attributes (13.2.5.78's "historical
//   reasons"). The tokenizer finds them as it reads; the reader decodes a range again with the same
//   function, so a text's characters are its bytes read by the same rules (an item's bytes are the
//   source's: never a copy).
// - **The input stream's preprocessing** (13.2.3.5): a CR LF or a lone CR is one LF; a NUL that a
//   text, a name or an attribute keeps is U+FFFD (the parser drops the ones the spec ignores, so a
//   range holds none of them).
// - **Names:** a tag's or an attribute's name lowercased as the tokenizer does (ASCII letters
// only),
//   SVG's and MathML's case fixes (13.2.6.1, 13.2.6.5), the foreign attributes' prefixes.
// - **The parse errors' names:** the spec's for the tokenizer (13.2.2); the tree construction's
//   errors have no names in the spec, so they have ours, in the same style.
#include <cstdint>
#include <string>
#include <string_view>

namespace bineye::html {

// The parse errors, by name. The first ones are the spec's (13.2.2); after kTreeErrors, ours
enum class Err : uint8_t {
    None = 0,
    AbruptClosingOfEmptyComment,
    AbruptDoctypePublicIdentifier,
    AbruptDoctypeSystemIdentifier,
    AbsenceOfDigitsInNumericCharacterReference,
    CdataInHtmlContent,
    CharacterReferenceOutsideUnicodeRange,
    ControlCharacterInInputStream,
    ControlCharacterReference,
    DisallowedProcessingInstructionTarget,
    DuplicateAttribute,
    EndTagWithAttributes,
    EndTagWithTrailingSolidus,
    EofBeforeTagName,
    EofInCdata,
    EofInComment,
    EofInDoctype,
    EofInProcessingInstruction,
    EofInScriptHtmlCommentLikeText,
    EofInTag,
    IncorrectlyClosedComment,
    IncorrectlyOpenedComment,
    InvalidCharacterSequenceAfterDoctypeName,
    InvalidFirstCharacterOfProcessingInstructionTarget,
    InvalidFirstCharacterOfTagName,
    InvalidProcessingInstructionTarget,
    MissingAttributeValue,
    MissingDoctypeName,
    MissingDoctypePublicIdentifier,
    MissingDoctypeSystemIdentifier,
    MissingEndTagName,
    MissingQuoteBeforeDoctypePublicIdentifier,
    MissingQuoteBeforeDoctypeSystemIdentifier,
    MissingSemicolonAfterCharacterReference,
    MissingWhitespaceAfterDoctypePublicKeyword,
    MissingWhitespaceAfterDoctypeSystemKeyword,
    MissingWhitespaceBeforeDoctypeName,
    MissingWhitespaceBetweenAttributes,
    MissingWhitespaceBetweenDoctypePublicAndSystemIdentifiers,
    NestedComment,
    NonVoidHtmlElementStartTagWithTrailingSolidus,
    NoncharacterCharacterReference,
    NoncharacterInInputStream,
    NullCharacterReference,
    SurrogateCharacterReference,
    SurrogateInInputStream,
    UnexpectedCharacterAfterDoctypeSystemIdentifier,
    UnexpectedCharacterInAttributeName,
    UnexpectedCharacterInUnquotedAttributeValue,
    UnexpectedEqualsSignBeforeAttributeName,
    UnexpectedNullCharacter,
    UnexpectedSolidusInTag,
    UnknownNamedCharacterReference,
    // The tree construction's (ours: the spec says only "parse error")
    TreeFirst,
    MissingDoctype = TreeFirst, // the document starts without one (quirks mode)
    NonConformingDoctype,       // a doctype that isn't <!DOCTYPE html>
    UnexpectedDoctype,          // a doctype after the start: ignored
    UnexpectedStartTag,         // a start tag where it can't be: ignored, or its element moved
    UnexpectedEndTag,           // an end tag with no element to close: ignored
    UnexpectedCharacter,        // text where none can be: ignored
    FosterParented,             // content inside a table that isn't a table's: put before it
    EndTagWithOpenElements,     // an end tag that closes elements still open inside it
    EofWithOpenElements,        // the end with elements still open that need an end tag
    MisnestedFormattingElement, // <b><i></b></i>: the adoption agency's repairs
    UnexpectedInForeignContent, // an HTML tag inside SVG or MathML that ends it
    XmlnsMismatch,              // an xmlns attribute that isn't the element's namespace
    Count,
};
const char* errName(Err e);

// A character reference at s[i] (s[i] == '&'), as the tokenizer reads it (13.2.5.77 .. 84):
// decoded is false when it's no reference (the `&` stays a character); end is where reading goes
// on. An error, at its offset (the character it was found at, as the spec's states consume them)
struct Ref {
    bool decoded = false;
    size_t end = 0;
    uint32_t cp[2] = {0, 0};
    uint8_t n = 0;
    Err err[2] = {Err::None, Err::None};
    size_t errAt[2] = {0, 0};
};
// `inAttr`: in an attribute's value (a named reference with no `;` before `=` or a letter or digit
// isn't one there)
Ref charRef(std::string_view s, size_t i, bool inAttr);
// A named reference's longest match at s[i..] (after the `&`): its length (0: none) and its code
// points; `semicolon` when the match ends with one
size_t namedRef(std::string_view s, size_t i, uint32_t cp[2], uint8_t& n, bool& semicolon);

void appendUtf8(std::string& out, uint32_t cp);

// A text's characters from its bytes: line ends as LF, NUL as U+FFFD, and (unless `raw`: RAWTEXT,
// script data, PLAINTEXT) the character references read
std::string textOf(std::string_view raw, bool rawText);
// An attribute's value from its item's bytes (its quotes, if it has them, included)
std::string attrValueOf(std::string_view raw);
// Line ends as LF and NUL as U+FFFD (a comment's data, a doctype's)
std::string normalized(std::string_view raw);

// A name as the tokenizer writes it: ASCII letters lowercased, NUL as U+FFFD
std::string lowerName(std::string_view raw);
// SVG's element names that aren't all lowercase (13.2.6.5): the fixed name, or "" when it's none
std::string_view svgElementName(std::string_view lower);
// SVG's attributes (13.2.6.1, "adjust SVG attributes"), MathML's (definitionURL)
std::string_view svgAttributeName(std::string_view lower);
std::string_view mathAttributeName(std::string_view lower);
// The foreign attributes (13.2.6.1, "adjust foreign attributes"): 0 none, else the namespace
// (kNsXlink, kNsXml, kNsXmlns)
uint8_t foreignAttribute(std::string_view lower);

// Namespaces (an element's style bits, record.h)
constexpr uint8_t kNsHtml = 0, kNsSvg = 1, kNsMath = 2;
// An attribute's
constexpr uint8_t kNsNone = 0, kNsXlink = 1, kNsXml = 2, kNsXmlns = 3;
std::string_view elementNamespaceUri(uint8_t ns);
std::string_view attributeNamespaceUri(uint8_t ns);

// ASCII white space as the tree construction means it (tab, LF, FF, CR, space)
inline bool isSpace(uint32_t c) {
    return c == 0x09 || c == 0x0A || c == 0x0C || c == 0x0D || c == 0x20;
}

} // namespace bineye::html

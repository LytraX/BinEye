#pragma once
// PEM (RFC 7468, and RFC 1421's headers as OpenSSL writes them): blocks of Base64 between
// "-----BEGIN <label>-----" and "-----END <label>-----" lines, read and written. Shared by the PEM
// ops, the PKI ops and the JWT ops' key reading (ENGINE.md, "Keys and certificates").
//
// - **Lax where real files are:** a UTF-8 byte order mark, any text before the first BEGIN line
//   and between blocks (openssl pkcs12's Bag Attributes, x509 -text's dump), white space around
//   lines and inside them, CR LF, CR or LF line ends, and RFC 1421's header lines before the Base64
//   ("Proc-Type: 4,ENCRYPTED", "DEK-Info: ...").
// - **Strict where the bytes are:** Base64's alphabet, padding only at the block's end, and whole
//   groups of four characters, each refused with its line.
// - A block's encryption is read (its label ENCRYPTED PRIVATE KEY, or a Proc-Type header saying
//   ENCRYPTED), never undone: no op takes a passphrase.
#include "pki/error.h"

#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::pki {

// The text without a leading UTF-8 byte order mark, which editors write at a file's start
std::string_view withoutBom(std::string_view s);

// Whether the text holds a BEGIN line of any label anywhere (RFC 7468's printable label between
// "-----BEGIN " and "-----"): every PEM block is public text, whatever it carries
bool holdsAnyPem(std::string_view s);

// Each "-----BEGIN <label>-----" with the first "-----END <label>-----" after it, its text from the
// BEGIN to the END line's end; a BEGIN without its END ends the list. The JWT ops' key reading,
// which hands each block's text to OpenSSL
struct LooseBlock {
    std::string label;
    std::string_view text;
};
std::vector<LooseBlock> looseBlocks(std::string_view s);

// One block, read line by line
struct Block {
    std::string label;
    size_t beginLine = 0; // 1-based, in the text as given (a byte order mark included)
    size_t endLine = 0;
    size_t beginOffset = 0; // the BEGIN line's first byte
    size_t endOffset = 0;   // past the END line's last byte (before its line end)
    bool encrypted = false; // ENCRYPTED PRIVATE KEY, or Proc-Type: 4,ENCRYPTED
    // The lines between: from the line after BEGIN's to the END line's first byte
    size_t bodyOffset = 0, bodyEnd = 0;
};

// Every block of the text, in order. Throws PkiError: noBegin (no BEGIN line), noEnd {label,
// line} (a BEGIN line with no END line before the next BEGIN or the text's end), endMismatch
// {label, end, line} (an END line of another label)
std::vector<Block> blocks(std::string_view text);

// A block's bytes. Throws PkiError: encrypted, badBase64 {line, char}, badPadding {line},
// badLength {line}
std::vector<uint8_t> decode(std::string_view text, const Block& b);

// Whether a label is letters, digits and single spaces between words (what PEM encode writes)
bool plainLabel(std::string_view label);

// The block: BEGIN line, Base64 in lines of 64 characters, END line, each ending with LF
std::string encode(std::string_view label, const uint8_t* p, size_t n);

} // namespace bineye::pki

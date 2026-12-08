#pragma once
// ASN.1's encodings read (X.690: BER, of which DER is a subset): an element's header (its class,
// tag number, constructed bit and length: definite, short or long form, or indefinite), and the
// values the PKI ops show (integers in decimal, times as ISO 8601, the string types as text).
// Parse ASN.1 walks a whole tree with these (ENGINE.md, "Parse ASN.1"); the X.509 op reads the
// extensions it decodes with Reader.
#include "pki/error.h"

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace bineye::pki {

enum TagClass : uint8_t { kUniversal = 0, kApplication = 1, kContext = 2, kPrivate = 3 };

struct Header {
    uint8_t cls = kUniversal;
    bool constructed = false;
    uint64_t tag = 0;
    size_t headerLength = 0;
    bool indefinite = false;
    uint64_t length = 0; // the content's, when definite
};

// The header at p[at], its element within [at, end): `end` is the input's end (`parent` false) or
// the enclosing element's content end. Throws PkiError: headerCut {offset}, tagHuge {offset},
// lengthReserved {offset}, lengthHuge {offset}, indefinitePrimitive {offset}, lengthPastEnd
// {offset, length, end}, lengthPastParent {offset, length, end}
Header readHeader(const uint8_t* p, size_t at, size_t end, bool parent);

// A universal tag's name (X.680 8.6), or nullptr
const char* universalName(uint64_t tag);
// An element's type as the record shows it: a universal type's name, else "[0]", "[APPLICATION 1]",
// "[PRIVATE 2]" (and "[UNIVERSAL 99]" for a universal tag without a name)
std::string typeName(uint8_t cls, uint64_t tag);
const char* className(uint8_t cls);

// Lower-case hex of the bytes, no separators
std::string hex(const uint8_t* p, size_t n);

// The most content bytes an INTEGER's or an OID's decimal is made from: the conversion is
// quadratic in the size, and 32,768 bits is past any key's
inline constexpr size_t kMaxDecimalBytes = 4096;

// A two's complement INTEGER's content in decimal (X.690 8.3); nullopt when empty or longer than
// kMaxDecimalBytes
std::optional<std::string> integerDecimal(const uint8_t* p, size_t n);

// UTCTime (23) or GeneralizedTime (24) as the date ops write a date: `2026-01-01T00:00:00Z`, an
// offset as `+02:00`, no offset (local time) as none, a fraction without its trailing zeros.
// UTCTime's two-digit year is 1950–2049 (RFC 5280 4.1.2.5.1). nullopt when it isn't a time X.680
// allows (a field out of range, a fraction past nanoseconds, a form neither type has)
std::optional<std::string> timeIso(uint64_t tag, const uint8_t* p, size_t n);

// A string type's content as UTF-8 text: UTF8String valid UTF-8, BMPString UTF-16BE,
// UniversalString UTF-32BE, TeletexString as ISO 8859-1, and the ASCII types (Numeric, Printable,
// IA5, Visible, Graphic, General, Videotex, ObjectDescriptor) 7-bit. nullopt when the bytes aren't
// the type's, or the tag isn't a string type
std::optional<std::string> stringText(uint64_t tag, const uint8_t* p, size_t n);
bool isStringType(uint64_t tag);

// A DER element's parts: its whole bytes and its content
struct Tlv {
    uint8_t cls = kUniversal;
    bool constructed = false;
    uint64_t tag = 0;
    const uint8_t* content = nullptr;
    size_t length = 0;
    size_t offset = 0; // in the reader's bytes
    size_t total = 0;  // header and content
};

// The elements one after another over bytes in DER (definite lengths only). Throws PkiError
// (readHeader's, and indefiniteDer {offset})
class Reader {
public:
    Reader(const uint8_t* p, size_t n) : p_(p), n_(n) {}
    bool atEnd() const { return at_ >= n_; }
    bool next(Tlv& t);
    // The next element, which must be there and of this universal tag (else badStructure)
    Tlv expect(uint64_t tag, bool constructed);

private:
    const uint8_t* p_;
    size_t n_, at_ = 0;
};

} // namespace bineye::pki

#pragma once
// Parse CSV's reader (RFC 4180): reads the input through its rope in steps and writes a CSV
// record (record.h, format 6): the root an array of rows, a row an object keyed by the header's
// names (or an array without a header), a field a string. Nothing of the input is copied: each
// field is the byte range it was written in, its quotes included.
//
// - The input is UTF-8: a UTF-8 BOM is skipped; a UTF-16 or UTF-32 one is an error that names
//   Decode text; any byte that isn't UTF-8 is an error at its place.
// - Quoting: a field that starts with a quote may hold the delimiter, line breaks and "" for a
//   quote; after its closing quote comes the delimiter, a line break or the end. A quote inside a
//   field without quotes, and a quote never closed, are errors at their place.
// - Line breaks between rows are CRLF, LF or CR, mixed. Blank lines at the end of the file are no
//   rows, however many (an editor's trailing line breaks); a blank line before more data is a row
//   of one empty field.
// - Excel's `sep=` line: a first line that is exactly `sep=` and one character declares the
//   delimiter. It is never data, and the header's line counts from the line after it (errors keep
//   the file's own line numbers). A character other than the four, or a set Delimiter that
//   differs, is an error.
// - The header: the lines before its line are skipped as they are (a title, comments), counted
//   by the file's line breaks before any CSV is read. Its fields are the names: none empty, none
//   twice when they key the rows (records). Every row has as many fields as the header (without a
//   header: as the first row). Rows as lists keep the header's names apart (names()).
// - Detect (csv::detect, ENGINE.md "Parse CSV"): the delimiter from a bounded sample at the
//   header's line, by one rule, so the same bytes always give the same choice.
// - Every error is a ParseError: its name (one of Parse CSV's errors) and values: the line, the
//   column (in characters) and the byte offset where they have a place, or the row's line.
#include "parse_error.h"
#include "record.h"

#include "core/chunk_sink.h"

#include <cstdint>
#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace bineye::record {

namespace csv {

// The delimiters Detect chooses from, in the order the words list them
constexpr int kCandidates = 4;
constexpr uint8_t kDelimiters[kCandidates] = {',', ';', '\t', '|'};
// Their ids (Parse CSV's Delimiter values, and its Delimiter output)
extern const char* const kDelimiterIds[kCandidates];
// The id of a delimiter byte; "none" for one column (0)
const char* delimiterId(uint8_t delimiter);

// Detect's sample: from the header's line (or the first line), its first 64 KiB or its records up
// to kSampleRecords past the header's (with a header, the header's and 100 more), whichever ends
// first. A record the 64 KiB cut is left out, unless no record ends inside them: then the cut one
// is the sample
constexpr uint64_t kSampleBytes = 64 * 1024;
constexpr uint32_t kSampleRecords = 100;

struct Candidate {
    uint8_t delimiter = 0;
    uint32_t records = 0; // the sample's records
    uint32_t alike = 0;   // the records with the most common count
    uint32_t count = 0;   // that count (the most common; the larger of two as common)
    bool appears = false; // in some record
    bool everyRecord = false;
    bool scores = false;
};

struct Detection {
    // The chosen delimiter's byte; 0: none (one column, or refused)
    uint8_t delimiter = 0;
    bool oneColumn = false; // no candidate appears at all
    bool tie = false;       // refused: the best candidates score alike
    bool none = false;      // refused: some appear, none scores
    bool firstNone = false; // the sample's first record has none of them (one column, likely)
    Candidate candidates[kCandidates];
};

// Each candidate is read as the delimiter over the sample, quotes and all (RFC 4180's quoting, so
// a delimiter inside a quoted field doesn't count; a quote elsewhere is a character). It scores
// when it appears in every record, at least once, and the records with its most common count are
// more than half of them. The winner has the most such records, then the most fields; two alike at
// the top are a tie. Nothing at all: one column. At the input's end, the line breaks that end the
// sample are no records (blank lines at the end are no rows)
Detection detect(const uint8_t* sample, size_t n, bool atEnd, bool header);

} // namespace csv

struct CsvOptions {
    uint64_t headerLine = 1; // 0: no header
    uint8_t delimiter = 0;   // 0: Detect, or one column with `oneColumn`
    bool oneColumn = false;  // no delimiter: each record one field (quotes still read)
    bool lists = false;      // with a header, each row a list (the names apart, names())
};

class CsvIndexer {
public:
    // `input` is the whole value; the items go to `out` after the input, which the op has already
    // appended
    CsvIndexer(const Rope& input, ChunkSink& out, CsvOptions opt);

    // Reads up to about `bytes` more of the input; at its end the last row, then the rows (about
    // `bytes` of them a step), the root and the trailer. True once they're all written
    bool step(uint64_t bytes);

    uint64_t position() const { return pos_; }
    // The delimiter read with (0: one column); csv::delimiterId names it
    uint8_t delimiter() const { return delim_; }
    // The delimiter came from a `sep=` line
    bool declared() const { return declared_; }
    // The header's names, as text, in order (empty without a header)
    std::vector<std::string> names() const;

private:
    enum class St : uint8_t {
        Preamble,    // in the lines before the header's
        FieldStart,  // a field starts: a quote, a delimiter, a line break or its first character
        Unquoted,    // in a field without quotes
        Quoted,      // in a quoted field
        QuotedQuote, // after a quote in a quoted field: "" or the field's end
        Utf8,        // in a multi-byte character (utf8Back_ is the state it came from)
    };
    struct Field {
        uint64_t offset = 0, length = 0;
        uint16_t style = 0;
        uint8_t flags = 0;
    };

    void start();
    void readSepLine();
    void flushBlanks();
    void endInput();
    void consume(uint8_t c);
    void lineBreak(uint8_t c);
    void beginUtf8(uint8_t c);
    void decide();
    void openRow();
    void endField(uint64_t end, bool quoted);
    void endRow(uint64_t end);
    void readHeader();
    void writeItem(const Item& it);
    [[noreturn]] void failAt(const char* name, uint64_t at,
                             std::vector<std::pair<std::string, std::string>> more = {});
    [[noreturn]] void failDetect(const csv::Detection& d);
    void lineColumn(uint64_t offset, uint64_t& line, uint64_t& column) const;
    std::string found(uint64_t at) const;
    std::string expectedAfterQuote() const;
    std::string nameWords(const Field& f) const;

    const Rope& in_;
    ChunkSink& out_;
    CsvOptions opt_;

    St st_ = St::FieldStart;
    St utf8Back_ = St::FieldStart;
    uint64_t pos_ = 0;
    uint64_t size_ = 0;
    bool started_ = false;
    bool inputDone_ = false;
    uint64_t bomEnd_ = 0;
    // Lines: the file's, every CR, LF and CRLF one line break
    uint64_t line_ = 1, lineStart_ = 0;
    bool skipLf_ = false; // after a CR: an LF next is part of its line break
    uint64_t skipped_ = 0;
    // The delimiter: decided at the header's line (Detect), or set
    bool decided_ = false;
    bool declared_ = false;   // by a `sep=` line
    uint64_t lineOffset_ = 0; // the lines before the header's line counts: a `sep=` line's
    uint8_t delim_ = 0;
    uint8_t special_[256] = {};  // what ends a run in a field without quotes
    uint8_t specialQ_[256] = {}; // in a quoted field
    // UTF-8: the character being read
    int utf8Left_ = 0;
    uint8_t utf8Lo_ = 0x80, utf8Hi_ = 0xBF;
    uint64_t utf8Start_ = 0;
    // The row being read
    bool rowOpen_ = false;
    uint64_t rowStart_ = 0, rowLine_ = 0;
    uint64_t fieldStart_ = 0;
    bool fieldEscapes_ = false; // a quoted field with ""
    std::vector<Field> fields_;
    // The header's fields (the names), or the first row's count without one
    bool haveHeader_ = false;
    std::vector<Field> header_;
    uint64_t headerLineRead_ = 0;
    bool anyRow_ = false;
    uint64_t headerAt_ = 0; // the first row's first byte (the header's, with one)
    bool haveFirst_ = false;
    size_t firstCount_ = 0;
    uint64_t firstLine_ = 0;
    uint64_t dataEnd_ = 0;
    // Blank lines not yet known to be rows: each line break's offset and line. Rows when more
    // data follows; nothing at the end
    std::vector<std::pair<uint64_t, uint64_t>> blanks_;
    // The items: each row's fields written as the row ends; the rows kept (encoded) until the end
    std::vector<uint8_t> buf_;
    size_t bufLen_ = 0;
    uint64_t written_ = 0;
    // In blocks, so a growing list of rows is never copied whole, and each block is freed once
    // written
    std::vector<std::unique_ptr<uint8_t[]>> rowBlocks_;
    size_t rowFill_ = 0;       // bytes in the last block
    uint64_t rowsWritten_ = 0; // bytes
    uint64_t rowCount_ = 0;
};

} // namespace bineye::record

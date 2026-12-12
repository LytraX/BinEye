#pragma once
// A record as CSV text (Format CSV; ENGINE.md, "Format CSV"): a list of records, or a list of
// lists, a row a line.
//
// - **A list of records:** the columns are the first record's names in order, then each name a
//   later record has first, at the end; a record without a column's name gives an empty field. A
//   header row of the names comes first, when asked. A name twice in one record: its last value
//   (as a name selector finds it).
// - **A list of lists:** row by row, each as long as it is (nothing padded).
// - **A value:** a string's text; a number as JSON writes it (Format JSON's spelling: JSON's as
//   written, YAML's 0x1F as 31); true and false; null as an empty field; a record or a list as
//   its compact JSON (Format JSON's minified).
// - **Quoting** only where it's needed: a field holding the delimiter, a quote, a CR or an LF, or
//   with a space at either end, is quoted, its quotes written twice; the text's first field is
//   quoted when it starts with U+FEFF (it would read back as a byte order mark); and a row of one
//   empty field is written "" (an empty line would read as no row at the end).
// - Rows end with CRLF (RFC 4180) or LF, and so does the last one when asked (`endLine`: as
//   spreadsheets, Python's csv and pandas write); an empty list is no text either way. A run in
//   steps, a few rows a step, after a pass over the records' names when they're records.
#include "format.h"
#include "record.h"

#include "core/chunk_sink.h"

#include <cstdint>
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

namespace bineye::record {

struct CsvWriteOptions {
    uint8_t delimiter = ',';
    bool header = true;
    bool crlf = true;
    // A line break after the last row too
    bool endLine = true;
};

// What can't be written: `name` one of Format CSV's errors (notTable, firstRow, rowNotRecord,
// rowNotList, nonFinite, complexKey, tooDeep), at `path`, the value's kind or text in `what`
struct CsvWriteError {
    std::string name;
    std::string path{};
    std::string what{};
};

// A field's text as CSV writes it: quoted when it holds the delimiter, a quote, a CR or an LF,
// or starts or ends with a space; and, as the text's `first` field, when it starts with U+FEFF
std::string csvField(std::string_view text, uint8_t delimiter, bool first = false);
// The same, appended to `out`
void appendCsvField(std::string& out, std::string_view text, uint8_t delimiter, bool first = false);

class CsvWriteRun {
public:
    // The reader's record must outlive the run
    CsvWriteRun(const Reader& r, CsvWriteOptions options);
    // About `work` units of work: a cell, a name, or 32 bytes written each; true once all is
    // written to `out`. Throws CsvWriteError
    bool step(uint64_t work, ChunkSink& out);

private:
    enum class Phase : uint8_t { Start, Columns, Header, Rows, Done };
    void start();
    void columnsOf(const Item& row, uint64_t k);
    void writeRow(const Item& row, uint64_t k);
    // A cell's text appended to buf_ as a field; `path` makes the cell's path for an error
    template <typename Path>
    void putCell(const Item& it, const Path& path, bool first);
    // A value's text in text_ (a string's, a number's as JSON writes it, true, false; null empty)
    template <typename Path>
    void cellText(const Item& it, const Path& path);
    // The column a record's member names, read by its name's bytes first (the same bytes as the
    // column's first name: the same name), then by its text; -1 when it names none yet
    int64_t columnOf(const Item& member, size_t at);
    void lineBreak();
    void flush(ChunkSink& out);
    [[noreturn]] void refuse(const char* name, const std::string& path, const Item& it);
    std::string rowPath(uint64_t k) const;

    const Reader& r_;
    CsvWriteOptions opt_;
    Phase phase_ = Phase::Start;
    Item root_;
    bool records_ = true;
    uint64_t next_ = 0; // the next row
    std::vector<std::string> columns_;
    // Each column's name as written where it was first seen, where that is, and that name's
    // style, to match the next rows' names by their place (CSV's rows share the header's names)
    // or their bytes
    std::vector<std::string> columnRaw_;
    std::vector<uint64_t> columnAt_;
    std::vector<uint16_t> columnStyle_;
    std::unordered_map<std::string, size_t> column_;
    std::vector<Item> slot_;   // a row's member for each column
    std::vector<bool> filled_; // the columns the row has a member for
    std::string keyRaw_;       // a member's name as written
    std::string text_;         // a cell's text
    std::string buf_;
    bool anyLine_ = false;
    bool ended_ = false;
    bool atStart_ = true; // no field written yet
};

} // namespace bineye::record

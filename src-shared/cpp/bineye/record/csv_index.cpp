#include "csv_index.h"

#include <algorithm>
#include <map>
#include <unordered_map>

namespace bineye::record {

namespace csv {

const char* const kDelimiterIds[kCandidates] = {"comma", "semicolon", "tab", "pipe"};

const char* delimiterId(uint8_t delimiter) {
    for (int k = 0; k < kCandidates; ++k) {
        if (kDelimiters[k] == delimiter) return kDelimiterIds[k];
    }
    return "none";
}

namespace {

// A candidate's count in each record of the sample, read with it as the delimiter: a quote that
// starts a field opens a quoted one, where "" is a quote and another quote closes it
std::vector<uint32_t> countsOf(const uint8_t* s, size_t n, bool atEnd, uint32_t limit, uint8_t d) {
    std::vector<uint32_t> out;
    uint32_t count = 0;
    bool fieldStart = true, quoted = false, inRecord = false;
    size_t i = 0;
    while (i < n) {
        uint8_t c = s[i];
        if (quoted) {
            if (c == '"') {
                if (i + 1 < n && s[i + 1] == '"') {
                    i += 2;
                    continue;
                }
                quoted = false;
            }
            ++i;
            continue;
        }
        if (c == '\r' || c == '\n') {
            out.push_back(count);
            count = 0;
            fieldStart = true;
            inRecord = false;
            if (c == '\r' && i + 1 < n && s[i + 1] == '\n') ++i;
            ++i;
            if (out.size() == limit) return out;
            continue;
        }
        inRecord = true;
        if (c == d) {
            ++count;
            fieldStart = true;
        } else {
            if (c == '"' && fieldStart) quoted = true;
            fieldStart = false;
        }
        ++i;
    }
    // The input's end: its last record counts. The 64 KiB cut: the record it cut counts only when
    // no record ended before it
    if (inRecord && (atEnd || out.empty())) out.push_back(count);
    return out;
}

} // namespace

Detection detect(const uint8_t* sample, size_t n, bool atEnd, bool header) {
    Detection d;
    // Blank lines at the input's end are no rows, so no records either
    if (atEnd) {
        while (n && (sample[n - 1] == '\r' || sample[n - 1] == '\n')) --n;
    }
    const uint32_t limit = kSampleRecords + (header ? 1 : 0);
    d.firstNone = true;
    for (int k = 0; k < kCandidates; ++k) {
        Candidate& c = d.candidates[k];
        c.delimiter = kDelimiters[k];
        std::vector<uint32_t> counts = countsOf(sample, n, atEnd, limit, c.delimiter);
        c.records = static_cast<uint32_t>(counts.size());
        if (counts.empty()) continue;
        if (counts[0]) d.firstNone = false;
        std::map<uint32_t, uint32_t> often;
        c.everyRecord = true;
        for (uint32_t x : counts) {
            ++often[x];
            if (x)
                c.appears = true;
            else
                c.everyRecord = false;
        }
        // The most common count; of two as common, the larger
        for (const auto& [count, times] : often) {
            if (times >= c.alike) {
                c.alike = times;
                c.count = count;
            }
        }
        c.scores = c.everyRecord && uint64_t{c.alike} * 2 > c.records;
    }
    int best = -1;
    for (int k = 0; k < kCandidates; ++k) {
        const Candidate& c = d.candidates[k];
        if (!c.scores) continue;
        if (best < 0 || c.alike > d.candidates[best].alike ||
            (c.alike == d.candidates[best].alike && c.count > d.candidates[best].count))
            best = k;
    }
    if (best >= 0) {
        for (int k = 0; k < kCandidates; ++k) {
            const Candidate& c = d.candidates[k];
            if (k != best && c.scores && c.alike == d.candidates[best].alike &&
                c.count == d.candidates[best].count) {
                d.tie = true;
                return d;
            }
        }
        d.delimiter = kDelimiters[best];
        return d;
    }
    bool any = false;
    for (const Candidate& c : d.candidates) any = any || c.appears;
    if (any)
        d.none = true;
    else
        d.oneColumn = true;
    return d;
}

} // namespace csv

namespace {

// How far to read a name for an error's words, and the characters shown
constexpr uint64_t kNameRead = 160;
// The rows' items are kept in blocks of this many bytes (a whole number of items)
constexpr size_t kRowBlock = 1u << 20;
constexpr size_t kNameChars = 40;

const char* delimiterWord(uint8_t d) {
    switch (d) {
    case ',':
        return "a comma";
    case ';':
        return "a semicolon";
    case '\t':
        return "a tab";
    case '|':
        return "a pipe";
    default:
        return "";
    }
}

const char* candidateName(uint8_t d) {
    switch (d) {
    case ',':
        return "Comma";
    case ';':
        return "Semicolon";
    case '\t':
        return "Tab";
    default:
        return "Pipe";
    }
}

} // namespace

CsvIndexer::CsvIndexer(const Rope& input, ChunkSink& out, CsvOptions opt)
    : in_(input), out_(out), opt_(opt), size_(input.size()) {
    buf_.resize(kItemSize * 1024);
    // What ends a run of a field's plain characters: in a quoted field a quote, a line break or a
    // byte past ASCII (a character to check); outside one, the delimiter too
    for (int c = 0x80; c < 256; ++c) special_[c] = specialQ_[c] = 1;
    special_['"'] = special_['\r'] = special_['\n'] = 1;
    specialQ_['"'] = specialQ_['\r'] = specialQ_['\n'] = 1;
    if (opt_.delimiter) {
        decided_ = true;
        delim_ = opt_.delimiter;
        special_[delim_] = 1;
    } else if (opt_.oneColumn) {
        decided_ = true;
    }
}

std::vector<std::string> CsvIndexer::names() const {
    std::vector<std::string> out;
    out.reserve(header_.size());
    for (const Field& f : header_) {
        std::string raw(static_cast<size_t>(f.length), '\0');
        in_.read(f.offset, raw.size(), reinterpret_cast<uint8_t*>(raw.data()));
        out.push_back(csvText(raw, f.style));
    }
    return out;
}

void CsvIndexer::lineColumn(uint64_t offset, uint64_t& line, uint64_t& column) const {
    uint64_t from = bomEnd_;
    line = 1;
    if (offset >= lineStart_) {
        line = line_;
        from = lineStart_;
    } else {
        // An earlier offset (where a quoted field opened): count the line breaks from the start,
        // CR, LF and CRLF one each
        uint8_t block[65536];
        bool cr = false;
        for (uint64_t at = bomEnd_; at < offset;) {
            size_t n = static_cast<size_t>(std::min<uint64_t>(sizeof block, offset - at));
            in_.read(at, n, block);
            for (size_t i = 0; i < n; ++i) {
                uint8_t c = block[i];
                if (c == '\n' && cr) {
                    from = at + i + 1;
                } else if (c == '\r' || c == '\n') {
                    ++line;
                    from = at + i + 1;
                }
                cr = c == '\r';
            }
            at += n;
        }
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

std::string CsvIndexer::found(uint64_t at) const {
    static const char* hex = "0123456789ABCDEF";
    uint8_t c = 0;
    in_.read(at, 1, &c);
    if (c >= 0x21 && c <= 0x7E) {
        if (c == '`') return "a backtick";
        return std::string("`") + static_cast<char>(c) + "`";
    }
    if (c == ' ') return "a space";
    return std::string("0x") + hex[c >> 4] + hex[c & 15];
}

std::string CsvIndexer::expectedAfterQuote() const {
    if (!delim_) return "a line break";
    return std::string(delimiterWord(delim_)) + " or a line break";
}

std::string CsvIndexer::nameWords(const Field& f) const {
    uint64_t n = std::min(f.length, kNameRead);
    std::string raw(static_cast<size_t>(n), '\0');
    in_.read(f.offset, raw.size(), reinterpret_cast<uint8_t*>(raw.data()));
    std::string s = csvText(raw, f.style);
    size_t chars = 0, i = 0;
    for (; i < s.size(); ++i) {
        if ((static_cast<uint8_t>(s[i]) & 0xC0) != 0x80) {
            if (chars == kNameChars) break;
            ++chars;
        }
    }
    if (i < s.size() || n < f.length) return s.substr(0, i) + "\xE2\x80\xA6";
    return s;
}

void CsvIndexer::failAt(const char* name, uint64_t at,
                        std::vector<std::pair<std::string, std::string>> more) {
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

void CsvIndexer::failDetect(const csv::Detection& d) {
    std::vector<const csv::Candidate*> shown;
    for (const csv::Candidate& c : d.candidates) {
        if (!c.appears) continue;
        if (d.tie) {
            // The candidates that tie at the top
            bool top = c.scores;
            for (const csv::Candidate& o : d.candidates) {
                if (o.scores && (o.alike > c.alike || (o.alike == c.alike && o.count > c.count)))
                    top = false;
            }
            if (!top) continue;
        }
        shown.push_back(&c);
    }
    std::string words;
    for (size_t i = 0; i < shown.size(); ++i) {
        const csv::Candidate& c = *shown[i];
        if (i) words += i + 1 == shown.size() ? " and " : ", ";
        words += candidateName(c.delimiter);
        words += " (" + std::to_string(uint64_t{c.count} + 1) +
                 (c.count ? " fields in " : " field in ") + std::to_string(c.alike) + " of " +
                 std::to_string(c.records) + (c.records == 1 ? " row)" : " rows)");
    }
    ParseError e;
    // A first line with none of them reads best as one column whose values hold a delimiter (a
    // decimal comma): the words point at None
    e.name = d.tie ? "detectTie" : d.firstNone ? "detectOneColumn" : "detectNone";
    e.values = {{"candidates", words}};
    throw e;
}

void CsvIndexer::decide() {
    // The sample starts at the header's line (or the data's first line)
    uint64_t from = pos_;
    size_t n = static_cast<size_t>(std::min<uint64_t>(csv::kSampleBytes, size_ - from));
    std::vector<uint8_t> sample(n);
    in_.read(from, n, sample.data());
    csv::Detection d = csv::detect(sample.data(), n, from + n == size_, opt_.headerLine != 0);
    if (d.tie || d.none) failDetect(d);
    decided_ = true;
    delim_ = d.delimiter;
    if (delim_) special_[delim_] = 1;
}

void CsvIndexer::lineBreak(uint8_t c) {
    ++line_;
    lineStart_ = pos_ + 1;
    if (c == '\r') skipLf_ = true;
}

void CsvIndexer::beginUtf8(uint8_t c) {
    utf8Start_ = pos_;
    utf8Lo_ = 0x80;
    utf8Hi_ = 0xBF;
    if (c >= 0xC2 && c <= 0xDF) {
        utf8Left_ = 1;
    } else if (c >= 0xE0 && c <= 0xEF) {
        utf8Left_ = 2;
        if (c == 0xE0) utf8Lo_ = 0xA0;
        if (c == 0xED) utf8Hi_ = 0x9F; // no surrogates
    } else if (c >= 0xF0 && c <= 0xF4) {
        utf8Left_ = 3;
        if (c == 0xF0) utf8Lo_ = 0x90;
        if (c == 0xF4) utf8Hi_ = 0x8F; // nothing past U+10FFFF
    } else {
        failAt("badUtf8", pos_);
    }
    st_ = St::Utf8;
}

void CsvIndexer::flushBlanks() {
    // More data after blank lines: each was a row of one empty field
    std::vector<std::pair<uint64_t, uint64_t>> blanks;
    blanks.swap(blanks_);
    for (const auto& [at, line] : blanks) {
        rowOpen_ = true;
        rowStart_ = at;
        rowLine_ = line;
        if (!anyRow_) {
            anyRow_ = true;
            headerAt_ = at;
        }
        fieldStart_ = at;
        endField(at, false);
        endRow(at);
    }
}

void CsvIndexer::openRow() {
    if (rowOpen_) return;
    if (!blanks_.empty()) flushBlanks();
    rowOpen_ = true;
    rowStart_ = pos_;
    rowLine_ = line_;
    if (!anyRow_) {
        anyRow_ = true;
        headerAt_ = pos_;
    }
}

void CsvIndexer::endField(uint64_t end, bool quoted) {
    Field f;
    f.offset = fieldStart_;
    f.length = end - fieldStart_;
    f.style = quoted ? style::kDouble : style::kPlain;
    f.flags = quoted && fieldEscapes_ ? kValueEscapes : 0;
    fields_.push_back(f);
}

void CsvIndexer::writeItem(const Item& it) {
    encodeItem(it, buf_.data() + bufLen_);
    bufLen_ += kItemSize;
    if (bufLen_ == buf_.size()) {
        out_.write(buf_.data(), bufLen_);
        bufLen_ = 0;
    }
    ++written_;
}

void CsvIndexer::readHeader() {
    std::unordered_map<std::string, size_t> seen;
    // Names key the rows only as records: as lists, an empty name or one twice is just listed
    for (size_t i = 0; i < (opt_.lists ? 0 : fields_.size()); ++i) {
        const Field& f = fields_[i];
        std::string raw(static_cast<size_t>(f.length), '\0');
        in_.read(f.offset, raw.size(), reinterpret_cast<uint8_t*>(raw.data()));
        std::string name = csvText(raw, f.style);
        if (name.empty()) {
            ParseError e;
            e.name = "emptyName";
            e.values = {{"line", std::to_string(rowLine_)}, {"column", std::to_string(i + 1)}};
            throw e;
        }
        auto [at, fresh] = seen.emplace(std::move(name), i);
        if (!fresh) {
            ParseError e;
            e.name = "duplicateName";
            e.values = {{"line", std::to_string(rowLine_)},
                        {"name", nameWords(f)},
                        {"first", std::to_string(at->second + 1)},
                        {"second", std::to_string(i + 1)}};
            throw e;
        }
    }
    header_ = std::move(fields_);
    fields_.clear();
    haveHeader_ = true;
}

void CsvIndexer::endRow(uint64_t end) {
    rowOpen_ = false;
    dataEnd_ = end;
    const bool header = opt_.headerLine != 0;
    if (header && !haveHeader_) {
        headerLineRead_ = rowLine_;
        readHeader();
        return;
    }
    if (!header && !haveFirst_) {
        haveFirst_ = true;
        firstCount_ = fields_.size();
        firstLine_ = rowLine_;
    }
    size_t expected = header ? header_.size() : firstCount_;
    if (fields_.size() != expected) {
        ParseError e;
        e.name = header ? "fieldCountHeader" : "fieldCountFirst";
        e.values = {{"line", std::to_string(rowLine_)},
                    {"count", std::to_string(fields_.size())},
                    {"expected", std::to_string(expected)},
                    {header ? "headerLine" : "firstLine",
                     std::to_string(header ? headerLineRead_ : firstLine_)}};
        throw e;
    }
    uint64_t first = written_;
    for (size_t i = 0; i < fields_.size(); ++i) {
        const Field& f = fields_[i];
        Item it;
        it.kind = Kind::String;
        it.offset = f.offset;
        it.length = f.length;
        it.style = f.style;
        it.flags = f.flags;
        if (header && !opt_.lists) {
            const Field& h = header_[i];
            uint64_t delta = f.offset - h.offset;
            // A member's name is at most 4 GiB before its value (the item's 32 bits)
            if (delta > UINT32_MAX || h.length > UINT32_MAX) {
                ParseError e;
                e.name = "limitDistance";
                e.values = {{"line", std::to_string(rowLine_)}};
                e.limit = true;
                throw e;
            }
            it.keyDelta = static_cast<uint32_t>(delta);
            it.keyLength = static_cast<uint32_t>(h.length);
            it.style = static_cast<uint16_t>(it.style | (h.style << style::kKeyShift));
            if (h.flags & kValueEscapes) it.flags |= kKeyEscapes;
        }
        writeItem(it);
    }
    Item row;
    row.kind = header && !opt_.lists ? Kind::Object : Kind::Array;
    row.offset = rowStart_;
    row.length = end - rowStart_;
    row.count = static_cast<uint32_t>(fields_.size());
    row.first = fields_.empty() ? 0 : static_cast<uint32_t>(first);
    if (rowBlocks_.empty() || rowFill_ == kRowBlock) {
        rowBlocks_.emplace_back(new uint8_t[kRowBlock]);
        rowFill_ = 0;
    }
    encodeItem(row, rowBlocks_.back().get() + rowFill_);
    rowFill_ += kItemSize;
    ++rowCount_;
    fields_.clear();
}

void CsvIndexer::consume(uint8_t c) {
    switch (st_) {
    case St::Preamble:
        if (c == '\r' || c == '\n') {
            lineBreak(c);
            if (++skipped_ == opt_.headerLine - 1) st_ = St::FieldStart;
        } else if (c >= 0x80) {
            utf8Back_ = St::Preamble;
            beginUtf8(c);
        }
        return;
    case St::FieldStart:
        // A blank line past the header: a row only if more data follows
        if ((c == '\r' || c == '\n') && !rowOpen_ && (opt_.headerLine == 0 || haveHeader_)) {
            blanks_.emplace_back(pos_, line_);
            lineBreak(c);
            return;
        }
        openRow();
        fieldStart_ = pos_;
        if (c == '"') {
            fieldEscapes_ = false;
            st_ = St::Quoted;
        } else if (delim_ && c == delim_) {
            endField(pos_, false);
        } else if (c == '\r' || c == '\n') {
            endField(pos_, false);
            endRow(pos_);
            lineBreak(c);
        } else {
            st_ = St::Unquoted;
            if (c >= 0x80) {
                utf8Back_ = St::Unquoted;
                beginUtf8(c);
            }
        }
        return;
    case St::Unquoted:
        if (delim_ && c == delim_) {
            endField(pos_, false);
            st_ = St::FieldStart;
        } else if (c == '\r' || c == '\n') {
            endField(pos_, false);
            endRow(pos_);
            st_ = St::FieldStart;
            lineBreak(c);
        } else if (c == '"') {
            failAt("quoteInField", pos_);
        } else if (c >= 0x80) {
            utf8Back_ = St::Unquoted;
            beginUtf8(c);
        }
        return;
    case St::Quoted:
        if (c == '"') {
            st_ = St::QuotedQuote;
        } else if (c == '\r' || c == '\n') {
            lineBreak(c);
        } else if (c >= 0x80) {
            utf8Back_ = St::Quoted;
            beginUtf8(c);
        }
        return;
    case St::QuotedQuote:
        if (c == '"') {
            fieldEscapes_ = true;
            st_ = St::Quoted;
        } else if (delim_ && c == delim_) {
            endField(pos_, true);
            st_ = St::FieldStart;
        } else if (c == '\r' || c == '\n') {
            endField(pos_, true);
            endRow(pos_);
            st_ = St::FieldStart;
            lineBreak(c);
        } else {
            failAt("afterQuote", pos_,
                   {{"expected", expectedAfterQuote()}, {"found", found(pos_)}});
        }
        return;
    case St::Utf8:
        if (c < utf8Lo_ || c > utf8Hi_) failAt("badUtf8", utf8Start_);
        utf8Lo_ = 0x80;
        utf8Hi_ = 0xBF;
        if (--utf8Left_ == 0) st_ = utf8Back_;
        return;
    }
}

void CsvIndexer::start() {
    started_ = true;
    uint8_t head[4] = {1, 1, 1, 1};
    size_t n = in_.read(0, std::min<uint64_t>(4, size_), head);
    auto bom = [](const char* enc) {
        ParseError e;
        e.name = "notUtf8Bom";
        e.values = {{"encoding", enc}};
        throw e;
    };
    if (n >= 4 && head[0] == 0xFF && head[1] == 0xFE && head[2] == 0 && head[3] == 0)
        bom("UTF-32 LE");
    if (n >= 4 && head[0] == 0 && head[1] == 0 && head[2] == 0xFE && head[3] == 0xFF)
        bom("UTF-32 BE");
    if (n >= 2 && head[0] == 0xFF && head[1] == 0xFE) bom("UTF-16 LE");
    if (n >= 2 && head[0] == 0xFE && head[1] == 0xFF) bom("UTF-16 BE");
    if (n >= 3 && head[0] == 0xEF && head[1] == 0xBB && head[2] == 0xBF) {
        pos_ = lineStart_ = bomEnd_ = 3;
    }
    readSepLine();
    st_ = opt_.headerLine > 1 ? St::Preamble : St::FieldStart;
}

void CsvIndexer::readSepLine() {
    // "sep=", one character (1 to 4 bytes), then a line break or the end
    uint8_t s[9] = {};
    const size_t n = in_.read(pos_, std::min<uint64_t>(sizeof s, size_ - pos_), s);
    if (n < 5 || s[0] != 's' || s[1] != 'e' || s[2] != 'p' || s[3] != '=') return;
    const uint8_t lead = s[4];
    size_t len = lead < 0x80                    ? 1
                 : lead >= 0xC2 && lead <= 0xDF ? 2
                 : lead >= 0xE0 && lead <= 0xEF ? 3
                 : lead >= 0xF0 && lead <= 0xF4 ? 4
                                                : 0;
    if (!len || lead == '\r' || lead == '\n' || 4 + len > n) return;
    for (size_t i = 5; i < 4 + len; ++i) {
        if ((s[i] & 0xC0) != 0x80) return;
    }
    const size_t end = 4 + len;
    if (end < n && s[end] != '\r' && s[end] != '\n') return;
    const std::string ch(reinterpret_cast<const char*>(s + 4), len);
    uint8_t declared = 0;
    for (uint8_t d : csv::kDelimiters) {
        if (len == 1 && lead == d) declared = d;
    }
    if (!declared) {
        ParseError e;
        e.name = "sepUnknown";
        e.values = {{"found", lead == ' ' ? "a space" : "`" + ch + "`"}};
        throw e;
    }
    // A set Delimiter (or None) that differs from the file's own statement
    if (opt_.oneColumn || (opt_.delimiter && opt_.delimiter != declared)) {
        ParseError e;
        e.name = "sepConflict";
        e.values = {{"declared", delimiterWord(declared)},
                    {"set", opt_.oneColumn ? "None (one column)" : candidateName(opt_.delimiter)},
                    {"pick", candidateName(declared)}};
        throw e;
    }
    decided_ = true;
    declared_ = true;
    delim_ = declared;
    special_[delim_] = 1;
    // The line is never data: the header's line counts from the next one
    // (a declared delimiter is one byte, so its line break is within the bytes read)
    pos_ += end;
    lineOffset_ = 1;
    if (end == n) return; // the file's only line
    pos_ += s[end] == '\r' && end + 1 < n && s[end + 1] == '\n' ? 2 : 1;
    line_ = 2;
    lineStart_ = pos_;
}

void CsvIndexer::endInput() {
    switch (st_) {
    case St::Utf8:
        failAt("badUtf8", utf8Start_);
    case St::Quoted:
        failAt("unclosedQuote", fieldStart_);
    case St::QuotedQuote:
        endField(pos_, true);
        endRow(pos_);
        break;
    case St::Unquoted:
        endField(pos_, false);
        endRow(pos_);
        break;
    case St::FieldStart:
        // After a delimiter, an empty last field; after a line break (or nothing), no row
        if (rowOpen_) {
            fieldStart_ = pos_;
            endField(pos_, false);
            endRow(pos_);
        }
        break;
    case St::Preamble:
        break;
    }
    // No data at all: nothing to detect, one column
    decided_ = true;
    if (opt_.headerLine && !haveHeader_) {
        // The file's lines: its line breaks, and a last line without one
        uint64_t lines = line_ - 1 + (size_ > lineStart_ ? 1 : 0);
        ParseError e;
        e.name = "headerPast";
        // The file's own line numbers: a `sep=` line comes before the header's line 1
        e.values = {{"line", std::to_string(opt_.headerLine + lineOffset_)},
                    {"count", std::to_string(lines)}};
        throw e;
    }
    if (bufLen_) {
        out_.write(buf_.data(), bufLen_);
        bufLen_ = 0;
    }
    inputDone_ = true;
}

bool CsvIndexer::step(uint64_t bytes) {
    if (!started_) start();
    if (!inputDone_) {
        uint64_t stop = bytes >= size_ - pos_ ? size_ : pos_ + bytes;
        uint64_t before = pos_;
        while (pos_ < stop) {
            SpanPin span(in_, pos_);
            const uint8_t* d = span.data() + (pos_ - span.start());
            size_t n =
                static_cast<size_t>(std::min<uint64_t>(span.start() + span.size(), stop) - pos_);
            size_t i = 0;
            while (i < n) {
                // A CR's LF: the same line break
                if (skipLf_) {
                    skipLf_ = false;
                    if (d[i] == '\n') {
                        ++pos_;
                        ++i;
                        lineStart_ = pos_;
                        continue;
                    }
                }
                // The data's first byte: Detect reads its sample here
                if (!decided_ && st_ == St::FieldStart) decide();
                // The common runs, read without the state machine
                if (st_ == St::Unquoted || st_ == St::Quoted) {
                    const uint8_t* stopAt = st_ == St::Unquoted ? special_ : specialQ_;
                    size_t j = i;
                    while (j < n && !stopAt[d[j]]) ++j;
                    pos_ += j - i;
                    i = j;
                    if (i == n) break;
                } else if (st_ == St::Preamble) {
                    size_t j = i;
                    while (j < n && d[j] != '\r' && d[j] != '\n' && d[j] < 0x80) ++j;
                    pos_ += j - i;
                    i = j;
                    if (i == n) break;
                }
                consume(d[i]);
                ++pos_;
                ++i;
            }
        }
        if (pos_ < size_) return false;
        endInput();
        uint64_t used = pos_ - before;
        bytes = bytes > used ? bytes - used : 0;
    }
    // The rows, written after every row's fields, then the root and the trailer
    const uint64_t rowBytes = rowCount_ * kItemSize;
    uint64_t take =
        std::min<uint64_t>(rowBytes - rowsWritten_, std::max<uint64_t>(bytes, kItemSize * 1024));
    while (take) {
        size_t block = static_cast<size_t>(rowsWritten_ / kRowBlock);
        size_t at = static_cast<size_t>(rowsWritten_ % kRowBlock);
        size_t n = static_cast<size_t>(std::min<uint64_t>(take, kRowBlock - at));
        out_.write(rowBlocks_[block].get() + at, n);
        rowsWritten_ += n;
        take -= n;
        if (rowsWritten_ % kRowBlock == 0) rowBlocks_[block].reset();
    }
    if (rowsWritten_ < rowBytes) return false;
    rowBlocks_.clear();
    Item root;
    root.kind = Kind::Array;
    root.offset = anyRow_ ? headerAt_ : pos_;
    root.length = anyRow_ ? dataEnd_ - headerAt_ : 0;
    root.count = static_cast<uint32_t>(rowCount_);
    root.first = rowCount_ ? static_cast<uint32_t>(written_) : 0;
    uint8_t item[kItemSize];
    encodeItem(root, item);
    out_.write(item, sizeof item);
    Trailer t;
    t.itemCount = written_ + rowCount_ + 1;
    t.root = t.itemCount - 1;
    t.itemsOffset = size_;
    t.maxDepth = rowCount_ ? 2 : 1;
    t.format = kFormatCsv;
    uint8_t tr[kTrailerSize];
    encodeTrailer(t, tr);
    out_.write(tr, sizeof tr);
    return true;
}

} // namespace bineye::record

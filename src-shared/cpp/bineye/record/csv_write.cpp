#include "csv_write.h"

namespace bineye::record {

namespace {

// What the buffer holds before it goes to the sink
constexpr size_t kFlushAt = 64 * 1024;
// The bytes written that count as one unit of a step's work
constexpr uint64_t kBytesPerUnit = 32;

// A kind in the errors' words
std::string kindWords(const Item& it) {
    switch (it.kind) {
    case Kind::Null:
        return "null";
    case Kind::True:
        return "true";
    case Kind::False:
        return "false";
    case Kind::Number:
        return "a number";
    case Kind::String:
        return "a string";
    case Kind::Array:
        return "a list";
    case Kind::Object:
        return "a record";
    default:
        return std::string("a ") + kindName(it.kind);
    }
}

std::string indexPath(const std::string& base, uint64_t k) {
    return base + "[" + std::to_string(k) + "]";
}

bool needsQuotes(std::string_view text, uint8_t delimiter, bool first) {
    if (text.empty()) return false;
    if (text.front() == ' ' || text.back() == ' ') return true;
    // The text's first field starting with U+FEFF would read back as a byte order mark
    if (first && text.substr(0, 3) == "\xEF\xBB\xBF") return true;
    for (char c : text) {
        if (c == static_cast<char>(delimiter) || c == '"' || c == '\r' || c == '\n') return true;
    }
    return false;
}

} // namespace

void appendCsvField(std::string& out, std::string_view text, uint8_t delimiter, bool first) {
    if (!needsQuotes(text, delimiter, first)) {
        out.append(text);
        return;
    }
    out += '"';
    for (char c : text) {
        out += c;
        if (c == '"') out += '"';
    }
    out += '"';
}

std::string csvField(std::string_view text, uint8_t delimiter, bool first) {
    std::string out;
    out.reserve(text.size() + 2);
    appendCsvField(out, text, delimiter, first);
    return out;
}

CsvWriteRun::CsvWriteRun(const Reader& r, CsvWriteOptions options) : r_(r), opt_(options) {}

void CsvWriteRun::refuse(const char* name, const std::string& path, const Item& it) {
    throw CsvWriteError{name, path, kindWords(it)};
}

std::string CsvWriteRun::rowPath(uint64_t k) const {
    return indexPath("$", k);
}

void CsvWriteRun::start() {
    root_ = r_.root();
    if (root_.kind != Kind::Array) refuse("notTable", "$", root_);
    phase_ = Phase::Done;
    if (root_.count == 0) return;
    Item first = r_.child(root_, 0);
    if (first.kind == Kind::Object) {
        records_ = true;
        phase_ = Phase::Columns;
    } else if (first.kind == Kind::Array) {
        records_ = false;
        phase_ = Phase::Rows;
    } else {
        refuse("firstRow", "$[0]", first);
    }
}

int64_t CsvWriteRun::columnOf(const Item& m, size_t at) {
    const uint16_t keyStyle = style::key(m.style);
    // Most rows name their members as the first one did, in its order: CSV's with the same
    // bytes (the header's), the others with bytes alike
    const bool same = at < columnRaw_.size() && columnStyle_[at] == keyStyle &&
                      columnRaw_[at].size() == m.keyLength;
    if (same && columnAt_[at] == m.keyOffset()) return static_cast<int64_t>(at);
    r_.bytesTo(m.keyOffset(), m.keyLength, keyRaw_);
    if (same && columnRaw_[at] == keyRaw_) return static_cast<int64_t>(at);
    auto found = column_.find(r_.key(m));
    return found == column_.end() ? -1 : static_cast<int64_t>(found->second);
}

void CsvWriteRun::columnsOf(const Item& row, uint64_t k) {
    if (row.kind != Kind::Object) refuse("rowNotRecord", rowPath(k), row);
    for (uint64_t i = 0; i < row.count; ++i) {
        Item m = r_.child(row, i);
        if (m.flags & kDupShadowed) continue;
        if (m.complexKey()) throw CsvWriteError{"complexKey", rowPath(k), r_.raw(m).substr(0, 40)};
        if (columnOf(m, static_cast<size_t>(i)) >= 0) continue;
        std::string name = r_.key(m);
        if (!column_.emplace(name, columns_.size()).second) continue;
        columns_.push_back(std::move(name));
        columnRaw_.push_back(keyRaw_);
        columnAt_.push_back(m.keyOffset());
        columnStyle_.push_back(style::key(m.style));
    }
}

template <typename Path>
void CsvWriteRun::cellText(const Item& it, const Path& path) {
    text_.clear();
    switch (it.kind) {
    case Kind::Null:
        return;
    case Kind::True:
        text_ = "true";
        return;
    case Kind::False:
        text_ = "false";
        return;
    case Kind::Number:
        if (r_.format() == kFormatJson && r_.dialect() != kDialectJson5) {
            // JSON's number as written
            r_.bytesTo(it.offset, it.length, text_);
            return;
        }
        text_ = r_.numberText(it);
        if (text_.empty())
            throw CsvWriteError{"nonFinite", path(), r_.nonFiniteText(it).substr(0, 40)};
        return;
    case Kind::Object:
    case Kind::Array: {
        // A record or a list in a cell: its compact JSON, as Format JSON writes it minified
        FormatOptions o;
        o.pretty = false;
        FormatRun run(r_, o, it, path());
        try {
            while (!run.stepText(1u << 15, text_)) {
            }
        } catch (const FormatError& e) {
            throw CsvWriteError{e.name, e.path, e.text};
        }
        return;
    }
    case Kind::String:
        // The common strings read straight from their bytes: CSV's unquoted field, JSON's string
        // without escapes (its quotes left out)
        if (r_.format() == kFormatCsv && style::value(it.style) == style::kPlain) {
            r_.bytesTo(it.offset, it.length, text_);
            return;
        }
        if (r_.format() == kFormatJson && r_.dialect() != kDialectJson5 && it.style == 0 &&
            !(it.flags & kValueEscapes) && it.length >= 2) {
            r_.bytesTo(it.offset + 1, it.length - 2, text_);
            return;
        }
        text_ = r_.text(it);
        return;
    default:
        text_ = r_.text(it);
        return;
    }
}

template <typename Path>
void CsvWriteRun::putCell(const Item& it, const Path& path, bool first) {
    cellText(it, path);
    appendCsvField(buf_, text_, opt_.delimiter, first && atStart_);
}

void CsvWriteRun::lineBreak() {
    if (anyLine_) buf_ += opt_.crlf ? "\r\n" : "\n";
    anyLine_ = true;
}

void CsvWriteRun::writeRow(const Item& row, uint64_t k) {
    lineBreak();
    const size_t lineStart = buf_.size();
    size_t cells = 0;
    if (records_) {
        if (row.kind != Kind::Object) refuse("rowNotRecord", rowPath(k), row);
        slot_.resize(columns_.size());
        filled_.assign(columns_.size(), false);
        for (uint64_t i = 0; i < row.count; ++i) {
            Item m = r_.child(row, i);
            if (m.flags & kDupShadowed) continue;
            int64_t c = columnOf(m, static_cast<size_t>(i));
            if (c < 0) continue;
            slot_[static_cast<size_t>(c)] = m;
            filled_[static_cast<size_t>(c)] = true;
        }
        for (size_t c = 0; c < columns_.size(); ++c) {
            if (c) buf_ += static_cast<char>(opt_.delimiter);
            if (!filled_[c]) continue;
            putCell(slot_[c], [&] { return rowPath(k) + normalizedName(columns_[c]); }, c == 0);
        }
        cells = columns_.size();
    } else {
        if (row.kind != Kind::Array) refuse("rowNotList", rowPath(k), row);
        for (uint64_t i = 0; i < row.count; ++i) {
            if (i) buf_ += static_cast<char>(opt_.delimiter);
            putCell(r_.child(row, i), [&] { return indexPath(rowPath(k), i); }, i == 0);
        }
        cells = static_cast<size_t>(row.count);
    }
    atStart_ = false;
    // A row of one empty field: "" (an empty line at the end would read as no row)
    if (cells == 1 && buf_.size() == lineStart) buf_ += "\"\"";
}

void CsvWriteRun::flush(ChunkSink& out) {
    if (buf_.empty()) return;
    out.write(reinterpret_cast<const uint8_t*>(buf_.data()), buf_.size());
    buf_.clear();
}

bool CsvWriteRun::step(uint64_t work, ChunkSink& out) {
    if (phase_ == Phase::Start) start();
    while (work && phase_ != Phase::Done) {
        const size_t before = buf_.size();
        uint64_t cost = 1;
        switch (phase_) {
        case Phase::Columns: {
            Item row = r_.child(root_, next_);
            columnsOf(row, next_);
            cost += row.count;
            if (++next_ == root_.count) {
                next_ = 0;
                phase_ = opt_.header ? Phase::Header : Phase::Rows;
            }
            break;
        }
        case Phase::Header: {
            lineBreak();
            for (size_t c = 0; c < columns_.size(); ++c) {
                if (c) buf_ += static_cast<char>(opt_.delimiter);
                appendCsvField(buf_, columns_[c], opt_.delimiter, c == 0);
            }
            atStart_ = false;
            if (columns_.size() == 1 && columns_[0].empty()) buf_ += "\"\"";
            cost += columns_.size();
            phase_ = Phase::Rows;
            break;
        }
        default: {
            Item row = r_.child(root_, next_);
            writeRow(row, next_);
            cost += records_ ? columns_.size() : row.count;
            if (++next_ == root_.count) phase_ = Phase::Done;
            break;
        }
        }
        cost += (buf_.size() - before) / kBytesPerUnit;
        work -= std::min(work, cost);
        if (buf_.size() >= kFlushAt) flush(out);
    }
    if (phase_ == Phase::Done && opt_.endLine && anyLine_ && !ended_) {
        buf_ += opt_.crlf ? "\r\n" : "\n";
        ended_ = true;
    }
    flush(out);
    return phase_ == Phase::Done;
}

} // namespace bineye::record

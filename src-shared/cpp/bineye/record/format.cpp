#include "format.h"

namespace bineye::record {

namespace {

// What the buffer holds before it goes to the sink
constexpr size_t kFlushAt = 64 * 1024;

} // namespace

std::string jsonQuoted(std::string_view s) {
    static const char* hex = "0123456789abcdef";
    std::string out;
    out.reserve(s.size() + 2);
    out += '"';
    for (unsigned char c : s) {
        switch (c) {
        case '"':
            out += "\\\"";
            break;
        case '\\':
            out += "\\\\";
            break;
        case '\b':
            out += "\\b";
            break;
        case '\f':
            out += "\\f";
            break;
        case '\n':
            out += "\\n";
            break;
        case '\r':
            out += "\\r";
            break;
        case '\t':
            out += "\\t";
            break;
        default:
            if (c < 0x20) {
                out += "\\u00";
                out += hex[c >> 4];
                out += hex[c & 15];
            } else {
                out += static_cast<char>(c);
            }
        }
    }
    out += '"';
    return out;
}

FormatRun::FormatRun(const Reader& r, FormatOptions options)
    // JSON's and JSONC's values are JSON as written; JSON5's, and comments, are written again
    // from their text
    : r_(r),
      opt_(std::move(options)),
      json_(r.format() == kFormatJson && r.dialect() != kDialectJson5 &&
            !(r.trailer().flags & kTrailerComments)) {}

FormatRun::FormatRun(const Reader& r, FormatOptions options, const Item& start, std::string path)
    : FormatRun(r, std::move(options)) {
    start_ = start;
    fromRoot_ = false;
    base_ = std::move(path);
}

// The path of the value being written, from the stack: for an error's words
void FormatRun::refuse(const char* name, const Item& it) {
    std::string path = base_;
    for (const Frame& f : stack_) {
        if (f.k == 0) continue;
        if (f.it.kind == Kind::Object) {
            Item c = r_.child(f.it, f.k - 1);
            path += normalizedName(c.complexKey() ? std::string("") : r_.key(c));
        } else {
            path += "[" + std::to_string(f.k - 1) + "]";
        }
    }
    std::string text = r_.raw(it).substr(0, 40);
    throw FormatError{name, path, text};
}

// A scalar of a YAML or a TOML tree, as JSON writes it
void FormatRun::scalar(const Item& it) {
    switch (it.kind) {
    case Kind::Null:
        buf_ += "null";
        return;
    case Kind::True:
        buf_ += "true";
        return;
    case Kind::False:
        buf_ += "false";
        return;
    case Kind::Number: {
        std::string n = r_.numberText(it);
        if (n.empty()) refuse("nonFinite", it);
        buf_ += n;
        return;
    }
    default:
        buf_ += jsonQuoted(r_.text(it));
        return;
    }
}

void FormatRun::newline(size_t depth) {
    if (!opt_.pretty) return;
    buf_ += '\n';
    for (size_t i = 0; i < depth; ++i) buf_ += opt_.indent;
}

void FormatRun::flush(ChunkSink& out) {
    if (buf_.empty()) return;
    out.write(reinterpret_cast<const uint8_t*>(buf_.data()), buf_.size());
    buf_.clear();
}

// A value: a scalar's own bytes, or a container opened (its children follow from the stack)
void FormatRun::value(const Item& it) {
    if (!it.container()) {
        if (json_)
            buf_ += r_.raw(it);
        else
            scalar(it);
        return;
    }
    bool object = it.kind == Kind::Object;
    if (it.count == 0) {
        buf_ += object ? "{}" : "[]";
        return;
    }
    if (stack_.size() >= kMaxWalkDepth) {
        // A record Parse JSON wrote never nests this deep (its Deepest nesting is at most 4096)
        throw FormatError{"tooDeep"};
    }
    buf_ += object ? '{' : '[';
    stack_.push_back(Frame{it, 0});
}

bool FormatRun::step(uint64_t steps, ChunkSink& out) {
    if (!started_) {
        started_ = true;
        value(fromRoot_ ? r_.root() : start_);
        if (stack_.empty()) {
            flush(out);
            return true;
        }
    }
    while (steps--) {
        Frame& f = stack_.back();
        bool object = f.it.kind == Kind::Object;
        if (f.k == f.it.count) {
            stack_.pop_back();
            newline(stack_.size());
            buf_ += object ? '}' : ']';
            if (stack_.empty()) {
                flush(out);
                return true;
            }
            continue;
        }
        Item c = r_.child(f.it, f.k);
        if (f.k > 0) buf_ += ',';
        ++f.k;
        newline(stack_.size());
        // A member: its name as written (an array's item, or a synthetic list's match, has none)
        if (object && c.hasKey()) {
            if (json_) {
                buf_ += r_.bytes(c.keyOffset(), c.keyLength);
            } else {
                if (c.complexKey()) refuse("complexKey", c);
                buf_ += jsonQuoted(r_.key(c));
            }
            buf_ += opt_.pretty ? ": " : ":";
        }
        value(c); // f may be gone from here (a container pushed)
        if (buf_.size() >= kFlushAt) flush(out);
    }
    flush(out);
    return false;
}

} // namespace bineye::record

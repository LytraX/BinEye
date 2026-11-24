#include "engine/record_values.h"

#include <cstring>

namespace bm::record {

const char* misfitKind(Kind k) {
    switch (k) {
    case Kind::Null:
        return "null";
    case Kind::False:
    case Kind::True:
        return "a bool";
    case Kind::Number:
        return "a number";
    case Kind::String:
        return "a string";
    case Kind::Array:
        return "an array";
    case Kind::Object:
        return "an object";
    case Kind::Element:
        return "an element";
    case Kind::Document:
        return "the document";
    default:
        return "a node";
    }
}

namespace {

void walkText(const Reader& r, const Item& it, std::string& out, int depth) {
    if (static_cast<uint32_t>(depth) > kMaxWalkDepth) return;
    switch (it.kind) {
    case Kind::Text:
    case Kind::CData:
        out += r.text(it);
        return;
    case Kind::Element:
    case Kind::Document: {
        for (uint64_t k = it.kind == Kind::Element ? it.attrs : 0; k < it.count; ++k)
            walkText(r, r.rawItem(uint64_t{it.first} + k), out, depth + 1);
        return;
    }
    default:
        return; // comments and processing instructions aren't in an element's string-value
    }
}

const char* typeWord(ValueType t) {
    switch (t) {
    case ValueType::Text:
        return "text";
    case ValueType::Number:
        return "a number";
    case ValueType::Bool:
        return "a bool";
    default:
        return "bytes";
    }
}

} // namespace

std::string markupText(const Reader& r, const Item& it) {
    if (it.kind == Kind::Element || it.kind == Kind::Document) {
        std::string out;
        // Through rawItem, which fills an element's attributes' count
        Item raw = it;
        walkText(r, raw, out, 0);
        return out;
    }
    return r.text(it);
}

ValuesWriter::ValuesWriter(const Reader& r, Store& store, ChunkSink& out, const ValuesOptions& o)
    : r_(r), out_(out), o_(o) {
    uint8_t flags = 0;
    if (o.type == ValueType::Bytes) {
        // The source, shared: each item is its match's range in it
        out.appendShared(r.rope().slice(0, r.trailer().itemsOffset));
        flags = list::kSource;
    }
    builder_ = std::make_unique<list::Builder>(store, out, o.type, flags);
}

bool ValuesWriter::convert(const Item& it, const std::string* markupText,
                           std::vector<uint8_t>& value, ValuesMisfit& why) {
    auto kind = [&](const char* found) {
        why.why = "itemKind";
        why.values = {{"found", found}, {"want", typeWord(o_.type)}};
        return false;
    };
    auto bytesOf = [](const std::string& s) { return std::vector<uint8_t>(s.begin(), s.end()); };
    switch (o_.type) {
    case ValueType::Text:
        if (markupText) {
            value = bytesOf(*markupText);
            return true;
        }
        if (it.kind == Kind::String) {
            value = bytesOf(r_.text(it));
            return true;
        }
        if (it.kind == Kind::Number) {
            std::string t = r_.numberText(it);
            value = bytesOf(t.empty() ? r_.raw(it) : t);
            return true;
        }
        if (it.kind == Kind::True || it.kind == Kind::False) {
            value = bytesOf(it.kind == Kind::True ? "true" : "false");
            return true;
        }
        return kind(misfitKind(it.kind));
    case ValueType::Number: {
        std::string text;
        number::Options o = o_.number;
        if (markupText) {
            text = *markupText;
        } else if (it.kind == Kind::String) {
            text = r_.text(it);
        } else if (it.kind == Kind::Number) {
            // As JSON writes it, so read with JSON's own marks
            text = r_.numberText(it);
            if (text.empty()) {
                why.why = "floatRange";
                why.values = {{"text", number::quoteForMessage(r_.raw(it))}};
                return false;
            }
            o.mark = number::Mark::Dot;
            o.group = number::Group::None;
        } else {
            return kind(misfitKind(it.kind));
        }
        number::TextResult n = number::fromText(text, o);
        if (!n.why.empty()) {
            why.why = n.why;
            why.values = n.values;
            return false;
        }
        value = std::move(n.value);
        return true;
    }
    case ValueType::Bool:
        if (markupText) {
            if (*markupText == "true" || *markupText == "false") {
                value = {static_cast<uint8_t>(*markupText == "true")};
                return true;
            }
            return kind("text that isn't true or false");
        }
        if (it.kind == Kind::True || it.kind == Kind::False) {
            value = {static_cast<uint8_t>(it.kind == Kind::True)};
            return true;
        }
        return kind(misfitKind(it.kind));
    default:
        return true; // bytes: its range, added by add()
    }
}

bool ValuesWriter::add(const Item& it, const std::string* markupText, ValuesMisfit& why) {
    ++matches_;
    std::vector<uint8_t> value;
    if (!convert(it, markupText, value, why)) {
        if (!o_.skip) return false;
        if (!skipped_) firstSkipped_ = matches_;
        ++skipped_;
        return true;
    }
    if (o_.type == ValueType::Bytes) {
        builder_->add(it.offset, it.length);
        return true;
    }
    uint64_t at = out_.written();
    out_.write(value.data(), value.size());
    builder_->add(at, value.size());
    return true;
}

void ValuesWriter::finish() {
    builder_->setSkipped(skipped_, firstSkipped_);
    builder_->finish();
}

} // namespace bm::record

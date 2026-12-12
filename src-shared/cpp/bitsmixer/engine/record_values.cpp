#include "engine/record_values.h"

#include "record/fields.h"

namespace bineye::bitsmixer {

using record::Item;
using record::Kind;
using record::Reader;

namespace {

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
            value = bytesOf(t.empty() ? r_.nonFiniteText(it) : t);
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
            if (r_.format() == record::kFormatFields && o.as != number::As::Float &&
                !(it.style & record::style::kFieldComputed) &&
                record::field::isInteger(it.style & record::style::kFieldTypeMask)) {
                value = record::fieldNumberValue(it, r_.raw(it));
                return true;
            }
            // As JSON writes it, so read with JSON's own marks
            text = r_.numberText(it);
            if (text.empty()) {
                why.why = "floatRange";
                why.values = {{"text", number::quoteForMessage(r_.nonFiniteText(it))}};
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

} // namespace bineye::bitsmixer

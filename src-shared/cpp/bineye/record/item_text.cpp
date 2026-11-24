#include "record/item_text.h"

namespace bineye::record {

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

} // namespace bineye::record

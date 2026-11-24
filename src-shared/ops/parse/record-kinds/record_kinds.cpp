// Kinds of the matches (task 134, internal: the Check monitor's *is of type* on a path): the kind
// of each item a Query found, as a list of texts. A Query's matches are the children of its
// synthetic root (record.h's kSynthetic), in the query's order; any other record gives its root's
// kind alone. The names are the Check monitor's (the type picker's), by format: JSON, YAML and
// TOML have string, number, bool, null, object and array; XML and HTML have element, attribute,
// text (a CDATA section is text), comment, instruction, doctype and document. A YAML alias is its
// anchor's kind (Reader::item follows it). Read in steps; the vectors are made by
// scripts/bitsmixer/check-oracle.py (Python's json types of the same matches).
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"
#include "record/record.h"

#include <cstring>
#include <memory>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_record_kinds;

const char* kindWord(record::Kind k) {
    switch (k) {
    case record::Kind::Null:
        return "null";
    case record::Kind::False:
    case record::Kind::True:
        return "bool";
    case record::Kind::Number:
        return "number";
    case record::Kind::String:
        return "string";
    case record::Kind::Array:
        return "array";
    case record::Kind::Object:
        return "object";
    case record::Kind::Element:
        return "element";
    case record::Kind::Attribute:
        return "attribute";
    case record::Kind::Text:
    case record::Kind::CData:
        return "text";
    case record::Kind::Comment:
        return "comment";
    case record::Kind::PI:
        return "instruction";
    case record::Kind::Doctype:
        return "doctype";
    case record::Kind::Document:
    case record::Kind::Alias:
        return "document";
    }
    return "null";
}

class RecordKinds : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!reader_) {
            reader_ = std::make_unique<record::Reader>(ctx.input(spec::inputs::in).rope());
            if (!reader_->valid()) throw InputError(spec::errors::notRecord);
            root_ = reader_->root();
            synthetic_ = (root_.flags & record::kSynthetic) != 0;
            count_ = synthetic_ ? root_.count : 1;
            list_ = std::make_unique<list::Builder>(ctx.store(), ctx.out(spec::outputs::out),
                                                    ValueType::Text);
        }
        ChunkSink& out = ctx.out(spec::outputs::out);
        for (uint64_t spent = 0; at_ < count_; ++at_, spent += 32) {
            if (spent >= bytes) return false;
            if ((at_ & 4095) == 4095) ctx.checkCancel();
            record::Item it = synthetic_ ? reader_->child(root_, at_) : root_;
            const char* name = kindWord(it.kind);
            size_t n = std::strlen(name);
            uint64_t offset = out.written();
            out.write(reinterpret_cast<const uint8_t*>(name), n);
            list_->add(offset, n);
        }
        list_->finish();
        return true;
    }

private:
    std::unique_ptr<record::Reader> reader_;
    record::Item root_;
    bool synthetic_ = false;
    uint64_t count_ = 0, at_ = 0;
    std::unique_ptr<list::Builder> list_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_record_kinds, RecordKinds)

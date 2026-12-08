// Parse ASN.1 (ENGINE.md, "Parse ASN.1"): BER or DER as a record tree, each element an array item
// over its own bytes, so a Tree view's row marks them in a Hex view of the input.
//
// - Each top-level element is checked whole first (its headers, lengths, depth and the element
//   limit; pki/der.h), then written. The first is refused with its words when it can't be read; a
//   later one that can't be read starts the trailing bytes, listed as a last item with a note (a
//   bundle of DER certificates is several top-level elements).
// - Nested: an OCTET STRING's content, or a BIT STRING's after an unused-bits byte of 0, that is
//   one or more whole elements within the limits is written as children too (an extension's
//   value, a public key). The check is the same reading, so it never refuses.
// - An OID's name is OpenSSL's long name (OBJ_nid2ln), when OpenSSL knows it.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "pki/der.h"
#include "pki/oid.h"
#include "record/tree_record.h"

#include <openssl/asn1.h>
#include <openssl/err.h>
#include <openssl/objects.h>

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_asn1_parse;

constexpr uint32_t kMaxDepth = 64;
constexpr uint64_t kMaxElements = 1000000;
// The most bytes a value's hex shows; the element's range still marks them all
constexpr size_t kMaxHex = 65536;

// The trailing bytes' note: why they don't parse, in the engine's English
std::string trailingWhy(const pki::PkiError& e) {
    std::string why = e.why;
    if (why == "headerCut") return "the input ends inside an element's header";
    if (why == "tagHuge") return "a tag number is past 2^64";
    if (why == "lengthReserved") return "a length's first byte is FF, which X.690 reserves";
    if (why == "lengthHuge") return "a length is past 2^64";
    if (why == "indefinitePrimitive") return "a primitive element has an indefinite length";
    if (why == "lengthPastEnd") return "an element's length runs past the input's end";
    if (why == "lengthPastParent") return "an element's length runs past its parent's end";
    if (why == "eocMissing") return "an indefinite length has no end-of-contents";
    if (why == "depth") return "elements nest deeper than 64 levels";
    return "the element limit is reached";
}

// The name OpenSSL gives an OID (its DER element at p), or empty
std::string oidName(const uint8_t* p, size_t n) {
    const unsigned char* q = p;
    ASN1_OBJECT* o = d2i_ASN1_OBJECT(nullptr, &q, static_cast<long>(n));
    if (!o) {
        ERR_clear_error();
        return {};
    }
    int nid = OBJ_obj2nid(o);
    ASN1_OBJECT_free(o);
    if (nid == NID_undef) return {};
    const char* ln = OBJ_nid2ln(nid);
    return ln ? ln : "";
}

class Walk {
public:
    Walk(OpContext& ctx, const std::vector<uint8_t>& data, bool nested)
        : ctx_(ctx), d_(data.data()), n_(data.size()), nested_(nested) {}

    // The element at `at` checked whole, within [at, end): its total size. `count` counts the
    // elements as they'd be written. Throws PkiError
    size_t span(size_t at, size_t end, bool parent, uint32_t depth, uint64_t& count) const {
        if (depth > kMaxDepth) throw pki::PkiError("depth", {{"offset", std::to_string(at)}});
        if (++count > kMaxElements)
            throw pki::PkiError("limitElements", {{"offset", std::to_string(at)}});
        pki::Header h = pki::readHeader(d_, at, end, parent);
        size_t c = at + h.headerLength;
        if (h.indefinite) {
            size_t pos = c;
            while (true) {
                if (pos + 2 <= end && d_[pos] == 0 && d_[pos + 1] == 0) return pos + 2 - at;
                if (pos >= end) throw pki::PkiError("eocMissing", {{"offset", std::to_string(at)}});
                pos += span(pos, end, true, depth + 1, count);
            }
        }
        size_t ce = c + static_cast<size_t>(h.length);
        if (h.constructed) {
            for (size_t pos = c; pos < ce;) pos += span(pos, ce, true, depth + 1, count);
        } else if (size_t from = nestedFrom(h, c, ce); from) {
            // Nested or not by the content alone (its own count from 0), as the writing decides
            uint64_t inner = 0;
            if (nestedSeq(from, ce, depth + 1, inner)) {
                count += inner;
                if (count > kMaxElements)
                    throw pki::PkiError("limitElements", {{"offset", std::to_string(at)}});
            }
        }
        return h.headerLength + static_cast<size_t>(h.length);
    }

    // Whether [at, end) is one or more whole elements at `depth` within the limits (`count`
    // counted from its value); it grows by theirs only when it is
    bool nestedSeq(size_t at, size_t end, uint32_t depth, uint64_t& count) const {
        uint64_t c = count;
        try {
            for (size_t pos = at; pos < end;) pos += span(pos, end, true, depth, c);
        } catch (const pki::PkiError&) {
            return false;
        }
        count = c;
        return true;
    }

    // Where a primitive's nested elements would start: an OCTET STRING's content, a BIT STRING's
    // after its unused-bits byte (0). 0 when it can't hold any
    size_t nestedFrom(const pki::Header& h, size_t c, size_t ce) const {
        if (!nested_ || h.cls != pki::kUniversal || h.constructed) return 0;
        if (h.tag == 4 && ce > c) return c;
        if (h.tag == 3 && ce > c + 1 && d_[c] == 0) return c + 1;
        return 0;
    }

    void root(record::TreeBuilder& b) {
        uint64_t count = 0;
        size_t at = 0;
        while (at < n_) {
            uint64_t c = count;
            size_t total = 0;
            try {
                total = span(at, n_, false, 1, c);
            } catch (const pki::PkiError& e) {
                if (at == 0) pki::refuse(e);
                trailing(b, at, e);
                return;
            }
            count = c;
            write(b, at, n_, false, 1);
            at += total;
        }
    }

private:
    void hexOf(record::TreeBuilder& b, const uint8_t* p, size_t n) {
        b.string("hex", pki::hex(p, n < kMaxHex ? n : kMaxHex));
        if (n > kMaxHex) b.boolean("hexCut", true);
    }

    void trailing(record::TreeBuilder& b, size_t at, const pki::PkiError& e) {
        b.objectAt(at, n_ - at);
        b.boolean("trailing", true);
        b.number("offset", at);
        b.number("length", n_ - at);
        b.string("note", "These bytes after the last whole element don't parse as ASN.1: " +
                             trailingWhy(e));
        hexOf(b, d_ + at, n_ - at);
        b.end();
    }

    // The element at `at` (checked already), written; its total size
    size_t write(record::TreeBuilder& b, size_t at, size_t end, bool parent, uint32_t depth) {
        if ((++written_ & 4095) == 0) ctx_.checkCancel();
        pki::Header h = pki::readHeader(d_, at, end, parent);
        size_t c = at + h.headerLength;
        size_t total;
        uint64_t length;
        if (h.indefinite) {
            uint64_t ignored = 0;
            total = span(at, end, parent, depth, ignored);
            length = total - h.headerLength - 2;
        } else {
            length = h.length;
            total = h.headerLength + static_cast<size_t>(length);
        }
        size_t ce = c + static_cast<size_t>(length);
        b.objectAt(at, total);
        b.string("class", pki::className(h.cls));
        b.number("tag", h.tag);
        b.string("type", pki::typeName(h.cls, h.tag));
        b.boolean("constructed", h.constructed);
        b.number("offset", at);
        b.number("headerLength", h.headerLength);
        b.number("length", length);
        if (h.indefinite) b.boolean("indefinite", true);
        if (h.constructed) {
            b.beginArray("children");
            for (size_t pos = c; pos < ce;) pos += write(b, pos, ce, true, depth + 1);
            b.end();
        } else {
            value(b, h, at, c, ce, depth);
        }
        b.end();
        return total;
    }

    void value(record::TreeBuilder& b, const pki::Header& h, size_t at, size_t c, size_t ce,
               uint32_t depth) {
        const uint8_t* p = d_ + c;
        size_t n = ce - c;
        if (h.cls != pki::kUniversal) {
            hexOf(b, p, n);
            return;
        }
        switch (h.tag) {
        case 1: // BOOLEAN
            if (n == 1) {
                b.boolean("value", p[0] != 0);
            } else {
                hexOf(b, p, n);
                b.string("note", "A BOOLEAN's content is one byte");
            }
            return;
        case 5: // NULL
            if (n == 0) {
                b.null("value");
            } else {
                hexOf(b, p, n);
                b.string("note", "A NULL has no content");
            }
            return;
        case 2:  // INTEGER
        case 10: // ENUMERATED
            if (auto d = pki::integerDecimal(p, n)) b.string("value", *d);
            hexOf(b, p, n);
            if (n == 0) b.string("note", "An integer's content is at least one byte");
            if (n > pki::kMaxDecimalBytes)
                b.string("note", "Its decimal is left out: it is longer than 4,096 bytes");
            return;
        case 6:  // OBJECT IDENTIFIER
        case 13: // RELATIVE-OID
            if (n > pki::kMaxDecimalBytes) {
                hexOf(b, p, n);
                b.string("note", "Its dotted form is left out: it is longer than 4,096 bytes");
                return;
            }
            try {
                b.string("value", pki::oidDecode(p, n, h.tag == 13));
                if (h.tag == 6) {
                    std::string name = oidName(d_ + at, ce - at);
                    if (!name.empty()) b.string("name", name);
                }
            } catch (const pki::PkiError& e) {
                hexOf(b, p, n);
                b.string("note", std::string(e.why) == "empty"
                                     ? "An OID's content is at least one byte"
                                 : std::string(e.why) == "nonMinimal"
                                     ? "An arc starts with 0x80, which DER doesn't allow"
                                     : "Its last arc is cut");
            }
            return;
        case 23: // UTCTime
        case 24: // GeneralizedTime
        {
            bool ascii = true;
            for (size_t i = 0; i < n; ++i)
                if (p[i] < 0x20 || p[i] > 0x7E) ascii = false;
            if (!ascii) {
                hexOf(b, p, n);
                b.string("note", "Not a time: its bytes aren't printable ASCII");
                return;
            }
            b.string("value", std::string(reinterpret_cast<const char*>(p), n));
            if (auto iso = pki::timeIso(h.tag, p, n))
                b.string("date", *iso);
            else
                b.string("note", "Not a time this type allows");
            return;
        }
        case 3: // BIT STRING
        {
            if (n == 0) {
                b.string("hex", "");
                b.string("note", "A BIT STRING's content starts with its unused-bits byte");
                return;
            }
            b.number("unusedBits", p[0]);
            hexOf(b, p + 1, n - 1);
            if (p[0] > 7) b.string("note", "More than 7 unused bits");
            nestedChildren(b, h, c, ce, depth);
            return;
        }
        case 4: // OCTET STRING
            hexOf(b, p, n);
            nestedChildren(b, h, c, ce, depth);
            return;
        default:
            break;
        }
        if (pki::isStringType(h.tag)) {
            if (auto t = pki::stringText(h.tag, p, n)) {
                b.string("value", *t);
            } else {
                hexOf(b, p, n);
                b.string("note", std::string("Not ") + pki::universalName(h.tag) + "'s characters");
            }
            return;
        }
        hexOf(b, p, n);
    }

    void nestedChildren(record::TreeBuilder& b, const pki::Header& h, size_t c, size_t ce,
                        uint32_t depth) {
        size_t from = nestedFrom(h, c, ce);
        if (!from) return;
        uint64_t count = 0;
        if (!nestedSeq(from, ce, depth + 1, count)) return;
        b.boolean("encapsulates", true);
        b.beginArray("children");
        for (size_t pos = from; pos < ce;) pos += write(b, pos, ce, true, depth + 1);
        b.end();
    }

    OpContext& ctx_;
    const uint8_t* d_;
    size_t n_;
    bool nested_;
    uint64_t written_ = 0;
};

class ParseAsn1 : public WholeOp {
public:
    void run(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        const Rope& in = ctx.input(spec::inputs::in).rope();
        if (in.size() == 0) throw InputError(spec::errors::empty);
        std::vector<uint8_t> data(static_cast<size_t>(in.size()));
        in.read(0, data.size(), data.data());
        Walk walk(ctx, data, p.nested);
        record::TreeRecord tree(ctx.store(), in, ctx.limits.outputBudget);
        record::TreeBuilder b(tree);
        b.beginRoot(0, in.size(), true);
        walk.root(b);
        b.end();
        tree.finish(ctx.out(spec::outputs::out), b.item());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_asn1_parse, ParseAsn1)

// Parse TLV (ENGINE.md, "Parse TLV"): elements of a tag, a length and a value as a record tree,
// each an array item over its own bytes, so a Tree view's row marks them in a Hex view of the
// input. EMV's are the BER-TLV of ISO/IEC 7816-4 annex D: X.690's, but with a definite length of at
// most 4 bytes, and zeros between two elements that mean nothing. The 1995 edition's annex D.1 has
// bytes of FF there too, and neither 00 nor FF as a tag. X.690 can start a tag with FF, though, so
// here FF is padding only when it fills the rest, as in a record that was erased or not written.
//
// A wrong size or format gives lengths at random, so nothing is read past one that doesn't fit:
// it's refused. Only bytes at the end that are too few for a header are left over, and listed as
// such.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "pki/der.h"
#include "record/tree_record.h"

#include <algorithm>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_tlv_parse;

constexpr uint32_t kMaxDepth = 64;
constexpr uint64_t kMaxElements = 1000000;
constexpr size_t kMaxTag = 4; // EMV's: ISO/IEC 7816-4 has tags of up to 3 bytes
// The most bytes a value's hex shows; the element's range still marks them all
constexpr size_t kMaxHex = 65536;

// As tags are always written: 9F38
std::string upperHex(const uint8_t* p, size_t n) {
    std::string s = pki::hex(p, n);
    for (char& c : s)
        if (c >= 'a') c = static_cast<char>(c - 'a' + 'A');
    return s;
}

struct Header {
    size_t tagBytes = 0;
    size_t bytes = 0;    // the tag's and the length's
    uint64_t length = 0; // the value's
    bool cut = false;    // the bytes end inside it
};

class Walk {
public:
    Walk(OpContext& ctx, const spec::Params& p, const std::vector<uint8_t>& data)
        : ctx_(ctx),
          emv_(p.form == spec::Form::emv),
          little_(p.order == spec::Order::little),
          countsAll_(p.lengthCounts == spec::LengthCounts::all),
          tagBytes_(p.tagSize == spec::TagSize::t1   ? 1
                    : p.tagSize == spec::TagSize::t2 ? 2
                                                     : 4),
          lengthBytes_(p.lengthSize == spec::LengthSize::l1   ? 1
                       : p.lengthSize == spec::LengthSize::l2 ? 2
                                                              : 4),
          d_(data.data()),
          n_(data.size()) {}

    void elements(record::TreeBuilder& b, size_t at, size_t end, uint32_t depth) {
        while (at < end) {
            if ((++count_ & 4095) == 0) ctx_.checkCancel();
            if (count_ > kMaxElements) refuse(spec::errors::limitElements, at);
            if (emv_ && (d_[at] == 0 || (d_[at] == 0xFF && runEnd(at, end) == end))) {
                at = padding(b, at, end);
                continue;
            }
            const Header h = emv_ ? emvHeader(at, end) : fixedHeader(at, end);
            if (h.cut) {
                if (depth > 1)
                    refuse(spec::errors::headerPastParent, at, {{"end", std::to_string(end)}});
                if (!found_) refuse(spec::errors::headerCut, at);
                trailing(b, at);
                return;
            }
            if (h.length > end - at - h.bytes)
                refuse(depth > 1 ? spec::errors::lengthPastParent : spec::errors::lengthPastEnd, at,
                       {{"length", std::to_string(h.length + (countsAll_ && !emv_ ? h.bytes : 0))},
                        {"end", std::to_string(end)}});
            if (depth > kMaxDepth) refuse(spec::errors::depth, at);
            found_ = true;
            const size_t value = at + h.bytes;
            const size_t next = value + static_cast<size_t>(h.length);
            b.objectAt(at, next - at);
            tag(b, at, h.tagBytes);
            b.number("offset", at);
            b.number("headerLength", h.bytes);
            b.number("length", h.length);
            if (emv_ && (d_[at] & 0x20)) {
                b.beginArray("children");
                elements(b, value, next, depth + 1);
                b.end();
            } else {
                hexOf(b, value, next);
            }
            b.end();
            at = next;
        }
    }

private:
    Header fixedHeader(size_t at, size_t end) const {
        Header h;
        h.tagBytes = tagBytes_;
        h.bytes = tagBytes_ + lengthBytes_;
        if (end - at < h.bytes) {
            h.cut = true;
            return h;
        }
        h.length = number(at + tagBytes_, lengthBytes_);
        if (countsAll_) {
            if (h.length < h.bytes)
                refuse(spec::errors::lengthShort, at,
                       {{"length", std::to_string(h.length)}, {"header", std::to_string(h.bytes)}});
            h.length -= h.bytes;
        }
        return h;
    }

    // X.690 8.1.2 and 8.1.3, the forms EMV uses
    Header emvHeader(size_t at, size_t end) const {
        Header h;
        size_t p = at + 1;
        if ((d_[at] & 0x1F) == 0x1F) {
            do {
                if (p == end) {
                    h.cut = true;
                    return h;
                }
                if (p - at == kMaxTag) refuse(spec::errors::tagLong, at);
            } while (d_[p++] & 0x80);
        }
        h.tagBytes = p - at;
        if (p == end) {
            h.cut = true;
            return h;
        }
        const uint8_t first = d_[p++];
        size_t more = 0;
        if (first < 0x80) {
            h.length = first;
        } else if (first > 0x80 && first <= 0x84) {
            more = first & 0x7Fu;
            if (end - p < more) {
                h.cut = true;
                return h;
            }
            for (size_t i = 0; i < more; ++i) h.length = h.length << 8 | d_[p + i];
        } else if (first == 0x80) {
            refuse(spec::errors::lengthIndefinite, at);
        } else {
            refuse(spec::errors::lengthForm, at, {{"byte", upperHex(&first, 1)}});
        }
        h.bytes = p + more - at;
        return h;
    }

    uint64_t number(size_t at, size_t bytes) const {
        uint64_t v = 0;
        for (size_t i = 0; i < bytes; ++i) v = v << 8 | d_[at + (little_ ? bytes - 1 - i : i)];
        return v;
    }

    // A fixed tag is a number, in the byte order chosen; EMV's is written as its bytes are
    void tag(record::TreeBuilder& b, size_t at, size_t bytes) const {
        uint8_t t[kMaxTag];
        bytes = std::min(bytes, kMaxTag);
        for (size_t i = 0; i < bytes; ++i) t[i] = d_[at + (!emv_ && little_ ? bytes - 1 - i : i)];
        b.string("tag", upperHex(t, bytes));
        if (!emv_) b.number("tagNumber", number(at, bytes));
    }

    void hexOf(record::TreeBuilder& b, size_t at, size_t end) const {
        b.string("hex", pki::hex(d_ + at, std::min(end - at, kMaxHex)));
        if (end - at > kMaxHex) b.boolean("hexCut", true);
    }

    // Where the bytes that are the one at `at` end
    size_t runEnd(size_t at, size_t end) const {
        size_t p = at;
        while (p < end && d_[p] == d_[at]) ++p;
        return p;
    }

    size_t padding(record::TreeBuilder& b, size_t at, size_t end) const {
        const size_t p = runEnd(at, end);
        b.objectAt(at, p - at);
        b.boolean("padding", true);
        b.number("offset", at);
        b.number("length", p - at);
        b.end();
        return p;
    }

    void trailing(record::TreeBuilder& b, size_t at) const {
        b.objectAt(at, n_ - at);
        b.boolean("trailing", true);
        b.number("offset", at);
        b.number("length", n_ - at);
        b.string("note", "These bytes after the last element are too few for a tag and a length");
        hexOf(b, at, n_);
        b.end();
    }

    [[noreturn]] static void refuse(ErrorId id, size_t at, std::vector<ErrorValue> values = {}) {
        values.insert(values.begin(), {"offset", std::to_string(at)});
        throw InputError(id, std::move(values));
    }

    OpContext& ctx_;
    const bool emv_, little_, countsAll_;
    const size_t tagBytes_, lengthBytes_;
    const uint8_t* d_;
    const size_t n_;
    uint64_t count_ = 0;
    bool found_ = false; // an element was read
};

class ParseTlv : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const Rope& in = ctx.input(spec::inputs::in).rope();
        if (in.size() == 0) throw InputError(spec::errors::empty);
        std::vector<uint8_t> data(static_cast<size_t>(in.size()));
        in.read(0, data.size(), data.data());
        record::TreeRecord tree(ctx.store(), in, ctx.limits.outputBudget);
        record::TreeBuilder b(tree);
        b.beginRoot(0, in.size(), true);
        Walk(ctx, p, data).elements(b, 0, data.size(), 1);
        b.end();
        tree.finish(ctx.out(spec::outputs::out), b.item());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_tlv_parse, ParseTlv)

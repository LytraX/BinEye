// OID decode (ENGINE.md, "Keys and certificates"): DER bytes to dotted text (pki/oid.h). The
// content alone, or a whole element: the 06 tag, a length of at least 1 that covers exactly the
// rest. Auto reads an element when the bytes are one, else the content. Offsets in the words count
// the tag and length.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "pki/der.h"
#include "pki/oid.h"

#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_oid_decode;

class OidDecode : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const Rope& in = ctx.input(spec::inputs::in).rope();
        std::vector<uint8_t> bytes(static_cast<size_t>(in.size()));
        if (!bytes.empty()) in.read(0, bytes.size(), bytes.data());
        const uint8_t* p = bytes.data();
        size_t n = bytes.size();
        size_t base = 0; // the tag and length, read as an element
        auto form = spec::readParams(ctx.params).form;
        // Auto: an element when the bytes are one (06, then a length of at least 1 covering
        // exactly the rest), else the content. Content that happens to look like an element
        // (06 01 2A) reads as the element; Content only reads it as content
        bool element = form == spec::Form::element;
        if (form == spec::Form::auto_ && n >= 3 && p[0] == 0x06) {
            try {
                pki::Header h = pki::readHeader(p, 0, n, false);
                element = h.length > 0 && h.headerLength + h.length == n;
            } catch (const pki::PkiError&) {
                element = false;
            }
        }
        if (element) {
            if (n == 0) throw InputError(spec::errors::empty);
            if (p[0] != 0x06) {
                static const char* kHex = "0123456789ABCDEF";
                throw InputError(spec::errors::notOidTag,
                                 {{"byte", std::string{kHex[p[0] >> 4], kHex[p[0] & 15]}}});
            }
            pki::Header h;
            try {
                h = pki::readHeader(p, 0, n, false);
            } catch (const pki::PkiError& e) {
                std::string why = e.why;
                if (why == "headerCut") throw InputError(spec::errors::headerCut);
                if (why != "lengthPastEnd") throw InputError(spec::errors::lengthUnread);
                size_t header = p[1] < 0x80 ? 2 : 2 + (p[1] & 0x7F);
                throw InputError(
                    spec::errors::elementLength,
                    {{"length", e.values[1].second}, {"rest", std::to_string(n - header)}});
            }
            if (h.length == 0 || h.headerLength + h.length != n)
                throw InputError(spec::errors::elementLength,
                                 {{"length", std::to_string(h.length)},
                                  {"rest", std::to_string(n - h.headerLength)}});
            base = h.headerLength;
            p += h.headerLength;
            n = static_cast<size_t>(h.length);
        }
        std::string text;
        try {
            text = pki::oidDecode(p, n);
        } catch (pki::PkiError& e) {
            // Offsets in the input, the tag and length counted
            for (auto& [name, value] : e.values)
                if (name == "offset") value = std::to_string(std::stoull(value) + base);
            pki::refuse(e);
        }
        ctx.out(spec::outputs::out)
            .write(reinterpret_cast<const uint8_t*>(text.data()), text.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_oid_decode, OidDecode)

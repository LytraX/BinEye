// URL encode: percent-encoding, RFC 3986 section 2.1 (a byte as "%" and two upper-case hex
// digits) with section 2.3's unreserved characters kept, or one of the WHATWG URL Standard's
// percent-encode sets (section 1.3, "Percent-encoded bytes"):
// - the C0 control set: 0x00 to 0x1F, and every byte above 0x7E;
// - fragment: C0 and space " < > `;
// - query: C0 and space " # < >;
// - path: query and ? ^ ` { };
// - userinfo (not offered, the step to component): path and / : ; = @ [ \ ] |;
// - component: userinfo and $ % & + ,;
// - application/x-www-form-urlencoded: component and ! ' ( ) ~, with space written as +.
// The path, query and fragment sets keep %, as the standard does for text that may already be
// encoded; the others encode it, so decoding gives the bytes back.
//
// Streaming with no state: each byte is written on its own. Not seekable: an output offset
// depends on how many bytes before it were encoded.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <array>
#include <cstring>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_url_encode;

// true: the byte is encoded
std::array<bool, 256> makeSet(spec::Set set) {
    std::array<bool, 256> enc{};
    for (int b = 0; b < 256; ++b) enc[b] = b < 0x20 || b > 0x7E; // the C0 control set
    auto add = [&](const char* chars) {
        for (const char* c = chars; *c; ++c) enc[static_cast<uint8_t>(*c)] = true;
    };
    if (set == spec::Set::unreserved) {
        // RFC 3986 2.3: only ALPHA, DIGIT, - . _ ~ stay
        for (int b = 0x20; b <= 0x7E; ++b) {
            bool keep = (b >= 'A' && b <= 'Z') || (b >= 'a' && b <= 'z') ||
                        (b >= '0' && b <= '9') || b == '-' || b == '.' || b == '_' || b == '~';
            enc[b] = !keep;
        }
        return enc;
    }
    if (set == spec::Set::fragment) {
        add(" \"<>`");
        return enc;
    }
    add(" \"#<>"); // query
    if (set == spec::Set::query) return enc;
    add("?^`{}"); // path
    if (set == spec::Set::path) return enc;
    add("/:;=@[\\]|"); // userinfo
    add("$%&+,");      // component
    if (set == spec::Set::component) return enc;
    add("!'()~"); // form
    return enc;
}

class UrlEncode : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        enc_ = makeSet(p.set);
        plus_ = p.set == spec::Set::form;
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        static const char* hex = "0123456789ABCDEF";
        SinkWriter w(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i) {
            uint8_t b = piece.data[i];
            if (plus_ && b == ' ') {
                w.put('+');
            } else if (enc_[b]) {
                w.put('%');
                w.put(static_cast<uint8_t>(hex[b >> 4]));
                w.put(static_cast<uint8_t>(hex[b & 15]));
            } else {
                w.put(b);
            }
        }
        w.flush();
    }

    void end(OpContext& ctx) override { (void)ctx; }

private:
    std::array<bool, 256> enc_{};
    bool plus_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_url_encode, UrlEncode)

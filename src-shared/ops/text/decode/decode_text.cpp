// Decode text: bytes in an encoding to BitsMixer's text, UTF-8 (bitsmixer-nodes.md 1.1), written
// from the WHATWG Encoding Standard: its decoders (UTF-8, UTF-16, the single-byte indexes) and its
// "decode" algorithm's BOM sniffing; UTF-32 from the Unicode Standard (3.9, D90) as text/codec.h
// says. The codec and the tables are the engine's (text/), shared with Encode text.
//
// Streaming: the codec keeps a character split between pieces (up to 3 bytes); the BOM check
// holds the first 4 bytes until it can decide.
// - Encoding: Detect holds the first 64 KiB (or the whole input, when it's shorter),
//   picks the best of Detect encoding's candidates (text/detect.h) and decodes with it, BOM and
//   all as for a set encoding. The page shows which on the strip from a Detect encoding of its own
//   on the same input: the same bytes, the same pick.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "text/codec.h"
#include "text/detect.h"

#include <algorithm>
#include <cstring>
#include <optional>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_encoding_decode;

// The BOM at the start of `p`, and the encoding it names
struct Bom {
    size_t length = 0;
    const char* encoding = nullptr;
};

Bom sniff(const uint8_t* p, size_t n, bool utf32) {
    auto starts = [&](std::initializer_list<uint8_t> b) {
        if (n < b.size()) return false;
        return std::memcmp(p, b.begin(), b.size()) == 0;
    };
    if (utf32 && starts({0x00, 0x00, 0xFE, 0xFF})) return {4, "utf-32be"};
    if (utf32 && starts({0xFF, 0xFE, 0x00, 0x00})) return {4, "utf-32le"};
    if (starts({0xEF, 0xBB, 0xBF})) return {3, "utf-8"};
    if (starts({0xFE, 0xFF})) return {2, "utf-16be"};
    if (starts({0xFF, 0xFE})) return {2, "utf-16le"};
    return {};
}

// The encoding's own BOM, as "ignore" drops it
size_t ownBom(const text::Encoding& e, const uint8_t* p, size_t n) {
    Bom b = sniff(p, n, e.kind == text::Kind::Utf32le || e.kind == text::Kind::Utf32be);
    return b.encoding && std::strcmp(b.encoding, e.id) == 0 ? b.length : 0;
}

class DecodeText : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        p_ = spec::readParams(ctx.params);
        detect_ = p_.encoding == "detect";
        // The engine checked the id; Detect's comes from the bytes
        set_ = detect_ ? nullptr : text::findEncoding(p_.encoding);
        decoder_.reset();
        head_.clear();
        sample_.clear();
        decided_ = !detect_ && p_.bom == spec::Bom::keep;
        used_ = set_;
        if (decided_) decoder_.emplace(*set_);
        skipped_ = 0;
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        if (detect_ && !set_) {
            // The sample first: decided once it's 64 KiB, or at the end
            size_t take = std::min(piece.size, text::detect::kWindow - sample_.size());
            sample_.insert(sample_.end(), piece.data, piece.data + take);
            if (sample_.size() < text::detect::kWindow) return;
            pick(true);
            std::vector<uint8_t> held;
            held.swap(sample_);
            feed(ctx, held.data(), held.size());
            feed(ctx, piece.data + take, piece.size - take);
            return;
        }
        feed(ctx, piece.data, piece.size);
    }

    void end(OpContext& ctx) override {
        if (detect_ && !set_) {
            pick(false);
            std::vector<uint8_t> held;
            held.swap(sample_);
            feed(ctx, held.data(), held.size());
        }
        SinkWriter w(ctx.out(spec::outputs::out));
        Sink sink{this, &w};
        if (!decided_) decide(sink);
        decoder_->end(sink);
        w.flush();
    }

private:
    // Detect: the best candidate of the sample becomes the set encoding
    void pick(bool truncated) {
        text::detect::Result r = text::detect::detect(sample_.data(), sample_.size(), truncated);
        set_ = r.candidates.empty() ? text::findEncoding("utf-8") : r.candidates[0].encoding;
        used_ = set_;
        decided_ = p_.bom == spec::Bom::keep;
        if (decided_) decoder_.emplace(*set_);
    }

    void feed(OpContext& ctx, const uint8_t* data, size_t size) {
        SinkWriter w(ctx.out(spec::outputs::out));
        Sink sink{this, &w};
        const uint8_t* p = data;
        size_t n = size;
        if (!decided_) {
            // Hold up to 4 bytes: the longest BOM
            while (n && head_.size() < 4) {
                head_.push_back(*p++);
                --n;
            }
            if (head_.size() < 4) return;
            decide(sink);
        }
        decoder_->push(p, n, sink);
        w.flush();
    }

    struct Sink {
        DecodeText* op;
        SinkWriter* w;
        void codePoint(uint32_t cp) {
            uint8_t b[4];
            w->write(b, text::utf8Of(cp, b));
        }
        void invalid(const uint8_t* bytes, size_t n, uint64_t at) { op->invalid(*w, bytes, n, at); }
    };

    void decide(Sink& sink) {
        const text::Encoding* use = set_;
        size_t drop = 0;
        if (p_.bom == spec::Bom::use) {
            bool utf32 = set_->kind == text::Kind::Utf32le || set_->kind == text::Kind::Utf32be;
            Bom b = sniff(head_.data(), head_.size(), utf32);
            if (b.encoding) {
                use = text::findEncoding(b.encoding);
                drop = b.length;
            }
        } else if (p_.bom == spec::Bom::ignore) {
            drop = ownBom(*set_, head_.data(), head_.size());
        }
        decided_ = true;
        used_ = use;
        skipped_ = drop;
        decoder_.emplace(*use);
        decoder_->push(head_.data() + drop, head_.size() - drop, sink);
        head_.clear();
    }

    void invalid(SinkWriter& w, const uint8_t* bytes, size_t n, uint64_t at) {
        switch (p_.invalid) {
        case spec::Invalid::replace:
            w.write(reinterpret_cast<const uint8_t*>("\xEF\xBF\xBD"), 3);
            break;
        case spec::Invalid::escape:
            for (size_t i = 0; i < n; ++i) {
                static const char* hx = "0123456789abcdef";
                uint8_t e[4] = {'\\', 'x', static_cast<uint8_t>(hx[bytes[i] >> 4]),
                                static_cast<uint8_t>(hx[bytes[i] & 15])};
                w.write(e, 4);
            }
            break;
        case spec::Invalid::error: {
            w.flush();
            std::string hex;
            for (size_t i = 0; i < n; ++i) {
                static const char* hx = "0123456789abcdef";
                if (i) hex.push_back(' ');
                hex.push_back(hx[bytes[i] >> 4]);
                hex.push_back(hx[bytes[i] & 15]);
            }
            throw InputError(spec::errors::invalid, {{"encoding", used_ ? used_->name : set_->name},
                                                     {"bytes", hex},
                                                     {"offset", std::to_string(skipped_ + at)},
                                                     {"count", std::to_string(n)}});
        }
        }
    }

    spec::Params p_;
    const text::Encoding* set_ = nullptr;
    const text::Encoding* used_ = nullptr;
    std::optional<text::Decoder> decoder_;
    std::vector<uint8_t> head_;
    std::vector<uint8_t> sample_; // Detect's first 64 KiB, held until it picks
    bool detect_ = false;
    bool decided_ = false;
    uint64_t skipped_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_encoding_decode, DecodeText)

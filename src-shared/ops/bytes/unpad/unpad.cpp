// Unpad: removes the padding of Pad, from the last block (a whole number of blocks is required):
// - PKCS #7 (RFC 5652 section 6.3): the last byte n is 1 to k, and the last n bytes are all n;
// - ISO/IEC 7816-4: zeros back to a 0x80, inside the last block;
// - zeros: the last block's trailing zero bytes, at most k - 1 (Pad adds no more).
//
// Streaming: the last block is held back until the end, so memory stays at one block (at most
// 255 bytes) whatever the size. Not seekable: the output's size is only known at the end.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <cstring>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::bytes_pad_unpad;

class Unpad : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        p_ = spec::readParams(ctx.params);
        k_ = static_cast<size_t>(p_.block);
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        total_ += piece.size;
        const uint8_t* p = piece.data;
        size_t n = piece.size;
        if (held_ + n <= k_) {
            std::memcpy(held_bytes_ + held_, p, n);
            held_ += n;
            return;
        }
        // Everything but the last k bytes of held + piece goes out: the held bytes first
        size_t release = held_ + n - k_;
        size_t fromHeld = release < held_ ? release : held_;
        out.write(held_bytes_, fromHeld);
        std::memmove(held_bytes_, held_bytes_ + fromHeld, held_ - fromHeld);
        held_ -= fromHeld;
        size_t fromPiece = release - fromHeld;
        out.write(p, fromPiece);
        // What's left of the piece tops the held bytes up to k
        std::memcpy(held_bytes_ + held_, p + fromPiece, n - fromPiece);
        held_ += n - fromPiece;
    }

    void end(OpContext& ctx) override {
        if (total_ % k_) {
            throw InputError(spec::errors::notWholeBlocks,
                             {{"size", std::to_string(total_)}, {"block", std::to_string(k_)}});
        }
        if (total_ == 0) {
            // Nothing: zeros padding of nothing is nothing; the others always add a byte
            if (p_.scheme != spec::Scheme::zeros) throw InputError(spec::errors::badPadding);
            return;
        }
        // held_ == k_: the last block
        size_t keep = 0;
        switch (p_.scheme) {
        case spec::Scheme::pkcs7: {
            size_t n = held_bytes_[k_ - 1];
            bool ok = n >= 1 && n <= k_;
            for (size_t i = 0; ok && i < n; ++i) ok = held_bytes_[k_ - 1 - i] == n;
            if (!ok) throw InputError(spec::errors::badPadding);
            keep = k_ - n;
            break;
        }
        case spec::Scheme::iso7816: {
            size_t i = k_;
            while (i > 0 && held_bytes_[i - 1] == 0) --i;
            if (i == 0 || held_bytes_[i - 1] != 0x80) throw InputError(spec::errors::badPadding);
            keep = i - 1;
            break;
        }
        case spec::Scheme::zeros: {
            size_t i = k_;
            while (i > 1 && held_bytes_[i - 1] == 0) --i;
            keep = i;
            break;
        }
        }
        ctx.out(spec::outputs::out).write(held_bytes_, keep);
    }

private:
    spec::Params p_;
    size_t k_ = 16;
    uint8_t held_bytes_[255]{};
    size_t held_ = 0;
    uint64_t total_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_pad_unpad, Unpad)

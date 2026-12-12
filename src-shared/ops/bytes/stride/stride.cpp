#include "bm_ops_gen.h"
#include "engine/op.h"

#include <algorithm>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::bytes_range_stride;

class Stride : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        skip_ = static_cast<uint64_t>(p.offset);
        stride_ = static_cast<uint64_t>(p.n);
        length_ = static_cast<uint64_t>(p.length);
        take_ = p.mode == spec::Mode::take;
        if (!stride_) throw InputError(spec::errors::zeroStride);
        if (length_ > stride_) {
            throw InputError(spec::errors::longLength,
                             {{"length", std::to_string(length_)}, {"n", std::to_string(stride_)}});
        }
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        size_t prefix = static_cast<size_t>(std::min<uint64_t>(skip_, piece.size));
        if (prefix && !take_) out.write(piece.data, prefix);
        skip_ -= prefix;
        size_t at = prefix;
        while (at < piece.size) {
            bool selected = phase_ < length_;
            uint64_t edge = selected ? length_ : stride_;
            size_t count = static_cast<size_t>(std::min<uint64_t>(edge - phase_, piece.size - at));
            if (selected == take_) out.write(piece.data + at, count);
            at += count;
            phase_ += count;
            if (phase_ == stride_) phase_ = 0;
        }
    }

    void end(OpContext&) override {}

private:
    uint64_t skip_ = 0, stride_ = 2, length_ = 1, phase_ = 0;
    bool take_ = true;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bytes_range_stride, Stride)

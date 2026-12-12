#include "bm_ops_gen.h"
#include "core/byte_units.h"
#include "engine/op.h"

#include <string>
#include <utility>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::bits_arithmetic_add_key;

class AddKey : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        unit_ = size_t{1} << static_cast<unsigned>(p.width);
        little_ = p.order == spec::Order::little;
        subtract_ = p.mode == spec::Mode::subtract;
        key_ = std::move(p.key);
        if (key_.size() % unit_) {
            throw InputError(spec::errors::partialKey, {{"unit", std::to_string(unit_)},
                                                        {"size", std::to_string(key_.size())}});
        }
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter out(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i) {
            bytes_[held_++] = piece.data[i];
            if (held_ != unit_) continue;
            uint64_t value = byteUnits::read(bytes_, unit_, little_);
            uint64_t key = byteUnits::read(key_.data() + keyAt_, unit_, little_);
            // Unsigned arithmetic wraps at 64 bits, and writing the unit keeps its low bits.
            byteUnits::write(bytes_, unit_, little_, subtract_ ? value - key : value + key);
            out.write(bytes_, unit_);
            held_ = 0;
            keyAt_ += unit_;
            if (keyAt_ == key_.size()) keyAt_ = 0;
        }
        out.flush();
    }

    void end(OpContext&) override {
        if (held_) {
            throw InputError(spec::errors::partialInput, {{"unit", std::to_string(unit_)},
                                                          {"remaining", std::to_string(held_)}});
        }
    }

private:
    std::vector<uint8_t> key_;
    uint8_t bytes_[8]{};
    size_t unit_ = 1, held_ = 0, keyAt_ = 0;
    bool little_ = false, subtract_ = false;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(bits_arithmetic_add_key, AddKey)

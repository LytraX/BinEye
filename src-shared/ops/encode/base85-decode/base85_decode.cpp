#include "bm_ops_gen.h"
#include "core/base85.h"
#include "core/byte_units.h"
#include "engine/op.h"

#include <array>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::encode_base85_decode;

class Base85Decode : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        variant_ = p.variant;
        std::string_view alphabet;
        switch (variant_) {
        case spec::Variant::ascii85:
            alphabet = base85::ascii;
            frame_ = p.adobe ? Frame::open : Frame::plain;
            foldSpaces_ = !p.adobe && p.foldSpaces;
            break;
        case spec::Variant::z85:
            alphabet = base85::z85;
            break;
        case spec::Variant::rfc1924:
            alphabet = base85::rfc1924;
            break;
        }
        digits_.fill(-1);
        for (size_t i = 0; i < alphabet.size(); ++i) {
            digits_[static_cast<uint8_t>(alphabet[i])] = static_cast<int8_t>(i);
        }
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        SinkWriter out(ctx.out(spec::outputs::out));
        for (size_t i = 0; i < piece.size; ++i, ++offset_) {
            uint8_t c = piece.data[i];
            if (variant_ == spec::Variant::ascii85 && framing(c)) continue;
            if (variant_ == spec::Variant::ascii85 && (c == 'z' || (foldSpaces_ && c == 'y'))) {
                if (held_) fail(spec::errors::shortcut, offset_);
                uint8_t bytes[4];
                byteUnits::write(bytes, 4, false, c == 'z' ? 0 : 0x20202020);
                out.write(bytes, sizeof bytes);
                continue;
            }
            int digit = digits_[c];
            if (digit < 0) fail(spec::errors::badCharacter, offset_);
            if (!held_) groupAt_ = offset_;
            value_ = value_ * 85 + static_cast<unsigned>(digit);
            if (++held_ == 5) emit(out, 4);
        }
        out.flush();
    }

    void end(OpContext& ctx) override {
        if (frame_ != Frame::plain && frame_ != Frame::done) fail(spec::errors::frame, offset_);
        if (!held_) return;
        if (variant_ == spec::Variant::z85) fail(spec::errors::partialZ85, groupAt_);
        if (held_ == 1) fail(spec::errors::partialGroup, groupAt_);
        SinkWriter out(ctx.out(spec::outputs::out));
        // Fill omitted digits with the largest digit to recover the leading bytes.
        for (size_t i = held_; i < 5; ++i) value_ = value_ * 85 + 84;
        emit(out, held_ - 1);
        out.flush();
    }

private:
    enum class Frame { plain, open, openTilde, body, closeAngle, done };

    bool framing(uint8_t c) {
        bool space = c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\v';
        switch (frame_) {
        case Frame::plain:
            return space;
        case Frame::open:
            if (space) return true;
            if (c != '<') fail(spec::errors::frame, offset_);
            frame_ = Frame::openTilde;
            return true;
        case Frame::openTilde:
            if (c != '~') fail(spec::errors::frame, offset_);
            frame_ = Frame::body;
            return true;
        case Frame::body:
            if (c != '~') return space;
            frame_ = Frame::closeAngle;
            return true;
        case Frame::closeAngle:
            if (c != '>') fail(spec::errors::frame, offset_);
            frame_ = Frame::done;
            return true;
        case Frame::done:
            if (!space) fail(spec::errors::frame, offset_);
            return true;
        }
        return false;
    }

    void emit(SinkWriter& out, size_t length) {
        if (value_ > UINT32_MAX) fail(spec::errors::overflow, groupAt_);
        uint8_t bytes[4];
        byteUnits::write(bytes, sizeof bytes, false, value_);
        out.write(bytes, length);
        held_ = 0;
        value_ = 0;
    }

    [[noreturn]] static void fail(ErrorId id, uint64_t at) {
        throw InputError(id, {{"offset", std::to_string(at)}});
    }

    std::array<int8_t, 256> digits_{};
    spec::Variant variant_ = spec::Variant::ascii85;
    Frame frame_ = Frame::plain;
    bool foldSpaces_ = false;
    uint64_t value_ = 0, offset_ = 0, groupAt_ = 0;
    size_t held_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_base85_decode, Base85Decode)

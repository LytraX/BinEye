#pragma once
#include "date/date.h"
#include "engine/op.h"

namespace bineye::bitsmixer {

template <typename Epoch>
std::string_view epochName(Epoch epoch) {
    switch (epoch) {
    case Epoch::unixSeconds:
        return "unixSeconds";
    case Epoch::unixMilliseconds:
        return "unixMilliseconds";
    case Epoch::unixMicroseconds:
        return "unixMicroseconds";
    case Epoch::unixNanoseconds:
        return "unixNanoseconds";
    case Epoch::filetime:
        return "filetime";
    case Epoch::cocoa:
        return "cocoa";
    case Epoch::hfs:
        return "hfs";
    case Epoch::gps:
        return "gps";
    case Epoch::dos:
        return "dos";
    }
    throw date::Error("epoch");
}

class DateOp : public WholeOp {
public:
    void run(OpContext& ctx) final {
        try {
            runDate(ctx);
        } catch (const date::Error& e) {
            std::vector<ErrorValue> values;
            if (!e.detail.empty()) values.push_back({"detail", e.detail});
            throw InputError({e.key, false}, std::move(values));
        }
    }

protected:
    virtual void runDate(OpContext& ctx) = 0;

    static std::string readText(const Rope& rope) {
        std::string text(static_cast<size_t>(rope.size()), '\0');
        rope.read(0, text.size(), reinterpret_cast<uint8_t*>(text.data()));
        return text;
    }

    static number::Value readNumber(const Rope& rope) {
        auto bytes = readText(rope);
        auto result = number::read(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size());
        if (result.why == "numberKind")
            throw InputError(engine_errors::numberKind, {{"kind", std::to_string(result.kind)}});
        if (!result.why.empty()) throw InputError(engine_errors::numberInvalid);
        return std::move(result.value);
    }

    static void write(OpContext& ctx, std::string_view text) {
        ctx.out().write(reinterpret_cast<const uint8_t*>(text.data()), text.size());
    }
};

} // namespace bineye::bitsmixer

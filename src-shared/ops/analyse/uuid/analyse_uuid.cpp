#include "bm_ops_gen.h"
#include "../../date/date_op.h"
#include "record/tree_record.h"
#include "uuid/uuid.h"

#include <algorithm>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::analyse_uuid_read;
using uuid::Bytes;

std::string_view variant(const Bytes& bytes) {
    const auto flags = bytes[8];
    if ((flags & 0x80) == 0) return "NCS";
    if ((flags & 0x40) == 0) return "RFC 9562";
    if ((flags & 0x20) == 0) return "Microsoft";
    return "reserved";
}

std::string timeText(uint64_t ticks, bool unixTime) {
    const auto dayTicks = unixTime ? uuid::kUnixDayTicks : uuid::kGregorianDayTicks;
    const auto epoch = unixTime ? 0 : uuid::gregorianEpoch();
    const auto unit = unixTime ? 1000000 : 100;
    return date::iso({epoch + static_cast<int64_t>(ticks / dayTicks),
                      static_cast<int64_t>(ticks % dayTicks) * unit,
                      0,
                      {}});
}

void gregorianFields(record::TreeBuilder& out, const Bytes& bytes, int version) {
    const auto fields = std::span(bytes);
    const auto part = uuid::get(fields.subspan(6, 2)) & 0x0fff;
    const uint64_t ticks = version == 1 ? (part << 48) | (uuid::get(fields.subspan(4, 2)) << 32) |
                                              uuid::get(fields.first(4))
                                        : (uuid::get(fields.first(6)) << 12) | part;
    out.string("time", timeText(ticks, false));
    out.number("clockSequence", uuid::get(fields.subspan(8, 2)) & 0x3fff);
    out.string("node", uuid::format(fields.last(6), ":"));
    out.boolean("randomNode", (bytes[10] & 1) != 0);
}

std::string payload(const Bytes& bytes, bool unixTime) {
    // Pack the payload into consecutive hex digits, padding its first nibble on the left.
    constexpr std::string_view digits = "0123456789abcdef";
    std::string hex;
    unsigned value = 0;
    unsigned size = 2;
    for (unsigned bit = unixTime ? 52 : 0; bit < 128; ++bit) {
        if ((bit >= 48 && bit < 52) || bit == 64 || bit == 65) continue;
        value = (value << 1) | ((bytes[bit / 8] >> (7 - bit % 8)) & 1);
        if (++size == 4) {
            hex += digits[value];
            size = 0;
            value = 0;
        }
    }
    return hex;
}

void fields(record::TreeBuilder& out, const Bytes& bytes) {
    const auto kind = variant(bytes);
    out.string("canonical", uuid::format(bytes, "-"));
    out.string("variant", kind);
    out.string("bytes", uuid::format(bytes));
    if (std::ranges::all_of(bytes, [](auto b) { return b == 0; })) {
        out.string("version", "Nil");
    } else if (std::ranges::all_of(bytes, [](auto b) { return b == 255; })) {
        out.string("version", "Max");
    } else if (kind != "RFC 9562") {
        out.null("version");
    } else {
        const auto version = bytes[6] >> 4;
        out.integer("version", version);
        switch (version) {
        case 1:
        case 6:
            gregorianFields(out, bytes, version);
            break;
        case 3:
        case 5:
            out.string("hash", version == 3 ? "MD5" : "SHA-1");
            out.string("name", "The name cannot be recovered from the UUID");
            break;
        case 4:
            out.string("randomBits", payload(bytes, false));
            break;
        case 7:
            out.string("time", timeText(uuid::get(std::span(bytes).first(6)), true));
            out.string("randomBits", payload(bytes, true));
            break;
        case 8:
            out.string("customBits", payload(bytes, false));
            break;
        }
    }
}

class AnalyseUuid : public DateOp {
    void runDate(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const auto& source = ctx.input().rope();
        Bytes bytes;
        switch (uuid::read(readText(source), bytes)) {
        case uuid::Read::ok:
            break;
        case uuid::Read::length:
            throw InputError(spec::errors::length);
        case uuid::Read::character:
            throw InputError(spec::errors::character);
        case uuid::Read::brace:
            throw InputError(spec::errors::brace);
        }
        if (p.byteOrder == spec::ByteOrder::microsoft) {
            std::reverse(bytes.begin(), bytes.begin() + 4);
            std::reverse(bytes.begin() + 4, bytes.begin() + 6);
            std::reverse(bytes.begin() + 6, bytes.begin() + 8);
        }
        record::TreeRecord tree(ctx.store(), source, ctx.limits.outputBudget);
        record::TreeBuilder out(tree);
        out.beginRoot(0, source.size());
        fields(out, bytes);
        out.end();
        tree.finish(ctx.out(), out.item());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(analyse_uuid_read, AnalyseUuid)

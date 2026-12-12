#include "bm_ops_gen.h"
#include "../../date/date_op.h"
#include "hash/digest.h"
#include "uuid/uuid.h"

#include <blake3.h>
#include <algorithm>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::generate_uuid_make;
using Version = spec::Version;
using Form = spec::Form;
using uuid::Bytes;

bool timeBased(Version version) {
    return version == Version::v1 || version == Version::v6 || version == Version::v7;
}

uint64_t timeField(std::string_view text, Version version, uint64_t count) {
    if (text.empty()) throw InputError(spec::errors::emptyTime);
    const bool unixTime = version == Version::v7;
    const auto precision = unixTime ? spec::errors::v7Precision : spec::errors::timePrecision;
    date::Date value;
    try {
        value = date::wire(text);
    } catch (const date::Error& e) {
        if (std::string_view(e.key) == "precision") throw InputError(precision);
        throw;
    }
    if (!value.offset) throw InputError(spec::errors::timeOffset);
    value = date::convertOffset(value, "UTC");
    const auto unit = unixTime ? 1000000 : 100;
    if (value.nano % unit != 0) throw InputError(precision);
    const auto days = value.day - (unixTime ? 0 : uuid::gregorianEpoch());
    const auto dayTicks = unixTime ? uuid::kUnixDayTicks : uuid::kGregorianDayTicks;
    const auto limit = unixTime ? uuid::kUnixMax : uuid::kGregorianMax - (count - 1);
    if (days < 0 || static_cast<uint64_t>(days) > limit / dayTicks)
        throw InputError(spec::errors::timeRange);
    const auto ticks = static_cast<uint64_t>(days) * dayTicks + value.nano / unit;
    if (ticks > limit) throw InputError(spec::errors::timeRange);
    return ticks;
}

Bytes namespaceBytes(std::string name) {
    for (auto& c : name)
        if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
    // RFC 9562 Section 6.6 and the IANA registry define these namespace UUIDs.
    constexpr std::array<std::string_view, 4> names{"dns", "url", "oid", "x.500"};
    constexpr std::array<uint8_t, 4> octets{0x10, 0x11, 0x12, 0x14};
    Bytes bytes{};
    const auto found = std::find(names.begin(), names.end(), name);
    if (found != names.end()) {
        uuid::read("6ba7b810-9dad-11d1-80b4-00c04fd430c8", bytes);
        bytes[3] = octets[found - names.begin()];
    } else if (uuid::read(name, bytes) != uuid::Read::ok) {
        throw InputError(spec::errors::namespaceInvalid);
    }
    return bytes;
}

Bytes named(std::string nameSpace, std::span<const uint8_t> name, Version version) {
    const auto ns = namespaceBytes(std::move(nameSpace));
    hash::Digest hash(version == Version::v3 ? "MD5" : "SHA1");
    hash.update(ns.data(), ns.size());
    if (!name.empty()) hash.update(name.data(), name.size());
    const auto digest = hash.final();
    Bytes bytes;
    std::copy_n(digest.begin(), bytes.size(), bytes.begin());
    uuid::layout(bytes, version == Version::v3 ? 3 : 5);
    return bytes;
}

blake3_hasher seedStream(std::string_view seed) {
    Bytes bytes;
    if (seed.empty()) throw InputError(spec::errors::emptySeed);
    if (seed.size() != bytes.size() * 2) throw InputError(spec::errors::seedLength);
    for (size_t i = 0; i < bytes.size(); ++i)
        if (!uuid::readByte(seed.substr(i * 2, 2), bytes[i]))
            throw InputError(spec::errors::seedCharacter);
    blake3_hasher stream;
    blake3_hasher_init(&stream);
    blake3_hasher_update(&stream, bytes.data(), bytes.size());
    return stream;
}

void setGregorianTime(Bytes& bytes, uint64_t ticks, Version version) {
    auto fields = std::span(bytes);
    if (version == Version::v1) {
        uuid::put(fields.first(4), ticks);
        uuid::put(fields.subspan(4, 2), ticks >> 32);
        uuid::put(fields.subspan(6, 2), ticks >> 48);
        uuid::layout(bytes, 1);
    } else {
        uuid::put(fields.first(6), ticks >> 12);
        uuid::put(fields.subspan(6, 2), ticks & 0x0fff);
        uuid::layout(bytes, 6);
    }
}

std::string render(const Bytes& bytes, Form form) {
    if (form == Form::hex) return uuid::format(bytes);
    auto canonical = uuid::format(bytes, "-", form == Form::uppercase);
    if (form == Form::braced) return "{" + canonical + "}";
    if (form == Form::urn) return "urn:uuid:" + canonical;
    return canonical;
}

class GenerateUuid : public DateOp {
    void runDate(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const auto count = static_cast<uint64_t>(p.count);
        const auto v = p.version;
        const auto ticks = timeBased(v) ? timeField(p.time, v, count) : 0;
        Bytes bytes{};
        blake3_hasher stream{};
        if (v == Version::max) {
            bytes.fill(255);
        } else if (v == Version::v3 || v == Version::v5) {
            bytes = named(p.namespaceId, p.name, v);
        } else if (v != Version::nil) {
            stream = seedStream(p.seed);
            if (v == Version::v1 || v == Version::v6) {
                blake3_hasher_finalize(&stream, bytes.data() + 8, 8);
                bytes[10] |= 1;
            } else if (v == Version::v7) {
                blake3_hasher_finalize(&stream, bytes.data(), bytes.size());
                uuid::put(std::span(bytes).first(6), ticks);
                uuid::layout(bytes, 7);
            }
        }

        SinkWriter out(ctx.out(spec::outputs::out));
        SinkWriter raw(ctx.out(spec::outputs::bytes));
        for (uint64_t i = 0; i < count; ++i) {
            if ((i & 1023) == 0) ctx.checkCancel();
            if (v == Version::v1 || v == Version::v6) {
                setGregorianTime(bytes, ticks + i, v);
            } else if (v == Version::v4 || v == Version::v8) {
                blake3_hasher_finalize_seek(&stream, i * bytes.size(), bytes.data(), bytes.size());
                uuid::layout(bytes, v == Version::v4 ? 4 : 8);
            } else if (v == Version::v7 && i != 0 && !uuid::incrementRandom(bytes)) {
                throw InputError(spec::errors::randomOverflow);
            }
            if (i != 0) out.put('\n');
            const auto line = render(bytes, p.form);
            out.write(reinterpret_cast<const uint8_t*>(line.data()), line.size());
            auto ordered = bytes;
            if (p.byteOrder == spec::ByteOrder::microsoft) uuid::reverseGuidFields(ordered);
            raw.write(ordered.data(), ordered.size());
        }
        out.flush();
        raw.flush();
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(generate_uuid_make, GenerateUuid)

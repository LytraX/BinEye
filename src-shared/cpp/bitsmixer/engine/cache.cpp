#include "cache.h"

#include <cstring>

namespace bineye::bitsmixer {

namespace {

void addParam(KeyHasher& h, const ParamSpec& p, const ParamValue& v) {
    switch (p.type) {
    case ParamType::Bool:
        h.add(uint64_t{v.b});
        break;
    case ParamType::Int:
        h.add(static_cast<uint64_t>(v.i));
        break;
    case ParamType::Number: {
        uint64_t bits;
        static_assert(sizeof bits == sizeof v.d);
        std::memcpy(&bits, &v.d, sizeof bits);
        h.add(bits);
        break;
    }
    case ParamType::Bytes:
        h.add(static_cast<uint64_t>(v.bytes.size()));
        h.add(v.bytes.data(), v.bytes.size());
        break;
    default: // an enum as its value id; text, regex, encoding, range as given
        h.add(v.s);
        break;
    }
}

bool sameValue(const ParamSpec& p, const ParamValue& v, const ParamValue& w) {
    switch (p.type) {
    case ParamType::Bool:
        return v.b == w.b;
    case ParamType::Int:
        return v.i == w.i;
    case ParamType::Number:
        return v.d == w.d;
    case ParamType::Bytes:
        return v.bytes == w.bytes;
    default:
        return v.s == w.s;
    }
}

void addRaw(KeyHasher& h, const RawParam& r) {
    h.add(static_cast<uint64_t>(r.kind));
    h.add(uint64_t{r.b}).add(static_cast<uint64_t>(r.i));
    uint64_t bits;
    std::memcpy(&bits, &r.d, sizeof bits);
    h.add(bits).add(r.s);
    h.add(static_cast<uint64_t>(r.bytes.size())).add(r.bytes.data(), r.bytes.size());
    // A value past INT64_MAX; only then, so every other key is as it was
    if (r.kind == RawParam::Kind::UInt) h.add(r.u);
}

} // namespace

ValueKey opRunKey(const OpSpec& spec, ChunkHashAlgo algo, const RawParams& params,
                  const std::vector<KeyInput>& inputs, const EffectiveLimits& limits,
                  const RunTypes& types) {
    KeyHasher h;
    h.add(std::string("bm.op")).add(spec.id).add(static_cast<uint64_t>(spec.version));
    // The descriptions' versions; only then, so every other key is as it was
    if (!spec.formats.empty()) h.add(std::string("formats")).add(spec.formats);
    h.add(static_cast<uint64_t>(algo));
    uint64_t ratio;
    std::memcpy(&ratio, &limits.outputRatio, sizeof ratio);
    h.add(std::string("limits")).add(ratio).add(static_cast<uint64_t>(limits.outputAbsolute));
    h.add(static_cast<uint64_t>(limits.timeMs));
    auto wired = [&](const std::string& id) {
        for (auto& in : inputs) {
            if (in.id == id && in.present) return true;
        }
        return false;
    };
    // The parameters a wire overrides don't count: their input's key does
    RawParams given;
    for (auto& [name, value] : params) {
        if (!wired(name)) given[name] = value;
    }
    try {
        ParamSet set = ParamSet::validate(spec, given);
        h.add(std::string("params"));
        for (size_t i = 0; i < spec.params.size(); ++i) {
            const ParamSpec& p = spec.params[i];
            if (wired(p.id)) continue;
            if (p.visibleParam >= 0) {
                auto on = static_cast<size_t>(p.visibleParam);
                bool shown = false;
                for (const ParamValue& w : p.visibleIn)
                    shown = shown || sameValue(spec.params[on], set.at(on), w);
                if (!shown) continue; // hidden
            }
            h.add(p.id);
            addParam(h, p, set.at(i));
        }
    } catch (const OpError&) {
        // Refused parameters: keyed as given; the run ends in the same error
        h.add(std::string("raw"));
        for (auto& [name, value] : given) {
            h.add(name);
            addRaw(h, value);
        }
    }
    h.add(std::string("inputs"));
    for (auto& in : inputs) {
        h.add(in.id).add(uint64_t{in.present});
        if (in.present) h.add(in.key);
    }
    h.add(std::string("types")).add(uint64_t{types.inputs.size()});
    for (auto t : types.inputs) h.add(static_cast<uint64_t>(t));
    for (auto& t : types.outputs) h.add(static_cast<uint64_t>(t.base)).add(uint64_t{t.list});
    h.add(std::string("lists"));
    for (auto& port : types.lifted) h.add(port);
    h.add(std::string("whole"));
    for (auto& port : types.listParams) h.add(port);
    if (types.part >= 0) h.add(std::string("apart")).add(static_cast<uint64_t>(types.part));
    return h.finish();
}

ValueKey outputKey(const ValueKey& run, size_t port) {
    KeyHasher h;
    h.add(std::string("bm.out")).add(run).add(static_cast<uint64_t>(port));
    return h.finish();
}

ValueKey contentKey(const Rope& value) {
    KeyHasher h;
    h.add(std::string("bm.content")).add(value.key()).add(value.size());
    return h.finish();
}

} // namespace bineye::bitsmixer

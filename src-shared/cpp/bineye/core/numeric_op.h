#pragma once
// The Math ops' shared reading and writing (task 133): a number input read for numeric.h, a
// result written, and the kind table's "not yet" (a decimal) refused as every reader refuses it.
#include "core/errors.h"
#include "core/numeric.h"
#include "core/chunk_sink.h"
#include "core/value.h"

#include <string>
#include <vector>

namespace bineye::numeric {

inline Num readInput(const Value& v) {
    std::vector<uint8_t> bytes(static_cast<size_t>(v.size()));
    if (!bytes.empty()) v.read(0, bytes.size(), bytes.data());
    Num n;
    unsigned kind = 0;
    std::string why = read(bytes.data(), bytes.size(), n, kind);
    if (why == "numberKind")
        throw InputError(engine_errors::numberKind, {{"kind", std::to_string(kind)}});
    if (!why.empty()) throw InputError(engine_errors::numberInvalid, {});
    return n;
}

inline void writeOutput(ChunkSink& out, const Num& n) {
    std::vector<uint8_t> v = write(n);
    out.write(v.data(), v.size());
}

inline Num floatNum(uint64_t bits) {
    Num n;
    n.kind = number::Kind::Float;
    n.width = 64;
    n.f = bits;
    return n;
}

// A decimal meeting anything: the kind table's "not yet" (no decimal is made yet, so a reader
// refuses it first; this is the table's row for when one is)
inline void refuseNotYet() {
    throw InputError(engine_errors::numberKind, {{"kind", "2"}});
}

} // namespace bineye::numeric

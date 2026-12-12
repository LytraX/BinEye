// The number reader and the number bridges: a libFuzzer target. The fuzzer's bytes: a
// mode byte and two parameter bytes, then the rest.
//
// - Mode 0, the reader: the rest as a text, read with marks, a group and As from the parameter
//   bytes. No crash; a number it reads, written by Number to text (base 10, Shortest, the same
//   marks) and read again, is the same number (the round trip: a float's bits, an integer's value).
// - Mode 1, Read number then Write number: the rest as bytes, read at an offset as a type, signed
//   or not, in a byte order; written back with the same parameters, it gives the bytes it read
//   (an int24 too; a float32's NaN keeps its payload).
// - Mode 2, Number to text on any number value made from the rest (an integer of a width, or a
//   float's bits) with any base, decimals, marks and prefix: no crash, valid UTF-8, never empty.
// The rules: no crash, no leak, no hang (libFuzzer's -timeout), and the round trips above.
#include "engine/list.h"
#include "core/number.h"
#include "core/number_text.h"
#include "core/numeric.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "number: %s\n", what);
    std::abort();
}

Store* gStore = nullptr;
void closeStore() {
    if (gStore && gStore->stats().chunksLive == 0) {
        delete gStore;
        gStore = nullptr;
    }
}
Store& store() {
    static Store* s = [] {
        StoreConfig c;
        c.memoryBudget = 32u << 20;
        c.chunkSize = 4u << 10;
        c.spillLimit = 64u << 20;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

std::vector<uint8_t> readAll(const Rope& r) {
    std::vector<uint8_t> b(static_cast<size_t>(r.size()));
    if (!b.empty()) r.read(0, b.size(), b.data());
    return b;
}

// The op on one input; false when it refuses (an input error or a limit, never anything else)
bool run(const char* id, const RawParams& params, const std::vector<uint8_t>& in,
         std::vector<uint8_t>& out) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    RunInputs ri;
    ri["in"] = ropeFromBytes(store(), in.data(), in.size());
    try {
        out = readAll(runOp(store(), *op, params, ri).outputs.at(0));
        return true;
    } catch (const OpError& e) {
        if (e.kind() != OpError::Kind::Input && e.kind() != OpError::Kind::Limit)
            fail("neither an input error nor a limit");
        return false;
    }
}

const char* kTypes[] = {"int8", "int16", "int24", "int32", "int64", "int128", "float32", "float64"};
const size_t kSizes[] = {1, 2, 3, 4, 8, 16, 4, 8};

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 3) return 0;
    uint8_t mode = data[0] % 3, a = data[1], b = data[2];
    std::vector<uint8_t> rest(data + 3, data + size);
    if (mode == 0) {
        number::Options o;
        o.mark = a & 1 ? number::Mark::Comma : number::Mark::Dot;
        o.group = static_cast<number::Group>((a >> 1) % 6);
        o.as = static_cast<number::As>((a >> 4) % 3);
        std::string text(rest.begin(), rest.end());
        if (!list::validUtf8(rest.data(), rest.size())) return 0;
        number::TextResult r = number::fromText(text, o);
        if (!r.why.empty()) return 0;
        number::ReadResult v = number::read(r.value);
        if (!v.why.empty()) fail("the reader wrote a value it can't read");
        if (v.value.widthChosen) fail("a width was chosen by the text reader");
        number::TextOptions to;
        to.mark = o.mark;
        to.group = o.group;
        std::string out;
        if (!number::toText(v.value, to, out).empty()) return 0; // the same marks: refused alike
        number::Options back = o;
        back.as = v.value.kind == number::Kind::Float ? number::As::Float : number::As::Integer;
        number::TextResult again = number::fromText(out, back);
        if (v.value.kind == number::Kind::Float && !std::isfinite(v.value.f)) return 0;
        if (!again.why.empty()) fail("Number to text wrote what the reader refuses");
        if (number::text(again.value) != number::text(r.value) ||
            (v.value.kind == number::Kind::Float && again.value != r.value))
            fail("the round trip through Number to text changed the number");
        return 0;
    }
    if (mode == 1) {
        size_t t = a % 8;
        bool isSigned = a & 8, big = a & 16;
        uint64_t offset = b % 8;
        RawParams p{{"type", RawParam::ofString(kTypes[t])},
                    {"isSigned", RawParam::ofBool(isSigned)},
                    {"order", RawParam::ofString(big ? "big" : "little")}};
        RawParams rp = p;
        rp["offset"] = RawParam::ofInt(static_cast<int64_t>(offset));
        std::vector<uint8_t> num, bytes;
        if (!run("bridge.number.read", rp, rest, num)) {
            if (offset + kSizes[t] <= rest.size()) fail("Read number refused enough bytes");
            return 0;
        }
        auto read = number::read(num);
        if (!read.why.empty() || (t < 6 && !read.value.widthChosen))
            fail("Read number didn't write a number at the chosen width");
        if (!run("bridge.number.write", p, num, bytes)) fail("Write number refused what was read");
        std::vector<uint8_t> want(rest.begin() + static_cast<long>(offset),
                                  rest.begin() + static_cast<long>(offset + kSizes[t]));
        if (bytes != want) fail("Write number of Read number isn't the bytes read");
        return 0;
    }
    // Mode 2: a number value from the bytes
    std::vector<uint8_t> value;
    if (a & 1) {
        uint64_t bits = 0;
        for (size_t i = 0; i < 8 && i < rest.size(); ++i) bits |= uint64_t{rest[i]} << (8 * i);
        value = number::writeFloatBits(bits);
    } else {
        unsigned width = 8u << ((a >> 1) % 8);
        std::vector<uint8_t> twos(width / 8, 0);
        for (size_t i = 0; i < twos.size() && i < rest.size(); ++i) twos[i] = rest[i];
        value = number::integerAt(twos.data(), width, (a >> 4) & 1, (a >> 5) & 1);
        if (a & 0x40) {
            value[1] |= static_cast<uint8_t>(4u << (b % 6));
            if (number::read(value).why != "numberInvalid")
                fail("an unknown integer flag was accepted");
            return 0;
        }
    }
    static const char* bases[] = {"dec", "hex", "bin", "oct"};
    static const char* groups[] = {"none", "comma", "dot", "space", "apostrophe", "underscore"};
    RawParams p{{"base", RawParam::ofString(bases[b % 4])},
                {"decimals", RawParam::ofString((b >> 2) & 1 ? "fixed" : "shortest")},
                {"places", RawParam::ofInt((b >> 3) % 21)},
                {"mark", RawParam::ofString((a >> 5) & 1 ? "comma" : "dot")},
                {"group", RawParam::ofString(groups[(a >> 6) % 4 + ((b >> 7) & 1) * 2 % 6])},
                {"prefix", RawParam::ofBool((b >> 6) & 1)}};
    std::vector<uint8_t> out;
    if (run("bridge.number.to-text", p, value, out)) {
        if (out.empty()) fail("Number to text wrote nothing");
        if (!list::validUtf8(out.data(), out.size())) fail("Number to text isn't UTF-8");
    }
    return 0;
}

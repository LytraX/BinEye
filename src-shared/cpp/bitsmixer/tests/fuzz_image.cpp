// The image value: a libFuzzer target. The fuzzer's bytes: 24 of choices, then a body. The choices
// make a trailer that often fits the body (a format, small sides, a row's padding, a palette) and
// can then break one byte of it, so both the readers' checks and the readers get hostile values. A
// wrong size read as true would be a read past the body, which AddressSanitizer sees. The rules: no
// crash, no leak, no hang, and:
// - an image is refused by every op that reads one, or by none, whatever pieces it lies in;
// - the ops run in steps, and on a rope cut at places, give the same bytes or the same error;
// - the tiles hold the pixels RowReader gives, whole or by a window;
// - Pixels to bytes gives a part of the value;
// - Make image's value is one this reads, over the bytes it was given.
#include "core/errors.h"
#include "core/store.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "image/pixels.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

using Bytes = std::vector<uint8_t>;

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "image: %s\n", what);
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
        c.memoryBudget = 256u << 20;
        c.chunkSize = 4u << 10;
        c.spillLimit = 64u << 20;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

struct Out {
    Bytes value;
    std::string error;
    bool operator==(const Out& o) const { return value == o.value && error == o.error; }
};

Rope ropeOf(const Bytes& in, size_t cut) {
    std::vector<size_t> cuts;
    if (cut && cut < in.size()) cuts.push_back(cut);
    return ropeFromBytesCut(store(), in.data(), in.size(), cuts);
}

Out run(const char* id, const RawParams& params, const Rope& in, uint64_t step) {
    Out r;
    RunInputs inputs;
    inputs["in"] = in;
    RunOptions o;
    o.stepBytes = step;
    try {
        const Rope out = runOp(store(), *findOp(id), params, inputs, o).outputs.at(0);
        r.value.resize(static_cast<size_t>(out.size()));
        if (!r.value.empty()) out.read(0, r.value.size(), r.value.data());
    } catch (const OpError& e) {
        r.error = e.id().name;
        for (auto& v : e.values()) r.error += " " + v.name + "=" + v.value;
    }
    return r;
}

void checkReaders(const Bytes& value, size_t cut) {
    const Rope whole = ropeOf(value, 0), pieces = ropeOf(value, cut);
    const auto info = image::readInfo(whole);
    // A picture of zeros can be far larger than its bytes only with rows that lie on one another,
    // which readInfo refuses, so the sizes stay near the body's
    if (info && uint64_t{info->width} * info->height > value.size() * 8)
        fail("more pixels than the bytes hold");
    Out tiles;
    for (const char* id :
         {"image.raw.to-bytes", "image.file.encode", "image.view.fit", "image.view.tiles"}) {
        const Out a = run(id, {}, whole, 0);
        if (!(a == run(id, {}, pieces, 1 + cut * 7))) fail("in steps and pieces, another result");
        if (info.has_value() == (a.error.rfind("imageInvalid", 0) == 0))
            fail("an op and the reader don't agree on what an image is");
        if (!std::strcmp(id, "image.view.tiles")) tiles = a;
    }
    if (!info || !tiles.error.empty()) return;
    image::RowReader reader(pieces);
    const uint32_t across = (info->width + 255) / 256;
    Bytes px(size_t{info->width} * 4);
    for (uint32_t y = 0; y < info->height; ++y) {
        reader.rgba8(y, 0, info->width, px.data());
        for (uint32_t x = 0; x < info->width; ++x) {
            const size_t at =
                ((size_t{y} / 256 * across + x / 256) * 65536 + y % 256 * 256 + x % 256) * 4;
            if (std::memcmp(&tiles.value.at(at), &px[size_t{x} * 4], 4) != 0)
                fail("a tile's pixel isn't the picture's");
        }
    }
    RunInputs in;
    in["in"] = pieces;
    const uint64_t offset = cut * 977 % tiles.value.size();
    const uint64_t n = std::min<uint64_t>(5000, tiles.value.size() - offset);
    const auto part = runFrom(store(), *findOp("image.view.tiles"), {}, in, offset, n);
    if (!part) fail("the tiles gave no window");
    Bytes got(static_cast<size_t>(part->size()));
    part->read(0, got.size(), got.data());
    if (got.size() != n || std::memcmp(got.data(), &tiles.value[static_cast<size_t>(offset)], n))
        fail("a window of the tiles isn't their bytes");
}

void checkMake(const uint8_t* c, const Bytes& body, size_t cut) {
    static const char* const kFormats[] = {"bgra",   "rgba",  "bgr",      "rgb",      "rgb565",
                                           "rgb555", "grey8", "grey16le", "grey16be", "grey1"};
    static const char* const kStrides[] = {"auto", "four", "fixed"};
    const RawParams params{{"format", RawParam::ofString(kFormats[c[0] % 10])},
                           {"alpha", RawParam::ofBool(c[1] & 1)},
                           {"bottomUp", RawParam::ofBool(c[1] & 2)},
                           {"width", RawParam::ofInt(1 + c[2])},
                           {"height", RawParam::ofString(c[1] & 4 ? "fixed" : "auto")},
                           {"rows", RawParam::ofInt(1 + c[3])},
                           {"stride", RawParam::ofString(kStrides[c[4] % 3])},
                           {"rowBytes", RawParam::ofInt(1 + c[5] * 4)}};
    const Out a = run("image.raw.make", params, ropeOf(body, 0), 0);
    if (!(a == run("image.raw.make", params, ropeOf(body, cut), 0)))
        fail("made of pieces, another");
    if (!a.error.empty()) return;
    const auto info = image::readInfo(ropeOf(a.value, 0));
    if (!info) fail("Make image made something else");
    const size_t used = a.value.size() - image::kTrailer;
    if (used + info->leftOut != body.size() || std::memcmp(a.value.data(), body.data(), used))
        fail("the image isn't the bytes it was given");
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    constexpr size_t kChoices = 24;
    if (size < kChoices) return 0;
    const uint8_t* c = data;
    Bytes body(data + kChoices, data + size);
    const size_t cut = c[6] | size_t{c[7]} << 8;
    checkMake(c, body, cut);

    image::Info info;
    info.format = static_cast<image::PixelFormat>(1 + c[8] % 12);
    info.flags = c[9] & 3;
    info.width = 1 + (c[10] | (c[9] & 0x80 ? uint32_t{c[11]} % 8 << 8 : 0));
    info.rowBytes = image::packedRow(info.format, info.width) + c[12] % 9;
    info.pixels = c[13] % 7;
    if (info.format == image::PixelFormat::Index8) {
        info.colours = 1 + c[14];
        body.resize(std::max<size_t>(body.size(), info.colours * 4));
        info.palette = body.size() - info.colours * 4;
    }
    const uint64_t room = body.size() > info.pixels ? body.size() - info.pixels : 0;
    info.height = static_cast<uint32_t>(std::max<uint64_t>(1, room / info.rowBytes));
    // Tall pictures of a few pixels a row make tiles of zeros: seldom, they're slow
    if (!(c[15] & 8)) info.height = std::min(info.height, 600u);
    if (c[15] & 1) info.height += c[16] % 3;
    info.leftOut = c[17];
    uint8_t trailer[image::kTrailer];
    image::writeTrailer(trailer, info);
    if (c[15] & 2) trailer[c[18] % image::kTrailer] = c[19];
    if (c[15] & 4) trailer[c[20] % image::kTrailer] ^= static_cast<uint8_t>(1u << (c[21] & 7));
    body.insert(body.end(), trailer, trailer + image::kTrailer);
    checkReaders(body, cut);
    return 0;
}

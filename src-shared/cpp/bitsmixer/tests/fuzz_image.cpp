// The image value: a libFuzzer target. The fuzzer's bytes: 24 of choices, then a body. The choices
// make a trailer that often fits the body (a format, small sides, a row's padding, a palette) and
// can then break one byte of it, so both the readers' checks and the readers get hostile values. A
// wrong size read as true would be a read past the body, which AddressSanitizer sees. The rules: no
// crash, no leak, no hang, and:
// - an image is refused by every op that reads one, or by none, whatever pieces it lies in;
// - the ops run in steps, and on a rope cut at places, give the same bytes or the same error;
// - the tiles hold the pixels RowReader gives, whole or by a window;
// - Channels gives each pixel's channel as RowReader does, or 0, and an alpha of all ones, whatever
//   layout the picture has; with all of them on it gives the value itself;
// - turned and turned back, and split into channels and joined again, a picture has the pixels it
// had;
// - Convolve gives the same in steps and pieces for any kernel, and by one number the picture
// itself;
// - Raster operation gives the same with its inputs in pieces, and XOR twice gives a picture that
//   Compare images finds the same;
// - Pixels to bytes gives a part of the value, and in a format of its own bytes that Make image
//   reads back to a picture with the same bytes in that format;
// - a BMP of a picture is read back to its pixels;
// - Make image's value is one this reads, over the bytes it was given;
// - Decode image gives an image, or an error, the same in steps and pieces, and what it keeps of a
//   sound file is all of it, and what a run keeps for the next changes no result. Its files are the
//   fuzzer's own, a PNG with the right CRCs, or made of the choices: the headers of a PNG, a JPEG,
//   a GIF, a BMP or a WebP, a palette, frames, scans, and the body as their data;
// - Read QR gives the same in steps and pieces and for a code asked for before another, stops at
// any
//   step with no memory held, and its progress never goes back.
#include "core/errors.h"
#include "core/store.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/crc32.h"
#include "image/pixels.h"
#include "kept_map.h"
#include "media/png_chunks.h"
#include "picture_files.h"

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

// The first output, or output `at` of several
Out runWith(const char* id, const RawParams& params, const RunInputs& inputs, uint64_t step,
            KeptValues* kept = nullptr, size_t at = 0) {
    Out r;
    RunOptions o;
    o.stepBytes = step;
    o.kept = kept;
    // The store here is small and its disk too: a canvas near all of it makes the store look
    // through every chunk, and wait, for each one more
    if (!std::strcmp(id, "image.file.decode")) o.memoryLimit = 64u << 20;
    try {
        const Rope out = runOp(store(), *findOp(id), params, inputs, o).outputs.at(at);
        r.value.resize(static_cast<size_t>(out.size()));
        if (!r.value.empty()) out.read(0, r.value.size(), r.value.data());
    } catch (const OpError& e) {
        r.error = e.id().name;
        for (auto& v : e.values()) r.error += " " + v.name + "=" + v.value;
    }
    return r;
}

Out run(const char* id, const RawParams& params, const Rope& in, uint64_t step,
        KeptValues* kept = nullptr) {
    return runWith(id, params, {{"in", in}}, step, kept);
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

const char* const kSwitches[] = {"none", "r",  "g",  "rg",  "b",  "rb",  "gb",  "rgb",
                                 "a",    "ra", "ga", "rga", "ba", "rba", "gba", "rgba"};

// `on`: a bit for each of red, green, blue and alpha
void checkChannels(const Bytes& value, size_t cut, uint32_t on, bool asGrey) {
    const RawParams params{{"channels", RawParam::ofString(kSwitches[on])},
                           {"asGrey", RawParam::ofBool(asGrey)}};
    const Rope whole = ropeOf(value, 0), pieces = ropeOf(value, cut);
    const Out a = run("image.channels.select", params, whole, 0);
    if (!(a == run("image.channels.select", params, pieces, 1 + cut * 7)))
        fail("channels in steps and pieces, another result");
    if (image::readInfo(whole).has_value() == (a.error.rfind("imageInvalid", 0) == 0))
        fail("Channels and the reader don't agree on what an image is");
    if (!a.error.empty()) return;
    if (on == 15 && a.value != value) fail("all channels on changed the picture");
    if (on == 15) return;
    const Rope made = ropeOf(a.value, 0);
    if (!image::readInfo(made)) fail("Channels made something else");
    image::RowReader from(pieces), to(made);
    const image::Info &was = from.info(), &is = to.info();
    if (was.width != is.width || was.height != is.height || from.wide() != to.wide())
        fail("Channels changed the picture's size or depth");
    const size_t n = from.wide() ? 2 : 1;
    const bool grey = asGrey && on && !(on & (on - 1));
    const size_t only = on == 8 ? 3 : on >> 1;
    Bytes p(size_t{was.width} * 4 * n), q(p.size());
    for (uint32_t y = 0; y < was.height; ++y) {
        from.rgba(y, 0, was.width, p.data());
        to.rgba(y, 0, was.width, q.data());
        for (size_t at = 0; at < p.size(); ++at) {
            const size_t c = at / n % 4;
            const uint8_t want = grey          ? (c == 3 ? 255 : p[at + only * n - c * n])
                                 : on >> c & 1 ? p[at]
                                 : c == 3      ? 255
                                               : 0;
            if (q[at] != want) fail("a channel isn't the picture's");
        }
    }
}

Bytes pixelsOf(const Rope& picture) {
    image::RowReader r(picture);
    const size_t line = size_t{r.info().width} * (r.wide() ? 8 : 4);
    Bytes px(line * r.info().height);
    for (uint32_t y = 0; y < r.info().height; ++y) r.rgba(y, 0, r.info().width, &px[y * line]);
    return px;
}

// What works inside a picture, and what undoes it
void checkInside(const Bytes& value, size_t cut, const uint8_t* c) {
    static const char* const kChannels[] = {"red", "green", "blue", "alpha", "grey", "index"};
    static const char* const kTurns[] = {"none", "right", "half", "left"};
    const Rope whole = ropeOf(value, 0), pieces = ropeOf(value, cut);
    const uint64_t step = 1 + cut * 7;
    const bool isImage = image::readInfo(whole).has_value();
    const RawParam mirror = RawParam::ofBool(c[19] & 4);
    const RawParams turn{{"turn", RawParam::ofString(kTurns[c[19] & 3])}, {"mirror", mirror}};
    const RawParams bits{{"channels", RawParam::ofString(kSwitches[c[20] & 15])},
                         {"bits", RawParam::ofInt(1 + (c[20] >> 4 & 7))},
                         {"order", RawParam::ofString(c[20] & 128 ? "columns" : "rows")},
                         {"colours", RawParam::ofString(c[19] & 8 ? "bgr" : "rgb")},
                         {"firstBit", RawParam::ofString(c[19] & 16 ? "lowest" : "highest")}};
    const RawParams plane{{"channel", RawParam::ofString(kChannels[c[21] % 6])},
                          {"bit", RawParam::ofInt(c[21] >> 4)}};
    const RawParams alpha{{"direction", RawParam::ofString(c[19] & 32 ? "divide" : "multiply")}};
    const RawParams part{{"left", RawParam::ofInt(c[16])},
                         {"top", RawParam::ofInt(c[17])},
                         {"width", RawParam::ofInt(c[18] & 15)},
                         {"height", RawParam::ofInt(c[18] >> 4)}};
    for (const auto& [id, params] : std::initializer_list<std::pair<const char*, RawParams>>{
             {"image.area.turn", turn},
             {"image.bits.lowest", bits},
             {"image.bits.plane", plane},
             {"image.area.crop", part},
             {"image.alpha.premultiply", alpha},
             {"image.analyse.histogram", {}},
             {"image.channels.split", {}}}) {
        const Out a = run(id, params, whole, 0);
        if (!(a == run(id, params, pieces, step))) fail("in steps and pieces, another result");
        if (isImage == (a.error.rfind("imageInvalid", 0) == 0))
            fail("an op and the reader don't agree on what an image is");
        if (a.error.empty() && std::strcmp(id, "image.bits.lowest") &&
            std::strcmp(id, "image.analyse.histogram") && !image::readInfo(ropeOf(a.value, 0)))
            fail("an op made something else than an image");
    }
    if (!isImage) return;
    // A picture that isn't turned passes unread, with an index its palette doesn't have
    if (!run("image.channels.split", {}, whole, 0).error.empty()) return;
    const Out turned = run("image.area.turn", turn, whole, 0);
    const Bytes was = pixelsOf(whole);
    // The other way round and then mirrored: that is turned the same way after a mirror
    const int back = c[19] & 4 ? c[19] & 3 : (4 - (c[19] & 3)) & 3;
    const Out again =
        run("image.area.turn", {{"turn", RawParam::ofString(kTurns[back])}, {"mirror", mirror}},
            ropeOf(turned.value, 0), 0);
    if (pixelsOf(ropeOf(again.value, 0)) != was) fail("turned and turned back, another picture");
    RunInputs channels;
    static const char* const kNames[] = {"red", "green", "blue", "alpha"};
    for (size_t i = 0; i < 4; ++i)
        channels[kNames[i]] =
            ropeOf(runWith("image.channels.split", {}, {{"in", whole}}, 0, nullptr, i).value, 0);
    const Out joined = runWith("image.channels.join", {}, channels, step);
    if (!joined.error.empty() || pixelsOf(ropeOf(joined.value, 0)) != was)
        fail("split and joined again, another picture");
    // An alpha that's full changes nothing, and one that isn't stays
    const Bytes is = pixelsOf(ropeOf(run("image.alpha.premultiply", alpha, whole, 0).value, 0));
    const size_t channel = image::RowReader(whole).wide() ? 2 : 1;
    if (is.size() != was.size()) fail("Premultiply alpha changed the picture's size");
    for (size_t i = 0; i < is.size(); i += 4 * channel) {
        bool full = true;
        for (size_t k = 0; k < channel; ++k) full = full && was[i + 3 * channel + k] == 255;
        if (std::memcmp(&is[i + 3 * channel], &was[i + 3 * channel], channel) ||
            (full && std::memcmp(&is[i], &was[i], 3 * channel)))
            fail("Premultiply alpha changed an alpha, or a colour under a full one");
    }
    const Bytes colours(1 + c[14] * size_t{4} + (c[21] & 1 ? 3 : 0), 7);
    const Out set =
        runWith("image.palette.set", {}, {{"in", pieces}, {"palette", ropeOf(colours, 0)}}, step);
    if (set.error.empty() && !image::readInfo(ropeOf(set.value, 0)))
        fail("Set palette made something else");
}

// Any kernel a few bytes make: by one number it's each value again, and one given with Your own is
// the one of the list
void checkConvolve(const Bytes& value, size_t cut, const uint8_t* c) {
    static const char* const kEdges[] = {"repeat", "mirror", "wrap", "black"};
    const Rope whole = ropeOf(value, 0), pieces = ropeOf(value, cut);
    const bool isImage = image::readInfo(whole).has_value();
    std::string weights;
    const int across = 1 + c[16] % 9, down = 1 + c[17] % 9;
    for (int y = 0; y < down; ++y)
        for (int x = 0; x < across; ++x) {
            const int one = c[(y * across + x) % 24];
            weights += std::to_string(c[18] & 1 ? one * 257 - 32768 : one % 7 - 3);
            weights += x + 1 < across ? " " : "\n";
        }
    // The fuzzer's own bytes where they're text
    if (c[18] & 2) {
        weights.clear();
        for (size_t i = 0; i < value.size() && i < 64; ++i)
            weights += static_cast<char>(value[i] & 0x7F);
    }
    const auto convolve = [&](const std::string& numbers, const Rope& in, uint64_t step) {
        const RawParams params{{"kernel", RawParam::ofString("own")},
                               {"weights", RawParam::ofString(numbers)},
                               {"divisor", RawParam::ofString(c[18] & 4 ? "fixed" : "auto")},
                               {"by", RawParam::ofInt(c[19] - 9)},
                               {"offset", RawParam::ofInt((c[20] - 128) * 4)},
                               {"edges", RawParam::ofString(kEdges[c[18] >> 3 & 3])},
                               {"alpha", RawParam::ofBool(c[18] & 32)}};
        return run("image.filter.convolve", params, in, step);
    };
    const Out made = convolve(weights, whole, 0);
    if (!(made == convolve(weights, pieces, 1 + cut * 7)))
        fail("in steps and pieces, another result");
    if (made.error.empty() && (!isImage || !image::readInfo(ropeOf(made.value, 0))))
        fail("Convolve made something else than an image");
    const Out same = run(
        "image.filter.convolve",
        {{"kernel", RawParam::ofString("own")}, {"weights", RawParam::ofString("7")}}, pieces, 0);
    if (isImage == (same.error.rfind("imageInvalid", 0) == 0))
        fail("an op and the reader don't agree on what an image is");
    if (same.error.empty() && pixelsOf(ropeOf(same.value, 0)) != pixelsOf(whole))
        fail("each value by itself, another picture");
}

// Two and three pictures at once: all of them the fuzzer's own
void checkCombined(const Bytes& value, size_t cut, const uint8_t* c) {
    const Rope whole = ropeOf(value, 0), pieces = ropeOf(value, cut);
    const uint64_t step = 1 + cut * 7;
    const bool isImage = image::readInfo(whole).has_value();
    const RawParams operation{{"operation", RawParam::ofString("byNumber")},
                              {"code", RawParam::ofInt(c[16])},
                              {"left", RawParam::ofInt(c[19] >> 5 == 7 ? 1 : 0)},
                              {"alpha", RawParam::ofBool(c[19] & 8)}};
    const RawParams compared{{"tolerance", RawParam::ofInt(c[17])},
                             {"alpha", RawParam::ofBool(c[19] & 4)},
                             {"shows", RawParam::ofString(c[19] & 16 ? "mask" : "difference")}};
    const auto both = [&](const char* id, const RawParams& params, const RunInputs& a,
                          const RunInputs& b) {
        const Out made = runWith(id, params, a, 0);
        if (!(made == runWith(id, params, b, step))) fail("in steps and pieces, another result");
        if (isImage == (made.error.rfind("imageInvalid", 0) == 0))
            fail("an op and the reader don't agree on what an image is");
        return made;
    };
    const Out put = both("image.combine.raster", operation,
                         {{"source", whole}, {"destination", whole}, {"pattern", whole}},
                         {{"source", pieces}, {"destination", pieces}, {"pattern", pieces}});
    if (put.error.empty() && !image::readInfo(ropeOf(put.value, 0)))
        fail("Raster operation made something else than an image");
    const Out same = both("image.compare.images", compared, {{"a", whole}, {"b", whole}},
                          {{"a", pieces}, {"b", pieces}});
    if (!same.error.empty()) return;
    if (same.value != Bytes{1}) fail("a picture isn't the same as itself");
    const RawParams invert{{"operation", RawParam::ofString("srcinvert")}};
    Rope now = whole;
    for (int i = 0; i < 2; ++i) {
        const Out made =
            runWith("image.combine.raster", invert, {{"source", whole}, {"destination", now}}, 0);
        if (!made.error.empty()) fail("a picture isn't taken onto itself");
        now = ropeOf(made.value, cut);
    }
    if (runWith("image.compare.images", {}, {{"a", whole}, {"b", now}}, 0).value != Bytes{1})
        fail("XOR twice, another picture");
}

const char* const kFormats[] = {"bgra",   "rgba",  "bgr",      "rgb",      "rgb565",
                                "rgb555", "grey8", "grey16le", "grey16be", "grey1"};
const char* const kStrides[] = {"auto", "four", "fixed"};

// The picture in another format and as a BMP, and back
void checkWritten(const Bytes& value, size_t cut, const uint8_t* c) {
    const Rope whole = ropeOf(value, 0), pieces = ropeOf(value, cut);
    const uint64_t step = 1 + cut * 7;
    const auto info = image::readInfo(whole);
    const auto both = [&](const char* id, const RawParams& params) {
        const Out made = run(id, params, whole, 0);
        if (!(made == run(id, params, pieces, step))) fail("in steps and pieces, another result");
        if (info.has_value() == (made.error.rfind("imageInvalid", 0) == 0))
            fail("an op and the reader don't agree on what an image is");
        return made;
    };
    RawParams params{{"format", RawParam::ofString(kFormats[c[0] % 10])},
                     {"stride", RawParam::ofString(kStrides[c[4] % 3])},
                     {"rowBytes", RawParam::ofInt(1 + c[5] * 4)},
                     {"bottomUp", RawParam::ofBool(c[1] & 2)}};
    const Out raw = both("image.raw.to-bytes", params);
    if (raw.error.empty()) {
        RawParams make = params;
        make["width"] = RawParam::ofInt(info->width);
        const Out made = run("image.raw.make", make, ropeOf(raw.value, cut), 0);
        if (!made.error.empty()) fail("Make image doesn't read what Pixels to bytes wrote");
        if (run("image.raw.to-bytes", params, ropeOf(made.value, 0), 0).value != raw.value)
            fail("written, read and written again, other bytes");
    }
    const Out bmp = both("image.file.encode", {{"format", RawParam::ofString("bmp")},
                                               {"colours", RawParam::ofString("reduce")}});
    if (!bmp.error.empty()) return;
    const Out read = run("image.file.decode", {}, ropeOf(bmp.value, cut), 0);
    if (!read.error.empty()) fail("Decode image doesn't read a BMP of ours");
    const Rope back = ropeOf(read.value, 0);
    image::RowReader was(whole), is(back);
    if (is.info().width != info->width || is.info().height != info->height || is.info().leftOut)
        fail("a BMP of another size");
    Bytes p(size_t{info->width} * 4), q(p.size());
    for (uint32_t y = 0; y < info->height; ++y) {
        was.rgba8(y, 0, info->width, p.data());
        is.rgba8(y, 0, info->width, q.data());
        if (p != q) fail("a BMP's pixels aren't the picture's");
    }
}

void checkMake(const uint8_t* c, const Bytes& body, size_t cut) {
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

void put32(Bytes& out, uint64_t v) {
    for (int shift = 24; shift >= 0; shift -= 8) out.push_back(static_cast<uint8_t>(v >> shift));
}

void putChunk(Bytes& out, const char* type, const Bytes& data) {
    put32(out, data.size());
    const size_t from = out.size();
    out.insert(out.end(), type, type + 4);
    out.insert(out.end(), data.begin(), data.end());
    put32(out, crc32Update(0, &out[from], out.size() - from));
}

// Every chunk of the file gets the CRC of its bytes: only its reader's own checks are left to pass
void fixSums(Bytes& file) {
    if (file.size() < 8 || std::memcmp(file.data(), media::kPngSignature, 8) != 0) return;
    for (size_t at = 8; at + 12 <= file.size();) {
        const uint64_t n = media::be32(&file[at]);
        if (n > file.size() - at - 12) return;
        const size_t end = at + 8 + static_cast<size_t>(n);
        const uint32_t crc = crc32Update(0, &file[at + 4], end - at - 4);
        for (size_t i = 0; i < 4; ++i) file[end + i] = static_cast<uint8_t>(crc >> (24 - 8 * i));
        at = end + 4;
    }
}

// The body as a zlib stream of stored blocks, or as it is
Bytes stream(const uint8_t* from, size_t n, bool stored) {
    if (!stored) return Bytes(from, from + n);
    Bytes out{0x78, 0x01};
    n = std::min<size_t>(n, 0xFFFF);
    const auto len = static_cast<uint16_t>(n);
    for (int v : {1, len & 255, len >> 8, ~len & 255, ~len >> 8 & 255})
        out.push_back(static_cast<uint8_t>(v));
    uint32_t a = 1, b = 0;
    for (size_t i = 0; i < n; ++i) {
        out.push_back(from[i]);
        a = (a + from[i]) % 65521;
        b = (b + a) % 65521;
    }
    put32(out, uint64_t{b} << 16 | a);
    return out;
}

Bytes madeFile(const uint8_t* c, const Bytes& body) {
    static const uint8_t kKinds[][2] = {{0, 1},  {0, 2}, {0, 4},  {0, 8}, {0, 16}, {2, 8},
                                        {2, 16}, {3, 1}, {3, 2},  {3, 4}, {3, 8},  {4, 8},
                                        {4, 16}, {6, 8}, {6, 16}, {5, 3}};
    const uint8_t* kind = kKinds[c[8] % 16];
    // A side now and then far past what the data can hold
    const uint32_t w = c[9] & 1 ? 1u << (c[10] & 31) : 1 + c[10] % 40;
    const uint32_t h = c[9] & 2 ? 1u << (c[11] & 31) : 1 + c[11] % 40;
    Bytes out(media::kPngSignature, media::kPngSignature + 8), head;
    put32(head, w);
    put32(head, h);
    for (int v : {kind[1] + 0, kind[0] + 0, 0, 0, c[9] >> 2 & 1})
        head.push_back(static_cast<uint8_t>(v));
    putChunk(out, "IHDR", head);
    const size_t frames = c[12] % 5;
    if (frames) {
        Bytes control;
        put32(control, frames + (c[9] & 8 ? 1 : 0));
        put32(control, c[13] & 3);
        putChunk(out, "acTL", control);
    }
    if (kind[0] == 3 || c[9] & 16) putChunk(out, "PLTE", Bytes(size_t{3} * (1 + c[14] % 20), 90));
    if (c[9] & 32) putChunk(out, "tRNS", Bytes(kind[0] == 2 ? 6 : 2, static_cast<uint8_t>(c[15])));
    uint32_t sequence = 0;
    const size_t pictures = std::max<size_t>(1, frames + (c[9] & 64 ? 1 : 0));
    for (size_t i = 0; i < pictures; ++i) {
        const uint8_t* own = c + 16 + i % 5;
        const bool first = i == 0;
        if (frames && !(first && c[9] & 64)) {
            Bytes control;
            put32(control, sequence++ + (own[0] == 255));
            const bool whole = first || own[0] & 1;
            put32(control, whole ? w : 1 + own[0] % std::max(1u, w));
            put32(control, whole ? h : 1 + own[1] % std::max(1u, h));
            put32(control, whole ? 0 : own[0] % 3);
            put32(control, whole ? 0 : own[1] % 3);
            for (int v : {0, 1, 0, own[1] & 7, own[0] >> 1 & 3, own[1] >> 3 & 1})
                control.push_back(static_cast<uint8_t>(v));
            putChunk(out, "fcTL", control);
        }
        const size_t share = body.size() / pictures;
        const Bytes data = stream(body.data() + i * share, share, !(c[9] & 128));
        const size_t piece = 1 + size_t{c[13]};
        for (size_t at = 0; at < data.size(); at += piece) {
            Bytes part;
            if (!first) put32(part, sequence++);
            part.insert(
                part.end(), data.begin() + static_cast<std::ptrdiff_t>(at),
                data.begin() + static_cast<std::ptrdiff_t>(std::min(data.size(), at + piece)));
            putChunk(out, first ? "IDAT" : "fdAT", part);
        }
    }
    putChunk(out, "IEND", {});
    return out;
}

Bytes madeGif(const uint8_t* c, const Bytes& body) {
    const uint32_t w = c[9] & 1 ? 1u << (c[10] & 15) : 1 + c[10] % 40;
    const uint32_t h = c[9] & 2 ? 1u << (c[11] & 15) : 1 + c[11] % 40;
    std::vector<test::GifFrame> frames(1 + c[12] % 5);
    const size_t share = body.size() / frames.size();
    for (size_t i = 0; i < frames.size(); ++i) {
        const uint8_t* own = c + 16 + i % 5;
        test::GifFrame& f = frames[i];
        f.width = own[0] & 1 ? w : 1 + own[0] % w;
        f.height = own[0] & 1 ? h : 1 + own[1] % h;
        f.x = own[0] & 2 ? own[1] % 50u : 0;
        f.y = own[0] & 4 ? own[0] % 50u : 0;
        f.dispose = own[1] & 7;
        f.interlaced = own[1] & 8;
        const auto from = body.begin() + static_cast<std::ptrdiff_t>(i * share);
        Bytes data(from, from + static_cast<std::ptrdiff_t>(share));
        if (c[9] & 128) { // codes as they come
            f.data = {static_cast<uint8_t>(c[14] % 12)};
            for (size_t at = 0; at < data.size(); at += 255) {
                const size_t n = std::min<size_t>(255, data.size() - at);
                f.data.push_back(static_cast<uint8_t>(n));
                f.data.insert(f.data.end(), data.begin() + static_cast<std::ptrdiff_t>(at),
                              data.begin() + static_cast<std::ptrdiff_t>(at + n));
            }
            f.data.push_back(0);
            continue;
        }
        if (c[9] & 4) data.resize(std::min<size_t>(size_t{f.width} * f.height, 4096));
        f.data = test::gifData(data, 1 + size_t{c[13]} % 255);
    }
    return test::gifOf(w, h, frames);
}

Bytes madeBmp(const uint8_t* c, const Bytes& body) {
    static const uint32_t kSizes[] = {12, 16, 40, 40, 52, 56, 64, 108, 124, 40};
    static const uint32_t kBits[] = {1, 2, 4, 8, 16, 24, 32, 8, 4, 3};
    static const uint32_t kMasks[][4] = {{0xF800, 0x7E0, 0x1F, 0},
                                         {0x7C00, 0x3E0, 0x1F, 0x8000},
                                         {0xFF0000, 0xFF00, 0xFF, 0xFF000000},
                                         {0x3FF, 0xFFC00, 0x3FF00000, 0xC0000000}};
    test::BmpHead head;
    head.size = kSizes[c[8] % 10];
    head.width = c[9] & 1 ? 1u << (c[10] & 31) : 1 + c[10] % 40;
    head.height = c[9] & 2 ? 1u << (c[11] & 31) : 1 + c[11] % 40;
    head.bits = kBits[c[12] % 10];
    head.compression = c[13] % 8;
    head.colours = c[9] & 8 ? c[14] : 0;
    head.topDown = c[9] & 16;
    std::copy_n(kMasks[c[15] & 3], 4, head.masks);
    if (c[9] & 32) head.masks[c[16] & 3] ^= 1u << (c[17] & 31);
    Bytes out = test::bmpHead(head);
    if (c[9] & 64) out[14 + c[18] % (out.size() - 14)] ^= c[19];
    out.insert(out.end(), body.begin(), body.end());
    return out;
}

Bytes madeJpeg(const uint8_t* c, const Bytes& body) {
    using Scans = std::vector<test::JpegScan>;
    test::JpegHead head;
    head.width = c[9] & 1 ? 1u << (c[10] & 15) : 1 + c[10] % 60;
    head.height = c[9] & 2 ? 1u << (c[11] & 15) : 1 + c[11] % 60;
    head.kind = std::min<uint8_t>(c[8] & 3, 2);
    const bool grey = c[12] & 1;
    for (int i = 0; i < (grey ? 1 : 3); ++i)
        head.parts.push_back(static_cast<uint8_t>(0x11 + (c[13 + i] & 0x33)));
    Scans scans;
    if (head.kind == 2)
        scans = {{{1, 2, 3}, 0, 0, 0, 1}, {{1}, 1, 5, 0, 1},  {{2}, 1, 63, 0, 0},
                 {{3}, 1, 63, 0, 1},      {{1}, 6, 63, 0, 1}, {{1, 2, 3}, 0, 0, 1, 0},
                 {{1}, 1, 63, 1, 0},      {{3}, 1, 63, 1, 0}};
    else if (c[9] & 4)
        scans = {{{1}}, {{3}}, {{2}}};
    else
        scans = {{{1, 2, 3}}};
    if (grey) {
        std::erase_if(scans, [](const test::JpegScan& s) { return s.parts[0] > 1; });
        for (auto& s : scans) s.parts = {1};
    }
    Bytes out = test::jpegHead(head);
    const size_t share = body.size() / scans.size();
    for (size_t i = 0; i < scans.size(); ++i) {
        const auto from = body.begin() + static_cast<std::ptrdiff_t>(i * share);
        test::jpegScan(out, scans[i], Bytes(from, from + static_cast<std::ptrdiff_t>(share)),
                       !(c[9] & 128));
    }
    if (!(c[9] & 32)) out.insert(out.end(), {0xFF, 0xD9});
    if (c[9] & 64) out[2 + c[18] % (out.size() - 2)] ^= c[19];
    return out;
}

Bytes madeWebp(const uint8_t* c, const Bytes& body) {
    test::WebpHead head;
    head.lossless = c[8] & 1;
    head.width = c[9] & 1 ? 1u << (c[10] % 14) : 1 + c[10] % 60;
    head.height = c[9] & 2 ? 1u << (c[11] % 14) : 1 + c[11] % 60;
    Bytes data = body;
    if (c[8] & 2) { // how the alpha is kept, then its data
        const size_t n = c[8] & 4 ? size_t{head.width} * head.height : body.size() / 4;
        head.alpha = {c[12]};
        head.alpha.insert(head.alpha.end(), body.begin(),
                          body.begin() + static_cast<std::ptrdiff_t>(std::min(n, body.size())));
        if (c[8] & 8) head.alpha.resize(1 + n);
    }
    head.firstPart = static_cast<uint32_t>(data.size() * c[13] / 255);
    Bytes out;
    if (c[8] & 16) {
        std::vector<test::WebpFrame> frames(1 + c[15] % 5);
        const size_t share = data.size() / frames.size();
        for (size_t i = 0; i < frames.size(); ++i) {
            const uint8_t* own = c + 16 + i % 5;
            test::WebpFrame& f = frames[i];
            f.head = head;
            f.head.lossless = own[0] & 1;
            if (!(own[0] & 2)) {
                f.head.width = 1 + own[1] % head.width;
                f.head.height = 1 + own[1] % head.height;
                f.x = 2 * (own[0] % 7u);
                f.y = 2 * (own[0] % 5u);
            }
            f.head.firstPart = static_cast<uint32_t>(share * c[13] / 255);
            f.flags = own[0] >> 6;
            const auto from = data.begin() + static_cast<std::ptrdiff_t>(i * share);
            f.data = Bytes(from, from + static_cast<std::ptrdiff_t>(share));
        }
        // Now and then a frame outside it
        const uint32_t room = c[8] & 32 ? 0 : 16;
        out = test::webpAnimation(head.width + room, head.height + room, frames);
    } else {
        out = test::webpOf(head, data);
    }
    if (c[9] & 32) out.resize(out.size() - std::min<size_t>(out.size(), c[14]));
    if ((c[9] & 64) && !out.empty()) out[c[18] % out.size()] ^= c[19];
    return out;
}

void checkDecode(const uint8_t* c, const Bytes& file, size_t cut) {
    const auto params = [&](bool keep) {
        return RawParams{{"frame", RawParam::ofInt(c[0] % 6)},
                         {"take", RawParam::ofString(c[1] & 1 ? "stored" : "drawn")},
                         {"keepRows", RawParam::ofBool(keep)}};
    };
    const Rope whole = ropeOf(file, 0), pieces = ropeOf(file, cut);
    const Out sound = run("image.file.decode", params(false), whole, 0);
    const Out kept = run("image.file.decode", params(true), whole, 0);
    for (const bool keep : {false, true}) {
        const Out& at = keep ? kept : sound;
        const Out cutUp = run("image.file.decode", params(keep), pieces, 1 + cut * 7);
        if (at == cutUp) continue;
        std::fprintf(stderr, "whole: %zu bytes, '%s'; in steps and pieces: %zu bytes, '%s'\n",
                     at.value.size(), at.error.c_str(), cutUp.value.size(), cutUp.error.c_str());
        fail("decoded in steps and pieces, another result");
    }
    if (sound.error.empty() && !(sound == kept)) fail("a sound file gave less when asked to keep");
    // One node's frames in some order: what a run leaves changes no later one
    test::KeptMap left;
    for (int i = 0; i < 6; ++i) {
        const auto one = static_cast<uint8_t>(c[16 + i % 5] >> i % 3);
        const RawParams next{{"frame", RawParam::ofInt(one % 6)},
                             {"take", RawParam::ofString(one & 64 ? "stored" : "drawn")},
                             {"keepRows", RawParam::ofBool(one & 32)}};
        if (!(run("image.file.decode", next, whole, 0, &left) ==
              run("image.file.decode", next, whole, 0)))
            fail("what an earlier run kept changed a result");
    }
    for (const Out& out : {sound, kept}) {
        if (!out.error.empty()) continue;
        const auto info = image::readInfo(ropeOf(out.value, 0));
        if (!info) fail("Decode image made something else");
        if (uint64_t{info->width} * info->height > 100'000'000) fail("over the limit");
    }
}

// Every output of Read QR, or its error
std::string readQr(const Rope& in, int64_t code, uint64_t step, KeptValues* kept = nullptr) {
    RunOptions o;
    Progress progress;
    uint64_t last = 0;
    o.progress = &progress;
    o.kept = kept;
    o.stepBytes = step;
    o.afterStep = [&] {
        if (progress.done() < last || progress.done() > progress.total())
            fail("Read QR's progress went back, or past its end");
        last = progress.done();
    };
    std::string s;
    const auto error = [&](const std::string& key, const std::vector<ErrorValue>& values) {
        s += key;
        for (const auto& v : values) s += " " + v.name + "=" + v.value;
    };
    try {
        const RunResult r = runOp(store(), *findOp("image.qr.read"),
                                  {{"code", RawParam::ofInt(code)}}, {{"in", in}}, o);
        for (size_t i = 0; i < r.outputs.size(); ++i) {
            const size_t n = static_cast<size_t>(r.outputs[i].size());
            s += " " + std::to_string(i) + ":" + std::to_string(n) + ":";
            if (const auto f = r.failures.find(i); f != r.failures.end()) {
                error(f->second.first, f->second.second);
            } else if (n) {
                Bytes b(n);
                r.outputs[i].read(0, n, b.data());
                s.append(b.begin(), b.end());
            }
        }
    } catch (const OpError& e) {
        error(e.id().name, e.values());
    }
    return s;
}

// The body as a picture's pixels, 1 or 8 bits each
void checkQr(const uint8_t* c, Bytes body, size_t cut) {
    image::Info info;
    info.format = c[9] & 1 ? image::PixelFormat::Grey8 : image::PixelFormat::Grey1;
    info.width = 1 + (c[10] | uint32_t{c[11]} % 4 << 8);
    info.rowBytes = image::packedRow(info.format, info.width);
    info.height = static_cast<uint32_t>(body.size() / info.rowBytes);
    if (!info.height) return;
    uint8_t trailer[image::kTrailer];
    image::writeTrailer(trailer, info);
    body.insert(body.end(), trailer, trailer + image::kTrailer);
    const Rope whole = ropeOf(body, 0);
    const uint64_t step = 1 + cut * 7;
    const std::string first = readQr(whole, 1, 0), second = readQr(whole, 2, 0);
    if (readQr(ropeOf(body, cut), 1, step) != first) fail("a code read in steps, another result");
    test::KeptMap kept;
    if (readQr(whole, 2, step, &kept) != second || readQr(whole, 1, 0, &kept) != first)
        fail("a code asked for after another isn't the same");

    CancelToken cancel;
    RunOptions o;
    o.cancel = &cancel;
    o.stepBytes = 1 + c[12];
    int left = c[13];
    o.afterStep = [&] {
        if (cancel.cancelled()) fail("a step after the cancel");
        if (!left--) cancel.cancel();
    };
    try {
        runOp(store(), *findOp("image.qr.read"), {}, {{"in", whole}}, o);
    } catch (const Cancelled&) {
    }
    if (store().opUsed()) fail("a stopped search holds memory");
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    constexpr size_t kChoices = 24;
    if (size < kChoices) return 0;
    const uint8_t* c = data;
    Bytes body(data + kChoices, data + size);
    const size_t cut = c[6] | size_t{c[7]} << 8;
    if (c[22] & 1) {
        const int kind = c[22] >> 3 & 3;
        Bytes file = !(c[22] & 2) ? body
                     : c[22] & 64 ? madeWebp(c, body)
                     : kind == 1  ? madeJpeg(c, body)
                     : kind == 2  ? madeGif(c, body)
                     : kind == 3  ? madeBmp(c, body)
                                  : madeFile(c, body);
        if (!(c[22] & 2) && !(c[22] & 4)) fixSums(file);
        checkDecode(c, file, cut);
        return 0;
    }
    if (c[22] & 32) {
        checkQr(c, std::move(body), cut);
        return 0;
    }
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
    checkChannels(body, cut, c[23] & 15, c[23] & 16);
    checkInside(body, cut, c);
    checkCombined(body, cut, c);
    checkWritten(body, cut, c);
    checkConvolve(body, cut, c);
    return 0;
}

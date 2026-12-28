// Encode animation beside Decode image: small lists of random pictures, written in each format and
// read back, have the same pixels and the same delays. What the files hold is the vectors' to say.
#include "check.h"
#include "core/errors.h"
#include "core/number.h"
#include "core/store.h"
#include "engine/list.h"
#include "engine/run.h"
#include "image/pixels.h"

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <random>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {
namespace {

using Bytes = std::vector<uint8_t>;
using image::PixelFormat;

const OpSpec& encode() {
    return *findOp("image.animation.encode");
}
const OpSpec& decode() {
    return *findOp("image.file.decode");
}

struct Format {
    const char* name;
    uint32_t tick; // of a delay, in milliseconds
    bool wide;     // holds 16 bits a channel
    bool hidden;   // and a colour under a pixel that doesn't show
};
constexpr Format kFormats[] = {
    {"apng", 1, true, true}, {"gif", 10, false, false}, {"webp", 1, false, true}};

Rope listOf(Store& store, ValueType type, const std::vector<Bytes>& items) {
    ChunkSink out(store);
    list::Builder list(store, out, type);
    for (const Bytes& item : items) {
        const uint64_t from = out.written();
        out.write(item.data(), item.size());
        list.add(from, item.size());
    }
    list.finish();
    return out.finish();
}

struct Drawing {
    uint32_t width, height;
    PixelFormat format;
    Bytes pixels;
    Bytes value() const {
        image::Info info;
        info.width = width;
        info.height = height;
        info.format = format;
        info.rowBytes = image::packedRow(format, width);
        Bytes v = pixels;
        v.resize(v.size() + image::kTrailer);
        image::writeTrailer(v.data() + pixels.size(), info);
        return v;
    }
};

// Pictures of a few colours, or of any, each made from the one before by changing a part of it. In
// half of the lists all that changes is opaque, so that a frame can lie over the last one
std::vector<Bytes> pictures(std::mt19937& random, const Format& f) {
    const auto below = [&](uint32_t n) { return static_cast<uint32_t>(random() % n); };
    Drawing d;
    // A GIF's frame can't have the colours of a larger one
    const uint32_t most = f.hidden && below(3) == 0 ? 40 : 12;
    d.width = 1 + below(most);
    d.height = 1 + below(most);
    const uint32_t kind = below(f.wide ? 4 : 3);
    d.format = kind == 0   ? PixelFormat::Grey8
               : kind == 3 ? PixelFormat::Rgba16
                           : PixelFormat::Rgba8;
    const size_t px = image::kindBytes(image::rowKind(d.format));
    const bool clears = below(2), any = below(3) == 0;
    bool opaque = false;
    const auto paint = [&](uint32_t x, uint32_t y) {
        uint8_t* p = &d.pixels[(size_t{y} * d.width + x) * px];
        for (size_t i = 0; i < px; ++i)
            p[i] = static_cast<uint8_t>(any ? random() : below(3) * 100);
        if (px == 1) return;
        const bool shows = opaque || !clears || below(3);
        if (!opaque && f.hidden && below(4) == 0) return;
        std::memset(p + px / 4 * 3, shows ? 255 : 0, px / 4);
        if (!shows && !f.hidden) std::memset(p, 0, px);
    };
    d.pixels.resize(size_t{d.width} * d.height * px);
    for (uint32_t y = 0; y < d.height; ++y)
        for (uint32_t x = 0; x < d.width; ++x) paint(x, y);
    std::vector<Bytes> out{d.value()};
    opaque = below(2);
    for (uint32_t n = below(7); n; --n) {
        for (uint32_t changes = below(4) ? below(8) : 0; changes; --changes) {
            // One after the other: compilers differ in which argument they work out first
            const uint32_t x = below(d.width), y = below(d.height);
            paint(x, y);
        }
        out.push_back(d.value());
    }
    return out;
}

Bytes pixelsOf(const Rope& value) {
    image::RowReader r(value);
    const image::Info& info = r.info();
    const size_t row = size_t{info.width} * (r.wide() ? 8 : 4);
    Bytes out(row * info.height);
    for (uint32_t y = 0; y < info.height; ++y) r.rgba(y, 0, info.width, &out[y * row]);
    return out;
}

// How the frames of the files lie, and how many of the files have a palette
struct Ways {
    uint32_t replace = 0, over = 0, palette = 0, noPalette = 0;
};

void count(Ways& ways, const Bytes& file) {
    const auto is = [&](size_t at, const char* name) {
        return at + 4 <= file.size() && !std::memcmp(&file[at], name, 4);
    };
    const auto number = [&](size_t at, bool big) {
        uint32_t v = 0;
        for (size_t i = 0; i < 4; ++i) v |= uint32_t{file[at + (big ? 3 - i : i)]} << (8 * i);
        return size_t{v};
    };
    if (is(0, "RIFF")) {
        for (size_t at = 12; at + 8 <= file.size(); at += 8 + number(at + 4, false))
            if (is(at, "ANMF")) ++(file[at + 23] & 2 ? ways.replace : ways.over);
    } else if (is(1, "PNG\r")) {
        ++(file[25] == 3 ? ways.palette : ways.noPalette);
        for (size_t at = 8; at + 12 <= file.size(); at += 12 + number(at, true))
            if (is(at + 4, "fcTL")) ++(file[at + 33] ? ways.over : ways.replace);
    }
}

void thereAndBack(Tally& t, Store& store, const Format& f, uint32_t seed, Ways& ways) {
    std::mt19937 random(seed);
    const std::vector<Bytes> given = pictures(random, f);
    std::vector<Bytes> delays;
    for (size_t i = 0; i < given.size(); ++i) {
        Bytes n;
        const uint32_t ms = random() % 50 * f.tick;
        number::writeInteger({static_cast<uint8_t>(ms), static_cast<uint8_t>(ms >> 8)}, false, n);
        delays.push_back(n);
    }
    RunOptions o;
    o.stepBytes = random() % 2 ? 0 : 1 + random() % 200;
    o.inputTypes = {{"in", VType::listOf(ValueType::Image)},
                    {"delay", VType::listOf(ValueType::Number)}};
    const std::string label =
        std::string("random pictures as ") + f.name + ", seed " + std::to_string(seed);
    try {
        const RunResult made = runOp(store, encode(), {{"format", RawParam::ofString(f.name)}},
                                     {{"in", listOf(store, ValueType::Image, given)},
                                      {"delay", listOf(store, ValueType::Number, delays)}},
                                     o);
        Bytes file(static_cast<size_t>(made.outputs[0].size()));
        made.outputs[0].read(0, file.size(), file.data());
        count(ways, file);
        RunOptions all;
        all.part = decode().outputIndex("all");
        const auto part = static_cast<size_t>(all.part);
        const RunResult back = runOp(store, decode(), {}, {{"in", made.outputs[0]}}, all);
        const list::Reader frames(back.outputs[part]);
        bool same = frames.count() == given.size();
        for (size_t i = 0; same && i < given.size(); ++i)
            same = pixelsOf(frames.itemRope(i)) ==
                   pixelsOf(ropeFromBytes(store, given[i].data(), given[i].size()));
        t.check(same, label + ": other pictures come back");
        if (given.size() < 2) return;
        const RunResult rest = runOp(store, decode(), {}, {{"in", made.outputs[0]}});
        const list::Reader said(rest.outputs[static_cast<size_t>(decode().outputIndex("delays"))]);
        same = said.count() == delays.size();
        for (size_t i = 0; same && i < delays.size(); ++i) same = said.itemBytes(i) == delays[i];
        t.check(same, label + ": other delays come back");
    } catch (const OpError& e) {
        t.check(false, label + ": " + e.id().name);
    }
}

Drawing flat(uint32_t side) {
    return {side, side, PixelFormat::Grey8, Bytes(size_t{side} * side, 7)};
}

// A WebP's frame is packed as a whole: without the room for it, it's refused before it begins
void noRoom(Tally& t, Store& store) {
    const Rope one = listOf(store, ValueType::Image, {flat(512).value()});
    const auto refusal = [&](const char* format) -> std::string {
        RunOptions o;
        o.memoryLimit = 4u << 20;
        o.inputTypes = {{"in", VType::listOf(ValueType::Image)}};
        try {
            runOp(store, encode(), {{"format", RawParam::ofString(format)}}, {{"in", one}}, o);
        } catch (const OpError& e) {
            return e.id().name;
        }
        return "";
    };
    t.check(refusal("webp") == "memory", "512 x 512 as a WebP in 4 MiB: " + refusal("webp"));
    t.check(refusal("apng").empty(), "512 x 512 as an APNG in 4 MiB: " + refusal("apng"));
    t.check(refusal("gif").empty(), "512 x 512 as a GIF in 4 MiB: " + refusal("gif"));
}

// A cancel between any two steps ends the run
void cancelled(Tally& t, Store& store, const Format& f) {
    const Bytes picture = flat(24).value();
    const Rope list = listOf(store, ValueType::Image, {picture, picture, picture});
    int steps = 0;
    const auto ends = [&](int after) {
        CancelToken token;
        RunOptions o;
        o.cancel = &token;
        o.stepBytes = 1;
        o.inputTypes = {{"in", VType::listOf(ValueType::Image)}};
        steps = 0;
        o.afterStep = [&] {
            if (++steps == after) token.cancel();
        };
        try {
            runOp(store, encode(), {{"format", RawParam::ofString(f.name)}}, {{"in", list}}, o);
        } catch (const Cancelled&) {
            return true;
        }
        return false;
    };
    t.check(!ends(0) && steps > 24, std::string(f.name) + ": a run without a cancel");
    const int all = steps;
    bool each = true;
    for (int after = 1; after < all; ++after) each &= ends(after) && steps == after;
    t.check(each, std::string(f.name) + ": a cancel ends the run at once");
}

} // namespace

void runAnimationTests(Tally& t) {
    StoreConfig c;
    c.memoryBudget = 64u << 20;
    c.chunkSize = 4096;
    c.spillLimit = 0;
    Store store(c);
    for (const Format& f : kFormats) {
        Ways ways;
        for (uint32_t seed = 1; seed <= 400; ++seed) thereAndBack(t, store, f, seed, ways);
        const std::string name = f.name;
        if (name != "gif") {
            std::printf("random pictures as %s: %u frames replace, %u lie over", f.name,
                        ways.replace, ways.over);
            t.check(ways.replace >= 200 && ways.over >= 200, name + ": too few frames of one kind");
            if (name == "apng") {
                std::printf("; %u files with a palette, %u without", ways.palette, ways.noPalette);
                t.check(ways.palette >= 50 && ways.noPalette >= 50,
                        "apng: too few files of one kind");
            }
            std::printf("\n");
        }
        cancelled(t, store, f);
    }
    noRoom(t, store);
}

} // namespace bineye::bitsmixer::test

// The image ops' speed numbers (never in CI): `--bench-image <out.json>` in the test runner,
// natively and in WebAssembly. Pictures of 12 and 50 megapixels, BGRA with its alpha ignored and
// RGBA: one like a photo (slopes with noise) and one like a screen (flat areas and lines of
// text-like marks). Each op runs whole by runOp, `kRuns` times; the median and the slowest are
// kept. The view's tiles are all of the picture's here; the page reads only those it shows. The
// PNGs Decode image reads are the ones Encode image just made, the BMPs have the same pixels, and
// the animations, a PNG and a GIF, have 500 frames, each a half as wide and high as the canvas and
// over what's there. Read QR runs in the web worker's steps too, and its longest one is kept.
// With `--bench-pictures <dir>` it's Decode image on that folder's files instead: jpeg-oracle.py
// --bench writes JPEGs of both sizes, as libjpeg writes them. Of an animation that's the last frame
// too, and steps from one to the next.
#include "check.h"
#include "core/crc32.h"
#include "engine/op_spec.h"
#include "engine/list.h"
#include "engine/run.h"
#include "core/store.h"
#include "image/picture.h"
#include "image/pixels.h"
#include "kept_map.h"
#include "media/png_chunks.h"
#include "picture_files.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

using Clock = std::chrono::steady_clock;
constexpr int kRuns = 5;

std::vector<uint8_t> photo(uint32_t w, uint32_t h) {
    std::vector<uint8_t> px(size_t{w} * h * 4);
    uint32_t noise = 1;
    for (size_t i = 0, y = 0; y < h; ++y) {
        for (size_t x = 0; x < w; ++x, i += 4) {
            noise = noise * 1664525 + 1013904223;
            const auto n = static_cast<int>(noise >> 29);
            px[i] = static_cast<uint8_t>(x * 200 / w + n);
            px[i + 1] = static_cast<uint8_t>(y * 200 / h + n);
            px[i + 2] = static_cast<uint8_t>((x + y) * 200 / (w + h) + n);
            px[i + 3] = 255;
        }
    }
    return px;
}

std::vector<uint8_t> screen(uint32_t w, uint32_t h) {
    std::vector<uint8_t> px(size_t{w} * h * 4, 255);
    uint32_t mark = 1;
    for (size_t y = 0; y < h; ++y) {
        for (size_t x = 0; x < w; ++x) {
            uint8_t* p = &px[(y * w + x) * 4];
            if (x < 200) p[0] = 60, p[1] = 50, p[2] = 40;
            if (x > 240 && y % 20 < 11) {
                if (x % 3 == 0) mark = mark * 1664525 + 1013904223;
                if (mark >> 30 == 0) p[0] = p[1] = p[2] = 30;
            }
        }
    }
    return px;
}

void put(std::vector<uint8_t>& out, uint64_t v, int bytes) {
    for (int i = bytes - 1; i >= 0; --i) out.push_back(static_cast<uint8_t>(v >> (8 * i)));
}

void putChunk(std::vector<uint8_t>& out, const char* type, const std::vector<uint8_t>& data) {
    put(out, data.size(), 4);
    const size_t from = out.size();
    out.insert(out.end(), type, type + 4);
    out.insert(out.end(), data.begin(), data.end());
    put(out, crc32Update(0, &out[from], out.size() - from), 4);
}

// The data of a PNG's IDAT chunks
std::vector<uint8_t> imageData(const Rope& png) {
    std::vector<uint8_t> all;
    media::Bytes in(png);
    media::PngChunk c;
    for (uint64_t at = 8; media::pngChunk(in, at, c) == media::PngStep::Chunk; at = c.end()) {
        if (!c.is("IDAT")) continue;
        const size_t from = all.size();
        all.resize(from + c.length());
        png.read(c.data(), c.length(), &all[from]);
    }
    return all;
}

constexpr uint32_t kFrames = 500;

std::vector<uint8_t> animation(uint32_t w, uint32_t h, const std::vector<uint8_t>& whole,
                               const std::vector<uint8_t>& part) {
    std::vector<uint8_t> out(media::kPngSignature, media::kPngSignature + 8), head, control;
    put(head, w, 4);
    put(head, h, 4);
    for (int v : {8, 6, 0, 0, 0}) put(head, static_cast<uint64_t>(v), 1);
    putChunk(out, "IHDR", head);
    put(control, kFrames, 4);
    put(control, 0, 4);
    putChunk(out, "acTL", control);
    uint32_t sequence = 0;
    for (uint32_t i = 0; i < kFrames; ++i) {
        std::vector<uint8_t> frame, data;
        put(frame, sequence++, 4);
        put(frame, i ? w / 2 : w, 4);
        put(frame, i ? h / 2 : h, 4);
        put(frame, i ? i * 7 % (w / 2) : 0, 4);
        put(frame, i ? i * 3 % (h / 2) : 0, 4);
        put(frame, 40, 2);
        put(frame, 1000, 2);
        put(frame, 0, 1);
        put(frame, i ? 1 : 0, 1);
        putChunk(out, "fcTL", frame);
        if (i) put(data, sequence++, 4);
        const auto& from = i ? part : whole;
        data.insert(data.end(), from.begin(), from.end());
        putChunk(out, i ? "fdAT" : "IDAT", data);
    }
    putChunk(out, "IEND", {});
    return out;
}

// Brightness in 32 steps: a picture that compresses as a GIF's usually does
std::vector<uint8_t> gifPixels(uint32_t w, uint32_t h) {
    const auto px = photo(w, h);
    std::vector<uint8_t> grey(size_t{w} * h);
    for (size_t i = 0; i < grey.size(); ++i) grey[i] = px[4 * i + 2] & 0xF8;
    return gifData(grey);
}

std::vector<uint8_t> gifAnimation(uint32_t w, uint32_t h) {
    const auto whole = gifPixels(w, h), part = gifPixels(w / 2, h / 2);
    std::vector<GifFrame> frames;
    for (uint32_t i = 0; i < kFrames; ++i)
        frames.push_back(
            i ? GifFrame{i * 7 % (w / 2), i * 3 % (h / 2), w / 2, h / 2, 4, 1, false, part}
              : GifFrame{0, 0, w, h, 4, 1, false, whole});
    return gifOf(w, h, frames);
}

// The same pixels by the format's usual ways: 32 and 24 bits, 565 by masks, and 256 colours, as
// they are and as runs
std::vector<uint8_t> bmpOf(const std::vector<uint8_t>& px, uint32_t w, uint32_t h, uint32_t bits,
                           bool runs = false) {
    BmpHead head;
    head.width = w;
    head.height = h;
    head.bits = bits;
    if (bits == 16) head.compression = 3;
    if (runs) head.compression = 1;
    head.masks[0] = 0xF800;
    head.masks[1] = 0x7E0;
    head.masks[2] = 0x1F;
    auto out = bmpHead(head);
    out.reserve(out.size() + size_t{h} * (size_t{w} * bits / 8 + 4) + 2);
    for (uint32_t y = 0; y < h; ++y) {
        const uint8_t* p = &px[size_t{y} * w * 4];
        const size_t from = out.size();
        for (uint32_t x = 0; x < w; ++x, p += 4) {
            if (bits >= 24)
                out.insert(out.end(), p, p + bits / 8);
            else if (bits == 16)
                putLe(out, (p[2] >> 3) << 11 | (p[1] >> 2) << 5 | p[0] >> 3, 2);
            else if (!runs)
                out.push_back(p[2]);
            else if (out.size() > from && out.back() == p[2] && out[out.size() - 2] < 255)
                ++out[out.size() - 2];
            else
                putLe(out, uint32_t{p[2]} << 8 | 1, 2);
        }
        if (runs)
            putLe(out, y + 1 < h ? 0 : 0x100, 2);
        else
            while ((out.size() - from) % 4) out.push_back(0);
    }
    return out;
}

// A grey picture for Read QR: `grey` gives each pixel
template <class Grey>
std::vector<uint8_t> greyPicture(uint32_t w, uint32_t h, Grey grey) {
    std::vector<uint8_t> b(size_t{w} * h + image::kTrailer);
    for (uint32_t y = 0; y < h; ++y)
        for (uint32_t x = 0; x < w; ++x) b[size_t{y} * w + x] = grey(x, y);
    image::Info i;
    i.width = w;
    i.height = h;
    i.format = image::PixelFormat::Grey8;
    i.rowBytes = w;
    image::writeTrailer(&b[size_t{w} * h], i);
    return b;
}

// Generate QR's code of a link, a pixel a module
image::RowReader code(Store& store) {
    const std::string link = "https://example.com/ticket?id=48213";
    const auto* bytes = reinterpret_cast<const uint8_t*>(link.data());
    const Rope png = runOp(store, *findOp("generate.qr.make"), {{"moduleSize", RawParam::ofInt(1)}},
                           {{"in", ropeFromBytes(store, bytes, link.size())}})
                         .outputs.at(0);
    return image::RowReader(
        runOp(store, *findOp("image.file.decode"), {}, {{"in", png}}).outputs.at(0));
}

} // namespace

void runImageBench(const std::string& path, const std::string& folder) {
    StoreConfig c;
    c.memoryBudget = 1ull << 30;
    c.spillLimit = 0;
    Store store(c);
    json results = json::array();
    const auto rope = [&](const std::vector<uint8_t>& b) {
        return ropeFromBytes(store, b.data(), b.size());
    };
    auto time = [&](const std::string& label, const char* op, const Rope& in, RawParams params,
                    KeptValues* kept = nullptr) {
        std::vector<double> ms;
        Rope out;
        RunOptions o;
        o.kept = kept;
        for (int i = 0; i < kRuns; ++i) {
            RunInputs ri;
            ri["in"] = in;
            if (kept) ++params.at("frame").i;
            const auto a = Clock::now();
            RunResult r = runOp(store, *findOp(op), params, ri, o);
            ms.push_back(std::chrono::duration<double, std::milli>(Clock::now() - a).count());
            out = r.outputs.at(0);
        }
        std::sort(ms.begin(), ms.end());
        std::printf("%-34s %-20s median %8.1f ms, slowest %8.1f ms, %zu bytes\n", label.c_str(), op,
                    ms[kRuns / 2], ms.back(), static_cast<size_t>(out.size()));
        std::fflush(stdout);
        results.push_back({{"case", label},
                           {"op", op},
                           {"median", ms[kRuns / 2]},
                           {"slowest", ms.back()},
                           {"bytes", out.size()}});
        return out;
    };
    // As the web worker runs one: the longest step is how long nothing else gets a turn
    const auto inSteps = [&](const std::string& label, const char* op, const RunInputs& inputs,
                             const RawParams& params = {}) {
        RunOptions o;
        o.stepBytes = 256u << 10;
        double longest = 0;
        uint64_t steps = 0, most = 0;
        const auto start = Clock::now();
        auto last = start;
        o.afterStep = [&] {
            const auto now = Clock::now();
            longest =
                std::max(longest, std::chrono::duration<double, std::milli>(now - last).count());
            last = now;
            ++steps;
            most = std::max(most, store.opUsed());
        };
        RunResult r = runOp(store, *findOp(op), params, inputs, o);
        const double ms = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
        std::printf("%-54s %9.1f ms, longest step %6.1f ms of %llu, %.1f MiB at once\n",
                    label.c_str(), ms, longest, static_cast<unsigned long long>(steps),
                    static_cast<double>(most) / (1 << 20));
        std::fflush(stdout);
        results.push_back({{"case", label},
                           {"op", op},
                           {"ms", ms},
                           {"longest", longest},
                           {"steps", steps},
                           {"memory", most}});
        return r;
    };
    const auto write = [&] { std::ofstream(path, std::ios::binary) << results.dump(1) << "\n"; };
    if (!folder.empty()) {
        std::vector<std::filesystem::path> files;
        for (const auto& f : std::filesystem::directory_iterator(folder)) files.push_back(f.path());
        std::sort(files.begin(), files.end());
        for (const auto& f : files) {
            std::ifstream in(f, std::ios::binary);
            const std::vector<uint8_t> bytes{std::istreambuf_iterator<char>(in), {}};
            const std::string label = f.filename().string();
            const Rope file = rope(bytes);
            time(label, "image.file.decode", file, {});
            inSteps(label + ", in steps", "image.file.decode", {{"in", file}});
            const auto opened = image::openPicture(file, false);
            if (!opened) continue; // an SVG: one picture
            while (!opened->walk(1000)) {
            }
            const auto frames = static_cast<int64_t>(opened->frames().size());
            if (frames < 2 * kRuns) continue;
            const RawParams last{{"frame", RawParam::ofInt(frames)}};
            time(label + ", last frame", "image.file.decode", file, last);
            inSteps(label + ", last frame, in steps", "image.file.decode", {{"in", file}}, last);
            KeptMap kept;
            RawParams step{{"frame", RawParam::ofInt(frames / 2 - 1)}};
            RunOptions o;
            o.kept = &kept;
            runOp(store, *findOp("image.file.decode"), step, {{"in", file}}, o);
            time(label + ", a step", "image.file.decode", file, step, &kept);
        }
        return write();
    }
    for (const auto& [w, h] : {std::pair<uint32_t, uint32_t>{4032, 3024}, {8192, 6144}}) {
        for (bool isPhoto : {true, false}) {
            auto px = isPhoto ? photo(w, h) : screen(w, h);
            const std::string label = std::to_string(uint64_t{w} * h / 1'000'000) + " MP " +
                                      (isPhoto ? "photo" : "screen");
            for (uint32_t bits : {32, 24, 16, 8})
                time(label + " BMP, " + std::to_string(bits) + " bits", "image.file.decode",
                     rope(bmpOf(px, w, h, bits)), {});
            time(label + " BMP, RLE8", "image.file.decode", rope(bmpOf(px, w, h, 8, true)), {});
            Rope raw = rope(px);
            std::vector<uint8_t>().swap(px);
            Rope made = time(label, "image.raw.make", raw,
                             {{"width", RawParam::ofInt(w)}, {"alpha", RawParam::ofBool(false)}});
            time(label, "image.raw.to-bytes", made, {});
            for (const char* channels : {"gba", "r"})
                time(label + ", " + channels, "image.channels.select", made,
                     {{"channels", RawParam::ofString(channels)}});
            for (const auto& [op, params] :
                 std::initializer_list<std::pair<const char*, RawParams>>{
                     {"image.bits.plane", {}},
                     {"image.bits.lowest", {}},
                     {"image.bits.lowest", {{"order", RawParam::ofString("columns")}}},
                     {"image.area.crop", {{"left", RawParam::ofInt(1)}}},
                     {"image.analyse.histogram", {}},
                     {"image.area.turn", {{"turn", RawParam::ofString("half")}}},
                     {"image.area.turn", {{"turn", RawParam::ofString("right")}}}})
                inSteps(label + ", " + op, op, {{"in", made}}, params);
            // 5 × 5 is a product of a row and a column; Sharpen and the widest aren't
            std::string widest;
            for (int i = 0; i < 225; ++i)
                widest += std::to_string(i * i % 17 - 3) + (i % 15 == 14 ? "\n" : " ");
            for (const char* kernel : {"sharpen", "gaussian5", "own"})
                inSteps(label + ", image.filter.convolve, " + kernel, "image.filter.convolve",
                        {{"in", made}},
                        {{"kernel", RawParam::ofString(kernel)},
                         {"weights", RawParam::ofString(widest)}});
            // The same picture with an alpha to multiply by, freed before the rest: the store is
            // full with two more of 50 megapixels
            {
                RunInputs four;
                four["in"] = runOp(store, *findOp("image.raw.to-bytes"),
                                   {{"format", RawParam::ofString("rgba")}}, {{"in", made}})
                                 .outputs.at(0);
                const Rope withAlpha =
                    runOp(store, *findOp("image.raw.make"),
                          {{"format", RawParam::ofString("rgba")}, {"width", RawParam::ofInt(w)}},
                          four)
                        .outputs.at(0);
                for (const char* direction : {"multiply", "divide"})
                    inSteps(label + ", image.alpha.premultiply, " + direction,
                            "image.alpha.premultiply", {{"in", withAlpha}},
                            {{"direction", RawParam::ofString(direction)}});
                inSteps(label + ", image.file.encode, bmp of RGBA", "image.file.encode",
                        {{"in", withAlpha}}, {{"format", RawParam::ofString("bmp")}});
            }
            for (const char* format : {"asIs", "rgba", "rgb565"})
                inSteps(label + ", image.raw.to-bytes, " + format, "image.raw.to-bytes",
                        {{"in", made}}, {{"format", RawParam::ofString(format)}});
            inSteps(label + ", image.file.encode, bmp", "image.file.encode", {{"in", made}},
                    {{"format", RawParam::ofString("bmp")}});
            // Another picture of its size, so every row is worked on and every row differs
            const Rope other =
                runOp(store, *findOp("image.area.turn"),
                      {{"turn", RawParam::ofString("none")}, {"mirror", RawParam::ofBool(true)}},
                      {{"in", made}})
                    .outputs.at(0);
            for (const char* code : {"srcand", "byNumber"})
                inSteps(label + ", image.combine.raster, " + code, "image.combine.raster",
                        {{"source", other}, {"destination", made}, {"pattern", other}},
                        {{"operation", RawParam::ofString(code)}, {"code", RawParam::ofInt(0x96)}});
            for (const auto& [what, b] : {std::pair<const char*, Rope>{"alike", made},
                                          std::pair<const char*, Rope>{"different", other}})
                inSteps(label + ", image.compare.images, " + what, "image.compare.images",
                        {{"a", made}, {"b", b}});
            const RunResult grey =
                inSteps(label + ", image.channels.split", "image.channels.split", {{"in", made}});
            inSteps(label + ", image.channels.join", "image.channels.join",
                    {{"red", grey.outputs.at(0)},
                     {"green", grey.outputs.at(1)},
                     {"blue", grey.outputs.at(2)},
                     {"alpha", grey.outputs.at(3)}});
            inSteps(label + ", image.palette.set", "image.palette.set",
                    {{"in", grey.outputs.at(0)}, {"palette", rope(std::vector<uint8_t>(1024))}});
            time(label, "image.view.fit", made, {});
            time(label, "image.view.tiles", made, {});
            Rope png = time(label, "image.file.encode", made, {});
            time(label, "image.file.decode", png, {});
        }
    }
    for (const auto& [w, h] : {std::pair<uint32_t, uint32_t>{640, 480}, {1920, 1080}}) {
        auto png = [&](uint32_t across, uint32_t down) {
            const auto px = photo(across, down);
            RunInputs in;
            in["in"] = ropeFromBytes(store, px.data(), px.size());
            const RawParams rgba{{"format", RawParam::ofString("rgba")},
                                 {"width", RawParam::ofInt(across)},
                                 {"alpha", RawParam::ofBool(true)}};
            in["in"] = runOp(store, *findOp("image.raw.make"), rgba, in).outputs.at(0);
            return imageData(runOp(store, *findOp("image.file.encode"), {}, in).outputs.at(0));
        };
        const std::string size = std::to_string(w) + " x " + std::to_string(h) + ", ";
        for (bool gif : {false, true}) {
            const Rope in =
                rope(gif ? gifAnimation(w, h) : animation(w, h, png(w, h), png(w / 2, h / 2)));
            for (int64_t frame : {1, 100, 400, 500})
                time(size + (gif ? "GIF, frame " : "PNG, frame ") + std::to_string(frame) +
                         " of 500",
                     "image.file.decode", in, {{"frame", RawParam::ofInt(frame)}});
        }
    }
    // Read QR: a photo's slopes with a code in it and without one, noise, codes side by side, and
    // finder patterns side by side, whose every three could be a code's
    image::RowReader one = code(store);
    const uint32_t n = one.info().width;
    std::vector<uint8_t> modules(size_t{n} * n * 4);
    for (uint32_t y = 0; y < n; ++y) one.rgba8(y, 0, n, &modules[size_t{y} * n * 4]);
    const auto module = [&](uint32_t x, uint32_t y) { return modules[(size_t{y} * n + x) * 4]; };
    for (const auto& [w, h] : {std::pair<uint32_t, uint32_t>{4032, 3024}, {8192, 6144}}) {
        const uint32_t width = w, height = h;
        uint32_t noise = 1;
        const auto next = [&] { return (noise = noise * 1664525 + 1013904223) >> 24; };
        const auto slope = [&](uint32_t x, uint32_t y) {
            return static_cast<uint8_t>((x + y) * 200 / (width + height) + next() / 16);
        };
        const uint32_t unit = height / 4 / n;
        const auto patterns = [&](uint32_t size) {
            return [size](uint32_t x, uint32_t y) {
                x = x / size % 9, y = y / size % 9;
                if (x > 6 || y > 6) return uint8_t{255};
                return static_cast<uint8_t>(std::min({x, y, 6 - x, 6 - y}) == 1 ? 255 : 0);
            };
        };
        const std::pair<const char*, std::vector<uint8_t>> pictures[] = {
            {"no code", greyPicture(w, h, slope)},
            {"one code", greyPicture(w, h,
                                     [&](uint32_t x, uint32_t y) {
                                         const uint32_t mx = (x - width / 3) / unit,
                                                        my = (y - height / 3) / unit;
                                         return mx < n && my < n ? module(mx, my) : slope(x, y);
                                     })},
            {"noise",
             greyPicture(w, h, [&](uint32_t, uint32_t) { return static_cast<uint8_t>(next()); })},
            {"codes side by side",
             greyPicture(w, h,
                         [&](uint32_t x, uint32_t y) { return module(x / 5 % n, y / 5 % n); })},
            {"finder patterns, 8 pixels a module", greyPicture(w, h, patterns(8))},
            {"finder patterns, 3 pixels a module", greyPicture(w, h, patterns(3))},
        };
        for (const auto& [what, picture] : pictures) {
            const std::string label =
                std::to_string(uint64_t{w} * h / 1'000'000) + " MP, " + what + ", in steps";
            const Rope all = inSteps(label, "image.qr.read", {{"in", rope(picture)}}).outputs.at(2);
            std::printf("%54s %llu found\n", "",
                        static_cast<unsigned long long>(list::Reader(all).count()));
        }
    }
    write();
}

} // namespace bineye::bitsmixer::test

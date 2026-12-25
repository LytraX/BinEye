// The image ops' speed numbers (never in CI): `--bench-image <out.json>` in the test runner,
// natively and in WebAssembly. Pictures of 12 and 50 megapixels, BGRA with its alpha ignored and
// RGBA: one like a photo (slopes with noise) and one like a screen (flat areas and lines of
// text-like marks). Each op runs whole by runOp, `kRuns` times; the median and the slowest are
// kept. The view's tiles are all of the picture's here; the page reads only those it shows. The
// PNGs Decode image reads are the ones Encode image just made, and an animation of 500 frames,
// each a half as wide and high as the canvas and blended over what's there.
#include "check.h"
#include "core/crc32.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"
#include "media/png_chunks.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <fstream>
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

} // namespace

void runImageBench(const std::string& path) {
    StoreConfig c;
    c.memoryBudget = 1ull << 30;
    c.spillLimit = 0;
    Store store(c);
    json results = json::array();
    auto time = [&](const std::string& label, const char* op, const Rope& in,
                    const RawParams& params) {
        std::vector<double> ms;
        Rope out;
        for (int i = 0; i < kRuns; ++i) {
            RunInputs ri;
            ri["in"] = in;
            const auto a = Clock::now();
            RunResult r = runOp(store, *findOp(op), params, ri);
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
    for (const auto& [w, h] : {std::pair<uint32_t, uint32_t>{4032, 3024}, {8192, 6144}}) {
        for (bool isPhoto : {true, false}) {
            auto px = isPhoto ? photo(w, h) : screen(w, h);
            Rope raw = ropeFromBytes(store, px.data(), px.size());
            std::vector<uint8_t>().swap(px);
            const std::string label = std::to_string(uint64_t{w} * h / 1'000'000) + " MP " +
                                      (isPhoto ? "photo" : "screen");
            Rope made = time(label, "image.raw.make", raw,
                             {{"width", RawParam::ofInt(w)}, {"alpha", RawParam::ofBool(false)}});
            time(label, "image.raw.to-bytes", made, {});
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
        const auto file = animation(w, h, png(w, h), png(w / 2, h / 2));
        const Rope in = ropeFromBytes(store, file.data(), file.size());
        const std::string size = std::to_string(w) + " x " + std::to_string(h) + ", ";
        for (int64_t frame : {1, 100, 400, 500})
            time(size + "frame " + std::to_string(frame) + " of 500", "image.file.decode", in,
                 {{"frame", RawParam::ofInt(frame)}});
    }
    std::ofstream(path, std::ios::binary) << results.dump(1) << "\n";
}

} // namespace bineye::bitsmixer::test

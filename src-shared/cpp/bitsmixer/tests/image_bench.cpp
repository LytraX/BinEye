// The image ops' speed numbers (never in CI): `--bench-image <out.json>` in the test runner,
// natively and in WebAssembly. Pictures of 12 and 50 megapixels, BGRA with its alpha ignored and
// RGBA: one like a photo (slopes with noise) and one like a screen (flat areas and lines of
// text-like marks). Each op runs whole by runOp, `kRuns` times; the median and the slowest are
// kept. The view's tiles are all of the picture's here; the page reads only those it shows.
#include "check.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"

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
            time(label, "image.file.encode", made, {});
        }
    }
    std::ofstream(path, std::ios::binary) << results.dump(1) << "\n";
}

} // namespace bineye::bitsmixer::test

// Read QR beside its vectors: the same whatever the steps' size and whichever code was asked for
// before, a progress that only grows and ends at its total, a cancel at any step, and no memory.
#include "check.h"
#include "core/errors.h"
#include "core/store.h"
#include "engine/run.h"
#include "image/pixels.h"
#include "kept_map.h"
#include "vectors.h"

#include <algorithm>
#include <memory>
#include <random>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {
namespace {

using Bytes = std::vector<uint8_t>;

const OpSpec& readQr() {
    return *findOp("image.qr.read");
}

RawParams asked(int64_t code) {
    return {{"code", RawParam::ofInt(code)}};
}

// Every output as its SHA-256, or its error
std::string result(Store& store, const Rope& picture, const RawParams& params, RunOptions& o) {
    std::string s;
    const auto error = [&](const std::string& key, const std::vector<ErrorValue>& values) {
        s += key;
        for (const auto& v : values) s += " " + v.name + "=" + v.value;
    };
    try {
        const RunResult r = runOp(store, readQr(), params, {{"in", picture}}, o);
        for (size_t i = 0; i < r.outputs.size(); ++i) {
            s += (i ? "; " : "") + readQr().outputs[i].id + " ";
            if (const auto f = r.failures.find(i); f != r.failures.end())
                error(f->second.first, f->second.second);
            else
                s += sha256Hex(r.outputs[i]);
        }
    } catch (const OpError& e) {
        error(e.id().name, e.values());
    }
    return s;
}

// A grey picture of `side` pixels squared; `dark` says which of them are black
template <class Dark>
Bytes picture(uint32_t side, Dark dark) {
    Bytes b(size_t{side} * side + image::kTrailer);
    for (uint32_t y = 0; y < side; ++y)
        for (uint32_t x = 0; x < side; ++x) b[size_t{y} * side + x] = dark(x, y) ? 0 : 255;
    image::Info i;
    i.width = i.height = side;
    i.format = image::PixelFormat::Grey8;
    i.rowBytes = side;
    image::writeTrailer(b.data() + size_t{side} * side, i);
    return b;
}

// Finder patterns side by side: many places where a code could be, and none
Bytes finders(uint32_t across) {
    return picture(across * 24, [](uint32_t x, uint32_t y) {
        x = x % 24 / 3, y = y % 24 / 3;
        if (x > 6 || y > 6) return false;
        const uint32_t ring = std::min({x, y, 6 - x, 6 - y});
        return ring != 1;
    });
}

struct Watch {
    uint64_t steps = 0, last = 0, total = 0;
    uint32_t tries = 0;
    std::string wrong;

    void look(const Progress& p) {
        ++steps;
        const auto s = p.search();
        if (!s.on) wrong = "a step that isn't a search's";
        if (p.done() < last) wrong = "less done than before";
        if (p.done() > p.total()) wrong = "more done than there is";
        if (s.of ? s.at < 1 || s.at > s.of : s.at != 0) wrong = "try " + std::to_string(s.at);
        last = p.done();
        total = p.total();
        tries = std::max(tries, s.of);
    }
};

void inSteps(Tally& t, Store& store, const std::string& name, const Rope& in, uint64_t step,
             uint32_t wantTries) {
    RunOptions whole;
    const std::string want = result(store, in, asked(1), whole);
    Watch watch;
    Progress progress;
    RunOptions o;
    o.progress = &progress;
    o.stepBytes = step;
    o.afterStep = [&] { watch.look(progress); };
    const std::string got = result(store, in, asked(1), o);
    const std::string at = name + " in steps of " + std::to_string(step);
    t.check(got == want, at + ": " + got + "\n    whole: " + want);
    t.check(watch.wrong.empty(), at + ": " + watch.wrong);
    t.check(watch.tries >= wantTries, at + ": " + std::to_string(watch.tries) + " tries");
    if (watch.steps < 2) return;
    // Cancelled before a step: the next one does nothing more
    const uint64_t stop = 1 + watch.steps / 2;
    CancelToken cancel;
    uint64_t after = 0, seen = 0;
    o.cancel = &cancel;
    o.afterStep = [&] {
        after += cancel.cancelled();
        if (++seen == stop) cancel.cancel();
    };
    bool stopped = false;
    try {
        runOp(store, readQr(), asked(1), {{"in", in}}, o);
    } catch (const Cancelled&) {
        stopped = true;
    }
    t.check(stopped && after == 0 && store.opUsed() == 0,
            at + ", cancelled after " + std::to_string(stop) + ": " + std::to_string(after) +
                " steps more, " + std::to_string(store.opUsed()) + " bytes held");
}

// Another Code of the same picture asks the search for nothing
void anotherCode(Tally& t, Store& store, const std::string& name, const Rope& in) {
    KeptMap kept;
    for (int64_t code : {2, 1, 5, 4, 2}) {
        RunOptions fresh, again;
        Progress progress;
        const bool first = kept.values.empty();
        again.kept = &kept;
        again.progress = &progress;
        const std::string want = result(store, in, asked(code), fresh);
        const std::string got = result(store, in, asked(code), again);
        t.check(got == want, name + ", code " + std::to_string(code) +
                                 " from the kept ones: " + got + "\n    a fresh run: " + want);
        t.check(progress.search().on == first, name + ", code " + std::to_string(code) +
                                                   (first ? " searches" : " searches again"));
    }
}

void noRoom(Tally& t, Store& store) {
    const Bytes large = picture(2000, [](uint32_t, uint32_t) { return false; });
    RunOptions o;
    // 4 million pixels take 9/4 bytes each and a mebibyte
    o.memoryLimit = 10'000'000;
    const Rope in = ropeFromBytes(store, large.data(), large.size());
    std::string said = result(store, in, asked(1), o);
    t.check(said.rfind("memory needed=", 0) == 0, "2,000 x 2,000 in 10 MB: " + said);
    o.memoryLimit = 10'100'000;
    said = result(store, in, asked(1), o);
    t.check(said.rfind("data image.qr.read.errors.none width=2000 height=2000", 0) == 0,
            "2,000 x 2,000 in 10.1 MB: " + said);
}

} // namespace

void runQrTests(Tally& t, const std::string& opsDir) {
    StoreConfig c;
    c.memoryBudget = 64u << 20;
    c.chunkSize = 4096;
    c.spillLimit = 0;
    Store store(c);
    std::mt19937 random(315);
    size_t several = 0;
    for (const auto& v : loadVectors(opsDir, "image/qr-read")) {
        for (const auto& one : v.cases) {
            const Bytes& b = one.inputs.at("in").bytes;
            const Rope in = ropeFromBytes(store, b.data(), b.size());
            if (!one.errorKey.empty()) continue;
            inSteps(t, store, one.name, in, 1 + random() % 2000, 0);
            if (one.name == "four codes: top left") {
                ++several;
                anotherCode(t, store, one.name, in);
            }
        }
    }
    t.check(several == 1, "the vector with four codes is there");
    const Bytes many = finders(12);
    const Rope in = ropeFromBytes(store, many.data(), many.size());
    for (uint64_t step : {1, 1000, 1 << 18}) inSteps(t, store, "finder patterns", in, step, 100);
    noRoom(t, store);
}

} // namespace bineye::bitsmixer::test

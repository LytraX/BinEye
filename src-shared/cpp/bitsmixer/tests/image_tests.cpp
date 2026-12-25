// Decode image beside itself: what it keeps for its next run changes no result, whatever was asked
// for before (a frame, Take, Keep damaged; sound files and damaged ones), and a step to the next
// frame reads that frame's bytes and not the file's. The results themselves are the vectors'.
#include "check.h"
#include "core/crc32.h"
#include "core/errors.h"
#include "core/store.h"
#include "engine/graph.h"
#include "engine/run.h"
#include "kept_map.h"
#include "media/png_chunks.h"
#include "picture_files.h"
#include "vectors.h"

#include <algorithm>
#include <memory>
#include <random>
#include <set>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {
namespace {

using Bytes = std::vector<uint8_t>;

const OpSpec& decode() {
    return *findOp("image.file.decode");
}

RawParams asked(int64_t frame, bool stored, bool keep) {
    return {{"frame", RawParam::ofInt(frame)},
            {"take", RawParam::ofString(stored ? "stored" : "drawn")},
            {"keepRows", RawParam::ofBool(keep)}};
}

// Every output, or its error: the picture as its SHA-256, the rest as it is
std::string result(Store& store, const Rope& file, const RawParams& params, KeptValues* kept,
                   uint64_t step) {
    RunOptions o;
    o.stepBytes = step;
    o.kept = kept;
    std::string s;
    auto error = [&](const std::string& key, const std::vector<ErrorValue>& values) {
        s += key;
        for (const auto& v : values) s += " " + v.name + "=" + v.value;
    };
    try {
        const RunResult r = runOp(store, decode(), params, {{"in", file}}, o);
        for (size_t i = 0; i < r.outputs.size(); ++i) {
            s += (i ? "; " : "") + decode().outputs[i].id + " ";
            if (const auto f = r.failures.find(i); f != r.failures.end())
                error(f->second.first, f->second.second);
            else if (decode().outputs[i].id == "facts") {
                const Bytes text = readRope(r.outputs[i]);
                s.append(text.begin(), text.end());
            } else
                s += sha256Hex(r.outputs[i]);
        }
    } catch (const OpError& e) {
        error(e.id().name, e.values());
    }
    return s;
}

// One node's runs in any order beside runs that find nothing
void anyOrder(Tally& t, Store& store, const std::string& name, const Bytes& file, uint32_t seed) {
    constexpr int kSteps = 60;
    const Rope in = ropeFromBytes(store, file.data(), file.size());
    std::mt19937 random(seed);
    KeptMap kept;
    std::string before;
    for (int i = 0; i < kSteps; ++i) {
        const auto frame = static_cast<int64_t>(random() % 13);
        const bool stored = random() % 5 == 0, keep = random() % 2;
        const uint64_t step = random() % 2 ? 0 : 1 + random() % 300;
        const RawParams params = asked(frame, stored, keep);
        const std::string want = result(store, in, params, nullptr, 0);
        const std::string got = result(store, in, params, &kept, step);
        const std::string now = "frame " + std::to_string(frame) + (stored ? " stored" : "") +
                                (keep ? " keep" : "") + (step ? " in steps" : "");
        if (!t.check(got == want, name + ", " + now + " after " + before + ": " +
                                      got.substr(0, 400) +
                                      "\n    a fresh run: " + want.substr(0, 400)))
            return;
        before = now;
    }
}

void put(Bytes& out, uint64_t v, int bytes) {
    for (int i = bytes - 1; i >= 0; --i) out.push_back(static_cast<uint8_t>(v >> (8 * i)));
}

void putChunk(Bytes& out, const char* type, const Bytes& data) {
    put(out, data.size(), 4);
    const size_t from = out.size();
    out.insert(out.end(), type, type + 4);
    out.insert(out.end(), data.begin(), data.end());
    put(out, crc32Update(0, &out[from], out.size() - from), 4);
}

// `frames` frames of grey noise, not compressed, each but the first a row less than the picture: it
// shows the ones before it
Bytes recording(uint32_t side, uint32_t frames) {
    Bytes out(media::kPngSignature, media::kPngSignature + 8), head, control;
    put(head, side, 4);
    put(head, side, 4);
    for (int v : {8, 0, 0, 0, 0}) head.push_back(static_cast<uint8_t>(v));
    putChunk(out, "IHDR", head);
    put(control, frames, 4);
    put(control, 0, 4);
    putChunk(out, "acTL", control);
    std::mt19937 random(5);
    uint32_t sequence = 0;
    for (uint32_t k = 0; k < frames; ++k) {
        Bytes frame, data;
        const uint32_t rows = k ? side - 1 : side;
        put(frame, sequence++, 4);
        for (uint32_t v : {side, rows, 0u, 0u}) put(frame, v, 4);
        put(frame, 1, 2);
        put(frame, 30, 2);
        put(frame, 0, 2);
        putChunk(out, "fcTL", frame);
        if (k) put(data, sequence++, 4);
        const uint32_t n = rows * (side + 1);
        for (uint32_t v : {0x78u, 0x01u, 1u, n & 255, n >> 8, ~n & 255, ~n >> 8 & 255})
            data.push_back(static_cast<uint8_t>(v));
        uint32_t a = 1, b = 0;
        for (uint32_t i = 0; i < n; ++i) {
            const uint8_t v = i % (side + 1) ? static_cast<uint8_t>(random()) : 0;
            data.push_back(v);
            a = (a + v) % 65521;
            b = (b + a) % 65521;
        }
        put(data, b, 2);
        put(data, a, 2);
        putChunk(out, k ? "fdAT" : "IDAT", data);
    }
    putChunk(out, "IEND", {});
    return out;
}

// The same as a GIF, which has no compression to speak of for noise
Bytes gifRecording(uint32_t side, uint32_t frames) {
    std::mt19937 random(5);
    std::vector<GifFrame> all;
    for (uint32_t k = 0; k < frames; ++k) {
        GifFrame f{0, 0, side, k ? side - 1 : side};
        Bytes values(size_t{f.width} * f.height);
        for (uint8_t& v : values) v = static_cast<uint8_t>(random());
        f.data = gifData(values);
        all.push_back(std::move(f));
    }
    return gifOf(side, side, all);
}

struct CountedFile : ChunkSource {
    explicit CountedFile(const Bytes& b) : bytes(b) {}
    uint64_t size() const override { return bytes.size(); }
    bool readAt(uint64_t offset, uint8_t* dst, size_t n) const override {
        std::copy_n(bytes.begin() + static_cast<std::ptrdiff_t>(offset), n, dst);
        read += n;
        return true;
    }
    const Bytes& bytes;
    mutable uint64_t read = 0;
};

void stepReads(Tally& t, Store& store, uint64_t chunk, const Bytes& file, uint32_t frames) {
    const uint64_t one = file.size() / frames;
    KeptMap kept;
    // Each run opens the file anew: what's left of it in the store counts as nothing read
    auto reads = [&](int64_t frame, bool stored, KeptValues* k) {
        const auto source = std::make_shared<CountedFile>(file);
        const auto in = InputValue::source(store, source, "f" + std::to_string(frame));
        const std::string got = result(store, in->rope, asked(frame, stored, false), k, 0);
        t.check(got.rfind("image ", 0) == 0, "frame " + std::to_string(frame) + ": " + got);
        return source->read;
    };
    const uint64_t first = reads(20, false, &kept);
    t.check(first > file.size() / 3, "frame 20 needs the ones before it: " + std::to_string(first));
    // Its own data, in pieces that it begins and ends inside, and the signature's
    const uint64_t most = one + 4 * chunk;
    for (int64_t frame : {21, 22, 23, 22}) {
        const uint64_t n = reads(frame, false, &kept);
        t.check(n <= most, "a step to frame " + std::to_string(frame) + " reads " +
                               std::to_string(n) + " bytes, not over " + std::to_string(most));
    }
    const uint64_t n = reads(39, true, &kept);
    t.check(n <= most, "a frame as it's stored reads its own bytes: " + std::to_string(n));
}

// A picture that has to be whole in memory, where there isn't the room: refused in words
void noRoom(Tally& t, Store& store) {
    Bytes file(media::kPngSignature, media::kPngSignature + 8), head;
    put(head, 3000, 4);
    put(head, 3000, 4);
    for (int v : {16, 2, 0, 0, 1}) head.push_back(static_cast<uint8_t>(v));
    putChunk(file, "IHDR", head);
    putChunk(file, "IDAT", {0});
    putChunk(file, "IEND", {});
    RunOptions o;
    o.memoryLimit = 48u << 20;
    std::string said;
    try {
        runOp(store, decode(), {}, {{"in", ropeFromBytes(store, file.data(), file.size())}}, o);
    } catch (const OpError& e) {
        said = e.id().name;
    }
    t.check(said == "memory", "3,000 x 3,000 of 8 bytes in 48 MiB: " + said);

    // Out of memory before the picture's size is read
    struct NoMemory : CountedFile {
        using CountedFile::CountedFile;
        bool readAt(uint64_t, uint8_t*, size_t) const override { throw std::bad_alloc(); }
    };
    const auto in = InputValue::source(store, std::make_shared<NoMemory>(file), "no memory");
    said = result(store, in->rope, {}, nullptr, 0);
    t.check(said == "memoryAtAll", "no size where none is known: " + said);
}

} // namespace

void runImageTests(Tally& t, const std::string& opsDir) {
    constexpr uint64_t kChunk = 4096;
    StoreConfig c;
    c.memoryBudget = 64u << 20;
    c.chunkSize = kChunk;
    c.spillLimit = 0;
    Store store(c);
    uint32_t seed = 1;
    for (const auto& v : loadVectors(opsDir, "image/decode")) {
        std::set<Bytes> done;
        for (const auto& one : v.cases) {
            if (one.file.find("animation.json") == std::string::npos) continue;
            const Bytes& file = one.inputs.at("in").bytes;
            if (done.insert(file).second) anyOrder(t, store, one.name, file, seed++);
        }
        t.check(done.size() > 30, "the animations' vectors are there");
    }
    constexpr uint32_t kSide = 120, kFrames = 40;
    stepReads(t, store, kChunk, recording(kSide, kFrames), kFrames);
    stepReads(t, store, kChunk, gifRecording(kSide, kFrames), kFrames);
    noRoom(t, store);
}

} // namespace bineye::bitsmixer::test

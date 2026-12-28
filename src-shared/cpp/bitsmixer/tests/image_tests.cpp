// Decode image beside itself: what it keeps for its next run changes no result, whatever was asked
// for before (a frame, Take, Keep damaged; sound files and damaged ones), and a step to the next
// frame reads that frame's bytes and not the file's. The results themselves are the vectors'.
#include "check.h"
#include "core/crc32.h"
#include "core/errors.h"
#include "core/op_memory.h"
#include "core/store.h"
#include "engine/graph.h"
#include "engine/list.h"
#include "engine/run.h"
#include "image/picture.h"
#include "image/pixels.h"
#include "kept_map.h"
#include "media/internal.h"
#include "media/png_chunks.h"
#include "picture_files.h"
#include "vectors.h"

#include <algorithm>
#include <cstring>
#include <functional>
#include <memory>
#include <optional>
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

// All frames against each frame alone: the same pictures, or an error that one of them has too.
// With what's damaged kept, the ones before the first damaged one
void allFrames(Tally& t, Store& store, const std::string& name, const Bytes& file, bool stored,
               bool keep, std::mt19937& random, int& lists, int& shorter) {
    const Rope in = ropeFromBytes(store, file.data(), file.size());
    const int all = decode().outputIndex("all");
    std::vector<Bytes> each;
    std::set<std::string> errors;
    bool cut = false;
    auto frame = [&](uint64_t n, bool kept) {
        return runOp(store, decode(), asked(static_cast<int64_t>(n), stored, kept), {{"in", in}});
    };
    auto factsOf = [](const RunResult& r) {
        const Bytes facts = readRope(r.outputs.back());
        return std::string(facts.begin(), facts.end());
    };
    // A damaged file says how many it has only when what's damaged is kept
    uint64_t count = 1;
    try {
        const std::string said = factsOf(frame(1, true));
        count = std::stoull(said.substr(said.find(':') + 1));
    } catch (const OpError&) {
    }
    for (uint64_t n = 1; n <= count; ++n) {
        try {
            const RunResult r = frame(n, keep);
            const std::string said = factsOf(r);
            if (!cut) each.push_back(readRope(r.outputs[0]));
            // The damage itself may be anywhere in the file: the list says where it ends
            if (keep && said.find("\"damage\"") != std::string::npos) errors.insert("");
        } catch (const OpError& e) {
            errors.insert(e.id().name);
            cut = true;
        }
    }
    const std::string label =
        name + ", all frames" + (stored ? " stored" : "") + (keep ? " keep" : "");
    for (const uint64_t step : {uint64_t{0}, uint64_t{1 + random() % 3000}}) {
        RunOptions o;
        o.stepBytes = step;
        o.part = all;
        RawParams params = asked(1, stored, keep);
        params.erase("frame");
        try {
            const RunResult r = runOp(store, decode(), params, {{"in", in}}, o);
            const list::Reader list(r.outputs[static_cast<size_t>(all)]);
            bool same = list.count() <= each.size();
            for (uint64_t k = 0; same && k < list.count(); ++k)
                same = list.itemBytes(k) == each[static_cast<size_t>(k)];
            t.check(same, label + ": a frame isn't the one the Image output gives");
            const bool whole = list.count() == count;
            t.check(whole
                        ? !list.info().skipped
                        : keep && !errors.empty() && list.info().skipped == count - list.count() &&
                              list.info().firstSkipped == list.count() + 1,
                    label + ": " + std::to_string(list.count()) + " of " + std::to_string(count));
            ++(whole ? lists : shorter);
        } catch (const OpError& e) {
            t.check(errors.count(e.id().name) != 0,
                    label + ": " + e.id().name + ", which no frame alone says");
        }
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

// A picture as RGBA, or nothing when it's refused
struct Pixels {
    Bytes rows;
    size_t rowBytes = 0;
};
std::optional<Pixels> pixelsOf(Store& store, const Bytes& file, int64_t frame, bool keep) {
    try {
        const Rope in = ropeFromBytes(store, file.data(), file.size());
        // A changed size can be one of 100 megapixels, which would take most of the test's time
        const auto opened = image::openPicture(in, true);
        if (!opened) return std::nullopt;
        while (!opened->walk(1000)) {
        }
        uint64_t area = uint64_t{opened->width()} * opened->height();
        for (const image::Picture& p : opened->frames()) area += uint64_t{p.width} * p.height;
        if (area > 250'000) return std::nullopt;
        const RunResult r = runOp(store, decode(), asked(frame, false, keep), {{"in", in}});
        // The frame that's left of an animation has indexes, as a still picture has
        image::RowReader reader(r.outputs[0]);
        const image::Info& info = reader.info();
        Pixels p{{}, size_t{4} * info.width};
        p.rows.resize(p.rowBytes * info.height);
        for (uint32_t y = 0; y < info.height; ++y)
            reader.rgba8(y, 0, info.width, &p.rows[y * p.rowBytes]);
        // What's left of an animation can be a still picture, whose pixels that don't show have
        // their colours
        for (size_t i = 0; !opened->frames().empty() && i < p.rows.size(); i += 4)
            if (!p.rows[i + 3]) std::fill_n(&p.rows[i], 4, uint8_t{0});
        return p;
    } catch (const OpError&) {
        return std::nullopt;
    } catch (const image::Fault&) {
        return std::nullopt;
    }
}

// Files with a bit changed or their end cut off: no row that Keep damaged gives of one that's
// refused without it is another than the sound file's. `fromBottom`: a short picture is the lower
// part. Returns how many gave rows. `untold`: whether a file of this many bytes can't be told from
// a sound one, so that zeros among them aren't noticed
enum class Harm : uint8_t { Bit, Cut, Zeros, CutThenZeros };
int keptRows(Tally& t, Store& store, const std::string& name, const Bytes& sound, int64_t frame,
             bool fromBottom, std::mt19937& random, Harm harm, int times = 60,
             const std::function<bool(size_t)>& untold = {}) {
    const auto want = pixelsOf(store, sound, frame, false);
    if (!t.check(want.has_value(), name + ": the sound file")) return 0;
    int gave = 0;
    for (int i = 0; i < times; ++i) {
        Bytes file = sound;
        const size_t at = random() % file.size(), bit = random() % 8;
        if (harm == Harm::Cut)
            file.resize(at);
        else if (harm == Harm::Zeros)
            std::fill(file.begin() + static_cast<std::ptrdiff_t>(at), file.end(), uint8_t{0});
        else if (harm == Harm::CutThenZeros) {
            file.resize(at);
            file.resize(at + random() % (sound.size() - at));
        } else
            file[at] ^= static_cast<uint8_t>(1u << bit);
        // Nothing may say that a bit is another
        const auto whole = pixelsOf(store, file, frame, false);
        if (whole && (harm == Harm::Bit || (untold && untold(file.size())))) continue;
        const auto got = whole ? whole : pixelsOf(store, file, frame, true);
        if (!got) continue;
        ++gave;
        const size_t n = got->rows.size();
        const bool same =
            got->rowBytes == want->rowBytes && n <= want->rows.size() &&
            std::equal(got->rows.begin(), got->rows.end(),
                       want->rows.begin() +
                           static_cast<std::ptrdiff_t>(fromBottom ? want->rows.size() - n : 0));
        t.check(same, name +
                          (harm == Harm::Cut   ? ", cut at "
                           : harm != Harm::Bit ? ", zeros from "
                                               : ", another bit " + std::to_string(bit) + " at ") +
                          std::to_string(at) + ": the rows kept aren't the picture's");
    }
    return gave;
}

void damagedFiles(Tally& t, Store& store) {
    std::mt19937 random(11);
    int bits = 0, cuts = 0;
    for (int i = 0; i < 40; ++i) {
        const uint32_t w = 3 + random() % 30, h = 3 + random() % 30, colours = 2 + random() % 200;
        auto noise = [&](uint32_t width, uint32_t height) {
            Bytes v(size_t{width} * height);
            // Runs too: long strings of the table, and long runs of a BMP
            for (size_t k = 0; k < v.size(); ++k)
                v[k] = k && random() % 3 ? v[k - 1] : static_cast<uint8_t>(random() % colours);
            return v;
        };
        std::vector<GifFrame> frames;
        // mt19937 gives 64-bit numbers with some libraries
        const auto below = [&](uint32_t n) { return static_cast<uint32_t>(random() % n); };
        for (uint32_t k = 0; k <= random() % 3; ++k) {
            GifFrame f{0, 0, w, h};
            if (k) f = {below(w), below(h), 1 + below(w), 1 + below(h)};
            f.dispose = random() % 4;
            f.interlaced = random() % 3 == 0;
            f.data = gifData(noise(f.width, f.height), 1 + random() % 255);
            frames.push_back(std::move(f));
        }
        const Bytes gif = gifOf(w, h, frames);
        for (int64_t frame = 1; frame <= static_cast<int64_t>(frames.size()); ++frame) {
            const std::string name =
                "GIF " + std::to_string(i) + ", frame " + std::to_string(frame);
            bits += keptRows(t, store, name, gif, frame, false, random, Harm::Bit);
            cuts += keptRows(t, store, name, gif, frame, false, random, Harm::Cut);
        }
        const BmpHead kinds[] = {{40, w, h, 24}, {40, w, h, 8, 0, 0, i % 2 == 0}, {40, w, h, 8, 1}};
        for (const BmpHead& head : kinds) {
            Bytes bmp = bmpHead(head);
            const Bytes v = noise(w * head.bits / 8, h);
            const size_t row = v.size() / h;
            for (uint32_t y = 0; y < h; ++y) {
                const auto line = v.begin() + static_cast<std::ptrdiff_t>(y * row);
                if (!head.compression) {
                    bmp.insert(bmp.end(), line, line + static_cast<std::ptrdiff_t>(row));
                    bmp.resize(bmp.size() + (4 - row % 4) % 4);
                    continue;
                }
                for (size_t x = 0, n; x < row; x += n) {
                    for (n = 1; x + n < row && line[static_cast<std::ptrdiff_t>(x + n)] ==
                                                   line[static_cast<std::ptrdiff_t>(x)];)
                        ++n;
                    putLe(bmp, n, 1);
                    bmp.push_back(line[static_cast<std::ptrdiff_t>(x)]);
                }
                putLe(bmp, y + 1 < h ? 0 : 0x100, 2);
            }
            for (size_t k = 0; k < 4; ++k) bmp[2 + k] = static_cast<uint8_t>(bmp.size() >> (8 * k));
            const std::string name = "BMP " + std::to_string(i) + ", " + std::to_string(head.bits) +
                                     (head.compression ? " bits in runs" : " bits");
            bits += keptRows(t, store, name, bmp, 1, !head.topDown, random, Harm::Bit);
            cuts += keptRows(t, store, name, bmp, 1, !head.topDown, random, Harm::Cut);
        }
    }
    t.check(bits > 50 && cuts > 1000,
            "damaged files gave rows: " + std::to_string(bits) + " and " + std::to_string(cuts));
}

// The vectors' JPEGs, of every kind
void damagedJpegs(Tally& t, Store& store, const std::vector<OpVectors>& vectors) {
    std::mt19937 random(12);
    int files = 0, bits = 0, cuts = 0, zeros = 0;
    for (const auto& v : vectors) {
        for (const auto& one : v.cases) {
            if (one.file.find("vectors/jpeg.json") == std::string::npos || !one.errorKey.empty() ||
                one.params.count("keepRows"))
                continue;
            const Bytes& file = one.inputs.at("in").bytes;
            if (file.size() > 6000) continue;
            ++files;
            bits += keptRows(t, store, one.name, file, 1, false, random, Harm::Bit, 40);
            cuts += keptRows(t, store, one.name, file, 1, false, random, Harm::Cut, 40);
            zeros += keptRows(t, store, one.name, file, 1, false, random, Harm::Zeros, 40);
        }
    }
    t.check(files > 100 && bits > 5 && cuts > 500 && zeros > 500,
            std::to_string(files) + " JPEGs gave rows: " + std::to_string(bits) + ", " +
                std::to_string(cuts) + " and " + std::to_string(zeros));
}

// Where a WebP's picture is: its chunk's header, and the data's length. The bytes around the chunks
// are the file's own
struct WebpData {
    size_t at = 12, size = 0;
    size_t end() const { return at + 8 + size; }
};
WebpData webpData(const Bytes& file) {
    WebpData p;
    for (;; p.at = p.end() + p.size % 2) {
        p.size = media::le32(file.data() + p.at + 4);
        if (!std::memcmp(file.data() + p.at, "VP8 ", 4) ||
            !std::memcmp(file.data() + p.at, "VP8L", 4))
            return p;
    }
}

// Zeros behind a lossy picture's data are counted each. A second time with its second half empty:
// the node says so when enough of the zeros were read as pixels
void leftOver(Tally& t, Store& store, const std::string& name, const Bytes& sound, int& said) {
    const WebpData p = webpData(sound);
    const auto from = sound.begin() + static_cast<std::ptrdiff_t>(p.at + 8);
    const Bytes data(from, from + static_cast<std::ptrdiff_t>(p.size));
    for (const bool emptied : {false, true}) {
        std::optional<int64_t> flushed;
        for (size_t zeros = 40; zeros--;) {
            Bytes d = data;
            if (emptied)
                std::fill(d.begin() + static_cast<std::ptrdiff_t>(d.size() / 2), d.end(),
                          uint8_t{0});
            d.resize(d.size() + zeros);
            Bytes file(sound.begin(), sound.begin() + static_cast<std::ptrdiff_t>(p.at + 4));
            putLe(file, d.size(), 4);
            file.insert(file.end(), d.begin(), d.end());
            file.resize(file.size() + d.size() % 2);
            const size_t after = file.size() - 8;
            for (size_t k = 0; k < 4; ++k) file[4 + k] = static_cast<uint8_t>(after >> (8 * k));
            uint64_t left = 0;
            std::string facts;
            try {
                const Rope in = ropeFromBytes(store, file.data(), file.size());
                const RunResult r = runOp(store, decode(), asked(1, false, false), {{"in", in}});
                left = image::RowReader(r.outputs[0]).info().leftOut;
                const Bytes text = readRope(r.outputs[r.outputs.size() - 1]);
                facts.assign(text.begin(), text.end());
            } catch (const OpError&) {
                t.check(emptied, name + ": refused with zeros behind its data");
                break;
            }
            const auto added = static_cast<int64_t>(zeros);
            if (!flushed) flushed = static_cast<int64_t>(left) - added;
            const int64_t want = added + *flushed > 2 ? added + *flushed : 0;
            t.check(static_cast<int64_t>(left) == want,
                    name + ", " + std::to_string(zeros) + " zeros behind it: " +
                        std::to_string(left) + " left over, not " + std::to_string(want));
            if (!emptied) t.check(*flushed <= 2, name + ": left over " + std::to_string(*flushed));
            size_t empty = 0;
            while (empty < d.size() && !d[d.size() - 1 - empty]) ++empty;
            const bool says = facts.find("emptyEnd") != std::string::npos;
            said += says;
            t.check(says == (left > 3 && empty >= left + 16),
                    name + ", " + std::to_string(empty) + " zeros, " + std::to_string(left) +
                        " left over: " + facts);
        }
    }
}

// Cut inside the picture, with zeros behind up to each length past the picture's end: the same as
// cut alone, but at the picture's own end, where some writers' whole files end too
int zerosBehind(Tally& t, Store& store, const std::string& name, const Bytes& sound) {
    const WebpData p = webpData(sound);
    int tried = 0;
    for (const size_t part : {4, 6, 7}) {
        const size_t at = p.at + 8 + p.size * part / 8;
        const Bytes cut(sound.begin(), sound.begin() + static_cast<std::ptrdiff_t>(at));
        for (const bool keep : {false, true}) {
            const auto of = [&](const Bytes& file) {
                return result(store, ropeFromBytes(store, file.data(), file.size()),
                              asked(1, false, keep), nullptr, 0);
            };
            const std::string want = of(cut);
            for (size_t n = p.end() - 1; n < sound.size(); ++n) {
                if (n == p.end() || n == p.end() + p.size % 2) continue;
                Bytes file = cut;
                file.resize(n);
                const std::string got = of(file);
                ++tried;
                if (!t.check(got == want, name + ", cut at " + std::to_string(at) +
                                              ", zeros up to " + std::to_string(n) + ": " + got +
                                              "\n    without them: " + want))
                    break;
            }
        }
    }
    return tried;
}

// The vectors' WebPs, lossy and lossless
void damagedWebps(Tally& t, Store& store, const std::vector<OpVectors>& vectors) {
    std::mt19937 random(13);
    int files = 0, cuts = 0, zeros = 0, said = 0, behind = 0;
    for (const auto& v : vectors) {
        for (const auto& one : v.cases) {
            if (one.file.find("webp") == std::string::npos || !one.errorKey.empty() ||
                one.file.find("animation") != std::string::npos || one.params.count("keepRows"))
                continue;
            const Bytes& file = one.inputs.at("in").bytes;
            ++files;
            keptRows(t, store, one.name, file, 1, false, random, Harm::Bit, 40);
            cuts += keptRows(t, store, one.name, file, 1, false, random, Harm::Cut, 40);
            const WebpData p = webpData(file);
            const size_t end = size_t{media::le32(file.data() + 4)} + 8;
            zeros += keptRows(
                t, store, one.name, file, 1, false, random, Harm::CutThenZeros, 40,
                [&](size_t n) { return n == p.end() || n == p.end() + p.size % 2 || n >= end; });
            if (!std::memcmp(file.data() + p.at, "VP8 ", 4) &&
                one.file.find("webp.json") != std::string::npos)
                leftOver(t, store, one.name, file, said);
            if (file.size() == end && file.size() > p.end() + 8)
                behind += zerosBehind(t, store, one.name, file);
        }
    }
    t.check(files > 50 && cuts > 200 && zeros > 200 && said > 20 && behind > 1000,
            std::to_string(files) + " WebPs gave rows: " + std::to_string(cuts) + " and " +
                std::to_string(zeros) + "; an empty end was said " + std::to_string(said) +
                " times, " + std::to_string(behind) + " had zeros behind a cut");
}

// The vectors' animated ones, at a frame that each is asked for
void damagedAnimations(Tally& t, Store& store, const std::vector<OpVectors>& vectors) {
    std::mt19937 random(14);
    int files = 0, bits = 0, cuts = 0, zeros = 0;
    for (const auto& v : vectors) {
        for (const auto& one : v.cases) {
            const auto frame = one.params.find("frame"), take = one.params.find("take");
            if (one.file.find("webp-animation") == std::string::npos || !one.errorKey.empty() ||
                one.params.count("keepRows") || frame == one.params.end() || !frame->second.i ||
                take == one.params.end() || take->second.s == "stored")
                continue;
            const Bytes& file = one.inputs.at("in").bytes;
            const int64_t n = frame->second.i;
            ++files;
            bits += keptRows(t, store, one.name, file, n, false, random, Harm::Bit, 30);
            cuts += keptRows(t, store, one.name, file, n, false, random, Harm::Cut, 30);
            // Files that lack no more than writers miscount
            const size_t end = size_t{media::le32(file.data() + 4)} + 8;
            zeros += keptRows(t, store, one.name, file, n, false, random, Harm::CutThenZeros, 30,
                              [&](size_t size) { return size + 8 >= end; });
        }
    }
    t.check(files > 100 && bits > 100 && cuts > 500 && zeros > 500,
            std::to_string(files) + " animated WebPs gave rows: " + std::to_string(bits) + ", " +
                std::to_string(cuts) + " and " + std::to_string(zeros));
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

// Lossy WebP frames of noise, each but the first a row less than the picture
Bytes webpRecording(uint32_t side, uint32_t frames) {
    std::mt19937 random(5);
    std::vector<WebpFrame> all;
    for (uint32_t k = 0; k < frames; ++k) {
        // Its first part says nothing of its own; any samples can follow
        constexpr uint32_t kFirst = 400;
        WebpFrame f{0, 0, {side, k ? side - 1 : side, false, kFirst}, Bytes(size_t{side} * side)};
        std::generate(f.data.begin() + kFirst, f.data.end(),
                      [&] { return static_cast<uint8_t>(random()); });
        all.push_back(std::move(f));
    }
    return webpAnimation(side, side, all);
}

// A lossless WebP's data: a table of so many colours, then pixels that are all its first
Bytes fewColours(uint32_t colours) {
    // Five codes of one symbol each
    constexpr uint64_t kCodes = 0x11111;
    Bytes out;
    putLe(out, uint64_t{7} | uint64_t{colours - 1} << 3 | kCodes << 12, 4); // the table, no cache
    putLe(out, kCodes << 3, 3); // no more transforms, no cache, one set of codes
    return out;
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
    std::string said;
    const auto ropeOf = [&](const Bytes& b) { return ropeFromBytes(store, b.data(), b.size()); };
    const auto refusal = [&](const Bytes& picture) -> std::string {
        RunOptions o;
        o.memoryLimit = 48u << 20;
        try {
            runOp(store, decode(), {}, {{"in", ropeOf(picture)}}, o);
        } catch (const OpError& e) {
            return e.id().name;
        }
        return "";
    };
    // The bytes that a picture's refusal names, with a MiB to run in
    const auto needed = [&](const Bytes& picture, int64_t frame = 1) -> uint64_t {
        RunOptions o;
        o.memoryLimit = 1u << 20;
        try {
            runOp(store, decode(), asked(frame, false, false), {{"in", ropeOf(picture)}}, o);
        } catch (const OpError& e) {
            for (const ErrorValue& v : e.values())
                if (v.name == "needed") return std::stoull(v.value);
        }
        return 0;
    };
    said = refusal(file);
    t.check(said == "memory", "3,000 x 3,000 of 8 bytes in 48 MiB: " + said);

    // One in several scans keeps its coefficients, two bytes for each sample
    Bytes jpeg = jpegHead({3000, 3000, 2, {0x11, 0x11, 0x11}});
    jpegScan(jpeg, {{1, 2, 3}, 0, 0, 0, 0}, {1});
    said = refusal(jpeg);
    t.check(said == "memory", "a progressive JPEG of 3,000 x 3,000 in 48 MiB: " + said);

    // The room is there, in gaps of a MiB at most
    setOpMemoryCeiling(0, 1u << 20);
    Bytes gaps = jpegHead({1600, 1200, 2, {0x22, 0x11, 0x11}});
    // Its 45,000 blocks are the four bits that say no difference
    jpegScan(gaps, {{1, 2, 3}, 0, 0, 0, 0}, Bytes(22500));
    gaps.insert(gaps.end(), {0xFF, 0xD9});
    said = refusal(gaps);
    setOpMemoryCeiling(0);
    t.check(said.empty(), "a progressive JPEG of 1,600 x 1,200 with the memory in gaps: " + said);

    // A lossless WebP is whole in memory, as four bytes a pixel in one block
    const Bytes codes{0x88, 0x88,
                      0x08}; // no transforms, and five codes of one symbol: all pixels 0
    said = refusal(webpOf({4000, 3200, true}, codes));
    t.check(said == "memory", "a lossless WebP of 4,000 x 3,200 in 48 MiB: " + said);
    setOpMemoryCeiling(0, 1u << 20);
    said = refusal(webpOf({1600, 1200, true}, codes));
    setOpMemoryCeiling(0);
    t.check(said == "memory", "a lossless WebP with the memory in gaps: " + said);

    // Its block is taken before its data is read: what the reading takes would lie in the only
    // piece of memory that's large enough
    struct Watched : CountedFile {
        Watched(const Bytes& b, Store& s) : CountedFile(b), store(s) {}
        bool readAt(uint64_t offset, uint8_t* dst, size_t n) const override {
            held.push_back(store.opUsed());
            return CountedFile::readAt(offset, dst, n);
        }
        Store& store;
        mutable std::vector<uint64_t> held;
    };
    Bytes long_ = codes;
    long_.resize(3 << 20);
    const Bytes large = webpOf({1600, 1200, true}, long_);
    const auto watched = std::make_shared<Watched>(large, store);
    said = result(store, InputValue::source(store, watched, "watched")->rope,
                  asked(1, false, false), nullptr, 0);
    t.check(said.rfind("image ", 0) == 0 && watched->held.size() > 2 &&
                watched->held.back() >= large.size() + uint64_t{1600} * 1200 * 4,
            "a lossless WebP's block and its data's, " + std::to_string(watched->held.back()) +
                " bytes as its end is read: " + said);

    // The library uses that block, and takes none beside it: there's no room for two. With 16
    // colours or fewer it needs one of a half to an eighth
    const auto within = [&](const Bytes& picture, uint64_t most) {
        const Rope in = ropeOf(picture);
        setOpMemoryCeiling(store.used() + most);
        const std::string got = result(store, in, asked(1, false, false), nullptr, 0);
        setOpMemoryCeiling(0);
        return got;
    };
    // What it says it needs: that block, and little for the rest
    for (const auto& [colours, stored] : {std::pair{16u, 800u}, {17u, 1600u}}) {
        const uint64_t pixels = uint64_t{4} * (uint64_t{stored} * 1200 + 17 * 1600);
        const uint64_t n = needed(webpOf({1600, 1200, true}, fewColours(colours)));
        t.check(n > pixels && n < pixels + pixels / 10,
                "a lossless WebP of " + std::to_string(colours) + " colours says that it needs " +
                    std::to_string(n) + " bytes, its pixels " + std::to_string(pixels));
    }
    // An alpha before a lossless picture is none of it, and isn't read
    const auto afterAlpha = [](size_t size) {
        Bytes chunks;
        webpChunk(chunks, "ALPH", Bytes(size));
        const Bytes picture = webpPicture({1600, 1200, true}, fewColours(200));
        chunks.insert(chunks.end(), picture.begin(), picture.end());
        return webpFile(1600, 1200, 0x10, chunks);
    };
    const uint64_t with = needed(afterAlpha(1 << 20)), little = needed(afterAlpha(2));
    t.check(little && with == little,
            "a lossless WebP after an alpha of a MiB says that it needs " + std::to_string(with) +
                " bytes, and after one of 2 " + std::to_string(little));
    const uint64_t block = uint64_t{4} * 1600 * (1200 + 17);
    said = within(webpOf({1600, 1200, true}, codes), block + block / 2);
    t.check(said.rfind("image ", 0) == 0,
            "a lossless WebP in one and a half times its pixels: " + said);
    said = within(webpOf({1600, 1200, true}, codes), block / 2);
    t.check(said.rfind("memory", 0) == 0, "a lossless WebP in half of its pixels: " + said);
    for (const auto& [colours, held] : {std::pair{16, 2}, {5, 2}, {4, 4}, {3, 4}, {2, 8}, {1, 8}}) {
        said = within(webpOf({1601, 1200, true}, fewColours(colours)), block / held * 3 / 2);
        t.check(said.rfind("image ", 0) == 0, "a lossless WebP of " + std::to_string(colours) +
                                                  " colours in 3/2 of 1/" + std::to_string(held) +
                                                  " of its pixels: " + said);
    }

    // Nothing of it stays when it isn't used: damage before its first row, or no block for its data
    const uint64_t held = store.opUsed();
    said = result(store, ropeOf(webpOf({1600, 1200, true}, Bytes(40, 0xFF))),
                  asked(1, false, false), nullptr, 0);
    t.check(
        said.rfind("badSegment", 0) == 0 && store.opUsed() == held,
        "a damaged lossless WebP leaves " + std::to_string(store.opUsed() - held) + ": " + said);
    setOpMemoryCeiling(0, 1u << 20);
    said =
        result(store, ropeOf(webpOf({400, 300, true}, long_)), asked(1, false, false), nullptr, 0);
    setOpMemoryCeiling(0);
    t.check(said.rfind("memory", 0) == 0 && store.opUsed() == held,
            "a lossless WebP without room for its data leaves " +
                std::to_string(store.opUsed() - held) + ": " + said);

    // An animation's canvas, and the same block for each of its frames: for two there's no room
    const auto animation = [&](uint32_t width, uint32_t height, uint32_t frames) {
        std::vector<WebpFrame> all;
        for (uint32_t k = 0; k < frames; ++k)
            all.push_back({0, 0, {width, height, true}, fewColours(k % 2 ? 17 : 200)});
        return webpAnimation(1600, 1200, all);
    };
    const auto last = [&](const Bytes& picture, uint64_t most, int64_t frame) {
        const Rope in = ropeOf(picture);
        setOpMemoryCeiling(store.used() + most);
        const std::string got = result(store, in, asked(frame, false, false), nullptr, 0);
        setOpMemoryCeiling(0);
        return got;
    };
    const uint64_t canvas = uint64_t{4} * 1600 * 1200;
    said = last(animation(1600, 1200, 5), canvas + block + block / 2, 5);
    t.check(said.rfind("image ", 0) == 0,
            "the lossless frames of a WebP in one and a half times one's pixels: " + said);
    said = last(animation(1600, 1200, 5), canvas + block / 2, 5);
    t.check(said.rfind("memory", 0) == 0, "lossless frames in half of one's pixels: " + said);
    // Of all frames that are read the largest counts, not the one that's asked for
    const uint64_t most = needed(webpAnimation(1600, 1200,
                                               {{0, 0, {1600, 1200, true}, fewColours(200)},
                                                {0, 0, {4, 4, true}, fewColours(200)}}),
                                 2);
    t.check(most > canvas + block && most < canvas + block + block / 10,
            "a small frame over a large one says that it needs " + std::to_string(most) +
                " bytes, the large one's " + std::to_string(canvas + block));
    // Of 3,000 small ones, with 16 KB of pixels each, only what says where they are stays
    said = last(animation(64, 48, 3000), canvas + (4 << 20), 3000);
    t.check(
        said.rfind("image ", 0) == 0 && store.opUsed() == held,
        "3,000 small lossless frames leave " + std::to_string(store.opUsed() - held) + ": " + said);

    // Whichever of its library's allocations fails, and there's enough at last
    Bytes alpha(1 + 200 * 180, 7);
    alpha[0] = 0;
    for (const bool withAlpha : {false, true}) {
        const Bytes lossy =
            webpOf({200, 180, false, 2000, withAlpha ? alpha : Bytes{}}, Bytes(6000));
        const Rope in = ropeOf(lossy);
        const std::string want = result(store, in, asked(1, false, false), nullptr, 0);
        int refused = 0, read = 0;
        for (uint64_t room = 1024; room < 1u << 20; room += room < 1u << 16 ? 1024 : 8192) {
            setOpMemoryCeiling(0, room);
            said = result(store, in, asked(1, false, false), nullptr, 0);
            setOpMemoryCeiling(0);
            (said == want ? read : refused) += 1;
            if (!t.check(said == want || said.rfind("memory", 0) == 0,
                         "a lossy WebP with blocks of " + std::to_string(room) + ": " + said))
                break;
        }
        t.check(want.rfind("image ", 0) == 0 && refused > 3 && read > 3,
                "a lossy WebP with little memory: " + std::to_string(refused) + " refused, " +
                    std::to_string(read) + " read, " + want);
    }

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
    const auto vectors = loadVectors(opsDir, "image/decode");
    for (const auto& v : vectors) {
        std::set<Bytes> done, every;
        for (const auto& one : v.cases) {
            if (one.file.find("animation.json") == std::string::npos) continue;
            const Bytes& file = one.inputs.at("in").bytes;
            if (done.insert(file).second) anyOrder(t, store, one.name, file, seed++);
        }
        t.check(done.size() > 30, "the animations' vectors are there");
        std::mt19937 random(7);
        int lists = 0, shorter = 0;
        for (const auto& one : v.cases) {
            const Bytes& file = one.inputs.at("in").bytes;
            // One that is refused for its size would take that room here, a frame at a time
            if (one.outputErrors.count("all") || file.size() > 20000 || !every.insert(file).second)
                continue;
            for (const bool stored : {false, true})
                for (const bool keep : {false, true})
                    allFrames(t, store, one.name, file, stored, keep, random, lists, shorter);
        }
        t.check(lists > 1000 && shorter > 50, "All frames gave " + std::to_string(lists) +
                                                  " lists and " + std::to_string(shorter) +
                                                  " that end early");
    }
    constexpr uint32_t kSide = 120, kFrames = 40;
    stepReads(t, store, kChunk, recording(kSide, kFrames), kFrames);
    stepReads(t, store, kChunk, gifRecording(kSide, kFrames), kFrames);
    stepReads(t, store, kChunk, webpRecording(kSide, kFrames), kFrames);
    damagedFiles(t, store);
    damagedJpegs(t, store, vectors);
    damagedWebps(t, store, vectors);
    damagedAnimations(t, store, vectors);
    noRoom(t, store);
}

} // namespace bineye::bitsmixer::test

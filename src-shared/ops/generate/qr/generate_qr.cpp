// Generate QR (ENGINE.md, "Generate QR"): Nayuki's QR Code generator makes the symbol, one segment
// with an optional ECI 26 designator before it; the op draws it as a bilevel PNG (image/png.h) or
// an SVG, and as block-character text.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "image/png.h"

#include <qrcodegen.hpp>

#include <algorithm>
#include <array>
#include <cstring>
#include <optional>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::generate_qr_make;
using qrcodegen::QrCode;
using qrcodegen::QrSegment;

// The most a symbol holds: version 40 at level L in numeric mode. More bytes than this fit in no
// mode, so they're never copied whole
constexpr uint64_t kMostData = 7089;
// The largest image: version 40 (177 modules) with a 16-module quiet zone at 32 pixels a module
static_assert((177 + 2 * 16) * 32 <= 8192, "an image's side stays within 8,192 pixels");

enum class Mode { numeric, alphanumeric, byte };

bool alphanumeric(uint8_t c) {
    return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') ||
           std::strchr(" $%*+-./:", c) != nullptr;
}

// The most compact mode that holds every byte (numeric for no bytes at all)
struct Classifier {
    bool digits = true, alnum = true;
    void add(const uint8_t* p, size_t n) {
        for (size_t i = 0; i < n && alnum; ++i) {
            if (p[i] < '0' || p[i] > '9') digits = false;
            if (p[i] == 0 || !alphanumeric(p[i])) alnum = false, digits = false;
        }
    }
    Mode mode() const { return digits ? Mode::numeric : alnum ? Mode::alphanumeric : Mode::byte; }
    // Byte mode: no later byte changes it
    bool settled() const { return !alnum; }
};

QrSegment segmentOf(Mode mode, const std::vector<uint8_t>& data) {
    if (mode == Mode::byte) return QrSegment::makeBytes(data);
    const std::string text(data.begin(), data.end());
    return mode == Mode::numeric ? QrSegment::makeNumeric(text.c_str())
                                 : QrSegment::makeAlphanumeric(text.c_str());
}

std::vector<QrSegment> segmentsOf(Mode mode, const std::vector<uint8_t>& data, bool eci) {
    std::vector<QrSegment> segs;
    if (eci) segs.push_back(QrSegment::makeEci(26));
    segs.push_back(segmentOf(mode, data));
    return segs;
}

QrCode::Ecc eccOf(spec::Level level) {
    switch (level) {
    case spec::Level::l:
        return QrCode::Ecc::LOW;
    case spec::Level::m:
        return QrCode::Ecc::MEDIUM;
    case spec::Level::q:
        return QrCode::Ecc::QUARTILE;
    default:
        return QrCode::Ecc::HIGH;
    }
}

const char* letterOf(spec::Level level) {
    static constexpr std::array<const char*, 4> letters{"L", "M", "Q", "H"};
    return letters[static_cast<size_t>(level)];
}

// The most bytes of this mode a version holds at a level: the longest data the encoder takes, found
// by halving (only a refusal asks)
uint64_t capacity(Mode mode, QrCode::Ecc ecc, int version, bool eci) {
    const uint8_t fill = mode == Mode::numeric ? '0' : mode == Mode::alphanumeric ? 'A' : 'a';
    uint64_t lo = 0, hi = kMostData;
    while (lo < hi) {
        const uint64_t mid = (lo + hi + 1) / 2;
        const std::vector<uint8_t> data(static_cast<size_t>(mid), fill);
        try {
            (void)QrCode::encodeSegments(segmentsOf(mode, data, eci), ecc, version, version, 0,
                                         false);
            lo = mid;
        } catch (const qrcodegen::data_too_long&) {
            hi = mid - 1;
        }
    }
    return lo;
}

[[noreturn]] void refuse(Mode mode, const spec::Params& p, uint64_t size) {
    // Data that version 40 can't hold at the level is too long whatever the version: Auto would
    // refuse it too, so a fixed version's words (which advise Auto) don't apply
    const uint64_t most = capacity(mode, eccOf(p.level), 40, p.eci);
    const bool fixed = p.version == spec::Version::fixed && size <= most;
    const int version = fixed ? static_cast<int>(p.versionNumber) : 40;
    const auto max = fixed ? capacity(mode, eccOf(p.level), version, p.eci) : most;
    std::vector<ErrorValue> values{
        {"size", std::to_string(size)}, {"max", std::to_string(max)}, {"level", letterOf(p.level)}};
    if (fixed) {
        values.push_back({"version", std::to_string(version)});
        throw InputError(mode == Mode::numeric        ? spec::errors::versionNumeric
                         : mode == Mode::alphanumeric ? spec::errors::versionAlphanumeric
                                                      : spec::errors::versionByte,
                         std::move(values));
    }
    throw InputError(mode == Mode::numeric        ? spec::errors::tooLongNumeric
                     : mode == Mode::alphanumeric ? spec::errors::tooLongAlphanumeric
                                                  : spec::errors::tooLongByte,
                     std::move(values));
}

// The symbol with its quiet zone around it: true for a dark module
class Drawn {
public:
    Drawn(const QrCode& qr, int quiet) : qr_(qr), quiet_(quiet), side_(qr.getSize() + 2 * quiet) {}
    int side() const { return side_; }
    bool dark(int x, int y) const {
        x -= quiet_, y -= quiet_;
        const int n = qr_.getSize();
        return x >= 0 && y >= 0 && x < n && y < n && qr_.getModule(x, y);
    }

private:
    const QrCode& qr_;
    int quiet_, side_;
};

void writeString(SinkWriter& out, const std::string& s) {
    out.write(reinterpret_cast<const uint8_t*>(s.data()), s.size());
}

void writePng(const Drawn& d, int module, ChunkSink& out, OpContext& ctx) {
    const auto side = static_cast<uint32_t>(d.side() * module);
    const size_t stride = (side + 7) / 8;
    std::vector<uint8_t> cached(stride);
    int cachedRow = -1;
    image::writeBilevelPng(
        side, side,
        [&](uint32_t y, uint8_t* bits) {
            const int my = static_cast<int>(y) / module;
            if (my != cachedRow) {
                // A module row's pixels: white, then each dark module's run of pixels cleared
                std::fill(cached.begin(), cached.end(), uint8_t{0xFF});
                for (int mx = 0; mx < d.side(); ++mx) {
                    if (!d.dark(mx, my)) continue;
                    for (int px = mx * module; px < (mx + 1) * module; ++px)
                        cached[static_cast<size_t>(px) / 8] &=
                            static_cast<uint8_t>(~(0x80u >> (px % 8)));
                }
                cachedRow = my;
            }
            std::memcpy(bits, cached.data(), stride);
        },
        out, [&] { ctx.checkCancel(); });
}

void writeSvg(const Drawn& d, int module, ChunkSink& sink) {
    SinkWriter out(sink);
    const auto n = std::to_string(d.side());
    const auto px = std::to_string(d.side() * module);
    writeString(out, "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 " + n + " " + n +
                         "\" width=\"" + px + "\" height=\"" + px +
                         "\" shape-rendering=\"crispEdges\">\n<rect width=\"" + n + "\" height=\"" +
                         n + "\" fill=\"#ffffff\"/>\n<path fill=\"#000000\" d=\"");
    // Each row's runs of dark modules, one rectangle each
    for (int y = 0; y < d.side(); ++y) {
        for (int x = 0; x < d.side();) {
            if (!d.dark(x, y)) {
                ++x;
                continue;
            }
            int run = 1;
            while (x + run < d.side() && d.dark(x + run, y)) ++run;
            const auto w = std::to_string(run);
            writeString(out, "M" + std::to_string(x) + " " + std::to_string(y) + "h" + w + "v1h-" +
                                 w + "z");
            x += run;
        }
    }
    writeString(out, "\"/>\n</svg>\n");
    out.flush();
}

// Two module rows a line: the upper half block, the lower, the full block or a space. On a dark
// background the light modules are the blocks; on a light one, the dark modules
void writeText(const Drawn& d, bool darkBackground, ChunkSink& sink) {
    static constexpr std::array<const char*, 4> glyphs{" ", "\xE2\x96\x84", "\xE2\x96\x80",
                                                       "\xE2\x96\x88"};
    SinkWriter out(sink);
    auto block = [&](int x, int y) { return y < d.side() && d.dark(x, y) != darkBackground; };
    for (int y = 0; y < d.side(); y += 2) {
        if (y) out.put('\n');
        for (int x = 0; x < d.side(); ++x) {
            const char* g = glyphs[(block(x, y) ? 2 : 0) + (block(x, y + 1) ? 1 : 0)];
            out.write(reinterpret_cast<const uint8_t*>(g), std::strlen(g));
        }
    }
    out.flush();
}

class GenerateQr : public WholeOp {
    void run(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        const Rope& in = ctx.input().rope();
        const uint64_t size = in.size();

        // The mode, from every byte (a long input is read in pieces, never whole)
        Classifier classify;
        std::vector<uint8_t> data;
        if (size <= kMostData) {
            data.resize(static_cast<size_t>(size));
            in.read(0, data.size(), data.data());
            classify.add(data.data(), data.size());
        } else if (p.mode == spec::Mode::auto_) {
            // Read only until the mode is settled: a byte past the digits and letters decides it
            std::vector<uint8_t> piece(1u << 20);
            for (uint64_t at = 0; at < size && !classify.settled(); at += piece.size()) {
                ctx.checkCancel();
                const size_t n = in.read(at, piece.size(), piece.data());
                classify.add(piece.data(), n);
            }
        }
        const Mode mode = p.mode == spec::Mode::byte ? Mode::byte : classify.mode();
        if (size > kMostData) refuse(mode, p, size);

        const bool fixedVersion = p.version == spec::Version::fixed;
        const int minVersion = fixedVersion ? static_cast<int>(p.versionNumber) : 1;
        const int maxVersion = fixedVersion ? minVersion : 40;
        const int mask = p.mask == spec::Mask::fixed ? static_cast<int>(p.maskNumber) : -1;
        std::vector<QrSegment> segs = segmentsOf(mode, data, p.eci);
        std::optional<QrCode> qr;
        try {
            qr.emplace(
                QrCode::encodeSegments(segs, eccOf(p.level), minVersion, maxVersion, mask, false));
        } catch (const qrcodegen::data_too_long&) {
            refuse(mode, p, size);
        }
        ctx.checkCancel();

        const Drawn drawn(*qr, static_cast<int>(p.quietZone));
        const int module = static_cast<int>(p.moduleSize);
        if (p.format == spec::Format::png)
            writePng(drawn, module, ctx.out(spec::outputs::image), ctx);
        else
            writeSvg(drawn, module, ctx.out(spec::outputs::image));
        writeText(drawn, p.textArt == spec::TextArt::dark, ctx.out(spec::outputs::text));
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(generate_qr_make, GenerateQr)

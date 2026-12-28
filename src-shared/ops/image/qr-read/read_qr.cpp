// Read QR: the QR codes of a picture, found and read by ZXing-C++ (vcpkg-ports/zxing-cpp) in steps.
//
// The library looks at one grey picture, which is made here first. Where pixels are transparent
// they lie on white; nothing says that a code isn't white itself, so when nothing was found there,
// the picture is searched again on black.
#include "ZXing/ReadBarcode.h"
#include "bm_ops_gen.h"
#include "core/op_memory.h"
#include "engine/list.h"
#include "engine/op.h"
#include "image/pixels.h"
#include "record/format.h"
#include "record/record.h"
#include "record/tree_record.h"
#include "text/codec.h"

#include <algorithm>
#include <array>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::image_qr_read;

// The library counts a row's runs in 16 bits
constexpr uint32_t kMaxSide = 65'535;
// A step's work in the library's pixels, for a byte of the step's budget
constexpr uint64_t kPixelsPerByte = 8;
// What the library does between two looks at the cancel
constexpr int64_t kPiece = 1 << 21;

// Which encoding the bytes from `start` on are in, by its ECI number; -1: the code doesn't say
struct Part {
    uint32_t start = 0;
    int32_t eci = -1;
};

struct Code {
    std::vector<uint8_t> bytes;
    std::vector<Part> parts;
    bool stated = false; // an encoding is
    std::string symbology, version, level, mask, unused;
    bool mirrored = false, inverted = false;
    int32_t corners[8] = {};
    int32_t index = -1, size = -1; // its place in a sequence
    std::string parity;
};

// Mode: all of it is written in a mode that has an encoding of its own
enum class Rule : uint8_t { Stated, Utf8, Latin1, Mode, Unknown, Bytes };

struct Reading {
    Rule rule = Rule::Utf8;
    std::vector<const text::Encoding*> parts; // one for each of the code's
    int32_t unknown = 0;                      // the number that isn't known
};

constexpr int32_t kShiftJis = 20, kGb18030 = 32, kBinary = 899;

// The encodings of the ECI numbers (AIM ITS/04-023); nullptr: not one of them
const text::Encoding* encodingOf(int32_t eci) {
    const char* id = nullptr;
    switch (eci) {
    case 0:
    case 2:
        id = "ibm437";
        break;
    case 1:
        id = "iso-8859-1";
        break;
    case kShiftJis:
        id = "shift_jis";
        break;
    case 21:
        id = "windows-1250";
        break;
    case 22:
        id = "windows-1251";
        break;
    case 23:
        id = "windows-1252";
        break;
    case 24:
        id = "windows-1256";
        break;
    case 25:
        id = "utf-16be";
        break;
    case 26:
    case 27: // ASCII and its international version: UTF-8 has them, and refuses what they don't
             // have
    case 170:
        id = "utf-8";
        break;
    case 28:
        id = "big5";
        break;
    case 29: // GB 2312: GBK has all of it
    case 31:
        id = "gbk";
        break;
    case 30:
        id = "euc-kr";
        break;
    case kGb18030:
        id = "gb18030";
        break;
    case 33:
        id = "utf-16le";
        break;
    case 34:
        id = "utf-32be";
        break;
    case 35:
        id = "utf-32le";
        break;
    default:
        if (eci >= 3 && eci <= 18) return text::findEncoding("iso-8859-" + std::to_string(eci - 2));
    }
    return id ? text::findEncoding(id) : nullptr;
}

// How a code's bytes are read as text. Without a statement the library still says which parts were
// written in the Kanji or the Hanzi mode, whose bytes can only be read one way
Reading readingOf(const Code& code) {
    Reading r;
    const auto end = [&](size_t i) {
        return i + 1 < code.parts.size() ? code.parts[i + 1].start : code.bytes.size();
    };
    const auto own = [&](const Part& p) { return p.eci == kShiftJis || p.eci == kGb18030; };
    bool utf8 = true;
    if (code.stated) {
        r.rule = Rule::Stated;
    } else {
        for (size_t i = 0; i < code.parts.size(); ++i)
            if (!own(code.parts[i]))
                utf8 = utf8 && record::validUtf8(code.bytes.data() + code.parts[i].start,
                                                 end(i) - code.parts[i].start);
        r.rule = utf8 ? Rule::Utf8 : Rule::Latin1;
        if (!code.parts.empty() && std::all_of(code.parts.begin(), code.parts.end(), own))
            r.rule = Rule::Mode;
    }
    const text::Encoding* rest = text::findEncoding(utf8 ? "utf-8" : "iso-8859-1");
    for (const Part& p : code.parts) {
        const auto* e = code.stated || own(p) ? encodingOf(p.eci) : rest;
        if (!e) {
            r.rule = p.eci == kBinary ? Rule::Bytes : Rule::Unknown;
            r.unknown = p.eci;
        }
        r.parts.push_back(e);
    }
    return r;
}

struct TextSink {
    std::string out;
    uint64_t wrong = 0;
    void codePoint(uint32_t cp) {
        uint8_t b[4];
        out.append(reinterpret_cast<const char*>(b), text::utf8Of(cp, b));
    }
    void invalid(const uint8_t*, size_t, uint64_t) {
        ++wrong;
        codePoint(0xFFFD);
    }
};

TextSink textOf(const Code& code, const Reading& r) {
    TextSink sink;
    for (size_t i = 0; i < code.parts.size(); ++i) {
        const size_t from = code.parts[i].start;
        const size_t to = i + 1 < code.parts.size() ? code.parts[i + 1].start : code.bytes.size();
        text::Decoder decoder(*r.parts[i]);
        decoder.push(code.bytes.data() + from, to - from, sink);
        decoder.end(sink);
    }
    return sink;
}

// The codes as bytes, for the next run on the same picture: only another Code was asked for
class Packer {
public:
    std::vector<uint8_t> out;
    void number(int64_t v) {
        for (int i = 0; i < 8; ++i)
            out.push_back(static_cast<uint8_t>(static_cast<uint64_t>(v) >> (8 * i)));
    }
    template <class T>
    void bytes(const T& v) {
        number(static_cast<int64_t>(v.size()));
        out.insert(out.end(), v.begin(), v.end());
    }
};
class Unpacker {
public:
    explicit Unpacker(const std::vector<uint8_t>& in) : in_(in) {}
    int64_t number() {
        uint64_t v = 0;
        for (int i = 0; i < 8; ++i) v |= uint64_t{in_.at(at_++)} << (8 * i);
        return static_cast<int64_t>(v);
    }
    template <class T>
    void bytes(T& v) {
        const auto n = static_cast<size_t>(number());
        v.assign(in_.begin() + static_cast<ptrdiff_t>(at_),
                 in_.begin() + static_cast<ptrdiff_t>(at_ + n));
        at_ += n;
    }

private:
    const std::vector<uint8_t>& in_;
    size_t at_ = 0;
};

class ReadQr : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        try {
            switch (phase_) {
            case Phase::Start:
                start(ctx);
                break;
            case Phase::Grey:
                makeGrey(ctx, bytes);
                break;
            case Phase::Search:
                search(ctx, bytes);
                break;
            case Phase::Done:
                break;
            }
        } catch (const std::bad_alloc&) {
            if (!needed_) throw LimitError(spec::errors::memoryAtAll);
            throw LimitError(spec::errors::memory, {{"needed", byteCount(needed_)}});
        }
        return phase_ == Phase::Done;
    }

private:
    enum class Phase : uint8_t { Start, Grey, Search, Done };

    void start(OpContext& ctx) {
        p_ = spec::readParams(ctx.params);
        rows_.emplace(ctx.input().rope());
        width_ = rows_->info().width;
        height_ = rows_->info().height;
        if (Rope kept; ctx.kept && ctx.kept->get("codes", kept)) {
            std::vector<uint8_t> packed(static_cast<size_t>(kept.size()));
            kept.read(0, packed.size(), packed.data());
            unpack(packed);
            finish(ctx);
            return;
        }
        if (width_ > kMaxSide || height_ > kMaxSide)
            throw LimitError(spec::errors::tooLong, {{"width", std::to_string(width_)},
                                                     {"height", std::to_string(height_)},
                                                     {"max", std::to_string(kMaxSide)}});
        // The grey picture, the library's black and white one, its smaller copies (a ninth, and a
        // ninth of that ...) and its thresholds; and, however small the picture, the possible codes
        // it keeps, at most 8,192
        const uint64_t pixels = uint64_t{width_} * height_;
        needed_ = pixels * 9 / 4 + (3 << 20);
        if (needed_ > SIZE_MAX / 2 || needed_ > ctx.memoryAvailable()) throw std::bad_alloc();
        grey_.resize(static_cast<size_t>(pixels));
        searches_ =
            image::hasAlpha(rows_->info()) || rows_->kind() == image::RowKind::Index8 ? 2 : 1;
        phase_ = Phase::Grey;
        progress(ctx);
    }

    void makeGrey(OpContext& ctx, uint64_t bytes) {
        const bool plain = rows_->kind() == image::RowKind::Grey8;
        if (!plain) rgba_.resize(size_t{width_} * 4);
        for (uint64_t did = 0; y_ < height_ && did < bytes; did += uint64_t{width_} * 4) {
            ctx.checkCancel();
            uint8_t* to = grey_.data() + size_t{y_} * width_;
            if (plain) {
                rows_->row(y_, 0, width_, to);
            } else {
                rows_->rgba8(y_, 0, width_, rgba_.data());
                greyRow(to);
            }
            for (uint32_t x = 0; x < width_; ++x) darkest_ &= to[x];
            ++y_;
        }
        if (y_ == height_) {
            if (!clear_) searches_ = 1;
            beginSearch();
        }
        progress(ctx);
    }

    // The library's own weights for red, green and blue
    void greyRow(uint8_t* to) {
        const uint8_t* p = rgba_.data();
        const uint32_t under = black_ ? 0 : 255;
        uint32_t opaque = 255;
        for (uint32_t x = 0; x < width_; ++x, p += 4) {
            const uint32_t grey = (306u * p[0] + 601u * p[1] + 117u * p[2] + 512) >> 10;
            opaque &= p[3];
            to[x] = static_cast<uint8_t>((grey * p[3] + under * (255 - p[3]) + 127) / 255);
        }
        clear_ = clear_ || opaque != 255;
    }

    void beginSearch() {
        // The library allocates for itself, which evicts nothing: what it needs is made free first
        const uint64_t its = needed_ - grey_.size();
        void* room = opAlloc(static_cast<size_t>(its));
        opFree(room);
        if (!room) throw std::bad_alloc();
        ZXing::ReaderOptions options;
        options.setFormats(ZXing::BarcodeFormat::QRCode)
            .setMaxNumberOfSymbols(0)
            .setTryDenoise(true);
        search_.emplace(ZXing::ImageView(grey_.data(), static_cast<int>(width_),
                                         static_cast<int>(height_), ZXing::ImageFormat::Lum),
                        options);
        phase_ = Phase::Search;
    }

    void search(OpContext& ctx, uint64_t bytes) {
        const uint64_t most =
            bytes > UINT64_MAX / kPixelsPerByte ? UINT64_MAX : bytes * kPixelsPerByte;
        for (uint64_t did = 0; did < most;) {
            ctx.checkCancel();
            const auto piece = static_cast<int64_t>(std::min<uint64_t>(most - did, kPiece));
            if (search_->step(piece)) {
                for (const auto& found : search_->take()) take(found);
                search_.reset();
                if (codes_.empty() && !black_ && searches_ == 2) {
                    black_ = true;
                    y_ = 0;
                    phase_ = Phase::Grey;
                    progress(ctx);
                    return;
                }
                order();
                keep(ctx);
                finish(ctx);
                return;
            }
            did += static_cast<uint64_t>(piece);
        }
        progress(ctx);
    }

    // Making the grey picture is about as much as one of the search's passes over it
    void progress(OpContext& ctx) const {
        const uint64_t grey = grey_.size();
        ZXing::BarcodeSearch::Progress at;
        if (search_) {
            at = search_->progress();
            searchTotal_ = static_cast<uint64_t>(at.total);
        }
        const uint64_t one = grey + (searchTotal_ ? searchTotal_ : grey * 14);
        const uint64_t done =
            (black_ ? one : 0) + uint64_t{y_} * width_ + static_cast<uint64_t>(at.done);
        ctx.progress.setSearch(std::min(done, one * searches_), one * searches_,
                               static_cast<uint32_t>(at.tried), static_cast<uint32_t>(at.toTry));
    }

    void take(const ZXing::Barcode& found) {
        Code c;
        c.bytes = found.bytes();
        for (const auto& e : found.encodings())
            c.parts.push_back({static_cast<uint32_t>(e.start), e.eci});
        c.stated = found.hasECI();
        c.symbology = found.symbologyIdentifier();
        c.version = found.extra(ZXing::BarcodeExtra::Version);
        c.level = found.extra(ZXing::BarcodeExtra::ECLevel);
        c.mask = found.extra(ZXing::BarcodeExtra::DataMask);
        c.unused = found.extra(ZXing::BarcodeExtra::UEC);
        c.mirrored = found.isMirrored();
        c.inverted = found.isInverted();
        for (size_t i = 0; i < 4; ++i) {
            c.corners[2 * i] = found.position()[i].x;
            c.corners[2 * i + 1] = found.position()[i].y;
        }
        if (found.isPartOfSequence()) {
            c.index = found.sequenceIndex();
            c.size = found.sequenceSize();
            c.parity = found.sequenceId();
        }
        codes_.push_back(std::move(c));
    }

    // From the top down, then from the left. The keys are sorted, as the codes are large
    void order() {
        std::vector<std::array<int64_t, 3>> keys; // the highest corner, the leftmost, which code
        for (const Code& c : codes_) {
            const auto least = [&](size_t axis) {
                return std::min({c.corners[axis], c.corners[axis + 2], c.corners[axis + 4],
                                 c.corners[axis + 6]});
            };
            keys.push_back({least(1), least(0), static_cast<int64_t>(keys.size())});
        }
        std::sort(keys.begin(), keys.end());
        std::vector<Code> sorted;
        sorted.reserve(codes_.size());
        for (const auto& key : keys)
            sorted.push_back(std::move(codes_[static_cast<size_t>(key[2])]));
        codes_ = std::move(sorted);
    }

    void keep(OpContext& ctx) const {
        if (!ctx.kept) return;
        Packer pack;
        pack.number(darkest_);
        pack.number(static_cast<int64_t>(codes_.size()));
        for (const Code& c : codes_) {
            pack.bytes(c.bytes);
            pack.number(static_cast<int64_t>(c.parts.size()));
            for (const Part& p : c.parts) pack.number(p.start), pack.number(p.eci);
            for (const auto* s :
                 {&c.symbology, &c.version, &c.level, &c.mask, &c.unused, &c.parity})
                pack.bytes(*s);
            for (const int64_t v : {int64_t{c.stated}, int64_t{c.mirrored}, int64_t{c.inverted},
                                    int64_t{c.index}, int64_t{c.size}})
                pack.number(v);
            for (const int32_t v : c.corners) pack.number(v);
        }
        ChunkSink out(ctx.store());
        out.write(pack.out.data(), pack.out.size());
        ctx.kept->put("codes", out.finish());
    }

    void unpack(const std::vector<uint8_t>& packed) {
        Unpacker in(packed);
        darkest_ = static_cast<uint8_t>(in.number());
        codes_.resize(static_cast<size_t>(in.number()));
        for (Code& c : codes_) {
            in.bytes(c.bytes);
            c.parts.resize(static_cast<size_t>(in.number()));
            for (Part& p : c.parts) {
                p.start = static_cast<uint32_t>(in.number());
                p.eci = static_cast<int32_t>(in.number());
            }
            for (auto* s : {&c.symbology, &c.version, &c.level, &c.mask, &c.unused, &c.parity})
                in.bytes(*s);
            c.stated = in.number() != 0;
            c.mirrored = in.number() != 0;
            c.inverted = in.number() != 0;
            c.index = static_cast<int32_t>(in.number());
            c.size = static_cast<int32_t>(in.number());
            for (int32_t& v : c.corners) v = static_cast<int32_t>(in.number());
        }
    }

    // ---- the outputs
    // ------------------------------------------------------------------------------

    void finish(OpContext& ctx) {
        OpVector<uint8_t>().swap(grey_); // `= {}` would keep its memory
        {
            ChunkSink& out = ctx.out(spec::outputs::all);
            list::Builder all(ctx.store(), out, ValueType::Bytes);
            uint64_t at = 0;
            for (const Code& c : codes_) {
                out.write(c.bytes.data(), c.bytes.size());
                all.add(at, c.bytes.size());
                at += c.bytes.size();
            }
            all.finish();
        }
        const auto count = record::numberValue(std::to_string(codes_.size()));
        ctx.out(spec::outputs::count).write(count.value.data(), count.value.size());
        details(ctx);

        std::string facts = "{\"count\":" + std::to_string(codes_.size());
        if (p_.code < 1 || static_cast<uint64_t>(p_.code) > codes_.size()) {
            const InputError e = missing();
            ctx.failOutput(spec::outputs::data, e);
            ctx.failOutput(spec::outputs::text, e);
        } else {
            const auto n = static_cast<uint64_t>(p_.code);
            const Code& code = codes_[static_cast<size_t>(n - 1)];
            ctx.out(spec::outputs::data).write(code.bytes.data(), code.bytes.size());
            chosen(ctx, code, n, facts);
        }
        writeText(ctx, spec::outputs::facts, facts + "}");
        phase_ = Phase::Done;
    }

    InputError missing() const {
        if (codes_.empty() && darkest_ == 255) return InputError(spec::errors::allWhite);
        if (codes_.empty())
            return InputError(spec::errors::none, {{"width", std::to_string(width_)},
                                                   {"height", std::to_string(height_)}});
        if (codes_.size() == 1) return InputError(spec::errors::oneCode);
        return InputError(spec::errors::noCode, {{"count", std::to_string(codes_.size())}});
    }

    // Text, and what the node says of the code (features/image/qr-facts.ts reads it)
    static void chosen(OpContext& ctx, const Code& code, uint64_t n, std::string& facts) {
        const Reading r = readingOf(code);
        facts += ",\"code\":" + std::to_string(n) + ",\"rule\":\"" + ruleName(r.rule) + '"';
        if (r.rule == Rule::Unknown || r.rule == Rule::Bytes) {
            ctx.failOutput(spec::outputs::text,
                           r.rule == Rule::Bytes
                               ? InputError(spec::errors::notText)
                               : InputError(spec::errors::unknownEncoding,
                                            {{"number", std::to_string(r.unknown)}}));
            return;
        }
        const TextSink text = textOf(code, r);
        writeText(ctx, spec::outputs::text, text.out);
        facts += ",\"encodings\":[";
        const auto names = encodingNames(r);
        for (size_t i = 0; i < names.size(); ++i)
            facts += (i ? "," : "") + record::jsonQuoted(names[i]);
        facts += ']';
        if (text.wrong) facts += ",\"wrong\":" + std::to_string(text.wrong);
    }

    static const char* ruleName(Rule r) {
        switch (r) {
        case Rule::Stated:
            return "stated";
        case Rule::Utf8:
            return "utf8";
        case Rule::Latin1:
            return "latin1";
        case Rule::Mode:
            return "mode";
        case Rule::Unknown:
            return "unknown";
        case Rule::Bytes:
            return "bytes";
        }
        return "";
    }

    static std::vector<std::string> encodingNames(const Reading& r) {
        std::vector<std::string> names;
        for (const auto* e : r.parts)
            if (e && std::find(names.begin(), names.end(), e->id) == names.end())
                names.push_back(e->id);
        return names;
    }

    void details(OpContext& ctx) const {
        record::TreeRecord tree(ctx.store(), Rope(), ctx.limits.outputBudget);
        record::TreeBuilder b(tree);
        b.beginRoot(0, 0, true);
        for (const Code& c : codes_) {
            b.beginObject("");
            b.string("kind", c.version.starts_with('M')   ? "Micro QR"
                             : c.version.starts_with('R') ? "rMQR"
                                                          : "QR");
            if (c.version.empty() || c.version.front() == 'M' || c.version.front() == 'R')
                b.string("version", c.version);
            else
                b.numberText("version", c.version, true);
            if (!c.level.empty()) b.string("errorCorrection", c.level);
            if (!c.mask.empty()) b.numberText("mask", c.mask, true);
            b.number("bytes", c.bytes.size());
            const Reading r = readingOf(c);
            b.beginArray("encodings");
            for (const auto& name : encodingNames(r)) b.string("", name);
            b.end();
            b.string("encodingRule", ruleName(r.rule));
            if (r.rule == Rule::Unknown || r.rule == Rule::Bytes)
                b.integer("statedEncoding", r.unknown);
            if (c.symbology == "]Q3" || c.symbology == "]Q4") b.boolean("gs1", true);
            if (!c.unused.empty()) b.numberText("unusedCorrection", c.unused, false);
            b.boolean("inverted", c.inverted);
            b.boolean("mirrored", c.mirrored);
            b.beginArray("corners");
            for (size_t i = 0; i < 8; i += 2) {
                b.beginArray("");
                b.integer("", c.corners[i]);
                b.integer("", c.corners[i + 1]);
                b.end();
            }
            b.end();
            if (c.size > 0) {
                b.beginObject("sequence");
                b.integer("place", c.index + 1);
                b.integer("of", c.size);
                b.string("parity", c.parity);
                b.end();
            }
            b.end();
        }
        b.end();
        tree.finish(ctx.out(spec::outputs::details), b.item());
    }

    static void writeText(OpContext& ctx, size_t output, const std::string& s) {
        ctx.out(output).write(reinterpret_cast<const uint8_t*>(s.data()), s.size());
    }

    Phase phase_ = Phase::Start;
    spec::Params p_{};
    std::optional<image::RowReader> rows_;
    uint32_t width_ = 0, height_ = 0, y_ = 0;
    uint64_t needed_ = 0;   // the memory that's taken at once
    bool clear_ = false;    // a pixel isn't opaque
    bool black_ = false;    // they lie on black now
    uint8_t darkest_ = 255; // no lighter than the darkest pixel, on black too
    uint64_t searches_ = 1;
    mutable uint64_t searchTotal_ = 0;
    OpVector<uint8_t> grey_;
    std::vector<uint8_t> rgba_;
    std::optional<ZXing::BarcodeSearch> search_; // looks at grey_
    std::vector<Code> codes_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(image_qr_read, ReadQr)

#include "image/png_reader.h"

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <cstring>
#include <new>

namespace bineye::image {
namespace {

using media::be16;
using media::be32;
using media::PngChunk;
using media::PngStep;

constexpr size_t kRoom = 256 * 1024;
// What's read of a chunk that isn't a picture's data; its CRC is of all of it
constexpr size_t kBody = 64 * 1024;

std::string number(uint64_t v) {
    return std::to_string(v);
}
std::string offsetText(uint64_t v) {
    char b[24];
    std::snprintf(b, sizeof b, "0x%llX", static_cast<unsigned long long>(v));
    return b;
}
PngFault chunkFault(const char* id, const PngChunk& c) {
    return {id, {{"chunk", c.type()}, {"offset", offsetText(c.at)}}};
}
[[noreturn]] void refuse(PngFault f) {
    throw f;
}

// Interlacing's seven passes: the first pixel of each and the steps to the next (section 8.2)
constexpr uint8_t kX0[7] = {0, 4, 0, 2, 0, 1, 0}, kY0[7] = {0, 0, 4, 0, 2, 0, 1},
                  kDx[7] = {8, 8, 4, 4, 2, 2, 1}, kDy[7] = {8, 8, 8, 4, 4, 2, 2};

uint32_t every(uint32_t size, uint32_t first, uint32_t step) {
    return size > first ? (size - first - 1) / step + 1 : 0;
}

// The Orientation of an Exif block's first directory; 0 when it has none
int orientationOf(const std::string& exif) {
    const auto* p = reinterpret_cast<const uint8_t*>(exif.data());
    const size_t n = exif.size();
    if (n < 8 || (p[0] != 'I' && p[0] != 'M') || p[1] != p[0]) return 0;
    const bool le = p[0] == 'I';
    auto u16 = [&](size_t at) { return le ? media::le16(p + at) : be16(p + at); };
    const uint32_t first = le ? media::le32(p + 4) : be32(p + 4);
    if (first > n - 2) return 0;
    const size_t count = u16(first);
    for (size_t i = 0; i < count && first + 2 + (i + 1) * 12 <= n; ++i) {
        const size_t at = first + 2 + i * 12;
        if (u16(at) == 0x0112 && u16(at + 2) == 3) return u16(at + 8);
    }
    return 0;
}

uint8_t paeth(int a, int b, int c) {
    const int pa = b > c ? b - c : c - b;
    const int pb = a > c ? a - c : c - a;
    const int d = a + b - 2 * c;
    const int pc = d < 0 ? -d : d;
    if (pa <= pb && pa <= pc) return static_cast<uint8_t>(a);
    return static_cast<uint8_t>(pb <= pc ? b : c);
}

// Undoes a filter that looks `K` bytes back; `up` is the line above
template <size_t K>
void undo(uint8_t type, uint8_t* x, const uint8_t* up, size_t n) {
    if (type == 1) {
        for (size_t i = K; i < n; ++i) x[i] = static_cast<uint8_t>(x[i] + x[i - K]);
    } else if (type == 3) {
        for (size_t i = 0; i < std::min(K, n); ++i) x[i] = static_cast<uint8_t>(x[i] + up[i] / 2);
        for (size_t i = K; i < n; ++i) x[i] = static_cast<uint8_t>(x[i] + (x[i - K] + up[i]) / 2);
    } else {
        for (size_t i = 0; i < std::min(K, n); ++i) x[i] = static_cast<uint8_t>(x[i] + up[i]);
        for (size_t i = K; i < n; ++i)
            x[i] = static_cast<uint8_t>(x[i] + paeth(x[i - K], up[i], up[i - K]));
    }
}

} // namespace

// ---- the file
// --------------------------------------------------------------------------------------

// The walk ends here: what's before stays readable when it's asked for, or when it's the data of
// the picture itself that ends (its rows say better where)
void PngFile::stop(PngFault f) {
    if (!keep_ && !cut_) refuse(std::move(f));
    if (!damage_) damage_ = std::move(f);
    finish();
}

void PngFile::finish() {
    if (!frames_.empty() && frames_.back().from == frames_.back().to) frames_.pop_back();
    done_ = true;
}

bool PngFile::walk(size_t chunks) {
    while (!done_ && chunks--) {
        PngChunk c;
        const PngStep step = media::pngChunk(in_, at_, c);
        const bool letters = step != PngStep::End && step != PngStep::CutHead &&
                             std::all_of(c.head + 4, c.head + 8, [](uint8_t b) {
                                 return (b >= 'A' && b <= 'Z') || (b >= 'a' && b <= 'z');
                             });
        if (step == PngStep::End || step == PngStep::CutHead || (letters && step == PngStep::Cut)) {
            cut_ = true;
            if (step == PngStep::Cut && (c.is("IDAT") || (c.is("fdAT") && animated_))) chunk(c);
            if (!done_) stop({"fileEnds", {{"offset", offsetText(in_.size())}}});
        } else if (!letters || step == PngStep::TooLong) {
            stop({"notChunk", {{"offset", offsetText(c.at)}}});
        } else {
            chunk(c);
            at_ = c.end();
        }
    }
    return done_;
}

void PngFile::chunk(const PngChunk& c) {
    if (!sawHeader_ && !c.is("IHDR")) refuse(chunkFault("misplaced", c));
    if (c.is("IDAT")) {
        data(c, true);
        return;
    }
    if (sawData_) dataOver_ = true;
    if (c.is("fdAT") && animated_) {
        data(c, false);
        return;
    }

    const std::string body = in_.str(c.data(), std::min<size_t>(c.length(), kBody));
    uint32_t crc = crc32Update(media::pngTypeCrc(c), reinterpret_cast<const uint8_t*>(body.data()),
                               body.size());
    std::vector<uint8_t> part;
    for (uint64_t at = body.size(); at < c.length(); at += part.size()) {
        part.resize(std::min<size_t>(static_cast<size_t>(c.length() - at), kBody));
        in_.read(c.data() + at, part.size(), part.data());
        crc = crc32Update(crc, part.data(), part.size());
    }
    if (crc != media::pngSaidCrc(in_, c)) {
        PngFault f = chunkFault("checksum", c);
        // Its pixels can't be known without these
        if (c.is("IHDR") || c.is("PLTE") || c.is("tRNS")) refuse(std::move(f));
        const bool last = c.is("acTL") || c.is("fcTL") || c.is("IEND") || c.head[4] < 'a';
        if (last || !keep_) {
            stop(std::move(f));
        } else if (!damage_) {
            damage_ = std::move(f);
        }
        return;
    }

    const auto* p = reinterpret_cast<const uint8_t*>(body.data());
    const size_t n = c.length();
    auto badLength = [&] {
        PngFault f = chunkFault("badLength", c);
        f.values.push_back({"length", number(n)});
        return f;
    };
    if (c.is("IHDR")) {
        ihdr(c, body);
    } else if (c.is("PLTE")) {
        if (header_.colour == 0 || header_.colour == 4) {
            said_.unused = "PLTE";
            return;
        }
        if (sawPalette_ || sawData_) refuse(chunkFault("misplaced", c));
        if (n == 0 || n % 3 || n > 768) refuse(badLength());
        sawPalette_ = true;
        if (header_.colour != 3) return;
        for (size_t i = 0; i < n; i += 3)
            palette_.insert(palette_.end(), {p[i], p[i + 1], p[i + 2], uint8_t{255}});
    } else if (c.is("tRNS")) {
        const uint8_t colour = header_.colour;
        if (colour == 4 || colour == 6) {
            said_.unused = "tRNS";
            return;
        }
        if (sawClear_ || sawData_ || (colour == 3 && !sawPalette_))
            refuse(chunkFault("misplaced", c));
        sawClear_ = true;
        if (colour == 3) {
            if (n > palette_.size() / 4) refuse(badLength());
            for (size_t i = 0; i < n; ++i) palette_[i * 4 + 3] = p[i];
            return;
        }
        if (n != (colour == 0 ? 2u : 6u)) refuse(badLength());
        // Only the bits the depth has count
        const auto mask = static_cast<uint16_t>((1u << header_.depth) - 1);
        clear_.emplace();
        for (size_t i = 0; i < n; i += 2)
            clear_->push_back(static_cast<uint16_t>(be16(p + i) & mask));
    } else if (c.is("acTL")) {
        // After the image data it makes no animation (section 11.3.4)
        if (sawData_) {
            said_.unused = "acTL";
        } else if (animated_) {
            stop(chunkFault("misplaced", c));
        } else if (n != 8) {
            stop(badLength());
        } else {
            animated_ = true;
            saidFrames_ = be32(p);
            plays_ = be32(p + 4);
        }
    } else if (c.is("fcTL") && animated_) {
        if (n != 26)
            stop(badLength());
        else
            frame(c, body);
    } else if (c.is("IEND")) {
        said_.afterEnd = in_.size() - c.end();
        if (animated_ && !frames_.empty() && frames_.back().from == frames_.back().to)
            stop({"noFrameData", {{"frame", number(frames_.size())}}});
        else if (animated_ && frames_.size() != saidFrames_)
            stop(
                {"frameCount", {{"said", number(saidFrames_)}, {"count", number(frames_.size())}}});
        finish();
    } else if (c.is("iCCP")) {
        const size_t end = body.find('\0');
        said_.profile = media::latin1(body.substr(0, std::min<size_t>(end, 79)));
        if (said_.profile.empty()) said_.profile = "ICC";
        said_.gamma.clear();
    } else if (c.is("cICP") && n == 4) {
        if (p[1] == 16 || p[1] == 18) said_.hdr = p[1] == 16 ? "PQ" : "HLG";
        if (said_.profile.empty())
            said_.profile = "cICP " + number(p[0]) + "/" + number(p[1]) + "/" + number(p[2]);
        said_.gamma.clear();
    } else if (c.is("sRGB")) {
        // What unmarked pixels are taken as
        srgb_ = true;
        said_.gamma.clear();
    } else if (c.is("gAMA") && n == 4) {
        if (!srgb_ && said_.profile.empty()) said_.gamma = media::exactDecimal(be32(p), 100000);
    } else if (c.is("eXIf")) {
        said_.orientation = orientationOf(body);
    } else if (c.head[4] < 'a' && !c.is("fcTL") && !c.is("fdAT")) {
        stop(chunkFault("unknownChunk", c));
    }
}

void PngFile::ihdr(const PngChunk& c, const std::string& body) {
    if (sawHeader_) refuse(chunkFault("misplaced", c));
    if (body.size() != 13) {
        PngFault f = chunkFault("badLength", c);
        f.values.push_back({"length", number(body.size())});
        refuse(std::move(f));
    }
    sawHeader_ = true;
    const auto* p = reinterpret_cast<const uint8_t*>(body.data());
    header_.width = be32(p);
    header_.height = be32(p + 4);
    header_.depth = p[8];
    header_.colour = p[9];
    header_.interlaced = p[12] == 1;
    const PngFault size{"badSize",
                        {{"width", number(header_.width)}, {"height", number(header_.height)}}};
    if (!header_.width || !header_.height || header_.width > media::kPngMaxChunk ||
        header_.height > media::kPngMaxChunk)
        refuse(size);
    const uint8_t d = header_.depth, t = header_.colour;
    const bool small = d == 1 || d == 2 || d == 4, whole = d == 8 || d == 16;
    if (!(t == 0   ? small || whole
          : t == 3 ? small || d == 8
                   : (t == 2 || t == 4 || t == 6) && whole))
        refuse({"badColour", {{"colour", number(t)}, {"depth", number(d)}}});
    if (p[10] || p[11] || p[12] > 1)
        refuse({"badMethod",
                {{"compression", number(p[10])},
                 {"filter", number(p[11])},
                 {"interlace", number(p[12])}}});
    if (header_.height > kMaxPixels / header_.width) {
        PngFault f{"tooLarge", size.values};
        f.values.push_back({"max", number(kMaxPixels / 1'000'000)});
        refuse(std::move(f));
    }
}

void PngFile::frame(const PngChunk& c, const std::string& body) {
    const auto* p = reinterpret_cast<const uint8_t*>(body.data());
    const std::string number1 = number(frames_.size() + 1);
    if (!frames_.empty() && frames_.back().from == frames_.back().to)
        return stop({"noFrameData", {{"frame", number(frames_.size())}}});
    if (be32(p) != sequence_)
        return stop({"frameOrder", {{"frame", number1}, {"offset", offsetText(c.at)}}});
    ++sequence_;
    PngPicture f;
    f.width = be32(p + 4);
    f.height = be32(p + 8);
    f.x = be32(p + 12);
    f.y = be32(p + 16);
    f.delay = be16(p + 20);
    f.delayOf = be16(p + 22);
    f.dispose = p[24];
    f.blend = p[25];
    const bool whole = f.width == header_.width && f.height == header_.height;
    // The picture itself, as the first frame, is all of the canvas
    if (!f.width || !f.height || f.x > header_.width || f.width > header_.width - f.x ||
        f.y > header_.height || f.height > header_.height - f.y || (!sawData_ && !whole))
        return stop({"frameOutside",
                     {{"frame", number1},
                      {"width", number(f.width)},
                      {"height", number(f.height)},
                      {"x", number(f.x)},
                      {"y", number(f.y)}}});
    if (f.dispose > 2 || f.blend > 1)
        return stop({"frameRules", {{"frame", number1}, {"offset", offsetText(c.at)}}});
    frames_.push_back(f);
}

void PngFile::data(const PngChunk& c, bool still) {
    // At most to the file's end
    const uint64_t to = std::min(c.end(), in_.size());
    if (still) {
        if (dataOver_) return stop(chunkFault("misplaced", c));
        if (!sawData_) {
            sawData_ = true;
            if (header_.colour == 3 && !sawPalette_) refuse({"noColours", {}});
            stillIsFrame_ = !frames_.empty();
            if (!stillIsFrame_) {
                still_.emplace();
                still_->width = header_.width;
                still_->height = header_.height;
            }
            (stillIsFrame_ ? frames_.back() : *still_).from = c.at;
        }
        (stillIsFrame_ ? frames_.back() : *still_).to = to;
        return;
    }
    if (!sawData_ || frames_.empty() || (frames_.size() == 1 && stillIsFrame_))
        return stop(chunkFault("misplaced", c));
    if (c.length() < 4) {
        PngFault f = chunkFault("badLength", c);
        f.values.push_back({"length", number(c.length())});
        return stop(std::move(f));
    }
    uint8_t b[4];
    if (!in_.read(c.data(), 4, b)) return; // cut before its data starts
    if (be32(b) != sequence_)
        return stop(
            {"frameOrder", {{"frame", number(frames_.size())}, {"offset", offsetText(c.at)}}});
    ++sequence_;
    PngPicture& f = frames_.back();
    if (f.from == f.to) f.from = c.at;
    f.to = to;
}

// ---- what a walk found
// ------------------------------------------------------------------------------

namespace {

// What can end a walk that keeps what came before it
constexpr const char* kWalkFaults[] = {"fileEnds",   "notChunk",     "checksum",   "badLength",
                                       "misplaced",  "noFrameData",  "frameCount", "unknownChunk",
                                       "frameOrder", "frameOutside", "frameRules"};

size_t walkFault(const PngFault& f) {
    size_t id = 0;
    while (id < std::size(kWalkFaults) && std::strcmp(kWalkFaults[id], f.id) != 0) ++id;
    return id;
}

struct Saver {
    static constexpr bool kLoads = false;
    std::vector<uint8_t>& out;
    void raw(const void* p, size_t n) {
        const auto* b = static_cast<const uint8_t*>(p);
        out.insert(out.end(), b, b + n);
    }
};
struct Loader {
    static constexpr bool kLoads = true;
    const uint8_t* p;
    void raw(void* to, size_t n) {
        if (n) std::memcpy(to, p, n);
        p += n;
    }
};

template <class A, class T>
void one(A& a, T& v) {
    a.raw(&v, sizeof v);
}
template <class A, class V>
void list(A& a, V& v) {
    uint64_t n = v.size();
    one(a, n);
    v.resize(static_cast<size_t>(n));
    a.raw(v.data(), v.size() * sizeof v[0]);
}
template <class A, class T, class F>
void maybe(A& a, std::optional<T>& v, F&& f) {
    bool has = v.has_value();
    one(a, has);
    if (!has) return;
    if (!v) v.emplace();
    f(*v);
}

} // namespace

template <class A>
void PngFile::fields(A&& a) {
    for (bool* b : {&done_, &cut_, &sawHeader_, &sawPalette_, &sawData_, &dataOver_, &sawClear_,
                    &srgb_, &animated_, &stillIsFrame_, &header_.interlaced})
        one(a, *b);
    for (uint32_t* n : {&saidFrames_, &plays_, &sequence_, &header_.width, &header_.height})
        one(a, *n);
    one(a, at_);
    one(a, header_.depth);
    one(a, header_.colour);
    list(a, palette_);
    maybe(a, clear_, [&](auto& v) { list(a, v); });
    list(a, frames_);
    maybe(a, still_, [&](auto& v) { one(a, v); });
    maybe(a, damage_, [&](PngFault& f) {
        size_t id = 0;
        if constexpr (!A::kLoads) id = walkFault(f);
        one(a, id);
        f.id = kWalkFaults[id];
        uint64_t n = f.values.size();
        one(a, n);
        f.values.resize(static_cast<size_t>(n));
        for (auto& [name, value] : f.values) list(a, name), list(a, value);
    });
    for (std::string* s : {&said_.profile, &said_.gamma, &said_.hdr, &said_.unused}) list(a, *s);
    one(a, said_.orientation);
    one(a, said_.afterEnd);
}

std::vector<uint8_t> PngFile::found() const {
    std::vector<uint8_t> out;
    if (damage_ && walkFault(*damage_) == std::size(kWalkFaults)) return out;
    const_cast<PngFile*>(this)->fields(Saver{out});
    return out;
}

void PngFile::restore(const std::vector<uint8_t>& found) {
    fields(Loader{found.data()});
}

// ---- a picture's rows
// ------------------------------------------------------------------------------

PngRows::PngRows(const Rope& file, const PngHeader& header, const PngPicture& picture)
    : in_(file), file_(file), header_(header), picture_(picture), next_(picture.from) {
    line_ = header_.rowBytes(picture_.width);
    room_.resize(line_ + 1 + kRoom);
    above_.resize(line_);
    skipEmpty();
    sound_ = {pass_, row_};
    std::memset(&z_, 0, sizeof z_);
    if (zng_inflateInit2(&z_, 15) != Z_OK) throw std::bad_alloc();
}

PngRows::~PngRows() {
    zng_inflateEnd(&z_);
}

uint32_t PngRows::passWidth(uint8_t pass) const {
    return header_.interlaced ? every(picture_.width, kX0[pass], kDx[pass]) : picture_.width;
}
uint32_t PngRows::passHeight(uint8_t pass) const {
    return header_.interlaced ? every(picture_.height, kY0[pass], kDy[pass]) : picture_.height;
}

// To the next pass that has pixels, once this one is over
void PngRows::skipEmpty() {
    while (pass_ < passes() && (!passWidth(pass_) || row_ >= passHeight(pass_))) {
        ++pass_;
        row_ = 0;
    }
    if (row_ == 0 && pass_ < passes()) {
        line_ = header_.rowBytes(passWidth(pass_));
        std::fill(above_.begin(), above_.end(), uint8_t{0});
        up_ = above_.data();
    }
}

uint32_t PngRows::pictureRow() const {
    return header_.interlaced ? kY0[pass_] + row_ * kDy[pass_] : row_;
}

PngRun PngRows::run(const uint8_t* line) const {
    PngRun r{line, pictureRow(), 0, 1, passWidth(pass_)};
    if (header_.interlaced) r.x = kX0[pass_], r.step = kDx[pass_];
    return r;
}

uint32_t PngRows::wholeRows() const {
    const Place& p = whole_;
    if (!header_.interlaced) return p.pass ? picture_.height : p.row;
    for (uint32_t y = 0; y < picture_.height; ++y)
        for (uint8_t k = 0; k < 7; ++k)
            if (y >= kY0[k] && (y - kY0[k]) % kDy[k] == 0 && passWidth(k) &&
                !(k < p.pass || (k == p.pass && (y - kY0[k]) / kDy[k] < p.row)))
                return y;
    return picture_.height;
}

void PngRows::rowFault(const char* id) {
    fault_ = {id,
              {{"row", number(uint64_t{pictureRow()} + 1)},
               {"rows", number(picture_.height)},
               {"offset", offsetText(at_)}}};
    whole_ = {pass_, row_};
}

void PngRows::badIndex(uint32_t index) {
    rowFault("badIndex");
    fault_->values.back() = {"index", number(index)};
}

// A fault inside a chunk: when the chunk's checksum is wrong, that is the damage, and none of its
// bytes can be trusted
void PngRows::settle() {
    over_ = true;
    if (!inChunk_ || cut_) return;
    while (at_ < stop_) {
        span_ = SpanPin(file_, at_);
        const size_t skip = static_cast<size_t>(at_ - span_.start());
        took(span_.data() + skip,
             static_cast<size_t>(std::min<uint64_t>(span_.size() - skip, stop_ - at_)));
    }
    checkChunk();
}

bool PngRows::checkChunk() {
    inChunk_ = false;
    if (crc_ == media::pngSaidCrc(in_, chunk_)) return true;
    fault_ = chunkFault("checksum", chunk_);
    whole_ = sound_;
    over_ = true;
    return false;
}

void PngRows::endOfData() {
    over_ = true;
    if (ended_) return;
    if (!complete()) return rowFault("endsInRow");
    fault_ = {"noSum", {{"offset", offsetText(at_)}}};
    whole_ = {pass_, row_};
}

// Into the next chunk of the picture's data; false at its end, or when the one before is damaged
bool PngRows::nextInput() {
    if (inChunk_) {
        if (cut_) {
            endOfData();
            return false;
        }
        if (!checkChunk()) return false;
    }
    sound_ = {pass_, row_};
    const bool still = chunk_.head[4] ? chunk_.is("IDAT") : isStill();
    while (next_ < picture_.to) {
        const PngStep step = media::pngChunk(in_, next_, chunk_);
        next_ = chunk_.end();
        if (!(still ? chunk_.is("IDAT") : chunk_.is("fdAT"))) continue;
        cut_ = step == PngStep::Cut;
        inChunk_ = true;
        at_ = chunk_.data();
        stop_ = std::min(at_ + chunk_.length(), in_.size());
        crc_ = media::pngTypeCrc(chunk_);
        if (!still) { // the sequence number
            uint8_t b[4];
            in_.read(at_, 4, b);
            crc_ = crc32Update(crc_, b, 4);
            at_ += 4;
        }
        return true;
    }
    endOfData();
    return false;
}

bool PngRows::isStill() {
    PngChunk c;
    media::pngChunk(in_, picture_.from, c);
    return c.is("IDAT");
}

void PngRows::took(const uint8_t* p, size_t n) {
    crc_ = crc32Update(crc_, p, n);
    at_ += n;
}

// One call of the library: the work it did, in bytes
uint64_t PngRows::inflate() {
    constexpr uint64_t kCall = 64, kPiece = 256 << 10;
    if (!inChunk_ || at_ == stop_) {
        nextInput();
        return kCall;
    }
    // The same bytes a call however the file lies in memory: where a call ends is where a fault is
    // said to be
    const auto n = static_cast<uint32_t>(std::min<uint64_t>(stop_ - at_, kPiece));
    if (!span_.size() || at_ < span_.start() || at_ >= span_.start() + span_.size())
        span_ = SpanPin(file_, at_);
    const uint8_t* p = span_.data() + (at_ - span_.start());
    if (span_.start() + span_.size() - at_ < n) {
        across_.resize(n);
        in_.read(at_, n, across_.data());
        p = across_.data();
    }
    if (ended_) {
        extra_ += n;
        took(p, n);
        return kCall + n / 8;
    }
    z_.next_in = p;
    z_.avail_in = n;
    z_.next_out = room_.data() + fill_;
    const auto space = static_cast<uint32_t>(std::min<size_t>(room_.size() - fill_, kRoom));
    z_.avail_out = space;
    const int rc = zng_inflate(&z_, Z_NO_FLUSH);
    if (rc == Z_MEM_ERROR) throw std::bad_alloc();
    const uint32_t used = n - z_.avail_in, made = space - z_.avail_out;
    took(p, used);
    fill_ += made;
    if (rc == Z_STREAM_END) {
        ended_ = true;
    } else if (rc == Z_DATA_ERROR && z_.msg && !std::strcmp(z_.msg, "incorrect data check")) {
        ended_ = wrongSum_ = true;
    } else if ((rc != Z_OK && rc != Z_BUF_ERROR) || (!used && !made)) {
        damaged_ = true;
    }
    return kCall + used + made;
}

const uint8_t* PngRows::nextLine() {
    if (complete()) {
        extra_ += fill_ - start_;
        start_ = fill_ = 0;
    } else if (fill_ - start_ > line_) {
        uint8_t* line = room_.data() + start_;
        start_ += line_ + 1;
        if (line[0] > 4) {
            rowFault("damagedRow");
            return nullptr;
        }
        unfilter(line[0], line + 1);
        up_ = line + 1;
        return line + 1;
    } else if (start_) {
        if (up_ != above_.data()) std::memcpy(above_.data(), up_, line_);
        up_ = above_.data();
        std::memmove(room_.data(), room_.data() + start_, fill_ - start_);
        fill_ -= start_;
        start_ = 0;
    }
    // Every line that came before has been given
    if (damaged_ && !complete()) {
        rowFault("damagedRow");
    } else if (ended_ && !complete()) {
        rowFault("endsInRow");
    } else if (damaged_ || wrongSum_) {
        fault_ = {"dataSum", {{"offset", offsetText(at_)}}};
        whole_ = {pass_, row_};
    }
    return nullptr;
}

void PngRows::unfilter(uint8_t type, uint8_t* line) {
    if (!type) return;
    if (type == 2) {
        for (size_t i = 0; i < line_; ++i) line[i] = static_cast<uint8_t>(line[i] + up_[i]);
        return;
    }
    switch (std::max(1u, header_.bits() / 8)) {
    case 1:
        return undo<1>(type, line, up_, line_);
    case 2:
        return undo<2>(type, line, up_, line_);
    case 3:
        return undo<3>(type, line, up_, line_);
    case 4:
        return undo<4>(type, line, up_, line_);
    case 6:
        return undo<6>(type, line, up_, line_);
    default:
        return undo<8>(type, line, up_, line_);
    }
}

// ---- pixels
// ----------------------------------------------------------------------------------------

PngPixels::PngPixels(const PngFile& file, bool drawn) : file_(file), drawn_(drawn) {
    const PngHeader& h = file.header();
    const bool deep = h.depth == 16;
    if (h.colour == 3 && !drawn)
        format_ = PixelFormat::Index8;
    else if (h.colour == 0 && !drawn && !file.clear())
        format_ = deep ? PixelFormat::Grey16 : PixelFormat::Grey8;
    else
        format_ = deep ? PixelFormat::Rgba16 : PixelFormat::Rgba8;
    bytes_ = kindBytes(rowKind(format_));
}

int64_t PngPixels::convert(const PngRun& run, uint8_t* out) const {
    const PngHeader& h = file_.header();
    const uint8_t* p = run.bytes;
    const uint32_t n = run.count;
    const auto& clear = file_.clear();
    // A sample of 16 bits, or its opposite: PNG's high byte comes first, an image's low byte
    auto put16 = [&](uint32_t v) {
        *out++ = static_cast<uint8_t>(v);
        *out++ = static_cast<uint8_t>(v >> 8);
    };

    if (h.colour == 3) {
        const auto& colours = file_.palette();
        const size_t count = colours.size() / 4;
        const uint32_t mask = (1u << h.depth) - 1;
        for (uint32_t i = 0; i < n; ++i) {
            const uint32_t bit = i * h.depth; // under 2^30: at most 100 million pixels
            const uint32_t v = (p[bit / 8] >> (8 - h.depth - bit % 8)) & mask;
            if (v >= count) return v;
            if (drawn_) {
                std::memcpy(out, &colours[v * 4], 4);
                out += 4;
            } else {
                *out++ = static_cast<uint8_t>(v);
            }
        }
    } else if (h.colour == 0 && h.depth < 16) {
        const uint32_t mask = (1u << h.depth) - 1, scale = 255 / mask;
        const uint32_t none = clear ? (*clear)[0] : 256;
        const bool wide = bytes_ == 4;
        if (!wide && h.depth == 8) {
            std::memcpy(out, p, n);
            return -1;
        }
        for (uint32_t i = 0; i < n; ++i) {
            const uint32_t bit = i * h.depth;
            const uint32_t v = (p[bit / 8] >> (8 - h.depth - bit % 8)) & mask;
            const auto grey = static_cast<uint8_t>(v * scale);
            *out++ = grey;
            if (!wide) continue;
            *out++ = grey;
            *out++ = grey;
            *out++ = v == none ? 0 : 255;
        }
    } else if (h.colour == 0) {
        const uint32_t none = clear ? (*clear)[0] : 65536;
        for (uint32_t i = 0; i < n; ++i, p += 2) {
            const uint32_t v = be16(p);
            put16(v);
            if (bytes_ == 2) continue;
            put16(v);
            put16(v);
            put16(v == none ? 0 : 65535);
        }
    } else if (h.colour == 2 && h.depth == 8) {
        const uint32_t none =
            clear ? uint32_t{(*clear)[0]} | uint32_t{(*clear)[1]} << 8 | uint32_t{(*clear)[2]} << 16
                  : UINT32_MAX;
        for (uint32_t i = 0; i < n; ++i, p += 3, out += 4) {
            out[0] = p[0];
            out[1] = p[1];
            out[2] = p[2];
            out[3] = (p[0] | uint32_t{p[1]} << 8 | uint32_t{p[2]} << 16) == none ? 0 : 255;
        }
    } else if (h.colour == 2) {
        for (uint32_t i = 0; i < n; ++i, p += 6) {
            const uint32_t r = be16(p), g = be16(p + 2), b = be16(p + 4);
            put16(r);
            put16(g);
            put16(b);
            put16(clear && r == (*clear)[0] && g == (*clear)[1] && b == (*clear)[2] ? 0 : 65535);
        }
    } else if (h.colour == 4 && h.depth == 8) {
        for (uint32_t i = 0; i < n; ++i, p += 2, out += 4) {
            out[0] = out[1] = out[2] = p[0];
            out[3] = p[1];
        }
    } else if (h.colour == 4) {
        for (uint32_t i = 0; i < n; ++i, p += 4) {
            const uint32_t v = be16(p);
            put16(v);
            put16(v);
            put16(v);
            put16(be16(p + 2));
        }
    } else if (h.depth == 8) {
        std::memcpy(out, p, size_t{n} * 4);
    } else {
        for (size_t i = 0; i < size_t{n} * 4; ++i, p += 2) put16(be16(p));
    }
    return -1;
}

} // namespace bineye::image

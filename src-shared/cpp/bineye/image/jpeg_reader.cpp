// Reads a JPEG (ITU-T T.81): baseline, extended and progressive, 8 bits a sample, grey, YCbCr and
// RGB. The file's walk goes to the first scan, for its size and what it says of itself; the rows
// read the tables and the scans after them. A picture with everything in one scan is made a few
// rows at a time. One in several, as a progressive one is, keeps its coefficients until its end.
#include "image/picture.h"

#include "image/jpeg_entropy.h"
#include "image/jpeg_pixels.h"
#include "media/jpeg_markers.h"

#include <algorithm>
#include <array>
#include <cstring>

namespace bineye::image {
namespace {

using media::JpegMarker;
using media::JpegSeek;
using media::JpegStep;

constexpr uint32_t kMostFactor = 4, kMostBlocks = 10, kTables = 4, kMostParts = 3;
// What a segment that isn't a picture's data costs in a step
constexpr uint64_t kSegment = 1024;
// So many zeros at the file's end are none of its data: a download that broke off has them, or a
// file that was recovered. Few would do harm too, as they are codes. A whole scan can end in two
// when its picture's last part is even and the tables are its own: that matters only without the
// end mark, and loses rows then, but never gives a wrong one
constexpr uint64_t kZeros = 2;
// The coefficients are kept so many blocks a piece, 512 KiB: the web's memory seldom has room for
// 150 MB in a row, however much of it is free
constexpr size_t kPiece = 4096;

struct Component {
    uint8_t id = 0, h = 1, v = 1, steps = 0; // its sampling, and which table its steps are in
    uint32_t width = 0, height = 0;          // its samples
    uint32_t across = 0, down = 0;           // and the blocks they're in
    jpeg::Spread spread = jpeg::Spread::None;
};

struct Frame {
    uint32_t width = 0, height = 0;
    uint32_t count = 0; // of its components
    std::array<Component, kMostParts> parts;
    uint32_t h = 1, v = 1; // the most of their samplings
    bool progressive = false, rgb = false;
    bool several = false; // the first scan hasn't all of it
    uint32_t mcusAcross() const { return (width + 8 * h - 1) / (8 * h); }
    uint32_t mcusDown() const { return (height + 8 * v - 1) / (8 * v); }

    // Once the height is known
    void layOut() {
        for (uint32_t i = 0; i < count; ++i) {
            Component& c = parts[i];
            c.width = (width * c.h + h - 1) / h;
            c.height = (height * c.v + v - 1) / v;
            c.across = (c.width + 7) / 8;
            c.down = (c.height + 7) / 8;
            c.spread = jpeg::spreadOf(c.h, c.v, h, v, c.width);
        }
    }
    // The components' rows that are made at once, and the last ones before them
    uint64_t ringBytes() const {
        uint64_t n = 0;
        for (uint32_t i = 0; i < count; ++i)
            n += uint64_t{16} * parts[i].v * mcusAcross() * parts[i].h * 8;
        return n;
    }
    // Each row at the picture's size: up to a pixel more than it has, and its pixels
    uint64_t lineBytes() const { return (uint64_t{width} + 1) * (count + 4); }
    uint64_t coefficients() const {
        uint64_t n = 0;
        for (uint32_t i = 0; several && i < count; ++i)
            n += uint64_t{64} * parts[i].across * parts[i].down;
        return n;
    }
};

Fault segmentFault(const char* id, const JpegMarker& m) {
    return {id, {{"chunk", media::jpegMarkerName(m.code)}, {"offset", offsetText(m.at)}}};
}

// The marker at `at`, or the fault that its segment isn't whole
JpegMarker markerAt(media::Bytes& in, uint64_t at, uint64_t end) {
    JpegMarker m;
    switch (media::jpegMarker(in, at, end, m)) {
    case JpegStep::Marker:
        break;
    case JpegStep::BadLength: {
        Fault f = segmentFault("badLength", m);
        f.values.push_back({"length", numberText(m.length)});
        throw f;
    }
    case JpegStep::CutLength:
    case JpegStep::Cut:
        throw Fault{"fileEnds", {{"offset", offsetText(end)}}};
    }
    return m;
}

// The file, as the walk over it leaves it to the rows
struct Source {
    const Rope& file;
    uint64_t end = 0;          // of its data: the zeros after it aren't
    std::vector<Range> others; // the other pictures that it names
    bool keep = false;
};

// ---- the rows
// -----------------------------------------------------------------------------------

struct FreeRoom {
    void operator()(int16_t* p) const { opFree(p); }
};

class JpegRows final : public PictureRows {
public:
    JpegRows(const Source& source, const Frame& f)
        : f_(f), from_(source), in_(source.file), bits_(source.file, source.end) {
        ring_.resize(static_cast<size_t>(f.ringBytes()));
        lines_.resize(static_cast<size_t>(f.lineBytes()));
        uint8_t* at = ring_.data();
        for (uint32_t i = 0; i < f.count; ++i) {
            Part& p = parts_[i];
            static_cast<Component&>(p) = f.parts[i];
            p.stride = size_t{f.mcusAcross()} * p.h * 8;
            p.rows = uint32_t{16} * p.v;
            p.ring = at;
            at += p.stride * p.rows;
            p.sent.fill(kNever);
        }
        if (!f.several) return;
        size_t blocks = 0;
        for (uint32_t i = 0; i < f.count; ++i) {
            parts_[i].first = blocks;
            blocks += size_t{parts_[i].across} * parts_[i].down;
        }
        // A piece would be lost if the list couldn't grow for it
        kept_.reserve((blocks + kPiece - 1) / kPiece);
        for (size_t done = 0; done < blocks; done += kPiece) {
            const size_t n = std::min(kPiece, blocks - done) * 64 * sizeof(int16_t);
            kept_.emplace_back(static_cast<int16_t*>(opAlloc(n)));
            if (!kept_.back()) throw std::bad_alloc();
        }
    }

    bool step(uint64_t bytes, RunTaker& taker) override {
        try {
            for (uint64_t done = 0; !over_ && done < bytes;) {
                if (y_ < ready_) {
                    row(taker);
                    done += uint64_t{f_.width} * 2;
                } else if (y_ == end_ || (fault_ && !making_)) {
                    over_ = true;
                } else if (making_) {
                    done += makeRows();
                } else if (inScan_) {
                    done += scan(bytes - done);
                } else {
                    done += segment();
                }
            }
        } catch (Fault& f) {
            // With bytes left over after a scan it isn't a file that was only cut
            const bool ends = !loose_ && !std::strcmp(f.id, "fileEnds");
            broken(std::move(f), ends);
        }
        return over_;
    }

    const std::optional<Fault>& fault() const override { return fault_; }
    uint32_t wholeRows() const override { return whole_; }
    uint64_t extra() const override { return extra_; }
    // The coefficients kept are half of the way
    uint64_t at() const override {
        if (!f_.several) return at_;
        const uint64_t size = in_.size();
        return making_ ? size / 2 + size / 2 * y_ / f_.height : at_ / 2;
    }
    void say(Said& s) const override {
        s.afterEnd = afterEnd_;
        s.coarse = coarse_;
        s.noEnd = noEnd_;
    }

private:
    static constexpr int8_t kNever = 127;

    struct Part : Component {
        uint8_t* ring = nullptr; // its last rows of samples, `rows` of them, one after another
        size_t stride = 0;
        uint32_t rows = 0;
        uint32_t made = 0;                // the rows of samples there are
        size_t first = 0;                 // its first block among those kept
        bool seen = false;                // in a scan
        bool fresh = false;               // this scan is its first
        std::array<uint16_t, 64> by = {}; // the steps, in rows of eight, as its first scan has them
        // The lowest bit of each coefficient that the scans have brought, in the zigzag's order
        std::array<int8_t, 64> sent;
        jpeg::Coder coder;
        bool complete() const {
            return std::all_of(sent.begin(), sent.end(), [](int8_t low) { return !low; });
        }
    };
    struct Steps {
        bool there = false;
        std::array<uint16_t, 64> by = {}; // in the zigzag's order
    };

    // ---- the segments between the scans

    uint64_t segment() {
        uint64_t passed = 0;
        const JpegSeek seek = media::toJpegMarker(in_, from_.end, at_, passed);
        extra_ += passed;
        loose_ |= passed && scans_;
        if (seek == JpegSeek::More) return media::kJpegWindow;
        if (seek == JpegSeek::End) {
            noMore();
        } else {
            const JpegMarker m = markerAt(in_, at_, from_.end);
            at_ = m.end();
            segment(m);
        }
        return kSegment;
    }

    void segment(const JpegMarker& m) {
        switch (m.code) {
        case media::kDqt:
            return steps(m);
        case media::kDht:
            return codes(m);
        case media::kDri: {
            uint8_t b[2];
            if (m.dataLength() != 2) throw segmentFault("badSegment", m);
            in_.read(m.data(), 2, b);
            interval_ = media::be16(b);
            return;
        }
        case media::kDnl: {
            uint8_t b[2];
            if (m.dataLength() != 2 || !scans_) throw segmentFault("badSegment", m);
            in_.read(m.data(), 2, b);
            if (media::be16(b) != f_.height) throw segmentFault("badSegment", m);
            return;
        }
        case media::kSos:
            return begin(m);
        case media::kEoi:
            return finish(at_);
        case media::kSoi:
            if (m.at) throw segmentFault("misplaced", m);
            return;
        default:
            // The walk has seen the ones before the first scan
            if (m.frame() && scans_) throw segmentFault("misplaced", m);
            // One after a scan's last row is only too many
            if (m.restart() && !scans_) throw segmentFault("misplaced", m);
        }
    }

    void steps(const JpegMarker& m) {
        const std::string body = in_.str(m.data(), static_cast<size_t>(m.dataLength()));
        const auto* p = reinterpret_cast<const uint8_t*>(body.data());
        for (size_t at = 0; at < body.size();) {
            const uint32_t head = p[at++], size = head >> 4 ? 2 : 1;
            if (head >> 4 > 1 || (head & 15) >= kTables || body.size() - at < 64 * size)
                throw segmentFault("badSegment", m);
            Steps& s = steps_[head & 15];
            s.there = true;
            for (size_t k = 0; k < 64; ++k, at += size)
                s.by[k] = size == 2 ? media::be16(p + at) : p[at];
        }
    }

    void codes(const JpegMarker& m) {
        const std::string body = in_.str(m.data(), static_cast<size_t>(m.dataLength()));
        const auto* p = reinterpret_cast<const uint8_t*>(body.data());
        for (size_t at = 0; at < body.size();) {
            const size_t left = body.size() - at - 1;
            const uint32_t head = p[at++];
            size_t n = 0;
            for (size_t i = 0; left >= 16 && i < 16; ++i) n += p[at + i];
            if (left < 16 || left - 16 < n || n > 256 || head >> 4 > 1 || (head & 15) >= kTables ||
                !codes_[head >> 4][head & 15].make(p + at, p + at + 16))
                throw segmentFault("badSegment", m);
            at += 16 + n;
        }
        codesSent_ = true;
    }

    void begin(const JpegMarker& m) {
        const Fault bad = segmentFault("badSegment", m);
        const std::string body = in_.str(m.data(), static_cast<size_t>(m.dataLength()));
        const auto* p = reinterpret_cast<const uint8_t*>(body.data());
        const uint32_t n = body.empty() ? 0 : p[0];
        if (!n || n > f_.count || body.size() != 4 + 2 * size_t{n}) throw bad;
        if (!codesSent_ && !f_.progressive) {
            for (const bool ac : {false, true})
                for (const bool colour : {false, true}) codes_[ac][colour].standard(ac, colour);
        }
        band_ = {};
        if (f_.progressive)
            band_ = {p[1 + 2 * n], p[2 + 2 * n], p[3 + 2 * n] >> 4, p[3 + 2 * n] & 15};
        const auto& [first, last, high, low] = band_;
        // Its DC alone, or a part of one component's AC, and each bit after the one above it
        if (f_.progressive && (last > 63 || first > last || low > 13 || (high && high != low + 1) ||
                               (first ? n > 1 : last > 0)))
            throw bad;
        members_.clear();
        uint32_t blocks = 0;
        for (uint32_t i = 0; i < n; ++i) {
            const uint8_t id = p[1 + 2 * i], tables = p[2 + 2 * i];
            Part* part = nullptr;
            for (uint32_t k = 0; k < f_.count && !part; ++k)
                if (parts_[k].id == id &&
                    std::find(members_.begin(), members_.end(), &parts_[k]) == members_.end())
                    part = &parts_[k];
            if (!part || tables >> 4 >= kTables || (tables & 15) >= kTables) throw bad;
            members_.push_back(part);
            blocks += uint32_t{part->h} * part->v;
            for (int k = first; k <= last; ++k)
                if (part->sent[static_cast<size_t>(k)] != (high ? high : kNever)) throw bad;
            if (first && part->sent[0] == kNever) throw bad;
            part->coder = {&codes_[0][tables >> 4], &codes_[1][tables & 15], 0};
            part->fresh = !part->seen;
            const bool dc = !first && !high, ac = last > 0;
            if ((dc && !part->coder.dc->made()) || (ac && !part->coder.ac->made()) ||
                (!part->seen && !steps_[part->steps].there))
                throw segmentFault("noTable", m);
            if (!part->seen) {
                for (size_t k = 0; k < 64; ++k)
                    part->by[jpeg::kZigzag[k]] = steps_[part->steps].by[k];
                part->seen = true;
            }
        }
        if (n > 1 && blocks > kMostBlocks) throw bad;
        // One component alone has its own blocks and none that only fill up
        const Part& one = *members_[0];
        across_ = n > 1 ? f_.mcusAcross() : one.across;
        down_ = n > 1 ? f_.mcusDown() : one.down;
        mcuX_ = mcuY_ = 0;
        run_ = 0;
        left_ = interval_;
        mark_ = 0;
        ++scans_;
        inScan_ = true;
        bits_.start(at_);
    }

    // No marker is left. Without its end mark a file may have been cut, and no row is missing when
    // each bit of the picture came
    void noMore() {
        if (loose_ || !std::all_of(parts_.begin(), parts_.begin() + f_.count,
                                   [](const Part& p) { return p.complete(); }))
            throw Fault{"fileEnds", {{"offset", offsetText(from_.end)}}};
        noEnd_ = true;
        finish(from_.end);
    }

    // The picture is over: `end` is after it
    void finish(uint64_t end) {
        const uint64_t size = in_.size();
        afterEnd_ = size - end;
        // The pictures it names aren't left over
        for (auto [from, to] : from_.others) {
            from = std::max(from, end);
            to = std::min(to, size);
            if (from >= to) continue;
            afterEnd_ -= to - from;
            end = to;
        }
        for (uint32_t i = 0; i < f_.count; ++i) {
            if (!parts_[i].seen) throw Fault{"noData", {}};
            coarse_ |= !parts_[i].complete();
        }
        if (f_.several) return make(f_.height);
        whole_ = end_ = f_.height;
        over_ = true;
    }

    // ---- a scan

    uint64_t scan(uint64_t bytes) {
        uint64_t done = 0;
        while (done < bytes) {
            if (interval_ && !left_) {
                if (!restart()) return done;
                if (atRestart_) done += media::kJpegWindow;
                continue;
            }
            for (Part* p : members_) {
                const uint32_t h = members_.size() > 1 ? p->h : 1,
                               v = members_.size() > 1 ? p->v : 1;
                for (uint32_t i = 0; i < h * v; ++i) {
                    if (!block(*p, mcuX_ * h + i % h, mcuY_ * v + i / h)) return stopped(), done;
                }
                done += uint64_t{64} * h * v;
            }
            --left_;
            if (++mcuX_ < across_) continue;
            mcuX_ = 0;
            ++mcuY_;
            at_ = bits_.used();
            const uint32_t v = members_.size() > 1 ? 1 : members_[0]->v;
            if (!f_.several && (mcuY_ % v == 0 || mcuY_ == down_))
                rowsMade(mcuY_ / v + (mcuY_ % v ? 1 : 0));
            if (mcuY_ == down_) return ended(), done;
            // The rows it made go out first
            if (!f_.several) return done;
        }
        return done;
    }

    int16_t* kept(const Part& p, uint32_t x, uint32_t y) const {
        const size_t n = p.first + size_t{y} * p.across + x;
        return kept_[n / kPiece].get() + n % kPiece * 64;
    }

    // A block of a scan, at its place among its component's
    bool block(Part& p, uint32_t x, uint32_t y) {
        const bool outside = x >= p.across || y >= p.down;
        int16_t* b = f_.several && !outside ? kept(p, x, y) : spare_;
        if (p.fresh || outside) std::memset(b, 0, 64 * sizeof *b);
        if (!f_.progressive) {
            if (!jpeg::readBlock(bits_, p.coder, b)) return false;
            if (!f_.several && !outside) samples(p, b, x, y);
            return true;
        }
        if (!band_.first)
            return band_.high ? jpeg::readDcMore(bits_, band_.low, b)
                              : jpeg::readDcFirst(bits_, p.coder, band_.low, b);
        return band_.high ? jpeg::readAcMore(bits_, *p.coder.ac, band_, run_, b)
                          : jpeg::readAcFirst(bits_, *p.coder.ac, band_, run_, b);
    }

    void samples(Part& p, const int16_t* b, uint32_t x, uint32_t y) {
        int16_t times[64];
        for (size_t i = 0; i < 64; ++i)
            times[i] = static_cast<int16_t>(std::clamp(b[i] * int32_t{p.by[i]}, -32767, 32767));
        jpeg::samplesOf(times, p.ring + size_t{y * 8 % p.rows} * p.stride + size_t{x} * 8,
                        p.stride);
    }

    // On to the next restart, over the fill bytes before it. False: it isn't there
    bool restart() {
        if (!atRestart_) {
            if (run_ || !bits_.toStop()) return damaged(), false;
            if (bits_.atEnd()) return stopped(true), false;
            at_ = bits_.stop();
        }
        uint64_t passed = 0;
        const JpegSeek seek = media::toJpegMarker(in_, from_.end, at_, passed);
        atRestart_ = seek == JpegSeek::More && !passed;
        if (atRestart_) return true;
        uint8_t code = 0;
        in_.read(at_ + 1, 1, &code);
        if (passed || seek != JpegSeek::Marker) return damaged(), false;
        if (code != media::kRst0 + mark_)
            return code >= media::kRst0 && code <= media::kRst7 ? damaged() : stopped(true), false;
        mark_ = (mark_ + 1) % 8;
        left_ = interval_;
        for (Part* p : members_) p->coder.last = 0;
        bits_.start(at_ + 2);
        return true;
    }

    void ended() {
        inScan_ = false;
        if (run_) return damaged();
        for (Part* p : members_)
            for (int k = band_.first; k <= band_.last; ++k)
                p->sent[static_cast<size_t>(k)] = static_cast<int8_t>(band_.low);
        at_ = bits_.used();
    }

    // ---- the damage

    uint32_t rowNow() const {
        const uint32_t v = members_.size() > 1 ? 1 : members_[0]->v;
        return std::min(f_.height, mcuY_ * 8 * f_.v / v + 1);
    }
    void inRow(const char* id, const char* inScan, uint64_t at, bool ends) {
        Fault f{f_.several ? inScan : id, {}};
        if (f_.several) f.values.push_back({"scan", numberText(scans_)});
        f.values.push_back({"row", numberText(rowNow())});
        f.values.push_back({"rows", numberText(f_.height)});
        f.values.push_back({"offset", offsetText(at)});
        broken(std::move(f), ends);
    }
    void damaged() { inRow("damagedRow", "damagedScan", bits_.used(), false); }
    // A block couldn't be read, or (`surely`) the data stops before the scan's end: with the file,
    // or, when something in between was lost, at a marker
    void stopped(bool surely = false) {
        if (!surely && !bits_.overrun()) return damaged();
        if (bits_.atEnd()) return inRow("endsInRow", "endsInScan", from_.end, !loose_);
        inRow("damagedRow", "damagedScan", bits_.stop(), false);
    }

    // `ends`: the file does, so that what came before is as it was written. Any other damage may be
    // a wrong bit that shows only here
    void broken(Fault&& f, bool ends) {
        fault_ = std::move(f);
        const bool within = inScan_;
        inScan_ = false;
        if (!from_.keep || !ends) {
            over_ = true;
            return;
        }
        // Those that are ready still go out
        if (!f_.several) {
            whole_ = ready_;
            return;
        }
        // A scan to come could have had more for any row that hasn't all its bits
        for (uint32_t i = 0; i < f_.count; ++i) {
            Part& p = parts_[i];
            p.made = p.complete() ? p.height : 0;
            if (!within || band_.low ||
                std::find(members_.begin(), members_.end(), &p) == members_.end())
                continue;
            bool others = true;
            for (int k = 0; k < 64; ++k)
                others &= (k >= band_.first && k <= band_.last) || !p.sent[static_cast<size_t>(k)];
            const uint32_t rows = mcuY_ * (members_.size() > 1 ? p.v : 1) * 8;
            if (others) p.made = std::min(rows, p.height);
        }
        uint32_t rows = 0;
        while (rows < f_.height && hasRow(rows)) ++rows;
        if (!rows) {
            over_ = true;
            return;
        }
        make(rows);
    }

    // ---- the picture's rows

    // The rows of samples that row y of the picture is made of: the one it lies on, and the other
    // one it's next to
    static uint32_t nearRow(const Part& p, uint32_t y, uint32_t most) {
        return static_cast<uint32_t>((uint64_t{2} * y + 1) * p.v / (2 * most));
    }
    static uint32_t farRow(const Part& p, uint32_t y, uint32_t near) {
        if (p.spread != jpeg::Spread::Down && p.spread != jpeg::Spread::Both) return near;
        if (y % 2) return std::min(near + 1, p.height - 1);
        return near ? near - 1 : 0;
    }
    bool hasRow(uint32_t y) const {
        for (uint32_t i = 0; i < f_.count; ++i) {
            const Part& p = parts_[i];
            const uint32_t near = nearRow(p, y, f_.v);
            if (std::max(near, farRow(p, y, near)) >= p.made) return false;
        }
        return true;
    }
    // `mcus` rows of MCUs have their samples
    void rowsMade(uint32_t mcus) {
        for (uint32_t i = 0; i < f_.count; ++i)
            parts_[i].made = std::min(parts_[i].height, mcus * 8 * parts_[i].v);
        while (ready_ < f_.height && hasRow(ready_)) ++ready_;
    }

    // From the coefficients, the first `rows` rows
    void make(uint32_t rows) {
        whole_ = end_ = rows;
        making_ = true;
        group_ = part_ = line_ = 0;
        for (uint32_t i = 0; i < f_.count; ++i) parts_[i].made = 0;
    }
    // A row of one component's blocks
    uint64_t makeRows() {
        Part& p = parts_[part_];
        const uint32_t y = group_ * p.v + line_;
        if (y < p.down)
            for (uint32_t x = 0; x < p.across; ++x) samples(p, kept(p, x, y), x, y);
        if (++line_ == p.v) {
            line_ = 0;
            if (++part_ == f_.count) {
                part_ = 0;
                rowsMade(++group_);
                ready_ = std::min(ready_, end_);
            }
        }
        return uint64_t{64} * p.across;
    }

    // A component's samples for a row of the picture
    const uint8_t* line(const Part& p, uint32_t y, uint8_t* room) const {
        const uint32_t near = nearRow(p, y, f_.v), far = farRow(p, y, near);
        const uint8_t* a = p.ring + near % p.rows * p.stride;
        const uint8_t* b = p.ring + far % p.rows * p.stride;
        switch (p.spread) {
        case jpeg::Spread::None:
            return a;
        case jpeg::Spread::Across:
            jpeg::acrossRow(a, p.width, room);
            return room;
        case jpeg::Spread::Down:
            jpeg::downRow(a, b, y % 2, p.width, room);
            return room;
        case jpeg::Spread::Both:
            jpeg::bothRow(a, b, p.width, room);
            return room;
        case jpeg::Spread::Nearest:
            break;
        }
        if (p.h == f_.h) return a;
        jpeg::nearestRow(a, p.h, f_.h, f_.width, room);
        return room;
    }

    void row(RunTaker& taker) {
        const size_t wide = size_t{f_.width} + 1;
        uint8_t* room = lines_.data();
        const uint8_t* from[kMostParts] = {};
        for (uint32_t i = 0; i < f_.count; ++i) from[i] = line(parts_[i], y_, room + i * wide);
        if (f_.count == 1) {
            std::memcpy(room + wide, from[0], f_.width);
            taker.take({room + wide, y_, 0, 1, f_.width});
        } else {
            uint8_t* out = room + 3 * wide;
            (f_.rgb ? jpeg::rgbaOfRgb : jpeg::rgbaOfYcc)(from[0], from[1], from[2], f_.width, out);
            taker.take({out, y_, 0, 1, f_.width});
        }
        ++y_;
    }

    Frame f_;
    const Source& from_;
    media::Bytes in_;
    jpeg::Bits bits_;
    std::array<Part, kMostParts> parts_;
    std::vector<std::unique_ptr<int16_t, FreeRoom>> kept_; // the coefficients, in pieces
    std::array<Steps, kTables> steps_;
    jpeg::Huffman codes_[2][kTables]; // DC's and AC's
    bool codesSent_ = false;

    uint64_t at_ = 0; // how far in the file
    uint32_t scans_ = 0;
    uint32_t interval_ = 0; // MCUs between two restarts; 0: there are none

    // The scan that's read
    bool inScan_ = false;
    std::vector<Part*> members_;
    jpeg::Band band_;
    uint32_t across_ = 0, down_ = 0; // its MCUs
    uint32_t mcuX_ = 0, mcuY_ = 0;   // the next of them
    uint32_t left_ = 0;              // until the next restart
    uint32_t mark_ = 0, run_ = 0;
    bool atRestart_ = false; // among the fill bytes before one
    alignas(16) int16_t spare_[64] = {};

    OpVector<uint8_t> ring_, lines_;
    bool making_ = false;                           // rows from the kept coefficients
    uint32_t group_ = 0, part_ = 0, line_ = 0;      // the row of blocks that's next
    uint32_t y_ = 0, ready_ = 0, end_ = UINT32_MAX; // the next row, how many there are, and will be
    uint32_t whole_ = 0;

    bool over_ = false, coarse_ = false, noEnd_ = false;
    bool loose_ = false; // bytes after a scan were no marker's
    std::optional<Fault> fault_;
    uint64_t extra_ = 0, afterEnd_ = 0;
};

// ---- the file
// -----------------------------------------------------------------------------------

class JpegFile final : public PictureFile {
public:
    JpegFile(const Rope& file, bool keep) : in_(file), from_{file, file.size(), {}, keep} {}

    bool walk(size_t parts) override {
        for (size_t done = 0; done < parts && !still_;) {
            if (!endFound_)
                findEnd();
            else if (first_)
                findHeight();
            else
                segment();
            done += kWindow / 256;
        }
        return still_.has_value();
    }

    uint32_t width() const override { return frame_.width; }
    uint32_t height() const override { return frame_.height; }
    const Pictures& frames() const override { return frames_; }
    const std::optional<Picture>& still() const override { return still_; }
    const std::optional<Fault>& damage() const override { return damage_; }
    const Said& said() const override { return said_; }
    std::vector<uint8_t> palette(const Picture&) const override { return {}; }
    PixelFormat format(const Picture&, bool) const override {
        return frame_.count == 1 ? PixelFormat::Grey8 : PixelFormat::Rgba8;
    }
    bool opaque(const Picture&) const override { return true; }
    bool inOrder(const Picture&) const override { return true; }
    uint64_t rowMemory(const Picture&) const override {
        return sizeof(JpegRows) + frame_.ringBytes() + frame_.lineBytes() +
               frame_.coefficients() * sizeof(int16_t);
    }
    std::unique_ptr<PictureRows> rows(const Picture&, bool) const override {
        return std::make_unique<JpegRows>(from_, frame_);
    }

private:
    void findEnd() {
        uint8_t b[kWindow];
        auto n = static_cast<size_t>(std::min<uint64_t>(sizeof b, from_.end));
        in_.read(from_.end - n, n, b);
        from_.end -= n;
        while (n && !b[n - 1]) --n;
        from_.end += n;
        if (!n && from_.end) return;
        if (in_.size() - from_.end < kZeros) from_.end = in_.size();
        endFound_ = true;
    }

    void segment() {
        uint64_t passed = 0; // the rows count them
        const JpegSeek seek = media::toJpegMarker(in_, from_.end, at_, passed);
        if (seek == JpegSeek::More) return;
        if (seek == JpegSeek::End) throw Fault{"fileEnds", {{"offset", offsetText(from_.end)}}};
        const JpegMarker m = markerAt(in_, at_, from_.end);
        at_ = m.end();
        if (m.frame()) return header(m);
        switch (m.code) {
        case media::kSoi:
            if (m.at) throw segmentFault("misplaced", m);
            return;
        case media::kEoi:
            throw Fault{"noData", {}};
        case media::kDhp:
        case media::kExp:
            throw Fault{"hierarchical", {}};
        case media::kSof55:
            throw Fault{"lossless", {}};
        case media::kSos:
            return begin(m);
        default:
            break;
        }
        if (m.restart()) throw segmentFault("misplaced", m);
        if (m.code >= media::kApp0 && m.code <= 0xEF) application(m);
    }

    void header(const JpegMarker& m) {
        if (frame_.count) throw segmentFault("misplaced", m);
        // Four rows of four: how the coefficients are coded, with Huffman's codes and then with
        // arithmetic ones; 5 to 7 and 13 to 15 are a hierarchy's
        const uint32_t kind = m.code & 15;
        if (kind % 8 == 3) throw Fault{"lossless", {}};
        if (kind % 8 > 3) throw Fault{"hierarchical", {}};
        if (kind > 8) throw Fault{"arithmetic", {}};
        const std::string body = in_.str(m.data(), static_cast<size_t>(m.dataLength()));
        const auto* p = reinterpret_cast<const uint8_t*>(body.data());
        if (body.size() < 6 || body.size() != 6 + 3 * size_t{p[5]}) {
            Fault f = segmentFault("badLength", m);
            f.values.push_back({"length", numberText(m.length)});
            throw f;
        }
        if (p[0] != 8) throw Fault{"depth", {{"bits", numberText(p[0])}}};
        frame_.progressive = kind == 2;
        frame_.height = media::be16(p + 1);
        frame_.width = media::be16(p + 3);
        frame_.count = p[5];
        // Which of the two is said by a segment that can come later
        if (frame_.count == 4) return;
        if (frame_.count != 1 && frame_.count != kMostParts)
            throw Fault{"channels", {{"count", numberText(frame_.count)}}};
        for (uint32_t i = 0; i < frame_.count; ++i) {
            const uint8_t* q = p + 6 + 3 * i;
            Component& c = frame_.parts[i];
            c.id = q[0];
            c.h = q[1] >> 4;
            c.v = q[1] & 15;
            c.steps = q[2];
            if (!c.h || !c.v || c.h > kMostFactor || c.v > kMostFactor || c.steps >= kTables)
                throw segmentFault("badSegment", m);
            frame_.h = std::max<uint32_t>(frame_.h, c.h);
            frame_.v = std::max<uint32_t>(frame_.v, c.v);
        }
    }

    // The first scan: what comes before it says what the picture is
    void begin(const JpegMarker& m) {
        if (!frame_.count) throw segmentFault("misplaced", m);
        if (frame_.count == 4) throw Fault{"inks", {{"kind", adobe_ == 2 ? "YCCK" : "CMYK"}}};
        // As libjpeg takes it: JFIF has only YCbCr, Adobe's segment says which, and without either
        // the components' names do
        const auto& c = frame_.parts;
        frame_.rgb =
            !jfif_ && (adobe_ >= 0 ? !adobe_ : c[0].id == 'R' && c[1].id == 'G' && c[2].id == 'B');
        uint8_t members = 0;
        in_.read(m.data(), 1, &members);
        frame_.several = frame_.progressive || members != frame_.count;
        profile();
        first_ = m.at;
        if (frame_.height) return whole();
        seek_ = at_;
    }

    // A height of 0 is said after the first scan (B.2.5)
    void findHeight() {
        uint8_t b[kWindow];
        const auto n = static_cast<size_t>(std::min<uint64_t>(sizeof b, from_.end - seek_));
        if (n < 2) throw Fault{"fileEnds", {{"offset", offsetText(from_.end)}}};
        in_.read(seek_, n, b);
        for (size_t i = 0; i + 1 < n; ++i) {
            const auto* ff = static_cast<const uint8_t*>(std::memchr(b + i, 0xFF, n - 1 - i));
            if (!ff) break;
            i = static_cast<size_t>(ff - b);
            const uint8_t code = b[i + 1];
            if (!code || code == 0xFF || (code >= media::kRst0 && code <= media::kRst7)) continue;
            const JpegMarker m = markerAt(in_, seek_ + i, from_.end);
            if (m.code != media::kDnl || m.dataLength() != 2) throw Fault{"noHeight", {}};
            in_.read(m.data(), 2, b);
            frame_.height = media::be16(b);
            return whole();
        }
        seek_ += n - 1;
    }

    void whole() {
        if (!frame_.width || !frame_.height)
            throw Fault{
                "badSize",
                {{"width", numberText(frame_.width)}, {"height", numberText(frame_.height)}}};
        checkSize(frame_.width, frame_.height);
        frame_.layOut();
        still_.emplace();
        still_->width = frame_.width;
        still_->height = frame_.height;
        still_->from = first_;
        still_->to = in_.size();
    }

    // ---- what it says of itself

    void application(const JpegMarker& m) {
        const std::string body = in_.str(m.data(), static_cast<size_t>(m.dataLength()));
        const auto starts = [&](std::string_view with) {
            return std::string_view(body).starts_with(with);
        };
        using namespace std::string_view_literals;
        if (m.code == media::kApp0 && starts("JFIF\0"sv)) {
            jfif_ = true;
        } else if (m.code == media::kApp0 + 14 && starts("Adobe"sv) && body.size() >= 12) {
            adobe_ = static_cast<uint8_t>(body[11]);
        } else if (m.code == media::kApp0 + 1 && starts("Exif\0\0"sv)) {
            if (!said_.orientation) said_.orientation = exifOrientation(body.substr(6));
        } else if (m.code == media::kApp0 + 2 && starts("MPF\0"sv)) {
            constexpr uint16_t kNumberOfImages = 0xB001;
            const uint32_t n = tiffValue(body.substr(4), kNumberOfImages).value_or(1);
            if (n > 1) said_.pictures = n - 1;
            from_.others = mpfPictures(body.substr(4), m.data() + 4);
        } else if (m.code == media::kApp0 + 2 && starts("ICC_PROFILE\0"sv) && body.size() >= 14) {
            // Its parts say which they are, from 1
            profile_[static_cast<uint8_t>(body[12])] = body.substr(14);
        }
    }

    void profile() {
        std::string all;
        for (std::string& part : profile_) {
            all += part;
            part = {};
        }
        if (all.empty()) return;
        constexpr size_t kMostName = 79; // as long as a PNG's
        said_.profile = media::cutUtf8(media::iccDescription(all).text.value_or(""), kMostName);
        if (said_.profile.empty()) said_.profile = "ICC";
    }

    static constexpr size_t kWindow = 16 * 1024;

    media::Bytes in_;
    Source from_;
    bool endFound_ = false;
    uint64_t at_ = 0;
    uint64_t first_ = 0, seek_ = 0; // the first scan, and where the height is looked for
    Frame frame_;
    bool jfif_ = false;
    int adobe_ = -1; // its segment's transform
    std::array<std::string, 256> profile_;
    Pictures frames_;
    std::optional<Picture> still_;
    std::optional<Fault> damage_;
    Said said_;
};

} // namespace

std::unique_ptr<PictureFile> openJpeg(const Rope& file, bool keep) {
    return std::make_unique<JpegFile>(file, keep);
}

} // namespace bineye::image

// Zstandard (RFC 8878) on zstd 1.5.7, taken under its BSD licence: frames one after another,
// skippable frames skipped, a window of at most 128 MiB (zstd's default without --long). codec.h
// has the rules. Compressing: one thread, no content size pledged (a streaming op doesn't know
// its input's size; zstd gives it itself when the whole input comes in the first and last call).
#include "compress/chain.h"

#include "core/op_memory.h"

// ZSTD_customMem
#define ZSTD_STATIC_LINKING_ONLY
#include <zstd.h>
#include <zstd_errors.h>

namespace bineye::compress {
namespace {

const ZSTD_customMem kOpMemory = {[](void*, size_t n) { return opAlloc(n); },
                                  [](void*, void* p) { opFree(p); }, nullptr};

// A frame's window from its header (RFC 8878 3.1.1.1): the window descriptor, or the content
// size for a single segment; 0 when the bytes don't hold the header yet
uint64_t frameWindow(const uint8_t* p, size_t n) {
    if (n < 5) return 0;
    uint8_t fhd = p[4];
    bool single = fhd & 0x20;
    if (!single) {
        if (n < 6) return 0;
        uint8_t wd = p[5];
        unsigned exponent = wd >> 3, mantissa = wd & 7;
        uint64_t base = uint64_t{1} << (10 + exponent);
        return base + base / 8 * mantissa;
    }
    unsigned did = fhd & 3, fcsFlag = fhd >> 6;
    size_t at = 5 + (did == 3 ? 4 : did);
    size_t fcs = fcsFlag == 0 ? 1 : fcsFlag == 1 ? 2 : fcsFlag == 2 ? 4 : 8;
    if (n < at + fcs) return 0;
    uint64_t v = 0;
    for (size_t i = 0; i < fcs; ++i) v |= static_cast<uint64_t>(p[at + i]) << (8 * i);
    if (fcs == 2) v += 256;
    return v;
}

class ZstdDecoder : public ChainDecoder {
public:
    explicit ZstdDecoder(uint64_t windowMax) : ChainDecoder(Format::Zstd), max_(windowMax) {
        d_ = ZSTD_createDCtx_advanced(kOpMemory);
        if (!d_) throw MemoryError();
        unsigned log = 10;
        while ((uint64_t{1} << (log + 1)) <= windowMax) ++log;
        ZSTD_DCtx_setParameter(d_, ZSTD_d_windowLogMax, static_cast<int>(log));
    }
    ~ZstdDecoder() override { ZSTD_freeDCtx(d_); }

protected:
    void startStream() override {
        ZSTD_DCtx_reset(d_, ZSTD_reset_session_only);
        frameTaken_ = 0;
        headLen_ = 0;
        unit_ = Unit::Magic;
        unitLeft_ = 4;
        unitLen_ = 0;
        raw_ = false;
    }

    // zstd takes input ahead into its own buffer, and says nothing of where it is when it fails:
    // it's fed one unit of the frame at a time (RFC 8878: the magic, the frame header, each block's
    // header and its body, the checksum; a skippable frame's header and its data), so a failure is
    // found at a unit's end whatever pieces the input comes in, and that's its offset. A raw block
    // is the exception: zstd copies it as its bytes come, and one past the frame's size fails in
    // the middle, at a byte that depends on the pieces. Its offset is where the block's bytes start
    Step run(const uint8_t* in, size_t n, uint8_t* out, size_t room, bool& ended) override {
        Step s;
        for (;;) {
            while (unitLeft_ == 0 && unit_ != Unit::Done) nextUnit();
            size_t give = std::min<uint64_t>(n - s.in, unitLeft_);
            ZSTD_inBuffer ib{in + s.in, give, 0};
            ZSTD_outBuffer ob{out + s.out, room - s.out, 0};
            size_t rc = ZSTD_decompressStream(d_, &ob, &ib);
            if (ZSTD_isError(rc)) {
                // Found when the unit's last byte came: this call's bytes end there
                uint64_t at = streamStart() + (raw_ ? rawStart_ : frameTaken_ + give);
                switch (ZSTD_getErrorCode(rc)) {
                case ZSTD_error_memory_allocation:
                    throw MemoryError();
                case ZSTD_error_frameParameter_windowTooLarge: {
                    for (size_t i = 0; i < give && headLen_ < sizeof head_; ++i)
                        head_[headLen_++] = in[s.in + i];
                    Failure f;
                    f.why = Failure::Why::Window;
                    f.need = frameWindow(head_, headLen_);
                    f.max = max_;
                    f.offset = streamStart();
                    fail(std::move(f));
                }
                case ZSTD_error_checksum_wrong:
                    badCheck(at, "XXH64");
                case ZSTD_error_prefix_unknown:
                    notFormat();
                default:
                    damaged(at);
                }
            }
            take(in + s.in, ib.pos);
            s.in += ib.pos;
            s.out += ob.pos;
            if (rc == 0) {
                ended = true;
                return s;
            }
            if ((ib.pos == 0 && ob.pos == 0) || s.out == room) return s;
        }
    }

    size_t magicLen() const override { return 4; }
    bool magicMatch(const uint8_t* p, size_t n) const override {
        // A frame (28 B5 2F FD) or a skippable frame (5? 2A 4D 18), little-endian magic numbers
        static const uint8_t frame[4] = {0x28, 0xB5, 0x2F, 0xFD};
        bool isFrame = true, isSkip = true;
        for (size_t i = 0; i < n && i < 4; ++i) {
            if (p[i] != frame[i]) isFrame = false;
            static const uint8_t skip[4] = {0x50, 0x2A, 0x4D, 0x18};
            if (i == 0 ? (p[0] & 0xF0) != 0x50 : p[i] != skip[i]) isSkip = false;
        }
        return isFrame || isSkip;
    }
    bool concatenated() const override { return true; }

private:
    enum class Unit : uint8_t {
        Magic,
        Fhd,
        Header,
        BlockHeader,
        Block,
        Checksum,
        SkipSize,
        SkipData,
        Done
    };

    // The bytes zstd took: through the current unit, its bytes kept while they're a header's
    void take(const uint8_t* p, size_t k) {
        frameTaken_ += k;
        for (size_t i = 0; i < k; ++i) {
            if (headLen_ < sizeof head_) head_[headLen_++] = p[i];
            if (unitLen_ < sizeof unitBytes_) unitBytes_[unitLen_++] = p[i];
        }
        unitLeft_ -= k;
    }

    // The next unit, from the one just taken
    void nextUnit() {
        const uint8_t* u = unitBytes_;
        Unit was = unit_;
        unitLen_ = 0;
        raw_ = false;
        switch (was) {
        case Unit::Magic:
            if ((u[0] & 0xF0) == 0x50 && u[1] == 0x2A && u[2] == 0x4D && u[3] == 0x18) {
                unit_ = Unit::SkipSize;
                unitLeft_ = 4;
            } else {
                unit_ = Unit::Fhd;
                unitLeft_ = 1;
            }
            return;
        case Unit::Fhd: {
            uint8_t fhd = u[0];
            single_ = fhd & 0x20;
            checksum_ = fhd & 0x04;
            unsigned did = fhd & 3, fcs = fhd >> 6;
            unit_ = Unit::Header;
            unitLeft_ = (single_ ? 0 : 1) + (did == 3 ? 4 : did) +
                        (fcs == 0   ? (single_ ? 1 : 0)
                         : fcs == 1 ? 2
                         : fcs == 2 ? 4
                                    : 8);
            return;
        }
        case Unit::Header:
            unit_ = Unit::BlockHeader;
            unitLeft_ = 3;
            return;
        case Unit::BlockHeader: {
            uint32_t bh = u[0] | (u[1] << 8) | (u[2] << 16);
            last_ = bh & 1;
            unsigned type = (bh >> 1) & 3;
            unit_ = Unit::Block;
            unitLeft_ = type == 1 ? 1 : (bh >> 3);
            raw_ = type == 0;
            rawStart_ = frameTaken_;
            return;
        }
        case Unit::Block:
            if (!last_) {
                unit_ = Unit::BlockHeader;
                unitLeft_ = 3;
            } else if (checksum_) {
                unit_ = Unit::Checksum;
                unitLeft_ = 4;
            } else {
                unit_ = Unit::Done;
                unitLeft_ = 1; // zstd ends the frame itself; past it, the chain decides
            }
            return;
        case Unit::SkipSize:
            unit_ = Unit::SkipData;
            unitLeft_ = u[0] | (u[1] << 8) | (u[2] << 16) | (static_cast<uint64_t>(u[3]) << 24);
            if (unitLeft_ == 0) {
                unit_ = Unit::Done;
                unitLeft_ = 1;
            }
            return;
        case Unit::Checksum:
        case Unit::SkipData:
        case Unit::Done:
            unit_ = Unit::Done;
            unitLeft_ = 1;
            return;
        }
    }

    ZSTD_DCtx* d_ = nullptr;
    uint64_t max_;
    uint64_t frameTaken_ = 0;
    uint8_t head_[18] = {};
    size_t headLen_ = 0;
    Unit unit_ = Unit::Magic;
    uint64_t unitLeft_ = 4;
    uint8_t unitBytes_[16] = {};
    size_t unitLen_ = 0;
    bool single_ = false, checksum_ = false, last_ = false;
    bool raw_ = false; // in a raw block, whose bytes start at rawStart_ in the frame
    uint64_t rawStart_ = 0;
};

class ZstdEncoder : public Encoder {
public:
    explicit ZstdEncoder(const EncodeOptions& o) {
        c_ = ZSTD_createCCtx_advanced(kOpMemory);
        if (!c_) throw MemoryError();
        ZSTD_CCtx_setParameter(c_, ZSTD_c_compressionLevel, o.level);
        ZSTD_CCtx_setParameter(c_, ZSTD_c_checksumFlag, o.zstdChecksum ? 1 : 0);
        ZSTD_CCtx_setParameter(c_, ZSTD_c_nbWorkers, 0);
        buf_.reserve(kFeed);
        out_.resize(ZSTD_compressBound(kFeed) + 1024);
    }
    ~ZstdEncoder() override { ZSTD_freeCCtx(c_); }

    void write(const uint8_t* in, size_t n, ChunkSink& out) override {
        while (n) {
            size_t take = std::min(n, kFeed - buf_.size());
            buf_.insert(buf_.end(), in, in + take);
            in += take;
            n -= take;
            if (buf_.size() == kFeed) {
                feed(ZSTD_e_continue, out);
                buf_.clear();
            }
        }
    }

    void finish(ChunkSink& out) override {
        feed(ZSTD_e_end, out);
        buf_.clear();
    }

private:
    void feed(ZSTD_EndDirective mode, ChunkSink& out) {
        ZSTD_inBuffer ib{buf_.data(), buf_.size(), 0};
        for (;;) {
            ZSTD_outBuffer ob{out_.data(), out_.size(), 0};
            size_t rc = ZSTD_compressStream2(c_, &ob, &ib, mode);
            if (ZSTD_isError(rc)) throw MemoryError();
            if (ob.pos) out.write(out_.data(), ob.pos);
            if (mode == ZSTD_e_end ? rc == 0 : (ib.pos == ib.size && ob.pos < ob.size)) return;
        }
    }

    ZSTD_CCtx* c_ = nullptr;
    std::vector<uint8_t> buf_, out_;
};

} // namespace

std::unique_ptr<Decoder> makeZstdDecoder(const DecodeOptions& o) {
    return std::make_unique<ZstdDecoder>(o.zstdWindowMax);
}
std::unique_ptr<Encoder> makeZstdEncoder(const EncodeOptions& o) {
    return std::make_unique<ZstdEncoder>(o);
}

} // namespace bineye::compress

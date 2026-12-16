// xz (the .xz format, its streams and stream padding) and the old .lzma ("LZMA_Alone") on liblzma
// 5.8.4. codec.h has the rules. One thread, no time, nothing of the machine: the same bytes
// everywhere.
#include "compress/chain.h"
#include "compress/op_lzma.h"

namespace bineye::compress {
namespace {

class XzDecoder : public ChainDecoder {
public:
    XzDecoder(Format f, uint64_t memoryMax) : ChainDecoder(f), max_(memoryMax) {}
    ~XzDecoder() override { lzma_end(&z_); }

protected:
    void startStream() override {
        lzma_end(&z_);
        z_ = newLzmaStream();
        // Each xz stream on its own (the chain finds the next, and the padding between): no
        // LZMA_CONCATENATED, so bytes after the last one are this decoder's to count
        lzma_ret rc =
            fmt_ == Format::Xz ? lzma_stream_decoder(&z_, max_, 0) : lzma_alone_decoder(&z_, max_);
        if (rc == LZMA_MEM_ERROR) throw MemoryError();
        if (rc != LZMA_OK) damaged(streamStart());
    }

    Step run(const uint8_t* in, size_t n, uint8_t* out, size_t room, bool& ended) override {
        Step s;
        for (;;) {
            z_.next_in = in + s.in;
            z_.avail_in = n - s.in;
            z_.next_out = out + s.out;
            z_.avail_out = room - s.out;
            lzma_ret rc = lzma_code(&z_, LZMA_RUN);
            size_t took = (n - s.in) - z_.avail_in, wrote = (room - s.out) - z_.avail_out;
            s.in += took;
            s.out += wrote;
            switch (rc) {
            case LZMA_STREAM_END:
                ended = true;
                return s;
            case LZMA_OK:
            case LZMA_BUF_ERROR:
                break;
            case LZMA_MEM_ERROR:
                throw MemoryError();
            case LZMA_MEMLIMIT_ERROR: {
                Failure f;
                f.why = Failure::Why::Memory;
                f.need = lzma_memusage(&z_);
                f.max = max_;
                fail(std::move(f));
            }
            case LZMA_FORMAT_ERROR:
                notFormat();
            case LZMA_DATA_ERROR:
            default:
                damaged(streamStart() + z_.total_in);
            }
            if ((took == 0 && wrote == 0) || s.out == room) return s;
        }
    }

    size_t magicLen() const override { return fmt_ == Format::Xz ? 6 : 1; }
    bool magicMatch(const uint8_t* p, size_t n) const override {
        if (fmt_ == Format::Lzma) return n == 0 || p[0] < 225; // the properties byte: lc, lp, pb
        static const uint8_t m[6] = {0xFD, 0x37, 0x7A, 0x58, 0x5A, 0x00};
        for (size_t i = 0; i < n && i < 6; ++i)
            if (p[i] != m[i]) return false;
        return true;
    }
    bool concatenated() const override { return fmt_ == Format::Xz; }
    bool padded() const override { return fmt_ == Format::Xz; }

private:
    lzma_stream z_ = newLzmaStream();
    uint64_t max_;
};

lzma_check checkOf(int c) {
    switch (c) {
    case 1:
        return LZMA_CHECK_CRC32;
    case 2:
        return LZMA_CHECK_SHA256;
    case 3:
        return LZMA_CHECK_NONE;
    default:
        return LZMA_CHECK_CRC64;
    }
}

class XzEncoder : public Encoder {
public:
    XzEncoder(Format f, const EncodeOptions& o) {
        uint32_t preset = static_cast<uint32_t>(o.level) | (o.extreme ? LZMA_PRESET_EXTREME : 0);
        // A preset's memory (674 MiB for 9: more than the web worker has) said in the error
        const uint64_t need = lzma_easy_encoder_memusage(preset);
        if (!opFits(need)) throw MemoryError(need);
        lzma_ret rc;
        if (f == Format::Xz) {
            rc = lzma_easy_encoder(&z_, preset, checkOf(o.check));
        } else {
            lzma_options_lzma opt;
            if (lzma_lzma_preset(&opt, preset)) throw MemoryError();
            rc = lzma_alone_encoder(&z_, &opt);
        }
        if (rc != LZMA_OK) throw MemoryError(need);
        buf_.reserve(kFeed);
        out_.resize(kFeed + kFeed / 2 + 1024);
    }
    ~XzEncoder() override { lzma_end(&z_); }

    void write(const uint8_t* in, size_t n, ChunkSink& out) override {
        while (n) {
            size_t take = std::min(n, kFeed - buf_.size());
            buf_.insert(buf_.end(), in, in + take);
            in += take;
            n -= take;
            if (buf_.size() == kFeed) {
                feed(LZMA_RUN, out);
                buf_.clear();
            }
        }
    }

    void finish(ChunkSink& out) override {
        feed(LZMA_FINISH, out);
        buf_.clear();
    }

private:
    void feed(lzma_action action, ChunkSink& out) {
        z_.next_in = buf_.data();
        z_.avail_in = buf_.size();
        for (;;) {
            z_.next_out = out_.data();
            z_.avail_out = out_.size();
            lzma_ret rc = lzma_code(&z_, action);
            if (rc != LZMA_OK && rc != LZMA_STREAM_END) throw MemoryError();
            size_t made = out_.size() - z_.avail_out;
            if (made) out.write(out_.data(), made);
            if (action == LZMA_FINISH ? rc == LZMA_STREAM_END
                                      : (z_.avail_in == 0 && z_.avail_out != 0))
                return;
        }
    }

    lzma_stream z_ = newLzmaStream();
    std::vector<uint8_t> buf_, out_;
};

} // namespace

std::unique_ptr<Decoder> makeXzDecoder(Format f, const DecodeOptions& o) {
    return std::make_unique<XzDecoder>(f, o.lzmaMemoryMax);
}
std::unique_ptr<Encoder> makeXzEncoder(Format f, const EncodeOptions& o) {
    return std::make_unique<XzEncoder>(f, o);
}

} // namespace bineye::compress

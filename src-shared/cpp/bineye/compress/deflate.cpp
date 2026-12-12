// gzip (RFC 1952), zlib (RFC 1950) and raw deflate (RFC 1951) on zlib-ng 2.3.3's own API (zng_*,
// not its zlib-compatible one). codec.h has the rules.
#include "compress/chain.h"

#include <zlib-ng.h>

#include <cstring>

namespace bineye::compress {
namespace {

int windowBits(Format f) {
    switch (f) {
    case Format::Gzip:
        return 15 + 16;
    case Format::Zlib:
        return 15;
    default:
        return -15;
    }
}

class InflateDecoder : public ChainDecoder {
public:
    explicit InflateDecoder(Format f) : ChainDecoder(f) {
        std::memset(&z_, 0, sizeof z_);
        if (zng_inflateInit2(&z_, windowBits(f)) != Z_OK) throw MemoryError();
        init_ = true;
    }
    ~InflateDecoder() override {
        if (init_) zng_inflateEnd(&z_);
    }

protected:
    void startStream() override {
        if (zng_inflateReset(&z_) != Z_OK) throw MemoryError();
    }

    Step run(const uint8_t* in, size_t n, uint8_t* out, size_t room, bool& ended) override {
        Step s;
        // avail_in is 32 bits: a piece is at most a chunk, but take it in parts anyway
        while (true) {
            size_t give = std::min<size_t>(n - s.in, 1u << 30);
            size_t space = std::min<size_t>(room - s.out, 1u << 30);
            z_.next_in = in + s.in;
            z_.avail_in = static_cast<uint32_t>(give);
            z_.next_out = out + s.out;
            z_.avail_out = static_cast<uint32_t>(space);
            int rc = zng_inflate(&z_, Z_NO_FLUSH);
            size_t took = give - z_.avail_in, wrote = space - z_.avail_out;
            s.in += took;
            s.out += wrote;
            if (rc == Z_STREAM_END) {
                ended = true;
                return s;
            }
            if (rc == Z_MEM_ERROR) throw MemoryError();
            if (rc == Z_NEED_DICT || rc == Z_DATA_ERROR || rc == Z_STREAM_ERROR) {
                fail(why(rc));
            }
            // Z_OK or Z_BUF_ERROR (no progress): more input or more room. With input taken and
            // room left, it may still owe output: once more, until no progress
            if ((took == 0 && wrote == 0) || s.out == room) return s;
        }
    }

    size_t magicLen() const override { return fmt_ == Format::RawDeflate ? 0 : 2; }

    bool magicMatch(const uint8_t* p, size_t n) const override {
        if (fmt_ == Format::Gzip) {
            if (n >= 1 && p[0] != 0x1F) return false;
            if (n >= 2 && p[1] != 0x8B) return false;
            return true;
        }
        // zlib: deflate, a window up to 32 KiB, the check bits (a preset dictionary is allowed:
        // it fails as one, below)
        if (n >= 1 && ((p[0] & 0x0F) != 8 || (p[0] >> 4) > 7)) return false;
        if (n >= 2 && ((p[0] << 8) | p[1]) % 31 != 0) return false;
        return true;
    }

    bool concatenated() const override { return fmt_ == Format::Gzip; }

private:
    Failure why(int rc) const {
        Failure f;
        f.why = Failure::Why::Damaged;
        if (rc == Z_NEED_DICT) {
            // inflate returns this before it counts the call's input in total_in, so total_in
            // depends on how the input was cut. The byte at fault is the header's FLG, whose
            // FDICT bit asks for the dictionary
            f.offset = streamStart() + 1;
            return f;
        }
        f.offset = streamStart() + z_.total_in;
        const char* msg = z_.msg ? z_.msg : "";
        if (rc == Z_DATA_ERROR && std::strcmp(msg, "incorrect data check") == 0) {
            f.why = Failure::Why::BadCheck;
            f.check = fmt_ == Format::Gzip ? "CRC-32" : "ADLER-32";
        } else if (rc == Z_DATA_ERROR && std::strcmp(msg, "incorrect length check") == 0) {
            f.why = Failure::Why::BadCheck;
            f.check = "ISIZE";
        }
        return f;
    }

    zng_stream z_;
    bool init_ = false;
};

class DeflateEncoder : public Encoder {
public:
    DeflateEncoder(Format f, int level) {
        std::memset(&z_, 0, sizeof z_);
        if (zng_deflateInit2(&z_, level, Z_DEFLATED, windowBits(f), 8, Z_DEFAULT_STRATEGY) != Z_OK)
            throw MemoryError();
        init_ = true;
        if (f == Format::Gzip) {
            // No name, no time, OS 255 (unknown): nothing of the machine or the time
            std::memset(&head_, 0, sizeof head_);
            head_.os = 255;
            head_.time = 0;
            if (zng_deflateSetHeader(&z_, &head_) != Z_OK) throw MemoryError();
        }
        buf_.reserve(kFeed);
        out_.resize(zng_deflateBound(&z_, kFeed) + 64);
    }
    ~DeflateEncoder() override {
        if (init_) zng_deflateEnd(&z_);
    }

    void write(const uint8_t* in, size_t n, ChunkSink& out) override {
        while (n) {
            size_t take = std::min(n, kFeed - buf_.size());
            buf_.insert(buf_.end(), in, in + take);
            in += take;
            n -= take;
            if (buf_.size() == kFeed) {
                feed(Z_NO_FLUSH, out);
                buf_.clear();
            }
        }
    }

    void finish(ChunkSink& out) override {
        feed(Z_FINISH, out);
        buf_.clear();
    }

private:
    // One block, with room for all it makes (a call's room never cuts a block)
    void feed(int flush, ChunkSink& out) {
        z_.next_in = buf_.data();
        z_.avail_in = static_cast<uint32_t>(buf_.size());
        for (;;) {
            z_.next_out = out_.data();
            z_.avail_out = static_cast<uint32_t>(out_.size());
            int rc = zng_deflate(&z_, flush);
            if (rc == Z_MEM_ERROR || rc == Z_STREAM_ERROR) throw MemoryError();
            size_t made = out_.size() - z_.avail_out;
            if (made) out.write(out_.data(), made);
            if (flush == Z_FINISH ? rc == Z_STREAM_END : (z_.avail_in == 0 && z_.avail_out != 0))
                return;
        }
    }

    zng_stream z_;
    zng_gz_header head_;
    bool init_ = false;
    std::vector<uint8_t> buf_, out_;
};

} // namespace

std::unique_ptr<Decoder> makeDeflateDecoder(Format f) {
    return std::make_unique<InflateDecoder>(f);
}
std::unique_ptr<Encoder> makeDeflateEncoder(Format f, const EncodeOptions& o) {
    return std::make_unique<DeflateEncoder>(f, o.level);
}

} // namespace bineye::compress

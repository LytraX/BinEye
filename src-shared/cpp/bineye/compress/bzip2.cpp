// bzip2 (bzip2 1.0.8): streams, each "BZh" and its block size, one after another. codec.h has
// the rules.
#include "compress/chain.h"
#include "core/op_memory.h"

#include <bzlib.h>

#include <cstring>

namespace bineye::compress {
namespace {

bz_stream newBzip2Stream() {
    bz_stream z{};
    z.bzalloc = [](void*, int count, int size) {
        return opAlloc(static_cast<size_t>(count) * static_cast<size_t>(size));
    };
    z.bzfree = [](void*, void* p) { opFree(p); };
    return z;
}

class Bzip2Decoder : public ChainDecoder {
public:
    Bzip2Decoder() : ChainDecoder(Format::Bzip2) {}
    ~Bzip2Decoder() override { end(); }

protected:
    void startStream() override {
        end();
        z_ = newBzip2Stream();
        if (BZ2_bzDecompressInit(&z_, 0, 0) != BZ_OK) throw MemoryError();
        init_ = true;
    }

    Step run(const uint8_t* in, size_t n, uint8_t* out, size_t room, bool& ended) override {
        Step s;
        for (;;) {
            size_t give = std::min<size_t>(n - s.in, 1u << 30);
            size_t space = std::min<size_t>(room - s.out, 1u << 30);
            z_.next_in = const_cast<char*>(reinterpret_cast<const char*>(in + s.in));
            z_.avail_in = static_cast<unsigned>(give);
            z_.next_out = reinterpret_cast<char*>(out + s.out);
            z_.avail_out = static_cast<unsigned>(space);
            int rc = BZ2_bzDecompress(&z_);
            size_t took = give - z_.avail_in, wrote = space - z_.avail_out;
            s.in += took;
            s.out += wrote;
            if (rc == BZ_STREAM_END) {
                ended = true;
                return s;
            }
            if (rc == BZ_MEM_ERROR) throw MemoryError();
            if (rc == BZ_DATA_ERROR_MAGIC) notFormat();
            if (rc != BZ_OK) damaged(streamStart() + taken());
            if ((took == 0 && wrote == 0) || s.out == room) return s;
        }
    }

    size_t magicLen() const override { return 4; }
    bool magicMatch(const uint8_t* p, size_t n) const override {
        static const char m[] = "BZh";
        for (size_t i = 0; i < n && i < 3; ++i)
            if (p[i] != static_cast<uint8_t>(m[i])) return false;
        return n < 4 || (p[3] >= '1' && p[3] <= '9');
    }
    bool concatenated() const override { return true; }

private:
    uint64_t taken() const {
        return (static_cast<uint64_t>(z_.total_in_hi32) << 32) | z_.total_in_lo32;
    }
    void end() {
        if (init_) BZ2_bzDecompressEnd(&z_);
        init_ = false;
    }
    bz_stream z_{};
    bool init_ = false;
};

class Bzip2Encoder : public Encoder {
public:
    explicit Bzip2Encoder(int blockSize) {
        z_ = newBzip2Stream();
        if (BZ2_bzCompressInit(&z_, blockSize, 0, 0) != BZ_OK) throw MemoryError();
        init_ = true;
        buf_.reserve(kFeed);
        out_.resize(kFeed + kFeed / 8 + 1024);
    }
    ~Bzip2Encoder() override {
        if (init_) BZ2_bzCompressEnd(&z_);
    }

    void write(const uint8_t* in, size_t n, ChunkSink& out) override {
        while (n) {
            size_t take = std::min(n, kFeed - buf_.size());
            buf_.insert(buf_.end(), in, in + take);
            in += take;
            n -= take;
            if (buf_.size() == kFeed) {
                feed(BZ_RUN, out);
                buf_.clear();
            }
        }
    }

    void finish(ChunkSink& out) override {
        feed(BZ_FINISH, out);
        buf_.clear();
    }

private:
    void feed(int action, ChunkSink& out) {
        z_.next_in = reinterpret_cast<char*>(buf_.data());
        z_.avail_in = static_cast<unsigned>(buf_.size());
        for (;;) {
            z_.next_out = reinterpret_cast<char*>(out_.data());
            z_.avail_out = static_cast<unsigned>(out_.size());
            int rc = BZ2_bzCompress(&z_, action);
            if (rc < 0) throw MemoryError();
            size_t made = out_.size() - z_.avail_out;
            if (made) out.write(out_.data(), made);
            if (action == BZ_FINISH ? rc == BZ_STREAM_END : (z_.avail_in == 0 && z_.avail_out != 0))
                return;
        }
    }

    bz_stream z_{};
    bool init_ = false;
    std::vector<uint8_t> buf_, out_;
};

} // namespace

std::unique_ptr<Decoder> makeBzip2Decoder() {
    return std::make_unique<Bzip2Decoder>();
}
std::unique_ptr<Encoder> makeBzip2Encoder(const EncodeOptions& o) {
    return std::make_unique<Bzip2Encoder>(o.blockSize);
}

} // namespace bineye::compress

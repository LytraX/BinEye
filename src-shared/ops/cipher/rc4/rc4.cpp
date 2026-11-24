// RC4 (also called ARCFOUR): the key-scheduling algorithm and the keystream generator as RFC 6229
// section 1 refers to them, each output byte the input byte XOR the next keystream byte; the same
// operation encrypts and decrypts. RC4-drop[n] discards the first n keystream bytes (RFC 4345
// section 4 drops 1536 for SSH). Our own code: OpenSSL 3 has RC4 only in its legacy provider.
//
// Streaming, with the 256-byte state and its two indices between pieces. Not seekable: the
// keystream at offset X needs the X bytes before it.
//
// The key never reaches an error or a log; the state is wiped when the op goes.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include <cstring>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::cipher_rc4_crypt;

class Rc4 : public StreamingOp {
public:
    ~Rc4() override {
        volatile uint8_t* p = s_;
        for (size_t k = 0; k < sizeof s_; ++k) p[k] = 0;
        i_ = j_ = 0;
    }

    void begin(OpContext& ctx) override {
        auto p = spec::readParams(ctx.params);
        // The key-scheduling algorithm; the constraint checked 1 to 256 bytes
        for (int k = 0; k < 256; ++k) s_[k] = static_cast<uint8_t>(k);
        uint8_t j = 0;
        for (int k = 0; k < 256; ++k) {
            j = static_cast<uint8_t>(j + s_[k] + p.key[static_cast<size_t>(k) % p.key.size()]);
            uint8_t t = s_[k];
            s_[k] = s_[j];
            s_[j] = t;
        }
        std::memset(p.key.data(), 0, p.key.size());
        for (int64_t k = 0; k < p.drop; ++k) next();
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        const uint8_t* src = piece.data;
        size_t n = piece.size;
        while (n) {
            size_t room;
            uint8_t* dst = out.space(room);
            size_t take = n < room ? n : room;
            for (size_t k = 0; k < take; ++k) dst[k] = static_cast<uint8_t>(src[k] ^ next());
            out.commit(take);
            src += take;
            n -= take;
        }
    }

    void end(OpContext& ctx) override { (void)ctx; }

private:
    // The keystream generator: one byte
    uint8_t next() {
        i_ = static_cast<uint8_t>(i_ + 1);
        j_ = static_cast<uint8_t>(j_ + s_[i_]);
        uint8_t t = s_[i_];
        s_[i_] = s_[j_];
        s_[j_] = t;
        return s_[static_cast<uint8_t>(s_[i_] + s_[j_])];
    }

    uint8_t s_[256]{};
    uint8_t i_ = 0, j_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(cipher_rc4_crypt, Rc4)

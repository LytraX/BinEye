// The run of a 64-bit block cipher's encrypt or decrypt op (task 146: DES and 3DES, Blowfish),
// shaped as AES's (task 139): included inside an op's namespace, after its `spec` alias, as
// compress/op_glue.inc is. The op #defines BM_CIPHER64_ENCRYPT or BM_CIPHER64_DECRYPT first,
// derives from Encrypt64 or Decrypt64 and gives setup(): its cipher in the mode, set up from the
// key and the IV (null for ECB). Its spec has Mode (ecb, cbc, cfb, ofb), Key, IV (8 bytes) and
// Padding (pkcs7, none), and declares the errors notBlocks and badPadding (decrypt).
//
// ECB's and CBC's PKCS #7 padding (RFC 5652 section 6.3, 1 to 8 bytes) is the op's, not the
// library's, so the op owns its errors and a decrypt holds back exactly one block. CFB (s = 64) and
// OFB take any length. Seekable in ECB, and CBC decrypt (seekableWhen): a window at output offset
// X starts at the block holding X; CBC's IV there is the ciphertext block before it.
//
// The key never reaches an error or a log: errors name modes, lengths and offsets, never bytes.

constexpr size_t kBlock64 = 8;

inline const char* modeName64(spec::Mode m) {
    switch (m) {
    case spec::Mode::ecb:
        return "ECB";
    case spec::Mode::cbc:
        return "CBC";
    case spec::Mode::cfb:
        return "CFB";
    case spec::Mode::ofb:
        return "OFB";
    }
    return "";
}

inline bineye::cipher::Mode64 mode64(spec::Mode m) {
    switch (m) {
    case spec::Mode::ecb:
        return bineye::cipher::Mode64::ecb;
    case spec::Mode::cbc:
        return bineye::cipher::Mode64::cbc;
    case spec::Mode::cfb:
        return bineye::cipher::Mode64::cfb;
    case spec::Mode::ofb:
        return bineye::cipher::Mode64::ofb;
    }
    return bineye::cipher::Mode64::ecb;
}

// What an op's cipher gives the run: as many bytes out as in (whole blocks for ECB and CBC)
struct Crypt64 {
    virtual ~Crypt64() = default;
    virtual void update(uint8_t* dst, const uint8_t* src, size_t n) = 0;
};
template <typename C>
struct CryptOf : Crypt64 {
    C c;
    void update(uint8_t* dst, const uint8_t* src, size_t n) override { c.update(dst, src, n); }
};

class Cipher64Run : public StreamingOp {
public:
    ~Cipher64Run() override {
        OPENSSL_cleanse(partial_, sizeof partial_);
        OPENSSL_cleanse(held_, sizeof held_);
    }

    void begin(OpContext& ctx) override { beginAt(ctx, 0); }

    void push(OpContext& ctx, ByteSpan piece) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        const uint8_t* p = piece.data;
        size_t n = piece.size;
        total_ += n;
        if (!blocks_) {
            crypt(out, p, n);
            return;
        }
        // Complete a block left over from the last piece
        if (partialLen_) {
            size_t take = std::min(n, kBlock64 - partialLen_);
            std::memcpy(partial_ + partialLen_, p, take);
            partialLen_ += take;
            p += take;
            n -= take;
            if (partialLen_ < kBlock64) return;
            blocks(out, partial_, kBlock64);
            partialLen_ = 0;
        }
        size_t whole = n / kBlock64 * kBlock64;
        if (whole) blocks(out, p, whole);
        std::memcpy(partial_, p + whole, n - whole);
        partialLen_ = n - whole;
    }

protected:
    // The op's cipher for p_'s mode and key, encrypting or decrypting, from `iv` (null for ECB)
    virtual std::unique_ptr<Crypt64> setup(OpContext& ctx, bool encrypt, const uint8_t* iv) = 0;

    void start(OpContext& ctx, bool encrypt, uint64_t inputOffset) {
        p_ = spec::readParams(ctx.params);
        total_ = inputOffset;
        blocks_ = p_.mode == spec::Mode::ecb || p_.mode == spec::Mode::cbc;
        pad_ = blocks_ && p_.padding == spec::Padding::pkcs7;
        uint8_t iv[kBlock64] = {};
        if (p_.mode != spec::Mode::ecb) {
            if (inputOffset == 0 || encrypt) {
                std::memcpy(iv, p_.iv.data(), kBlock64);
            } else {
                // CBC decrypt started in the middle: the ciphertext block before is the IV
                ctx.input(spec::inputs::in).read(inputOffset - kBlock64, kBlock64, iv);
            }
        }
        crypt_ = setup(ctx, encrypt, p_.mode == spec::Mode::ecb ? nullptr : iv);
        OPENSSL_cleanse(p_.key.data(), p_.key.size());
    }

    [[noreturn]] void notBlocks() const {
        throw InputError(spec::errors::notBlocks, {{"mode", modeName64(p_.mode)},
                                                   {"size", std::to_string(total_)},
                                                   {"rest", std::to_string(partialLen_)}});
    }

    // Whole blocks (ECB, CBC): a decrypt with PKCS #7 holds the last one back, since it may be the
    // one with the padding
    void blocks(ChunkSink& out, const uint8_t* src, size_t n) {
        if (holdLast_) {
            if (hasHeld_) out.write(held_, kBlock64);
            n -= kBlock64;
            crypt(out, src, n);
            crypt_->update(held_, src + n, kBlock64);
            hasHeld_ = true;
            return;
        }
        crypt(out, src, n);
    }

    // Into the sink's chunks, a whole number of blocks at a time for ECB and CBC
    void crypt(ChunkSink& out, const uint8_t* src, size_t n) {
        const size_t unit = blocks_ ? kBlock64 : 1;
        while (n) {
            size_t room;
            uint8_t* dst = out.space(room);
            size_t take = std::min(n, room / unit * unit);
            if (take == 0) {
                // Less than a block of room left in the chunk: through a block buffer
                uint8_t block[kBlock64];
                take = std::min(n, kBlock64);
                crypt_->update(block, src, take);
                out.write(block, take);
            } else {
                crypt_->update(dst, src, take);
                out.commit(take);
            }
            src += take;
            n -= take;
        }
    }

    spec::Params p_;
    std::unique_ptr<Crypt64> crypt_;
    bool blocks_ = false;
    bool pad_ = false;
    bool holdLast_ = false;
    uint8_t partial_[kBlock64]{};
    size_t partialLen_ = 0;
    uint8_t held_[kBlock64]{};
    bool hasHeld_ = false;
    uint64_t total_ = 0;
};

#ifdef BM_CIPHER64_ENCRYPT
class Encrypt64 : public Cipher64Run {
public:
    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        if (spec::readParams(ctx.params).mode != spec::Mode::ecb) return SeekPoint{0, outputOffset};
        uint64_t block = outputOffset / kBlock64 * kBlock64;
        return SeekPoint{block, outputOffset - block};
    }
    void beginAt(OpContext& ctx, uint64_t inputOffset) override { start(ctx, true, inputOffset); }

    void end(OpContext& ctx) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (blocks_) {
            if (pad_) {
                // 1 to 8 bytes of the padding's length: a whole block of 8 after whole blocks
                auto pad = static_cast<uint8_t>(kBlock64 - partialLen_);
                std::memset(partial_ + partialLen_, pad, pad);
                crypt(out, partial_, kBlock64);
                partialLen_ = 0;
            } else if (partialLen_) {
                notBlocks();
            }
        }
        ended(ctx);
    }

protected:
    // After the last byte: an op's other outputs
    virtual void ended(OpContext&) {}
};
#endif

#ifdef BM_CIPHER64_DECRYPT
class Decrypt64 : public Cipher64Run {
public:
    SeekPoint seek(OpContext& ctx, uint64_t outputOffset) override {
        auto mode = spec::readParams(ctx.params).mode;
        if (mode != spec::Mode::ecb && mode != spec::Mode::cbc) return SeekPoint{0, outputOffset};
        uint64_t block = outputOffset / kBlock64 * kBlock64;
        return SeekPoint{block, outputOffset - block};
    }
    void beginAt(OpContext& ctx, uint64_t inputOffset) override {
        start(ctx, false, inputOffset);
        holdLast_ = pad_;
    }

    void end(OpContext& ctx) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (blocks_ && partialLen_) notBlocks();
        if (pad_) {
            // PKCS #7: the last block ends in n bytes of value n, 1 <= n <= 8
            uint64_t last = total_ >= kBlock64 ? total_ - kBlock64 : 0;
            if (!hasHeld_)
                throw InputError(spec::errors::badPadding, {{"offset", std::to_string(last)}});
            uint8_t pad = held_[kBlock64 - 1];
            bool ok = pad >= 1 && pad <= kBlock64;
            for (size_t i = 0; ok && i < pad; ++i) ok = held_[kBlock64 - 1 - i] == pad;
            if (!ok) throw InputError(spec::errors::badPadding, {{"offset", std::to_string(last)}});
            out.write(held_, kBlock64 - pad);
        }
        ended(ctx);
    }

protected:
    virtual void ended(OpContext&) {}
};
#endif

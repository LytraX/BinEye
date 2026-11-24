// A compression op's run (task 140; ENGINE.md, "Compression"): included inside an op's
// namespace, after its `spec` alias, as text/regex_errors.inc is. The op derives from Decompress
// or Compress and gives its format and options (setup). Every decompress op declares these error
// ids in its texts.en.json: empty, notFormat, notFormatIs, truncated, damaged, badCheck,
// trailing, mostOutput, memory; each op defines `newDecoder(fmt)` or `newEncoder(fmt, o)` with its
// own library's factory first (so the worker links only the libraries its ops use); zstd's also
// window (#define BM_DECOMPRESS_WINDOW first), xz's
// dictionary (BM_DECOMPRESS_DICTIONARY). Every compress op declares memory. A decompress op
// #defines BM_DECOMPRESS first, a compress op BM_COMPRESS (XZ's also BM_COMPRESS_MEMORY_NEED, and
// declares memoryNeed).

// The format's words for an error's values
inline std::vector<bineye::ErrorValue> withFormat(bineye::compress::Format f,
                                                  std::vector<bineye::ErrorValue> v) {
    v.insert(v.begin(), {"format", bineye::compress::formatName(f)});
    return v;
}

#ifdef BM_DECOMPRESS
[[noreturn]] inline void throwDecode(bineye::compress::Format fmt,
                                     const bineye::compress::Failure& f) {
    using Why = bineye::compress::Failure::Why;
    auto n = [](uint64_t x) { return std::to_string(x); };
    switch (f.why) {
    case Why::Empty: throw bineye::InputError(spec::errors::empty, withFormat(fmt, {}));
    case Why::NotFormat:
        if (!f.other.empty())
            throw bineye::InputError(spec::errors::notFormatIs,
                                     withFormat(fmt, {{"head", f.head}, {"other", f.other}}));
        throw bineye::InputError(spec::errors::notFormat, withFormat(fmt, {{"head", f.head}}));
    case Why::Truncated:
        throw bineye::InputError(spec::errors::truncated, withFormat(fmt, {{"offset", n(f.offset)}}));
    case Why::BadCheck:
        throw bineye::InputError(spec::errors::badCheck,
                                 withFormat(fmt, {{"check", f.check}, {"offset", n(f.offset)}}));
    case Why::Trailing:
        throw bineye::InputError(spec::errors::trailing,
                                 withFormat(fmt, {{"count", n(f.count)}, {"offset", n(f.offset)}}));
#ifdef BM_DECOMPRESS_WINDOW
    case Why::Window:
        throw bineye::InputError(spec::errors::window,
                                 withFormat(fmt, {{"window", n(f.need)}, {"max", n(f.max)}}));
#endif
#ifdef BM_DECOMPRESS_DICTIONARY
    case Why::Memory:
        throw bineye::LimitError(spec::errors::dictionary,
                                 withFormat(fmt, {{"need", n(f.need)}, {"max", n(f.max)}}));
#endif
    default:
        throw bineye::InputError(spec::errors::damaged, withFormat(fmt, {{"offset", n(f.offset)}}));
    }
}

// A decompressor: streaming, its push bounded by its output (pushSome: a few bytes can make
// gigabytes, and a slice stays short), its output bounded by Most output
class Decompress : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        setup(ctx, fmt_, max_);
        try {
            dec_ = newDecoder(fmt_);
        } catch (const bineye::compress::MemoryError&) {
            throw bineye::LimitError(spec::errors::memory, withFormat(fmt_, {}));
        }
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        size_t at = 0;
        do {
            at += pushSome(ctx, ByteSpan{piece.data + at, piece.size - at}, UINT64_MAX);
        } while (at < piece.size || dec_->pending());
    }

    size_t pushSome(OpContext& ctx, ByteSpan piece, uint64_t room) override {
        ChunkSink& out = ctx.out(0);
        size_t took = 0;
        uint64_t made = 0;
        for (;;) {
            size_t avail;
            uint8_t* dst = out.space(avail);
            uint64_t lim = avail;
            if (room != UINT64_MAX) lim = std::min<uint64_t>(lim, room - std::min(room, made));
            // One byte past Most output, to know it's passed
            lim = std::min<uint64_t>(lim, max_ + 1 - written_);
            if (lim == 0) lim = 1;
            bineye::compress::Decoder::Step st;
            try {
                st = dec_->decode(piece.data + took, piece.size - took, dst,
                                  static_cast<size_t>(lim));
            } catch (const bineye::compress::DecodeError& e) {
                throwDecode(fmt_, e.failure);
            } catch (const bineye::compress::MemoryError&) {
                throw bineye::LimitError(spec::errors::memory, withFormat(fmt_, {}));
            }
            out.commit(st.out);
            written_ += st.out;
            made += st.out;
            took += st.in;
            if (written_ > max_)
                throw bineye::LimitError(spec::errors::mostOutput,
                                         withFormat(fmt_, {{"limit", std::to_string(max_)}}));
            if ((sinceCheck_ += st.out + st.in) >= (uint64_t{1} << 20)) {
                sinceCheck_ = 0;
                ctx.checkCancel();
            }
            if (st.in == 0 && st.out == 0) break;
            if (room != UINT64_MAX && made >= room) break;
            if (took == piece.size && !dec_->pending()) break;
        }
        return took;
    }

    bool owes() const override { return dec_ && dec_->pending(); }

    void end(OpContext& ctx) override {
        while (dec_->pending()) pushSome(ctx, ByteSpan{}, UINT64_MAX);
        try {
            dec_->finish();
        } catch (const bineye::compress::DecodeError& e) {
            throwDecode(fmt_, e.failure);
        }
    }

protected:
    // The format and Most output from the op's parameters
    virtual void setup(OpContext& ctx, bineye::compress::Format& fmt, uint64_t& maxOutput) = 0;

private:
    bineye::compress::Format fmt_ = bineye::compress::Format::Gzip;
    uint64_t max_ = 0, written_ = 0, sinceCheck_ = 0;
    std::unique_ptr<bineye::compress::Decoder> dec_;
};

#endif // BM_DECOMPRESS

#ifdef BM_COMPRESS
// A compressor: streaming; its bytes the same for the same input and options everywhere
class Compress : public StreamingOp {
public:
    void begin(OpContext& ctx) override {
        bineye::compress::EncodeOptions o;
        setup(ctx, fmt_, o);
        try {
            enc_ = newEncoder(fmt_, o);
        } catch (const bineye::compress::MemoryError& e) {
#ifdef BM_COMPRESS_MEMORY_NEED
            if (e.need)
                throw bineye::LimitError(spec::errors::memoryNeed,
                                         withFormat(fmt_, {{"need", std::to_string(e.need)}}));
#endif
            (void)e;
            throw bineye::LimitError(spec::errors::memory, withFormat(fmt_, {}));
        }
    }

    void push(OpContext& ctx, ByteSpan piece) override {
        try {
            enc_->write(piece.data, piece.size, ctx.out(0));
        } catch (const bineye::compress::MemoryError&) {
            throw bineye::LimitError(spec::errors::memory, withFormat(fmt_, {}));
        }
    }

    void end(OpContext& ctx) override {
        try {
            enc_->finish(ctx.out(0));
        } catch (const bineye::compress::MemoryError&) {
            throw bineye::LimitError(spec::errors::memory, withFormat(fmt_, {}));
        }
    }

protected:
    virtual void setup(OpContext& ctx, bineye::compress::Format& fmt,
                       bineye::compress::EncodeOptions& o) = 0;

private:
    bineye::compress::Format fmt_ = bineye::compress::Format::Gzip;
    std::unique_ptr<bineye::compress::Encoder> enc_;
};
#endif // BM_COMPRESS

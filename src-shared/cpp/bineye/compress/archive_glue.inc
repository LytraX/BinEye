// The archive ops' shared run code (task 141; ENGINE.md, "Archives"): included inside an op's
// namespace, after its `spec` alias, as op_glue.inc is. Both ops declare the reading errors in
// their texts.en.json (empty, notFormat, notFormatIs, noEnd, multiDisk, cdOutside, cdShifted,
// cdHeader, cdCount, zip64, extraField, localHeader, dataOutside, nameNotUtf8, tarChecksum,
// tarNumber, tarPax, tarLong, tarTruncated, tarLoneZero, limitEntries). Extract file #defines
// BM_ARCHIVE_EXTRACT first and declares the data's errors too (damaged, truncated, trailing,
// notMethod, badCheck, badCrc, sizeMore, sizeLess, lzmaHeader, window, dictionary, memory).
//
// Both ops name every decompressor's factory (a ZIP entry may use any), so they link the four
// libraries the compression ops already do.

inline const char* formatWord(bineye::compress::archive::Format f) {
    return f == bineye::compress::archive::Format::Zip ? "ZIP" : "tar";
}

[[noreturn]] inline void throwArchive(bineye::compress::archive::Format fmt,
                                      const bineye::compress::archive::Failure& f) {
    using bineye::compress::archive::Why;
    std::vector<bineye::ErrorValue> v;
    for (auto& [k, x] : f.values) v.push_back({k, x});
    switch (f.why) {
    case Why::Empty: throw bineye::InputError(spec::errors::empty, {{"format", formatWord(fmt)}});
    case Why::NotFormat: {
        bool other = false;
        for (auto& x : v) other = other || x.name == "other";
        v.insert(v.begin(), {"format", formatWord(fmt)});
        throw bineye::InputError(other ? spec::errors::notFormatIs : spec::errors::notFormat, v);
    }
    case Why::NoEnd: throw bineye::InputError(spec::errors::noEnd, v);
    case Why::MultiDisk: throw bineye::InputError(spec::errors::multiDisk, v);
    case Why::CdOutside: throw bineye::InputError(spec::errors::cdOutside, v);
    case Why::CdShifted: throw bineye::InputError(spec::errors::cdShifted, v);
    case Why::CdHeader: throw bineye::InputError(spec::errors::cdHeader, v);
    case Why::CdCount: throw bineye::InputError(spec::errors::cdCount, v);
    case Why::Zip64: throw bineye::InputError(spec::errors::zip64, v);
    case Why::ExtraField: throw bineye::InputError(spec::errors::extraField, v);
    case Why::LocalHeader: throw bineye::InputError(spec::errors::localHeader, v);
    case Why::DataOutside: throw bineye::InputError(spec::errors::dataOutside, v);
    case Why::NameNotUtf8: throw bineye::InputError(spec::errors::nameNotUtf8, v);
    case Why::TarChecksum: throw bineye::InputError(spec::errors::tarChecksum, v);
    case Why::TarNumber: throw bineye::InputError(spec::errors::tarNumber, v);
    case Why::TarPax: throw bineye::InputError(spec::errors::tarPax, v);
    case Why::TarLong: throw bineye::InputError(spec::errors::tarLong, v);
    case Why::TarTruncated: throw bineye::InputError(spec::errors::tarTruncated, v);
    case Why::TarLoneZero: throw bineye::InputError(spec::errors::tarLoneZero, v);
    case Why::LimitEntries: throw bineye::LimitError(spec::errors::limitEntries, v);
    }
    throw bineye::InputError(spec::errors::cdHeader, v);
}

// A decompressor for a ZIP method read here (archive::methodWord), else nullptr. ZIP's LZMA is
// read by the .lzma decoder, given the 13-byte header EntryDecode makes from the entry's own.
inline std::unique_ptr<bineye::compress::Decoder> newEntryDecoder(uint16_t method) {
    namespace c = bineye::compress;
    namespace a = bineye::compress::archive;
    c::DecodeOptions o;
    switch (method) {
    case a::kDeflate: return c::makeDeflateDecoder(c::Format::RawDeflate);
    case a::kBzip2: return c::makeBzip2Decoder();
    case a::kLzma: return c::makeXzDecoder(c::Format::Lzma, o);
    case a::kZstd: return c::makeZstdDecoder(o);
    case a::kXz: return c::makeXzDecoder(c::Format::Xz, o);
    default: return nullptr;
    }
}

// What's wrong with an entry's data (Extract file's errors of the same names)
enum class DataWhy : uint8_t {
    Damaged,    // name, offset
    Truncated,  // name, offset: the data ends inside its stream
    Trailing,   // name, count, offset: bytes after the stream's end, inside the entry
    NotMethod,  // name, method, head: the data isn't its method's format
    BadCheck,   // name, check, offset: xz's or zstd's own check
    BadCrc,     // name, crc, expected
    SizeMore,   // name, said: more bytes than the archive says
    SizeLess,   // name, size, said
    LzmaHeader, // name, offset
    Window,     // name, window, max (zstd)
    Dictionary, // name, need, max (xz, LZMA): a limit
    Memory,     // name: a limit
};

struct DataError : std::exception {
    DataError(DataWhy w, std::vector<bineye::ErrorValue> v) : why(w), values(std::move(v)) {}
    const char* what() const noexcept override { return "entry data"; }
    DataWhy why;
    std::vector<bineye::ErrorValue> values;
};

inline std::string hex8(uint32_t v) {
    char b[9];
    std::snprintf(b, sizeof b, "%08X", v);
    return b;
}

// One entry's data through its decompressor, in steps, into `out`: the output is checked against
// the entry's size as it comes (more than it is fails at once, so a bomb stops at the size the
// archive gives) and its CRC-32 at the end. A failure names its offset in the archive.
class EntryDecode {
public:
    EntryDecode(const bineye::Rope& a, const bineye::compress::archive::Entry& e)
        : a_(a), e_(e), pos_(e.dataStart) {}

    // About `bytes` of work (in and out); true once the data is whole and checked. Throws
    // DataError
    bool step(OpContext& ctx, uint64_t bytes, ChunkSink& out) {
        namespace c = bineye::compress;
        if (!dec_) begin();
        uint64_t done = 0;
        for (;;) {
            bool owes = dec_->pending();
            bool fromHeader = !owes && headerAt_ < header_.size();
            bool more = headerAt_ < header_.size() || pos_ < e_.dataEnd;
            if (!more && !owes) break;
            if (done >= bytes) return false;
            const uint8_t* src = nullptr;
            size_t n = 0;
            bineye::SpanPin span;
            if (owes) {
                // Output it owes for input taken: no more input until it's out
            } else if (fromHeader) {
                src = header_.data() + headerAt_;
                n = header_.size() - headerAt_;
            } else if (pos_ < e_.dataEnd) {
                span = bineye::SpanPin(a_, pos_);
                uint64_t skip = pos_ - span.start();
                src = span.data() + skip;
                n = static_cast<size_t>(std::min<uint64_t>(
                    {span.size() - skip, e_.dataEnd - pos_, uint64_t{1} << 20}));
            }
            size_t avail;
            uint8_t* dst = out.space(avail);
            // One byte past the entry's size, to know it gave more
            uint64_t lim = std::min<uint64_t>(avail, e_.size + 1 - written_);
            c::Decoder::Step st;
            try {
                st = dec_->decode(src, n, dst, static_cast<size_t>(lim));
            } catch (const c::DecodeError& x) {
                fail(x.failure);
            } catch (const c::MemoryError&) {
                throw DataError(DataWhy::Memory, {{"name", e_.name}});
            }
            crc_ = bineye::crc32Update(crc_, dst, st.out);
            out.commit(st.out);
            written_ += st.out;
            if (written_ > e_.size)
                throw DataError(DataWhy::SizeMore, {{"name", e_.name}, {"said", num(e_.size)}});
            if (fromHeader)
                headerAt_ += st.in;
            else
                pos_ += st.in;
            done += st.in + st.out;
            if ((since_ += st.in + st.out) >= (uint64_t{1} << 20)) {
                since_ = 0;
                ctx.checkCancel();
            }
            // Nothing from a call that only drained what it owed is no end: pending() is false
            // now (a call that writes nothing can't fill its room), and the input goes on
            if (st.in == 0 && st.out == 0 && !owes) break;
        }
        try {
            dec_->finish();
        } catch (const c::DecodeError& x) {
            fail(x.failure);
        }
        if (written_ != e_.size)
            throw DataError(DataWhy::SizeLess,
                            {{"name", e_.name}, {"size", num(written_)}, {"said", num(e_.size)}});
        checkCrc(e_, crc_);
        return true;
    }

    // A CRC-32 of the whole data against the archive's
    static void checkCrc(const bineye::compress::archive::Entry& e, uint32_t crc) {
        if (crc != e.crc32)
            throw DataError(DataWhy::BadCrc,
                            {{"name", e.name}, {"crc", hex8(crc)}, {"expected", hex8(e.crc32)}});
    }

private:
    static std::string num(uint64_t x) { return std::to_string(x); }

    void begin() {
        namespace ar = bineye::compress::archive;
        dec_ = newEntryDecoder(e_.method);
        if (e_.method != ar::kLzma) return;
        // APPNOTE 5.8.8: a version (2 bytes), the properties' size (2, always 5), the properties
        // (lc/lp/pb and the dictionary's size); then LZMA's data. As .lzma's header: the 5
        // properties, then the size (unknown, all ones, when the end marker is there: bit 1)
        uint8_t h[9];
        if (e_.dataEnd - e_.dataStart < 9 || a_.read(e_.dataStart, 9, h) != 9 ||
            (h[2] | (h[3] << 8)) != 5)
            throw DataError(DataWhy::LzmaHeader, {{"name", e_.name}, {"offset", num(e_.dataStart)}});
        header_.assign(h + 4, h + 9);
        uint64_t size = e_.eos() ? UINT64_MAX : e_.size;
        for (int i = 0; i < 8; ++i) header_.push_back(static_cast<uint8_t>(size >> (8 * i)));
        pos_ = e_.dataStart + 9;
    }

    // The offset in the archive of an offset in what the decoder was given (LZMA: its 13 header
    // bytes stand for the entry's 9)
    uint64_t at(uint64_t off) const {
        if (header_.empty()) return e_.dataStart + off;
        return off < 13 ? e_.dataStart + 4 : e_.dataStart + 9 + (off - 13);
    }

    [[noreturn]] void fail(const bineye::compress::Failure& f) const {
        using Why = bineye::compress::Failure::Why;
        const char* method = bineye::compress::archive::methodWord(e_.method);
        switch (f.why) {
        case Why::Empty:
        case Why::Truncated:
            throw DataError(DataWhy::Truncated, {{"name", e_.name}, {"offset", num(e_.dataEnd)}});
        case Why::NotFormat:
            throw DataError(DataWhy::NotMethod,
                            {{"name", e_.name}, {"method", method ? method : ""}, {"head", f.head}});
        case Why::BadCheck:
            throw DataError(DataWhy::BadCheck,
                            {{"name", e_.name}, {"check", f.check}, {"offset", num(at(f.offset))}});
        case Why::Trailing:
            throw DataError(DataWhy::Trailing,
                            {{"name", e_.name}, {"count", num(f.count)}, {"offset", num(at(f.offset))}});
        case Why::Window:
            throw DataError(DataWhy::Window,
                            {{"name", e_.name}, {"window", num(f.need)}, {"max", num(f.max)}});
        case Why::Memory:
            throw DataError(DataWhy::Dictionary,
                            {{"name", e_.name}, {"need", num(f.need)}, {"max", num(f.max)}});
        default:
            throw DataError(DataWhy::Damaged, {{"name", e_.name}, {"offset", num(at(f.offset))}});
        }
    }

    bineye::Rope a_;
    bineye::compress::archive::Entry e_;
    uint64_t pos_, written_ = 0, since_ = 0;
    uint32_t crc_ = 0;
    std::vector<uint8_t> header_;
    size_t headerAt_ = 0;
    std::unique_ptr<bineye::compress::Decoder> dec_;
};

// A ZIP link's target is its data: read when it's short (64 KiB at most; Linux's PATH_MAX is
// 4,096) and its method is read here, and when it's UTF-8 and its CRC-32 holds; else it stays
// unread (the listing's null), never a guess. A tar link's is in its header.
inline void readLinkTarget(OpContext& ctx, const bineye::Rope& a,
                           bineye::compress::archive::Entry& e) {
    namespace ar = bineye::compress::archive;
    constexpr uint64_t kMaxTarget = 64 * 1024;
    if (e.hasTarget || e.encrypted || e.size > kMaxTarget || e.compressedSize > kMaxTarget) return;
    if (!e.located || !ar::methodWord(e.method)) return;
    std::vector<uint8_t> t;
    if (e.method == ar::kStored) {
        if (e.compressedSize != e.size) return;
        t.resize(static_cast<size_t>(e.size));
        a.read(e.dataStart, t.size(), t.data());
        if (bineye::crc32Update(0, t.data(), t.size()) != e.crc32) return;
    } else {
        ChunkSink sink(ctx.store(), kMaxTarget + 1);
        try {
            EntryDecode d(a, e);
            while (!d.step(ctx, UINT64_MAX, sink)) {
            }
        } catch (const DataError&) {
            return;
        }
        Rope r = sink.finish();
        t.resize(static_cast<size_t>(r.size()));
        r.read(0, t.size(), t.data());
    }
    for (size_t i = 0; i < t.size();) {
        bineye::unicode::Decoded d = bineye::unicode::decode(t.data() + i, t.size() - i);
        if (!d.valid) return;
        i += static_cast<size_t>(d.len);
    }
    e.target.assign(t.begin(), t.end());
    e.hasTarget = true;
}

#ifdef BM_ARCHIVE_EXTRACT
[[noreturn]] inline void throwData(const DataError& d) {
    switch (d.why) {
    case DataWhy::Damaged: throw bineye::InputError(spec::errors::damaged, d.values);
    case DataWhy::Truncated: throw bineye::InputError(spec::errors::truncated, d.values);
    case DataWhy::Trailing: throw bineye::InputError(spec::errors::trailing, d.values);
    case DataWhy::NotMethod: throw bineye::InputError(spec::errors::notMethod, d.values);
    case DataWhy::BadCheck: throw bineye::InputError(spec::errors::badCheck, d.values);
    case DataWhy::BadCrc: throw bineye::InputError(spec::errors::badCrc, d.values);
    case DataWhy::SizeMore: throw bineye::InputError(spec::errors::sizeMore, d.values);
    case DataWhy::SizeLess: throw bineye::InputError(spec::errors::sizeLess, d.values);
    case DataWhy::LzmaHeader: throw bineye::InputError(spec::errors::lzmaHeader, d.values);
    case DataWhy::Window: throw bineye::InputError(spec::errors::window, d.values);
    case DataWhy::Dictionary: throw bineye::LimitError(spec::errors::dictionary, d.values);
    case DataWhy::Memory: throw bineye::LimitError(spec::errors::memory, d.values);
    }
    throw bineye::InputError(spec::errors::damaged, d.values);
}
#endif

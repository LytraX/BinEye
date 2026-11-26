// The archive ops' shared run code (task 141; ENGINE.md, "Archives"): included inside an op's
// namespace, after its `spec` alias, as op_glue.inc is. Both ops declare the reading errors in
// their texts.en.json (empty, notFormat, notFormatIs, noEnd, multiDisk, cdOutside, cdShifted,
// cdHeader, cdCount, zip64, extraField, localHeader, dataOutside, paxNotUtf8 (task 147 fix 1; it
// was nameNotUtf8), tarChecksum, tarNumber, tarPax, tarLong, tarTruncated, tarLoneZero,
// limitEntries; task 141 fix 1:
// notFormatTar, notFormatZip, detectBoth, detectNone, detectNoneIs). Extract file #defines
// BM_ARCHIVE_EXTRACT first and declares the data's errors too (damaged, truncated, trailing,
// notMethod, badCheck, badCrc, sizeMore, sizeLess, lzmaHeader, window, dictionary, memory).
//
// The encryption (compress/zip_crypt.h, task 141 fix 1) is OpenSSL's AES, SHA-1 and our HMAC and
// PBKDF2 on them; both ops link OpenSSL as every op does.
//
// Both ops name every decompressor's factory (a ZIP entry may use any), so they link the four
// libraries the compression ops already do.

inline const char* formatWord(bineye::compress::archive::Format f) {
    using F = bineye::compress::archive::Format;
    switch (f) {
    case F::Zip:
        return "ZIP";
    case F::Tar:
        return "tar";
    case F::SevenZip:
        return "7z";
    case F::Rar:
        break;
    }
    return "RAR";
}

// `word`: the format's ("ZIP", "tar"), or Detect's ("ZIP or a tar")
[[noreturn]] inline void throwArchiveAs(const char* word,
                                        const bineye::compress::archive::Failure& f) {
    using bineye::compress::archive::Why;
    std::vector<bineye::ErrorValue> v;
    for (auto& [k, x] : f.values) v.push_back({k, x});
    bool other = false;
    for (auto& x : v) other = other || x.name == "other";
    switch (f.why) {
    case Why::Empty:
        throw bineye::InputError(spec::errors::empty, {{"format", word}});
    case Why::NotFormat:
        v.insert(v.begin(), {"format", word});
        throw bineye::InputError(other ? spec::errors::notFormatIs : spec::errors::notFormat, v);
    case Why::NotFormatTar:
        throw bineye::InputError(spec::errors::notFormatTar, v);
    case Why::NotFormatZip:
        throw bineye::InputError(spec::errors::notFormatZip, v);
    case Why::DetectBoth:
        throw bineye::InputError(spec::errors::detectBoth, v);
    case Why::DetectNone:
        throw bineye::InputError(other ? spec::errors::detectNoneIs : spec::errors::detectNone, v);
    case Why::NoEnd:
        throw bineye::InputError(spec::errors::noEnd, v);
    case Why::MultiDisk:
        throw bineye::InputError(spec::errors::multiDisk, v);
    case Why::CdOutside:
        throw bineye::InputError(spec::errors::cdOutside, v);
    case Why::CdShifted:
        throw bineye::InputError(spec::errors::cdShifted, v);
    case Why::CdHeader:
        throw bineye::InputError(spec::errors::cdHeader, v);
    case Why::CdCount:
        throw bineye::InputError(spec::errors::cdCount, v);
    case Why::Zip64:
        throw bineye::InputError(spec::errors::zip64, v);
    case Why::ExtraField:
        throw bineye::InputError(spec::errors::extraField, v);
    case Why::LocalHeader:
        throw bineye::InputError(spec::errors::localHeader, v);
    case Why::DataOutside:
        throw bineye::InputError(spec::errors::dataOutside, v);
    case Why::PaxNotUtf8:
        throw bineye::InputError(spec::errors::paxNotUtf8, v);
    case Why::TarChecksum:
        throw bineye::InputError(spec::errors::tarChecksum, v);
    case Why::TarNumber:
        throw bineye::InputError(spec::errors::tarNumber, v);
    case Why::TarPax:
        throw bineye::InputError(spec::errors::tarPax, v);
    case Why::TarLong:
        throw bineye::InputError(spec::errors::tarLong, v);
    case Why::TarTruncated:
        throw bineye::InputError(spec::errors::tarTruncated, v);
    case Why::TarLoneZero:
        throw bineye::InputError(spec::errors::tarLoneZero, v);
    case Why::LimitEntries:
        throw bineye::LimitError(spec::errors::limitEntries, v);
    case Why::AesField:
        throw bineye::InputError(spec::errors::aesField, v);
    case Why::EncryptedCd:
        throw bineye::InputError(spec::errors::encryptedDirectory, v);
    // 7z and RAR (task 147)
    case Why::DetectTwo:
        throw bineye::InputError(spec::errors::detectTwo, v);
    case Why::SzVersion:
        throw bineye::InputError(spec::errors::szVersion, v);
    case Why::SzStartCrc:
        throw bineye::InputError(spec::errors::szStartCrc, v);
    case Why::SzHeaderOutside:
        throw bineye::InputError(spec::errors::szHeaderOutside, v);
    case Why::SzHeaderCrc:
        throw bineye::InputError(spec::errors::szHeaderCrc, v);
    case Why::SzHeader:
        throw bineye::InputError(spec::errors::szHeader, v);
    case Why::SzPacked:
        throw bineye::InputError(spec::errors::szPacked, v);
    case Why::SzHeaderMethod:
        throw bineye::InputError(spec::errors::szHeaderMethod, v);
    case Why::SzHeaderPassword:
        throw bineye::InputError(spec::errors::szHeaderPassword, v);
    case Why::SzHeaderWrongPassword:
        throw bineye::InputError(spec::errors::szHeaderWrongPassword, v);
    case Why::SzHeaderKey:
        throw bineye::InputError(spec::errors::szHeaderKey, v);
    case Why::SzHeaderLarge:
        throw bineye::LimitError(spec::errors::szHeaderLarge, v);
    case Why::SzHeaderDamaged:
        throw bineye::InputError(spec::errors::szHeaderDamaged, v);
    case Why::SzPackOutside:
        throw bineye::InputError(spec::errors::szPackOutside, v);
    case Why::RarOld:
        throw bineye::InputError(spec::errors::rarOld, v);
    case Why::RarHeaderCrc:
        throw bineye::InputError(spec::errors::rarHeaderCrc, v);
    case Why::RarTruncated:
        throw bineye::InputError(spec::errors::rarTruncated, v);
    case Why::RarHeader:
        throw bineye::InputError(spec::errors::rarHeader, v);
    case Why::RarVolume: {
        // The first volume, a later one by its number (RAR5), or a later one RAR4 doesn't number
        std::string number, first;
        for (auto& x : v) {
            if (x.name == "number") number = x.value;
            if (x.name == "first") first = x.value;
        }
        if (first == "1") throw bineye::InputError(spec::errors::rarVolumeFirst);
        if (number.empty()) throw bineye::InputError(spec::errors::rarVolumeOther);
        throw bineye::InputError(spec::errors::rarVolume, {{"number", number}});
    }
    case Why::RarHeadersEncrypted:
        throw bineye::InputError(spec::errors::rarHeadersEncrypted, v);
    case Why::RarNoEnd:
        throw bineye::InputError(spec::errors::rarNoEnd, v);
    }
    throw bineye::InputError(spec::errors::cdHeader, v);
}

[[noreturn]] inline void throwArchive(bineye::compress::archive::Format fmt,
                                      const bineye::compress::archive::Failure& f) {
    throwArchiveAs(formatWord(fmt), f);
}

// The format to read: the one chosen, or Detect's, by the signatures alone (archive::detect);
// Detect's failures are thrown in its words
inline bineye::compress::archive::Format chooseFormat(spec::Format f, const bineye::Rope& a) {
    namespace ar = bineye::compress::archive;
    if (f == spec::Format::zip) return ar::Format::Zip;
    if (f == spec::Format::tar) return ar::Format::Tar;
    if (f == spec::Format::sevenZip) return ar::Format::SevenZip;
    if (f == spec::Format::rar) return ar::Format::Rar;
    try {
        return ar::detect(a).format;
    } catch (const ar::ArchiveError& x) {
        throwArchiveAs("ZIP, tar, 7z or RAR", x.failure);
    }
}

// 7zAES for an encrypted 7z header (task 147): the Secret the reader is given, with the
// password's bytes
inline bineye::compress::archive::Secret sevenZipSecret(std::vector<uint8_t> password) {
    bineye::compress::archive::Secret s;
    s.password = std::move(password);
    s.sevenZip = &bineye::compress::archive::sevenZipDecrypt;
    return s;
}

// A decompressor for a ZIP method read here (archive::methodWord), else nullptr. ZIP's LZMA is
// read by the .lzma decoder, given the 13-byte header EntryDecode makes from the entry's own.
inline std::unique_ptr<bineye::compress::Decoder> newEntryDecoder(uint16_t method) {
    namespace c = bineye::compress;
    namespace a = bineye::compress::archive;
    c::DecodeOptions o;
    switch (method) {
    case a::kDeflate:
        return c::makeDeflateDecoder(c::Format::RawDeflate);
    case a::kBzip2:
        return c::makeBzip2Decoder();
    case a::kLzma:
        return c::makeXzDecoder(c::Format::Lzma, o);
    case a::kZstd:
        return c::makeZstdDecoder(o);
    case a::kXz:
        return c::makeXzDecoder(c::Format::Xz, o);
    default:
        return nullptr;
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
    WrongPassword,
    WrongPasswordAes,
    BadMac,
    EncryptedShort,
};

// (task 141 fix 1) WrongPassword: ZipCrypto's check byte, or anything wrong after it (its
// password can pass the check 1 time in 256): name. WrongPasswordAes: AES's verifier: name.
// BadMac: AES's authentication code: name. EncryptedShort: shorter than its encryption's header
// and code: name. NoPassword, Strong: before any data (Extract file's own checks)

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

// A name's or a link target's stored bytes as Hex encode writes them (lower case, no separator):
// List archive's nameHex and targetHex, for one that can't be read (task 147 fix 1)
inline std::string storedHex(const std::string& s) {
    static const char digits[] = "0123456789abcdef";
    std::string h;
    h.reserve(s.size() * 2);
    for (unsigned char c : s) {
        h += digits[c >> 4];
        h += digits[c & 15];
    }
    return h;
}

// An entry in an error's words: its name, or its place from 0 as a Tree view shows it ("[3]") when
// the name can't be read (task 147 fix 1)
inline std::string shownName(const bineye::compress::archive::Entry& e) {
    if (!e.nameError) return e.name;
    return "[" + std::to_string(e.ordinal) + "]";
}
inline std::string shownTarget(const bineye::compress::archive::Entry& e) {
    // targetError is only ever "notUtf8"
    return e.targetError ? "bytes that aren't UTF-8 (" + storedHex(e.target) + ")" : e.target;
}

// A stored entry that's encrypted: its decrypted bytes as they are
class PassThrough : public bineye::compress::Decoder {
public:
    Step decode(const uint8_t* in, size_t n, uint8_t* out, size_t room) override {
        size_t k = std::min(n, room);
        if (k) std::memcpy(out, in, k);
        full_ = k == room && n > room;
        return {k, k};
    }
    bool pending() const override { return false; }
    void finish() override {}

private:
    bool full_ = false;
};

// One entry's data through its decompressor, in steps, into `out`: the output is checked against
// the entry's size as it comes (more than it is fails at once, so a bomb stops at the size the
// archive gives) and its CRC-32 at the end. A failure names its offset in the archive.
//
// An encrypted entry (task 141 fix 1) is decrypted first, with `password`: ZipCrypto's 12-byte
// header and its check byte, or WinZip AES's salt and verifier, before any data. AES's
// authentication code is checked in a pass over the encrypted data before the first byte is
// decrypted, so a damaged entry never reaches the decompressor. AE-2 has no CRC-32 to check.
class EntryDecode {
public:
    EntryDecode(const bineye::Rope& a, const bineye::compress::archive::Entry& e,
                const std::vector<uint8_t>* password = nullptr)
        : a_(a), e_(e), pos_(e.dataStart), password_(password) {}
    ~EntryDecode() {
        if (!plain_.empty()) OPENSSL_cleanse(plain_.data(), plain_.size());
    }

    // About `bytes` of work (in and out); true once the data is whole and checked. Throws
    // DataError
    bool step(OpContext& ctx, uint64_t bytes, ChunkSink& out) {
        namespace c = bineye::compress;
        if (!dec_) begin();
        uint64_t done = 0;
        if (aes_ && !authenticated_ && !authenticate(ctx, bytes, done)) return false;
        for (;;) {
            bool owes = dec_->pending();
            bool fromHeader = !owes && headerAt_ < header_.size();
            bool fromPlain = !owes && !fromHeader && plainAt_ < plainLen_;
            bool more = headerAt_ < header_.size() || plainAt_ < plainLen_ || pos_ < end_;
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
            } else if (crypt()) {
                // Encrypted: the next piece decrypted into its own buffer, then fed from there
                if (!fromPlain) fillPlain();
                src = plain_.data() + plainAt_;
                n = plainLen_ - plainAt_;
            } else if (pos_ < end_) {
                span = bineye::SpanPin(a_, pos_);
                uint64_t skip = pos_ - span.start();
                src = span.data() + skip;
                n = static_cast<size_t>(
                    std::min<uint64_t>({span.size() - skip, end_ - pos_, uint64_t{1} << 20}));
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
                throw DataError(DataWhy::Memory, {{"name", shownName(e_)}});
            }
            crc_ = bineye::crc32Update(crc_, dst, st.out);
            out.commit(st.out);
            written_ += st.out;
            if (written_ > e_.size)
                throw DataError(DataWhy::SizeMore,
                                {{"name", shownName(e_)}, {"said", num(e_.size)}});
            if (fromHeader)
                headerAt_ += st.in;
            else if (crypt())
                plainAt_ += st.in;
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
            throw DataError(
                DataWhy::SizeLess,
                {{"name", shownName(e_)}, {"size", num(written_)}, {"said", num(e_.size)}});
        if (e_.aeVersion != 2) checkCrc(e_, crc_);
        return true;
    }

    // A CRC-32 of the whole data against the archive's
    static void checkCrc(const bineye::compress::archive::Entry& e, uint32_t crc) {
        if (crc != e.crc32)
            throw DataError(
                DataWhy::BadCrc,
                {{"name", shownName(e)}, {"crc", hex8(crc)}, {"expected", hex8(e.crc32)}});
    }

private:
    static std::string num(uint64_t x) { return std::to_string(x); }

    bool crypt() const { return zipCrypto_ || aes_; }

    void begin() {
        namespace ar = bineye::compress::archive;
        namespace zc = bineye::compress::zipcrypt;
        dec_ = newEntryDecoder(e_.method);
        if (!dec_ && e_.method == ar::kStored) dec_ = std::make_unique<PassThrough>();
        end_ = e_.dataEnd;
        uint64_t len = e_.dataEnd - e_.dataStart;
        if (e_.encryption == ar::Encryption::ZipCrypto) {
            if (len < zc::kZipCryptoHeader)
                throw DataError(DataWhy::EncryptedShort, {{"name", shownName(e_)}});
            uint8_t h[zc::kZipCryptoHeader];
            a_.read(e_.dataStart, sizeof h, h);
            zipCrypto_ = std::make_unique<zc::ZipCrypto>(*password_);
            // APPNOTE 6.1.6: with a data descriptor (bit 3), the check is the time's high byte
            auto check = static_cast<uint8_t>((e_.flags & 8) ? e_.dosTime >> 8 : e_.crc32 >> 24);
            if (!zipCrypto_->header(h, check))
                throw DataError(DataWhy::WrongPassword, {{"name", shownName(e_)}});
            pos_ = e_.dataStart + zc::kZipCryptoHeader;
        } else if (e_.encryption != ar::Encryption::None) {
            int strength =
                static_cast<int>(e_.encryption) - static_cast<int>(ar::Encryption::Aes128) + 1;
            size_t salt = zc::aesSalt(strength);
            if (len < salt + zc::kAesVerifier + zc::kAesMac)
                throw DataError(DataWhy::EncryptedShort, {{"name", shownName(e_)}});
            std::vector<uint8_t> sv(salt + zc::kAesVerifier);
            a_.read(e_.dataStart, sv.size(), sv.data());
            aes_ = std::make_unique<zc::WinZipAes>(*password_, sv.data(), strength);
            if (!aes_->verifier(sv.data() + salt))
                throw DataError(DataWhy::WrongPasswordAes, {{"name", shownName(e_)}});
            pos_ = e_.dataStart + sv.size();
            end_ = e_.dataEnd - zc::kAesMac;
            macAt_ = pos_;
        }
        from_ = pos_;
        if (e_.method != ar::kLzma) return;
        // APPNOTE 5.8.8: a version (2 bytes), the properties' size (2, always 5), the properties
        // (lc/lp/pb and the dictionary's size); then LZMA's data. As .lzma's header: the 5
        // properties, then the size (unknown, all ones, when the end marker is there: bit 1).
        // Encrypted, the header is the decrypted data's first 9 bytes
        uint8_t h[9];
        if (end_ - pos_ < 9 || a_.read(pos_, 9, h) != 9)
            throw DataError(DataWhy::LzmaHeader, {{"name", shownName(e_)}, {"offset", num(pos_)}});
        if (crypt()) decrypt(h, sizeof h);
        if ((h[2] | (h[3] << 8)) != 5)
            throw DataError(DataWhy::LzmaHeader, {{"name", shownName(e_)}, {"offset", num(pos_)}});
        header_.assign(h + 4, h + 9);
        uint64_t size = e_.eos() ? UINT64_MAX : e_.size;
        for (int i = 0; i < 8; ++i) header_.push_back(static_cast<uint8_t>(size >> (8 * i)));
        pos_ += 9;
    }

    void decrypt(uint8_t* p, size_t n) {
        if (zipCrypto_)
            zipCrypto_->decrypt(p, n);
        else
            aes_->decrypt(p, n);
    }

    // The next piece of the encrypted data, decrypted (64 KiB at most)
    void fillPlain() {
        constexpr size_t kPiece = 64 * 1024;
        auto n = static_cast<size_t>(std::min<uint64_t>(kPiece, end_ - pos_));
        if (plain_.size() < kPiece) plain_.resize(kPiece);
        a_.read(pos_, n, plain_.data());
        decrypt(plain_.data(), n);
        pos_ += n;
        plainAt_ = 0;
        plainLen_ = n;
    }

    // AES's authentication code: HMAC-SHA1 of the encrypted data, a span at a time; true once
    // it's checked against the 10 bytes after the data. Throws DataError (BadMac)
    bool authenticate(OpContext& ctx, uint64_t bytes, uint64_t& done) {
        namespace zc = bineye::compress::zipcrypt;
        while (macAt_ < end_) {
            if (done >= bytes) return false;
            bineye::SpanPin span(a_, macAt_);
            uint64_t skip = macAt_ - span.start();
            auto n = static_cast<size_t>(
                std::min<uint64_t>({span.size() - skip, end_ - macAt_, uint64_t{1} << 20}));
            aes_->authenticate(span.data() + skip, n);
            macAt_ += n;
            done += n;
            ctx.checkCancel();
        }
        uint8_t stored[zc::kAesMac];
        a_.read(end_, sizeof stored, stored);
        if (!aes_->code(stored)) throw DataError(DataWhy::BadMac, {{"name", shownName(e_)}});
        authenticated_ = true;
        return true;
    }

    // The offset in the archive of an offset in what the decoder was given (LZMA: its 13 header
    // bytes stand for the entry's 9); `from_` is where its data starts, after an encryption header
    uint64_t at(uint64_t off) const {
        if (header_.empty()) return from_ + off;
        return off < 13 ? from_ + 4 : from_ + 9 + (off - 13);
    }

    [[noreturn]] void fail(const bineye::compress::Failure& f) const {
        using Why = bineye::compress::Failure::Why;
        const char* method = bineye::compress::archive::methodWord(e_.method);
        switch (f.why) {
        case Why::Empty:
        case Why::Truncated:
            throw DataError(DataWhy::Truncated,
                            {{"name", shownName(e_)}, {"offset", num(e_.dataEnd)}});
        case Why::NotFormat:
            throw DataError(
                DataWhy::NotMethod,
                {{"name", shownName(e_)}, {"method", method ? method : ""}, {"head", f.head}});
        case Why::BadCheck:
            throw DataError(
                DataWhy::BadCheck,
                {{"name", shownName(e_)}, {"check", f.check}, {"offset", num(at(f.offset))}});
        case Why::Trailing:
            throw DataError(
                DataWhy::Trailing,
                {{"name", shownName(e_)}, {"count", num(f.count)}, {"offset", num(at(f.offset))}});
        case Why::Window:
            throw DataError(
                DataWhy::Window,
                {{"name", shownName(e_)}, {"window", num(f.need)}, {"max", num(f.max)}});
        case Why::Memory:
            throw DataError(DataWhy::Dictionary,
                            {{"name", shownName(e_)}, {"need", num(f.need)}, {"max", num(f.max)}});
        default:
            throw DataError(DataWhy::Damaged,
                            {{"name", shownName(e_)}, {"offset", num(at(f.offset))}});
        }
    }

    bineye::Rope a_;
    bineye::compress::archive::Entry e_;
    uint64_t pos_, end_ = 0, written_ = 0, since_ = 0, macAt_ = 0, from_ = 0;
    uint32_t crc_ = 0;
    std::vector<uint8_t> header_;
    size_t headerAt_ = 0;
    std::unique_ptr<bineye::compress::Decoder> dec_;
    const std::vector<uint8_t>* password_;
    std::unique_ptr<bineye::compress::zipcrypt::ZipCrypto> zipCrypto_;
    std::unique_ptr<bineye::compress::zipcrypt::WinZipAes> aes_;
    bool authenticated_ = false;
    std::vector<uint8_t> plain_;
    size_t plainAt_ = 0, plainLen_ = 0;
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
    case DataWhy::Damaged:
        throw bineye::InputError(spec::errors::damaged, d.values);
    case DataWhy::Truncated:
        throw bineye::InputError(spec::errors::truncated, d.values);
    case DataWhy::Trailing:
        throw bineye::InputError(spec::errors::trailing, d.values);
    case DataWhy::NotMethod:
        throw bineye::InputError(spec::errors::notMethod, d.values);
    case DataWhy::BadCheck:
        throw bineye::InputError(spec::errors::badCheck, d.values);
    case DataWhy::BadCrc:
        throw bineye::InputError(spec::errors::badCrc, d.values);
    case DataWhy::SizeMore:
        throw bineye::InputError(spec::errors::sizeMore, d.values);
    case DataWhy::SizeLess:
        throw bineye::InputError(spec::errors::sizeLess, d.values);
    case DataWhy::LzmaHeader:
        throw bineye::InputError(spec::errors::lzmaHeader, d.values);
    case DataWhy::Window:
        throw bineye::InputError(spec::errors::window, d.values);
    case DataWhy::Dictionary:
        throw bineye::LimitError(spec::errors::dictionary, d.values);
    case DataWhy::Memory:
        throw bineye::LimitError(spec::errors::memory, d.values);
    case DataWhy::WrongPassword:
        throw bineye::InputError(spec::errors::wrongPassword, d.values);
    case DataWhy::WrongPasswordAes:
        throw bineye::InputError(spec::errors::wrongPasswordAes, d.values);
    case DataWhy::BadMac:
        throw bineye::InputError(spec::errors::badMac, d.values);
    case DataWhy::EncryptedShort:
        throw bineye::InputError(spec::errors::encryptedShort, d.values);
    }
    throw bineye::InputError(spec::errors::damaged, d.values);
}
#endif

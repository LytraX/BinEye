// Extract file (task 141; ENGINE.md, "Archives"): one entry's bytes from a ZIP or a tar, by its
// name and occurrence; and (task 147, ENGINE.md, "7z and RAR") from a 7z or a RAR.
// bineye/compress/archive.h reads the index; archive_glue.inc decodes the data and words the
// failures; compress/libarchive_data.h has libarchive decode a 7z's and a RAR's.
//
// - A 7z's copy and a RAR's stored entry are ranges of the archive, as a stored ZIP entry is. The
//   others are libarchive's to decode, in steps: an entry in a solid block has its block's earlier
//   entries decoded first (and dropped). Its size and its CRC-32 (when the archive has one) are
//   checked here, as for a ZIP's.
//
// - A stored entry (ZIP's method 0, every tar entry) is a range of the archive: the output shares
//   its chunks (no copy), and the op is seekable: a window is read straight from the archive
//   (readWindow). A ZIP entry's CRC-32 is checked by a run, a span at a time.
// - A compressed one is decompressed in steps, its size and CRC-32 checked; readWindow declines it
//   (a window would decompress from the start each time), and the evaluator runs the value.
// - A whole op: its output is published when the run ends, so nothing of an entry whose check
//   fails is seen from a run.
#include "bm_ops_gen.h"
#include "compress/archive.h"
#include "compress/codec.h"
#include "compress/libarchive_data.h"
#include "compress/sevenzip_aes.h"
#include "compress/sevenzip_folder.h"
#include "compress/zip_crypt.h"
#include "core/crc32.h"
#include "engine/op.h"
#include "text/unicode.h"

#include <algorithm>
#include <cstring>
#include <cstdio>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::compress_archive_extract;

#define BM_ARCHIVE_EXTRACT
#include "compress/archive_glue.inc"

namespace ar = bineye::compress::archive;

// The bytes of reading an index entry, for a step's budget
constexpr uint64_t kEntryCost = 256;

// The most memory a 7z's or a RAR's decoder may say it needs (its dictionary, PPMd's model, BCJ2's
// side streams), as 140's LZMA decoders' limit
constexpr uint64_t kMaxDecoderMemory = uint64_t{256} << 20;

// The 7z coders libarchive 3.8.9 decodes (init_decompression), by their IDs
inline bool libarchiveDecodes(const std::string& word) {
    static const char* const ok[] = {"copy",  "lzma",  "lzma2", "bzip2", "deflate", "ppmd",
                                     "bcj",   "bcj2",  "ppc",   "ia64",  "arm",     "armt",
                                     "arm64", "riscv", "sparc", "delta"};
    for (const char* w : ok)
        if (word == w) return true;
    return false;
}

class ExtractFile : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        if (!found_) {
            if (!find(ctx, in, bytes)) return false;
            check(ctx, in);
        }
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (aes_) return aesStep(ctx, in, bytes, out);
        if (libarchive_) return libarchiveStep(ctx, in, bytes, out);
        if (!stored_) {
            try {
                if (!decode_) decode_ = std::make_unique<EntryDecode>(in.rope(), e_, &password_);
                bool done = decode_->step(ctx, bytes, out);
                ctx.progress.set(out.written(), e_.size);
                return done;
            } catch (const DataError& d) {
                // ZipCrypto's check byte lets a wrong password through 1 time in 256: anything
                // wrong after it is that, or damage, in the same words
                if (e_.encryption == ar::Encryption::ZipCrypto && d.why != DataWhy::Memory &&
                    d.why != DataWhy::Dictionary && d.why != DataWhy::Window &&
                    d.why != DataWhy::EncryptedShort)
                    throw InputError(spec::errors::wrongPassword, {{"name", shownName(e_)}});
                throwData(d);
            }
        }
        if (!shared_) {
            out.appendShared(in.rope().slice(e_.dataStart, e_.dataEnd));
            shared_ = true;
            crcAt_ = e_.dataStart;
        }
        if (!zip_ && !(other_ && e_.hasCrc)) return true;
        // The stored entry's CRC-32, a span at a time
        uint64_t spent = 0;
        while (crcAt_ < e_.dataEnd && spent < bytes) {
            SpanPin span(in.rope(), crcAt_);
            uint64_t skip = crcAt_ - span.start();
            uint64_t n = std::min<uint64_t>(span.size() - skip, e_.dataEnd - crcAt_);
            crc_ = crc32Update(crc_, span.data() + skip, static_cast<size_t>(n));
            crcAt_ += n;
            spent += n;
            ctx.checkCancel();
        }
        ctx.progress.set(crcAt_ - e_.dataStart, e_.size);
        if (crcAt_ < e_.dataEnd) return false;
        try {
            EntryDecode::checkCrc(e_, crc_);
        } catch (const DataError& d) {
            throwData(d);
        }
        return true;
    }

    // A 7z's or a RAR's entry through libarchive: the walk to it, then its data, checked as it
    // comes (more than its size fails at once) and at the end (its size, its CRC-32)
    bool libarchiveStep(OpContext& ctx, const Value& in, uint64_t bytes, ChunkSink& out) {
        if (!data_) {
            const auto* cancel = &ctx.cancel;
            data_ = std::make_unique<ar::LibarchiveData>(in.rope(), fmt_, e_, std::move(drain_),
                                                         [cancel] { return cancel->cancelled(); });
        }
        bool done = false;
        try {
            done = data_->step(bytes, [&](const uint8_t* p, size_t n) {
                if (written_ + n > e_.size)
                    throw InputError(spec::errors::sizeMore,
                                     {{"name", shownName(e_)}, {"said", std::to_string(e_.size)}});
                crc_ = crc32Update(crc_, p, n);
                out.write(p, n);
                written_ += n;
            });
        } catch (const ar::LibarchiveStopped&) {
            ctx.checkCancel();
            throw Cancelled();
        } catch (const ar::LibarchiveError& x) {
            uint64_t from = e_.range ? e_.dataStart : e_.markStart;
            uint64_t to = e_.range ? e_.dataEnd : e_.markEnd;
            throw InputError(spec::errors::libarchive, {{"name", shownName(e_)},
                                                        {"start", std::to_string(from)},
                                                        {"end", std::to_string(to)},
                                                        {"message", x.message}});
        }
        ctx.checkCancel();
        ctx.progress.set(written_, e_.size);
        if (!done) return false;
        if (written_ != e_.size)
            throw InputError(spec::errors::sizeLess, {{"name", shownName(e_)},
                                                      {"size", std::to_string(written_)},
                                                      {"said", std::to_string(e_.size)}});
        if (e_.hasCrc) {
            try {
                EntryDecode::checkCrc(e_, crc_);
            } catch (const DataError& d) {
                throwData(d);
            }
        }
        return true;
    }

    // A 7z entry under 7zAES (task 147 fix 1): the engine's own decoder, checked as libarchive's
    // path is. A wrong password and damage look alike (7z has no check value): the same words
    bool aesStep(OpContext& ctx, const Value& in, uint64_t bytes, ChunkSink& out) {
        if (!aesData_) {
            try {
                aesData_ = std::make_unique<ar::SevenZipAesData>(in.rope(), e_, password_);
            } catch (const ar::SevenZipFolderError& x) {
                OPENSSL_cleanse(password_.data(), password_.size());
                throwKey(x.key);
            }
            OPENSSL_cleanse(password_.data(), password_.size());
        }
        bool done = false;
        try {
            done = aesData_->step(bytes, [&](const uint8_t* p, size_t n) {
                crc_ = crc32Update(crc_, p, n);
                out.write(p, n);
                written_ += n;
            });
        } catch (const ar::SevenZipFolderError&) {
            throw InputError(spec::errors::sevenZipWrongPassword, {{"name", shownName(e_)}});
        }
        ctx.checkCancel();
        ctx.progress.set(written_, e_.size);
        if (!done) return false;
        if (e_.hasCrc && crc_ != e_.crc32)
            throw InputError(spec::errors::sevenZipWrongPassword, {{"name", shownName(e_)}});
        return true;
    }

    [[noreturn]] void throwKey(ar::SevenZipKey k) {
        const char* why = "its 7zAES properties aren't ones";
        if (k == ar::SevenZipKey::TooManyRounds)
            why = "its key takes more than 2^24 rounds of SHA-256 (7-Zip's own most)";
        else if (k == ar::SevenZipKey::PasswordNotUtf8)
            why = "the password isn't UTF-8 text (7-Zip's is Unicode)";
        else if (k == ar::SevenZipKey::Ok)
            throw InputError(spec::errors::sevenZipWrongPassword, {{"name", shownName(e_)}});
        throw InputError(spec::errors::sevenZipKey, {{"name", shownName(e_)}, {"why", why}});
    }

    // A stored entry's window, straight from the archive; a compressed one's is declined
    bool readWindow(OpContext& ctx, uint64_t offset, size_t n, uint8_t* dst) override {
        whole(ctx);
        if (!stored_) return false;
        ctx.input(spec::inputs::in).read(e_.dataStart + offset, n, dst);
        return true;
    }

    // The entry's size, from the index (a run checks it): a compressed one's too, whose windows
    // are declined
    int64_t windowSize(OpContext& ctx) override {
        whole(ctx);
        return static_cast<int64_t>(e_.size);
    }

private:
    void whole(OpContext& ctx) {
        const Value& in = ctx.input(spec::inputs::in);
        if (found_) return;
        while (!find(ctx, in, UINT64_MAX)) {
        }
        check(ctx, in);
    }

    // The entry, walking the whole index in steps; true at its end, with the entry found
    bool find(OpContext& ctx, const Value& in, uint64_t bytes) {
        if (!reader_) {
            auto p = spec::readParams(ctx.params);
            name_ = p.entry;
            occurrence_ = static_cast<uint64_t>(p.occurrence);
            max_ = static_cast<uint64_t>(p.maxOutput);
            // Index (task 147 fix 1): the entry's place from 0, for one whose name can't be read
            if (!p.index.empty()) {
                if (!name_.empty()) throw InputError(spec::errors::entryAndIndex);
                byIndex_ = true;
                index_ = 0;
                bool ok = p.index.size() <= 19;
                for (char ch : p.index) {
                    if (ch < '0' || ch > '9') ok = false;
                    index_ = index_ * 10 + static_cast<uint64_t>(ch - '0');
                }
                if (!ok) throw InputError(spec::errors::indexNotNumber, {{"index", p.index}});
            }
            if (name_.empty() && !byIndex_) throw InputError(spec::errors::noEntry);
            fmt_ = chooseFormat(p.format, in.rope());
            zip_ = fmt_ == ar::Format::Zip;
            other_ = fmt_ == ar::Format::SevenZip || fmt_ == ar::Format::Rar;
            // A 7z's encrypted header needs the password to be read at all (task 147)
            if (fmt_ == ar::Format::SevenZip)
                secret_ = sevenZipSecret(bytesOf(ctx.input(spec::inputs::password)));
            try {
                reader_ =
                    ar::openReader(fmt_, in.rope(), static_cast<uint64_t>(p.maxEntries), &secret_);
            } catch (const ar::ArchiveError& x) {
                throwArchive(fmt_, x.failure);
            }
        }
        uint64_t spent = 0;
        ar::Entry e;
        while (spent < bytes) {
            uint64_t before = reader_->position();
            bool more = false;
            try {
                more = reader_->next(e);
            } catch (const ar::ArchiveError& x) {
                throwArchive(fmt_, x.failure);
            }
            if (!more) {
                if (chosen_) {
                    found_ = true;
                    return true;
                }
                if (byIndex_)
                    throw InputError(spec::errors::indexPast, {{"index", std::to_string(index_)},
                                                               {"count", std::to_string(count_)}});
                if (!seen_) throw InputError(spec::errors::notFound, {{"name", name_}});
                throw InputError(spec::errors::notFoundOccurrence,
                                 {{"name", name_},
                                  {"count", std::to_string(seen_)},
                                  {"occurrence", std::to_string(occurrence_)}});
            }
            // The whole index is read, as List archive reads it: a broken one fails the same way.
            // A 7z's and a RAR's entries before it are kept by their blocks (task 147): its own
            // block's are decoded before it. By Index, it's the entry at that place (a ZIP's and a
            // tar's places are counted here; a 7z's and a RAR's are theirs, the same)
            if (!other_) e.ordinal = count_;
            bool chosen = byIndex_ ? count_ == index_
                                   : !e.nameError && e.name == name_ && ++seen_ == occurrence_;
            ++count_;
            if (chosen) {
                chosen_ = true;
                e_ = std::move(e);
                for (auto& [block, ordinal] : blocks_)
                    if (block == e_.block) drain_.push_back(ordinal);
                blocks_.clear();
                blocks_.shrink_to_fit();
            } else if (other_ && !chosen_ && e.kind == ar::Kind::File && e.block != UINT64_MAX) {
                blocks_.emplace_back(e.block, e.ordinal);
            }
            spent += kEntryCost + (reader_->position() - before);
            if ((++walked_ & 1023) == 0) ctx.checkCancel();
        }
        return false;
    }

    // What the entry is, before its data is read: the errors in words
    void check(OpContext& ctx, const Value& in) {
        const std::string n = shownName(e_);
        if (other_) {
            checkOther(ctx);
            return;
        }
        if (zip_ && e_.kind != ar::Kind::Folder) {
            try {
                reader_->locate(e_);
            } catch (const ar::ArchiveError& x) {
                throwArchive(fmt_, x.failure);
            }
        }
        switch (e_.kind) {
        case ar::Kind::Folder:
            throw InputError(spec::errors::folder, {{"name", n}});
        case ar::Kind::Special:
            throw InputError(spec::errors::special, {{"name", n}});
        case ar::Kind::Link:
            readLinkTarget(ctx, in.rope(), e_);
            if (e_.hasTarget)
                throw InputError(spec::errors::link, {{"name", n}, {"target", shownTarget(e_)}});
            throw InputError(spec::errors::linkUnread, {{"name", n}});
        case ar::Kind::File:
            break;
        }
        if (e_.encryption == ar::Encryption::Strong)
            throw InputError(spec::errors::strongEncryption, {{"name", n}});
        if (e_.encrypted) {
            // The password: the Password input's bytes, never stored by the op (task 141 fix 1)
            password_ = bytesOf(ctx.input(spec::inputs::password));
            if (password_.empty())
                throw InputError(spec::errors::noPassword,
                                 {{"name", n}, {"scheme", schemeWord(e_.encryption)}});
        }
        if (e_.sparse) throw InputError(spec::errors::sparse, {{"name", n}});
        if (!ar::methodWord(e_.method)) {
            std::string number = std::to_string(e_.method);
            if (const char* m = ar::methodName(e_.method))
                throw InputError(spec::errors::method,
                                 {{"name", n}, {"method", m}, {"number", number}});
            throw InputError(spec::errors::methodUnknown, {{"name", n}, {"number", number}});
        }
        // Encrypted, even a stored entry is decrypted: no shared range, no window
        stored_ = e_.method == ar::kStored && !e_.encrypted;
        if (stored_ && !e_.encrypted && e_.compressedSize != e_.size)
            throw InputError(spec::errors::storedSizes,
                             {{"name", n},
                              {"size", std::to_string(e_.size)},
                              {"compressed", std::to_string(e_.compressedSize)}});
        if (e_.size > max_)
            throw LimitError(
                spec::errors::mostOutputSize,
                {{"name", n}, {"size", std::to_string(e_.size)}, {"limit", std::to_string(max_)}});
    }

    // A 7z's or a RAR's entry (task 147): a folder, a link, an anti-item, an encryption or a method
    // libarchive doesn't read, a decoder past the memory limit, past Most output; then a stored
    // range of the archive, or libarchive's to decode
    void checkOther(OpContext& ctx) {
        const std::string n = shownName(e_);
        switch (e_.kind) {
        case ar::Kind::Folder:
            throw InputError(spec::errors::folder, {{"name", n}});
        case ar::Kind::Link:
            if (e_.hasTarget)
                throw InputError(spec::errors::link, {{"name", n}, {"target", shownTarget(e_)}});
            throw InputError(spec::errors::linkUnread, {{"name", n}});
        default:
            break;
        }
        if (e_.anti) throw InputError(spec::errors::anti, {{"name", n}});
        // 7zAES under LZMA or LZMA2 and liblzma's filters is the engine's own to decode (task 147
        // fix 1); another chain under it, and RAR's encryption, aren't read
        bool aes = false;
        if (e_.encrypted && fmt_ == ar::Format::SevenZip && e_.encryptionText == "7zAES") {
            if (!e_.sevenZip || !ar::sevenZipChainDecoded(*e_.sevenZip))
                throw InputError(spec::errors::encryptedMethod,
                                 {{"name", n}, {"method", e_.methodText}});
            aes = true;
        } else if (e_.encrypted) {
            throw InputError(spec::errors::encryptedNotRead,
                             {{"name", n}, {"scheme", e_.encryptionText}});
        }
        if (aes) {
            password_ = bytesOf(ctx.input(spec::inputs::password));
            if (password_.empty())
                throw InputError(spec::errors::noPassword, {{"name", n}, {"scheme", "7zAES"}});
        }
        if (fmt_ == ar::Format::SevenZip && e_.size > 0 && !aes) {
            size_t i = 0;
            const std::string& m = e_.methodText;
            while (i < m.size()) {
                size_t j = m.find(' ', i);
                if (j == std::string::npos) j = m.size();
                if (!libarchiveDecodes(m.substr(i, j - i)))
                    throw InputError(spec::errors::methodWords, {{"name", n}, {"method", m}});
                i = j + 1;
            }
        }
        if (e_.memoryNeed > kMaxDecoderMemory)
            throw LimitError(spec::errors::dictionary,
                             {{"name", n},
                              {"need", std::to_string(e_.memoryNeed)},
                              {"max", std::to_string(kMaxDecoderMemory)}});
        if (e_.size > max_)
            throw LimitError(
                spec::errors::mostOutputSize,
                {{"name", n}, {"size", std::to_string(e_.size)}, {"limit", std::to_string(max_)}});
        stored_ = e_.plain || e_.size == 0;
        if (e_.size == 0) {
            // No data to read: an empty file (a 7z's has no stream at all)
            e_.dataStart = e_.dataEnd = e_.range ? e_.dataStart : 0;
        }
        aes_ = aes && !stored_;
        libarchive_ = !stored_ && !aes_;
    }

    ar::Format fmt_ = ar::Format::Zip;
    bool byIndex_ = false, chosen_ = false; // chosen_: the entry is found in the walk
    uint64_t index_ = 0, count_ = 0;
    bool zip_ = true, other_ = false, found_ = false, stored_ = false, shared_ = false;
    bool libarchive_ = false, aes_ = false;
    std::unique_ptr<ar::SevenZipAesData> aesData_;
    ar::Secret secret_;
    std::vector<std::pair<uint64_t, uint64_t>> blocks_; // (block, ordinal) of the entries before
    std::vector<uint64_t> drain_;
    std::unique_ptr<ar::LibarchiveData> data_;
    uint64_t written_ = 0;
    std::string name_;
    uint64_t occurrence_ = 1, max_ = 0, seen_ = 0, walked_ = 0, crcAt_ = 0;
    uint32_t crc_ = 0;
    std::unique_ptr<ar::Reader> reader_;
    ar::Entry e_;
    std::unique_ptr<EntryDecode> decode_;
    std::vector<uint8_t> password_;

    static std::vector<uint8_t> bytesOf(const Value& v) {
        std::vector<uint8_t> b(static_cast<size_t>(v.size()));
        if (!b.empty()) v.read(0, b.size(), b.data());
        return b;
    }
    static const char* schemeWord(ar::Encryption e) {
        switch (e) {
        case ar::Encryption::ZipCrypto:
            return "ZipCrypto";
        case ar::Encryption::Aes128:
            return "AES-128";
        case ar::Encryption::Aes192:
            return "AES-192";
        case ar::Encryption::Aes256:
            return "AES-256";
        default:
            return "";
        }
    }

public:
    ~ExtractFile() override {
        if (!password_.empty()) OPENSSL_cleanse(password_.data(), password_.size());
        if (!secret_.password.empty())
            OPENSSL_cleanse(secret_.password.data(), secret_.password.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(compress_archive_extract, ExtractFile)

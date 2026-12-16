// libarchive_data.h says what's here.
#include "compress/libarchive_data.h"
#include "compress/op_lzma.h"

#include <archive.h>
#include <archive_entry.h>

#include <algorithm>
#include <cstdio>
#include <cstring>

namespace bineye::compress::archive {

namespace {
// libarchive's reads: blocks of this much of the archive (the last one shorter), copied from the
// rope. Not the rope's own pieces: libarchive's 7z PPMd reader re-reads a symbol that crosses a
// block's end from the next block (ppmd_read's __archive_read_ahead), and with the pieces of a rope
// cut at places (one byte at a cut) it decodes wrongly (a fuzzer finds it: the CRC-32 fails).
// Fixed blocks make its reads the same whatever the rope's pieces, as its own file reader's are
constexpr size_t kBlock = size_t{1} << 20;
} // namespace

struct LibarchiveData::Impl {
    Rope a;
    Format format;
    Entry entry;
    std::vector<uint64_t> drain;
    std::function<bool()> stop;
    struct archive* ar = nullptr;
    std::vector<uint8_t> block; // the last block given to libarchive, valid until the next read
    uint64_t pos = 0;
    uint64_t next = 0;    // the next header's ordinal
    size_t drained = 0;   // of `drain`
    bool reading = false; // between a header and the end of its data
    bool atEntry = false, done = false, stopped = false;
    uint64_t written = 0;

    // ---- the callbacks: the archive is the rope ----
    static la_ssize_t read(struct archive*, void* self, const void** buf) {
        auto* d = static_cast<Impl*>(self);
        if (d->stop && d->stop()) {
            d->stopped = true;
            return -1;
        }
        if (d->pos >= d->a.size()) {
            *buf = nullptr;
            return 0;
        }
        size_t n = static_cast<size_t>(std::min<uint64_t>(d->a.size() - d->pos, kBlock));
        if (d->block.size() < n) d->block.resize(kBlock);
        d->a.read(d->pos, n, d->block.data());
        *buf = d->block.data();
        d->pos += n;
        return static_cast<la_ssize_t>(n);
    }
    static la_int64_t skip(struct archive*, void* self, la_int64_t request) {
        auto* d = static_cast<Impl*>(self);
        if (request <= 0) return 0;
        uint64_t n = std::min<uint64_t>(static_cast<uint64_t>(request),
                                        d->a.size() - std::min(d->pos, d->a.size()));
        d->pos += n;
        return static_cast<la_int64_t>(n);
    }
    static la_int64_t seek(struct archive*, void* self, la_int64_t offset, int whence) {
        auto* d = static_cast<Impl*>(self);
        int64_t base = whence == SEEK_SET   ? 0
                       : whence == SEEK_CUR ? static_cast<int64_t>(d->pos)
                                            : static_cast<int64_t>(d->a.size());
        int64_t to = base + offset;
        if (to < 0) return ARCHIVE_FATAL;
        d->pos = static_cast<uint64_t>(to);
        return to;
    }

    [[noreturn]] void failed() {
        if (stopped) throw LibarchiveStopped();
        const char* m = archive_error_string(ar);
        throw LibarchiveError(m ? m : "it failed without saying why");
    }

    void open() {
        ar = archive_read_new();
        if (!ar) throw LibarchiveError("no memory");
        if (format == Format::SevenZip) {
            archive_read_support_format_7zip(ar);
        } else {
            archive_read_support_format_rar(ar);
            archive_read_support_format_rar5(ar);
        }
        archive_read_set_read_callback(ar, read);
        archive_read_set_skip_callback(ar, skip);
        archive_read_set_seek_callback(ar, seek);
        archive_read_set_callback_data(ar, this);
        if (archive_read_open1(ar) != ARCHIVE_OK) failed();
    }

    // The next header; its size checked against the index's for a file
    void header(const Entry* expect) {
        struct archive_entry* e = nullptr;
        int r = archive_read_next_header(ar, &e);
        if (r == ARCHIVE_EOF)
            throw LibarchiveError("it ends before entry " + std::to_string(next + 1) +
                                  ", which the index has");
        if (r < ARCHIVE_WARN) failed();
        if (expect && expect->kind == Kind::File && archive_entry_size_is_set(e) &&
            static_cast<uint64_t>(archive_entry_size(e)) != expect->size)
            throw LibarchiveError("its entry " + std::to_string(next + 1) + " is " +
                                  std::to_string(archive_entry_size(e)) +
                                  " bytes, the index says " + std::to_string(expect->size));
        ++next;
    }
};

LibarchiveData::LibarchiveData(const Rope& archive, Format format, Entry entry,
                               std::vector<uint64_t> drain, std::function<bool()> stop)
    : impl_(std::make_unique<Impl>()) {
    impl_->a = archive;
    impl_->format = format;
    impl_->entry = std::move(entry);
    impl_->drain = std::move(drain);
    std::sort(impl_->drain.begin(), impl_->drain.end());
    impl_->stop = std::move(stop);
}

LibarchiveData::~LibarchiveData() {
    if (impl_->ar) archive_read_free(impl_->ar);
}

uint64_t LibarchiveData::consumed() const {
    return impl_->pos;
}

bool LibarchiveData::step(uint64_t bytes, const std::function<void(const uint8_t*, size_t)>& out) {
    Impl& d = *impl_;
    if (d.done) return true;
    if (!d.ar) d.open();
    uint64_t spent = 0;
    while (spent < bytes) {
        if (d.reading) {
            const void* buf = nullptr;
            size_t n = 0;
            la_int64_t offset = 0;
            int r = archive_read_data_block(d.ar, &buf, &n, &offset);
            if (r == ARCHIVE_EOF) {
                d.reading = false;
                if (d.atEntry) {
                    d.done = true;
                    return true;
                }
                continue;
            }
            if (r < ARCHIVE_WARN) d.failed();
            if (d.atEntry) {
                // 7z's and RAR's data have no holes: a block past what's written is libarchive
                // reading it differently
                if (static_cast<uint64_t>(offset) != d.written)
                    throw LibarchiveError("a block at " + std::to_string(offset) + " after " +
                                          std::to_string(d.written) + " bytes");
                out(static_cast<const uint8_t*>(buf), n);
                d.written += n;
            }
            spent += n + 1;
            continue;
        }
        // The headers up to the entry: a solid block's earlier entries are read through
        if (d.next < d.entry.ordinal) {
            bool readIt = d.drained < d.drain.size() && d.drain[d.drained] == d.next;
            d.header(nullptr);
            if (readIt) {
                ++d.drained;
                d.reading = true;
            }
            spent += 256;
            continue;
        }
        d.header(&d.entry);
        d.atEntry = true;
        d.reading = true;
        spent += 256;
    }
    return false;
}

} // namespace bineye::compress::archive

// libarchive's liblzma streams (libarchive/include/bm_libarchive_config.h)
extern "C" const lzma_allocator* bm_op_lzma_allocator() {
    return bineye::compress::opLzmaAllocator();
}

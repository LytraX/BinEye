// List archive (task 141; ENGINE.md, "Archives"): a ZIP's or a tar's entries, in Strings' shape
// (a record, a list, a count); and (task 147, ENGINE.md, "7z and RAR") a 7z's and a RAR's, and
// the archive's own facts (the Archive output). bineye/compress/archive.h reads the formats;
// archive_glue.inc words their failures.
//
// The record is a record of matches (record/match_record.h), as Find all's and Strings' are: each
// entry is an object whose range is its data in the archive, so a Tree view's row highlights the
// data in a Hex view of the archive. A 7z entry without its own bytes (in a solid block) marks its
// block, and has no start and end. A whole op in steps: the index is read an entry at a time.
#include "bm_ops_gen.h"
#include "compress/archive.h"
#include "compress/codec.h"
#include "compress/sevenzip_aes.h"
#include "compress/zip_crypt.h"
#include "core/crc32.h"
#include "engine/list.h"
#include "engine/op.h"
#include "record/match_record.h"
#include "record/record.h"
#include "text/unicode.h"

#include <algorithm>
#include <cstring>
#include <cstdio>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::compress_archive_list;

#include "compress/archive_glue.inc"

namespace ar = bineye::compress::archive;

// The bytes of reading an entry, for a step's budget (a header, the record's members)
constexpr uint64_t kEntryCost = 256;

class ListArchive : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        const Value& in = ctx.input(spec::inputs::in);
        if (!record_) start(ctx, in);
        uint64_t spent = 0;
        ar::Entry e;
        while (spent < bytes) {
            bool more = false;
            uint64_t before = reader_->position();
            try {
                more = reader_->next(e);
                if (more) reader_->locate(e);
            } catch (const ar::ArchiveError& x) {
                throwArchive(fmt_, x.failure);
            }
            if (!more) {
                finish(ctx, in);
                return true;
            }
            if (e.kind == ar::Kind::Link && !e.hasTarget && fmt_ == ar::Format::Zip)
                readLinkTarget(ctx, in.rope(), e);
            // Its place from 0: a ZIP's and a tar's are counted here (a 7z's and a RAR's are
            // theirs)
            if (fmt_ == ar::Format::Zip || fmt_ == ar::Format::Tar) e.ordinal = record_->matches();
            emit(ctx, e);
            spent += kEntryCost + (reader_->position() - before);
            if ((record_->matches() & 1023) == 0) ctx.checkCancel();
        }
        ctx.progress.set(std::min(reader_->position(), in.size()), in.size());
        return false;
    }

private:
    void start(OpContext& ctx, const Value& in) {
        auto p = spec::readParams(ctx.params);
        fmt_ = chooseFormat(p.format, in.rope());
        // A 7z's encrypted header needs the password (task 147); nothing else does. Not wired, it's
        // empty
        if (fmt_ == ar::Format::SevenZip) {
            const Value& pw = ctx.input(spec::inputs::password);
            std::vector<uint8_t> b(static_cast<size_t>(pw.size()));
            if (!b.empty()) pw.read(0, b.size(), b.data());
            secret_ = sevenZipSecret(std::move(b));
        }
        try {
            reader_ =
                ar::openReader(fmt_, in.rope(), static_cast<uint64_t>(p.maxEntries), &secret_);
        } catch (const ar::ArchiveError& x) {
            throwArchive(fmt_, x.failure);
        }
        record_ =
            std::make_unique<record::MatchRecord>(ctx.store(), in.rope(), ctx.limits.outputBudget);
        names_ = std::make_unique<list::Builder>(ctx.store(), ctx.out(spec::outputs::names),
                                                 ValueType::Text);
    }

    void emit(OpContext& ctx, const ar::Entry& e) {
        static const char* const kinds[] = {"file", "folder", "link", "special"};
        bool zip = fmt_ == ar::Format::Zip;
        bool other = fmt_ == ar::Format::SevenZip || fmt_ == ar::Format::Rar;
        if (!other || e.range)
            record_->beginMatch(e.dataStart, e.dataEnd - e.dataStart);
        else
            record_->beginMatch(e.markStart, e.markEnd - e.markStart);
        // A name that can't be read (task 147 fix 1): null, with its stored bytes and the reason
        if (e.nameError) {
            record_->null("name");
            record_->string("nameHex", storedHex(e.name));
            record_->string("nameError", e.nameError);
        } else {
            record_->string("name", e.name);
        }
        record_->string("kind", kinds[static_cast<int>(e.kind)]);
        if (e.kind == ar::Kind::Link) {
            if (e.hasTarget && e.targetError) {
                record_->null("target");
                record_->string("targetHex", storedHex(e.target));
                record_->string("targetError", e.targetError);
            } else if (e.hasTarget) {
                record_->string("target", e.target);
            } else {
                record_->null("target");
            }
        }
        record_->number("size", e.size);
        if (zip || (other && e.range)) record_->number("compressedSize", e.compressedSize);
        if (other) {
            if (e.methodText.empty())
                record_->null("method");
            else
                record_->string("method", e.methodText);
            if (fmt_ == ar::Format::Rar) record_->string("version", e.version);
        } else if (e.sparse) {
            record_->string("method", "sparse");
        } else if (const char* w = ar::methodWord(e.method)) {
            record_->string("method", w);
        } else {
            record_->number("method", e.method);
        }
        if (e.modified.empty())
            record_->null("modified");
        else
            record_->string("modified", e.modified);
        if (zip) {
            record_->string("crc32", hex8(e.crc32));
            record_->boolean("encrypted", e.encrypted);
            record_->string("encryption", ar::encryptionWord(e.encryption));
        } else if (other) {
            if (e.hasCrc)
                record_->string("crc32", hex8(e.crc32));
            else
                record_->null("crc32");
            record_->boolean("encrypted", e.encrypted);
            record_->string("encryption", otherEncryption(e));
            record_->boolean("solid", e.solid);
            if (fmt_ == ar::Format::SevenZip) record_->boolean("anti", e.anti);
        }
        if (!other || e.range) {
            record_->number("start", e.dataStart);
            record_->number("end", e.dataEnd);
        }
        record_->endMatch();
        // Names keeps the entries' places: a name that can't be read is an empty item
        ChunkSink& out = ctx.out(spec::outputs::names);
        uint64_t at = out.written();
        size_t n = e.nameError ? 0 : e.name.size();
        out.write(reinterpret_cast<const uint8_t*>(e.name.data()), n);
        names_->add(at, n);
    }

    // A 7z's and a RAR's encryption in the listing's words
    static const char* otherEncryption(const ar::Entry& e) {
        if (!e.encrypted) return "none";
        if (e.encryptionText == "7zAES") return "7zaes";
        if (e.encryptionText == "RAR5 AES-256") return "aes-256";
        if (e.encryptionText == "RAR 3 AES-128") return "aes-128";
        return "rar2";
    }

    void finish(OpContext& ctx, const Value& in) {
        record_->finish(ctx.out(spec::outputs::entries));
        names_->finish();
        auto n = record::numberValue(std::to_string(record_->matches()));
        ctx.out(spec::outputs::count).write(n.value.data(), n.value.size());
        // The archive's own facts: one object, its range the whole archive
        const ar::ArchiveInfo& i = reader_->info();
        record::MatchRecord a(ctx.store(), in.rope(), ctx.limits.outputBudget);
        a.beginMatch(0, in.size());
        a.string("format", i.format);
        if (!i.version.empty()) a.string("version", i.version);
        if (i.hasSolid) a.boolean("solid", i.solid);
        if (i.hasLocked) a.boolean("locked", i.locked);
        if (i.hasRecovery) a.boolean("recoveryRecord", i.recovery);
        if (fmt_ == ar::Format::SevenZip || fmt_ == ar::Format::Rar)
            a.boolean("headersEncrypted", i.headersEncrypted);
        if (i.hasComment) {
            if (i.commentRead)
                a.string("comment", i.commentText);
            else
                a.null("comment");
            if (i.comment && !i.commentRead) a.string("commentUnread", i.commentWhy);
        }
        a.number("entries", record_->matches());
        a.endMatch();
        a.finish(ctx.out(spec::outputs::archive));
    }

    ar::Format fmt_ = ar::Format::Zip;
    ar::Secret secret_;
    std::unique_ptr<ar::Reader> reader_;
    std::unique_ptr<record::MatchRecord> record_;
    std::unique_ptr<list::Builder> names_;

public:
    ~ListArchive() override {
        if (!secret_.password.empty())
            OPENSSL_cleanse(secret_.password.data(), secret_.password.size());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(compress_archive_list, ListArchive)

// List archive (task 141; ENGINE.md, "Archives"): a ZIP's or a tar's entries, in Strings' shape
// (a record, a list, a count). bineye/compress/archive.h reads the formats; archive_glue.inc
// words their failures.
//
// The record is a record of matches (record/match_record.h), as Find all's and Strings' are: each
// entry is an object whose range is its data in the archive, so a Tree view's row highlights the
// data in a Hex view of the archive. A whole op in steps: the index is read an entry at a time.
#include "bm_ops_gen.h"
#include "compress/archive.h"
#include "compress/codec.h"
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
                finish(ctx);
                return true;
            }
            if (e.kind == ar::Kind::Link && !e.hasTarget) readLinkTarget(ctx, in.rope(), e);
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
        zip_ = fmt_ == ar::Format::Zip;
        try {
            reader_ = ar::openReader(fmt_, in.rope(), static_cast<uint64_t>(p.maxEntries));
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
        record_->beginMatch(e.dataStart, e.dataEnd - e.dataStart);
        record_->string("name", e.name);
        record_->string("kind", kinds[static_cast<int>(e.kind)]);
        if (e.kind == ar::Kind::Link) {
            if (e.hasTarget)
                record_->string("target", e.target);
            else
                record_->null("target");
        }
        record_->number("size", e.size);
        if (zip_) record_->number("compressedSize", e.compressedSize);
        if (e.sparse)
            record_->string("method", "sparse");
        else if (const char* w = ar::methodWord(e.method))
            record_->string("method", w);
        else
            record_->number("method", e.method);
        record_->string("modified", e.modified);
        if (zip_) {
            record_->string("crc32", hex8(e.crc32));
            record_->boolean("encrypted", e.encrypted);
            record_->string("encryption", ar::encryptionWord(e.encryption));
        }
        record_->number("start", e.dataStart);
        record_->number("end", e.dataEnd);
        record_->endMatch();
        ChunkSink& out = ctx.out(spec::outputs::names);
        uint64_t at = out.written();
        out.write(reinterpret_cast<const uint8_t*>(e.name.data()), e.name.size());
        names_->add(at, e.name.size());
    }

    void finish(OpContext& ctx) {
        record_->finish(ctx.out(spec::outputs::entries));
        names_->finish();
        auto n = record::numberValue(std::to_string(record_->matches()));
        ctx.out(spec::outputs::count).write(n.value.data(), n.value.size());
    }

    ar::Format fmt_ = ar::Format::Zip;
    bool zip_ = true;
    std::unique_ptr<ar::Reader> reader_;
    std::unique_ptr<record::MatchRecord> record_;
    std::unique_ptr<list::Builder> names_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(compress_archive_list, ListArchive)

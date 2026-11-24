#include "comments.h"

#include <algorithm>
#include <string>

namespace bineye::record {

void CommentList::add(uint64_t offset, uint64_t length, uint8_t kind) {
    if (list_.size() >= limit_) {
        ParseError e;
        e.name = "limitComments";
        e.values = {{"limit", std::to_string(limit_)}};
        e.limit = true;
        throw e;
    }
    Comment c;
    c.offset = offset;
    c.length = length;
    c.kind = kind;
    c.head = commentHead(kind);
    c.tail = commentTail(kind);
    if (uint64_t{c.head} + c.tail > length) c.head = c.tail = 0;
    list_.push_back(c);
}

void CommentList::add(uint64_t offset, uint64_t length, uint8_t kind, uint8_t head, uint8_t tail) {
    add(offset, length, kind);
    list_.back().head = head;
    list_.back().tail = tail;
}

void CommentList::sort() {
    std::stable_sort(list_.begin(), list_.end(),
                     [](const Comment& a, const Comment& b) { return a.offset < b.offset; });
}

void CommentList::writeTable(ChunkSink& out) const {
    uint8_t buf[kCommentSize * 256];
    size_t n = 0;
    for (const Comment& c : list_) {
        encodeComment(c, buf + n * kCommentSize);
        if (++n == 256) {
            out.write(buf, sizeof buf);
            n = 0;
        }
    }
    if (n) out.write(buf, n * kCommentSize);
}

void writeCommentsRecord(const Rope& source, const std::vector<Comment>& comments, uint16_t format,
                         uint8_t dialect, uint32_t flags, ChunkSink& out) {
    out.appendShared(source);
    bool xml = markupFormat(format);
    uint8_t buf[kItemSize * 256];
    size_t n = 0;
    for (const Comment& c : comments) {
        Item it;
        it.offset = c.offset;
        it.length = c.length;
        if (xml) {
            it.kind = Kind::Comment;
            // HTML's markers vary: its style says how many characters each end takes (task 129)
            if (format == kFormatHtml) {
                it.style = static_cast<uint16_t>((c.head & style::kHtmlHeadMask) |
                                                 ((c.tail & 7) << style::kHtmlTailShift));
            }
        } else {
            it.kind = Kind::String;
            it.style =
                static_cast<uint16_t>(style::kComment | ((c.kind - 1) & 3) << style::kCommentShift);
        }
        encodeItem(it, buf + n * kItemSize);
        if (++n == 256) {
            out.write(buf, sizeof buf);
            n = 0;
        }
    }
    // The root: an array of them, with no bytes of its own (Query's matches' shape)
    Item root;
    root.kind = Kind::Array;
    root.flags = kSynthetic;
    root.count = static_cast<uint32_t>(comments.size());
    root.first = 0;
    encodeItem(root, buf + n * kItemSize);
    out.write(buf, (n + 1) * kItemSize);
    Trailer t;
    t.format = format;
    t.dialect = format == kFormatJson ? dialect : kDialectJson;
    t.itemCount = comments.size() + 1;
    t.root = comments.size();
    t.itemsOffset = source.size();
    t.maxDepth = 1;
    t.flags = xml ? (flags & (kTrailerUtf16LE | kTrailerUtf16BE)) : kTrailerComments;
    uint8_t tr[kTrailerSize];
    encodeTrailer(t, tr);
    out.write(tr, sizeof tr);
}

} // namespace bineye::record

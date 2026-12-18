#include "rope.h"

#include <algorithm>
#include <cstring>
#include <unordered_set>

namespace bineye {

size_t Rope::findPiece(uint64_t offset) const {
    // The first piece whose end is past offset
    return static_cast<size_t>(std::upper_bound(ends_.begin(), ends_.end(), offset) -
                               ends_.begin());
}

void Rope::append(ChunkPtr chunk, uint32_t offset, uint32_t length) {
    if (!length) return;
    ends_.push_back(size() + length);
    pieces_.push_back(Piece{std::move(chunk), offset, length});
}

void Rope::append(ChunkPtr chunk) {
    auto n = static_cast<uint32_t>(chunk->size());
    append(std::move(chunk), 0, n);
}

void Rope::append(const Rope& other) {
    uint64_t base = size();
    pieces_.reserve(pieces_.size() + other.pieces_.size());
    ends_.reserve(ends_.size() + other.ends_.size());
    for (size_t k = 0; k < other.pieces_.size(); ++k) {
        pieces_.push_back(other.pieces_[k]);
        ends_.push_back(base + other.ends_[k]);
    }
}

Rope Rope::slice(uint64_t begin, uint64_t end) const {
    Rope r;
    end = std::min(end, size());
    if (begin >= end) return r;
    size_t first = findPiece(begin), last = findPiece(end - 1);
    r.pieces_.reserve(last - first + 1);
    r.ends_.reserve(last - first + 1);
    for (size_t k = first; k <= last; ++k) {
        const Piece& p = pieces_[k];
        uint64_t ps = pieceStart(k);
        uint64_t s = std::max(begin, ps), e = std::min(end, ends_[k]);
        r.append(p.chunk, p.offset + static_cast<uint32_t>(s - ps), static_cast<uint32_t>(e - s));
    }
    return r;
}

Rope Rope::concat(const Rope& a, const Rope& b) {
    Rope r = a;
    r.append(b);
    return r;
}

size_t Rope::read(uint64_t offset, size_t n, uint8_t* dst) const {
    if (offset >= size()) return 0;
    n = static_cast<size_t>(std::min<uint64_t>(n, size() - offset));
    size_t done = 0;
    for (size_t k = findPiece(offset); done < n; ++k) {
        const Piece& p = pieces_[k];
        auto in = static_cast<size_t>(offset + done - pieceStart(k));
        size_t take = std::min<size_t>(p.length - in, n - done);
        p.chunk->read(p.offset + in, dst + done, take);
        done += take;
    }
    return done;
}

ValueKey Rope::key() const {
    KeyHasher h;
    if (!pieces_.empty()) {
        h.add(static_cast<uint64_t>(pieces_.front().chunk->store().hasher().algo()));
    }
    h.add(static_cast<uint64_t>(pieces_.size()));
    for (const Piece& p : pieces_) {
        h.add(p.chunk->hash());
        h.add((static_cast<uint64_t>(p.offset) << 32) | p.length);
    }
    return h.finish();
}

void Rope::checkSources() const {
    std::unordered_set<const void*> checked;
    const void* previous = nullptr;
    for (const Piece& piece : pieces_) {
        const void* source = piece.chunk->inputIdentity();
        if (source && source != previous && checked.insert(source).second)
            piece.chunk->checkInput();
        previous = source;
    }
}

std::vector<const ChunkSource*> Rope::sources() const {
    std::vector<const ChunkSource*> found;
    std::unordered_set<const ChunkSource*> seen;
    const ChunkSource* previous = nullptr;
    for (const Piece& piece : pieces_) {
        const ChunkSource* source = piece.chunk->external_.get();
        if (source && source != previous && seen.insert(source).second) found.push_back(source);
        previous = source;
    }
    return found;
}

Rope ropeOverFile(Store& store, const plat::File& f) {
    Rope r;
    size_t chunk = store.config().chunkSize;
    for (uint64_t off = 0; off < f.size; off += chunk) {
        auto len = static_cast<size_t>(std::min<uint64_t>(chunk, f.size - off));
        r.append(store.sourceChunk(f, off, len));
    }
    return r;
}

Rope ropeOverSource(Store& store, std::shared_ptr<const ChunkSource> src) {
    Rope r;
    size_t chunk = store.config().chunkSize;
    uint64_t size = src->size();
    for (uint64_t off = 0; off < size; off += chunk) {
        auto len = static_cast<size_t>(std::min<uint64_t>(chunk, size - off));
        r.append(store.sourceChunk(src, off, len));
    }
    return r;
}

std::shared_ptr<FileSource> FileSource::open(const std::string& utf8Path) {
    return adopt(plat::openFile(utf8Path, plat::OpenMode::Read));
}

std::shared_ptr<FileSource> FileSource::adopt(plat::File file) {
    if (!file.ok()) return nullptr;
    std::shared_ptr<FileSource> s(new FileSource());
    s->file_ = file;
    s->modified_ = plat::inputFileModified(file);
    return s;
}

FileSource::~FileSource() {
    if (file_.ok()) plat::closeFile(file_);
}

bool FileSource::readAt(uint64_t offset, uint8_t* dst, size_t n) const {
    return plat::readAt(file_, offset, dst, n);
}

bool FileSource::stillReadable() const {
    return plat::inputFileReadable(file_) &&
           (!modified_ || plat::inputFileModified(file_) == modified_);
}

Rope ropeFromBytes(Store& store, const uint8_t* p, size_t n, size_t chunkSize) {
    if (!chunkSize) chunkSize = store.config().chunkSize;
    Rope r;
    for (size_t off = 0; off < n; off += chunkSize) {
        size_t len = std::min(chunkSize, n - off);
        ChunkWriter w(store, len);
        std::memcpy(w.data(), p + off, len);
        r.append(w.seal(len).chunk());
    }
    return r;
}

Rope ropeFromBytesCut(Store& store, const uint8_t* p, size_t n, const std::vector<size_t>& cuts) {
    Rope r;
    size_t off = 0;
    for (size_t i = 0; off < n; ++i) {
        size_t want = cuts.empty() ? n : std::max<size_t>(cuts[i % cuts.size()], 1);
        size_t len = std::min(want, n - off);
        ChunkWriter w(store, len);
        std::memcpy(w.data(), p + off, len);
        r.append(w.seal(len).chunk());
        off += len;
    }
    return r;
}

SpanPin::SpanPin(const Rope& rope, uint64_t offset) {
    size_t k = rope.findPiece(offset);
    if (k >= rope.pieceCount()) return;
    const Piece& p = rope.piece(k);
    pin_ = ChunkPin(p.chunk);
    data_ = pin_.data() + p.offset;
    size_ = p.length;
    start_ = rope.pieceStart(k);
}

} // namespace bineye

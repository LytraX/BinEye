#pragma once
// A patched input: a base (a file the host handed over, or a document's entry) with a
// patch over it, read in place. The rules are DOCUMENT.md's "The patch"; the page's
// `patched-bytes.ts` follows the same text, and both run tests/patch-vectors.json.
//
// - A patch is a list of pieces { at, delete, bytes }: at `at` in the base, `delete` base bytes are
//   removed and `bytes` put there.
// - The pieces are sorted by `at` and don't overlap in the base; two at the same `at` are refused.
//   A piece changes something (a delete, or bytes). The bytes of all pieces are at most 1 MiB.
// - The value is never copied: PatchedSource reads the base's stretches and the pieces' bytes as
//   a read asks for them.
#include "core/store.h"

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {

struct PatchPiece {
    uint64_t at = 0;  // an offset in the base
    uint64_t del = 0; // base bytes removed there
    std::vector<uint8_t> bytes;
};

using Patch = std::vector<PatchPiece>;

// The sum of a patch's bytes may not pass this (the page folds the patch long before, at 4 KiB)
constexpr uint64_t kPatchMaxBytes = 1u << 20;

// Empty when `p` follows the rules over a base of `baseSize` bytes; else why not, naming the
// piece ("piece 3: ...")
std::string patchProblem(const Patch& p, uint64_t baseSize);

// The patched value's size (the patch already checked)
uint64_t patchedSize(const Patch& p, uint64_t baseSize);

// BLAKE3 of the patch's canonical form, as 64 hex digits: per piece its at, delete and byte count
// (8 bytes each, little-endian) and its bytes. The same patch, however its JSON was written, has
// the same hash.
std::string patchHash(const Patch& p);

// The base with the patch over it. The patch must have been checked against the base's size.
class PatchedSource : public ChunkSource {
public:
    PatchedSource(std::shared_ptr<const ChunkSource> base, Patch patch);
    bool stillReadable() const override { return base_->stillReadable(); }
    bool open() const override { return base_->open(); }
    std::string_view inputNode() const override { return base_->inputNode(); }
    std::string_view inputStamp() const override { return base_->inputStamp(); }
    uint64_t size() const override { return size_; }
    bool readAt(uint64_t offset, uint8_t* dst, size_t n) const override;

private:
    // The value's stretches in order: from the base (piece < 0) or a piece's bytes
    struct Stretch {
        uint64_t start = 0; // in the value
        uint64_t length = 0;
        uint64_t base = 0; // in the base (a base stretch)
        long piece = -1;   // the piece whose bytes these are
    };
    std::shared_ptr<const ChunkSource> base_;
    Patch patch_;
    std::vector<Stretch> stretches_;
    uint64_t size_ = 0;
};

} // namespace bineye::bitsmixer

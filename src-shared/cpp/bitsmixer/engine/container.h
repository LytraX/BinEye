#pragma once
// A BitsMixer document's container (bitsmixer-sources.md 5.2, 7.3; docs/en/architecture/
// bitsmixer/DOCUMENT.md): a ZIP file of stored entries, saved by appending.
//
// - The layout: `mimetype` first (stored, no extra field, so the first bytes name the type, as
//   EPUB's do), then the entries, each written once: `sources/<id>/<n>.bin` (an embedded source,
//   masked) and `manifest.json` (the document). Every entry is stored (method 0) and ZIP64,
//   whatever its size, except `mimetype`.
// - A save appends: the new entries, the new manifest, a new central directory and its ZIP64
//   end records. The old manifest and directory stay behind as dead space; the latest directory
//   (the one at the file's end) names the live entries. Outside tools read the file as a ZIP.
// - A torn save (the app killed, a power cut) leaves bytes past the last complete end record.
//   Opening scans backwards for it: the last committed state comes back, and a writable open cuts
//   the torn tail off. The data is flushed before the directory, and the directory before it
//   counts.
// - Compaction writes the live entries into another, empty file; the host renames it over the old
//   one (the engine never names a path).
// - Bounded against a hostile file (7.3): the directory's size and entry count, names (no
//   absolute paths, no `..`, no `\`, no `:`, no control bytes), entries inside the file and not
//   overlapping, ZIP64 sizes against the file's, the manifest's size and depth. Entries are byte
//   ranges, never extracted by name. Each refusal is a ContainerError with its code.
// - Unknown entries are kept: a save lists them again, a compaction copies them.
//
// Thread-safe: reads from any thread while one save or compaction runs at a time.
#include "core/mask.h"
#include "core/platform.h"

#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

namespace bineye::bitsmixer::doc {

inline constexpr const char* kMimetype = "application/x-bineye-bitsmixer";
inline constexpr const char* kMimetypeEntry = "mimetype";
inline constexpr const char* kManifestEntry = "manifest.json";

struct ContainerLimits {
    uint64_t maxDirectory = 64ull << 20; // the central directory's bytes
    uint32_t maxEntries = 100000;
    uint32_t maxNameBytes = 1024;
    uint64_t maxManifest = 16ull << 20;
    int maxManifestDepth = 64;
    int maxCandidates = 16; // end records fully checked by the backward scan
};

// A refusal: `code` names it (DOCUMENT.md, "Errors"), `detail` says where
class ContainerError : public std::runtime_error {
public:
    ContainerError(std::string code, const std::string& detail)
        : std::runtime_error(code + ": " + detail), code_(std::move(code)), detail_(detail) {}
    const std::string& code() const { return code_; }
    const std::string& detail() const { return detail_; }

private:
    std::string code_;
    std::string detail_;
};

// A write that failed just now, on this thread
inline ContainerError writeError(const std::string& detail) {
    return {plat::lastWriteFull() ? "diskFull" : "ioError", detail};
}

struct Entry {
    std::string name;
    uint64_t header = 0; // its local header's offset
    uint64_t data = 0;   // its bytes' offset
    uint64_t size = 0;   // the stored bytes
    uint64_t usize = 0;  // the uncompressed size (= size when stored)
    uint32_t crc = 0;    // of the stored bytes (masked ones: of the masked bytes)
    uint16_t method = 0;
    uint16_t flags = 0;
    uint16_t dosTime = 0, dosDate = 0;
    uint64_t end() const { return data + size; }
    // Readable as data: stored and not encrypted
    bool plain() const { return method == 0 && !(flags & 1); }
};

// Where a new entry's bytes come from: n bytes read by `read(offset, dst, n)` (false: an I/O
// error). `mask` masks them on the way in; `stored` says they are already as stored (a copy from
// another container), so they're written as they are and `storedCrc` is theirs.
struct NewEntry {
    std::string name;
    uint64_t size = 0;
    std::function<bool(uint64_t, uint8_t*, size_t)> read;
    std::optional<MaskKey> mask;
    bool stored = false;
    uint32_t storedCrc = 0;
    uint16_t method = 0, flags = 0; // a copied entry's own (unknown entries keep theirs)
    uint64_t usize = 0;             // a copied entry's uncompressed size
};

struct WrittenEntry {
    std::string name;
    uint64_t size = 0;
    uint32_t crc = 0;
    std::string blake3; // "blake3:<hex>" of the bytes before masking; empty for a copy
};

struct SaveSpec {
    std::string manifest;       // the new manifest.json
    std::vector<NewEntry> add;  // entries to write (a name that exists replaces it)
    std::set<std::string> drop; // existing entries left out of the new directory
    uint32_t dosStamp = 0;      // date << 16 | time; 0: now (the tests fix it)
};

struct SaveResult {
    uint64_t written = 0;  // bytes written by this save
    uint64_t fileSize = 0; // after it
    uint64_t dead = 0;     // bytes no live entry or the directory uses
    std::vector<WrittenEntry> entries;
};

struct OpenInfo {
    uint64_t fileSize = 0;  // as found
    uint64_t committed = 0; // the end of the last complete save
    uint64_t torn = 0;      // bytes past it
    bool truncated = false; // a writable open cut them off
    int candidates = 0;     // end records checked
};

class Container {
public:
    // Opens a container in `file` (owned by `owner`, which the container keeps). A writable open
    // cuts a torn tail off. Throws ContainerError.
    static std::shared_ptr<Container> open(plat::File file, std::shared_ptr<const void> owner,
                                           bool writable, const ContainerLimits& limits = {},
                                           OpenInfo* info = nullptr);
    // A new container in a writable file, emptied: nothing is committed until its first save
    static std::shared_ptr<Container> create(plat::File file, std::shared_ptr<const void> owner,
                                             const ContainerLimits& limits = {});

    bool writable() const { return writable_; }
    // The directory's entries, in file order (mimetype first)
    std::vector<Entry> entries() const;
    std::optional<Entry> find(const std::string& name) const;
    uint64_t fileSize() const;
    uint64_t deadBytes() const;
    bool committed() const;

    // The manifest's text: its size and depth checked before anyone parses it
    std::string readManifest() const;
    // n bytes of an entry's stored form at `offset` (false: outside it, or an I/O error)
    bool readEntry(const std::string& name, uint64_t offset, uint8_t* dst, size_t n) const;

    // Appends a save and commits it (refused on a read-only container)
    SaveResult save(const SaveSpec& spec);
    // Name rules for entries (7.3): empty when fine, else why not
    static std::string nameProblem(const std::string& name, uint32_t maxBytes);
    // The nesting depth of a JSON text, strings skipped (no parsing)
    static int jsonDepth(const std::string& text);

private:
    friend class Compaction;
    class Writer;
    Container(plat::File f, std::shared_ptr<const void> owner, bool writable,
              const ContainerLimits& l);
    void load(OpenInfo* info);
    bool tryEnd(uint64_t pos, uint64_t fileSize, std::vector<Entry>& out, uint64_t& committed,
                uint64_t& dirBytes, std::string& code, std::string& detail);

    plat::File file_;
    std::shared_ptr<const void> owner_;
    bool writable_ = false;
    ContainerLimits limits_;
    mutable std::mutex mu_;  // the directory
    std::mutex saveMu_;      // one save at a time
    std::vector<Entry> dir_; // in file order
    std::map<std::string, size_t> byName_;
    uint64_t committed_ = 0; // the end of the last commit (0: none yet)
    uint64_t dirBytes_ = 0;  // the directory and its end records
};

// Writes a container's live entries (less spec.drop, plus spec.add) and spec.manifest into `dst`,
// an empty writable file. Let go of before its last step, it leaves a file that isn't a container
class Compaction {
public:
    Compaction(std::shared_ptr<const Container> from, plat::File dst,
               std::shared_ptr<const void> owner, const SaveSpec& spec);
    ~Compaction();
    // Writes at most `most` bytes of entries more. The new container, open, once it's whole and
    // committed; null before
    std::shared_ptr<Container> step(uint64_t most, SaveResult* result = nullptr);
    // The entries' bytes written, and all of them
    uint64_t done() const;
    uint64_t total() const;

private:
    std::shared_ptr<Container> out_;
    std::unique_ptr<Container::Writer> writer_;
};

} // namespace bineye::bitsmixer::doc

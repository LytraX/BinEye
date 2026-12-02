#pragma once
// Records changed and built (ENGINE.md, "Trees: built and changed"): Set at path, Delete at path
// and Merge, and the record the Tree node builds. Each writes JSON text, and Parse JSON's
// tokenizer makes the record's items over that text (TextRecord), so a changed or built record is
// a JSON record (format 1) like a parsed one, from the one layout writer there is.
//
// - **What's written:** JSON text, minified where the run writes it. A value the run doesn't change
//   is copied as JSON: from a strict JSON record (no dialect, no comments, its items over their
//   own text) its own bytes as written, shared with the input when they're long (no copy), so a
//   one-member Set on a 100 MB file reads its items once and writes a few bytes; from any other
//   record (YAML, TOML, JSON5, JSONC, a Query's matches, Parse media's record) as Format JSON
//   writes it, minified, with its refusals (nonFinite, complexKey) and their paths.
// - **Steps:** every run here keeps its place between calls, a member or an item a step, so a
//   slice stays short whatever the record's size.
// - **Duplicate names** (spec 9.1): a path names the last member of a name (as JSONPath's name
//   selector finds it). Set replaces what the path finds; Delete removes every member of a name it
//   finds, so a shadowed member never comes back to light; Merge matches B's names against A's
//   last, takes each of B's names once, at its first place, with its last value.
// - XML and HTML aren't JSON's model: the callers refuse them.
#include "format.h"
#include "json_index.h"
#include "record.h"

#include "core/chunk_sink.h"
#include "core/rope.h"

#include <cstdint>
#include <memory>
#include <string>
#include <unordered_set>
#include <vector>

namespace bineye::record {

// The record's items are over their own strict JSON text: an item's bytes are its JSON
bool jsonItself(const Reader& r);

// One item's value as JSON text, in steps: its own bytes when the record is jsonItself (shared
// past a size, copied under it), else as Format JSON writes it, minified. `minify`: a container
// is always written by Format JSON, minified, never as its bytes (which keep the source's white
// space): the Tree node's canonical text. Throws FormatError
class ItemText {
public:
    // `path`: the item's normalized path, for a refusal's words
    ItemText(const Reader& r, const Item& it, std::string path, bool minify = false);
    // About `steps` tokens into `buf` (flushed to `out` first when a write is shared or long);
    // true when it's all written
    bool step(uint64_t steps, std::string& buf, ChunkSink& out);

private:
    const Reader& r_;
    Item it_;
    std::string path_;
    bool minify_;
    std::unique_ptr<FormatRun> run_;
};

// Bytes past which an unchanged value is shared with the input rather than copied: a shared piece
// costs a rope entry, so only long runs are worth one
constexpr uint64_t kShareAt = 64 * 1024;

// Writes a buffer's bytes to the sink and empties it
void flushText(std::string& buf, ChunkSink& out);

// ---- Set at path and Delete at path -----------------------------------------------------------

// A set of item indexes, a bit each: a million matches cost a bit each, and the scan's question
// (does a child of this container hold one?) is a test per child
class ItemBits {
public:
    explicit ItemBits(uint64_t items = 0) : w_((items + 63) / 64, 0) {}
    // An index past the record is no item: refused quietly (a forged query result never is one)
    bool set(uint64_t i) {
        if (i >= w_.size() * 64) return false;
        uint64_t& w = w_[i >> 6];
        uint64_t b = uint64_t{1} << (i & 63);
        bool fresh = !(w & b);
        w |= b;
        return fresh;
    }
    bool test(uint64_t i) const { return i < w_.size() * 64 && (w_[i >> 6] >> (i & 63)) & 1; }
    // Any of [from, to)
    bool any(uint64_t from, uint64_t to) const;

private:
    std::vector<uint64_t> w_;
};

struct EditPlan {
    // Set: the items whose value is replaced, by `value` (its JSON text); in any order, a match
    // twice too
    std::vector<uint64_t> replace;
    Rope value;
    // Delete: the items removed; in an object, every member of a removed member's name
    std::vector<uint64_t> remove;
    // Set's *Create missing*: the objects that get a member `appendName` (`appendKey` its JSON
    // text, quoted) at their end, with `value`
    std::vector<uint64_t> appendTo;
    std::string appendName, appendKey;
};

class EditRun {
public:
    // The reader's record must outlive the run
    EditRun(const Reader& r, EditPlan plan);
    // About `steps` items looked at or written; true once the text is written to `out` (flushed).
    // Throws FormatError
    bool step(uint64_t steps, ChunkSink& out);
    // The values replaced or removed (each once), and the members added
    uint64_t count() const { return matches_ + appends_; }
    // The root is one of the removed items (Delete refuses it)
    bool removesRoot() const { return removed_.test(r_.trailer().root); }

private:
    struct Frame {
        Item it;
        uint64_t index = 0;
        uint64_t k = 0; // the next child
        bool wrote = false;
        std::string path;
        std::unordered_set<std::string> removeNames;
        bool appended = false;
    };
    bool scan(uint64_t& steps);
    // The value written at a match: copied when it's short, shared when it's long
    void putValue(ChunkSink& out);

    const Reader& r_;
    Rope value_;
    std::string small_; // the value's text when it's short
    std::string appendKey_;
    ItemBits replaced_, removed_, appendTo_;
    uint64_t matches_ = 0, appends_ = 0;
    bool json_ = false;
    // The matches and every container that holds one (the scan's result)
    ItemBits marked_;
    bool anyMarked_ = false;
    uint64_t scanAt_ = 0;
    bool scanned_ = false, started_ = false, done_ = false;
    std::vector<Frame> stack_;
    std::unique_ptr<ItemText> copy_;
    std::string buf_;
    uint64_t owed_ = 0; // steps short copies cost, paid from the next budgets
};

// ---- Merge ------------------------------------------------------------------------------------

struct MergeOptions {
    bool concatArrays = false; // arrays: B's items after A's, else B's array replaces A's
    bool refuseClash = false;  // an object or array against another kind: refused, else B's wins
};

// Thrown on a type clash Merge refuses: the path, and A's and B's kinds
struct MergeClash {
    std::string path, a, b;
};

class MergeRun {
public:
    MergeRun(const Reader& a, const Reader& b, MergeOptions options);
    ~MergeRun();
    // About `steps` members or items; true once the text is written to `out`. Throws FormatError,
    // MergeClash
    bool step(uint64_t steps, ChunkSink& out);

private:
    struct Frame;
    void merge(const Item& a, const Item& b, const std::string& path);
    // A value copied as it is: straight into the buffer when it's short JSON, else a run
    void copy(const Reader& r, const Item& it, std::string path);

    const Reader& a_;
    const Reader& b_;
    MergeOptions opt_;
    std::vector<std::unique_ptr<Frame>> stack_;
    std::unique_ptr<ItemText> copy_;
    std::string buf_;
    bool started_ = false;
    uint64_t owed_ = 0; // steps short copies cost, paid from the next budgets
};

// ---- the record over the text -----------------------------------------------------------------

// The text written into `text()`, then the record: the text shared into the output (no copy),
// Parse JSON's items over it, in steps. The text's own budget counts every byte of it, shared
// ones too (a value set at a million places is a million copies in the text)
class TextRecord {
public:
    TextRecord(Store& store, uint64_t budget);
    ChunkSink& text() { return *text_; }
    // The text's bytes so far, shared ones too: LimitError (limitOutput) past the budget
    void checkBudget() const;
    // Once the text is written: the record into `out`, about `bytes` of the text a step; true
    // when it's done. Throws ParseError (limitDepth, limitItems; anything else is the writer's
    // bug)
    bool index(uint64_t bytes, ChunkSink& out, uint32_t maxDepth = kMaxWalkDepth);
    uint64_t textSize() const { return rope_.size(); }

private:
    uint64_t budget_;
    std::unique_ptr<ChunkSink> text_;
    Rope rope_;
    std::unique_ptr<JsonIndexer> indexer_;
};

// ---- YAML's aliases ---------------------------------------------------------------------------

// A record whose items are shared between positions (a YAML alias is its anchor's node) as a JSON
// record where each position is its own value: the text Format JSON writes (an alias as a copy of
// its anchor's value), then its items. A path then names positions, and an edit of an alias
// changes that alias only, as an edit of an anchor changes the anchor only: the written tree's
// model. In steps; throws FormatError (a number JSON can't hold, a complex name)
bool hasAliases(const Reader& r);

class Expansion {
public:
    Expansion(Store& store, const Reader& r, uint64_t budget);
    ~Expansion();
    // About `steps` tokens, then about `steps` bytes of the text a step; true once `record()` is
    // ready
    bool step(uint64_t steps);
    const Rope& record() const { return out_; }

private:
    std::unique_ptr<FormatRun> run_;
    std::unique_ptr<TextRecord> text_;
    std::unique_ptr<ChunkSink> sink_;
    bool written_ = false;
    Rope out_;
};

} // namespace bineye::record

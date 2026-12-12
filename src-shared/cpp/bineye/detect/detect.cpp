#include "detect/catalog.h"

#include "core/rope.h"

#include <algorithm>
#include <array>
#include <cstring>
#include <map>
#include <queue>
#include <stdexcept>
#include <unordered_map>
#include <utility>

namespace bineye::detect::detail {

struct Windows {
    const Source& source;
    Work& work;
    std::vector<uint8_t> head, tail;
    uint64_t tailAt;

    Windows(const Source& s, Work& w, uint32_t headSize, uint32_t tailSize)
        : source(s),
          work(w),
          head(static_cast<size_t>(std::min<uint64_t>(s.size, headSize))),
          tailAt(s.complete ? s.size - std::min<uint64_t>(s.size, tailSize) : s.size) {
        if (tailAt <= head.size() && tailAt < s.size) {
            head.resize(static_cast<size_t>(s.size));
            tailAt = s.size;
        }
        tail.resize(static_cast<size_t>(s.size - tailAt));
        load(0, head);
        load(tailAt, tail);
    }

    void load(uint64_t at, std::vector<uint8_t>& bytes) {
        if (bytes.empty()) return;
        const size_t n = source.read(source.context, at, bytes.size(), bytes.data());
        work.bytesRead += n;
        bytes.resize(n);
    }

    std::span<const uint8_t> at(uint64_t pos) const {
        if (pos < head.size()) return std::span(head).subspan(static_cast<size_t>(pos));
        if (pos >= tailAt && pos - tailAt < tail.size())
            return std::span(tail).subspan(static_cast<size_t>(pos - tailAt));
        return {};
    }
};

Reader::Reader(const Windows& windows, uint32_t budget) : windows_(windows), remaining_(budget) {}
uint64_t Reader::size() const {
    return windows_.source.size;
}

bool Reader::complete() const {
    return windows_.source.complete;
}

bool Reader::read(uint64_t offset, size_t n, void* dst) {
    if (offset > size() || n > size() - offset) return false;
    auto* out = static_cast<uint8_t*>(dst);
    while (n) {
        auto cached = windows_.at(offset);
        size_t count = std::min(n, cached.size());
        if (count) {
            std::memcpy(out, cached.data(), count);
        } else {
            count = n;
            if (offset < windows_.tailAt)
                count = static_cast<size_t>(std::min<uint64_t>(count, windows_.tailAt - offset));
            if (count > remaining_) return false;
            remaining_ -= count;
            const Source& s = windows_.source;
            const size_t got = s.read(s.context, offset, count, out);
            windows_.work.bytesRead += got;
            if (got != count) return false;
        }
        offset += count;
        out += count;
        n -= count;
    }
    return true;
}

namespace {

struct Byte {
    uint8_t value = 0, mask = 0;
    bool matches(uint8_t b) const { return (b & mask) == value; }
};

bool isWindow(Anchor a) {
    return a == Anchor::HeadWindow || a == Anchor::TailWindow;
}

struct Pattern {
    Condition condition;
    std::vector<Byte> bytes;
    size_t indexed = 0;

    explicit Pattern(Condition c) : condition(c) {
        if (c.hex.empty() || c.hex.size() % 2 || c.hex.size() / 2 > kMaxPattern)
            throw std::logic_error("Invalid detection signature length");
        for (size_t i = 0; i < c.hex.size(); i += 2) {
            Byte b;
            for (auto ch : c.hex.substr(i, 2)) {
                b.value <<= 4;
                b.mask <<= 4;
                if (ch == '?') continue;
                auto digit = std::string_view("0123456789ABCDEF").find(ch);
                if (digit == std::string_view::npos)
                    throw std::logic_error("Invalid detection signature digit");
                b.value |= static_cast<uint8_t>(digit);
                b.mask |= 15;
            }
            bytes.push_back(b);
        }
        unsigned branches = 1;
        for (const auto& b : bytes) {
            branches *= b.mask == 0xff ? 1 : b.mask == 0 ? 256 : 16;
            if (branches > 256) break;
            ++indexed;
        }
    }

    bool holds(std::span<const uint8_t> data, Work& work) const {
        if (data.size() < bytes.size()) return false;
        ++work.comparisons;
        for (size_t i = 0; i < bytes.size(); ++i)
            if (!bytes[i].matches(data[i])) return false;
        return true;
    }
};

struct CompiledRule {
    size_t entry;
    std::vector<Pattern> patterns;
};

struct Trigger {
    size_t rule, condition;
};

struct State {
    std::array<uint32_t, 256> next{};
    std::vector<Trigger> hits;
    uint32_t failure = 0;
};

// Aho–Corasick keeps the scan's next step a single byte lookup, even with overlapping patterns.
class Matcher {
public:
    void add(const Pattern& p, Trigger hit) { add(0, std::span(p.bytes).first(p.indexed), hit); }

    void finishAnchored() {
        const auto dead = static_cast<uint32_t>(states_.size());
        states_.emplace_back();
        for (auto& state : states_)
            for (auto& edge : state.next)
                if (edge == 0) edge = dead;
    }

    template <class Found>
    void atOffset(std::span<const uint8_t> bytes, Work& work, Found found) const {
        const size_t n = std::min(bytes.size(), kMaxPattern);
        work.comparisons += n;
        uint32_t state = 0;
        for (uint8_t byte : bytes.first(n)) {
            state = states_[state].next[byte];
            for (const auto& hit : states_[state].hits) found(hit);
        }
    }

    void finish() {
        std::queue<uint32_t> pending;
        for (auto child : states_[0].next)
            if (child) pending.push(child);
        while (!pending.empty()) {
            uint32_t id = pending.front();
            pending.pop();
            auto& node = states_[id];
            const auto& failure = states_[node.failure];
            for (size_t b = 0; b < node.next.size(); ++b) {
                if (uint32_t child = node.next[b]) {
                    auto& to = states_[child];
                    to.failure = failure.next[b];
                    const auto& inherited = states_[to.failure].hits;
                    to.hits.insert(to.hits.end(), inherited.begin(), inherited.end());
                    pending.push(child);
                } else {
                    node.next[b] = failure.next[b];
                }
            }
        }
    }

    template <class Found>
    void scan(std::span<const uint8_t> bytes, uint64_t at, Work& work, Found found) const {
        work.comparisons += bytes.size();
        if (bytes.empty()) return;
        const auto& start = states_.front().next;
        const auto* const first = bytes.data();
        const auto* const end = first + bytes.size();
        const auto* next = first;
        while (next != end) {
            uint32_t state;
            do {
                state = start[*next++];
            } while (state == 0 && next != end);
            while (state) {
                const auto& node = states_[state];
                for (const auto& hit : node.hits)
                    found(hit, at + static_cast<uint64_t>(next - first));
                if (next == end) return;
                state = node.next[*next++];
            }
        }
    }

private:
    void add(uint32_t id, std::span<const Byte> bytes, Trigger hit) {
        if (bytes.empty()) {
            states_[id].hits.push_back(hit);
            return;
        }
        for (unsigned b = 0; b < 256; ++b) {
            if (!bytes.front().matches(static_cast<uint8_t>(b))) continue;
            uint32_t next = states_[id].next[b];
            if (!next) {
                states_[id].next[b] = next = static_cast<uint32_t>(states_.size());
                states_.emplace_back();
            }
            add(next, bytes.subspan(1), hit);
        }
    }

    std::vector<State> states_{1};
};

using OffsetIndex = std::map<uint32_t, Matcher>;
using Occurrences = std::map<size_t, std::map<size_t, std::vector<Range>>>;

class CatalogIndex {
public:
    CatalogIndex(std::span<const Entry>, Profile);
    Result find(const Source&, Work&) const;

private:
    void anchor(const OffsetIndex&, bool fromTail, const Windows&, Occurrences&) const;
    void search(const Windows&, Occurrences&) const;
    bool holds(const Pattern&, Reader&, const Windows&) const;
    bool enabled(const Entry&) const;

    std::span<const Entry> entries_;
    Profile profile_;
    std::unordered_map<std::string_view, size_t> ids_;
    std::vector<CompiledRule> rules_;
    OffsetIndex head_, tail_;
    Matcher matcher_;
    uint32_t headSize_ = 0, tailSize_ = 0, headSearch_ = 0, tailSearch_ = 0;
};

bool CatalogIndex::enabled(const Entry& e) const {
    return profile_ == Profile::General ||
           (profile_ == Profile::Media ? e.mediaOrder : e.archiveOrder) != 0;
}

CatalogIndex::CatalogIndex(std::span<const Entry> entries, Profile profile)
    : entries_(entries), profile_(profile) {
    if (profile == Profile::Media) headSize_ = 4096;
    if (profile == Profile::Archive) headSize_ = 512;
    for (size_t i = 0; i < entries.size(); ++i) {
        const auto& e = entries[i];
        if (e.id.empty() || e.title.empty() || e.source.empty() || e.budget > kMaxConfirmation ||
            !ids_.emplace(e.id, i).second || (!e.parent.empty() && !ids_.contains(e.parent)))
            throw std::logic_error("Invalid detection catalog entry");
        if (!enabled(e)) continue;
        for (const auto& rule : e.rules) {
            if (rule.empty() || rule[0].anchor == Anchor::Indirect)
                throw std::logic_error("Detection rule needs a fixed dispatch condition");
            auto& compiled = rules_.emplace_back(CompiledRule{i, {}});
            const size_t index = rules_.size() - 1;
            for (size_t j = 0; j < rule.size(); ++j) {
                const auto& c = rule[j];
                const auto& p = compiled.patterns.emplace_back(c);
                const uint64_t length = p.bytes.size();
                switch (c.anchor) {
                case Anchor::Head:
                    if (c.offset + length > kMaxHead)
                        throw std::logic_error("Detection head offset exceeds its cap");
                    headSize_ = std::max(headSize_, static_cast<uint32_t>(c.offset + length));
                    break;
                case Anchor::Tail:
                    if (c.offset > kMaxTail || c.offset < length)
                        throw std::logic_error("Invalid detection tail offset");
                    tailSize_ = std::max(tailSize_, c.offset);
                    break;
                case Anchor::HeadWindow:
                    if (c.offset + length > c.end || c.end > kMaxHead)
                        throw std::logic_error("Invalid detection head search window");
                    headSearch_ = std::max(headSearch_, c.end);
                    headSize_ = std::max(headSize_, c.end);
                    break;
                case Anchor::TailWindow:
                    if (c.end + length > c.offset || c.offset > kMaxTail)
                        throw std::logic_error("Invalid detection tail search window");
                    tailSearch_ = std::max(tailSearch_, c.offset);
                    tailSize_ = std::max(tailSize_, c.offset);
                    break;
                case Anchor::Indirect:
                    if (uint64_t{c.offset} + 4 > kMaxHead)
                        throw std::logic_error("Detection pointer offset exceeds its cap");
                    headSize_ = std::max(headSize_, c.offset + 4);
                    break;
                }
                if (isWindow(c.anchor)) matcher_.add(p, {index, j});
            }
            const auto& first = compiled.patterns[0];
            if (isWindow(first.condition.anchor)) continue;
            auto& offsets = first.condition.anchor == Anchor::Head ? head_ : tail_;
            offsets[first.condition.offset].add(first, {index, 0});
        }
    }
    for (auto& [_, group] : head_) group.finishAnchored();
    for (auto& [_, group] : tail_) group.finishAnchored();
    matcher_.finish();
}

void CatalogIndex::anchor(const OffsetIndex& index, bool fromTail, const Windows& w,
                          Occurrences& seen) const {
    if (fromTail && !w.source.complete) return;
    for (const auto& [offset, group] : index) {
        if (offset > w.source.size) continue;
        uint64_t pos = fromTail ? w.source.size - offset : offset;
        auto bytes = w.at(pos);
        group.atOffset(bytes, w.work, [&](Trigger t) {
            const auto& p = rules_[t.rule].patterns[0];
            if (p.indexed != p.bytes.size() && !p.holds(bytes, w.work)) return;
            seen[t.rule][0].push_back({pos, static_cast<uint32_t>(p.bytes.size())});
        });
    }
}

void CatalogIndex::search(const Windows& w, Occurrences& seen) const {
    const uint64_t size = w.source.size;
    const uint64_t headEnd = std::min<uint64_t>(headSearch_, size);
    const uint64_t tailBegin =
        w.source.complete ? size - std::min<uint64_t>(tailSearch_, size) : size;
    const auto scan = [&](uint64_t begin, uint64_t end) {
        auto bytes = w.at(begin);
        matcher_.scan(
            bytes.first(static_cast<size_t>(std::min<uint64_t>(end - begin, bytes.size()))), begin,
            w.work, [&](Trigger t, uint64_t matchEnd) {
                const auto& p = rules_[t.rule].patterns[t.condition];
                const auto c = p.condition;
                const uint64_t start = matchEnd - p.indexed;
                if (p.bytes.size() > size - start) return;
                matchEnd = start + p.bytes.size();
                bool within =
                    c.anchor == Anchor::HeadWindow
                        ? start >= c.offset && matchEnd <= c.end
                        : w.source.complete && size - start <= c.offset && size - matchEnd >= c.end;
                if (within && (p.indexed == p.bytes.size() || p.holds(w.at(start), w.work)))
                    seen[t.rule][t.condition].push_back(
                        {start, static_cast<uint32_t>(p.bytes.size())});
            });
    };
    if (tailBegin < size && headEnd >= tailBegin) {
        scan(0, size);
    } else {
        if (headEnd) scan(0, headEnd);
        if (tailBegin < size) scan(tailBegin, size);
    }
}

bool CatalogIndex::holds(const Pattern& p, Reader& reader, const Windows& w) const {
    uint64_t at = p.condition.offset;
    if (p.condition.anchor == Anchor::Tail) {
        if (!w.source.complete || at > reader.size()) return false;
        at = reader.size() - at;
    }
    if (p.condition.anchor != Anchor::Indirect) return p.holds(w.at(at), w.work);
    uint8_t pointer[4];
    if (!reader.read(at, sizeof pointer, pointer)) return false;
    at = static_cast<uint64_t>(p.condition.end) + pointer[0] + (uint32_t{pointer[1]} << 8) +
         (uint32_t{pointer[2]} << 16) + (uint32_t{pointer[3]} << 24);
    uint8_t data[kMaxPattern];
    return reader.read(at, p.bytes.size(), data) &&
           p.holds(std::span(data, p.bytes.size()), w.work);
}

Result CatalogIndex::find(const Source& src, Work& work) const {
    Windows windows(src, work, headSize_, tailSize_);
    Occurrences seen;
    anchor(head_, false, windows, seen);
    anchor(tail_, true, windows, seen);
    search(windows, seen);

    std::map<size_t, std::vector<size_t>> candidates;
    for (const auto& [r, occurrences] : seen)
        if (occurrences.contains(0)) candidates[rules_[r].entry].push_back(r);

    struct Found {
        Evidence evidence;
        bool confirmed;
        bool refined = false;
        bool child = false;
    };
    std::map<size_t, Found> matched;
    std::map<size_t, Range> refinements;
    for (auto it = candidates.begin(); it != candidates.end(); ++it) {
        const size_t index = it->first;
        const Entry& e = entries_[index];
        auto parent = matched.end();
        if (!e.parent.empty()) {
            parent = matched.find(ids_.at(e.parent));
            if (parent == matched.end() && !e.independentRules) continue;
            if (e.fallback && parent != matched.end() && parent->second.refined) continue;
        }
        Reader reader(windows, e.budget);
        std::vector<Refinement> selected;
        auto accept = [&](Range range) {
            Evidence evidence{range, {}, {}};
            if (e.confirm && !refinements.contains(index)) {
                selected.clear();
                ++work.confirmations;
                Verdict v = e.confirm(reader, evidence, profile_, selected);
                if (v == Verdict::Reject ||
                    (v == Verdict::ReaderOnly && profile_ == Profile::General))
                    return false;
            }
            matched.emplace(
                index, Found{evidence, e.confirm != nullptr || refinements.contains(index), false,
                             parent != matched.end()});
            if (parent != matched.end()) parent->second.refined = true;
            for (const auto& f : selected) {
                auto child = ids_.find(f.id);
                if (child == ids_.end() || entries_[child->second].parent != e.id)
                    throw std::logic_error("Invalid detection refinement");
                if (enabled(entries_[child->second])) {
                    refinements.emplace(child->second, f.range.length ? f.range : evidence.range);
                    candidates.try_emplace(child->second);
                }
            }
            return true;
        };
        if (auto f = refinements.find(index); f != refinements.end() && accept(f->second)) continue;
        for (size_t r : it->second) {
            const auto& patterns = rules_[r].patterns;
            const auto& occurrences = seen.at(r);
            bool all = true;
            for (size_t j = 1; j < patterns.size() && all; ++j)
                all = isWindow(patterns[j].condition.anchor) ? occurrences.contains(j)
                                                             : holds(patterns[j], reader, windows);
            if (!all) continue;
            const auto& ranges = occurrences.at(0);
            if (patterns[0].condition.anchor == Anchor::TailWindow) {
                if (std::any_of(ranges.rbegin(), ranges.rend(), accept)) break;
            } else if (std::any_of(ranges.begin(), ranges.end(), accept)) {
                break;
            }
        }
    }

    std::vector<size_t> order;
    for (const auto& [i, f] : matched)
        if (!f.refined) order.push_back(i);
    std::stable_sort(order.begin(), order.end(), [&](size_t a, size_t b) {
        const auto& x = entries_[a];
        const auto& y = entries_[b];
        if (profile_ == Profile::Media) return x.mediaOrder < y.mediaOrder;
        if (profile_ == Profile::Archive) return x.archiveOrder < y.archiveOrder;
        return x.strength > y.strength;
    });
    Result result{src.complete, {}};
    for (size_t i : order) {
        const auto& e = entries_[i];
        const auto& f = matched.at(i);
        if (profile_ == Profile::General && e.strength == Strength::Weak) {
            bool covered = std::ranges::any_of(order, [&](size_t other) {
                const auto& range = matched.at(other).evidence.range;
                return entries_[other].strength == Strength::Definitive &&
                       range.offset <= f.evidence.range.offset &&
                       range.length >= f.evidence.range.length &&
                       f.evidence.range.offset - range.offset <=
                           range.length - f.evidence.range.length;
            });
            if (covered) continue;
        }
        Match m{std::string(e.id),
                std::string(e.title),
                e.family,
                e.strength,
                f.confirmed ? Confirmation::Passed : Confirmation::Unchecked,
                {},
                f.evidence.range.offset,
                f.evidence.range.length,
                std::string(f.evidence.byteOrder),
                std::string(f.evidence.objectType)};
        for (auto parent = f.child ? e.parent : std::string_view{}; !parent.empty();
             parent = entries_[ids_.at(parent)].parent)
            m.chain.emplace_back(parent);
        std::reverse(m.chain.begin(), m.chain.end());
        result.matches.push_back(std::move(m));
    }
    return result;
}

} // namespace

Source ropeSource(const Rope& r, bool complete) {
    return {r.size(), &r,
            [](const void* context, uint64_t offset, size_t n, uint8_t* p) {
                return static_cast<const Rope*>(context)->read(offset, n, p);
            },
            complete};
}

Result detect(const Source& src, Profile profile, Work* out) {
    Work work;
    const CatalogIndex* index;
    switch (profile) {
    case Profile::Media: {
        static const CatalogIndex media(catalog(), Profile::Media);
        index = &media;
        break;
    }
    case Profile::Archive: {
        static const CatalogIndex archive(catalog(), Profile::Archive);
        index = &archive;
        break;
    }
    default: {
        static const CatalogIndex general(catalog(), Profile::General);
        index = &general;
        break;
    }
    }
    auto result = index->find(src, work);
    if (out) *out = work;
    return result;
}

Result detectWith(std::span<const Entry> entries, const Source& src, Work* out) {
    Work work;
    auto result = CatalogIndex(entries, Profile::General).find(src, work);
    if (out) *out = work;
    return result;
}

} // namespace bineye::detect::detail

namespace bineye::detect {

Result detect(const Source& s, Work* work) {
    return detail::detect(s, detail::Profile::General, work);
}
Result detect(const Rope& r, bool complete, Work* work) {
    return detect(detail::ropeSource(r, complete), work);
}

std::vector<std::string> formatIds() {
    std::vector<std::string> result;
    for (const auto& e : detail::catalog()) result.emplace_back(e.id);
    return result;
}

const char* word(Strength v) {
    switch (v) {
    case Strength::Weak:
        return "weak";
    case Strength::Strong:
        return "strong";
    case Strength::Definitive:
        return "definitive";
    }
    return "";
}

const char* word(Confirmation v) {
    return v == Confirmation::Passed ? "passed" : "unchecked";
}

const char* word(Family v) {
    switch (v) {
    case Family::Image:
        return "image";
    case Family::Audio:
        return "audio";
    case Family::Video:
        return "video";
    case Family::Archive:
        return "archive";
    case Family::Compressed:
        return "compressed";
    case Family::Executable:
        return "executable";
    case Family::Document:
        return "document";
    case Family::Database:
        return "database";
    case Family::Disk:
        return "disk";
    case Family::Font:
        return "font";
    case Family::Key:
        return "key";
    case Family::Certificate:
        return "certificate";
    }
    return "";
}

} // namespace bineye::detect

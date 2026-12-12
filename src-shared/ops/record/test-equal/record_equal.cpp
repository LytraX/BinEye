// Equal records (internal: the Check monitor's = and ≠ on two records): whether two records hold
// the same value, whatever their formats or spellings (ENGINE.md, "Equal records").
//
// - A record's members by their names, in any order (JSON's objects are unordered); a name written
//   twice counts by its last value, as a name selector finds it.
// - A list's items in order; text by its characters (escapes and quotes read); numbers by value,
//   as Compare's "=" (core/numeric.h: an integer and a float exactly, 1 = 1.0, YAML's 0x1F = 31); a
//   number no number value holds (.inf, .nan, past 1024 bits) by its spelling; true, false and
//   null as themselves.
// - XML and HTML trees: item by item in order, each one's kind, name and text.
//
// The pairs to compare are kept on a stack, not recursed into, so a deep tree is no deeper a call
// chain; a step compares about the slice's bytes / 32 pairs, and the first pair that differs ends
// the run. Vectors: scripts/bitsmixer/check-oracle.py (Python's == on the json module's values).
#include "bm_ops_gen.h"
#include "core/numeric.h"
#include "engine/op.h"
#include "record/record.h"

#include <memory>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::record_test_equal;

// The bytes a pair counts as, of a step's budget
constexpr uint64_t kBytesPerPair = 32;

bool isJsonKind(record::Kind k) {
    return k == record::Kind::Null || k == record::Kind::True || k == record::Kind::False ||
           k == record::Kind::Number || k == record::Kind::String || k == record::Kind::Array ||
           k == record::Kind::Object;
}

// A number's value, or false when no number value holds it (its spelling decides then)
bool numberOf(const record::Reader& r, const record::Item& it, numeric::Num& out) {
    const std::string text = r.numberText(it);
    if (text.empty()) return false;
    record::NumberResult v = record::numberValue(text);
    if (!v.why.empty()) return false;
    unsigned kind = 0;
    return numeric::read(v.value.data(), v.value.size(), out, kind)[0] == '\0';
}

class RecordEqual : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!a_) {
            a_ = std::make_unique<record::Reader>(ctx.input(spec::inputs::a).rope());
            if (!a_->valid()) throw InputError(spec::errors::notRecord, {{"name", "a"}});
            b_ = std::make_unique<record::Reader>(ctx.input(spec::inputs::b).rope());
            if (!b_->valid()) throw InputError(spec::errors::notRecord, {{"name", "b"}});
            pairs_.emplace_back(a_->root(), b_->root());
        }
        for (uint64_t spent = 0; !pairs_.empty(); spent += kBytesPerPair) {
            if (spent >= bytes) return false;
            if ((++visits_ & 4095) == 0) ctx.checkCancel();
            const auto [x, y] = pairs_.back();
            pairs_.pop_back();
            if (!same(x, y)) {
                pairs_.clear();
                ctx.out(spec::outputs::out).put(0);
                return true;
            }
        }
        ctx.out(spec::outputs::out).put(1);
        return true;
    }

private:
    // The two items alike by themselves; their children are pushed to compare next
    bool same(const record::Item& x, const record::Item& y) {
        if (x.kind != y.kind) return false;
        switch (x.kind) {
        case record::Kind::Null:
        case record::Kind::True:
        case record::Kind::False:
            return true;
        case record::Kind::Number: {
            numeric::Num nx, ny;
            const bool vx = numberOf(*a_, x, nx), vy = numberOf(*b_, y, ny);
            if (vx && vy) return numeric::compare(nx, ny) == numeric::Order::Equal;
            if (vx || vy) return false;
            return a_->raw(x) == b_->raw(y);
        }
        case record::Kind::String:
            return a_->text(x) == b_->text(y);
        case record::Kind::Array:
            if (x.count != y.count) return false;
            for (uint64_t k = 0; k < x.count; ++k)
                pairs_.emplace_back(a_->child(x, k), b_->child(y, k));
            return true;
        case record::Kind::Object:
            return sameMembers(x, y);
        default:
            break;
        }
        // XML and HTML: in order, each item's name and text
        if (isJsonKind(y.kind) || x.count != y.count) return false;
        if (x.hasKey() != y.hasKey() || (x.hasKey() && a_->key(x) != b_->key(y))) return false;
        if (a_->text(x) != b_->text(y)) return false;
        for (uint64_t k = 0; k < x.count; ++k)
            pairs_.emplace_back(a_->child(x, k), b_->child(y, k));
        return true;
    }

    // The members by name (a name twice: its last value, the earlier ones shadowed)
    bool sameMembers(const record::Item& x, const record::Item& y) {
        names_.clear();
        uint64_t shown = 0;
        for (uint64_t k = 0; k < y.count; ++k) {
            record::Item m = b_->child(y, k);
            if (m.flags & record::kDupShadowed) continue;
            names_[b_->key(m)] = m;
            ++shown;
        }
        uint64_t seen = 0;
        for (uint64_t k = 0; k < x.count; ++k) {
            record::Item m = a_->child(x, k);
            if (m.flags & record::kDupShadowed) continue;
            auto found = names_.find(a_->key(m));
            if (found == names_.end()) return false;
            pairs_.emplace_back(m, found->second);
            ++seen;
        }
        return seen == shown;
    }

    std::unique_ptr<record::Reader> a_, b_;
    std::vector<std::pair<record::Item, record::Item>> pairs_;
    std::unordered_map<std::string, record::Item> names_;
    uint64_t visits_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(record_test_equal, RecordEqual)

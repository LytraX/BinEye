// The Tree node's engine side (internal; ENGINE.md, "Trees: built and changed"): a tree laid out
// in rows, each name and value typed in or wired from a slot, as a record.
//
// - The record is a JSON record (format 1) over the tree's own canonical JSON text, minified:
//   this op writes the text, and Parse JSON's tokenizer makes the items over it (record/edit.h's
//   TextRecord), so every reader of records reads it unchanged and there is one layout writer.
// - The rows come as the `template` parameter (canonical JSON, `treeVersion` 1): each row's kind
//   (object, array, text, number, bool, null, input), its name or the slot that gives it, its
//   literal or the slot that gives its value, the slots of a text with slots, the bytes rule, the
//   missing value and name rules, and an array's *one item per list item*.
// - A slot is the variadic input `slot` (slot1 .. slot256), absent when nothing is wired or its
//   source failed (absentWhenFailed), so the missing rule can act.
// - Errors name the row by its path (`$.users[*].name`): a member by its name, an array's row by
//   its place, a per-item array's template as `[*]`, and a wired member by its place as `[#1]`.
// - A run in steps: the rows a row at a time, a long wired value 64 KiB at a time, then the
//   items, so a slice stays short whatever the tree holds.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"
#include "engine/tree_value.h"
#include "core/floats.h"
#include "record/convert.h"
#include "record/edit.h"
#include "record/format.h"
#include "record/json_value.h"
#include "record/jsonpath.h"
#include "record/parse_error.h"
#include "record/record.h"
#include "record/text_slots.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <system_error>
#include <map>
#include <stdexcept>
#include <memory>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::parse_record_build;

constexpr size_t kMaxRows = 256;
// The template's text, checked before it's read: 256 rows with long literals fit in far less
constexpr size_t kMaxTemplateBytes = 1u << 20;
// The values read in it (rows, their fields, the slots' maps), counted as it's read
constexpr uint64_t kMaxTemplateValues = 65536;
constexpr uint32_t kMaxRowDepth = 64;
constexpr size_t kMaxSlots = 256;
constexpr uint64_t kNone = UINT64_MAX;
// A wired value shorter than this is written straight into the text; a longer one is written
// once into a value of its own and shared wherever it goes
constexpr uint64_t kSmall = 4096;

enum class RowKind : uint8_t { Object, Array, Text, Number, Bool, Null, Input };
enum class Missing : uint8_t { Fail, Null, Omit };

struct Row {
    RowKind kind = RowKind::Object;
    std::string path;
    bool named = false;
    std::string name;
    int nameSlot = -1;
    std::string literal; // a number's text; a text without slots
    bool boolValue = false;
    bool hasSlots = false;
    record::TextSlots slots;
    std::vector<int> slotIndex; // per slots.names
    int slot = -1;              // an input row's
    tree::BytesRule bytes = tree::BytesRule::Base64;
    Missing missing = Missing::Fail;
    std::optional<Missing> nameMissing;
    bool perItem = false;
    std::vector<Row> children;
};

[[noreturn]] void bad(const std::string& reason) {
    throw InputError(spec::errors::treeTemplate, {{"reason", reason}});
}

// A typed number that reads as an infinity in binary64 (1e999, a 400-digit integer): JSON's
// readers would read it so, as a wired one is refused for it. Its digits within the range stay
// exact text; an underflow (1e-999) is a zero, finite
bool infiniteAsDouble(std::string_view t) {
    double d = 0;
    auto r = floats::parse(t.data(), t.data() + t.size(), d);
    if (r.ec == std::errc()) return !std::isfinite(d);
    if (r.ec != std::errc::result_out_of_range) return false;
    // Out of range either way: an infinity when the first significant digit is at 10^0 or above
    size_t i = t[0] == '-' ? 1 : 0;
    int64_t power = 0;
    bool significant = false;
    size_t e = t.find_first_of("eE");
    std::string_view mantissa =
        t.substr(i, e == std::string_view::npos ? std::string_view::npos : e - i);
    size_t dot = mantissa.find('.');
    std::string_view whole = mantissa.substr(0, dot);
    for (size_t k = 0; k < whole.size() && !significant; ++k) {
        if (whole[k] != '0') {
            significant = true;
            power = static_cast<int64_t>(whole.size() - k) - 1;
        }
    }
    if (!significant && dot != std::string_view::npos) {
        std::string_view frac = mantissa.substr(dot + 1);
        for (size_t k = 0; k < frac.size() && !significant; ++k) {
            if (frac[k] != '0') {
                significant = true;
                power = -static_cast<int64_t>(k) - 1;
            }
        }
    }
    if (!significant) return false;
    if (e != std::string_view::npos) {
        std::string_view ex = t.substr(e + 1);
        bool neg = !ex.empty() && ex[0] == '-';
        if (!ex.empty() && (ex[0] == '-' || ex[0] == '+')) ex.remove_prefix(1);
        int64_t x = 0;
        for (char c : ex) x = std::min<int64_t>(x * 10 + (c - '0'), int64_t{1} << 40);
        power += neg ? -x : x;
    }
    return power >= 0;
}

// A member's path step: `.name` when the name is an identifier, `['…']` when it isn't
std::string memberStep(const std::string& name) {
    bool ident = record::slotName(name);
    return ident ? "." + name : record::normalizedName(name);
}

class Template {
public:
    Row root;
    size_t rows = 0;
    std::vector<bool> used = std::vector<bool>(kMaxSlots, false);

    explicit Template(const std::string& text) {
        if (text.size() > kMaxTemplateBytes)
            throw LimitError(spec::errors::treeTemplateSize,
                             {{"limit", byteCount(kMaxTemplateBytes)}});
        // The rows counted as they're read (the root, then every object an array holds: each
        // `children`' rows), so a forged template stops at the 257th, before it's all in memory
        record::JsonValueLimits lim;
        lim.maxDepth = 1024;
        lim.maxValues = kMaxTemplateValues;
        lim.onArrayObject = [](void* rows) {
            if (++*static_cast<size_t*>(rows) > kMaxRows)
                throw LimitError(spec::errors::treeRows, {{"limit", std::to_string(kMaxRows)}});
        };
        size_t parsedRows = 1;
        lim.arg = &parsedRows;
        record::JsonValue v;
        try {
            v = record::parseJsonValue(text, lim);
        } catch (const record::JsonValueError& e) {
            bad(e.reason + " at byte " + std::to_string(e.offset));
        }
        if (!v.isObject()) bad("not an object");
        const record::JsonValue* version = v.find("treeVersion");
        if (!version || !version->isNumber()) bad("no treeVersion");
        if (version->text != "1")
            throw InputError(spec::errors::treeVersion, {{"version", version->text}});
        const record::JsonValue* r = v.find("root");
        if (!r) bad("no root");
        for (const auto& [k, _] : v.members) {
            if (k != "treeVersion" && k != "root") bad("an unknown field " + k);
        }
        root = row(*r, "$", 1, false);
        if (root.kind != RowKind::Object && root.kind != RowKind::Array)
            bad("the root is an object or an array");
        if (root.named || root.nameSlot >= 0) bad("the root has no name");
    }

private:
    static int slotOf(const record::JsonValue& v, const std::string& what) {
        if (!v.isNumber() || v.text.empty() || v.text.size() > 3 ||
            v.text.find_first_not_of("0123456789") != std::string::npos)
            bad(what + " is a slot's index, 0 to 255");
        int k = std::stoi(v.text);
        if (k < 0 || k >= static_cast<int>(kMaxSlots)) bad(what + " is a slot's index, 0 to 255");
        return k;
    }

    Row row(const record::JsonValue& v, std::string path, uint32_t depth, bool inObject) {
        if (++rows > kMaxRows)
            throw LimitError(spec::errors::treeRows, {{"limit", std::to_string(kMaxRows)}});
        if (depth > kMaxRowDepth)
            throw LimitError(spec::errors::treeDepth,
                             {{"row", path}, {"limit", std::to_string(kMaxRowDepth)}});
        if (!v.isObject()) bad("a row isn't an object");
        Row out;
        out.path = std::move(path);
        const record::JsonValue* kind = v.find("kind");
        if (!kind || !kind->isString()) bad("a row has no kind");
        static const std::map<std::string, RowKind> kinds = {
            {"object", RowKind::Object}, {"array", RowKind::Array}, {"text", RowKind::Text},
            {"number", RowKind::Number}, {"bool", RowKind::Bool},   {"null", RowKind::Null},
            {"input", RowKind::Input}};
        auto kd = kinds.find(kind->text);
        if (kd == kinds.end()) bad("an unknown kind " + kind->text);
        out.kind = kd->second;
        const record::JsonValue* children = nullptr;
        const record::JsonValue* value = nullptr;
        const record::JsonValue* slots = nullptr;
        for (const auto& [k, f] : v.members) {
            if (k == "kind") {
            } else if (k == "name") {
                if (!f.isString()) bad("a name is a string");
                out.named = true;
                out.name = f.text;
            } else if (k == "nameSlot") {
                out.nameSlot = slotOf(f, "nameSlot");
                used[static_cast<size_t>(out.nameSlot)] = true;
            } else if (k == "value") {
                value = &f;
            } else if (k == "slots") {
                slots = &f;
            } else if (k == "slot") {
                out.slot = slotOf(f, "slot");
                used[static_cast<size_t>(out.slot)] = true;
            } else if (k == "bytes") {
                if (f.text == "base64" && f.isString())
                    out.bytes = tree::BytesRule::Base64;
                else if (f.text == "hex" && f.isString())
                    out.bytes = tree::BytesRule::Hex;
                else if (f.text == "text" && f.isString())
                    out.bytes = tree::BytesRule::Text;
                else
                    bad("bytes is base64, hex or text");
            } else if (k == "missing") {
                if (f.text == "fail" && f.isString())
                    out.missing = Missing::Fail;
                else if (f.text == "null" && f.isString())
                    out.missing = Missing::Null;
                else if (f.text == "omit" && f.isString())
                    out.missing = Missing::Omit;
                else
                    bad("missing is fail, null or omit");
            } else if (k == "nameMissing") {
                if (f.isString() && f.text == "fail")
                    out.nameMissing = Missing::Fail;
                else if (f.isString() && f.text == "omit")
                    out.nameMissing = Missing::Omit;
                else
                    bad("nameMissing is fail or omit");
            } else if (k == "perItem") {
                if (!f.isBool()) bad("perItem is true or false");
                out.perItem = f.type == record::JsonValue::Type::True;
            } else if (k == "children") {
                if (!f.isArray()) bad("children is an array");
                children = &f;
            } else {
                bad("an unknown field " + k);
            }
        }
        if (inObject && out.named == (out.nameSlot >= 0)) bad("a member has a name or a name slot");
        if (!inObject && (out.named || out.nameSlot >= 0)) bad("an array's item has no name");
        if (out.nameMissing && out.nameSlot < 0) bad("nameMissing needs a name slot");
        bool container = out.kind == RowKind::Object || out.kind == RowKind::Array;
        if (children && !container) bad("only an object or an array has children");
        if (out.perItem && out.kind != RowKind::Array)
            bad("only an array is one item per list item");
        if ((out.kind == RowKind::Input) != (out.slot >= 0)) bad("an input row has a slot");
        if (slots && out.kind != RowKind::Text) bad("only a text has slots");
        switch (out.kind) {
        case RowKind::Text: {
            if (!value || !value->isString()) bad("a text's value is a string");
            record::TextSlots t;
            try {
                t = record::parseTextSlots(value->text);
            } catch (const record::SlotError& e) {
                ErrorId id =
                    e.name == "slotUnclosed" ? spec::errors::slotUnclosed : spec::errors::slotName;
                throw InputError(
                    id,
                    {{"row", out.path},
                     {"position", std::to_string(jsonpath::charPosition(value->text, e.offset))}});
            }
            if (t.names.empty()) {
                if (slots && !slots->members.empty()) bad("a text's slots aren't in its text");
                out.literal = record::substituteSlots(t, {});
                break;
            }
            if (!slots || !slots->isObject()) bad("a text's slots need their indexes");
            out.hasSlots = true;
            for (const auto& n : t.names) {
                const record::JsonValue* k = slots->find(n);
                if (!k) bad("the slot " + n + " has no index");
                int idx = slotOf(*k, "a text's slot");
                used[static_cast<size_t>(idx)] = true;
                out.slotIndex.push_back(idx);
            }
            if (slots->members.size() != t.names.size()) bad("a text names slots it hasn't");
            out.slots = std::move(t);
            break;
        }
        case RowKind::Number:
            if (!value || !value->isString()) bad("a number's value is its text");
            if (!record::convert::isJsonNumber(value->text))
                throw InputError(spec::errors::treeNumber,
                                 {{"row", out.path}, {"text", value->text.substr(0, 40)}});
            if (infiniteAsDouble(value->text))
                throw InputError(spec::errors::treeNonFinite, {{"row", out.path}});
            out.literal = value->text;
            break;
        case RowKind::Bool:
            if (!value || !value->isBool()) bad("a bool's value is true or false");
            out.boolValue = value->type == record::JsonValue::Type::True;
            break;
        default:
            if (value) bad("only a text, a number or a bool has a value");
        }
        if (container && children) {
            if (out.perItem && children->items.size() != 1)
                bad("one item per list item has one row");
            bool object = out.kind == RowKind::Object;
            // Typed names are unique in their object whatever the rows' missing rules (spec 9.1):
            // refused as the rows are read, both rows named. Wired names are checked as written
            std::map<std::string, std::string> typed;
            for (size_t i = 0; i < children->items.size(); ++i) {
                const record::JsonValue& c = children->items[i];
                std::string step;
                if (out.perItem) {
                    step = "[*]";
                } else if (object) {
                    const record::JsonValue* n = c.isObject() ? c.find("name") : nullptr;
                    step = n && n->isString() ? memberStep(n->text)
                                              : "[#" + std::to_string(i + 1) + "]";
                } else {
                    step = "[" + std::to_string(i) + "]";
                }
                out.children.push_back(row(c, out.path + step, depth + 1, object));
                const Row& made = out.children.back();
                if (object && made.named) {
                    auto [it, fresh] = typed.emplace(made.name, made.path);
                    if (!fresh)
                        throw InputError(spec::errors::treeNameTwice,
                                         {{"row", made.path},
                                          {"name", made.name},
                                          {"rows", it->second + ", " + made.path}});
                }
            }
        } else if (out.perItem) {
            bad("one item per list item has one row");
        }
        return out;
    }
};

// Every slot a per-item array's items read: its template's, not an inner per-item array's
void pairSlots(const Row& r, std::vector<std::pair<int, const Row*>>& out) {
    if (r.nameSlot >= 0) out.push_back({r.nameSlot, &r});
    if (r.slot >= 0) out.push_back({r.slot, &r});
    for (int s : r.slotIndex) out.push_back({s, &r});
    for (const Row& c : r.children) {
        if (!c.perItem) {
            pairSlots(c, out);
        } else {
            if (c.nameSlot >= 0) out.push_back({c.nameSlot, &c});
        }
    }
}

class Build : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx.checkCancel();
        if (!tpl_) start(ctx);
        if (!written_) {
            // About a row, or 64 KiB of a long value, per 64 KiB of the slice's budget
            uint64_t steps = bytes == UINT64_MAX ? UINT64_MAX : std::max<uint64_t>(bytes >> 12, 16);
            while (steps) {
                ctx.checkCancel();
                uint64_t take = std::min<uint64_t>(steps, 4096);
                if (write(ctx, take)) {
                    written_ = true;
                    break;
                }
                text_->checkBudget();
                steps -= take;
            }
            if (!written_) return false;
            record::flushText(buf_, text_->text());
        }
        try {
            uint64_t budget = bytes;
            while (budget) {
                ctx.checkCancel();
                uint64_t take = std::min<uint64_t>(budget, 1u << 20);
                if (text_->index(take, ctx.out(spec::outputs::out))) return true;
                budget -= take;
            }
            return false;
        } catch (const record::ParseError& e) {
            if (e.name == "limitDepth")
                throw LimitError(spec::errors::tooDeep,
                                 {{"limit", std::to_string(record::kMaxWalkDepth)}});
            if (e.name == "limitItems")
                throw LimitError(spec::errors::tooManyValues,
                                 {{"limit", std::to_string(uint64_t{1} << 31)}});
            throw std::logic_error("the tree's text isn't JSON: " + e.name);
        }
    }

private:
    struct Slot {
        bool present = false;
        ValueType type = ValueType::Bytes;
        Rope value;
        std::unique_ptr<list::Reader> items; // a list's
    };

    struct Frame {
        const Row* row = nullptr;
        size_t child = 0;
        uint64_t item = 0, count = 0;
        bool wrote = false;
        std::unordered_map<std::string, std::string> names; // a name, the row that made it
        std::vector<std::pair<int, uint64_t>> saved;        // the slots' items before
    };

    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        tpl_ = std::make_unique<Template>(p.template_);
        for (size_t i = 0; i < kMaxSlots; ++i) {
            Slot& s = slots_[i];
            if (!tpl_->used[i]) continue;
            const Value& v = ctx.input(spec::inputs::slot1 + i);
            s.present = v.present();
            if (!s.present) continue;
            s.type = ctx.inputType(spec::inputs::slot1 + i);
            s.value = v.rope();
            if (s.type == ValueType::List) s.items = std::make_unique<list::Reader>(s.value);
        }
        store_ = &ctx.store();
        text_ = std::make_unique<record::TextRecord>(ctx.store(), ctx.limits.outputBudget);
        elem_.assign(kMaxSlots, kNone);
    }

    [[noreturn]] void refuse(const Row& r, const tree::Refusal& e,
                             const std::string& slotName = "") {
        std::vector<ErrorValue> values{{"row", r.path}};
        for (auto& [k, v] : e.values) values.push_back({k, v});
        if (e.name == "treeSlotType") {
            values.push_back({"slot", slotName});
            throw InputError(spec::errors::treeSlotType, std::move(values));
        }
        if (e.name == "treeNotUtf8") throw InputError(spec::errors::treeNotUtf8, std::move(values));
        if (e.name == "treeNonFinite")
            throw InputError(spec::errors::treeNonFinite, std::move(values));
        if (e.name == "nonFinite") throw InputError(spec::errors::nonFinite, std::move(values));
        if (e.name == "complexKey") throw InputError(spec::errors::complexKey, std::move(values));
        if (e.name == "notRecord") throw InputError(spec::errors::notRecord, {{"row", r.path}});
        if (e.name == "treeDepth")
            throw LimitError(spec::errors::tooDeep,
                             {{"limit", std::to_string(record::kMaxWalkDepth)}});
        throw std::logic_error("a value's refusal without words: " + e.name);
    }

    // A slot's value here: a paired list's item, or the slot's own value
    struct At {
        bool present = false;
        ValueType type = ValueType::Bytes;
        Rope value;
        bool item = false; // a list's item
    };
    At at(int k) const {
        const Slot& s = slots_[static_cast<size_t>(k)];
        At a;
        a.present = s.present;
        if (!s.present) return a;
        uint64_t e = elem_[static_cast<size_t>(k)];
        if (e != kNone && s.items) {
            a.type = s.items->itemType();
            a.value = s.items->itemRope(e);
            a.item = true;
            return a;
        }
        a.type = s.type;
        a.value = s.value;
        return a;
    }

    // A per-item array's frame: its lists paired by position (the lifting rule)
    void pushPerItem(const Row& r) {
        Frame f;
        f.row = &r;
        std::vector<std::pair<int, const Row*>> refs;
        pairSlots(r.children[0], refs);
        const Row* first = nullptr;
        uint64_t count = kNone;
        std::vector<int> paired;
        for (auto& [k, row] : refs) {
            const Slot& s = slots_[static_cast<size_t>(k)];
            if (!s.present || !s.items) continue;
            // A list already paired by an outer array is that array's item here
            if (elem_[static_cast<size_t>(k)] != kNone) continue;
            if (count == kNone) {
                count = s.items->count();
                first = row;
            } else if (s.items->count() != count) {
                throw InputError(spec::errors::listLengths,
                                 {{"a", first->path},
                                  {"aCount", std::to_string(count)},
                                  {"b", row->path},
                                  {"bCount", std::to_string(s.items->count())}});
            }
            if (std::find(paired.begin(), paired.end(), k) == paired.end()) paired.push_back(k);
        }
        // No list: one item, its single values
        f.count = count == kNone ? 1 : count;
        for (int k : paired) f.saved.push_back({k, elem_[static_cast<size_t>(k)]});
        stack_.push_back(std::move(f));
    }

    // Writes a value already JSON: short ones into the buffer, long ones shared
    void emit(const Rope& r) {
        if (r.size() < kSmall) {
            std::string s(static_cast<size_t>(r.size()), '\0');
            if (!s.empty()) r.read(0, s.size(), reinterpret_cast<uint8_t*>(s.data()));
            buf_ += s;
            return;
        }
        record::flushText(buf_, text_->text());
        text_->text().appendShared(r);
    }

    // A row's value, its name written: a container opened, a value written or a render begun
    void value(const Row& r) {
        switch (r.kind) {
        case RowKind::Object:
        case RowKind::Array:
            buf_ += r.kind == RowKind::Object ? '{' : '[';
            if (r.perItem) {
                pushPerItem(r);
            } else {
                Frame f;
                f.row = &r;
                stack_.push_back(std::move(f));
            }
            return;
        case RowKind::Text:
            if (!r.hasSlots) {
                buf_ += record::jsonQuoted(r.literal);
                return;
            }
            {
                std::vector<std::string> values;
                for (size_t i = 0; i < r.slotIndex.size(); ++i) {
                    At a = at(r.slotIndex[i]);
                    if (a.type == ValueType::Record || a.type == ValueType::List)
                        refuse(r, {"treeSlotType", {{"type", tree::typeWord(a.type, a.value)}}},
                               r.slots.names[i]);
                    try {
                        values.push_back(tree::scalarText(a.value, a.type, r.bytes));
                    } catch (const tree::Refusal& e) {
                        refuse(r, e, r.slots.names[i]);
                    }
                }
                buf_ += record::jsonQuoted(record::substituteSlots(r.slots, values));
            }
            return;
        case RowKind::Number:
            buf_ += r.literal;
            return;
        case RowKind::Bool:
            buf_ += r.boolValue ? "true" : "false";
            return;
        case RowKind::Null:
            buf_ += "null";
            return;
        case RowKind::Input: {
            At a = at(r.slot);
            try {
                bool scalar = a.type != ValueType::Record && a.type != ValueType::List;
                if (a.item || (scalar && a.value.size() < kSmall)) {
                    buf_ += tree::scalarJson(a.value, a.type, r.bytes);
                    return;
                }
            } catch (const tree::Refusal& e) {
                refuse(r, e);
            }
            // Written once into a value of its own, then shared wherever the slot goes
            auto key = std::make_pair(r.slot, static_cast<int>(r.bytes));
            if (auto it = rendered_.find(key); it != rendered_.end()) {
                emit(it->second);
                return;
            }
            render_ = std::make_unique<tree::ValueJson>(a.value, a.type, r.bytes, true);
            renderSink_ = std::make_unique<ChunkSink>(*store_, UINT64_MAX);
            renderKey_ = key;
            renderRow_ = &r;
            return;
        }
        }
    }

    // A row in its container: its name, whether it's left out, then its value. False: left out
    bool place(Frame& f, const Row& r, bool object) {
        std::string name;
        if (object) {
            if (r.named) {
                name = r.name;
            } else {
                At a = at(r.nameSlot);
                if (!a.present) {
                    if (r.nameMissing.value_or(r.missing) == Missing::Omit) return false;
                    const auto& parent = f.row->path;
                    throw InputError(
                        spec::errors::treeNameMissing,
                        {{"row", r.path},
                         {"index", std::to_string(f.child)},
                         {"container", parent == "$" ? "the root" : "the object at " + parent}});
                }
                if (a.type != ValueType::Text && a.type != ValueType::Bytes)
                    throw InputError(spec::errors::treeNameType,
                                     {{"row", r.path}, {"type", tree::typeWord(a.type, a.value)}});
                try {
                    name = tree::scalarText(a.value, a.type, tree::BytesRule::Text);
                } catch (const tree::Refusal& e) {
                    refuse(r, e);
                }
            }
        }
        // A missing value: the row's rule
        bool null = false;
        auto missing = [&]() {
            if (r.missing == Missing::Omit) return false;
            if (r.missing == Missing::Fail)
                throw InputError(spec::errors::treeMissing, {{"row", r.path}});
            null = true;
            return true;
        };
        if (r.kind == RowKind::Input && !at(r.slot).present && !missing()) return false;
        if (r.hasSlots) {
            for (int k : r.slotIndex) {
                if (!at(k).present) {
                    if (!missing()) return false;
                    break;
                }
            }
        }
        if (f.wrote) buf_ += ',';
        f.wrote = true;
        if (object) {
            // Names the rows make are unique in their object (spec 9.1)
            auto [it, fresh] = f.names.emplace(name, r.path);
            if (!fresh)
                throw InputError(
                    spec::errors::treeNameTwice,
                    {{"row", r.path}, {"name", name}, {"rows", it->second + ", " + r.path}});
            buf_ += record::jsonQuoted(name);
            buf_ += ':';
        }
        if (null)
            buf_ += "null";
        else
            value(r);
        return true;
    }

    bool write(OpContext& ctx, uint64_t steps) {
        (void)ctx;
        if (!begun_) {
            begun_ = true;
            value(tpl_->root);
        }
        while (steps) {
            if (render_) {
                bool done;
                try {
                    done = render_->step(steps, *renderSink_);
                } catch (const tree::Refusal& e) {
                    refuse(*renderRow_, e);
                }
                if (!done) return false;
                Rope r = renderSink_->finish();
                rendered_[renderKey_] = r;
                render_.reset();
                renderSink_.reset();
                emit(r);
                --steps;
                continue;
            }
            if (stack_.empty()) return true;
            --steps;
            Frame& f = stack_.back();
            const Row& r = *f.row;
            bool object = r.kind == RowKind::Object;
            if (r.perItem) {
                if (f.item == f.count) {
                    for (auto& [k, was] : f.saved) elem_[static_cast<size_t>(k)] = was;
                    buf_ += ']';
                    stack_.pop_back();
                    continue;
                }
                for (auto& [k, was] : f.saved) elem_[static_cast<size_t>(k)] = f.item;
                ++f.item;
                place(f, r.children[0], false);
            } else {
                if (f.child == r.children.size()) {
                    buf_ += object ? '}' : ']';
                    stack_.pop_back();
                    continue;
                }
                place(f, r.children[f.child++], object); // f may be gone from here
            }
            if (buf_.size() >= 64 * 1024) record::flushText(buf_, text_->text());
        }
        return false;
    }

    Store* store_ = nullptr;
    std::unique_ptr<Template> tpl_;
    std::array<Slot, kMaxSlots> slots_;
    std::vector<uint64_t> elem_;
    std::vector<Frame> stack_;
    std::unique_ptr<record::TextRecord> text_;
    std::string buf_;
    bool begun_ = false, written_ = false;
    std::unique_ptr<tree::ValueJson> render_;
    std::unique_ptr<ChunkSink> renderSink_;
    std::pair<int, int> renderKey_;
    const Row* renderRow_ = nullptr;
    std::map<std::pair<int, int>, Rope> rendered_;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(parse_record_build, Build)

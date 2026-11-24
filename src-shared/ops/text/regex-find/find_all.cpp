// Find all (task 132; ENGINE.md, "Regex (RE2)"): every match of a pattern in a text, left to right
// and not overlapping (text/regex.h: the empty matches' rule). Three outputs:
// - Matches: a record whose root is an array of the matches (record/match_record.h), each an
//   object of its text, its start and end (in code points, the end past its last), and its groups
//   (a named group by its name, the others by number; null for a group that took no part);
// - Values: a list of texts, each match's whole text or one group's (empty where the group took no
//   part), slices of the input, nothing copied;
// - Count.
// On bytes (task 135): each byte a character (RE2's Latin-1 mode, regex.h); Values a list of bytes,
// start and end in bytes, and the text and groups in the record the bytes read as Latin-1 (each
// byte the character up to U+00FF it stands for, as the pattern reads it), so ASCII in a binary
// reads as it is.
// Find all gives a record and a list for each text, so the lifting rule refuses it on a list
// (lists of lists and lists of records come later): Matches regex and Replace by regex take lists.
//
// A whole op in steps: about `bytes` of the text a step, and a cancel lands between matches. The
// text is read in one piece (regex::Contiguous): RE2 matches a contiguous string.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "engine/op.h"
#include "record/match_record.h"
#include "record/record.h"
#include "text/regex.h"

#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::text_regex_find;

#include "text/regex_errors.inc"

class FindAll : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        if (!view_) start(ctx);
        // The text in one piece first, about `bytes` a step
        if (!view_->fill(bytes)) {
            ctx.checkCancel();
            return false;
        }
        if (!matcher_) matcher_ = std::make_unique<regex::Matcher>(*re_, view_->view());
        std::string_view text = view_->view();
        bool all = bytes >= text.size();
        size_t stop = all ? text.size() : matcher_->position() + static_cast<size_t>(bytes);
        std::vector<regex::Span> m;
        unsigned n = 0;
        while (all || matcher_->position() < stop) {
            if (!matcher_->next(m)) {
                finish(ctx);
                return true;
            }
            add(text, m);
            if ((++n & 255) == 0) ctx.checkCancel();
        }
        ctx.progress.set(matcher_->position(), text.size());
        ctx.checkCancel();
        return false;
    }

private:
    void start(OpContext& ctx) {
        auto p = spec::readParams(ctx.params);
        try {
            bytes_ = ctx.inputType(spec::inputs::in) == ValueType::Bytes;
            re_ = std::make_unique<regex::Regex>(
                p.pattern, regex::Flags{p.ignoreCase, p.multiLine, p.dotAll, bytes_});
        } catch (const regex::RegexError& e) {
            throwRegex(e);
        }
        // A group's name mustn't hide the match's own members
        for (const std::string& name : re_->names()) {
            if (name == "text" || name == "start" || name == "end")
                throw InputError(spec::errors::groupReserved, {{"name", name}});
        }
        // Values: the whole match, or a group by number or name
        if (!p.group.empty()) {
            bool digits =
                p.group.size() <= 3 && p.group.find_first_not_of("0123456789") == std::string::npos;
            group_ = digits ? std::stoi(p.group) : re_->groupNamed(p.group);
            if (group_ < 0 || group_ > re_->groups())
                throw InputError(spec::errors::groupUnknown, {{"group", p.group}});
        }
        limit_ = static_cast<uint64_t>(p.maxMatches);
        const Value& in = ctx.input(spec::inputs::in);
        view_ = std::make_unique<regex::Contiguous>(in);
        record_ =
            std::make_unique<record::MatchRecord>(ctx.store(), in.rope(), ctx.limits.outputBudget);
        ChunkSink& values = ctx.out(spec::outputs::values);
        values.appendShared(in.rope());
        values_ = std::make_unique<list::Builder>(
            ctx.store(), values, bytes_ ? ValueType::Bytes : ValueType::Text, list::kSource);
    }

    void add(std::string_view text, const std::vector<regex::Span>& m) {
        if (record_->matches() >= limit_)
            throw LimitError(spec::errors::limitMatches, {{"limit", std::to_string(limit_)}});
        const regex::Span& w = m[0];
        uint64_t start = w.begin, end = w.end;
        if (!bytes_) {
            // Where it is in code points: counted on from the last match's start
            chars_ += regex::codePointCount(text.substr(counted_, w.begin - counted_));
            counted_ = w.begin;
            start = chars_;
            end = start + regex::codePointCount(text.substr(w.begin, w.end - w.begin));
        }
        record_->beginMatch(w.begin, w.end - w.begin);
        record_->string("text", shown(text.substr(w.begin, w.end - w.begin)));
        record_->number("start", start);
        record_->number("end", end);
        for (int g = 1; g <= re_->groups(); ++g) {
            const std::string& name = re_->names()[static_cast<size_t>(g)];
            std::string key = name.empty() ? std::to_string(g) : name;
            const regex::Span& s = m[static_cast<size_t>(g)];
            if (s.matched())
                record_->string(key, shown(text.substr(s.begin, s.end - s.begin)));
            else
                record_->null(key);
        }
        record_->endMatch();
        const regex::Span& v = m[static_cast<size_t>(group_)];
        if (v.matched())
            values_->add(v.begin, v.end - v.begin);
        else
            values_->add(w.begin, 0);
    }

    void finish(OpContext& ctx) {
        record_->finish(ctx.out(spec::outputs::matches));
        values_->finish();
        auto n = record::numberValue(std::to_string(record_->matches()));
        ctx.out(spec::outputs::count).write(n.value.data(), n.value.size());
    }

    // A part of the input as the record's text: on bytes, each byte the Latin-1 character
    std::string_view shown(std::string_view part) {
        if (!bytes_) return part;
        latin_.clear();
        for (char c : part) {
            auto u = static_cast<uint8_t>(c);
            if (u < 0x80) {
                latin_.push_back(c);
            } else {
                latin_.push_back(static_cast<char>(0xC0 | (u >> 6)));
                latin_.push_back(static_cast<char>(0x80 | (u & 0x3F)));
            }
        }
        return latin_;
    }

    std::unique_ptr<regex::Regex> re_;
    std::unique_ptr<regex::Contiguous> view_;
    bool bytes_ = false;
    std::string latin_;
    std::unique_ptr<regex::Matcher> matcher_;
    std::unique_ptr<record::MatchRecord> record_;
    std::unique_ptr<list::Builder> values_;
    int group_ = 0;
    uint64_t limit_ = 0, chars_ = 0;
    size_t counted_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(text_regex_find, FindAll)

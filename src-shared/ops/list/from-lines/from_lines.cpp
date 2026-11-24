// The List input's items (task 133; UI.md, "The List input"): an internal op the page puts after
// a List input's text. One item a line (LF, CRLF or CR; a final line break makes no empty item, as
// Split's lines), read as the item type says:
// - text: the line as it is;
// - number: the one number reader (core/number.h) with the List input's parameters;
// - bool: true or false, nothing else;
// - bytes: hex digits, white space between them allowed, two a byte.
// A line that doesn't fit is the node's error, naming the line (from 1) and why; the page marks
// that line in the List input's field. In steps: about `bytes` of the text a step. The vectors are
// made by scripts/bitsmixer/choose-oracle.py.
#include "bm_ops_gen.h"
#include "engine/list.h"
#include "core/number.h"
#include "engine/op.h"

#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::list_make_lines;

ErrorId numberError(const std::string& why) {
    if (why == "sameMarks") return spec::errors::sameMarks;
    if (why == "empty") return spec::errors::empty;
    if (why == "fraction") return spec::errors::fraction;
    if (why == "tooWide") return spec::errors::tooWide;
    if (why == "floatRange") return spec::errors::floatRange;
    return spec::errors::notNumber;
}

int hexDigit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

class FromLines : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ChunkSink& out = ctx.out(spec::outputs::out);
        if (!builder_) {
            p_ = spec::readParams(ctx.params);
            const Value& in = ctx.input(spec::inputs::in);
            text_.assign(static_cast<size_t>(in.size()), '\0');
            if (!text_.empty()) in.read(0, text_.size(), reinterpret_cast<uint8_t*>(text_.data()));
            o_.mark = p_.mark == spec::Mark::comma ? number::Mark::Comma : number::Mark::Dot;
            static const number::Group groups[] = {
                number::Group::None,  number::Group::Comma,      number::Group::Dot,
                number::Group::Space, number::Group::Apostrophe, number::Group::Underscore};
            o_.group = groups[static_cast<size_t>(p_.group)];
            o_.as = p_.as == spec::As::integer    ? number::As::Integer
                    : p_.as == spec::As::floating ? number::As::Float
                                                  : number::As::Auto;
            ValueType item = p_.itemType == spec::ItemType::number  ? ValueType::Number
                             : p_.itemType == spec::ItemType::bool_ ? ValueType::Bool
                             : p_.itemType == spec::ItemType::bytes ? ValueType::Bytes
                                                                    : ValueType::Text;
            builder_ = std::make_unique<list::Builder>(ctx.store(), out, item);
        }
        uint64_t stop = bytes == UINT64_MAX ? UINT64_MAX : at_ + bytes;
        while (at_ < text_.size() && at_ < stop) {
            size_t end = at_;
            while (end < text_.size() && text_[end] != '\n' && text_[end] != '\r') ++end;
            item(out, std::string_view(text_).substr(at_, end - at_));
            at_ = end;
            if (at_ < text_.size()) {
                at_ += (text_[at_] == '\r' && at_ + 1 < text_.size() && text_[at_ + 1] == '\n') ? 2
                                                                                                : 1;
            }
            if ((line_ & 4095) == 0) ctx.checkCancel();
        }
        if (at_ < text_.size()) return false;
        builder_->finish();
        return true;
    }

private:
    void item(ChunkSink& out, std::string_view line) {
        ++line_;
        std::string n = std::to_string(line_);
        std::vector<uint8_t> v;
        switch (p_.itemType) {
        case spec::ItemType::text:
            v.assign(line.begin(), line.end());
            break;
        case spec::ItemType::number: {
            number::TextResult r = number::fromText(line, o_);
            if (!r.why.empty()) {
                std::vector<ErrorValue> values{{"line", n}};
                for (auto& [k, x] : r.values) values.push_back({k, x});
                throw InputError(numberError(r.why), std::move(values));
            }
            v = std::move(r.value);
            break;
        }
        case spec::ItemType::bool_:
            if (line == "true") {
                v = {1};
            } else if (line == "false") {
                v = {0};
            } else {
                throw InputError(spec::errors::notBool,
                                 {{"line", n}, {"text", number::quoteForMessage(line)}});
            }
            break;
        case spec::ItemType::bytes: {
            int hi = -1;
            size_t position = 0;
            for (size_t k = 0; k < line.size(); ++k) {
                char c = line[k];
                // Characters, for the message: a UTF-8 sequence's continuation bytes don't count
                if ((static_cast<unsigned char>(c) & 0xC0) != 0x80) ++position;
                if (c == ' ' || c == '\t') continue;
                int d = hexDigit(c);
                if (d < 0) {
                    size_t len = 1;
                    while (k + len < line.size() &&
                           (static_cast<unsigned char>(line[k + len]) & 0xC0) == 0x80)
                        ++len;
                    throw InputError(spec::errors::notHex,
                                     {{"line", n},
                                      {"text", number::quoteForMessage(line)},
                                      {"found", std::string(line.substr(k, len))},
                                      {"position", std::to_string(position)}});
                }
                if (hi < 0) {
                    hi = d;
                } else {
                    v.push_back(static_cast<uint8_t>(hi * 16 + d));
                    hi = -1;
                }
            }
            if (hi >= 0)
                throw InputError(spec::errors::oddHex,
                                 {{"line", n}, {"text", number::quoteForMessage(line)}});
            break;
        }
        }
        out.write(v.data(), v.size());
        builder_->add(written_, v.size());
        written_ += v.size();
    }

    spec::Params p_;
    number::Options o_;
    std::string text_;
    std::unique_ptr<list::Builder> builder_;
    size_t at_ = 0;
    uint64_t line_ = 0, written_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(list_make_lines, FromLines)

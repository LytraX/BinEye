// Passwords from a seed: one as text, or many as a list of texts. The rules and the draw are
// password/password.h's; here are the numbers, which BLAKE3 makes of the seed.
//
// A whole op with no input, in steps. Each password has a stream of its own, by its number, so one
// of a list doesn't depend on how many there are.
#include "bm_ops_gen.h"
#include "core/number.h"
#include "engine/list.h"
#include "engine/op.h"
#include "password/password.h"
#include "uuid/uuid.h"

#include <blake3.h>

#include <algorithm>
#include <array>
#include <bit>
#include <map>
#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::generate_password_make;

// A part of what a seed gives, for good
constexpr const char* kContext = "BinEye 2027-01-02 Generate password";
constexpr size_t kSeedBytes = 32;

[[noreturn]] void rethrow(const password::Problem& p) {
    static const std::map<std::string, ErrorId> ids = {
        {"noCharacters", spec::errors::noCharacters},
        {"lower", spec::errors::lowerEmpty},
        {"upper", spec::errors::upperEmpty},
        {"digits", spec::errors::digitsEmpty},
        {"symbols", spec::errors::symbolsEmpty},
        {"ownEmpty", spec::errors::ownEmpty},
        {"ownInvalid", spec::errors::ownInvalid},
        {"noLetters", spec::errors::noLetters},
        {"separatorInvalid", spec::errors::separatorInvalid},
        {"separatorLetters", spec::errors::separatorLetters},
        {"separatorNeeded", spec::errors::separatorNeeded},
        {"tooShort", spec::errors::tooShort},
    };
    if (p.key == "kindEmpty") throw InputError(ids.at(p.values[0].second));
    std::vector<ErrorValue> values;
    for (const auto& [key, value] : p.values) values.push_back({key, value});
    throw InputError(ids.at(p.key), std::move(values));
}

class SeedNumbers : public password::Numbers {
public:
    explicit SeedNumbers(std::string_view seed) {
        if (seed.empty()) throw InputError(spec::errors::emptySeed);
        std::array<uint8_t, kSeedBytes> bytes;
        if (seed.size() != bytes.size() * 2) throw InputError(spec::errors::seedLength);
        for (size_t i = 0; i < bytes.size(); ++i)
            if (!uuid::readByte(seed.substr(i * 2, 2), bytes[i]))
                throw InputError(spec::errors::seedCharacter);
        blake3_hasher_init_derive_key(&seeded_, kContext);
        blake3_hasher_update(&seeded_, bytes.data(), bytes.size());
    }

    // The stream of one password from its start
    void begin(uint64_t number) {
        std::array<uint8_t, 8> bytes;
        for (auto& b : bytes) {
            b = static_cast<uint8_t>(number);
            number >>= 8;
        }
        stream_ = seeded_;
        blake3_hasher_update(&stream_, bytes.data(), bytes.size());
        read_ = 0;
        at_ = block_.size();
    }

    uint32_t choice(uint32_t n) override {
        if (n == 1) return 0;
        const int bits = std::bit_width(n - 1);
        for (;;) {
            uint32_t value = next();
            if (bits > 8) value = value << 8 | next();
            value &= (uint32_t{1} << bits) - 1;
            if (value < n) return value;
        }
    }

private:
    uint32_t next() {
        if (at_ == block_.size()) {
            blake3_hasher_finalize_seek(&stream_, read_, block_.data(), block_.size());
            read_ += block_.size();
            at_ = 0;
        }
        return block_[at_++];
    }

    blake3_hasher seeded_, stream_;
    std::array<uint8_t, BLAKE3_BLOCK_LEN> block_;
    uint64_t read_ = 0;
    size_t at_ = 0;
};

password::Options optionsOf(const spec::Params& p, const std::string& symbolSet) {
    password::Options o;
    o.words = p.of == spec::Of::words;
    o.length = static_cast<int>(p.length);
    o.lower = p.lower;
    o.upper = p.upper;
    o.digits = p.digits;
    o.symbols = p.symbols;
    o.symbolSet = symbolSet;
    o.ownSymbols = p.ownSymbols;
    o.oneOfEach = p.oneOfEach;
    o.noLookAlikes = p.noLookAlikes;
    o.leaveOut = p.leaveOut;
    o.letterFirst = p.letterFirst;
    o.groups = p.groups;
    o.groupSize = static_cast<int>(p.groupSize);
    o.groupSeparator = p.groupSeparator;
    o.wordCount = static_cast<int>(p.words);
    o.wordSeparator = p.wordSeparator;
    o.capitals = p.capitals;
    o.addDigit = p.addDigit;
    return o;
}

class GeneratePassword : public WholeOp {
public:
    void run(OpContext& ctx) override {
        while (!step(ctx, UINT64_MAX)) {
        }
    }

    bool step(OpContext& ctx, uint64_t bytes) override {
        ctx.checkCancel();
        ChunkSink& list = ctx.out(spec::outputs::list);
        if (!generator_) start(ctx, list);
        for (uint64_t spent = 0; at_ < count_; ++at_) {
            if (spent >= bytes) return false;
            if ((at_ & 1023) == 1023) ctx.checkCancel();
            std::string text;
            numbers_->begin(at_);
            generator_->make(*numbers_, text);
            const auto* data = reinterpret_cast<const uint8_t*>(text.data());
            if (at_ == 0) ctx.out(spec::outputs::out).write(data, text.size());
            list.write(data, text.size());
            items_->add(written_, text.size());
            written_ += text.size();
            spent += text.size();
            ctx.progress.set(at_ + 1, count_);
        }
        items_->finish();
        return true;
    }

private:
    void start(OpContext& ctx, ChunkSink& list) {
        const auto p = spec::readParams(ctx.params);
        numbers_ = std::make_unique<SeedNumbers>(p.seed);
        try {
            generator_ =
                std::make_unique<password::Generator>(optionsOf(p, ctx.params.get("symbolSet").s));
        } catch (const password::Problem& problem) {
            rethrow(problem);
        }
        count_ = p.give == spec::Give::list ? static_cast<uint64_t>(p.count) : 1;
        items_ = std::make_unique<list::Builder>(ctx.store(), list, ValueType::Text);
        // Whoever tries all seeds has all passwords, however many the options give
        const uint32_t bits = std::min<uint32_t>(generator_->strength(), kSeedBytes * 8);
        std::vector<uint8_t> low;
        for (uint32_t rest = bits; rest; rest >>= 8) low.push_back(static_cast<uint8_t>(rest));
        std::vector<uint8_t> value;
        number::writeInteger(low, false, value);
        ctx.out(spec::outputs::strength).write(value.data(), value.size());
    }

    std::unique_ptr<SeedNumbers> numbers_;
    std::unique_ptr<password::Generator> generator_;
    std::unique_ptr<list::Builder> items_;
    uint64_t count_ = 0, at_ = 0, written_ = 0;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(generate_password_make, GeneratePassword)

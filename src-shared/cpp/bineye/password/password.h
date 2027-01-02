#pragma once
// Passwords, of characters or of words (ENGINE.md, "Passwords", which says every step). The page
// has the same in TypeScript (utils/password/), and both run src-shared/password/vectors.json.
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bineye::password {

#include "rules.inc"

// Why there is no password of these options: `key` one of the op's errors, its values with it
struct Problem {
    std::string key;
    std::vector<std::pair<std::string, std::string>> values;
};

// Where the chance comes from
class Numbers {
public:
    virtual ~Numbers() = default;
    // 0 to n - 1, each as likely; n is 1 to 2,048
    virtual uint32_t choice(uint32_t n) = 0;
};

class Generator {
public:
    // The numbers of the options are in their ranges. Throws Problem
    explicit Generator(Options options);

    // Appends one. Any that the options allow is as likely as any other
    void make(Numbers& numbers, std::string& out) const;

    // log2 of how many there are, rounded down
    uint32_t strength() const;

private:
    struct Kind {
        std::string_view id;
        std::string characters;
    };
    void takeKinds();
    void checkSeparator(std::string_view separator, bool forWords) const;
    // Which kinds a place takes, a bit each
    uint32_t kindsAt(int place, int length) const;
    std::vector<uint32_t> count(int length) const;

    Options o_;
    std::vector<Kind> kinds_;
    uint32_t symbols_ = 0, letters_ = 0; // their bits
    bool bareEnds_ = false;              // no symbol first or last
    // Every mask's characters, at most 16
    std::vector<std::string> taken_;
};

} // namespace bineye::password

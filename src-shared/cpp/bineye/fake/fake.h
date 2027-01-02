#pragma once
// Fake data: tables of names, places, numbers and dates that look real (ENGINE.md, "Fake data",
// which says every step of the draw, so that another program can give the same rows).
//
// - A value is a function of the seed, its field's id and its row's number, and of nothing else:
//   no order of drawing, no clock, no locale, no floating point.
// - The lists (lists.inc) are made by scripts/bitsmixer/gen-fake-data.mjs. What they hold and in
//   what order is a part of what a seed gives.
#include <cstddef>
#include <cstdint>
#include <memory>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bineye::password {
class Generator;
}

namespace bineye::fake {

inline constexpr size_t kMaxFields = 64;
inline constexpr size_t kMaxFieldsBytes = 1u << 20;

// What is wrong with the fields: `key` one of the op's errors, its values with it
struct Problem {
    std::string key;
    std::vector<std::pair<std::string, std::string>> values;
};

enum class Kind : uint8_t {
    Row,
    Name,
    Email,
    Company,
    City,
    Address,
    Country,
    Number,
    Bool,
    Date,
    Words,
    OneOf,
    Pattern,
    Uuid,
    Ip,
    Password
};
enum class Part : uint8_t { Full, First, Last };

// An unsigned number of 128 bits: a range of 20 digits before the point and 18 after it fits
struct Wide {
    uint64_t hi = 0, lo = 0;
};
// A signed one, by its sign and size (never a negative zero)
struct Signed {
    bool negative = false;
    Wide size;
};

struct Field {
    uint64_t id = 0;
    std::string name;
    Kind kind = Kind::Row;
    int empty = 0; // in how many of 100 rows it's null
    // Row
    Signed first, step;
    Part part = Part::Full;
    // Number: from × 10^places, and how many values there are, less one
    Signed from;
    Wide span;
    int places = 0;
    int percent = 50; // Bool
    // Date: the first day (days from 1970-01-01), and how many follow it
    int64_t day = 0;
    uint64_t days = 0;
    bool time = false;
    int count = 0;                  // Words
    std::vector<std::string> items; // One of
    std::string pattern;            // Pattern, as it was written
    int version = 4;                // IP address
    std::shared_ptr<const password::Generator> password;
};

// The fields' JSON. Throws Problem
std::vector<Field> readFields(std::string_view json);

// Whether there are lists for a country's id
bool hasCountry(std::string_view id);

class Table {
public:
    Table(uint64_t seed, std::string_view country, std::vector<Field> fields);
    ~Table();
    Table(const Table&) = delete;
    Table& operator=(const Table&) = delete;

    // Appends a row, counted from 0, as a JSON object
    void row(uint64_t row, std::string& out) const;

private:
    struct Lists;
    class Draw;
    Draw draw(uint64_t source, uint64_t row) const;
    // Which of the country's pairs of first and last names a row has
    size_t pair(uint64_t row) const;
    void name(const Field& f, uint64_t row, std::string& out) const;
    void email(const Field& f, uint64_t row, std::string& out) const;
    void company(Draw& d, std::string& out) const;
    void address(Draw& d, std::string& out) const;
    void value(const Field& f, uint64_t row, std::string& out) const;

    uint64_t seeded_;
    std::vector<Field> fields_;
    std::vector<std::string> names_; // each field's `"name":`
    std::unique_ptr<const Lists> lists_;
    // The fields that name a row's person, for its emails; null where there is none
    const Field* full_ = nullptr;
    const Field* first_ = nullptr;
    const Field* last_ = nullptr;
};

} // namespace bineye::fake

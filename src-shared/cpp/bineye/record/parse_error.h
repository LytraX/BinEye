#pragma once
// A parser's error (Parse JSON, Parse YAML, Parse TOML): its name (one of the op's errors) and
// its values, such as the line, the column (in characters) and the byte offset
#include <string>
#include <utility>
#include <vector>

namespace bineye::record {

struct ParseError {
    std::string name;
    std::vector<std::pair<std::string, std::string>> values;
    bool limit = false; // limitDepth, limitItems
};

} // namespace bineye::record

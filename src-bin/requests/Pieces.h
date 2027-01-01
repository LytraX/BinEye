#pragma once
// What a request is made of: texts, bytes and values of nodes, one after the other, also written as
// Base64 and the like. The values are read here and nowhere before. C++17
#include "../../src-shared/cpp/bineye/secrets/crypto.h"

#include <functional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::requests {

struct Piece {
    enum class Is { bytes, value, base64, percent, form, json, xml };
    Is is = Is::bytes;
    secrets::SecretBytes bytes;
    std::string node, port; // a value's
    std::vector<Piece> of;  // what is written so
};

/// False for what isn't a list of them
bool readPieces(std::string_view json, std::vector<Piece>& out);

/// What the engine has at a node's output
struct Value {
    enum class Is { there, none, tooLarge, cancelled };
    Is is = Is::none;
    secrets::SecretBytes bytes;
    /// The nodes of the secrets it's made with; a Secret's own is itself
    std::vector<std::string> madeWith;
};
/// At most so many bytes
using ReadValue =
    std::function<Value(const std::string& node, const std::string& port, uint64_t most)>;

/// A stretch of what was made: with secrets, or without
struct Stretch {
    size_t from = 0, size = 0;
    std::vector<std::string> madeWith;
    /// Cookies that the replies on the way set
    bool isCookies = false;
};

struct Made {
    secrets::SecretBytes bytes;
    std::vector<Stretch> stretches;
    /// Why it couldn't be made, and the node
    Value::Is fault = Value::Is::there;
    std::string node;
};

/// So many bytes of `from` behind `to`, with what they are made with
void append(Made& to, const Made& from, size_t at, size_t size);

Made make(const std::vector<Piece>& pieces, uint64_t most, const ReadValue& read);

} // namespace bineye::requests

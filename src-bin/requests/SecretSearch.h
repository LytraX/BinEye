#pragma once
// Whether a reply has a secret in it that was sent: as it is, in hex, in Base64, percent-encoded or
// escaped as JSON has it. A server that changes one in another way isn't noticed. C++17
#include "../../src-shared/cpp/bineye/secrets/crypto.h"

#include <functional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::requests {

/// A shorter one is in too much by chance
constexpr size_t kShortestSought = 8;
/// A cookie is often no secret at all (`theme=dark`)
constexpr size_t kShortestCookie = 16;

class SecretSearch {
public:
    /// `value`: a secret of that name, or something made with it. Too short a one isn't sought. The
    /// spaces and line ends at its ends don't count: a server that writes it again leaves them out
    void add(const std::string& name, std::string_view value, size_t shortest = kShortestSought);
    /// The names of those that are in it, added to `found`, each once. `isOver`: nobody waits for
    /// it any longer, and what was found isn't all
    void in(std::string_view text, std::vector<std::string>& found,
            const std::function<bool()>& isOver = {}) const;

private:
    struct Sought {
        std::string name;
        std::vector<secrets::SecretBytes> forms;
        /// In small letters, sought without regard to capitals
        secrets::SecretBytes hex;
    };
    void seek(std::string_view text, bool isHexToo, std::vector<std::string>& found,
              const std::function<bool()>& isOver) const;
    void addOne(const std::string& name, std::string_view value);
    std::vector<Sought> all_;
    size_t longest_ = 0;
};

} // namespace bineye::requests

#pragma once
// A node's value for a request, read from the engine as the last thing before it's sent, with the
// Secrets it's made with: the engine says them (ENGINE.md, "The cover"), and no page. C++17
#include "../requests/Pieces.h"

#include <cstdint>
#include <string>

namespace bineye::requests {
class Cancel;
}

namespace bineye::bitsmixer::host {

class EngineHost;

requests::Value engineValue(EngineHost& host, const std::string& node, const std::string& port,
                            uint64_t most, const requests::Cancel& cancel);

} // namespace bineye::bitsmixer::host

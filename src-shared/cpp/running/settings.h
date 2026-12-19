#pragma once
// What the user set for agents in the app (Settings, Agents), as storage.json has it now. C++17:
// the desktop app's own sources include it
#include <filesystem>
#include <optional>
#include <string>
#include <vector>

namespace bineye::running {

// The keys of storage.json (src-app/features/agents/agent-settings.ts writes them)
inline constexpr const char* kAgentsOnKey = "bineye.agents.on";
inline constexpr const char* kAgentsAllowedKey = "bineye.agents.allowed";

struct AgentSettings {
    // *Let agents use BinEye*
    bool on = false;
    // The names the user always lets in
    std::vector<std::string> allowed;
};

// None when the file is there and can't be read or understood: what was known still holds. Without
// a file, agents aren't let in
std::optional<AgentSettings> agentSettings(const std::filesystem::path& dataFolder);

} // namespace bineye::running

#pragma once
// What the user set for agents in the app (Settings, Agents), as storage.json has it now. C++17:
// the desktop app's own sources include it
#include <filesystem>
#include <string>
#include <vector>

namespace bineye::running {

// The keys of storage.json (src-app/features/agents/agent-settings.ts writes them)
inline constexpr const char* kAgentsOnKey = "bineye.agents.on";
inline constexpr const char* kAgentsAllowedKey = "bineye.agents.allowed";
// src-app's features/settings/agent-folders.ts writes it
inline constexpr const char* kAgentsFoldersKey = "bineye.agents.folders";

struct AgentSettings {
    // *Let agents use BinEye*
    bool on = false;
    // The names the user always lets in
    std::vector<std::string> allowed;
    // False where the file is there and couldn't be read or understood now: the rest is what it
    // said last, or that agents are off
    bool current = true;
};

// Both as storage.json has them now. A file that the app replaces at that moment is waited for; one
// that can't be read leaves what this process read last. Without a file agents are off, and no
// folder is listed. From any thread
AgentSettings agentSettings(const std::filesystem::path& dataFolder);

// A folder of the user's list (Settings, Agents), its path in UTF-8
struct AgentFolder {
    std::string path;
    bool write = false;
};

std::vector<AgentFolder> agentFolders(const std::filesystem::path& dataFolder);

} // namespace bineye::running

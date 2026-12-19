#include "settings.h"

#include <nlohmann/json.hpp>

#include <fstream>
#include <iterator>

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace bineye::running {

std::optional<AgentSettings> agentSettings(const fs::path& dataFolder) {
    const fs::path path = dataFolder / "storage.json";
    std::ifstream file(path, std::ios::binary);
    if (!file) {
        std::error_code error;
        const bool there = fs::exists(path, error);
        if (there || error) return std::nullopt;
        return AgentSettings{};
    }
    const std::string text{std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
    const json storage = json::parse(text, nullptr, false);
    if (!storage.is_object()) return std::nullopt;
    AgentSettings settings;
    const auto on = storage.find(kAgentsOnKey);
    settings.on = on != storage.end() && *on == "true";
    if (const auto allowed = storage.find(kAgentsAllowedKey);
        allowed != storage.end() && allowed->is_string()) {
        const json names = json::parse(allowed->get<std::string>(), nullptr, false);
        if (names.is_array()) {
            for (const json& name : names) {
                if (name.is_string()) settings.allowed.push_back(name.get<std::string>());
            }
        }
    }
    return settings;
}

} // namespace bineye::running

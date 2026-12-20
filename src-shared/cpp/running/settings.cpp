#include "settings.h"

#include "whole_file.h"

#include <nlohmann/json.hpp>

#include <chrono>
#include <map>
#include <mutex>
#include <thread>

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace bineye::running {

namespace {

// A replacement takes a few milliseconds
constexpr std::chrono::milliseconds kReplaceWait{200};
constexpr std::chrono::milliseconds kReplaceLook{2};

struct Storage {
    // An object; empty without a file
    json values = json::object();
    bool current = true;
};

// What a data folder's file said when it was last read
struct Known {
    json values = json::object();
    // It was looked for long enough and isn't there: not waited for again
    bool gone = false;
};

Storage storageOf(const fs::path& dataFolder) {
    static std::mutex mutex;
    static std::map<fs::path, Known> known;
    const fs::path path = dataFolder / "storage.json";
    bool wasGone;
    {
        std::lock_guard<std::mutex> lock(mutex);
        wasGone = known[dataFolder].gone;
    }
    std::string text;
    FileRead read = readWhole(path, text);
    for (const auto until = std::chrono::steady_clock::now() + kReplaceWait;
         read != FileRead::Ok && !(read == FileRead::Missing && wasGone) &&
         std::chrono::steady_clock::now() < until;) {
        std::this_thread::sleep_for(kReplaceLook);
        read = readWhole(path, text);
    }
    json values = read == FileRead::Ok ? json::parse(text, nullptr, false) : json::object();
    std::lock_guard<std::mutex> lock(mutex);
    Known& last = known[dataFolder];
    if (read == FileRead::Failed || !values.is_object()) return {last.values, false};
    last = {values, read == FileRead::Missing};
    return {std::move(values), true};
}

// The list that a key's text holds, or an empty one
json listAt(const json& values, const char* key) {
    const auto found = values.find(key);
    if (found == values.end() || !found->is_string()) return json::array();
    json list = json::parse(found->get<std::string>(), nullptr, false);
    return list.is_array() ? list : json::array();
}

} // namespace

AgentSettings agentSettings(const fs::path& dataFolder) {
    const Storage storage = storageOf(dataFolder);
    AgentSettings settings;
    settings.current = storage.current;
    const auto on = storage.values.find(kAgentsOnKey);
    settings.on = on != storage.values.end() && *on == "true";
    for (const json& name : listAt(storage.values, kAgentsAllowedKey)) {
        if (name.is_string()) settings.allowed.push_back(name.get<std::string>());
    }
    return settings;
}

std::vector<AgentFolder> agentFolders(const fs::path& dataFolder) {
    std::vector<AgentFolder> folders;
    for (const json& entry : listAt(storageOf(dataFolder).values, kAgentsFoldersKey)) {
        if (!entry.is_object() || !entry.contains("path") || !entry["path"].is_string()) continue;
        const auto access = entry.find("access");
        folders.push_back(
            {entry["path"].get<std::string>(), access != entry.end() && *access == "readWrite"});
    }
    return folders;
}

} // namespace bineye::running

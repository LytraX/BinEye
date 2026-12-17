#pragma once
// The folders an agent's server may read and write: those given on the command line, and those the
// user listed in the app's settings (Settings, Agents), read again at each path. A path is taken
// where it really leads, every link, junction, short name and spelling resolved, and so is each
// folder; the app's own data folder is never one, even inside an allowed folder.
#include <cstdint>
#include <filesystem>
#include <string>
#include <vector>

namespace bineye::cli {

// Where the desktop app keeps its data: src-bin/infrastructure/HostStorage.cpp's directory()
std::filesystem::path dataFolder();

// The key of storage.json, the app's settings file, that lists the folders (src-app's
// features/settings/agents-folders.ts writes it)
inline constexpr const char* kFoldersKey = "bineye.agents.folders";

class FolderGuard {
public:
    enum class Refusal { None, Outside, ReadOnly, DataFolder };
    struct Verdict {
        Refusal refusal = Refusal::None;
        // Where the path leads, in full
        std::string real;
    };

    void allow(std::vector<std::filesystem::path> read, std::vector<std::filesystem::path> write);
    bool active() const { return active_; }

    // A file open to be read, by where its handle (a HANDLE, a file descriptor) is
    Verdict opened(intptr_t handle, const std::filesystem::path& path) const;
    // A path read from without being opened by the engine: what is there, its size
    Verdict reading(const std::filesystem::path& path) const;
    // A file to be written, existing or not
    Verdict writing(const std::filesystem::path& path) const;

private:
    Verdict judge(const std::filesystem::path& real, bool write) const;

    bool active_ = false;
    std::vector<std::filesystem::path> read_;
    std::vector<std::filesystem::path> write_;
};

const char* refusalName(FolderGuard::Refusal refusal);

} // namespace bineye::cli

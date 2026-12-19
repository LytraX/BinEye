#pragma once
// The folders an agent's server may read and write: those given on the command line, and those the
// user listed in the app's settings (Settings, Agents), read again at each path. A path is taken
// where it really leads, every link, junction, short name and spelling resolved, and so is each
// folder; the app's own data folder is never one, even inside an allowed folder, in any spelling:
// it is told by what the file system says a folder is, not by its path.
#include "core/data_folder.h"

#include <cstdint>
#include <filesystem>
#include <optional>
#include <string>
#include <vector>

namespace bineye::headless {

using bineye::dataFolder;

// The key of storage.json, the app's settings file, that lists the folders (src-app's
// features/settings/agent-folders.ts writes it)
inline constexpr const char* kFoldersKey = "bineye.agents.folders";

class FolderGuard {
public:
    // `LocalShare`: outside, through a share of this computer, which only its drive's path can
    // allow
    enum class Refusal { None, Outside, ReadOnly, DataFolder, LocalShare };
    // Nothing in it comes from where the path leads: a refusal tells nothing of what is outside
    struct Verdict {
        Refusal refusal = Refusal::None;
        // For `LocalShare` through a drive's own share (`\\host\D$\…`): the same place on the
        // drive, from the path as given
        std::string drive;
        // For `Outside`: the folder of the user's list that the path as given lies in, and
        // whether that folder is gone. The path then leads outside through a link, or the folder
        // was moved: asking to allow it would ask for one allowed already
        std::string allowed;
        bool gone = false;
        // For `Outside`: a file or folder open by its handle whose place the system can't tell
        // (GetFinalPathNameByHandle fails on some virtual volumes): no link is known of
        bool unknown = false;
    };

    void allow(std::vector<std::filesystem::path> read, std::vector<std::filesystem::path> write);
    bool active() const { return active_; }

    // A file open to be read, by where its handle (a HANDLE, a file descriptor) is
    Verdict opened(intptr_t handle, const std::filesystem::path& path) const;
    // A path read from without being opened by the engine: what is there, its size
    Verdict reading(const std::filesystem::path& path) const;
    // A file to be written, existing or not
    Verdict writing(const std::filesystem::path& path) const;
    // A file or folder open to be written in, by where its handle is
    Verdict writingAt(intptr_t handle, const std::filesystem::path& path) const;

private:
    // `real`: where the path leads, none when that can't be told; `given`: the path as given
    Verdict judge(const std::optional<std::filesystem::path>& real,
                  const std::filesystem::path& given, bool write) const;
    Verdict outsideOf(const std::filesystem::path& given) const;

    bool active_ = false;
    std::vector<std::filesystem::path> read_;
    std::vector<std::filesystem::path> write_;
};

const char* refusalName(FolderGuard::Refusal refusal);

// Whether the file system takes names that differ only in case as one, in this folder
bool caselessAt(const std::filesystem::path& folder);

// Why Windows can't have a file of this name: a device's (`CON`, `COM1.txt`), one that ends in a
// dot or a space, which it drops, or one with a colon, which names a stream. False elsewhere
bool reservedName(const std::filesystem::path& name);

} // namespace bineye::headless

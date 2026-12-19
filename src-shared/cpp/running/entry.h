#pragma once
// The file each running BinEye keeps in its data folder, `running/<random>.json`, from its start to
// its end (docs/en/architecture/HOST.md, "A running BinEye's entry"): how bineye-cli and
// `BinEye --mcp` know that a document is open in the app, and where the app listens. Locked while
// BinEye runs, so a free lock means that it's gone, however it ended. It says nothing of a document
// but salted digests. C++17: the desktop app's own sources include it
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace bineye::running {

inline constexpr int kEntryFormat = 1;

// Random bytes from the system, as hexadecimal digits
std::string randomName(size_t bytes = 16);

// A file with a lock on a byte far past its contents: on Windows a lock keeps others from reading
// its range
class LockedFile {
public:
    ~LockedFile();
    LockedFile(const LockedFile&) = delete;
    LockedFile& operator=(const LockedFile&) = delete;
    // A new file, locked; null when it can't be made
    static std::unique_ptr<LockedFile> make(const std::filesystem::path& path);
    // The file's whole contents from now on
    bool write(const std::string& text);

private:
    LockedFile() = default;
    intptr_t handle_ = -1;
};

// This BinEye's own entry. Its calls may come from any thread
class Entry {
public:
    // Null when the data folder can't be written in: BinEye works without one
    static std::unique_ptr<Entry> make(const std::filesystem::path& dataFolder,
                                       const std::string& app);
    // Removes the file
    ~Entry();
    const std::string& id() const { return id_; }
    // Where this BinEye listens; empty while it doesn't
    void listensAt(const std::string& address);
    // What it marks a file by, from the file's tells (identity.h)
    std::vector<std::string> marksOf(const std::vector<std::string>& tells) const;
    // The marks of the files open in it, all of them
    void marked(std::vector<std::string> marks);
    // Both at once, for files that answer promptly: it opens each
    void holds(const std::vector<std::filesystem::path>& files);
    // Leaves the file behind with its lock free, as a BinEye that was killed does: for the tests
    void abandon();

private:
    Entry() = default;
    void write();

    std::mutex mutex_;
    std::filesystem::path path_;
    std::unique_ptr<LockedFile> file_;
    std::string id_;
    std::string app_;
    std::string salt_;
    std::string address_;
    std::vector<std::string> marks_;
};

// Another BinEye's entry, as it was read
struct Running {
    std::string id;
    int format = 0;
    std::string app;
    std::string address;
    std::string salt;
    std::vector<std::string> marks;
    // `tells`: a file's (identity.h)
    bool holds(const std::vector<std::string>& tells) const;
};

// The BinEyes of a data folder that run. An entry whose BinEye is gone is left out, and removed
// with `tidy`
std::vector<Running> runningIn(const std::filesystem::path& dataFolder, bool tidy);

// The data folders this user's BinEyes may have: this program's own first, then those of packages
// whose data the system keeps apart (the Microsoft Store's, the snap's)
std::vector<std::filesystem::path> dataFolders();

// Whether a running BinEye of this user has the file open, by whatever path leads to it
bool openInBinEye(const std::filesystem::path& file);

} // namespace bineye::running

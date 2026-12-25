#ifndef BINEYE_FILE_WRITE_H
#define BINEYE_FILE_WRITE_H

#include <filesystem>
#include <string>

/** Writes a whole file where it is, and why that couldn't be done, as far as the system says it */
namespace FileWrite {

enum class Result {
    done,
    failed,
    fileReadOnly,
    folderReadOnly,
    diskFull,
    // Another program holds the file (Windows only: elsewhere a file held open can be written)
    heldOpen,
};

/** The bytes as they are, without Windows' line ends. A file made for a write that fails is removed */
Result writeWhole(const std::filesystem::path& path, const std::string& bytes);

} // namespace FileWrite

#endif

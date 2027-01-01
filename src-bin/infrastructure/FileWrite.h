#ifndef BINEYE_FILE_WRITE_H
#define BINEYE_FILE_WRITE_H

#include <filesystem>
#include <string>

/** Writes a whole file, and why that couldn't be done, as far as the system says it */
namespace FileWrite {

enum class Result {
    done,
    failed,
    fileReadOnly,
    folderReadOnly,
    diskFull,
    // Another program holds the file, on Windows; elsewhere another BinEye, as only its lock shows
    heldOpen,
    // The file is missing, or holds part of the bytes: the staged file is the only whole one
    stageKept,
    // Another program has changed the file since `was` (FileMark.h): it is as it was
    changed,
};

/**
 * The bytes as they are, without Windows' line ends. They are written beside the file and then put
 * in its place (AtomicFile.h), so a write that fails leaves the old ones. Only in a folder that
 * allows no other file are they written into the file itself. A link stays one: the file it leads
 * to is written. `beside`: where the staged file is, for `stageKept` and for one that couldn't be
 * removed. `was`: what the file was for whoever writes it, compared right before it's replaced;
 * empty: whatever is there
 */
Result writeWhole(const std::filesystem::path& path, const std::string& bytes,
                  std::filesystem::path* beside = nullptr, const std::string& was = {});

} // namespace FileWrite

#endif

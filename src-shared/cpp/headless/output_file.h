#pragma once
// A file the program writes a result into, which gets its name only once it is whole, in the folder
// it was checked in: the folder is opened first, and a folder swapped for a link meanwhile, or
// moved, doesn't move the file.
// - Windows: a hidden file beside it, deleted when the program ends until it is whole, is made and
//   named through the folder's handle. A run that stops, fails or is killed leaves nothing.
// - Linux: a file of no name (O_TMPFILE) in the folder's descriptor, linked under its name there.
//   Nothing is left either.
// - macOS, and a Linux file system without O_TMPFILE: a temporary name made in the folder's
//   descriptor and renamed there, which a killed run leaves.
#include <cstddef>
#include <cstdint>
#include <functional>
#include <string>
#include <string_view>

namespace bineye::headless {

class OutputFile {
public:
    // Why a file can't be written, in the words the script turns into sentences. `Refused`: the
    // place check said no; `BadName`: a name Windows can't have (reservedName); `ReadOnlyFile`: a
    // file to replace that its owner marked read-only, which stays; `Failed`: an error of the
    // system's none of the others is, with its code in `code()`
    enum class Failure {
        None,
        Exists,
        NoFolder,
        IsFolder,
        Denied,
        Locked,
        NoSpace,
        Refused,
        BadName,
        ReadOnlyFile,
        Failed
    };
    // Whether a file or folder open to be written in may be, by its handle (a HANDLE, a file
    // descriptor) and the path it was opened by
    using PlaceCheck = std::function<bool(intptr_t handle, const std::string& path)>;

    OutputFile() = default;
    ~OutputFile();
    OutputFile(const OutputFile&) = delete;
    OutputFile& operator=(const OutputFile&) = delete;

    // `path` is absolute. An existing file stays as it is unless `replace`. `allowed` is asked of
    // the folder and the file once they are open, and again before the file gets its name
    Failure open(const std::string& path, bool replace, PlaceCheck allowed = {});
    Failure write(std::string_view bytes);
    // The bytes written, under the file's own name
    Failure finish();
    uint64_t size() const { return size_; }
    // The system's error code (GetLastError, errno) of the last failure
    long code() const { return code_; }

private:
    void drop();
    Failure failed(long code);

    std::string path_;
    bool replace_ = false;
    uint64_t size_ = 0;
    long code_ = 0;
    intptr_t handle_ = -1;
    intptr_t folder_ = -1;
    PlaceCheck allowed_;
    // Where the bytes are until they're whole: empty for a file with no name (O_TMPFILE)
    std::string temporary_;
};

const char* failureName(OutputFile::Failure failure);

} // namespace bineye::headless

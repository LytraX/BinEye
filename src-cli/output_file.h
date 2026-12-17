#pragma once
// A file the program writes a result into. Its bytes go to a file of no name of its own (Linux), or
// one that is deleted when the program ends (Windows), and it gets its name only once it is whole:
// a run that stops, fails or is killed leaves no part of a file behind. Elsewhere a temporary name
// beside it is used, which a killed run leaves. The folder is opened first and the file named in
// it through that handle, so a folder swapped for a link meanwhile doesn't move it.
#include <cstddef>
#include <cstdint>
#include <functional>
#include <string>
#include <string_view>

namespace bineye::cli {

class OutputFile {
public:
    // Why a file can't be written, in the words the script turns into sentences. `Refused`: the
    // place check said no; `BadName`: a name Windows can't have (reservedName)
    enum class Failure {
        None,
        Exists,
        NoFolder,
        IsFolder,
        Denied,
        Locked,
        NoSpace,
        Refused,
        BadName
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

private:
    void drop();

    std::string path_;
    bool replace_ = false;
    uint64_t size_ = 0;
    intptr_t handle_ = -1;
    intptr_t folder_ = -1;
    PlaceCheck allowed_;
    // Where the bytes are until they're whole: empty for a file with no name (O_TMPFILE)
    std::string temporary_;
};

const char* failureName(OutputFile::Failure failure);

} // namespace bineye::cli

#pragma once
// What a file was when BinEye read or last wrote it, for a Save to tell whether another program has
// changed it since. C++17.
//
// A mark is `<size>:<time>:<hash>`. Files of the same size and time count as the same without a
// look at their bytes. The hash is of the whole file, or with `sampled` of its first, middle and
// last 64 KiB, as a document of gigabytes isn't read for every Save. `file-mark.ts` makes them for
// the web and VS Code, with another hash, and compares them alike.
#include <filesystem>
#include <string>
#include <string_view>

namespace FileMark {

enum class Read { whole, sampled };

// The file's mark now: `was`, when the size and the time are still those. Empty when there is no
// file or nobody can say; without a hash when its bytes can't be read
std::string now(const std::filesystem::path& file, Read how, const std::string& was = {});

// The mark of a file that has just been read or written whole, whose bytes are these
std::string of(const std::filesystem::path& file, std::string_view bytes);

// Whether the bytes of two marks differ: another time alone isn't a change, nor is a mark that
// isn't known
bool isChanged(const std::string& was, const std::string& now);

} // namespace FileMark

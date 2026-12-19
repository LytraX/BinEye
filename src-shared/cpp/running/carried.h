#pragma once
// A message's content that is longer than a message may be (channel.h): it goes by a file in
// `carried/` of the data folder, which only this user can open, and the message says its name. The
// side that reads it removes it at once; what a crash left there goes with the next one. C++17, as
// channel.h
#include <cstddef>
#include <filesystem>
#include <optional>
#include <string>
#include <vector>

namespace bineye::running {

// The longest content that is carried
inline constexpr size_t kMostCarried = 128u << 20;

// Writes the content; its file's name, or none when it's too long or can't be written
std::optional<std::string> carry(const std::filesystem::path& dataFolder,
                                 const std::string& content);
// The content of a file the other side named, which is then gone
std::optional<std::string> takeCarried(const std::filesystem::path& dataFolder,
                                       const std::string& name);
// Removes one nobody read
void dropCarried(const std::filesystem::path& dataFolder, const std::string& name);
// Removes those that a crash left
void sweepCarried(const std::filesystem::path& dataFolder);

} // namespace bineye::running

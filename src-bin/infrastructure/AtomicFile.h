#pragma once
// A file written whole or not at all: the app's storage file (HostStorage) and BitsMixer's chain
// library (bitsmixer/Library) both write through it. C++17.
//
// The bytes go to a temp file in the target's folder (`<target>.<pid>-<n>.tmp`), are flushed to
// the disk, and the temp file is renamed over the target, so a crash or a failure at any point
// leaves the target as it was, never a part of it. A failed write removes its temp file; one a
// killed process leaves behind is its owner's to sweep (a name ending in `.tmp`).
#include <filesystem>
#include <functional>
#include <string>
#include <string_view>

namespace AtomicFile {

// The bytes written to `target` whole. `beforeReplace` runs once the temp file is whole and
// flushed, just before the rename (a test build's pause; nothing otherwise). False, with the
// reason in `error` when it's given, when nothing was replaced.
bool write(const std::filesystem::path& target, std::string_view bytes,
           std::string* error = nullptr, const std::function<void()>& beforeReplace = {});

} // namespace AtomicFile

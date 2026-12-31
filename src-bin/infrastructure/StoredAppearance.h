#pragma once

// Settings' *Appearance* as storage.json has it, for the window that is shown before the page can
// read it. C++17, and nothing to link: its test is the target `stored-appearance-tests`.

#include <string>

namespace Appearance {

enum class Choice { System, Light, Dark };

/// The choice by its name in the storage; a name that isn't one is System
inline Choice choiceNamed(const std::string& name) {
    if (name == "light") return Choice::Light;
    if (name == "dark") return Choice::Dark;
    return Choice::System;
}

/// The key, as the page's `APPEARANCE_KEY`
constexpr const char* KEY = "joy-mode";

/// What the text of storage.json says. The file can have tens of megabytes of sessions, so it's
/// searched and not parsed: its values are strings, in which a quote is escaped, so the key with
/// its quotes and the colon is never inside one. A file without the key is of a BinEye that had
/// only the dark look, and stays dark
inline Choice choiceIn(const std::string& storage) {
    const std::string start = '"' + std::string(KEY) + "\":\"";
    const auto at = storage.find(start);
    if (at == std::string::npos) {
        return storage.find('"') == std::string::npos ? Choice::System : Choice::Dark;
    }
    const auto from = at + start.size();
    return choiceNamed(storage.substr(from, storage.find('"', from) - from));
}

} // namespace Appearance

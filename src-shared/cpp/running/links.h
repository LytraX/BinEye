#pragma once
// The agents' server's side (`BinEye --mcp`): the windows of the running BinEyes, asked all at
// once, each within a time of its own. A connection is kept to each from the first question on, so
// that a window knows when the server ends, and the server hears *Stop* at any moment
#include "window.h"

#include <chrono>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace bineye::running {

struct Answer {
    enum class Outcome {
        // `result` is the window's
        Answered,
        // It's there, and didn't answer within the time
        Late,
        // It closed, or never could be reached
        Gone,
        // It speaks another version of the messages: `app` and `protocol` are its own
        Version,
        // Its user doesn't let agents use BinEye
        Closed
    };
    std::string window;
    Outcome outcome = Outcome::Gone;
    std::string app;
    int protocol = 0;
    // JSON
    std::string result;
    // The window's own files that the result names, by their names there: this server may read them
    std::map<std::string, std::string> files;
};

class Links {
public:
    // `stopped` is called once, on a thread of its own, when the user stops this server's session
    Links(std::filesystem::path dataFolder, std::string app, std::function<void()> stopped);
    ~Links();
    Links(const Links&) = delete;
    Links& operator=(const Links&) = delete;

    // The client's name, for the windows; before the first question
    void setName(const std::string& name);
    // The ids of the BinEyes that run, by their entries
    std::vector<std::string> windows() const;
    // Asks the windows given the same, at once. `given up` is asked now and then while it waits:
    // true ends the wait, and those that haven't answered are late; they're told that nobody waits
    // any more. Given up already, nothing is asked. With `front`, each may come to
    // the front, where this process has that right to give
    std::vector<Answer> ask(const std::vector<std::string>& windows, const std::string& request,
                            std::chrono::milliseconds time, const std::function<bool()>& givenUp,
                            bool front = false);
    // The user let this server in: from now on every window shows its agent, and those opened later
    void connect();
    // The user stopped this server's session: nothing reaches a window any more
    bool stopped() const;

private:
    struct State;
    std::shared_ptr<State> state_;
};

} // namespace bineye::running

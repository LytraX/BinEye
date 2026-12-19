#pragma once
// A BinEye window's side of the agents' connection (docs/en/architecture/HOST.md, "Agents"): its
// entry, and while agents may use BinEye, the pipe their servers connect to. It knows nothing of
// documents: what a server asks goes to the page, whose answer goes back. C++17: the desktop app's
// own sources include it
#include <cstdint>
#include <filesystem>
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace bineye::running {

// The messages' version. Both sides say theirs, and the app's, before anything else
inline constexpr int kProtocol = 1;

// What an agent's server may say its name is, at most: the client's own words
inline constexpr size_t kMostName = 120;

// An agent's server that is connected, with the user's leave
struct Agent {
    std::string session;
    std::string name;
};

// A question of a server's for the page
struct Question {
    uint64_t id = 0;
    std::string session;
    std::string name;
    // JSON
    std::string request;
    // Nobody waits for it now, and its server may ask the same again
    bool isOff = false;
};

class Window {
public:
    // Called on threads of the window's own, never while a call of it is under way: none may wait
    // for a thread that calls the window
    struct Events {
        std::function<void(const Question&)> asked;
        // Its server waits for the answer no longer: it gave up the call, or had no more time
        std::function<void(uint64_t question)> off;
        // Nobody waits for the answer any more: its server ended, or was stopped
        std::function<void(uint64_t question)> gone;
        // The agents connected have changed
        std::function<void()> agents;
    };
    Window(const std::filesystem::path& dataFolder, std::string app, Events events);
    // Ends the connections, and the entry
    ~Window();
    Window(const Window&) = delete;
    Window& operator=(const Window&) = delete;

    // The entry's, empty without one
    std::string id() const;
    // Whether agents may use BinEye: opens the pipe, or closes it with every connection
    void allow(bool on);
    // The files open in it. Given again after each open, save and close: a save that exchanges the
    // file gives it another identity. Returns at once: a file may lie on a drive that is gone,
    // whose system answers only after many seconds
    void holds(const std::vector<std::filesystem::path>& files);
    // The same files are looked at again: another program may have exchanged one
    void lookAgain();
    // The user works in this window now
    void used();

    std::vector<Agent> agents() const;
    // The questions the page hasn't answered and whose servers wait, for one that has just loaded
    std::vector<Question> questions() const;
    // `files`: those of this window that the answer names, each by its name there with its path.
    // The server may read them, whatever folders the user allowed
    void answer(uint64_t question, const std::string& json,
                const std::map<std::string, std::string>& files = {});
    // Ends an agent's session in every window: its server is told, and tells the others by leaving
    void stop(const std::string& session);

    // As a BinEye that was killed: for the tests
    void abandon();
    // What tells a file apart, in place of the system's answer: for the tests, before any `holds`
    void tellsBy(std::function<std::vector<std::string>(const std::filesystem::path&)> tells);

private:
    void endMarks();
    struct State;
    std::shared_ptr<State> state_;
};

} // namespace bineye::running

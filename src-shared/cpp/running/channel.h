#pragma once
// Messages between `BinEye --mcp` and a BinEye window, over a named pipe (Windows) or a Unix
// socket (macOS, Linux) that only the same user can open: a length of four bytes, the lowest
// first, then that much UTF-8 text. C++17: the desktop app's own sources include it
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>

namespace bineye::running {

// The longest message either side takes: one past it ends the connection
inline constexpr size_t kMostMessage = 8u << 20;

class Channel {
public:
    // Takes over a handle or a descriptor that is connected
    explicit Channel(intptr_t handle);
    ~Channel();
    Channel(const Channel&) = delete;
    Channel& operator=(const Channel&) = delete;

    // Null when nobody listens there, or not within the time
    static std::unique_ptr<Channel> connect(const std::string& address, int milliseconds);

    // From any thread. False when it couldn't be sent within the time: the connection is then
    // closed, since a part of it may have gone out
    bool send(std::string_view message, int milliseconds = 5000);
    // Waits for the next message; none once the connection is closed, by either side. For one
    // thread
    std::optional<std::string> receive();
    // From any thread: ends `receive` and `send`. What was sent still reaches the other side
    void close();
    // Windows: the process that made the pipe; 0 elsewhere
    uint32_t listener() const;

private:
    bool transfer(bool write, char* bytes, size_t count, int milliseconds);

    intptr_t handle_ = -1;
    std::mutex sending_;
    std::atomic<bool> over_{false};
    // Windows: an event that ends the waits
    void* closed_ = nullptr;
};

class Listener {
public:
    // `accepted` is called on the listener's own thread. Null when it can't listen
    static std::unique_ptr<Listener> make(std::function<void(std::unique_ptr<Channel>)> accepted);
    // Nobody can connect any more; the channels given stay
    ~Listener();
    Listener(const Listener&) = delete;
    Listener& operator=(const Listener&) = delete;
    const std::string& address() const { return address_; }

private:
    Listener();
    struct State;
    std::unique_ptr<State> state_;
    std::string address_;
};

} // namespace bineye::running

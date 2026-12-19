#include "window.h"

#include "carried.h"
#include "channel.h"
#include "entry.h"
#include "identity.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <list>
#include <map>
#include <mutex>
#include <optional>
#include <thread>
#include <utility>

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace bineye::running {

namespace {

// Questions of one server's under way: it asks one at a time
constexpr size_t kMostQuestions = 16;

int64_t nowMilliseconds() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
               std::chrono::system_clock::now().time_since_epoch())
        .count();
}

std::string dumped(const json& message) {
    return message.dump(-1, ' ', false, json::error_handler_t::replace);
}

std::string textOf(const json& message, const char* name) {
    const auto found = message.find(name);
    return found != message.end() && found->is_string() ? found->get<std::string>() : std::string();
}

// A name cut at a whole character
std::string bounded(std::string name) {
    if (name.size() <= kMostName) return name;
    size_t end = kMostName;
    while (end > 0 && (static_cast<unsigned char>(name[end]) & 0xC0) == 0x80) --end;
    name.resize(end);
    return name;
}

} // namespace

// One server's connection, served by a thread of its own
struct Connection {
    // Let go of by its thread as it ends: the server sees the end only once nothing holds it
    std::shared_ptr<Channel> channel;
    std::thread thread;
    bool ended = false;
    std::string session;
    std::string name;
    bool connected = false;
    // The window's numbers of its questions, with the server's own
    std::map<uint64_t, std::pair<int64_t, Question>> questions;
    // The contents it was sent by files (carried.h): whatever it didn't read goes as it ends
    std::vector<std::string> carried;
};

// Works out the marks of the open files, on a thread of its own that nobody waits for: the system
// may take long over one file. It holds this alone, so the window, and the program, may end first
struct Marker {
    std::mutex mutex;
    std::condition_variable wake;
    // Null once the window ends. Used only with the mutex held
    Entry* entry = nullptr;
    std::vector<fs::path> files;
    // Counts the lists given, and the looks asked for
    uint64_t wanted = 0;
    bool started = false;
    std::function<std::vector<std::string>(const fs::path&)> tells = tellsOf;

    static void ask(const std::shared_ptr<Marker>& its, const std::vector<fs::path>* files);
    static void work(const std::shared_ptr<Marker>& its);
};

void Marker::ask(const std::shared_ptr<Marker>& its, const std::vector<fs::path>* files) {
    {
        std::lock_guard<std::mutex> lock(its->mutex);
        if (!its->entry) return;
        if (files) its->files = *files;
        if (its->files.empty() && !its->started) return;
        ++its->wanted;
        if (!std::exchange(its->started, true)) std::thread([its] { work(its); }).detach();
    }
    its->wake.notify_all();
}

void Marker::work(const std::shared_ptr<Marker>& its) {
    uint64_t seen = 0;
    std::map<fs::path, std::vector<std::string>> known;
    std::unique_lock<std::mutex> lock(its->mutex);
    for (;;) {
        its->wake.wait(lock, [&] { return !its->entry || its->wanted != seen; });
        if (!its->entry) return;
        seen = its->wanted;
        const std::vector<fs::path> files = its->files;
        for (auto at = known.begin(); at != known.end();) {
            const bool open = std::find(files.begin(), files.end(), at->first) != files.end();
            at = open ? std::next(at) : known.erase(at);
        }
        // What is known of these files stands until each is looked at: one that takes long leaves
        // the others marked, and a file that was closed has no mark from now on
        const auto tell = [&] {
            std::vector<std::string> marks;
            for (const fs::path& file : files) {
                const auto found = known.find(file);
                if (found != known.end())
                    marks.insert(marks.end(), found->second.begin(), found->second.end());
            }
            its->entry->marked(std::move(marks));
        };
        tell();
        // Those without a mark first
        std::vector<fs::path> order = files;
        std::stable_partition(order.begin(), order.end(),
                              [&](const fs::path& file) { return known.count(file) == 0; });
        for (const fs::path& file : order) {
            lock.unlock();
            const std::vector<std::string> tells = its->tells(file);
            lock.lock();
            if (!its->entry) return;
            // A newer list is gone through from its start
            if (its->wanted != seen) {
                const bool open =
                    std::find(its->files.begin(), its->files.end(), file) != its->files.end();
                if (open && !known.count(file)) known[file] = its->entry->marksOf(tells);
                break;
            }
            known[file] = its->entry->marksOf(tells);
            tell();
        }
    }
}

struct Window::State {
    mutable std::mutex mutex;
    Events events;
    fs::path dataFolder;
    std::string app;
    std::unique_ptr<Entry> entry;
    std::unique_ptr<Listener> listener;
    std::shared_ptr<Marker> marker = std::make_shared<Marker>();
    std::list<std::shared_ptr<Connection>> connections;
    uint64_t nextQuestion = 1;
    int64_t usedAt = nowMilliseconds();
    // One change of the switch at a time
    std::mutex switching;

    void accepted(std::unique_ptr<Channel> channel);
    void serve(const std::shared_ptr<Connection>& its);
    void received(const std::shared_ptr<Connection>& its, Channel& channel, const json& message);
    void end(std::list<std::shared_ptr<Connection>> ending);
    std::list<std::shared_ptr<Connection>> taken(bool all);
};

// The connections that have ended, or all of them, taken from the list
std::list<std::shared_ptr<Connection>> Window::State::taken(bool all) {
    std::lock_guard<std::mutex> lock(mutex);
    std::list<std::shared_ptr<Connection>> gone;
    for (auto at = connections.begin(); at != connections.end();) {
        const auto next = std::next(at);
        if (all || (*at)->ended) gone.splice(gone.end(), connections, at);
        at = next;
    }
    return gone;
}

void Window::State::end(std::list<std::shared_ptr<Connection>> ending) {
    for (const auto& one : ending) {
        std::lock_guard<std::mutex> lock(mutex);
        if (one->channel) one->channel->close();
    }
    for (const auto& one : ending) one->thread.join();
}

void Window::State::accepted(std::unique_ptr<Channel> channel) {
    end(taken(false));
    auto connection = std::make_shared<Connection>();
    connection->channel = std::move(channel);
    std::lock_guard<std::mutex> lock(mutex);
    connection->thread = std::thread([this, connection] { serve(connection); });
    connections.push_back(std::move(connection));
}

void Window::State::serve(const std::shared_ptr<Connection>& its) {
    std::shared_ptr<Channel> channel;
    {
        std::lock_guard<std::mutex> lock(mutex);
        channel = its->channel;
    }
    // The server speaks first: its version, the app's, and who it works for
    if (const std::optional<std::string> first = channel->receive()) {
        const json hello = json::parse(*first, nullptr, false);
        const bool known = hello.is_object() && hello.contains("bineye");
        if (known) {
            std::string id;
            {
                std::lock_guard<std::mutex> lock(mutex);
                its->session = textOf(hello, "session");
                its->name = bounded(textOf(hello, "name"));
                if (entry) id = entry->id();
            }
            channel->send(dumped({{"bineye", kProtocol}, {"app", app}, {"window", id}}));
            // Another version's server reads that, says it in words, and goes
            if (hello["bineye"] == kProtocol) {
                while (const std::optional<std::string> text = channel->receive()) {
                    const json message = json::parse(*text, nullptr, false);
                    if (message.is_object()) received(its, *channel, message);
                }
            }
        }
    }
    channel->close();
    std::vector<uint64_t> left;
    std::vector<std::string> carried;
    bool shown = false;
    {
        std::lock_guard<std::mutex> lock(mutex);
        for (const auto& [id, question] : its->questions) left.push_back(id);
        its->questions.clear();
        carried.swap(its->carried);
        shown = std::exchange(its->connected, false);
        its->ended = true;
        its->channel.reset();
    }
    channel.reset();
    for (const std::string& name : carried) dropCarried(dataFolder, name);
    for (const uint64_t id : left) events.gone(id);
    if (shown) events.agents();
}

void Window::State::received(const std::shared_ptr<Connection>& its, Channel& channel,
                             const json& message) {
    if (message.value("connected", json()) == true) {
        {
            std::lock_guard<std::mutex> lock(mutex);
            if (std::exchange(its->connected, true)) return;
        }
        events.agents();
        return;
    }
    if (const auto off = message.find("off"); off != message.end() && off->is_number_integer()) {
        std::optional<uint64_t> question;
        {
            std::lock_guard<std::mutex> lock(mutex);
            for (auto& [id, one] : its->questions) {
                if (one.first != off->get<int64_t>()) continue;
                one.second.isOff = true;
                question = id;
            }
        }
        if (question) events.off(*question);
        return;
    }
    const auto ask = message.find("ask");
    json sent = message.value("request", json());
    if (const std::string name = textOf(message, "carried"); !name.empty()) {
        if (const auto content = takeCarried(dataFolder, name))
            sent = json::parse(*content, nullptr, false);
        // Told, rather than left to wait
        if (!sent.is_object() && ask != message.end())
            channel.send(dumped({{"answer", *ask}, {"result", nullptr}}));
    }
    const json* request = &sent;
    if (ask == message.end() || !ask->is_number_integer() || !request->is_object()) return;
    const auto number = ask->get<int64_t>();
    // What the window knows itself, whatever the page does
    if (textOf(*request, "type") == "about") {
        int64_t used = 0;
        {
            std::lock_guard<std::mutex> lock(mutex);
            used = usedAt;
        }
        channel.send(dumped({{"answer", number}, {"result", {{"used", used}}}}));
        return;
    }
    Question question;
    {
        std::lock_guard<std::mutex> lock(mutex);
        if (its->questions.size() >= kMostQuestions) return;
        question = {nextQuestion++, its->session, its->name, dumped(*request), false};
        its->questions[question.id] = {number, question};
    }
    events.asked(question);
}

Window::Window(const fs::path& dataFolder, std::string app, Events events)
    : state_(std::make_shared<State>()) {
    state_->events = std::move(events);
    state_->dataFolder = dataFolder;
    sweepCarried(dataFolder);
    state_->app = std::move(app);
    state_->entry = Entry::make(dataFolder, state_->app);
    state_->marker->entry = state_->entry.get();
}

Window::~Window() {
    endMarks();
    allow(false);
}

void Window::endMarks() {
    {
        std::lock_guard<std::mutex> lock(state_->marker->mutex);
        state_->marker->entry = nullptr;
    }
    state_->marker->wake.notify_all();
}

std::string Window::id() const {
    std::lock_guard<std::mutex> lock(state_->mutex);
    return state_->entry ? state_->entry->id() : std::string();
}

void Window::allow(bool on) {
    State& state = *state_;
    std::lock_guard<std::mutex> one(state.switching);
    if (on == (state.listener != nullptr)) return;
    if (on) {
        // Nobody finds it but by the entry
        if (!state.entry) return;
        state.listener = Listener::make(
            [&state](std::unique_ptr<Channel> channel) { state.accepted(std::move(channel)); });
        if (state.listener) state.entry->listensAt(state.listener->address());
        return;
    }
    if (state.entry) state.entry->listensAt({});
    state.listener.reset();
    state.end(state.taken(true));
}

void Window::holds(const std::vector<fs::path>& files) {
    Marker::ask(state_->marker, &files);
}

void Window::lookAgain() {
    Marker::ask(state_->marker, nullptr);
}

void Window::tellsBy(std::function<std::vector<std::string>(const fs::path&)> tells) {
    state_->marker->tells = std::move(tells);
}

void Window::used() {
    std::lock_guard<std::mutex> lock(state_->mutex);
    state_->usedAt = nowMilliseconds();
}

std::vector<Agent> Window::agents() const {
    std::lock_guard<std::mutex> lock(state_->mutex);
    std::vector<Agent> all;
    for (const auto& one : state_->connections) {
        if (one->connected) all.push_back({one->session, one->name});
    }
    return all;
}

std::vector<Question> Window::questions() const {
    std::lock_guard<std::mutex> lock(state_->mutex);
    std::vector<Question> all;
    for (const auto& one : state_->connections) {
        for (const auto& [id, question] : one->questions) {
            if (!question.second.isOff) all.push_back(question.second);
        }
    }
    std::sort(all.begin(), all.end(),
              [](const Question& a, const Question& b) { return a.id < b.id; });
    return all;
}

void Window::answer(uint64_t question, const std::string& text,
                    const std::map<std::string, std::string>& files) {
    std::shared_ptr<Connection> its;
    std::shared_ptr<Channel> asker;
    int64_t number = 0;
    {
        std::lock_guard<std::mutex> lock(state_->mutex);
        for (const auto& one : state_->connections) {
            const auto found = one->questions.find(question);
            if (found == one->questions.end()) continue;
            its = one;
            asker = one->channel;
            number = found->second.first;
            one->questions.erase(found);
            break;
        }
    }
    if (!asker) return;
    json result = json::parse(text, nullptr, false);
    if (result.is_discarded()) result = nullptr;
    json message{{"answer", number}};
    if (!files.empty()) message["files"] = files;
    if (text.size() > kMostMessage / 2) {
        // Past what a message may hold. One that can't be carried is told as none, rather than left
        // to be waited for
        const auto name = carry(state_->dataFolder, dumped(result));
        if (name) {
            message["carried"] = *name;
            std::lock_guard<std::mutex> lock(state_->mutex);
            if (its->carried.size() > 8) its->carried.erase(its->carried.begin());
            its->carried.push_back(*name);
        } else {
            message["result"] = nullptr;
        }
    } else {
        message["result"] = std::move(result);
    }
    asker->send(dumped(message));
}

void Window::stop(const std::string& session) {
    std::vector<std::shared_ptr<Channel>> its;
    {
        std::lock_guard<std::mutex> lock(state_->mutex);
        for (const auto& one : state_->connections) {
            if (one->session == session && one->channel) its.push_back(one->channel);
        }
    }
    for (const auto& channel : its) {
        channel->send(dumped({{"stop", true}}), 1000);
        channel->close();
    }
}

void Window::abandon() {
    endMarks();
    if (state_->entry) state_->entry->abandon();
    allow(false);
}

} // namespace bineye::running

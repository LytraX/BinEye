#include "links.h"

#include "carried.h"
#include "channel.h"
#include "entry.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <condition_variable>
#include <map>
#include <mutex>
#include <optional>
#include <thread>
#include <utility>

#ifdef _WIN32
#include <windows.h>
#endif

namespace fs = std::filesystem;
using json = nlohmann::json;
using namespace std::chrono_literals;

namespace bineye::running {

using Clock = std::chrono::steady_clock;

namespace {

// How long a window that is there may take to be reached
constexpr int kConnectTime = 2000;
// How long after the switch was turned on a window may not listen yet (src-bin/agents/AgentHost.cpp
// looks at the settings every second)
constexpr auto kSwitchTime = 3s;
// How often the windows opened since are looked for
constexpr auto kLookTime = 1s;

std::string dumped(const json& message) {
    return message.dump(-1, ' ', false, json::error_handler_t::replace);
}

} // namespace

// What a window answered: JSON, and the files it names
struct Told {
    std::string result;
    std::map<std::string, std::string> files;
};

// The connection to one window, served by a thread of its own
struct Link {
    enum class State { Connecting, Ready, Version, Over };
    std::string window;
    std::string address;
    State state = State::Connecting;
    // Let go of by the thread that serves it as it ends: the other side sees the end only once
    // nothing here holds it
    std::shared_ptr<Channel> channel;
    std::thread thread;
    std::string app;
    int protocol = 0;
    bool shown = false;
    // By the question's number: none until it's there
    std::map<int64_t, std::optional<Told>> answers;
};

struct Links::State {
    mutable std::mutex mutex;
    std::condition_variable changed;
    fs::path dataFolder;
    std::string app;
    std::string session = randomName();
    std::string name;
    std::function<void()> onStopped;
    std::map<std::string, std::shared_ptr<Link>> links;
    // Ended, with a thread to join
    std::vector<std::shared_ptr<Link>> over;
    int64_t nextQuestion = 1;
    bool connected = false;
    bool stopped = false;
    bool ending = false;
    std::thread looking;

    std::shared_ptr<Link> linkTo(const Running& entry);
    void serve(const std::shared_ptr<Link>& link);
    void show(const std::shared_ptr<Link>& link);
    void stopAll();
    void joinOver();
    void look();
};

// With the mutex held
std::shared_ptr<Link> Links::State::linkTo(const Running& entry) {
    auto& link = links[entry.id];
    if (link && link->state != Link::State::Over && link->address == entry.address) return link;
    if (link) {
        if (link->channel) link->channel->close();
        over.push_back(link);
    }
    link = std::make_shared<Link>();
    link->window = entry.id;
    link->address = entry.address;
    link->thread = std::thread([this, link] { serve(link); });
    return link;
}

void Links::State::serve(const std::shared_ptr<Link>& link) {
    std::shared_ptr<Channel> channel = Channel::connect(link->address, kConnectTime);
    std::string hello;
    {
        std::lock_guard<std::mutex> lock(mutex);
        if (ending || stopped) channel.reset();
        link->channel = channel;
        hello = dumped({{"bineye", kProtocol}, {"app", app}, {"session", session}, {"name", name}});
    }
    if (channel && channel->send(hello)) {
        if (const std::optional<std::string> first = channel->receive()) {
            const json its = json::parse(*first, nullptr, false);
            std::unique_lock<std::mutex> lock(mutex);
            if (its.is_object()) {
                if (const auto version = its.find("bineye");
                    version != its.end() && version->is_number_integer())
                    link->protocol = version->get<int>();
                if (const auto version = its.find("app");
                    version != its.end() && version->is_string())
                    link->app = version->get<std::string>();
            }
            const bool ours = link->protocol == kProtocol;
            link->state = ours ? Link::State::Ready : Link::State::Version;
            const bool tell = ours && connected;
            lock.unlock();
            changed.notify_all();
            // Stays in the list as one that can't be talked to, so that it isn't tried over and
            // over
            if (!ours) {
                lock.lock();
                link->channel.reset();
                return;
            }
            if (tell) show(link);
        }
        while (const std::optional<std::string> text = channel->receive()) {
            const json message = json::parse(*text, nullptr, false);
            if (!message.is_object()) continue;
            if (message.value("stop", json()) == true) {
                stopAll();
                continue;
            }
            const auto answer = message.find("answer");
            if (answer == message.end() || !answer->is_number_integer()) continue;
            Told told;
            if (const auto name = message.find("carried");
                name != message.end() && name->is_string()) {
                const auto content = takeCarried(dataFolder, name->get<std::string>());
                told.result = content ? *content : "null";
            } else {
                told.result = dumped(message.value("result", json()));
            }
            if (const auto files = message.find("files");
                files != message.end() && files->is_object()) {
                for (const auto& [id, path] : files->items()) {
                    if (path.is_string()) told.files[id] = path.get<std::string>();
                }
            }
            {
                std::lock_guard<std::mutex> lock(mutex);
                // Nobody waits for one that came late
                const auto waiting = link->answers.find(answer->get<int64_t>());
                if (waiting == link->answers.end()) continue;
                waiting->second = std::move(told);
            }
            changed.notify_all();
        }
    }
    {
        std::lock_guard<std::mutex> lock(mutex);
        link->state = Link::State::Over;
        link->channel.reset();
    }
    changed.notify_all();
}

void Links::State::show(const std::shared_ptr<Link>& link) {
    std::shared_ptr<Channel> channel;
    {
        std::lock_guard<std::mutex> lock(mutex);
        if (link->state != Link::State::Ready || std::exchange(link->shown, true)) return;
        channel = link->channel;
    }
    channel->send(dumped({{"connected", true}}));
}

void Links::State::stopAll() {
    std::vector<std::shared_ptr<Channel>> channels;
    {
        std::lock_guard<std::mutex> lock(mutex);
        if (std::exchange(stopped, true)) return;
        for (const auto& [id, link] : links) {
            if (link->channel) channels.push_back(link->channel);
        }
    }
    for (const auto& channel : channels) channel->close();
    changed.notify_all();
    if (onStopped) onStopped();
}

void Links::State::joinOver() {
    std::vector<std::shared_ptr<Link>> done;
    {
        std::lock_guard<std::mutex> lock(mutex);
        done.swap(over);
    }
    for (const auto& link : done) link->thread.join();
}

// Finds the windows opened since, so that each shows the agent
void Links::State::look() {
    for (;;) {
        const std::vector<Running> entries = runningIn(dataFolder, true);
        std::vector<std::shared_ptr<Link>> ready;
        {
            std::unique_lock<std::mutex> lock(mutex);
            if (ending || stopped) return;
            for (const Running& entry : entries) {
                if (entry.address.empty()) continue;
                const auto link = linkTo(entry);
                if (link->state == Link::State::Ready && !link->shown) ready.push_back(link);
            }
        }
        for (const auto& link : ready) show(link);
        joinOver();
        std::unique_lock<std::mutex> lock(mutex);
        if (changed.wait_for(lock, kLookTime, [this] { return ending || stopped; })) return;
    }
}

Links::Links(fs::path dataFolder, std::string app, std::function<void()> stopped)
    : state_(std::make_shared<State>()) {
    state_->dataFolder = std::move(dataFolder);
    state_->app = std::move(app);
    sweepCarried(state_->dataFolder);
    state_->onStopped = std::move(stopped);
}

Links::~Links() {
    State& state = *state_;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        state.ending = true;
    }
    state.changed.notify_all();
    if (state.looking.joinable()) state.looking.join();
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        for (const auto& [id, link] : state.links) {
            if (link->channel) link->channel->close();
            state.over.push_back(link);
        }
        state.links.clear();
    }
    state.joinOver();
}

void Links::setName(const std::string& name) {
    std::lock_guard<std::mutex> lock(state_->mutex);
    state_->name = name;
}

std::vector<std::string> Links::windows() const {
    std::vector<std::string> ids;
    for (const Running& entry : runningIn(state_->dataFolder, true)) ids.push_back(entry.id);
    return ids;
}

void Links::connect() {
    State& state = *state_;
    std::lock_guard<std::mutex> lock(state.mutex);
    if (state.stopped || std::exchange(state.connected, true)) return;
    state.looking = std::thread([&state] { state.look(); });
}

bool Links::stopped() const {
    std::lock_guard<std::mutex> lock(state_->mutex);
    return state_->stopped;
}

std::vector<Answer> Links::ask(const std::vector<std::string>& windows, const std::string& request,
                               std::chrono::milliseconds time, const std::function<bool()>& givenUp,
                               bool front) {
    State& state = *state_;
    state.joinOver();
    const auto started = Clock::now();
    struct Asked {
        Answer answer;
        std::shared_ptr<Link> link;
        int64_t number = 0;
        bool done = false;
        // The request's file, when it went by one
        std::string carried;
    };
    std::vector<Asked> all;
    for (const std::string& window : windows) {
        Asked asked;
        asked.answer.window = window;
        all.push_back(std::move(asked));
    }
    const bool isLong = request.size() > kMostMessage / 2;
    const json body = isLong ? json() : json::parse(request);
    const auto finish = [](Asked& asked, Answer::Outcome outcome) {
        asked.answer.outcome = outcome;
        asked.done = true;
    };
    // With the mutex held: takes the answer, when it's there
    const auto answered = [&finish](Asked& asked) {
        if (!asked.number) return;
        const auto found = asked.link->answers.find(asked.number);
        if (found == asked.link->answers.end() || !found->second) return;
        asked.answer.result = std::move(found->second->result);
        asked.answer.files = std::move(found->second->files);
        finish(asked, Answer::Outcome::Answered);
    };
    for (;;) {
        if (givenUp && givenUp()) break;
        // Those that aren't linked yet: they may have opened their pipe only now
        const bool unlinked = std::any_of(
            all.begin(), all.end(), [](const Asked& asked) { return !asked.done && !asked.link; });
        if (unlinked) {
            const std::vector<Running> entries = runningIn(state.dataFolder, false);
            std::lock_guard<std::mutex> lock(state.mutex);
            for (Asked& asked : all) {
                if (asked.done || asked.link) continue;
                const auto entry =
                    std::find_if(entries.begin(), entries.end(),
                                 [&](const Running& one) { return one.id == asked.answer.window; });
                if (entry == entries.end()) {
                    finish(asked, Answer::Outcome::Gone);
                } else if (!entry->address.empty() && !state.stopped) {
                    asked.link = state.linkTo(*entry);
                } else if (state.stopped || Clock::now() - started >= kSwitchTime) {
                    asked.answer.app = entry->app;
                    finish(asked, Answer::Outcome::Closed);
                }
            }
        }
        // Those that are ready are asked, each once
        std::vector<std::pair<std::shared_ptr<Channel>, std::string>> sends;
        {
            std::lock_guard<std::mutex> lock(state.mutex);
            for (Asked& asked : all) {
                if (asked.done || !asked.link) continue;
                Link& link = *asked.link;
                asked.answer.app = link.app;
                asked.answer.protocol = link.protocol;
                answered(asked);
                if (asked.done) continue;
                if (link.state == Link::State::Version) {
                    finish(asked, Answer::Outcome::Version);
                } else if (link.state == Link::State::Over) {
                    finish(asked, Answer::Outcome::Gone);
                } else if (link.state == Link::State::Ready && !asked.number) {
                    asked.number = state.nextQuestion++;
                    link.answers[asked.number] = std::nullopt;
                    json message{{"ask", asked.number}};
                    if (isLong) {
                        asked.carried = carry(state.dataFolder, request).value_or(std::string());
                        // Without a file, the window answers that it got nothing
                        message["carried"] = asked.carried.empty() ? "none" : asked.carried;
                    } else {
                        message["request"] = body;
                    }
                    sends.emplace_back(link.channel, dumped(message));
                }
            }
        }
        for (const auto& [channel, message] : sends) {
#ifdef _WIN32
            // The client started this process by its user's act, so it may have the right to bring
            // a window to the front, which it can pass on
            if (front) AllowSetForegroundWindow(channel->listener());
#else
            (void)front;
#endif
            channel->send(message);
        }
        const bool waiting =
            std::any_of(all.begin(), all.end(), [](const Asked& asked) { return !asked.done; });
        if (!waiting || Clock::now() - started >= time) break;
        if (!sends.empty()) continue;
        std::unique_lock<std::mutex> lock(state.mutex);
        state.changed.wait_for(lock, 50ms);
    }
    std::vector<Answer> answers;
    std::vector<std::pair<std::shared_ptr<Channel>, int64_t>> off;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        for (Asked& asked : all) {
            // One that came since the last look counts: what it tells of may be done
            if (!asked.done) answered(asked);
            if (!asked.done) {
                asked.answer.outcome = Answer::Outcome::Late;
                if (asked.number && asked.link->channel)
                    off.emplace_back(asked.link->channel, asked.number);
            }
            if (asked.link && asked.number) asked.link->answers.erase(asked.number);
            answers.push_back(std::move(asked.answer));
        }
    }
    for (const auto& [channel, number] : off) channel->send(dumped({{"off", number}}));
    for (const Asked& asked : all) dropCarried(state.dataFolder, asked.carried);
    return answers;
}

} // namespace bineye::running

// The entries of running BinEyes and the agents' connection, without a page: first each rule by
// itself, then a seeded run of windows and servers against a simple model. `running-tests [seed]
// [steps]`: prints each failed check, exits 0 when all pass.
#include "carried.h"
#include "channel.h"
#include "entry.h"
#include "identity.h"
#include "links.h"
#include "settings.h"
#include "window.h"

#include "../../../../src-bin/infrastructure/AtomicFile.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <map>
#include <memory>
#include <mutex>
#include <random>
#include <set>
#include <string>
#include <thread>
#include <vector>

#ifdef _WIN32
#include <share.h>
#endif

namespace fs = std::filesystem;
using json = nlohmann::json;
using namespace bineye::running;
using namespace std::chrono_literals;
using Clock = std::chrono::steady_clock;

static int failures = 0;
static int checks = 0;

static bool check(bool ok, const std::string& what) {
    ++checks;
    if (!ok) {
        ++failures;
        std::printf("FAIL  %s\n", what.c_str());
        std::fflush(stdout);
    }
    return ok;
}

// What other threads bring about, waited for: true as soon as it holds
template <typename Holds>
static bool soon(Holds holds, std::chrono::milliseconds time = 6s) {
    for (const auto end = Clock::now() + time; Clock::now() < end;) {
        if (holds()) return true;
        std::this_thread::sleep_for(5ms);
    }
    return holds();
}

static void put(const fs::path& path, const std::string& text) {
    std::ofstream(path, std::ios::binary) << text;
}

static std::string get(const fs::path& path) {
    std::ifstream file(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
}

// As the app saves: a new file exchanged with the old one
static void save(const fs::path& path, const std::string& text) {
    const fs::path part = fs::path(path) += ".new";
    put(part, text);
    fs::rename(part, path);
}

static bool openIn(const fs::path& data, const fs::path& file) {
    const auto tells = tellsOf(file);
    for (const Running& one : runningIn(data, false)) {
        if (one.holds(tells)) return true;
    }
    return false;
}

// A window whose page answers at once, unless it's told to be busy
struct TestWindow {
    std::mutex mutex;
    std::set<uint64_t> unanswered;
    std::set<uint64_t> off;
    std::set<uint64_t> gone;
    std::atomic<bool> busy{false};
    std::vector<fs::path> files;
    bool listens = false;
    // Last: its events use the rest
    std::unique_ptr<Window> window;

    explicit TestWindow(const fs::path& data, const std::string& app = "1.0.0") {
        Window::Events events;
        events.asked = [this](const Question& question) {
            {
                std::lock_guard<std::mutex> lock(mutex);
                unanswered.insert(question.id);
            }
            if (!busy) reply(question.id, R"({"echo":)" + question.request + "}");
        };
        events.off = [this](uint64_t id) {
            std::lock_guard<std::mutex> lock(mutex);
            off.insert(id);
        };
        events.gone = [this](uint64_t id) {
            std::lock_guard<std::mutex> lock(mutex);
            unanswered.erase(id);
            gone.insert(id);
        };
        events.agents = [] {};
        window = std::make_unique<Window>(data, app, std::move(events));
    }
    ~TestWindow() { window.reset(); }
    void reply(uint64_t id, const std::string& text) {
        {
            std::lock_guard<std::mutex> lock(mutex);
            unanswered.erase(id);
        }
        // Null while the constructor runs: nobody can ask yet
        window->answer(id, text);
    }
    std::set<std::string> shows() const {
        std::set<std::string> names;
        for (const Agent& agent : window->agents()) names.insert(agent.name);
        return names;
    }
};

static const std::function<bool()> kNever = [] { return false; };

static void entryRules(const fs::path& root) {
    const fs::path data = root / "entries";
    const fs::path running = data / "running";
    const fs::path file = root / "One.bineye";
    put(file, "one");
    {
        auto entry = Entry::make(data, "4.3.0");
        check(entry != nullptr, "an entry is made in a data folder that isn't there yet");
        check(!openIn(data, file), "a file nobody opened isn't open");
        entry->holds({file});
        check(openIn(data, file), "a file it holds is open");
        const std::string text = get(running / (entry->id() + ".json"));
        check(text.find("One") == std::string::npos, "the entry doesn't say a file's name");
        check(text.find(root.filename().string()) == std::string::npos, "nor its folder");
        check(openIn(data, root / "." / "entries" / ".." / "One.bineye"), "by a path with ..");
#ifdef _WIN32
        check(openIn(data, root / "ONE.BINEYE"), "by a path in another case");
        check(openIn(data, fs::path(L"\\\\?\\" + file.wstring())), "by a path with its prefix");
#endif
        std::error_code error;
        fs::create_hard_link(file, root / "hard.bineye", error);
        if (!error) check(openIn(data, root / "hard.bineye"), "by a hard link");
        save(file, "two");
        check(openIn(data, file), "a file exchanged by another program, by its path");
        entry->holds({file});
        fs::remove(root / "hard.bineye", error);
        fs::create_hard_link(file, root / "hard.bineye", error);
        if (!error) check(openIn(data, root / "hard.bineye"), "after a save, by its new identity");
        fs::remove(file);
        check(openIn(data, file), "a file that was deleted, by its path");
        put(file, "three");
        entry->holds({});
        check(!openIn(data, file), "closed, it isn't open");

        // Entries that aren't: none is taken for a BinEye
        put(running / "unlocked.json", "{}");
        put(running / "note.txt", "not an entry");
        {
            const auto foreign = LockedFile::make(running / "foreign.json");
            foreign->write("{\"format\":1,\"files\":[");
            check(runningIn(data, false).size() == 1, "half of one, locked, is no BinEye");
            check(fs::exists(running / "unlocked.json"), "nothing is removed unless asked");
            check(runningIn(data, true).size() == 1, "the living one stays");
            check(!fs::exists(running / "unlocked.json"), "one with a free lock is removed");
            check(fs::exists(running / "foreign.json"), "a locked one isn't");
        }
        entry->abandon();
        check(runningIn(data, false).empty(), "a BinEye that was killed doesn't run");
    }
    // A newer format: what is known of it is used. Its seal is the same as ours
    {
        auto entry = Entry::make(data, "9.9.9");
        entry->holds({file});
        const std::string text = get(running / (entry->id() + ".json"));
        check(text.find("\"format\":1") != std::string::npos, "the entry says its format");
    }
    check(runningIn(data, true).empty(), "an ended BinEye leaves nothing");

    // Rewritten while it's read: never half of one, never none
    {
        auto entry = Entry::make(data, "4.3.0");
        entry->holds({file});
        std::atomic<bool> over{false};
        std::thread writer([&] {
            for (int i = 0; !over; ++i)
                entry->holds(i % 2 ? std::vector<fs::path>{file}
                                   : std::vector<fs::path>{file, root, data, running});
        });
        int missed = 0;
        for (int i = 0; i < 2000; ++i) missed += openIn(data, file) ? 0 : 1;
        over = true;
        writer.join();
        check(missed == 0, "read while it's rewritten: missed " + std::to_string(missed));
    }
}

static void channelRules() {
    std::mutex mutex;
    std::vector<std::unique_ptr<Channel>> accepted;
    auto listener = Listener::make([&](std::unique_ptr<Channel> channel) {
        std::lock_guard<std::mutex> lock(mutex);
        accepted.push_back(std::move(channel));
    });
    if (!check(listener != nullptr, "it listens")) return;
    auto client = Channel::connect(listener->address(), 1000);
    if (!check(client != nullptr, "a client connects")) return;
    check(soon([&] {
              std::lock_guard<std::mutex> lock(mutex);
              return accepted.size() == 1;
          }),
          "and is accepted");
    Channel& window = *accepted.front();
    std::string big(3u << 20, 'x');
    std::thread sender([&] {
        client->send("");
        client->send("one");
        client->send(big);
    });
    check(window.receive() == std::string(), "an empty message");
    check(window.receive() == std::string("one"), "a short one");
    check(window.receive() == big, "one longer than the pipe holds");
    sender.join();
    check(!client->send(std::string(kMostMessage + 1, 'x')), "one past the limit isn't sent");
    // Both ways at once
    std::thread both([&] {
        for (int i = 0; i < 200; ++i) client->send(std::string(5000, 'c'));
    });
    std::thread back([&] {
        for (int i = 0; i < 200; ++i) window.send(std::string(5000, 'w'));
    });
    int there = 0;
    std::thread reader([&] {
        for (int i = 0; i < 200; ++i) there += window.receive() ? 1 : 0;
    });
    int here = 0;
    for (int i = 0; i < 200; ++i) here += client->receive() ? 1 : 0;
    both.join();
    back.join();
    reader.join();
    check(there == 200 && here == 200, "messages both ways at once");
    window.send("last words");
    accepted.clear();
    check(client->receive() == std::string("last words"), "what was sent before the end arrives");
    check(!client->receive(), "then the end");

    auto other = Channel::connect(listener->address(), 1000);
    check(soon([&] {
              std::lock_guard<std::mutex> lock(mutex);
              return accepted.size() == 1;
          }),
          "another client");
    const auto before = Clock::now();
    // Nobody reads: the pipe fills
    check(!other->send(big, 300), "a side that doesn't read doesn't hold the other");
    check(Clock::now() - before < 3s, "past its time");
    const std::string address = listener->address();
    listener.reset();
    check(!Channel::connect(address, 200), "nobody connects once it has ended");
}

static void connectionRules(const fs::path& root) {
    const fs::path data = root / "connections";
    TestWindow first(data), second(data);
    std::atomic<int> stops{0};
    auto links = std::make_unique<Links>(data, "1.0.0", [&] { ++stops; });
    links->setName("Agent");
    check(links->windows().size() == 2, "both windows are found with the switch off");
    const auto start = Clock::now();
    auto answers = links->ask(links->windows(), R"({"type":"x"})", 10s, kNever);
    check(answers.size() == 2 && answers[0].outcome == Answer::Outcome::Closed &&
              answers[1].outcome == Answer::Outcome::Closed,
          "with the switch off nothing answers");
    check(Clock::now() - start < 5s, "and that is told well before the time is over");

    first.window->allow(true);
    second.window->allow(true);
    answers = links->ask(links->windows(), R"({"type":"x","n":7})", 10s, kNever);
    check(answers.size() == 2 && answers[0].outcome == Answer::Outcome::Answered &&
              answers[0].result == R"({"echo":{"n":7,"type":"x"}})",
          "both answer");
    check(first.shows().empty(), "a question alone shows no agent");
    links->connect();
    check(soon([&] { return first.shows().count("Agent") && second.shows().count("Agent"); }),
          "connected, both show it");

    // One that is busy holds up nothing
    second.busy = true;
    answers = links->ask(links->windows(), R"({"type":"x"})", 400ms, kNever);
    int answered = 0, late = 0;
    for (const Answer& answer : answers) {
        answered += answer.outcome == Answer::Outcome::Answered;
        late += answer.outcome == Answer::Outcome::Late;
    }
    check(answered == 1 && late == 1, "a busy window is late, the other answers");
    uint64_t question = 0;
    check(soon([&] {
              std::lock_guard<std::mutex> lock(second.mutex);
              if (second.unanswered.empty()) return false;
              question = *second.unanswered.begin();
              return second.off.count(question) == 1;
          }),
          "its page is told that nobody waits any more");
    check(second.window->questions().empty(), "and one loaded since isn't asked it");
    {
        std::lock_guard<std::mutex> lock(first.mutex);
        check(first.off.empty(), "a question that was answered isn't called off");
    }
    second.busy = false;
    second.reply(question, R"("late")");
    answers = links->ask({second.window->id()}, R"({"type":"y"})", 5s, kNever);
    check(answers[0].result == R"({"echo":{"type":"y"}})",
          "an answer that came late isn't taken for the next");

    // One that closes while it's asked
    second.busy = true;
    const std::string secondId = second.window->id();
    std::thread closing([&] {
        soon([&] { return !second.window->questions().empty(); });
        second.window->allow(false);
    });
    answers = links->ask({secondId}, R"({"type":"x"})", 10s, kNever);
    closing.join();
    check(answers[0].outcome == Answer::Outcome::Gone, "a window that closes is gone, not late");
    second.busy = false;
    second.window->allow(true);
    check(soon([&] { return second.shows().count("Agent") == 1; }),
          "the switch on again, it shows the agent again");

    TestWindow third(data);
    third.window->allow(true);
    check(soon([&] { return third.shows().count("Agent") == 1; }),
          "a window opened later does too");

    int asked = 0;
    third.busy = true;
    const auto since = Clock::now();
    answers = links->ask({third.window->id()}, R"({"type":"x"})", 10s, [&] { return ++asked > 2; });
    check(answers[0].outcome == Answer::Outcome::Late && Clock::now() - since < 5s,
          "a wait given up ends");
    check(soon([&] {
              std::lock_guard<std::mutex> lock(third.mutex);
              return third.off.size() == 1;
          }),
          "its page is told so");
    answers = links->ask({third.window->id()}, R"({"type":"x"})", 10s, [] { return true; });
    {
        std::lock_guard<std::mutex> lock(third.mutex);
        check(answers[0].outcome == Answer::Outcome::Late && third.unanswered.size() == 1,
              "after that, nothing is asked");
    }

    // *Stop* in a window other than the first
    third.window->stop(third.window->agents().front().session);
    check(soon([&] {
              return first.shows().empty() && second.shows().empty() && third.shows().empty();
          }),
          "stopped in one, it's gone from all");
    check(soon([&] { return stops == 1; }) && links->stopped(), "and its server knows");
    answers = links->ask({first.window->id()}, R"({"type":"x"})", 2s, kNever);
    check(answers[0].outcome != Answer::Outcome::Answered, "nothing reaches a window after");
    check(soon([&] {
              std::lock_guard<std::mutex> lock(third.mutex);
              return third.unanswered.empty() && !third.gone.empty();
          }),
          "the question that waited is gone from its page");
    links.reset();

    // Two versions of the messages: a window that speaks another
    auto listener = Listener::make([](std::unique_ptr<Channel> channel) {
        channel->receive();
        channel->send(R"({"bineye":99,"app":"9.0.0","window":"w"})");
        channel->receive();
    });
    const fs::path newer = root / "newer";
    auto entry = Entry::make(newer, "9.0.0");
    entry->listensAt(listener->address());
    Links old(newer, "1.0.0", [] {});
    answers = old.ask(old.windows(), R"({"type":"x"})", 5s, kNever);
    check(answers.size() == 1 && answers[0].outcome == Answer::Outcome::Version &&
              answers[0].protocol == 99 && answers[0].app == "9.0.0",
          "another version says which");

    // A client that isn't a server of ours: nonsense, then one past the limit's length
    {
        const std::string address = runningIn(data, false).front().address;
        auto stranger = Channel::connect(address, 1000);
        stranger->send("not JSON");
        check(!stranger->receive(), "a stranger is sent away");
        auto quiet = Channel::connect(address, 1000);
        quiet->send(R"({"bineye":99,"app":"9","session":"s","name":"n"})");
        const auto hello = quiet->receive();
        check(hello && json::parse(*hello)["bineye"] == kProtocol,
              "a newer server is told this version");
        check(!quiet->receive(), "and the connection ends");
        auto named = Channel::connect(address, 1000);
        named->send(
            json{{"bineye", kProtocol}, {"session", "s"}, {"name", std::string(5000, 'n')}}.dump());
        named->receive();
        named->send(R"({"connected":true})");
        check(soon([&] {
                  for (TestWindow* one : {&first, &second, &third}) {
                      for (const Agent& agent : one->window->agents()) {
                          if (agent.name.size() == kMostName) return true;
                      }
                  }
                  return false;
              }),
              "a long name is cut");
    }
}

// What is longer than a message goes by a file, which nothing leaves behind
static void carriedRules(const fs::path& root) {
    const fs::path data = root / "carried-data";
    const fs::path folder = data / "carried";
    const auto left = [&] {
        std::error_code error;
        size_t count = 0;
        for (const auto& one : fs::directory_iterator(folder, error))
            count += one.is_regular_file();
        return count;
    };
    TestWindow window(data);
    window.window->allow(true);
    Links links(data, "1.0.0", [] {});
    links.setName("Agent");
    const std::string longText(3 * kMostMessage, 'x');
    const auto answers =
        links.ask(links.windows(), json{{"type", "x"}, {"content", longText}}.dump(), 20s, kNever);
    check(answers[0].outcome == Answer::Outcome::Answered &&
              json::parse(answers[0].result)["echo"]["content"] == longText,
          "a question and an answer longer than a message arrive whole");
    check(soon([&] { return left() == 0; }), "and nothing of them is left");

    window.busy = true;
    links.ask(links.windows(), R"({"type":"y"})", 200ms, kNever);
    const uint64_t question = window.window->questions().front().id;
    window.window->answer(question, R"({"n":1})", {{"f1", "/somewhere/a.bineye"}});
    window.busy = false;
    std::thread answering([&] {
        soon([&] { return !window.window->questions().empty(); });
        window.window->answer(window.window->questions().front().id, R"({"n":2})",
                              {{"f2", "/somewhere/b.bineye"}});
    });
    window.busy = true;
    const auto named = links.ask(links.windows(), R"({"type":"z"})", 10s, kNever);
    answering.join();
    check(named[0].result == R"({"n":2})" && named[0].files.size() == 1 &&
              named[0].files.count("f2") == 1 && named[0].files.at("f2") == "/somewhere/b.bineye",
          "an answer comes with the files it names, and never with another answer's");

    const auto name = carry(data, "left by a crash");
    check(name && left() == 1, "one is written");
    check(!takeCarried(data, "../" + *name) && !takeCarried(data, "nobody"),
          "only by the name it was given");
    check(takeCarried(data, *name) == "left by a crash" && !takeCarried(data, *name),
          "and read once");
    carry(data, "another");
    for (const auto& one : fs::directory_iterator(folder))
        fs::last_write_time(one, fs::file_time_type::clock::now() - 1h);
    const auto fresh = carry(data, "of one that runs");
    sweepCarried(data);
    check(left() == 1 && takeCarried(data, *fresh), "only what a crash left is swept");
#ifndef _WIN32
    check((fs::status(folder).permissions() & fs::perms::mask) == fs::perms::owner_all,
          "nobody else can open the folder");
#endif
}

// A system that takes long over a file, as over one on a network drive that is gone
static void stalledFiles(const fs::path& root) {
    const fs::path data = root / "stalled";
    const fs::path near = root / "near.bineye", far = root / "far.bineye",
                   next = root / "next.bineye";
    for (const fs::path& file : {near, far, next}) put(file, file.filename().string());
    struct Gate {
        std::mutex mutex;
        std::condition_variable open;
        bool isOpen = false;
        std::atomic<int> waiting{0};
    };
    // Outlives the window: the thread that looks may wait at it still
    auto gate = std::make_shared<Gate>();
    const auto tells = [gate, far](const fs::path& file) {
        if (file == far) {
            std::unique_lock<std::mutex> lock(gate->mutex);
            ++gate->waiting;
            gate->open.wait_for(lock, 20s, [&] { return gate->isOpen; });
            --gate->waiting;
        }
        return tellsOf(file);
    };
    const auto quick = [](const std::function<void()>& call, const std::string& what) {
        const auto before = Clock::now();
        call();
        check(Clock::now() - before < 500ms, what);
    };
    {
        TestWindow one(data);
        one.window->tellsBy(tells);
        quick([&] { one.window->holds({near}); }, "a list is taken at once");
        check(soon([&] { return openIn(data, near); }), "and its file is marked");
        quick([&] { one.window->holds({near, far}); }, "also with a file that takes long");
        check(soon([&] { return gate->waiting == 1; }), "which is looked at meanwhile");
        quick([&] { one.window->lookAgain(); }, "the focus waits for nothing");
        quick([&] { one.window->used(); }, "nor does its use");
        check(openIn(data, near), "the other file stays marked");
        // Newer lists, given while the older one is worked out
        one.window->holds({near, far, next});
        one.window->holds({next});
        {
            std::lock_guard<std::mutex> lock(gate->mutex);
            gate->isOpen = true;
        }
        gate->open.notify_all();
        check(soon([&] { return openIn(data, next) && !openIn(data, near) && !openIn(data, far); }),
              "the newest list is what is marked in the end");
        std::this_thread::sleep_for(100ms);
        check(openIn(data, next) && !openIn(data, near) && !openIn(data, far), "and stays so");
        gate->isOpen = false;
        one.window->holds({far});
        check(soon([&] { return gate->waiting == 1; }), "it's looked at again");
        quick([&] { one.window.reset(); }, "a window closes while a file takes long");
        check(runningIn(data, false).empty(), "and leaves no entry");
    }
    {
        std::lock_guard<std::mutex> lock(gate->mutex);
        gate->isOpen = true;
    }
    gate->open.notify_all();
    check(soon([&] { return gate->waiting == 0; }), "the look ends by itself");
    check(runningIn(data, false).empty(), "with nothing written after the end");
}

// The seeded run: what every window, server and entry should be after each step
static void model(const fs::path& root, unsigned seed, int steps) {
    const fs::path data = root / "model";
    std::mt19937 random(seed);
    const auto draw = [&](size_t below) { return static_cast<size_t>(random() % below); };
    std::vector<fs::path> files;
    for (int i = 0; i < 6; ++i) {
        files.push_back(root / ("doc" + std::to_string(i) + ".bineye"));
        put(files.back(), std::to_string(i));
    }
    struct Server {
        std::unique_ptr<Links> links;
        std::string name;
        bool connected = false;
        bool stopped = false;
    };
    std::vector<std::unique_ptr<TestWindow>> windows;
    std::vector<Server> servers;
    bool on = false;
    int named = 0;
    std::map<std::string, int> done;
    std::string last;

    const auto agrees = [&]() -> std::string {
        const std::vector<Running> entries = runningIn(data, draw(2) == 0);
        std::set<std::string> found, wanted;
        for (const Running& entry : entries) {
            found.insert(entry.id);
            if (entry.address.empty() == on) return "an entry's address against the switch";
        }
        for (const auto& one : windows) wanted.insert(one->window->id());
        if (found != wanted) return "the entries aren't the windows";
        for (const fs::path& file : files) {
            const bool open = std::any_of(windows.begin(), windows.end(), [&](const auto& one) {
                return std::find(one->files.begin(), one->files.end(), file) != one->files.end();
            });
            if (openIn(data, file) != open) return "which files are open";
        }
        std::set<std::string> names;
        for (const Server& server : servers) {
            if (on && server.connected && !server.stopped) names.insert(server.name);
            if (server.links->stopped() != server.stopped) return "which servers were stopped";
        }
        for (const auto& one : windows) {
            if (one->shows() != names) return "the agents a window shows";
        }
        return {};
    };

    for (int step = 0; step < steps && failures == 0; ++step) {
        const size_t what = draw(14);
        const auto window = [&]() -> TestWindow& { return *windows[draw(windows.size())]; };
        if (what <= 1 && windows.size() < 5) {
            last = "a window opens";
            windows.push_back(std::make_unique<TestWindow>(data));
            windows.back()->window->allow(on);
        } else if (what == 2 && !windows.empty()) {
            last = "a window closes";
            windows.erase(windows.begin() + static_cast<std::ptrdiff_t>(draw(windows.size())));
        } else if (what == 3 && !windows.empty()) {
            last = "a window is killed";
            const auto at = windows.begin() + static_cast<std::ptrdiff_t>(draw(windows.size()));
            (*at)->window->abandon();
            windows.erase(at);
        } else if (what == 4 && !windows.empty()) {
            last = "a document opens";
            TestWindow& one = window();
            one.files = {files[draw(files.size())]};
            if (draw(3) == 0) one.files.push_back(files[draw(files.size())]);
            one.window->holds(one.files);
        } else if (what == 5 && !windows.empty()) {
            last = "a document is saved";
            TestWindow& one = window();
            if (one.files.empty()) continue;
            save(one.files.front(), std::to_string(step));
            one.window->holds(one.files);
        } else if (what == 6 && !windows.empty()) {
            last = "a document closes";
            TestWindow& one = window();
            one.files.clear();
            one.window->holds({});
        } else if (what == 7) {
            last = "the switch is turned";
            on = !on || draw(3) == 0;
            for (const auto& one : windows) one->window->allow(on);
        } else if (what == 8 && servers.size() < 3) {
            last = "a server starts";
            Server server;
            server.name = "agent " + std::to_string(++named);
            server.links = std::make_unique<Links>(data, "1.0.0", [] {});
            server.links->setName(server.name);
            servers.push_back(std::move(server));
        } else if (what == 9 && !servers.empty()) {
            last = "a server ends";
            servers.erase(servers.begin() + static_cast<std::ptrdiff_t>(draw(servers.size())));
        } else if (what == 10 && !servers.empty()) {
            last = "a server is let in";
            Server& server = servers[draw(servers.size())];
            server.links->connect();
            server.connected = true;
        } else if (what <= 12 && !servers.empty() && !windows.empty()) {
            last = "a server asks";
            Server& server = servers[draw(servers.size())];
            TestWindow* busy = on && draw(3) == 0 ? &window() : nullptr;
            if (busy) busy->busy = true;
            const auto answers =
                server.links->ask(server.links->windows(), R"({"type":"list"})",
                                  busy ? 300ms : 8000ms, [&] { return !on || server.stopped; });
            if (answers.size() != windows.size()) last += ": not every window";
            check(answers.size() == windows.size(), last);
            for (const Answer& answer : answers) {
                const bool can = on && !server.stopped;
                const bool late = busy && answer.window == busy->window->id();
                const bool right = can ? (late ? answer.outcome == Answer::Outcome::Late
                                               : answer.outcome == Answer::Outcome::Answered)
                                       : answer.outcome != Answer::Outcome::Answered;
                // A loaded machine may make an idle window late beside a busy one
                const bool slow = busy && answer.outcome == Answer::Outcome::Late;
                check(right || slow, "what a window answered: " +
                                         std::to_string(static_cast<int>(answer.outcome)));
            }
            if (busy) {
                for (const Question& question : busy->window->questions())
                    busy->reply(question.id, "null");
                busy->busy = false;
            }
        } else if (what == 13 && !windows.empty()) {
            last = "an agent is stopped";
            TestWindow& one = window();
            const auto agents = one.window->agents();
            if (agents.empty()) continue;
            const Agent& agent = agents[draw(agents.size())];
            one.window->stop(agent.session);
            for (Server& server : servers) {
                if (server.name == agent.name) server.stopped = true;
            }
        } else {
            continue;
        }
        ++done[last];
        std::string wrong;
        check(soon([&] {
                  wrong = agrees();
                  return wrong.empty();
              }),
              "seed " + std::to_string(seed) + ", step " + std::to_string(step) + ", " + last +
                  ": " + wrong);
    }
    std::string steps_;
    for (const auto& [name, count] : done) steps_ += name + " " + std::to_string(count) + "; ";
    std::printf("seed %u: %s\n", seed, steps_.c_str());
}

static std::string storageText(bool on, int size) {
    return json{{kAgentsOnKey, on ? "true" : "false"},
                {kAgentsAllowedKey, R"(["Claude"])"},
                {kAgentsFoldersKey, R"([{"path":"/a","access":"readWrite"},{"path":"/b"}])"},
                {"other", std::string(static_cast<size_t>(size), 'x')}}
        .dump();
}

// The app writes the file without a pause while servers read it: none may see agents off or a list
// empty, and no reader may stand in the way of a write
static void settingsDuringWrites(const fs::path& root) {
    const fs::path data = root / "written";
    fs::create_directories(data);
    const fs::path file = data / "storage.json";
    AtomicFile::write(file, storageText(true, 0));
    std::atomic<bool> ended{false};
    std::atomic<int> reads{0}, off{0}, unnamed{0}, noFolders{0};
    std::vector<std::thread> readers;
    for (int i = 0; i < 2; ++i) {
        readers.emplace_back([&] {
            while (!ended) {
                const auto settings = agentSettings(data);
                ++reads;
                if (!settings.on) ++off;
                if (settings.allowed != std::vector<std::string>{"Claude"}) ++unnamed;
                if (agentFolders(data).size() != 2) ++noFolders;
            }
        });
    }
    int writes = 0, refused = 0;
    std::string error;
    for (const auto end = Clock::now() + 3s; Clock::now() < end; ++writes)
        if (!AtomicFile::write(file, storageText(true, 60000 + writes % 7), &error)) ++refused;
    ended = true;
    for (std::thread& one : readers) one.join();
    std::printf("storage file: %d writes, %d reads\n", writes, reads.load());
    check(off == 0, "settings read during writes: off " + std::to_string(off) + " times");
    check(unnamed == 0, "names read during writes: gone " + std::to_string(unnamed) + " times");
    check(noFolders == 0,
          "folders read during writes: gone " + std::to_string(noFolders) + " times");
    check(refused == 0, "writes refused: " + std::to_string(refused) + ", " + error);
}

// What was read last holds only while the file can't be read
static void settingsRules(const fs::path& root) {
    const fs::path data = root / "settings";
    const fs::path file = data / "storage.json";
    fs::create_directories(data);
    const auto isOff = [&] {
        const AgentSettings now = agentSettings(data);
        return !now.on && now.allowed.empty() && agentFolders(data).empty();
    };
    const auto isOn = [&] { return agentSettings(data).on && agentFolders(data).size() == 2; };
    put(file, "{\"bineye.ag");
    check(isOff() && !agentSettings(data).current, "a file never read whole lets nobody in");
    put(file, storageText(true, 0));
    check(isOn() && agentSettings(data).current, "the file's settings");
    put(file, "{\"bineye.ag");
    check(isOn() && !agentSettings(data).current, "a damaged file leaves what was known");
    put(file, storageText(false, 0));
    check(!agentSettings(data).on, "turned off, it counts at the next call");
    put(file, "{}");
    check(isOff(), "names and folders taken off count at the next call");
    put(file, storageText(true, 0));
    check(isOn(), "on again");
    fs::remove(file);
    check(isOff() && agentSettings(data).current, "a file that is gone counts at the next call");
    const auto start = Clock::now();
    for (int i = 0; i < 20; ++i) agentFolders(data);
    check(Clock::now() - start < 150ms, "and isn't waited for at each call");
#ifdef _WIN32
    put(file, storageText(true, 0));
    isOn();
    // As another program that shares it with nobody
    std::FILE* held = _wfsopen(file.c_str(), L"rb", _SH_DENYRW);
    check(isOn() && !agentSettings(data).current, "a file that is refused leaves what was known");
    std::fclose(held);
    check(agentSettings(data).current, "and is read again after");
#endif
}

int main(int argc, char** argv) {
    const unsigned seed = argc > 1 ? static_cast<unsigned>(std::atoi(argv[1])) : 1;
    const int steps = argc > 2 ? std::atoi(argv[2]) : 400;
    const fs::path root =
        fs::canonical(fs::temp_directory_path()) / ("bineye-running-" + randomName(6));
    fs::create_directories(root);
    entryRules(root);
    channelRules();
    connectionRules(root);
    carriedRules(root);
    stalledFiles(root);
    settingsRules(root);
    settingsDuringWrites(root);
    if (failures == 0) model(root, seed, steps);
    std::error_code error;
    fs::remove_all(root, error);
    std::printf("%d checks, %d failed\n", checks, failures);
    return failures ? 1 : 0;
}

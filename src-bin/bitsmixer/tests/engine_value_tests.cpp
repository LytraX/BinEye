// What a request reads from the engine as the last thing before it's sent (EngineValue.h): whole
// values, the Secrets they're made with, and what stops it. Built on request (`cmake --build <dir>
// --target bm-engine-value-tests`), run with no arguments; it's its own engine, as bm-page-tests
// is. Prints what fails, and exits 0 when nothing does
#include "bitsmixer/EngineHost.h"
#include "bitsmixer/EngineMain.h"
#include "bitsmixer/EngineValue.h"
#include "requests/Transfer.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <string>
#include <thread>

using bineye::bitsmixer::host::EngineHost;
using bineye::requests::Cancel;
using bineye::requests::Value;
using bineye::secrets::view;

namespace {

int checks = 0, failures = 0;

void check(bool ok, const std::string& what) {
    ++checks;
    if (ok) return;
    ++failures;
    std::printf("FAIL  %s\n", what.c_str());
}

std::string command(const std::string& json) {
    std::mutex mutex;
    std::condition_variable isHere;
    std::string reply;
    EngineHost::instance().command(json, [&](const std::string& its) {
        const std::lock_guard lock(mutex);
        reply = its;
        isHere.notify_all();
    });
    std::unique_lock lock(mutex);
    isHere.wait_for(lock, std::chrono::seconds(30), [&] { return !reply.empty(); });
    return reply;
}

std::string setText(const std::string& text) {
    return "{\"cmd\":\"edit\",\"edit\":{\"setInput\":{\"node\":\"long\",\"value\":{\"text\":\"" +
           text + "\"}}}}";
}

} // namespace

int main(int argc, char** argv) {
    for (int i = 1; i < argc; ++i)
        if (std::strcmp(argv[i], "--engine") == 0) return bmEngineMain(argc, argv);

    auto& host = EngineHost::instance();
    bineye::bitsmixer::host::HostConfig config;
    config.test = true;
    host.configure(config);

    const size_t size = (3 << 20) + 5;
    const std::string loaded = command(
        R"({"cmd":"load","graph":{"nodes":{
            "text":{"type":"input","value":{"text":"caf\u00e9"}},
            "empty":{"type":"input","value":{"text":""}},
            "long":{"type":"input","value":{"text":")" +
        std::string(size, 'a') + R"("}},
            "key":{"type":"input","secret":true,"value":{"text":"token"}},
            "salt":{"type":"input","secret":true,"value":{"text":"salt"}},
            "bad":{"type":"input","value":{"text":"0g"}},
            "back":{"type":"op","op":"bytes.order.reverse"},
            "hex":{"type":"op","op":"encode.hex.decode"},
            "both":{"type":"op","op":"kdf.pbkdf2.derive","params":{"iterations":1}},
            "slow":{"type":"op","op":"kdf.pbkdf2.derive","params":{"iterations":4000000000}}
        },"wires":[
            {"from":"key.out","to":"back.in"},
            {"from":"bad.out","to":"hex.in"},
            {"from":"key.out","to":"both.in"},{"from":"salt.out","to":"both.salt"},
            {"from":"text.out","to":"slow.in"}
        ]}})");
    check(loaded.find("\"ok\":true") != std::string::npos, "the graph: " + loaded);

    Cancel none;
    const auto read = [&](const char* node, uint64_t most = 256 << 20) {
        return bineye::bitsmixer::host::engineValue(host, node, "", most, none);
    };
    Value value = read("text");
    check(value.is == Value::Is::there && view(value.bytes) == "caf\xc3\xa9" &&
              value.madeWith.empty(),
          "a text is its UTF-8");
    value = read("empty");
    check(value.is == Value::Is::there && value.bytes.empty(), "one of no bytes is one");
    value = read("long");
    check(value.is == Value::Is::there && view(value.bytes) == std::string(size, 'a'),
          "one of several windows is whole");
    check(read("long", size).is == Value::Is::there &&
              read("long", size - 1).is == Value::Is::tooLarge,
          "no more than is asked for");

    value = read("key");
    check(value.is == Value::Is::there && view(value.bytes) == "token" &&
              value.madeWith == std::vector<std::string>{"key"},
          "a Secret's own value, made with itself");
    value = read("back");
    check(view(value.bytes) == "nekot" && value.madeWith == std::vector<std::string>{"key"},
          "what is made with one says so");
    value = read("both");
    std::sort(value.madeWith.begin(), value.madeWith.end());
    check(value.bytes.size() == 32 && value.madeWith == std::vector<std::string>{"key", "salt"},
          "and with two");

    check(read("hex").is == Value::Is::none, "an op that fails has none");
    check(read("nobody").is == Value::Is::none, "nor has a node that isn't there");

    {
        Cancel cancel;
        const auto since = std::chrono::steady_clock::now();
        std::thread after([&] {
            std::this_thread::sleep_for(std::chrono::milliseconds(300));
            cancel.now();
        });
        value = bineye::bitsmixer::host::engineValue(host, "slow", "", 1 << 20, cancel);
        after.join();
        check(value.is == Value::Is::cancelled &&
                  std::chrono::steady_clock::now() - since < std::chrono::seconds(2),
              "one that takes an hour is cancelled at once");
        check(read("text").is == Value::Is::there, "and the next is read");
    }

    // Edited while it's read: one of its values, never the start of one and the end of another
    std::atomic<bool> isOver{false};
    std::thread editor([&] {
        for (bool isB = true; !isOver; isB = !isB)
            command(setText(std::string(size, isB ? 'b' : 'a')));
    });
    int whole = 0, torn = 0;
    for (int i = 0; i < 60; ++i) {
        value = read("long");
        if (value.is != Value::Is::there) continue;
        const bool isOne = std::all_of(value.bytes.begin(), value.bytes.end(),
                                       [&](char c) { return c == value.bytes.front(); });
        ++(isOne ? whole : torn);
    }
    isOver = true;
    editor.join();
    check(!torn,
          "none of two values: " + std::to_string(torn) + " of " + std::to_string(torn + whole));
    command(setText(std::string(size, 'c')));
    value = read("long");
    check(value.bytes.size() == size && value.bytes.back() == 'c', "the value of now");

    host.shutdown();
    std::printf("%d of %d passed\n", checks - failures, checks);
    return failures ? 1 : 0;
}

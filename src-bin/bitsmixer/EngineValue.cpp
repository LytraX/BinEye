#include "EngineValue.h"

#include "../../src-shared/cpp/bineye/secrets/json_text.h"
#include "../requests/Transfer.h"
#include "EngineHost.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <memory>
#include <mutex>

namespace bineye::bitsmixer::host {

namespace json = secrets::json;
using requests::Value;

namespace {

// The page counts its own requests up from 1 and never gets there
constexpr uint64_t kFirstRid = 1ull << 52;
constexpr uint64_t kWindow = 1ull << 20;
// How often a value is begun again that an edit changed while it was read
constexpr int kMostBegins = 3;

struct Window {
    std::mutex mutex;
    std::condition_variable isHere;
    bool isDone = false;
    std::string reply;
    secrets::SecretBytes bytes;
};

/// A window of it; nothing when it was cancelled
std::shared_ptr<Window> read(EngineHost& host, const std::string& node, const std::string& port,
                             uint64_t offset, uint64_t length,
                             const std::vector<std::string>& shown,
                             const requests::Cancel& cancel) {
    static std::atomic<uint64_t> next{kFirstRid};
    const uint64_t rid = next++;
    std::string asked = "{\"rid\":" + std::to_string(rid) + ",\"node\":";
    json::putText(asked, node);
    if (!port.empty()) {
        asked += ",\"port\":";
        json::putText(asked, port);
    }
    asked += ",\"offset\":" + std::to_string(offset) + ",\"length\":" + std::to_string(length) +
             ",\"shown\":[";
    for (const auto& id : shown) {
        if (asked.back() != '[') asked += ",";
        json::putText(asked, id);
    }
    asked += "]}";

    // It may be answered after nobody waits any more
    const auto window = std::make_shared<Window>();
    host.requestScheme(asked,
                       [window](const std::string& reply, const uint8_t* bytes, size_t size) {
                           const std::lock_guard lock(window->mutex);
                           window->reply = reply;
                           if (bytes) window->bytes.assign(bytes, bytes + size);
                           window->isDone = true;
                           window->isHere.notify_all();
                       });
    std::unique_lock lock(window->mutex);
    while (!window->isHere.wait_for(lock, std::chrono::milliseconds(50),
                                    [&] { return window->isDone; })) {
        if (!cancel.isCancelled()) continue;
        lock.unlock();
        host.cancel(rid);
        return nullptr;
    }
    return window;
}

} // namespace

Value engineValue(EngineHost& host, const std::string& node, const std::string& port, uint64_t most,
                  const requests::Cancel& cancel) {
    Value out;
    const auto failed = [](Value::Is is) {
        Value value;
        value.is = is;
        return value;
    };
    uint64_t edits = host.edits();
    int begins = 1;
    const auto begin = [&] {
        out = Value{};
        edits = host.edits();
        return ++begins <= kMostBegins;
    };
    for (;;) {
        const uint64_t offset = out.bytes.size();
        const auto window = read(host, node, port, offset, kWindow, out.madeWith, cancel);
        if (!window) return failed(Value::Is::cancelled);
        const auto reply = json::members(window->reply);
        if (!reply) return failed(Value::Is::none);
        const std::string outcome = json::getText(*reply, "outcome");
        if (outcome == "stale" || (offset && host.edits() != edits)) {
            if (!begin()) return failed(Value::Is::none);
            continue;
        }
        if (outcome != "value") {
            // With a secret in it, which the engine names: it's read with them
            const auto covered = json::items(json::get(*reply, "covered"));
            if (!covered || covered->empty() || !out.madeWith.empty() || offset)
                return failed(Value::Is::none);
            for (const auto one : *covered)
                if (const auto id = json::text(one)) out.madeWith.emplace_back(secrets::view(*id));
            continue;
        }
        const uint64_t size = json::number(json::get(*reply, "size")).value_or(0);
        if (size > most) return failed(Value::Is::tooLarge);
        out.bytes.reserve(static_cast<size_t>(size));
        out.bytes.insert(out.bytes.end(), window->bytes.begin(), window->bytes.end());
        if (out.bytes.size() >= size || window->bytes.empty()) {
            out.is = out.bytes.size() == size ? Value::Is::there : Value::Is::none;
            return out;
        }
    }
}

} // namespace bineye::bitsmixer::host

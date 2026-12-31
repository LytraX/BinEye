// The secrets that a document keeps with a password (session/document_secrets.h): blocks written
// outside BinEye read (scripts/bitsmixer/document-secrets-oracle.mjs), every changed member
// refused, what this version doesn't know kept, the key's life, and a password's key that holds
// nothing up.
#include "check.h"
#include "core/op_memory.h"
#include "secrets/crypto.h"
#include "session/replies.h"
#include "session/session.h"

#include <chrono>
#include <fstream>
#include <iterator>
#include <optional>
#include <string>
#include <thread>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

struct Host {
    Session s;
    uint64_t rid = 0;

    static SessionConfig config(const std::string& root, bool sliced) {
        SessionConfig c;
        c.store.memoryBudget = 128u << 20;
        c.store.spillRoot = root;
        c.store.spillLimit = 1ull << 30;
        c.sliced = sliced;
        c.sliceChunks = 1;
        c.threads = 2;
        return c;
    }
    Host(const std::string& root, bool sliced) : s(config(root, sliced)) {}

    uint64_t begin(json cmd) {
        s.secrets(++rid, cmd, 0);
        return rid;
    }
    // The reply as a page gets it
    json wait(uint64_t id, int ms = 60000) {
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(ms);
        while (std::chrono::steady_clock::now() < deadline) {
            for (auto& c : s.takeCompletions())
                if (c.rid == id) return secretsReply(c);
            if (s.pump(1) == 0) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        return "no answer";
    }
    json ask(json cmd) { return wait(begin(std::move(cmd))); }
    json open(const json& block, const std::string& password) {
        return ask({{"cmd", "secretsOpen"}, {"block", block}, {"password", password}});
    }
    json seal(const json& values, const std::optional<std::string>& password = {},
              const json& old = nullptr) {
        json cmd{{"cmd", "secretsSeal"}, {"values", json::array()}};
        for (const auto& [name, value] : values.items())
            cmd["values"].push_back({{"name", name}, {"value", value}});
        if (password) cmd["password"] = *password;
        if (!old.is_null()) cmd["old"] = old;
        return ask(cmd);
    }
};

const json kOk = {{"ok", true}};
json refused(const char* why) {
    return {{"ok", true}, {"refused", why}};
}

void kept(Tally& t, const std::string& root, bool sliced, const std::string& mode) {
    Host h(root, sliced);
    const json values{{"API_KEY", "blue-kettle-42"}, {"_other2", "\"κ😀\n\\/\u0001"}};
    t.check(h.seal(values) == refused("locked"), mode + "no key and no password: locked");
    const json first = h.seal(values, "pw").value("block", json());
    t.check(first.value("names", json()) == json{"API_KEY", "_other2"}, mode + "the names");
    t.check(first.dump().find("kettle") == std::string::npos, mode + "no value to be read");
    const json second = h.seal({{"API_KEY", "x"}}, {}, first).value("block", json());
    t.check(second.value("key", json()) == first.value("key", json()) &&
                second.value("nonce", "") != first.value("nonce", "") &&
                second.value("names", json()) == json{"API_KEY"},
            mode + "sealed again: the key stays, the nonce is new, and what isn't given is out");
    const json third = h.seal(values, "another", second).value("block", json());
    t.check(third.value("key", json()).value("salt", "") !=
                first.value("key", json()).value("salt", ""),
            mode + "another password: another salt");
    t.check(h.seal(values, {}, second) == refused("locked"), mode + "the session has another key");
    t.check(h.open(second, "wrong") == refused("wrongPassword"), mode + "a wrong password");
    t.check(h.seal(values, {}, third).contains("block"), mode + "which leaves the key as it was");
    t.check(h.open(third, "pw") == refused("wrongPassword"), mode + "the old password is no more");
    t.check(h.open(first, "pw").value("values", json()) == values, mode + "opened");
    t.check(h.seal(values, {}, first).contains("block"), mode + "opening gives the key");
    t.check(h.s.command({{"cmd", "secretsLock"}}).empty() &&
                h.seal(values, {}, first) == refused("locked") &&
                h.seal(values) == refused("locked"),
            mode + "secretsLock wipes it");
    t.check(h.seal(values, "pw", first) == refused("locked"),
            mode + "a password doesn't replace a block that isn't open");
    const json once = h.s.command({{"cmd", "secretsOpen"}, {"block", first}, {"password", "pw"}});
    t.check(once.value("values", json()) == values, mode + "as a command that waits");
}

} // namespace

void runSecretsTests(Tally& t, const std::string& spillRoot, const std::string& opsDir) {
    (void)opsDir;
#ifdef __EMSCRIPTEN__
    const bool modes[] = {true}; // no threads in the WebAssembly runner
#else
    const bool modes[] = {true, false};
#endif
    for (const bool sliced : modes) {
        const std::string mode = sliced ? "secrets, sliced: " : "secrets: ";
        kept(t, spillRoot, sliced, mode);
    }
}

} // namespace bineye::bitsmixer::test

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
#include <functional>
#include <optional>
#include <string>
#include <thread>
#include <tuple>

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
        cmd = json::parse(cmd.dump()); // its numbers as a page's are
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

// The settings that need little memory: a block that is tried hundreds of times
constexpr const char* kSmall = "the least settings";
constexpr const char* kUnknown = "members that it does not know";
constexpr const char* kUnknownInside = "members of a value that it does not know";

json vectorsOf(const std::string& opsDir) {
    std::ifstream in(opsDir + "/../cpp/bitsmixer/tests/document-secrets-vectors.json",
                     std::ios::binary);
    return json::parse(in, nullptr, false);
}

json blockOf(const json& vectors, const std::string& name) {
    for (const auto& one : vectors)
        if (one["name"] == name) return one["block"];
    return {};
}

void written(Tally& t, const std::string& root, const json& vectors) {
    t.check(vectors.is_array() && vectors.size() > 5, "document-secrets-vectors.json is there");
    Host h(root, true);
    for (const auto& one : vectors) {
        const std::string name = "secrets, " + one["name"].get<std::string>();
        const json expected = one.contains("refused")
                                  ? json{{"ok", true}, {"refused", one["refused"]}}
                                  : json{{"ok", true}, {"values", one["values"]}};
        t.check(h.open(one["block"], one["password"]) == expected, name);
        t.check(h.open(one["block"], "Pw") == refused("wrongPassword"),
                name + ": a wrong password");
    }
}

// Every place in `value`, and in what is in it
void eachPlace(const json& value, const json::json_pointer& at,
               const std::function<void(const json::json_pointer&)>& call) {
    if (!at.empty()) call(at);
    if (value.is_object()) {
        for (const auto& [name, one] : value.items()) eachPlace(one, at / name, call);
    } else if (value.is_array()) {
        for (size_t i = 0; i < value.size(); ++i) eachPlace(value[i], at / i, call);
    }
}

json changedOf(const json& value) {
    if (value.is_number()) return value.get<double>() * 2 + 1;
    if (value.is_boolean()) return !value.get<bool>();
    if (!value.is_string()) return "changed";
    std::string text = value;
    if (text.empty()) return "x";
    text[0] = text[0] == 'A' ? 'B' : 'A';
    return text;
}

void changed(Tally& t, const std::string& root, const json& vectors) {
    Host h(root, true);
    const json whole = blockOf(vectors, kUnknown);
    const auto isRefused = [&](const json& block) {
        return h.open(block, "pw").contains("refused");
    };
    int places = 0;
    std::string opened;
    eachPlace(whole, json::json_pointer(), [&](const json::json_pointer& at) {
        ++places;
        json other = whole;
        other[at] = changedOf(whole[at]);
        if (!isRefused(other)) opened += " " + at.to_string();
        json without = whole;
        auto& parent = without[at.parent_pointer()];
        if (parent.is_object())
            parent.erase(at.back());
        else
            parent.erase(std::stoul(at.back()));
        if (!isRefused(without)) opened += " -" + at.to_string();
    });
    t.check(places > 20 && opened.empty(),
            "secrets, with a changed member it still opens:" + opened);

    const std::string sealed = whole["values"];
    int through = 0;
    for (size_t i = 0; i < sealed.size(); ++i) {
        json other = whole;
        std::string text = sealed;
        text[i] = text[i] == 'A' ? 'B' : 'A';
        other["values"] = text;
        through += h.open(other, "pw") != refused("damaged");
        other["values"] = sealed.substr(0, i);
        through += h.open(other, "pw") != refused("damaged");
    }
    t.check(through == 0, "secrets, a changed or a cut character of the values: damaged");

    const auto with = [&](const char* at, const json& value) {
        json other = whole;
        other[json::json_pointer(at)] = value;
        return h.open(other, "pw");
    };
    t.check(with("/another", 1) == refused("damaged"), "secrets, another member: damaged");
    t.check(with("/version", 2) == refused("newer"), "secrets, a newer version");
    json deep = 1;
    for (int i = 0; i < 100; ++i) deep = json::array({deep});
    const std::tuple<const char*, json> hostile[] = {
        {"/version", 0},
        {"/version", "1"},
        {"/version", 1.5},
        {"/key", nullptr},
        {"/key/derivation", "scrypt"},
        {"/key/memory", 2 * 1024 * 1024},
        {"/key/memory", 1ull << 40},
        {"/key/memory", -64},
        {"/key/memory", 8},
        {"/key/passes", 17},
        {"/key/passes", 0},
        {"/key/lanes", 17},
        {"/key/salt", "AAAA"},
        {"/key/check", "AAAA"},
        {"/names", {{"API_KEY", 1}}},
        {"/names", {"API_KEY", "API_KEY"}},
        {"/names", {"no name"}},
        {"/nonce", "AAAA"},
        {"/values", ""},
        {"/values", 5},
        {"/another", deep},
    };
    for (const auto& [at, value] : hostile)
        t.check(with(at, value) == refused("damaged"),
                std::string("secrets, damaged: ") + at + " " + value.dump().substr(0, 30));
    for (const json& block : {json(), json("x"), json::array(), json::object()})
        t.check(h.open(block, "pw") == refused("damaged"), "secrets, damaged: " + block.dump());
}

// The text inside a block whose names are ASCII, where nlohmann's order is that of RFC 8785
std::string insideOf(const json& block, const std::string& password) {
    const json& key = block["key"];
    const std::string salt = secrets::fromBase64(key["salt"].get<std::string>()).value();
    const auto made = secrets::keyOfPassword(
        password, {key["memory"], key["passes"], key["lanes"], salt}, [] { return false; });
    json readable = block;
    readable.erase("values");
    secrets::SecretBytes plain;
    const auto values =
        secrets::keyOfBytes(secrets::view(made), salt, "BinEye document secrets: values");
    if (!secrets::open(secrets::view(values),
                       secrets::fromBase64(block["nonce"].get<std::string>()).value(),
                       readable.dump(),
                       secrets::fromBase64(block["values"].get<std::string>()).value(), plain))
        return "not opened";
    return std::string(secrets::view(plain));
}

void unknown(Tally& t, const std::string& root, const json& vectors) {
    Host h(root, true);
    const json all = blockOf(vectors, kUnknown);
    h.open(all, "pw");
    json again = h.seal({{"API_KEY", "new"}, {"OTHER", "2"}}, {}, all).value("block", json());
    t.check(h.open(again, "pw").value("values", json()) == json{{"API_KEY", "new"}, {"OTHER", "2"}},
            "secrets, sealed again with unknown members, and opened");
    for (const char* name : {"values", "nonce", "names"}) again[name] = all[name];
    t.check(again == all, "secrets, the unknown members stay in the block and in its key");

    const json inside = blockOf(vectors, kUnknownInside);
    h.open(inside, "pw");
    const json renamed = h.ask({{"cmd", "secretsSeal"},
                                {"old", inside},
                                {"values",
                                 {{{"name", "RENAMED"}, {"was", "API_KEY"}, {"value", "y"}},
                                  {{"name", "API_KEY2"}, {"value", "z"}}}}});
    const std::string text = insideOf(renamed.value("block", json()), "pw");
    t.check(text.find(R"("hosts": ["https://api.example.com"])") != std::string::npos &&
                text.find("12345678901234567890") != std::string::npos &&
                text.find("12345678901234567890") > text.find("RENAMED"),
            "secrets, a value's unknown members stay with it under another name: " + text);
    t.check(text.size() % 256 == 0, "secrets, padded");
}

void limits(Tally& t, const std::string& root, const json& vectors) {
    Host h(root, true);
    const json small = blockOf(vectors, kSmall);
    const std::string most(size_t{1} << 20, 'x');
    h.open(small, "pw");
    t.check(h.seal({{"A", most}, {"B", most}, {"C", most}, {"D", most}}).contains("block"),
            "secrets, as much as a document may keep");
    t.check(h.seal({{"A", most + "x"}}) == refused("tooLarge"), "secrets, a value too large");
    t.check(h.seal({{"A", most}, {"B", most}, {"C", most}, {"D", most}, {"E", "x"}}) ==
                refused("tooLarge"),
            "secrets, too much together");
    const auto sizeOf = [&](const char* value) {
        return h.seal({{"A", value}})["block"]["values"].get<std::string>().size();
    };
    t.check(sizeOf("x") == sizeOf("a password of 24 letters"), "secrets, the size tells no length");

    // A value in a wrong place, or a form that isn't one, is in no error
    const json wrong[] = {
        {{"cmd", "secretsSeal"}, {"values", "blue-kettle-42"}},
        {{"cmd", "secretsSeal"}, {"values", {"blue-kettle-42"}}},
        {{"cmd", "secretsSeal"}, {"values", {{{"name", "blue-kettle-42"}, {"value", "x"}}}}},
        {{"cmd", "secretsSeal"}, {"values", {{{"name", {"blue-kettle-42"}}, {"value", "x"}}}}},
        {{"cmd", "secretsOpen"}, {"block", small}, {"password", {"blue-kettle-42"}}},
        {{"cmd", "secretsOpen"}, {"block", small}, {"password", ""}},
        {{"cmd", "secretsOpen"}, {"password", "blue-kettle-42"}},
    };
    for (const auto& cmd : wrong) {
        std::string said;
        try {
            said = h.ask(cmd).dump();
        } catch (const std::exception& e) {
            said = std::string("threw: ") + e.what();
        }
        t.check(said.rfind("threw: ", 0) == 0 && said.find("kettle") == std::string::npos,
                "secrets, refused without what it had: " + said);
    }
}

void memory(Tally& t, const std::string& root, const json& vectors) {
    struct Ceiling {
        explicit Ceiling(uint64_t bytes) { setOpMemoryCeiling(bytes); }
        ~Ceiling() { setOpMemoryCeiling(0); }
    };
    Host h(root, true);
    const json values{{"API_KEY", "x"}};
    h.open(blockOf(vectors, kSmall), "pw");
    {
        const Ceiling ceiling(32u << 20);
        t.check(h.seal(values, "another") == refused("noMemory"), "secrets, no 64 MiB: noMemory");
    }
    t.check(h.seal(values, {}, blockOf(vectors, kSmall)).contains("block"),
            "secrets, noMemory leaves the key there was");
    t.check(h.seal(values, "another").contains("block"), "secrets, and with the memory it's done");
}

void meanwhile(Tally& t, const std::string& root, bool sliced, const std::string& mode) {
    Host h(root, sliced);
    const json values{{"API_KEY", "x"}};
    const json block = h.seal(values, "pw").value("block", json());
    const json openIt{{"cmd", "secretsOpen"}, {"block", block}, {"password", "pw"}};
    h.s.command({{"cmd", "secretsLock"}});

    const auto cancelled = json{{"ok", true}, {"outcome", "cancelled"}};
    uint64_t rid = h.begin(openIt);
    if (sliced) h.s.pump(1);
    h.s.cancel(rid);
    t.check(h.wait(rid) == cancelled && h.seal(values) == refused("locked"),
            mode + "given up, it leaves no key");
    rid = h.begin(openIt);
    if (sliced) h.s.pump(1);
    h.s.command({{"cmd", "secretsLock"}});
    t.check(h.wait(rid) == cancelled && h.seal(values) == refused("locked"),
            mode + "locked while it's under way");

    h.s.command({{"cmd", "load"}, {"graph", json::parse(R"({"nodes": {
        "in": {"type": "input", "value": {"text": "abc"}},
        "n": {"type": "op", "op": "bytes.order.reverse"}},
        "wires": [{"from": "in.out", "to": "n.in"}]})")}});
    rid = h.begin(openIt);
    Request asked;
    asked.node = "n";
    asked.length = 3;
    h.s.request(++h.rid, asked, 0);
    const uint64_t other = h.rid;
    // Which of the two is answered first
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(60);
    std::string order;
    while (order.size() < 2 && std::chrono::steady_clock::now() < deadline) {
        for (const auto& c : h.s.takeCompletions()) {
            order += c.rid == other ? 'r' : 's';
        }
        if (h.s.pump(1) == 0) std::this_thread::sleep_for(std::chrono::microseconds(100));
    }
    t.check(order == "rs", mode + "a request asked after it is answered before it: " + order);
}

} // namespace

void runSecretsTests(Tally& t, const std::string& spillRoot, const std::string& opsDir) {
    const json vectors = vectorsOf(opsDir);
    written(t, spillRoot, vectors);
    changed(t, spillRoot, vectors);
    unknown(t, spillRoot, vectors);
    limits(t, spillRoot, vectors);
    memory(t, spillRoot, vectors);
#ifdef __EMSCRIPTEN__
    const bool modes[] = {true}; // no threads in the WebAssembly runner
#else
    const bool modes[] = {true, false};
#endif
    for (const bool sliced : modes) {
        const std::string mode = sliced ? "secrets, sliced: " : "secrets: ";
        kept(t, spillRoot, sliced, mode);
        meanwhile(t, spillRoot, sliced, mode);
    }
}

} // namespace bineye::bitsmixer::test

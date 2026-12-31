// The secrets on this device: the file against ones written outside BinEye
// (scripts/bitsmixer/device-secrets-oracle.mjs), the requests against a system of the test's own,
// and with arguments what needs several processes or the computer's real system. Built only when
// asked for (`--target device-secrets-tests`), never shipped
//
//   device-secrets-tests                            all that needs neither
//   device-secrets-tests --add <folder> <name> <n>  a window that keeps n secrets
//   device-secrets-tests --system <folder>          the real system's key, from making to removing
//   device-secrets-tests --ask <folder> <request>   one request, with the real system
#include "../../infrastructure/AtomicFile.h"
#include "../../infrastructure/FileLock.h"
#include "../DeviceSecrets.h"
#include "../../../src-shared/cpp/bineye/secrets/json_text.h"

#include <chrono>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
#include <map>
#include <set>
#include <thread>

namespace fs = std::filesystem;
using namespace bineye::secrets;
using namespace std::chrono_literals;

static int failures = 0;

static void check(const std::string& what, bool isRight) {
    if (isRight) return;
    ++failures;
    std::printf("FAIL %s\n", what.c_str());
}

static std::string slurp(const fs::path& path) {
    std::ifstream in(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(in), {}};
}
static void put(const fs::path& path, const std::string& text) {
    std::ofstream(path, std::ios::binary | std::ios::trunc) << text;
}
static std::string made(const char* name) {
    return slurp(fs::path(DEVICE_SECRETS_FILES) / name);
}

static const std::string kOne = "a0000000000000000000000000000001";
static const std::string kTwo = "b0000000000000000000000000000002";
static const std::string kPlainTwo = "\"\xCE\xBA\xF0\x9F\x98\x80\n\\/";

static SecretBytes portalKeyOf(const std::string& id) {
    std::string secret;
    while (secret.size() < 64) secret += "the portal\xE2\x80\x99s own secret ";
    return keyOfBytes(std::string_view(secret).substr(0, 64), id, "BinEye secrets");
}

static SecretBytes keyFor(const SecretsFile& file, const char* password) {
    if (file.keeper.isPassword) return keyOfPassword(password, file.keeper.password, {});
    return portalKeyOf(file.id);
}

// ---- the file -----------------------------------------------------------------------------------

static void filesFromOutside() {
    for (const auto& [name, password] :
         {std::pair("password.secrets", "blue kettl\xC3\xA9 42"), std::pair("small.secrets", "pw"),
          std::pair("portal.secrets", "")}) {
        SecretsFile file;
        Values values;
        check(std::string(name) + " is read", readSecretsFile(made(name), file) == FileState::ok &&
                                                  file.entries.size() == 2 &&
                                                  file.entries[0].name == "API_KEY" &&
                                                  file.entries[0].changed == 1'798'740'000'000 &&
                                                  file.entries[1].name == "_other2");
        check(std::string(name) + " is opened",
              openValues(file, view(keyFor(file, password)), values) == Opened::ok &&
                  view(values[kOne].value) == "blue-kettle-42" &&
                  view(values[kTwo].value) == kPlainTwo);
        check(std::string(name) + " isn't opened with another key",
              openValues(file, view(randomKey()), values) == Opened::wrongKey && values.empty());
    }
    SecretsFile file;
    Values values;
    check("one without secrets",
          readSecretsFile(made("empty.secrets"), file) == FileState::ok &&
              openValues(file, view(portalKeyOf(file.id)), values) == Opened::ok);
}

// What this version doesn't know is written again, in each place where it can be
static void unknownFields() {
    SecretsFile file, again;
    Values values, back;
    readSecretsFile(made("more.secrets"), file);
    const SecretBytes key = portalKeyOf(file.id);
    check("a file with more in it", openValues(file, view(key), values) == Opened::ok);
    file.entries[0].name = "RENAMED";
    values[kOne].value = secretBytes("another");
    const std::string text = writeSecretsFile(file, view(key), values);
    check("written again", readSecretsFile(text, again) == FileState::ok &&
                               openValues(again, view(key), back) == Opened::ok);
    check("its own field", again.rest.find("\"order\"") != std::string::npos);
    check("one beside a name", again.entries[0].rest == file.entries[0].rest &&
                                   again.entries[0].rest.find("\"note\"") != std::string::npos);
    check("those beside a value",
          view(back[kOne].value) == "another" &&
              view(back[kOne].rest) ==
                  R"(, "hosts": ["https://api.example.com"], "n": 12345678901234567890)");
    check("two writes have two nonces", again.nonce != file.nonce);
}

static void changedBytes() {
    const std::string text = made("small.secrets");
    SecretsFile file;
    readSecretsFile(text, file);
    const SecretBytes key = keyFor(file, "pw");
    const size_t last = text.rfind("}");
    size_t opened = 0, refused = 0;
    for (size_t at = 0; at < last; ++at)
        for (const int bit : {0, 1, 5}) {
            std::string changed = text;
            changed[at] = static_cast<char>(changed[at] ^ (1 << bit));
            SecretsFile other;
            Values values;
            if (readSecretsFile(changed, other) != FileState::ok)
                ++refused;
            else if (openValues(other, view(key), values) != Opened::wrongKey)
                ++opened;
        }
    check("no changed byte goes unseen", opened == 0 && refused > 0 && refused < 3 * last);
    Values values;
    check("the control: unchanged it opens", openValues(file, view(key), values) == Opened::ok);
    for (size_t size = 0; size <= last; ++size) {
        SecretsFile cut;
        if (readSecretsFile(std::string_view(text).substr(0, size), cut) != FileState::damaged) {
            check("a file cut at " + std::to_string(size), false);
            break;
        }
    }
}

static std::string replaced(std::string text, const std::string& from, const std::string& to) {
    const auto at = text.find(from);
    if (at == std::string::npos) {
        check("the test's own text: " + from, false);
        return text;
    }
    return text.replace(at, from.size(), to);
}

static void bounds() {
    const std::string text = made("password.secrets");
    SecretsFile file;
    const auto state = [&](const std::string& from, const std::string& to) {
        return readSecretsFile(replaced(text, from, to), file);
    };
    check("1 GiB", state("65536", "1048576") == FileState::ok);
    check("more than 1 GiB", state("65536", "1048577") == FileState::damaged);
    check("a number past 32 bits", state("65536", "4294967360") == FileState::damaged);
    check("too little memory for its lanes", state("65536", "31") == FileState::damaged);
    check("16 passes", state("\"passes\": 3", "\"passes\": 16") == FileState::ok);
    check("17 passes", state("\"passes\": 3", "\"passes\": 17") == FileState::damaged);
    check("no passes", state("\"passes\": 3", "\"passes\": 0") == FileState::damaged);
    check("16 lanes", state("\"lanes\": 4", "\"lanes\": 16") == FileState::ok);
    check("17 lanes", state("\"lanes\": 4", "\"lanes\": 17") == FileState::damaged);
    check("no lanes", state("\"lanes\": 4", "\"lanes\": 0") == FileState::damaged);
    check("a fraction", state("\"lanes\": 4", "\"lanes\": 4.5") == FileState::damaged);
    check("a salt too short", state("c2l4dGVlbiBieXRlcyAuLg==", "c2l4dA==") == FileState::damaged);
    check("another derivation", state("argon2id", "argon2i") == FileState::damaged);
    check("a newer version", state("\"version\": 1", "\"version\": 2") == FileState::newer);
    check("no version", state("\"version\": 1", "\"version\": \"1\"") == FileState::damaged);
    check("two of one name", state("_other2", "API_KEY") == FileState::damaged);
    check("two of one id", state(kTwo, kOne) == FileState::damaged);
    check("a name that no Secret has", state("API_KEY", "API KEY") == FileState::damaged);
    check("a member twice", state("\"nonce\"", "\"id\"") == FileState::damaged);
    check(
        "something behind the values",
        readSecretsFile(text.substr(0, text.size() - 1) + ",\"x\":1}", file) == FileState::damaged);
    check("no JSON", readSecretsFile("secrets", file) == FileState::damaged &&
                         readSecretsFile("", file) == FileState::damaged &&
                         readSecretsFile(std::string(1u << 20, '['), file) == FileState::damaged);
}

static void texts() {
    const auto read = [](const char* quoted) {
        const auto text = json::text(quoted);
        return text ? std::string(view(*text)) : "none";
    };
    check("escapes", read(R"("\u00e9\/\t\ud83d\ude00")") == "\xC3\xA9/\t\xF0\x9F\x98\x80");
    for (const char* wrong : {R"("\ud83d")", R"("\ud83dx")", R"("\ude00")", R"("\ud83d\u0041")",
                              R"("\u12")", R"("\x")"})
        check(std::string("no text: ") + wrong, read(wrong) == "none");
    std::string all;
    for (int c = 0; c < 128; ++c) all += static_cast<char>(c);
    SecretBytes quoted;
    json::putText(quoted, all);
    const auto back = json::text(view(quoted));
    check("every ASCII character and back", back && view(*back) == all);
}

// ---- the requests -------------------------------------------------------------------------------

// A system that several windows of a test share
struct Keyring {
    std::mutex mu;
    std::map<std::string, std::string> keys;
    std::atomic<bool> isLocked{false};
    // `take` and `make` wait for this
    std::atomic<bool> isAsking{false};
    NoSystem unavailable = NoSystem::none;
    std::atomic<int> asked{0};
    // What it does with a new key, saying each time that it kept it
    enum class Keeps { it, nothing, another } keeps = Keeps::it;
};

class TestKey : public SystemKey {
public:
    explicit TestKey(Keyring& ring, bool asksUnforeseen = false)
        : ring_(ring), asks_(asksUnforeseen) {}
    const char* kind() const override { return "test"; }
    bool asksUnforeseen() const override { return asks_; }
    NoSystem unavailable() override { return ring_.unavailable; }
    SystemAnswer look(const std::string& id) override {
        if (ring_.unavailable != NoSystem::none) return SystemAnswer::noSystem;
        if (asks_) return SystemAnswer::ok;
        std::lock_guard<std::mutex> lock(ring_.mu);
        if (ring_.isLocked) return SystemAnswer::locked;
        return ring_.keys.count(id) ? SystemAnswer::ok : SystemAnswer::missing;
    }
    SystemAnswer make(const std::string& id, SecretBytes& key, std::string& blob,
                      const Question& question) override {
        if (const auto answer = wait(question); answer != SystemAnswer::ok) return answer;
        key = randomKey();
        blob = "a blob";
        std::lock_guard<std::mutex> lock(ring_.mu);
        if (ring_.keeps == Keyring::Keeps::it) ring_.keys[id] = view(key);
        if (ring_.keeps == Keyring::Keeps::another) ring_.keys[id] = view(randomKey());
        return SystemAnswer::ok;
    }
    SystemAnswer take(const std::string& id, const std::string& blob, SecretBytes& key,
                      const Question& question) override {
        if (const auto answer = wait(question); answer != SystemAnswer::ok) return answer;
        check("the blob comes back", blob == "a blob");
        std::lock_guard<std::mutex> lock(ring_.mu);
        const auto found = ring_.keys.find(id);
        if (found == ring_.keys.end()) return SystemAnswer::missing;
        key = secretBytes(found->second);
        return SystemAnswer::ok;
    }
    void remove(const std::string& id) override {
        std::lock_guard<std::mutex> lock(ring_.mu);
        ring_.keys.erase(id);
    }

private:
    SystemAnswer wait(const Question& question) {
        if (ring_.unavailable != NoSystem::none) return SystemAnswer::noSystem;
        ++ring_.asked;
        while (ring_.isAsking && !question.isGivenUp) std::this_thread::yield();
        return ring_.isLocked || question.isGivenUp ? SystemAnswer::locked : SystemAnswer::ok;
    }
    Keyring& ring_;
    const bool asks_;
};

static std::map<std::string, std::set<std::string>> documentsUse;

static Documents documents() {
    return {
        [](const std::string& doc, const std::string&) -> std::optional<std::vector<std::string>> {
            if (doc == "unknown") return std::nullopt;
            const auto& ids = documentsUse[doc];
            return std::vector<std::string>(ids.begin(), ids.end());
        },
        [](const std::string& doc, const std::string&, const std::string& id, bool isAllowed) {
            if (doc == "unknown") return false;
            if (isAllowed)
                documentsUse[doc].insert(id);
            else
                documentsUse[doc].erase(id);
            return true;
        }};
}

struct Window {
    DeviceSecrets secrets;
    Window(const fs::path& folder, Keyring& ring, bool asksUnforeseen = false)
        : secrets(folder, std::make_unique<TestKey>(ring, asksUnforeseen), documents()) {}
    std::string ask(const std::string& request) {
        return std::string(view(secrets.answer(request)));
    }
    std::string idOf(const std::string& reply) {
        const auto all = json::members(reply);
        return all ? json::getText(*all, "id") : "";
    }
    std::string keep(const std::string& name, const std::string& value) {
        return idOf(ask(R"({"op":"keep","name":")" + name + R"(","value":")" + value + "\"}"));
    }
};

static bool has(const std::string& text, const std::string& part) {
    return text.find(part) != std::string::npos;
}

static const std::string kList = R"({"op":"list"})";
static std::string readOf(const char* doc, bool isAsked = false) {
    return std::string(R"({"op":"read","docPath":"","doc":")") + doc + "\"" +
           (isAsked ? ",\"isAsked\":true}" : "}");
}
static std::string withId(const char* op, const std::string& id, const char* doc = "a") {
    return std::string("{\"op\":\"") + op + R"(","docPath":"","doc":")" + doc + R"(","id":")" + id +
           "\"}";
}
static std::string withPassword(const char* op, const char* password) {
    return std::string("{\"op\":\"") + op + R"(","by":"password","password":")" + password + "\"}";
}

static fs::path fresh(const fs::path& root, const char* name) {
    documentsUse.clear();
    return root / name;
}

static void keepAndUse(const fs::path& root) {
    const auto folder = fresh(root, "keep");
    Keyring ring;
    Window one(folder, ring);
    check("nothing yet",
          one.ask(kList) == R"({"state": "none", "secrets": [], "system": {"available": true}})");
    check("asking made no file", !fs::exists(folder));
    const auto id = one.keep("API_KEY", "blue-kettle-42");
    check("kept", id.size() == 32);
    const auto list = one.ask(kList);
    check("listed", has(list, R"("state": "ready", "by": "system")") && has(list, "API_KEY") &&
                        !has(list, "kettle"));
    check("the value isn't in the file", !has(slurp(folder / "secrets.json"), "kettle"));
    check("no document may use it yet",
          has(one.ask(readOf("a")), R"("allowed": [], "values": {}})"));
    check("allowed", one.ask(withId("allow", id)) == R"({"state": "ready", "by": "system"})");
    check("given", has(one.ask(readOf("a")), R"("values": {"API_KEY": "blue-kettle-42"}})"));
    check("not to another", !has(one.ask(readOf("b")), "kettle"));
    check("nor to one the host doesn't know",
          one.ask(readOf("unknown")) == R"({"error": "notApproved"})" &&
              one.ask(withId("allow", id, "unknown")) == R"({"error": "notApproved"})");
    check("not two of one name", one.ask(R"({"op":"keep","name":"API_KEY","value":"x"})") ==
                                     R"({"error": "nameTaken", "id": ")" + id + "\"}");
    check("replaced",
          has(one.ask(R"({"op":"keep","name":"API_KEY","value":"red","replaces":")" + id + "\"}"),
              id) &&
              has(one.ask(readOf("a")), R"({"API_KEY": "red"})"));
    Window two(folder, ring);
    check("another window has it too", has(two.ask(readOf("a")), "red"));
    check("left", has(two.ask(withId("leave", id)), "ready") && !has(one.ask(readOf("a")), "red"));
    one.ask(withId("allow", id));
    check("deleted there", has(two.ask(withId("delete", id)), "ready"));
    check("gone here", !has(one.ask(kList), "API_KEY"));
    const auto next = one.keep("API_KEY", "green");
    check("a new one of that name is another", next != id && !has(one.ask(readOf("a")), "green"));
    check("what isn't there", one.ask(withId("delete", id)) == R"({"error": "notThere"})" &&
                                  one.ask(withId("allow", id)) == R"({"error": "notThere"})");
    for (const char* wrong :
         {"", "[]", "{}", R"({"op":"keep","name":"A B","value":"x"})",
          R"({"op":"keep","name":"A","value":""})", R"({"op":"keep","name":"A","value":3})",
          R"({"op":"keep","name":"A","value":"\ud800"})", R"({"op":"protect"})",
          R"({"op":"protect","by":"password"})",
          R"({"op":"protect","by":"password","password":""})"})
        check(std::string("refused: ") + wrong, one.ask(wrong) == R"({"error": "badRequest"})");
    check("a value of 1 MiB", one.keep("LARGE", std::string(1u << 20, 'x')).size() == 32);
    check("and not one more", one.keep("LARGER", std::string((1u << 20) + 1, 'x')).empty());
}

static std::string protect(const std::string& password, const std::string& current) {
    return R"({"op":"protect","by":)" +
           (password.empty() ? R"("system")" : R"("password","password":")" + password + "\"") +
           (current.empty() ? "" : R"(,"current":")" + current + "\"") + "}";
}

static void withThePassword(const fs::path& root) {
    const auto folder = fresh(root, "password");
    Keyring ring;
    Window one(folder, ring), two(folder, ring);
    const auto id = one.keep("API_KEY", "blue");
    one.ask(withId("allow", id));
    two.ask(readOf("a"));
    const auto old = ring.keys.begin()->first;
    check("a password now",
          one.ask(withPassword("protect", "pw")) == R"({"state": "ready", "by": "password"})");
    check("the system's key is gone", ring.keys.empty());
    check("open here", has(one.ask(readOf("a")), "blue"));
    check("locked there, though it had the old key",
          two.ask(readOf("a", true)) == R"({"state": "locked", "by": "password", "allowed": [")" +
                                            id + R"("], "values": {}})");
    check("no change while it's locked",
          two.keep("B", "x").empty() && two.ask(withId("delete", id)) == R"({"error": "locked"})");
    check("a wrong one", two.ask(withPassword("unlock", "PW")) == R"({"error": "wrongPassword"})" &&
                             has(two.ask(kList), "locked"));
    check("the right one",
          has(two.ask(withPassword("unlock", "pw")), "ready") && has(two.ask(readOf("a")), "blue"));
    check("each window locks itself", has(one.ask(R"({"op":"lock"})"), "locked") &&
                                          !has(one.ask(readOf("a", true)), "blue") &&
                                          has(two.ask(readOf("a")), "blue"));
    const auto wrong = R"({"error": "wrongPassword"})";
    const auto before = slurp(folder / "secrets.json");
    for (const std::string current : {"", "PW"})
        check("a store that is open needs its password all the same",
              two.ask(protect("new", current)) == wrong && two.ask(protect("", current)) == wrong);
    check("nothing changed", slurp(folder / "secrets.json") == before && ring.keys.empty() &&
                                 has(two.ask(readOf("a")), "blue"));
    check("another password", has(two.ask(protect("new", "pw")), "ready") &&
                                  has(one.ask(withPassword("unlock", "pw")), "wrongPassword"));
    check("the one before is wrong in the other window",
          one.ask(protect("mine", "pw")) == wrong && has(one.ask(kList), "locked"));
    check("the right one opens a locked store too",
          has(one.ask(protect("newer", "new")), "ready") && has(one.ask(readOf("a")), "blue"));

    // The other window changes it after this one's password was found right
    ring.isAsking = true;
    ring.asked = 0;
    std::string late;
    std::thread waiting([&] { late = one.ask(protect("", "newer")); });
    while (ring.asked == 0) std::this_thread::sleep_for(1ms);
    check("changed in between", has(two.ask(protect("last", "newer")), "ready"));
    ring.isAsking = false;
    waiting.join();
    check("the old one is wrong then",
          late == wrong && ring.keys.empty() && has(two.ask(readOf("a")), "blue"));

    check("back to the system", has(one.ask(protect("", "last")), "system") &&
                                    ring.keys.size() == 1 && ring.keys.begin()->first != old &&
                                    has(two.ask(readOf("a")), "blue"));
    check("which needs none", has(two.ask(protect("pw", "")), "ready") &&
                                  has(two.ask(protect("", "pw")), "ready") &&
                                  has(two.ask(protect("pw", "never")), "ready"));

    // Giving up ends the making of a key from the current one too
    std::string given;
    std::thread asks([&] { given = two.ask(protect("new", "pw")); });
    const auto until = std::chrono::steady_clock::now() + 10ms;
    while (std::chrono::steady_clock::now() < until) std::this_thread::yield();
    two.ask(R"({"op":"giveUp"})");
    asks.join();
    check("given up", given == R"({"error": "locked"})" && has(two.ask(readOf("a")), "blue") &&
                          has(one.ask(withPassword("unlock", "pw")), "ready"));
}

static void withoutASystem(const fs::path& root) {
    const auto folder = fresh(root, "none");
    Keyring ring;
    ring.unavailable = NoSystem::noKeyring;
    Window one(folder, ring);
    check("it says so", has(one.ask(kList), R"({"available": false, "why": "noKeyring"})"));
    check("no store is made",
          one.ask(R"({"op":"keep","name":"A","value":"x"})") == R"({"error": "noSystem"})" &&
              !fs::exists(folder / "secrets.json"));
    check("but with a password",
          has(one.ask(withPassword("protect", "pw")), "ready") && one.keep("A", "x").size() == 32);
    check("not back", one.ask(protect("", "pw")) == R"({"error": "noSystem"})" &&
                          has(one.ask(kList), "\"password\""));
    ring.unavailable = NoSystem::none;
    one.ask(protect("", "pw"));
    ring.unavailable = NoSystem::noService;
    Window two(folder, ring);
    check("the system is gone", has(two.ask(kList), "noSystem") && has(two.ask(kList), "\"A\""));
}

// A system that says "kept" and didn't: no file is written with that key
static void notKept(const fs::path& root) {
    for (const auto keeps : {Keyring::Keeps::nothing, Keyring::Keeps::another}) {
        const auto folder = fresh(root, keeps == Keyring::Keeps::nothing ? "nothing" : "another");
        const auto file = folder / "secrets.json";
        Keyring ring;
        ring.keeps = keeps;
        const auto no = R"({"error": "noSystem"})";
        const auto keep = R"({"op":"keep","name":"API_KEY","value":"blue"})";
        Window one(folder, ring);
        check("no store with a key that isn't there", one.ask(keep) == no && !fs::exists(file) &&
                                                          ring.keys.empty() &&
                                                          has(one.ask(kList), "\"none\""));
        check("one with a password", has(one.ask(withPassword("protect", "pw")), "ready"));
        one.ask(withId("allow", one.keep("API_KEY", "blue")));
        const auto before = slurp(file);
        check("the password stays", one.ask(protect("", "pw")) == no && slurp(file) == before &&
                                        ring.keys.empty() && has(one.ask(readOf("a")), "blue"));
        Window two(folder, ring);
        check("and opens it elsewhere", has(two.ask(withPassword("unlock", "pw")), "ready") &&
                                            has(two.ask(readOf("a")), "blue"));
        ring.keeps = Keyring::Keeps::it;
        check("once it keeps it", has(one.ask(protect("", "pw")), "system"));
    }
    // A portal has nothing to look at, and is asked twice in all
    const auto folder = fresh(root, "cancelled");
    Keyring ring;
    ring.keeps = Keyring::Keeps::another;
    Window portal(folder, ring, true);
    check("a cancelled question's bytes",
          portal.keep("A", "x").empty() && !fs::exists(folder / "secrets.json"));
    ring.keeps = Keyring::Keeps::it;
    ring.asked = 0;
    check("two questions", portal.keep("A", "x").size() == 32 && ring.asked == 2);
}

static void lostAndDamaged(const fs::path& root) {
    const auto folder = fresh(root, "lost");
    Keyring ring;
    Window one(folder, ring);
    const auto id = one.keep("API_KEY", "blue");
    one.ask(withId("allow", id));
    const auto file = folder / "secrets.json";
    const auto text = slurp(file);
    const auto same = [&](const std::string& state) {
        Window later(folder, ring);
        const auto before = slurp(file);
        check(state + " is said", has(later.ask(readOf("a", true)), "\"" + state + "\"") &&
                                      has(later.ask(kList), "\"" + state + "\"") &&
                                      has(later.ask(R"({"op":"unlock"})"), state));
        check(state + ": nothing is changed",
              later.ask(R"({"op":"keep","name":"B","value":"x"})") ==
                      "{\"error\": \"" + state + "\"}" &&
                  later.ask(withId("delete", id)) == "{\"error\": \"" + state + "\"}" &&
                  later.ask(withPassword("protect", "pw")) == "{\"error\": \"" + state + "\"}" &&
                  slurp(file) == before);
    };
    const auto key = ring.keys.begin()->second;
    ring.keys.begin()->second = std::string(32, 'k');
    same("keyLost");
    {
        Window later(folder, ring);
        later.ask(readOf("a", true));
        ring.keys.begin()->second = key;
        check("the key is back: Try again", has(later.ask(R"({"op":"unlock"})"), "ready"));
    }
    const auto kept = ring.keys;
    ring.keys.clear();
    same("keyLost");
    ring.keys = kept;
    put(file, text.substr(0, 100));
    same("damaged");
    check("the ids stay", has(one.ask(readOf("a")), id));
    put(file, replaced(text, "\"version\": 1", "\"version\": 7"));
    same("newer");
    put(file, replaced(text, "\"test\"", "\"keychain\""));
    same("noSystem");
    check("an empty one", one.ask(R"({"op":"startEmpty"})") == R"({"state": "none"})");
    size_t aside = 0;
    for (const auto& entry : fs::directory_iterator(folder))
        if (has(entry.path().filename().string(), "secrets.old.")) {
            ++aside;
            check("the old one is kept", has(slurp(entry.path()), "keychain"));
        }
    check("one file aside", aside == 1 && one.keep("API_KEY", "x").size() == 32);
}

static void questions(const fs::path& root) {
    const auto folder = fresh(root, "ask");
    Keyring ring;
    const auto id = [&] {
        Window first(folder, ring);
        const auto id = first.keep("API_KEY", "blue");
        first.ask(withId("allow", id));
        return id;
    }();
    ring.isLocked = true;
    ring.asked = 0;
    Window one(folder, ring);
    check("locked, and nothing was asked",
          has(one.ask(readOf("a")), "locked") && has(one.ask(kList), "locked") && ring.asked == 0);
    check("a press asks", has(one.ask(readOf("a", true)), "locked") && ring.asked == 1);
    ring.isLocked = false;

    // The question stays on the screen: the rest goes on, and it can be given up
    ring.isAsking = true;
    std::string reply;
    std::thread waiting([&] { reply = one.ask(readOf("a", true)); });
    while (ring.asked < 2) std::this_thread::sleep_for(1ms);
    check("the list meanwhile", has(one.ask(kList), "API_KEY"));
    one.ask(R"({"op":"giveUp"})");
    waiting.join();
    check("given up", has(reply, "locked") && !has(reply, "blue"));
    ring.isAsking = false;
    check("and asked again", has(one.ask(readOf("a", true)), "blue"));

    // The answer and the giving up in the same moment: whole or not at all
    int taken = 0;
    for (int round = 0; round < 400; ++round) {
        Window window(folder, ring);
        ring.isAsking = true;
        const int before = ring.asked;
        std::string said;
        std::thread asks([&] { said = window.ask(readOf("a", true)); });
        while (ring.asked == before) std::this_thread::yield();
        std::thread answers([&] { ring.isAsking = false; });
        // From well before the answer to well after it
        const auto until = std::chrono::steady_clock::now() + std::chrono::microseconds(5 * round);
        while (std::chrono::steady_clock::now() < until) std::this_thread::yield();
        window.ask(round % 2 ? R"({"op":"giveUp"})" : R"({"op":"lock"})");
        answers.join();
        asks.join();
        const bool isGiven = has(said, R"({"API_KEY": "blue"})");
        taken += isGiven;
        if (isGiven == has(said, "\"locked\"")) check("half an answer: " + said, false);
    }
    std::printf("the answer came first in %d of 400\n", taken);

    // One that can't be foreseen comes up once by itself, and then only for a press
    ring.isLocked = true;
    ring.asked = 0;
    Window portal(folder, ring, true);
    for (int i = 0; i < 3; ++i) portal.ask(readOf("a"));
    check("once by itself", ring.asked == 1 && has(portal.ask(kList), "locked"));
    portal.ask(readOf("a", true));
    check("and for a press", ring.asked == 2);
    portal.ask(readOf("b"));
    check("never for a document without one", ring.asked == 2);

    ring.isLocked = false;
    Window ended(folder, ring);
    ended.secrets.end();
    check("nothing after the end", !has(ended.ask(readOf("a", true)), "blue"));
    check("the ids of names", one.secrets.idsOf({"API_KEY", "B"}) == std::vector<std::string>{id});
}

static void privateFile([[maybe_unused]] const fs::path& root) {
#ifndef _WIN32
    const auto mode = fs::status(root / "keep" / "secrets.json").permissions();
    check("no other user may read it", (mode & fs::perms::all) == static_cast<fs::perms>(0600));
#endif
}

// ---- with arguments -----------------------------------------------------------------------------

static int add(const fs::path& folder, const std::string& name, int count) {
    DeviceSecrets secrets(folder, systemKey(), documents());
    int lost = 0;
    for (int i = 0; i < count; ++i) {
        const auto reply = secrets.answer(R"({"op":"keep","name":")" + name + "_" +
                                          std::to_string(i) + R"(","value":"v"})");
        if (has(std::string(view(reply)), "error")) {
            ++lost;
            std::printf("%s %d: %s\n", name.c_str(), i, std::string(view(reply)).c_str());
        }
    }
    return lost;
}

static int ask(const fs::path& folder, const std::string& request) {
    DeviceSecrets secrets(folder, systemKey(), documents());
    // Every document of this program may use all that is there
    const auto list = std::string(view(secrets.answer(kList)));
    for (size_t at = list.find("{\"id\": \""); at != std::string::npos;
         at = list.find("{\"id\": \"", at + 1))
        documentsUse["a"].insert(list.substr(at + 8, 32));
    const auto start = std::chrono::steady_clock::now();
    const auto reply = secrets.answer(request);
    const auto took = std::chrono::steady_clock::now() - start;
    std::printf(
        "%.*s\n%d ms\n", static_cast<int>(reply.size()), reply.data(),
        static_cast<int>(std::chrono::duration_cast<std::chrono::milliseconds>(took).count()));
    return 0;
}

static int real(const fs::path& folder) {
    const auto key = systemKey();
    const auto window = [&] { return DeviceSecrets(folder, systemKey(), documents()); };
    const auto text = [](SecretBytes reply) { return std::string(view(reply)); };
    std::printf("%s, unavailable: %d\n", key->kind(), static_cast<int>(key->unavailable()));
    auto one = window();
    const auto kept =
        text(one.answer(R"({"op":"keep","name":"API_KEY","value":"blue-kettle-42"})"));
    std::printf("keep: %s\n", kept.c_str());
    const auto all = json::members(kept);
    const auto id = all ? json::getText(*all, "id") : "";
    check("kept", id.size() == 32);
    one.answer(withId("allow", id));
    auto two = window();
    const auto read = text(two.answer(readOf("a")));
    std::printf("read: %s\n", read.c_str());
    check("another window reads it unasked", has(read, "blue-kettle-42"));
    SecretsFile file;
    readSecretsFile(slurp(folder / "secrets.json"), file);
    check("its key is there", key->look(file.id) == SystemAnswer::ok);
    check("a password", has(text(two.answer(withPassword("protect", "pw"))), "ready"));
    check("the system's key was removed", key->look(file.id) != SystemAnswer::ok ||
                                              std::string(key->kind()) == "dpapi" ||
                                              std::string(key->kind()) == "portal");
    check("back", has(text(two.answer(protect("", "pw"))), "ready"));
    check("read again", has(text(one.answer(readOf("a"))), "blue-kettle-42"));
    readSecretsFile(slurp(folder / "secrets.json"), file);
    key->remove(file.id);
    fs::remove_all(folder);
    std::printf(failures ? "%d failures\n" : "the real system: OK\n", failures);
    return failures != 0;
}

int main(int argc, char** argv) {
    const std::string mode = argc > 1 ? argv[1] : "";
    if (mode == "--add" && argc == 5) return add(fs::u8path(argv[2]), argv[3], std::atoi(argv[4]));
    if (mode == "--system" && argc == 3) return real(fs::u8path(argv[2]));
    if (mode == "--ask" && argc == 4) return ask(fs::u8path(argv[2]), argv[3]);

    const fs::path root = fs::temp_directory_path() / ("device-secrets-" + newId());
    fs::create_directories(root);
    filesFromOutside();
    unknownFields();
    changedBytes();
    bounds();
    texts();
    keepAndUse(root);
    withThePassword(root);
    withoutASystem(root);
    notKept(root);
    lostAndDamaged(root);
    questions(root);
    privateFile(root);
    fs::remove_all(root);
    std::printf(failures ? "%d failures\n" : "device secrets: OK\n", failures);
    return failures != 0;
}

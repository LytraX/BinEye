// This computer's secrets as a program reads them (src-bin/secrets/ReadStores.h): against stores in
// a folder of the test's own, with keys of the test's own, never the system's
#include "script_host.h"

#include "../../src-bin/secrets/ReadStores.h"
#include "../../src-shared/cpp/bineye/secrets/json_text.h"
#include "../../src-shared/cpp/running/identity.h"

#include <atomic>
#include <chrono>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <map>
#include <thread>

namespace fs = std::filesystem;
using namespace bineye::secrets;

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
    fs::create_directories(path.parent_path());
    std::ofstream(path, std::ios::binary | std::ios::trunc) << text;
}
static bool has(const std::string& text, const std::string& part) {
    return text.find(part) != std::string::npos;
}

// What the test's own system knows and was asked
struct System {
    std::string key;
    NoSystem unavailable = NoSystem::none;
    bool isLocked = false;
    bool isSilent = false;
    std::atomic<int> looked{0}, taken{0}, changed{0};
};

class TestKey : public SystemKey {
public:
    explicit TestKey(System& system) : system_(system) {}
    const char* kind() const override { return "test"; }
    NoSystem unavailable() override { return system_.unavailable; }
    SystemAnswer look(const std::string&) override {
        ++system_.looked;
        if (system_.unavailable != NoSystem::none) return SystemAnswer::noSystem;
        return system_.isLocked ? SystemAnswer::locked : SystemAnswer::ok;
    }
    SystemAnswer make(const std::string&, SecretBytes& key, std::string&,
                      const Question&) override {
        ++system_.changed;
        key = randomKey();
        system_.key = view(key);
        return SystemAnswer::ok;
    }
    SystemAnswer take(const std::string&, const std::string&, SecretBytes& key,
                      const Question& question) override {
        ++system_.taken;
        while (system_.isSilent && !question.isGivenUp) std::this_thread::yield();
        if (question.isGivenUp) return SystemAnswer::locked;
        key = secretBytes(system_.key);
        return SystemAnswer::ok;
    }
    void remove(const std::string&) override { ++system_.changed; }

private:
    System& system_;
};

static std::string idIn(const std::string& reply) {
    const auto all = json::members(reply);
    return all ? json::getText(*all, "id") : "";
}

// Two secrets kept as the app keeps them; their ids
static std::pair<std::string, std::string> kept(const fs::path& folder, System& system) {
    DeviceSecrets app(folder, std::make_unique<TestKey>(system), {});
    const auto keep = [&](const char* request) {
        return idIn(std::string(view(app.answer(request))));
    };
    const auto one = keep(R"({"op":"keep","name":"API_KEY","value":"made-for-this"})");
    const auto two = keep(R"({"op":"keep","name":"OTHER","value":"made-too"})");
    return {one, two};
}

static std::string quoted(const std::string& text) {
    std::string out;
    json::putText(out, text);
    return out;
}
static std::string listFor(const std::string& doc, const fs::path& file) {
    return R"({"op":"list","doc":)" + quoted(doc) + R"(,"docPath":)" +
           quoted(bineye::running::utf8Of(file)) + "}";
}
static std::string readOf(int at, const std::vector<std::string>& ids, const char* more = "") {
    std::string all;
    for (const auto& id : ids) all += (all.empty() ? "" : ",") + quoted(id);
    return R"({"op":"read","at":)" + std::to_string(at) + R"(,"ids":[)" + all + "]" + more + "}";
}

// Every file below the folder with its bytes and time: what was written shows in it
static std::map<std::string, std::string> everything(const fs::path& folder) {
    std::map<std::string, std::string> all;
    for (const auto& one : fs::recursive_directory_iterator(folder)) {
        const auto time = one.last_write_time().time_since_epoch().count();
        all[bineye::running::utf8Of(one.path())] = std::to_string(static_cast<long long>(time)) +
                                                   (one.is_directory() ? "/" : slurp(one.path()));
    }
    return all;
}

struct Case {
    fs::path root;
    System system;
    std::vector<StorePlace> places;
    std::string ask(const std::string& request) {
        ReadStores stores(places, [&] { return std::make_unique<TestKey>(system); });
        return std::string(view(stores.answer(request)));
    }
};

static void namesAlone(const fs::path& root) {
    Case its{root, {}, {{"app", root / "app"}, {"store", root / "none"}}};
    const auto ids = kept(root / "app", its.system);
    const fs::path file =
        root / bineye::running::pathFrom(
                   "\xCE\x88\xCE\xB3\xCE\xB3\xCF\x81\xCE\xB1\xCF\x86\xCE\xBF.bitsmixer.bineye");
    put(file, "{}");
    its.system.looked = its.system.taken = 0;
    const auto before = everything(root);
    const auto reply = its.ask(listFor("doc-1", file));
    check("the names", has(reply, R"("place": "app", "state": "ready", "by": "system")") &&
                           has(reply, ids.first) && has(reply, R"("name": "OTHER")"));
    check("nothing allowed without the list", !has(reply, R"("isAllowed": true)"));
    check("no store that isn't there", !has(reply, R"("store")"));
    check("no value among the names", !has(reply, "made-"));
    check("the system isn't asked for names", its.system.looked == 0 && its.system.taken == 0);
    check("nothing written", everything(root) == before);
}

// The list as the app writes it, its key worked out here by hand
static void allowed(const fs::path& root) {
    Case its{root, {}, {{"app", root / "app"}}};
    const auto ids = kept(root / "app", its.system);
    const fs::path file = root / "My.bitsmixer.bineye", copy = root / "Copy.bitsmixer.bineye";
    put(file, "{}");
    put(copy, "{}");
    std::string place = bineye::running::utf8Of(*bineye::running::resolved(file));
#ifdef _WIN32
    for (char& c : place)
        if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
#endif
    const auto choices = root / "app" / "bitsmixer" / "save-destinations.json";
    put(choices, "{" + quoted("doc-1 " + place) +
                     R"(: {"node1": "C:\\out.bin", "secrets:device": ")" + ids.second + " " +
                     std::string(32, '0') + "\"}}");
    const auto isAllowed = [&](const std::string& doc, const fs::path& of) {
        const auto reply = its.ask(listFor(doc, of));
        check("never the other one", !has(reply, R"("name": "API_KEY", "isAllowed": true)"));
        return has(reply, R"("name": "OTHER", "isAllowed": true)");
    };
    check("the document allowed", isAllowed("doc-1", file));
    check("another document at its place", !isAllowed("doc-2", file));
    check("its copy elsewhere", !isAllowed("doc-1", copy));
    check("no id", !isAllowed("", file));
#ifdef _WIN32
    check("by another spelling", isAllowed("doc-1", root / "MY.BITSMIXER.bineye"));
#endif
    put(choices, "{\"doc-1");
    check("a broken list allows nothing", !isAllowed("doc-1", file));
}

static void values(const fs::path& root) {
    Case its{root, {}, {{"app", root / "app"}, {"store", root / "store"}}};
    const auto ids = kept(root / "app", its.system);
    const auto before = everything(root);
    its.system.changed = 0;
    auto reply = its.ask(readOf(0, {ids.first}));
    check("the one wanted", has(reply, R"("API_KEY": "made-for-this")") && !has(reply, "made-too"));
    check("none wanted", !has(its.ask(readOf(0, {})), "made-"));
    check("a store that isn't there", has(its.ask(readOf(1, {ids.first})), R"("state": "none")"));
    its.system.isLocked = true;
    its.system.taken = 0;
    check("a locked keyring", has(its.ask(readOf(0, {ids.first})), R"("state": "locked")"));
    check("isn't asked to open", its.system.taken == 0);
    its.system.unavailable = NoSystem::overSsh;
    check("no system",
          its.ask(readOf(0, {ids.first})) == R"({"state": "noSystem", "why": "overSsh"})");
    check("nothing written or kept", everything(root) == before && its.system.changed == 0);
    for (const char* request :
         {R"({"op":"keep","name":"NEW","value":"v"})", R"({"op":"delete","id":"x"})",
          R"({"op":"startEmpty"})", R"({"op":"protect","by":"system"})", R"({"op":"allow"})",
          R"({"op":"read","at":7,"ids":[]})", R"({"op":"read","at":0})", "", "[]"})
        check(std::string("refused: ") + request, its.ask(request) == R"({"error": "badRequest"})");
    check("nothing changed by these", everything(root) == before);
}

static void masterPassword(const fs::path& root) {
    Case its{root, {}, {{"app", root / "app"}}};
    put(root / "app" / "secrets.json", slurp(fs::path(DEVICE_SECRETS_FILES) / "small.secrets"));
    const std::vector<std::string> ids{"a0000000000000000000000000000001"};
    check("said in the list", has(its.ask(R"({"op":"list"})"), R"("by": "password")"));
    check("locked without it",
          has(its.ask(readOf(0, ids)), R"("state": "locked", "by": "password")"));
    check("another password",
          its.ask(readOf(0, ids, R"(,"password":"no")")) == R"({"error": "wrongPassword"})");
    check("with it", has(its.ask(readOf(0, ids, R"(,"password":"pw")")), R"("API_KEY": ")"));
    check("no lock made", !fs::exists(root / "app" / "secrets.lock"));
}

static void damaged(const fs::path& root) {
    Case its{root, {}, {{"app", root / "app"}}};
    put(root / "app" / "secrets.json", "{");
    check("damaged", has(its.ask(R"({"op":"list"})"), R"("state": "damaged")"));
    put(root / "app" / "secrets.json", R"({"version": 2})");
    check("newer", has(its.ask(R"({"op":"list"})"), R"("state": "newer")"));
    fs::remove(root / "app" / "secrets.json");
    check("none", its.ask(R"({"op":"list"})") == R"({"stores": []})");
}

// A window that keeps one secret after another, while this reads: always a whole file
static void whileTheAppWrites(const fs::path& root) {
    Case its{root, {}, {{"app", root / "app"}}};
    const auto ids = kept(root / "app", its.system);
    std::atomic<bool> isOver{false};
    std::thread app([&] {
        DeviceSecrets window(root / "app", std::make_unique<TestKey>(its.system), {});
        for (int i = 0; i < 60; ++i)
            window.answer(R"({"op":"keep","name":"N)" + std::to_string(i) + R"(","value":"v"})");
        isOver = true;
    });
    int reads = 0, wrong = 0;
    while (!isOver) {
        ++reads;
        if (!has(its.ask(R"({"op":"list"})"), ids.second) ||
            !has(its.ask(readOf(0, {ids.first})), "made-for-this"))
            ++wrong;
    }
    app.join();
    check("whole each time: " + std::to_string(wrong) + " of " + std::to_string(reads), wrong == 0);
    check("read at all meanwhile", reads > 0);
}

// What a server is refused, with the host's own function
static void servers() {
    using bineye::headless::ScriptHost;
    const auto thrown = [](bool isGiven, bool isServer) {
        ScriptHost host;
        int asked = 0;
        if (isGiven)
            host.setDeviceSecrets([&](std::string_view) {
                ++asked;
                return std::string("made-for-this");
            });
        host.load("0");
        if (isServer) host.guardFolders({}, {});
        const std::string script = "bineyeHost.deviceSecrets('{}')";
        JSContext* const context = host.context();
        const JSValue value =
            JS_Eval(context, script.c_str(), script.size(), "<test>", JS_EVAL_TYPE_GLOBAL);
        const bool isThrown = JS_IsException(value);
        JS_FreeValue(context, value);
        if (isThrown) JS_FreeValue(context, JS_GetException(context));
        check("asked only when it's answered", asked == (isThrown ? 0 : 1));
        return isThrown;
    };
    check("the control: the program itself is answered", !thrown(true, false));
    check("a server of this program is refused", thrown(true, true));
    check("the app's server has none", thrown(false, false) && thrown(false, true));
}

// Takes its 10 seconds: a system that says nothing after all
static void silent(const fs::path& root) {
    Case its{root, {}, {{"app", root / "app"}}};
    const auto ids = kept(root / "app", its.system);
    its.system.isSilent = true;
    check("given up", has(its.ask(readOf(0, {ids.first})), R"("state": "locked")"));
}

int main() {
    const fs::path root = fs::temp_directory_path() / ("bineye-read-stores-" + newId());
    namesAlone(root / "names");
    allowed(root / "allowed");
    values(root / "values");
    masterPassword(root / "password");
    damaged(root / "damaged");
    whileTheAppWrites(root / "writes");
    silent(root / "silent");
    servers();
    std::error_code error;
    fs::remove_all(root, error);
    std::printf(failures ? "%d failed\n" : "read-stores-tests: ok\n", failures);
    return failures ? 1 : 0;
}

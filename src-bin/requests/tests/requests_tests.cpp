// The requests a user sends. Built only when asked for (`--target requests-tests`), never shipped
//
//   node src-bin/requests/tests/run.mjs <requests-tests>   all, with a server on this computer
//   requests-tests                  what needs no server
//   requests-tests --world <folder> the rest, for run.mjs, as is --certificates <folder>
//   requests-tests --get <address>  one GET with the system's own word on certificates and proxies,
//                                   by hand: no automatic test leaves the computer
#include "../../../src-shared/cpp/bineye/secrets/json_text.h"
#include "../Cookies.h"
#include "../Proxy.h"
#include "../RequestService.h"
#include "../SecretSearch.h"
#include "../Transfer.h"
#include "test_certificates.h"

#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <map>
#include <sstream>
#include <thread>

namespace fs = std::filesystem;
namespace json = bineye::secrets::json;
using namespace bineye::requests;
using namespace std::chrono_literals;
using bineye::secrets::SecretBytes;
using bineye::secrets::secretBytes;

static int failures = 0;
static int checks = 0;

static void check(const std::string& what, bool isRight, const std::string& got = {}) {
    ++checks;
    if (isRight) return;
    ++failures;
    std::printf("FAIL %s%s%s\n", what.c_str(), got.empty() ? "" : ": ", got.substr(0, 900).c_str());
}
static void same(const std::string& what, const std::string& got, const std::string& wanted) {
    check(what, got == wanted, "\"" + got + "\", not \"" + wanted + "\"");
}
static bool has(const std::string& text, const std::string& part) {
    return text.find(part) != std::string::npos;
}

// ---- without a server ---------------------------------------------------------------------------

static void addresses() {
    const auto read = [](const char* text) {
        Address out;
        switch (readAddress(text, out)) {
        case AddressFault::address:
            return std::string("address");
        case AddressFault::scheme:
            return std::string("scheme");
        default:
            return out.text + " " + out.target.scheme + " " + out.target.host + " " +
                   std::to_string(out.target.port) + " " + out.authority;
        }
    };
    same("an address", read("https://API.example.com/a/../b?x=%20#part"),
         "https://api.example.com/a/../b?x=%20 https api.example.com 443 api.example.com");
    same("its port", read("HTTP://example.com:8080"),
         "http://example.com:8080/ http example.com 8080 example.com:8080");
    same("the usual port written", read("https://example.com:443/"),
         "https://example.com:443/ https example.com 443 example.com");
    same("IPv6", read("http://[::1]:80/"), "http://[::1]:80/ http ::1 80 [::1]");
    // Other ways to write 127.0.0.1, which a name's lookup would read so
    for (const char* text : {"http://2130706433/", "http://0x7f.1/", "http://0177.0.0.1/"})
        check(text, has(read(text), " 127.0.0.1 80 "), read(text));
    for (const char* text : {"ftp://example.com/", "file:///etc/passwd", "mailto:a@example.com"})
        check(text, read(text) == "scheme" || read(text) == "address", read(text));
    for (const char* text :
         {"example.com", "https://", "https://a b.example/", "https://user:word@example.com/",
          "https://user@example.com/", "https://ex\xc3\xa4mple.com/", "https://example.com/a b",
          "https://example.com:0/", "https://example.com:99999/", "https://example.com/\r\nX: 1",
          "http://[fe80::1%25eth0]/", "https://exa%6dple.com\\@other.example/", "", "/a"})
        same(std::string("refused: ") + text, read(text), "address");

    Address from, to;
    readAddress("https://one.example/a/b?c", from);
    readLocation(from, "../d?e#f", to);
    same("a relative Location", to.text, "https://one.example/d?e");
    readLocation(from, "//two.example", to);
    same("a Location without a scheme", to.text, "https://two.example/");
    const std::pair<const char*, const char*> written[] = {
        {"/a b?c d#e f", "https://one.example/a%20b?c%20d"},
        {"/\xc3\xbc?\xe2\x82\xac=\"<>", "https://one.example/%C3%BC?%E2%82%AC=%22%3C%3E"},
        {"d \xc3\xbc", "https://one.example/a/d%20%C3%BC"},
        {"/a%20b%2F%C3%BC 1", "https://one.example/a%20b%2F%C3%BC%201"},
        {"/100% x", "https://one.example/100%%20x"},
        {"/\xfc", "https://one.example/%FC"},
        {"?to=https://two.example/a b", "https://one.example/a/b?to=https://two.example/a%20b"},
        {"https://two.example?a b", "https://two.example/?a%20b"},
        {"//two.example/a b", "https://two.example/a%20b"},
        {"HTTPS://two.example/a b", "https://two.example/a%20b"}};
    for (const auto& [location, wanted] : written) {
        const bool is = readLocation(from, location, to) == AddressFault::none;
        same(std::string("the Location ") + location, is ? to.text : "none", wanted);
    }
    for (const char* location :
         {"https://two example/", "https://tw\xc3\xb6.example/a", "//two .example/a", "/a\tb",
          "/a\x01", "/a\x7f", "https://two.example /a", "https://u ser@two.example/a"})
        check(std::string("no Location: ") + location,
              readLocation(from, location, to) == AddressFault::address, to.text);
    check("a typed address is none with them",
          readAddress("https://one.example/a b", to) == AddressFault::address &&
              readAddress("https://one.example/\xc3\xbc", to) == AddressFault::address);
    check("a Location that is none",
          readLocation(from, "https://u:p@two.example/", to) == AddressFault::address);
}

static void places() {
    const auto place = [](const std::string& ip) {
        const auto bytes = bytesOf(std::string_view(ip));
        if (!bytes) return std::string("no address");
        switch (placeOf(*bytes)) {
        case NetworkPlace::internet:
            return std::string("internet");
        case NetworkPlace::network:
            return std::string("network");
        default:
            return std::string("computer");
        }
    };
    const std::pair<const char*, const char*> known[] = {{"1.1.1.1", "internet"},
                                                         {"93.184.216.34", "internet"},
                                                         {"127.0.0.1", "computer"},
                                                         {"127.9.9.9", "computer"},
                                                         {"0.0.0.0", "computer"},
                                                         {"10.1.2.3", "network"},
                                                         {"172.15.0.1", "internet"},
                                                         {"172.16.0.1", "network"},
                                                         {"172.32.0.1", "internet"},
                                                         {"192.168.1.1", "network"},
                                                         {"169.254.169.254", "network"},
                                                         {"100.64.0.1", "network"},
                                                         {"100.128.0.1", "internet"},
                                                         {"192.0.0.9", "internet"},
                                                         {"192.0.0.8", "network"},
                                                         {"224.0.0.1", "network"},
                                                         {"255.255.255.255", "network"},
                                                         {"::1", "computer"},
                                                         {"::", "computer"},
                                                         {"2606:4700::1111", "internet"},
                                                         {"fe80::1", "network"},
                                                         {"fd00::1", "network"},
                                                         {"ff02::1", "network"},
                                                         {"fec0::1", "network"},
                                                         {"::ffff:127.0.0.1", "computer"},
                                                         {"::ffff:10.0.0.1", "network"},
                                                         {"::ffff:1.1.1.1", "internet"},
                                                         {"::127.0.0.1", "computer"},
                                                         {"64:ff9b::7f00:1", "computer"},
                                                         {"64:ff9b::a00:1", "network"},
                                                         {"64:ff9b::101:101", "internet"},
                                                         {"2002:7f00:1::", "computer"},
                                                         {"2002:c0a8:101::1", "network"},
                                                         {"2002:101:101::1", "internet"},
                                                         {"2001:db8::1", "network"},
                                                         {"2001:4:112::1", "internet"}};
    for (const auto& [ip, where] : known) same(std::string("the place of ") + ip, place(ip), where);

    // The registries themselves: the first address of each block is where its row says
    for (const char* name :
         {"iana-ipv4-special-registry-1.csv", "iana-ipv6-special-registry-1.csv"}) {
        std::ifstream in(fs::path(REQUESTS_IANA) / name, std::ios::binary);
        std::string row, whole;
        std::getline(in, row);
        int rows = 0;
        while (std::getline(in, row)) {
            whole += row + "\n";
            // A quoted field can have a line's end in it
            if (std::count(whole.begin(), whole.end(), '"') % 2) continue;
            std::vector<std::string> fields(1);
            bool isQuoted = false;
            for (const char c : whole) {
                if (c == '"')
                    isQuoted = !isQuoted;
                else if (c == ',' && !isQuoted)
                    fields.emplace_back();
                else
                    fields.back() += c;
            }
            whole.clear();
            if (fields.size() < 10) continue;
            std::stringstream blocks(fields[0]);
            for (std::string block; std::getline(blocks, block, ',');) {
                block.erase(0, block.find_first_not_of(' '));
                const std::string ip = block.substr(0, block.find('/'));
                const bool isOpen = fields[8].rfind("True", 0) == 0;
                // These lead to the IPv4 address in them, here 0.0.0.0
                if (ip == "64:ff9b::" || ip == "2002::" || ip == "::ffff:0:0") continue;
                ++rows;
                check(std::string(name) + " " + block, (place(ip) == "internet") == isOpen,
                      place(ip));
            }
        }
        check(std::string(name) + " is read", rows > 20, std::to_string(rows));
    }
    check("localhost",
          isLocalhost("localhost") && isLocalhost("a.localhost") && isLocalhost("localhost."));
    check("no localhost", !isLocalhost("notlocalhost") && !isLocalhost("localhost.example"));
}

static void proxies() {
    const Target api{"https", "api.example.com", 443}, near{"http", "printer", 80};
    check("past the proxy", isPast("*.example.com;10.*", api) && isPast("other <local>", near) &&
                                isPast("https://api.example.com", api) &&
                                isPast("api.example.com:443", api));
    check("not past it", !isPast("example.com;<local>", api) &&
                             !isPast("http://api.example.com", api) && !isPast("", near));
    same("one for all", proxyIn("proxy.example:8080", "https"), "http://proxy.example:8080");
    const char* const several = "http=a.example:80;https=b.example:81;socks=c.example:82";
    same("one for https", proxyIn(several, "https"), "http://b.example:81");
    same("SOCKS for the rest", proxyIn("ftp=a:1;socks=c.example:82", "https"),
         "socks4a://c.example:82");
    same("none for it", proxyIn("ftp=a:1", "http"), "");
}

static void searching() {
    const std::string key = "s3cret/t\xC3\xB6ken+1\"";
    SecretSearch search;
    search.add("KEY", key);
    search.add("PIN", "1234");
    const auto in = [&](const std::string& text) {
        std::vector<std::string> found;
        search.in(text, found);
        return !found.empty();
    };
    check("as it is", in("a " + key + " b"));
    check("not there", !in("s3cret/t\xC3\xB6ken+1 and more, %41 \\u0041") && !in(""));
    check("too short a one isn't sought", !in("1234"));
    check("hex", in("x7333637265742f74c3b66b656e2b3122") &&
                     in("7333637265742F74C3B66B656E2B3122") &&
                     in("7333637265742F74c3b66B656E2B3122"));
    check("percent-encoded",
          in("?a=s3cret%2Ft%C3%B6ken%2B1%22&b") && in("s3cret%2ft%c3%b6ken%2b1%22"));
    check("escaped in JSON",
          in("\"s3cret\\/t\\u00f6ken+1\\\"\"") && in("\"\\u00733cret/t\\u00F6ken+1\\u0022\""));
    for (const char* before : {"", "a", "ab", "user:", "Bearer "})
        for (const char* after : {"", "z", "zz"}) {
            std::string coded = bineye::secrets::toBase64(before + key + after);
            check(std::string("Base64 after \"") + before + "\"", in("x " + coded + " y"));
            for (char& c : coded) c = c == '+' ? '-' : c == '/' ? '_' : c;
            check("Base64 for addresses", in(coded));
        }
    SecretSearch spaced;
    spaced.add("PADDED", " \tblue-kettle-42 \r\n");
    spaced.add("SHORT", " 1234567 ");
    const auto inSpaced = [&](const std::string& text) {
        std::vector<std::string> its;
        spaced.in(text, its);
        return its;
    };
    check("without the spaces at its ends",
          inSpaced("x blue-kettle-42.") == std::vector<std::string>{"PADDED"} &&
              inSpaced("626c75652d6b6574746c652d3432") == std::vector<std::string>{"PADDED"});
    check("these don't make one longer", inSpaced(" 1234567 ").empty());
    SecretSearch coded;
    coded.add("CODED", "s%3Ablue%2Fkettle");
    coded.add("TORN", "abc%zz%41defgh");
    coded.add("LITTLE", "%31%32%33%34%35");
    const auto inCoded = [&](const std::string& text) {
        std::vector<std::string> its;
        coded.in(text, its);
        return its;
    };
    for (const char* text : {"{\"sid\":\"s:blue/kettle\"}", "s%3ablue%2fkettle",
                             "\"s:blue\\/kettle\"", "czpibHVlL2tldHRsZQ=="})
        check(std::string("one that was decoded: ") + text,
              inCoded(text) == std::vector<std::string>{"CODED"});
    check("not one whose escapes aren't whole, nor a short one",
          inCoded("abc%zzAdefgh 12345").empty());
    // Over the pieces that a long text is taken in
    for (const size_t before : {(4u << 20) - 30u, (4u << 20) - 5u, (8u << 20) - 9u}) {
        std::string text(before, '.');
        text += "x s\\u003ablue\\/kettle y";
        text.resize(9 << 20, '.');
        check("at a piece's end", inCoded(text) == std::vector<std::string>{"CODED"});
    }
    SecretSearch odd;
    odd.add("BYTES", std::string("\0\xff\xfe\x01\x02\x03\x04\x05\x06", 9));
    std::vector<std::string> found;
    odd.in("AP/+AQIDBAUG", found);
    check("bytes that are no text, in Base64", found == std::vector<std::string>{"BYTES"});
}

static void approvals(const fs::path& folder) {
    const fs::path file = folder / "request-approvals.json";
    Approvals one(file), two(file);
    const Target api{"https", "api.example.com", 443}, other{"https", "api.example.com", 8443};
    Approval given{api, {{"KEY", "header x-key"}}, {"D:\\a \"b\".txt"}, {NetworkPlace::network}};
    check("nothing is allowed without a file", one.of("doc").servers.empty());
    check("one is added", one.add("doc", {{given}}));
    const auto at = [](const Approvals& its, const Target& target) {
        return its.of("doc").at(target);
    };
    check("another window has it", at(two, api) && at(two, api)->has(given.secrets[0]) &&
                                       at(two, api)->hasFile(given.files[0]) &&
                                       at(two, api)->has(NetworkPlace::network));
    check("not for another port, document or place",
          !at(two, other) && two.of("another").servers.empty() &&
              !at(two, api)->has(SecretUse{"KEY", "header x-other"}) &&
              !at(two, api)->has(NetworkPlace::computer));
    two.add("doc", {{{api, {{"KEY", "header x-key"}, {"B", "header x-b"}}, {}, {}}}});
    check("more for the same host goes to the one there is",
          one.of("doc").servers.size() == 1 && one.of("doc").servers[0].secrets.size() == 2 &&
              one.of("doc").servers[0].files.size() == 1);
    const auto written = fs::last_write_time(file);
    std::this_thread::sleep_for(20ms);
    check("what is there already isn't written again",
          one.add("doc", {{given}}) && fs::last_write_time(file) == written);
    check("servers from values", !one.of("doc").fromValues && one.add("doc", {{}, true}) &&
                                     two.of("doc").fromValues && at(two, api));
    one.copy("doc", "its copy");
    check("taken back in another window", two.forget("doc", api) && !at(one, api));
    check("that alone",
          one.of("doc").fromValues && two.forgetFromValues("doc") && !one.of("doc").fromValues);
    check("not for its copy",
          one.of("its copy").servers.size() == 1 && one.of("its copy").fromValues);
    one.copy("nothing", "its copy");
    check("a copy of one that may nothing may nothing",
          two.of("its copy").servers.empty() && !two.of("its copy").fromValues);
    const auto before = fs::last_write_time(file);
    std::this_thread::sleep_for(20ms);
    check("nothing over nothing isn't written",
          one.copy("nothing", "its copy") && fs::last_write_time(file) == before);
    std::ofstream(file, std::ios::binary | std::ios::trunc) << R"({"version": 2, "documents": {}})";
    check("a newer file is left as it is",
          !one.add("doc", {{given}}) && one.of("its copy").servers.empty());
}

// ---- with the server ----------------------------------------------------------------------------

static std::map<std::string, std::string> ports;
static fs::path folder;
static std::atomic<NetworkPlace> nowhere{NetworkPlace::internet};

static const std::string kToken = "blue-kettle-42";

// The app around a service: one document, one engine with these values
struct Session {
    std::map<std::string, Value> values;
    std::map<std::string, std::string> files{{"f1", "/home/me/notes.txt"}, {"dropped", ""}};
    std::string proxy;
    std::chrono::milliseconds proxyTakes{0};
    std::vector<std::string> progress;
    std::mutex mutex;
    int given = 0;
    std::string givenFile; // the last one
    std::atomic<int> serial{0};
    std::function<void(const std::string&)> onProgress;
    const fs::path file;
    RequestService service;

    explicit Session(const fs::path& its = {})
        : file(its.empty() ? folder / ("approvals-" + std::to_string(++count()) + ".json") : its),
          service(file, around()) {
        const auto value = [](const std::string& text, std::vector<std::string> madeWith = {}) {
            return Value{Value::Is::there, secretBytes(text), std::move(madeWith)};
        };
        values["token"] = value(kToken, {"token"});
        values["signed"] = value("signature-of-it", {"token"});
        values["note"] = value("a & b");
        values["broken"] = value("one\r\nX-Two: 2");
        values["wide"] = value("  kept  ");
    }
    static int& count() {
        static int files = 0;
        return files;
    }

    Surroundings around() {
        Surroundings out;
        out.owner = [](const std::string& doc, const std::string& path) {
            return doc.empty() ? "" : doc + "|" + path;
        };
        out.value = [this](const std::string& node, const std::string&, uint64_t most,
                           const Cancel&) {
            const auto found = values.find(node);
            if (found == values.end()) return Value{};
            return found->second.bytes.size() > most ? Value{Value::Is::tooLarge, {}, {}}
                                                     : found->second;
        };
        out.pathOf = [this](const std::string& id) -> std::optional<std::string> {
            const auto found = files.find(id);
            return found == files.end() ? std::nullopt : std::optional(found->second);
        };
        out.giveFile = [this](std::string_view bytes, std::string_view more) {
            ++given;
            givenFile = std::string(bytes) + std::string(more);
            return "{\"file\":\"e1\",\"size\":" + std::to_string(givenFile.size()) + "}";
        };
        out.onProgress = [this](const std::string& line) {
            {
                const std::lock_guard lock(mutex);
                progress.push_back(line);
            }
            if (onProgress) onProgress(line);
        };
        out.proxyOf = [this](const Address&) {
            std::this_thread::sleep_for(proxyTakes);
            return proxy;
        };
        out.userAgent = "BinEye/test";
        return out;
    }

    std::string ask(const std::string& request, const std::string& more = {}, std::string id = {}) {
        if (id.empty()) id = "r" + std::to_string(++serial);
        return service.answer(
            "{\"op\":\"send\",\"id\":\"" + id +
            "\",\"doc\":\"d\",\"docPath\":\"/a\",\"secrets\":{\"token\":\"API_TOKEN\"}," +
            (has(more, "\"files\"") ? "" : "\"files\":[],") + "\"request\":" + request + more +
            "}");
    }
    static std::string questionIn(const std::string& answer) {
        const auto whole = json::members(answer);
        const auto asked = whole ? json::members(json::get(*whole, "ask")) : std::nullopt;
        return asked ? json::getText(*asked, "id") : "";
    }
    static std::string answerTo(const std::string& question, const char* allow = "once") {
        return ",\"answer\":{\"question\":\"" + question + "\",\"allow\":\"" + allow + "\"}";
    }
    /// Says yes to each question
    std::string send(const std::string& request, const char* allow = "once",
                     const std::string& id = {}, const std::string& more = {}) {
        std::string got = ask(request, more, id);
        for (int k = 0; k < 3; ++k) {
            const std::string question = questionIn(got);
            if (question.empty()) break;
            got = ask(request, more + answerTo(question, allow), id);
        }
        return got;
    }
    std::string body(const std::string& id, const std::string& more = {}, int from = 0,
                     int length = 3000000) {
        const std::string answer = service.answer(
            "{\"op\":\"body\",\"id\":\"" + id + "\",\"offset\":" + std::to_string(from) +
            ",\"length\":" + std::to_string(length) + more + "}");
        const auto got = json::members(answer);
        return got ? bineye::secrets::fromBase64(json::getText(*got, "base64")).value_or("?") : "?";
    }
};

static std::string at(const char* port, const std::string& path,
                      const std::string& host = "one.example", const char* scheme = "http") {
    return std::string(scheme) + "://" + host + ":" + ports[port] + path;
}
/// A GET without headers; `more`: members behind them, each with its comma before it
static std::string get(const std::string& address, const std::string& headers = {},
                       const std::string& more = {}, const char* method = "GET") {
    std::string out =
        "{\"version\":1,\"method\":\"" + std::string(method) + "\",\"address\":[{\"text\":";
    json::putText(out, address);
    return out + "}],\"headers\":[" + headers + "]" + more + "}";
}
static const std::string kWithToken =
    R"({"name":"Authorization","value":[{"text":"Bearer "},{"node":"token","port":""}]})";

static std::string coded(const std::string& text) {
    std::string out;
    for (const unsigned char c : text) {
        char two[4];
        std::snprintf(two, sizeof two, "%%%02X", c);
        out += two;
    }
    return out;
}

/// What the server got since the last time
static std::string arrived() {
    std::this_thread::sleep_for(30ms);
    Hop hop;
    readAddress("http://127.0.0.1:" + ports["control"] + "/", hop.address);
    hop.method = "GET";
    hop.replyLimit = 64 << 20;
    Cancel cancel;
    return send(hop, cancel).body;
}
static int count(const std::string& text, const std::string& part) {
    int found = 0;
    for (size_t k = 0; (k = text.find(part, k)) != std::string::npos; k += part.size()) ++found;
    return found;
}
/// Connections and requests
static std::string counts() {
    const std::string got = arrived();
    const auto all = json::members(got);
    return all ? std::string(json::get(*all, "connections")) + "/" +
                     std::to_string(count(got, "\"first\""))
               : "?";
}
static std::string codeOf(const std::string& answer) {
    const auto whole = json::members(answer);
    const auto error = whole ? json::members(json::get(*whole, "error")) : std::nullopt;
    if (!error) return answer.substr(0, 400);
    return json::getText(*error, "code") +
           (json::get(*error, "wasSent") == "true" ? ", sent" : ", not sent");
}

static void once() {
    Session session;
    arrived();
    const std::string first = session.ask(get(at("a", "/echo"), kWithToken));
    same("a secret over HTTP", codeOf(first), "secretOverHttp, not sent");

    const std::string request =
        get(at("good", "/echo", "one.example", "https"),
            kWithToken + R"(,{"name":"X-Note","value":[{"node":"note","port":"out"}]})");
    const std::string asked = session.ask(request);
    check(
        "it asks first",
        has(asked,
            R"("asks":{"isNewHost":true,"secrets":[{"secret":"API_TOKEN","place":{"in":"header","name":"Authorization"}}]}})"),
        asked);
    same("nothing went out", counts(), "0/0");
    const std::string question = Session::questionIn(asked);
    const std::string reply = session.ask(request, Session::answerTo(question), "echo");
    check("then it's sent", has(reply, "\"status\":200"), reply);
    check("the secret's name is in its place",
          has(reply,
              R"({"name":"Authorization","value":[{"text":"Bearer "},{"secrets":["API_TOKEN"]}]})"),
          reply);
    check("and its value nowhere", !has(reply, kToken), reply);
    check("it came back, so it's covered", has(reply, R"("covered":["API_TOKEN"])"), reply);
    same("what went out", session.body("echo"),
         "GET /echo HTTP/1.1\r\nHost: one.example:" + ports["good"] +
             "\r\nUser-Agent: BinEye/test\r\n" + "Authorization: Bearer " + kToken +
             "\r\nX-Note: a & b\r\n\r\n");
    same("a covered one is no file", session.service.answer(R"({"op":"file","id":"echo"})"),
         R"({"refused":"isCovered"})");
    same("nor as it came", session.service.answer(R"({"op":"file","id":"echo","part":"raw"})"),
         R"({"refused":"isCovered"})");
    same("one of each", counts(), "1/1");
    same("an answer is good once", codeOf(session.ask(request, Session::answerTo(question))),
         "badAnswer, not sent");
    same("a made-up answer", codeOf(session.ask(request, Session::answerTo("q1"))),
         "badAnswer, not sent");
    check("once isn't always", !Session::questionIn(session.ask(request)).empty());

    // An answer to one request isn't one to another
    const std::string one = at("good", "/ok", "one.example", "https");
    const auto other = [&](const std::string& its, const std::string& more = {}) {
        const std::string answer = Session::answerTo(Session::questionIn(session.ask(get(one))));
        return codeOf(session.ask(its, answer + more));
    };
    same("another path", other(get(at("good", "/json", "one.example", "https"))),
         "badAnswer, not sent");
    same("another host", other(get(at("good", "/ok", "two.example", "https"))),
         "badAnswer, not sent");
    same("another port", other(get(at("self", "/ok", "one.example", "https"))),
         "badAnswer, not sent");
    same("another method", other(get(one, {}, {}, "DELETE")), "badAnswer, not sent");
    const std::string its = Session::answerTo(Session::questionIn(session.ask(get(one))));
    same(
        "another document",
        codeOf(session.service.answer(
            R"({"op":"send","id":"x","doc":"e","docPath":"/a","secrets":{},"files":[],"request":)" +
            get(one) + its + "}")),
        "badAnswer, not sent");
    const std::string plain =
        Session::questionIn(session.ask(get(at("good", "/echo", "one.example", "https"))));
    same("a secret that wasn't asked about", codeOf(session.ask(request, Session::answerTo(plain))),
         "badAnswer, not sent");
    same("nothing of these went out", counts(), "0/0");
    same("a document nobody chose",
         codeOf(session.service.answer(
             R"({"op":"send","id":"x","doc":"","docPath":"","secrets":{},"files":[],"request":)" +
             request + "}")),
         "notApproved, not sent");
}

static void always() {
    Session session;
    const std::string address = at("good", "/ok", "one.example", "https");
    check("always", has(session.send(get(address, kWithToken), "always"), "\"reply\""));
    check("isn't asked again", has(session.ask(get(address, kWithToken)), "\"reply\""));
    const std::string elsewhere =
        session.ask(get(address, R"({"name":"X-Key","value":[{"node":"signed","port":"out"}]})"));
    check(
        "the secret in another header is",
        has(elsewhere,
            R"("asks":{"secrets":[{"secret":"API_TOKEN","place":{"in":"header","name":"X-Key"}}]})"),
        elsewhere);
    const std::string body =
        get(address, kWithToken, R"(,"body":[{"node":"token","port":""}])", "POST");
    const std::string inBody = session.ask(body);
    check("and in a body",
          has(inBody, R"("asks":{"secrets":[{"secret":"API_TOKEN","place":{"in":"body"}}]}})"),
          inBody);
    check("always there too",
          has(session.send(body, "always"), "\"reply\"") && has(session.ask(body), "\"reply\""));
    const std::string file = session.ask(get(address), R"(,"files":["f1","dropped"])");
    check("a linked file is asked about by its name",
          has(file, R"("asks":{"files":["notes.txt"]})"), file);
    check("always with it",
          has(session.send(get(address), "always", "", R"(,"files":["f1"])"), "\"reply\""));
    same("a file nobody opened", codeOf(session.ask(get(address), R"(,"files":["f9"])")),
         "badRequest, not sent");
    const std::string list =
        session.service.answer(R"({"op":"approvals","doc":"d","docPath":"/a"})");
    check(
        "the list",
        has(list,
            R"("secrets":[{"secret":"API_TOKEN","place":{"in":"header","name":"authorization"}},{"secret":"API_TOKEN","place":{"in":"body","for":{"method":"POST","path":"/ok"}}}],"files":["/home/me/notes.txt"],"near":[])"),
        list);
    check("another document asks",
          has(session.service.answer(R"({"op":"approvals","doc":"d","docPath":"/b"})"), "[]"));
    session.service.answer(
        R"({"op":"forget","doc":"d","docPath":"/a","target":{"scheme":"https","host":"one.example","port":)" +
        ports["good"] + "}}");
    check("taken back, it asks again", has(session.ask(get(address)), "\"isNewHost\":true"));
}

/// What the user put in themselves never asks, what came with a file or from an agent asks once,
/// and what a value gives for each new server
static void whoseItIs() {
    Session session;
    session.files["f1"] = "/home/me/notes.txt";
    session.values["path"] = session.values["host"] = session.values["far"] =
        session.values["note"];
    const std::string port = ":" + ports["good"];
    session.values["host"].bytes = secretBytes("one.example" + port);
    session.values["far"].bytes = secretBytes("two.example" + port);
    session.values["near"] = session.values["host"];
    session.values["near"].bytes = secretBytes("127.0.0.1" + port);
    session.values["path"].bytes = secretBytes("7");
    const auto piecesOf = [](const std::string& before, const char* node = nullptr,
                             const std::string& after = {}) {
        std::string out = "[";
        if (!before.empty()) out += R"({"text":")" + before + "\"}";
        if (node)
            out += (before.empty() ? "" : ",") +
                   (R"({"node":")" + std::string(node) + R"(","port":""})");
        if (!after.empty()) out += R"(,{"text":")" + after + "\"}";
        return out + "]";
    };
    const auto request = [](const std::string& pieces, const std::string& headers = {},
                            const std::string& more = {}, const char* method = "GET") {
        return R"({"version":1,"method":")" + std::string(method) + R"(","address":)" + pieces +
               ",\"headers\":[" + headers + "]" + more + "}";
    };
    const auto own = [](const std::string& pieces, const std::string& secrets = {},
                        const char* method = "GET", const char* files = "") {
        return R"({"method":")" + std::string(method) + R"(","address":)" + pieces +
               ",\"secrets\":[" + secrets + "],\"files\":[" + files + "]}";
    };
    const auto allow = [&](Session& in, const std::string& all, const char* more = "",
                           const char* path = "/a") {
        return in.service.answer(R"({"op":"allow","doc":"d","docPath":")" + std::string(path) +
                                 R"(","own":[)" + all + "]" + more + "}");
    };
    const auto forget = [&](const std::string& target) {
        return session.service.answer(R"({"op":"forget","doc":"d","docPath":"/a","target":)" +
                                      target + "}");
    };
    const auto asks = [&](const std::string& its) {
        const std::string got = session.ask(its);
        const auto whole = json::members(got);
        const auto asked = whole ? json::members(json::get(*whole, "ask")) : std::nullopt;
        return asked                     ? std::string(json::get(*asked, "asks"))
               : has(got, "\"status\":") ? "sent"
                                         : codeOf(got);
    };
    const std::string
        kHeader = R"({"secret":"API_TOKEN","place":{"in":"header","name":"AUTHORIZATION"}})",
        kBody = R"({"secret":"API_TOKEN","place":{"in":"body"}})",
        here = "https://one.example" + port,
        target = R"({"scheme":"https","host":"one.example","port":)" + ports["good"] + "}";
    const std::string
        secret =
            R"({"isNewHost":true,"secrets":[{"secret":"API_TOKEN","place":{"in":"header","name":"Authorization"}}]})",
        isNew = R"({"isNewHost":true})";

    // From a file, with a yes for this once
    const std::string wanted = request(piecesOf(here + "/ok"), kWithToken);
    same("in the file", asks(wanted), secret);
    // The user's own
    same("their word", allow(session, own(piecesOf(here + "/ok"), kHeader)), R"({"ok":true})");
    same("typed here", asks(wanted), "sent");
    same("with another path", asks(request(piecesOf(here + "/json"), kWithToken)), "sent");
    same("an agent's other place for it",
         asks(request(piecesOf(here + "/ok"),
                      R"({"name":"X-Key","value":[{"node":"token","port":""}]})")),
         R"({"secrets":[{"secret":"API_TOKEN","place":{"in":"header","name":"X-Key"}}]})");
    same("an agent's other host",
         asks(request(piecesOf("https://two.example" + port + "/ok"), kWithToken)), secret);
    same(
        "another document of theirs asks",
        codeOf(
            session.service.answer(
                R"({"op":"send","id":"o","doc":"d","docPath":"/b","secrets":{"token":"API_TOKEN"},"files":[],"request":)" +
                wanted + "}"))
            .substr(0, 7),
        R"({"ask":)");
    {
        // The file as it was a week later: everything is started again
        Session later(session.file);
        check("a week later", has(later.ask(wanted), "\"reply\""));
    }
    session.service.copyApprovals("d|/a", "d|/c");
    check("under its new file too",
          has(session.service.answer(R"({"op":"approvals","doc":"d","docPath":"/c"})"),
              "one.example"));
    forget(target);
    same("taken back", asks(wanted), secret);

    // This computer, the network, plain HTTP, a file
    const std::string plain = request(piecesOf(at("a", "/ok")));
    nowhere = NetworkPlace::network;
    same("in the file, in the network", asks(plain), isNew);
    allow(session, own(piecesOf(at("a", "/"))));
    same("typed, in the network and not encrypted", asks(plain), "sent");
    nowhere = NetworkPlace::computer;
    same("on this computer", asks(plain), "sent");
    allow(session, own(piecesOf("http://localhost:" + ports["a"]), kHeader));
    same("a secret to it",
         asks(request(piecesOf("http://localhost:" + ports["a"] + "/ok"), kWithToken)), "sent");
    nowhere = NetworkPlace::internet;
    same("a secret without encryption", asks(request(piecesOf(at("a", "/ok")), kWithToken)),
         "secretOverHttp, not sent");
    allow(session, own(piecesOf(at("a", "/")), {}, "GET", "\"f1\",\"dropped\""));
    check("only that one is listed",
          has(session.service.answer(R"({"op":"approvals","doc":"d","docPath":"/a"})"),
              R"("files":["/home/me/notes.txt"])"));
    check("a file they linked",
          has(session.ask(plain, R"(,"files":["f1","dropped"])"), "\"reply\""));

    // A secret in the body: by the method and the path, with a mark for a value
    const std::string inBody = R"(,"body":[{"node":"token","port":""}])",
                      items = here + "/set?set=";
    allow(session, own(piecesOf(here + "/", "path", "/x"), kBody, "POST"));
    const auto bodyTo = [&](const std::string& pieces, const char* method = "POST") {
        return asks(request(pieces, {}, inBody, method));
    };
    const std::string again = R"({"secrets":[{"secret":"API_TOKEN","place":{"in":"body"}}]})";
    same("in the body", bodyTo(piecesOf(here + "/", "path", "/x?a=1")), "sent");
    session.values["path"].bytes = secretBytes("8");
    same("with another value in the path", bodyTo(piecesOf(here + "/", "path", "/x")), "sent");
    same("another path", bodyTo(piecesOf(here + "/", "path", "/y")), again);
    same("the value written out", bodyTo(piecesOf(here + "/8/x")), again);
    same("another method", bodyTo(piecesOf(here + "/", "path", "/x"), "PUT"), again);
    check("the mark is listed",
          has(session.service.answer(R"({"op":"approvals","doc":"d","docPath":"/a"})"),
              R"("place":{"in":"body","for":{"method":"POST","path":"/{{}}/x"}})"));
    forget(target);

    // A value says which server
    const std::string wired = request(piecesOf("https://", "host", "/ok")),
                      far = request(piecesOf("https://", "far", "/ok")),
                      whole = request(piecesOf("", "address"));
    session.values["address"] = session.values["path"];
    session.values["address"].bytes = secretBytes(here + "/ok");
    same("a wire in the file", asks(wired), isNew);
    session.send(wired, "always");
    same("once for each", asks(wired) + asks(far), "sent" + isNew);
    forget(target);
    for (const auto& pieces :
         {piecesOf("https://", "host", "/ok"), piecesOf("", "address"),
          piecesOf("https://", "path", "one.example" + port + "/ok"),
          piecesOf("https://one.exam", "path"), piecesOf("https://one.example:57", "path"),
          piecesOf("https://one.exam"), piecesOf("")})
        same("nothing of it is wrong", allow(session, own(pieces)), R"({"ok":true})");
    same("their server isn't said by a value's place", asks(wired), isNew);
    allow(session, "", ",\"fromValues\":true");
    same("a wire they drew", asks(wired) + asks(far) + asks(whole), "sentsentsent");
    same("a secret along", asks(request(piecesOf("https://", "host", "/ok"), kWithToken)), secret);
    session.send(request(piecesOf("https://", "host", "/ok"), kWithToken), "always");
    same("once", asks(request(piecesOf("https://", "host", "/ok"), kWithToken)), "sent");
    same("for each new one", asks(request(piecesOf("https://", "far", "/ok"), kWithToken)), secret);
    same("a file along", session.ask(far, R"(,"files":["f1"])").substr(0, 7), R"({"ask":)");
    nowhere = NetworkPlace::computer;
    same("to this computer", asks(request(piecesOf("https://", "near", "/ok"))),
         R"({"isNewHost":true,"near":{"ip":"127.0.0.1","place":"computer"}})");
    nowhere = NetworkPlace::network;
    same("into the network", asks(far),
         R"({"isNewHost":true,"near":{"ip":"127.0.0.1","place":"network"}})");
    session.send(far, "always");
    same("once", asks(far), "sent");
    nowhere = NetworkPlace::internet;
    same("one written in the file is none of these",
         asks(request(piecesOf(at("good", "/ok", "app.one.example", "https")))), isNew);
    check("listed", has(session.service.answer(R"({"op":"approvals","doc":"d","docPath":"/a"})"),
                        "\"fromValues\":true"));
    forget("\"fromValues\"");
    session.values["host"].bytes = secretBytes("localhost" + port);
    same("taken back", asks(wired), R"({"isNewHost":true})");

    for (const char* bad :
         {"{}", R"({"method":"GET","address":[],"secrets":[]})",
          R"({"method":"GET","address":[{"text":"http://a/"}],"secrets":[],"files":["f9"]})"})
        same(std::string("no word of theirs: ") + bad, allow(session, bad),
             R"({"refused":"badRequest"})");
    same("no document", session.service.answer(R"({"op":"allow","doc":"","docPath":"","own":[]})"),
         R"({"refused":"notApproved"})");
}

static void refusals() {
    Session session;
    arrived();
    const std::string open = at("good", "/ok", "one.example", "https");
    const auto code = [&](const std::string& request) { return codeOf(session.ask(request)); };
    const std::string pieces =
        R"({"version":1,"method":"GET","address":[{"text":")" + open + R"(?k="},)";
    same("a secret in the address", code(pieces + R"({"node":"token","port":""}],"headers":[]})"),
         "secretInAddress, not sent");
    same("what is made from one",
         code(pieces + R"({"as":"percent","of":[{"node":"signed","port":"o"}]}],"headers":[]})"),
         "secretInAddress, not sent");
    same("a line break from a node",
         code(get(open, R"({"name":"X-A","value":[{"node":"broken","port":"o"}]})")),
         "badHeader, not sent");
    same("one in a name", code(get(open, R"({"name":"X-A\r\nX-B","value":[]})")),
         "badHeader, not sent");
    same("a header of ours", code(get(open, R"({"name":"content-LENGTH","value":[{"text":"1"}]})")),
         "ownHeader, not sent");
    same("two Hosts",
         code(get(
             open,
             R"({"name":"Host","value":[{"text":"a"}]},{"name":"host","value":[{"text":"b"}]})")),
         "badHeader, not sent");
    same("a value that isn't there",
         code(get(open, R"({"name":"X-A","value":[{"node":"none","port":"o"}]})")),
         "noValue, not sent");
    same("CONNECT", code(get(open, {}, {}, "CONNECT")), "badMethod, not sent");
    same("a HEAD with a body", code(get(open, {}, ",\"body\":[]", "HEAD")), "badMethod, not sent");
    same("a method with a space", code(get(open, {}, {}, "GET /x")), "badMethod, not sent");
    same("ftp", code(get("ftp://one.example/")), "badScheme, not sent");
    same("a time of none", code(get(open, {}, R"(,"options":{"timeoutMs":5})")),
         "badRequest, not sent");
    session.values["nameless"] = {Value::Is::there, secretBytes("x"), {"unknown"}};
    same("a secret without a name",
         code(get(open, R"({"name":"X-A","value":[{"node":"nameless","port":"o"}]})")),
         "badRequest, not sent");
    same("nothing went out", counts(), "0/0");
}

static void bodies() {
    Session session;
    const auto echoOf = [&](const std::string& headers, const std::string& more,
                            const char* method) {
        const std::string reply =
            session.send(get(at("a", "/echo"), headers, more, method), "once", "e");
        return has(reply, "\"reply\"") ? session.body("e") : reply;
    };
    const std::string head =
        " /echo HTTP/1.1\r\nHost: one.example:" + ports["a"] + "\r\nUser-Agent: BinEye/test\r\n";
    same("a POST without a body", echoOf("", "", "POST"),
         "POST" + head + "Content-Length: 0\r\n\r\n");
    same("a DELETE without one", echoOf("", "", "DELETE"), "DELETE" + head + "\r\n");
    same("an empty body", echoOf("", ",\"body\":[]", "DELETE"),
         "DELETE" + head + "Content-Length: 0\r\n\r\n");
    same(
        "no User-Agent, an empty header, spaces at the ends",
        echoOf(
            R"({"name":"User-Agent","value":[]},{"name":"X-Empty","value":[]},{"name":"X-Wide","value":[{"node":"wide","port":""}]},{"name":"host","value":[{"text":"other.example"}]})",
            "", "GET"),
        "GET /echo HTTP/1.1\r\nHost: other.example\r\nX-Empty:\r\nX-Wide: kept\r\n\r\n");
    same(
        "the same name twice, and bytes",
        echoOf(R"({"name":"X-A","value":[{"text":"1"}]},{"name":"x-a","value":[{"bytes":"6Q=="}]})",
               "", "GET"),
        "GET" + head + "X-A: 1\r\nx-a: \xe9\r\n\r\n");
    same(
        "every way to write a value",
        echoOf(
            "",
            R"(,"body":[{"as":"json","of":[{"text":"\"\n\u0001é"}]},{"text":"|"},{"as":"form","of":[{"node":"note","port":""},{"text":"*~"}]},{"text":"|"},{"as":"percent","of":[{"node":"note","port":""},{"text":"*~"}]},{"text":"|"},{"as":"xml","of":[{"text":"<a b='\"&"}]},{"text":"|"},{"as":"base64","of":[{"text":"us"},{"text":"er:"},{"as":"base64","of":[{"text":"x"}]}]}])",
            "PUT"),
        "PUT" + head + "Content-Length: 79\r\n\r\n" +
            R"(\"\n\u0001é|a+%26+b*%7E|a%20%26%20b%2A~|&lt;a b=&apos;&quot;&amp;|dXNlcjplQT09)");

    const std::string large =
        session.send(get(at("a", "/ok"), "",
                         ",\"body\":[{\"text\":\"" + std::string(3 << 20, 'a') + "\"}]", "POST"));
    check(
        "a large body is known by its size and hash",
        has(large,
            R"("body":{"size":3145728,"sha256":"6f850bc94ae6f7de14297c01616c36d712d22864497b28a63b81d776b035e656")"),
        large);
    check("without its bytes", !has(large, "aaaa"));
    same("no wait for a 100", count(arrived(), "expect") ? "expect" : "none", "none");
}

static void replies() {
    Session session;
    const auto reply = [&](const std::string& path, const std::string& more = {}) {
        return session.send(get(at("a", path), {}, more), "once", "x");
    };
    const std::string odd = reply("/headers");
    check(
        "headers as they came",
        has(odd,
            R"("reason":"Fine By Me","headers":[{"name":"X-Zebra","value":"1"},{"name":"set-cookie","value":"a=1","isCovered":true},{"name":"X-Apple","value":"spaces before"},{"name":"Set-Cookie","value":"b=2","isCovered":true},{"name":"X-Empty","value":""},{"name":"X-Latin","value":"café","isLatin1":true})"),
        odd);
    check("a header after the body",
          has(reply("/trailers"), R"("trailers":[{"name":"X-Sum","value":"42"}],"size":2)"));
    check("a packed body stays packed",
          has(reply("/gzip"), "Content-Encoding") && session.body("x").substr(0, 2) == "\x1f\x8b");
    check("a 429 is a reply",
          has(reply("/status?code=429&after=7"),
              R"("status":429,"reason":"","headers":[{"name":"Retry-After","value":"7"})"));
    check("a body that ends with the connection", has(reply("/until-close"), "\"size\":10"));
    same("the body", session.body("x"), "0123456789");
    same("a piece of it",
         session.service.answer(R"({"op":"body","id":"x","offset":8,"length":100})"),
         "{\"base64\":\"ODk=\"}");
    same("too large a piece",
         session.service.answer(R"({"op":"body","id":"x","offset":0,"length":9000000})"),
         "{\"refused\":\"badRequest\"}");
    same("as a file", session.service.answer(R"({"op":"file","id":"x"})"),
         "{\"file\":\"e1\",\"size\":10}");
    session.service.answer(R"({"op":"drop","id":"x"})");
    same("dropped", session.service.answer(R"({"op":"body","id":"x","offset":0,"length":1})"),
         "{\"refused\":\"notThere\"}");
    const std::string large = reply("/large?size=5000000", R"(,"options":{"replyLimit":5000000})");
    check("up to the limit", has(large, "\"size\":5000000"), large);
    same("over it", codeOf(reply("/large?size=5000001", R"(,"options":{"replyLimit":5000000})")),
         "replyTooLarge, sent");
    same("without an end", codeOf(reply("/endless", R"(,"options":{"replyLimit":1000000})")),
         "replyTooLarge, sent");
    bool isRising = true;
    int64_t last = -1;
    int receiving = 0;
    for (const auto& line : session.progress)
        if (has(line, "receiving") && has(line, "5000000")) {
            ++receiving;
            const auto done = static_cast<int64_t>(
                json::number(json::get(*json::members(line), "done")).value_or(0));
            isRising = isRising && done > last;
            last = done;
        }
    check("its progress", receiving > 0 && isRising, std::to_string(receiving));
}

static std::string inReply(const std::string& answer, const char* name) {
    const auto whole = json::members(answer);
    const auto reply = whole ? json::members(json::get(*whole, "reply")) : std::nullopt;
    return reply ? std::string(json::get(*reply, name)) : "";
}

static void asItCame() {
    Session session;
    const std::string kRaw = ",\"part\":\"raw\"";
    std::string told;
    const auto raw = [&](const std::string& address, const std::string& headers = {},
                         const std::string& more = {}, const char* method = "GET") {
        const std::string got = session.send(get(address, headers, more, method), "once", "w");
        told = inReply(got, "raw");
        return session.body("w", kRaw);
    };
    const auto covered = [&](const std::string& bytes) {
        std::string out;
        const auto all = json::members(told);
        const std::string list(all ? json::get(*all, "covered") : "");
        size_t from = 0, size = 0;
        int used = 0;
        for (const char* at = list.c_str();
             std::sscanf(at + 1, "[%zu,%zu]%n", &from, &size, &used) == 2; at += 1 + used)
            out += bytes.substr(from, size) + "|";
        return out;
    };

    const auto asFile = [&](const std::string& part) {
        session.givenFile.clear();
        return session.service.answer(R"({"op":"file","id":"w")" + part + "}");
    };
    const auto isFile = [&](const std::string& what, const std::string& bytes) {
        same(what + ", as a file", asFile(kRaw),
             "{\"file\":\"e1\",\"size\":" + std::to_string(bytes.size()) + "}");
        check("the same bytes", session.givenFile == bytes, session.givenFile.substr(0, 300));
    };
    const std::string kCovered = R"({"refused":"isCovered"})";

    const std::string odd = raw(at("a", "/headers"));
    same("no file with cookies in it", asFile(kRaw), kCovered);
    same("one of the body alone", asFile("") + session.givenFile, R"({"file":"e1","size":2}ok)");
    same("no file of another part", asFile(R"(,"part":"head")"), R"({"refused":"badRequest"})");
    same("headers as they came, without the 103", odd,
         "HTTP/1.1 200 Fine By Me\r\nX-Zebra: 1\r\nset-cookie: a=1\r\nX-Apple:    spaces before\r\n"
         "Set-Cookie: b=2\r\nX-Empty:\r\nX-Latin: caf\xe9\r\nContent-Length: 2\r\nX-Last: "
         "z\r\n\r\nok");
    same("its cookies", covered(odd), "a=1|b=2|");
    same("a piece over the border", session.body("w", kRaw, static_cast<int>(odd.size()) - 4, 3),
         "\r\no");
    same("behind its end", session.body("w", kRaw, 9999), "");
    same("the body beside it", session.body("w"), "ok");
    same("another part",
         session.service.answer(R"({"op":"body","id":"w","part":"head","offset":0,"length":1})"),
         "{\"refused\":\"badRequest\"}");

    std::string chunks = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n", joined;
    for (int k = 0; k < 300; ++k) {
        const std::string piece = k == 7 ? "\r\nSet-Cookie: late=1\r\n"
                                         : std::string(static_cast<size_t>(k * 37 % 1000 + 1), 'x');
        char size[32];
        std::snprintf(size, sizeof size, "%zx;n=%d\r\n", piece.size(), k);
        chunks += size + piece + "\r\n";
        joined += piece;
    }
    chunks += "0\r\nSet-Cookie:  late=1\r\nX-Sum: late=1\r\nSet-Cookie:  late=1\r\n\r\n";
    const std::string came = raw(at("a", "/chunks"));
    check("chunks as they came", came == chunks, came.substr(0, 300));
    check("the body without them", session.body("w") == joined);
    same("no file with cookies behind the chunks", asFile(kRaw), kCovered);
    const std::string end = "late=1\r\nX-Sum: late=1\r\nSet-Cookie:  late=1\r\n\r\n";
    same("the cookies behind it", told,
         "{\"size\":" + std::to_string(chunks.size()) + ",\"head\":47,\"covered\":[[" +
             std::to_string(chunks.size() - end.size()) + ",6],[" +
             std::to_string(chunks.size() - 10) + ",6]]}");
    const std::string trailed = raw(at("a", "/trailers"));
    isFile("chunks", trailed);
    const auto told64 = json::members(told);
    const auto around = bineye::secrets::fromBase64(json::getText(*told64, "aroundChunks"));
    std::string again = trailed.substr(0, trailed.find("\r\n\r\n") + 4);
    const std::string data = session.body("w");
    for (size_t at = 0, used = 0; around && at < around->size();) {
        const size_t line = around->find('\n', at) + 1;
        const size_t size = std::stoul(around->substr(at, line - at), nullptr, 16);
        const size_t end = size ? around->find('\n', line) + 1 : around->size();
        again += around->substr(at, line - at) + data.substr(used, size) +
                 around->substr(line, end - line);
        used += size;
        at = end;
    }
    check("all of it, from its body and what is around the chunks", again == trailed,
          again.substr(0, 300));
    const std::string head = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n";
    same("too much between the chunks",
         raw(at("a", "/crumbs"), {}, R"(,"options":{"replyLimit":1000})"),
         head + std::string(300, 'x'));
    check("is said", has(told, "\"isJoined\":true") && !has(told, "aroundChunks"), told);
    isFile("without the chunks", session.body("w", kRaw));
    same("a body to the connection's end", raw(at("a", "/until-close")),
         "HTTP/1.1 200 OK\r\n\r\n0123456789");
    isFile("a plain one", session.body("w", kRaw));
    same("a folded header, and line ends", raw(at("a", "/folded")),
         "HTTP/1.1 200 OK\nX-A: one two\r\nX-B:\t3 \nContent-Length: 2\r\n\r\nok");
    same("a HEAD", raw(at("a", "/ok"), {}, {}, "HEAD").substr(0, 15), "HTTP/1.1 200 OK");
    same("the last after redirects",
         raw(at("a", "/to?at=/until-close"), {}, R"(,"options":{"isFollowing":true})"),
         "HTTP/1.1 200 OK\r\n\r\n0123456789");
    const std::string noted = session.send(
        get(at("good", "/chunk-note", "one.example", "https"), kWithToken), "once", "w");
    check("a secret between the chunks covers it", has(noted, R"("covered":["API_TOKEN"])"), noted);
}

static void times() {
    Session session;
    std::map<std::string, double> ms;
    double took = 0, wall = 0;
    const auto send = [&](const std::string& what, const std::string& request) {
        const auto question = Session::questionIn(session.ask(request));
        const auto begun = std::chrono::steady_clock::now();
        std::string got = session.ask(request, Session::answerTo(question), "t");
        wall = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - begun)
                   .count();
        ms.clear();
        double sum = 0;
        const std::string text = inReply(got, "times"); // `all` looks into it
        const auto all = json::members(text);
        check(what, all.has_value(), got);
        if (!all) return;
        for (const auto& [name, value] : *all)
            sum += ms[std::string(name)] = std::atof(std::string(value).c_str());
        took = std::atof(inReply(got, "tookMs").c_str());
        // What is between the parts is ours: some setting up
        check(what + ": the parts are the whole", sum < took + 1 && sum > took - 60,
              inReply(got, "times") + " of " + std::to_string(took));
        check(what + ": not more than it took", took <= wall + 1,
              std::to_string(took) + " of " + std::to_string(wall));
    };
    // Each place waits by itself, so a wait that is counted elsewhere is missing where it was.
    // No upper limits: a busy computer adds to any
    const auto waited = [&](const char* name, double least) {
        check(std::string("the time: ") + name, ms.count(name) && ms[name] > 0.9 * least,
              std::to_string(ms.count(name) ? ms[name] : -1));
    };
    session.proxyTakes = 250ms;
    send("slow places",
         get(at("a", "/slow?read=200&head=300&body=350"), {},
             ",\"body\":[{\"text\":\"" + std::string(24 << 20, 'a') + "\"}]", "POST"));
    waited("proxy", 250);
    waited("send", 200);
    waited("wait", 300);
    waited("receive", 350);
    check("a name, and no TLS", ms.count("name") && !ms.count("tls"));
    session.proxyTakes = 0ms;
    send("slow TLS", get(at("late", "/ok", "127.0.0.1", "https")));
    waited("tls", 300);
    check("no name", !ms.count("name"));
    session.proxy = "http://127.0.0.1:" + ports["proxy"];
    const double before = ms["tls"];
    send("a slow way by a proxy", get(at("good", "/ok", "slow.example", "https")));
    waited("connect", 300);
    check("that isn't TLS's", before > 0 && ms["tls"] < ms["connect"]);
    session.proxy.clear();
    send("redirects",
         get(at("a", "/to?at=/slow?head=200"), {}, R"(,"options":{"isFollowing":true})"));
    waited("wait", 200);

    // What is done with a reply once it's there isn't in it
    const std::string large(48 << 20, 'x');
    SecretSearch search;
    search.add("API_TOKEN", kToken);
    const auto begun = std::chrono::steady_clock::now();
    std::vector<std::string> found;
    search.in(large, found);
    const double searched =
        std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - begun).count();
    const std::string request =
        get(at("good", "/large?size=" + std::to_string(large.size()), "one.example", "https"),
            kWithToken, R"(,"options":{"replyLimit":60000000})");
    const std::string answer = Session::answerTo(Session::questionIn(session.ask(request)));
    const auto sent = std::chrono::steady_clock::now();
    const std::string got = session.ask(request, answer, "t");
    wall =
        std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - sent).count();
    took = std::atof(inReply(got, "tookMs").c_str());
    check("the search isn't in it", took > 0 && wall - took > searched / 4,
          std::to_string(took) + " of " + std::to_string(wall) + ", search " +
              std::to_string(searched));
}

static void failing() {
    Session session;
    const auto code = [&](const std::string& address, const std::string& more = {}) {
        return codeOf(session.send(get(address, {}, more)));
    };
    arrived();
    for (const char* path :
         {"/close", "/reset", "/close-headers", "/close-line", "/close-body", "/close-chunked"})
        for (const char* method : {"GET", "POST"}) {
            same(std::string(method) + " " + path,
                 codeOf(session.send(get(at("a", path), {}, {}, method))), "brokenOff, sent");
            same("once", counts(), "1/1");
        }
    for (const char* path : {"/old", "/two-lengths", "/no-colon", "/many-headers"}) {
        const std::string got = code(at("a", path));
        check(std::string("no HTTP: ") + path, got == "badReply, sent" || got == "brokenOff, sent",
              got);
        same("once", counts(), "1/1");
    }
    same("nobody is there", code(at("nobody", "/")), "noConnection, not sent");
    same("hangs up", code(at("hangUp", "/")), "brokenOff, sent");
    const auto begun = std::chrono::steady_clock::now();
    const std::string late =
        session.send(get(at("a", "/stall"), {}, R"(,"options":{"timeoutMs":1000})"));
    check("no answer in time", has(late, R"("code":"timeout","wasSent":true,"ms":1000})"), late);
    check("in that time", std::chrono::steady_clock::now() - begun < 2500ms);
    same("in the headers", code(at("a", "/stall-headers"), R"(,"options":{"timeoutMs":1000})"),
         "timeout, sent");
    same("in the body", code(at("a", "/stall-body"), R"(,"options":{"timeoutMs":1000})"),
         "timeout, sent");
    const std::string silent = session.send(
        get(at("silent", "/", "one.example", "https"), {}, R"(,"options":{"timeoutMs":1000})"));
    check("TLS that nobody answers",
          has(silent, R"("code":"timeout","wasSent":false,"ms":1000,"isConnecting":true)"), silent);
}

static void cancelling() {
    struct Case {
        const char* what;
        std::string address;
        const char* when;
        const char* wanted;
    };
    const Case cases[] = {{"waiting", at("a", "/stall"), "\"waiting\"", "cancelled, sent"},
                          {"in the body", at("a", "/drip"), "\"receiving\"", "cancelled, sent"},
                          {"in TLS", at("silent", "/", "one.example", "https"), "\"connecting\"",
                           "cancelled, not sent"}};
    for (const auto& one : cases) {
        Session session;
        std::chrono::steady_clock::time_point pressed;
        std::thread press;
        session.onProgress = [&](const std::string& line) {
            if (!has(line, one.when) || press.joinable()) return;
            press = std::thread([&] {
                std::this_thread::sleep_for(150ms);
                pressed = std::chrono::steady_clock::now();
                session.service.answer(R"({"op":"cancel","id":"c"})");
            });
        };
        const std::string got = session.send(get(one.address), "once", "c");
        const auto took = std::chrono::steady_clock::now() - pressed;
        if (press.joinable()) press.join();
        same(std::string("cancelled ") + one.what, codeOf(got), one.wanted);
        check("at once", took < 100ms,
              std::to_string(std::chrono::duration_cast<std::chrono::milliseconds>(took).count()) +
                  " ms");
    }
    // The app waits for this as it closes
    for (const std::string& address :
         {at("a", "/stall"), at("good", "/stall", "one.example", "https"), at("a", "/drip"),
          at("silent", "/", "one.example", "https")}) {
        Session session;
        std::atomic<bool> isOnWay{false};
        session.onProgress = [&](const std::string&) { isOnWay = true; };
        std::thread sending([&] { session.send(get(address)); });
        while (!isOnWay) std::this_thread::sleep_for(5ms);
        std::this_thread::sleep_for(150ms);
        const auto begun = std::chrono::steady_clock::now();
        session.service.end();
        const auto took = std::chrono::steady_clock::now() - begun;
        sending.join();
        check("the end doesn't wait for " + address, took < 100ms,
              std::to_string(std::chrono::duration_cast<std::chrono::milliseconds>(took).count()) +
                  " ms");
    }
    // A page that starts has nothing of the one before it
    Session session;
    session.send(get(at("a", "/ok")), "once", "old");
    const std::string question = Session::questionIn(session.ask(get(at("a", "/ok"))));
    std::thread leave([&] {
        std::this_thread::sleep_for(200ms);
        session.service.startPage();
    });
    same("a page that left", codeOf(session.send(get(at("a", "/stall")))), "cancelled, sent");
    leave.join();
    same("its reply is gone", session.body("old"), "");
    same("its question too", codeOf(session.ask(get(at("a", "/ok")), Session::answerTo(question))),
         "badAnswer, not sent");
}

static void nearby() {
    Session session;
    arrived();
    const std::string here = get("http://localhost:" + ports["a"] + "/ok", kWithToken);
    nowhere = NetworkPlace::computer;
    const std::string asked = session.ask(here);
    check("this computer is asked about, a secret may go there without TLS",
          has(asked, R"("near":{"ip":"127.0.0.1","place":"computer"}}})"), asked);
    check("and it's sent",
          has(session.send(here, "always"), "\"reply\"") && has(session.ask(here), "\"reply\""));
    arrived();

    // A name that leads into the network: known only when it's looked up
    const std::string name = get(at("good", "/ok", "one.example", "https"), kWithToken);
    nowhere = NetworkPlace::internet;
    check("a name out there", has(session.send(name, "always"), "\"reply\""));
    arrived();
    nowhere = NetworkPlace::network;
    const std::string moved = session.ask(name);
    check("that now leads into the network is asked about",
          has(moved, R"("asks":{"near":{"ip":"127.0.0.1","place":"network"}}})"), moved);
    same("and not connected to", counts(), "0/0");
    check("then it's sent",
          has(session.ask(name, Session::answerTo(Session::questionIn(moved), "always")),
              "\"reply\""));
    check("and always", has(session.ask(name), "\"reply\""));
    nowhere = NetworkPlace::computer;
    check("but not on this computer", has(session.ask(name), R"("place":"computer")"));
    // localhost is never somewhere else
    nowhere = NetworkPlace::internet;
    arrived();
    same("a localhost that leads away",
         codeOf(session.send(get("http://localhost:" + ports["a"] + "/ok"))),
         "noConnection, not sent");
    same("isn't connected to", counts(), "0/0");
}

static void redirects() {
    Session session;
    const std::string on = R"(,"options":{"isFollowing":true})";
    const auto sent = [&](const std::string& request) {
        return session.send(request, "once", "x");
    };
    arrived();
    check("not followed by itself", has(sent(get(at("a", "/to?at=/ok"))), "\"status\":302"));
    same("one request", counts(), "1/1");
    const std::string two = sent(get(at("a", "/round?left=2"), {}, on));
    check("followed",
          has(two, "\"status\":200") && count(two, "{\"http\":\"1.1\",\"status\":302") == 3 &&
              has(two, "\"address\":\"" + at("a", "/round?left=0") + "\""),
          two);
    same("each on its own connection", counts(), "4/4");
    const std::string many = sent(get(at("a", "/round"), {}, on));
    check("five, and no more",
          has(many, "\"stoppedAt\":\"tooMany\"") &&
              count(many, "\"address\":\"http://one.example") == 12 && // and in each request
              count(inReply(many, "redirects"), "\"sentAt\"") == 5,
          many);
    same("six requests", counts(), "6/6");
    for (const char* code : {"301", "302", "303"}) {
        sent(get(
            at("a", std::string("/to?at=/echo&code=") + code),
            R"({"name":"Content-Type","value":[{"text":"text/plain"}]},{"name":"X-A","value":[{"text":"1"}]})",
            on + ",\"body\":[{\"text\":\"hi\"}]", "POST"));
        const std::string echo = session.body("x");
        check(std::string(code) + " becomes a GET without a body",
              has(echo, "GET /echo") && !has(echo, "Content-") && !has(echo, "hi") &&
                  has(echo, "X-A: 1"),
              echo);
    }
    for (const char* code : {"307", "308"}) {
        sent(get(at("a", std::string("/to?at=/echo&code=") + code), {},
                 on + ",\"body\":[{\"text\":\"hi\"}]", "POST"));
        check(std::string(code) + " keeps it",
              has(session.body("x"), "POST /echo") && has(session.body("x"), "\r\n\r\nhi"));
    }
    sent(get(at("a", "/to?at=" + coded("/\xc3\xbc 1?a b=\xe2\x82\xac%20\"")), {}, on));
    const std::string came = arrived();
    check("an address with what it should have encoded",
          has(came, "GET /%C3%BC%201?a%20b=%E2%82%AC%20%22 HTTP/1.1"), came);
    check("an address that is none",
          has(sent(get(at("a", "/to?at=ftp://x/"), {}, on)), "\"stoppedAt\":\"badAddress\""));
    arrived();

    const std::string tls = at("good", "/to?at=", "one.example", "https");
    check("from HTTPS to HTTP never",
          has(sent(get(tls + at("a", "/ok"), {}, on)), "\"stoppedAt\":\"plain\""));
    const std::string
        away = at("good", "/echo", "127.0.0.1", "https"),
        typed =
            R"(,{"name":"ACCEPT","value":[{"text":"a/b"}]},{"name":"Range","value":[{"text":"bytes=0-"}]},{"name":"X-Plain","value":[{"text":"p"}]},{"name":"Cookie","value":[{"text":"c=1"}]},{"name":"X-Key","value":[{"node":"signed","port":""}]})";
    const std::string request = get(tls + away, kWithToken + typed, on);
    session.send(get(away, R"({"name":"X-Key","value":[{"node":"token","port":""}]})"), "always");
    check("another server is followed", has(sent(request), "\"status\":200"));
    same("and gets nothing that is anybody's, allowed there or not", session.body("x"),
         "GET /echo HTTP/1.1\r\nHost: 127.0.0.1:" + ports["good"] +
             "\r\nUser-Agent: BinEye/test\r\nACCEPT: a/b\r\nRange: bytes=0-\r\n\r\n");
    arrived();
    for (const char* body : {R"(,"body":[{"node":"token","port":""}])", R"(,"body":[])"}) {
        const std::string stopped = sent(get(tls + away + "&code=307", {}, on + body, "POST"));
        check("with a body it's the reply",
              has(stopped, "\"stoppedAt\":\"notAllowed\"") && has(stopped, "\"status\":307") &&
                  !has(stopped, "\"redirects\""),
              stopped);
    }
    same("and the other one hears nothing", counts(), "2/2");
    sent(get(tls + away, {}, on + R"(,"body":[{"text":"hi"}])", "POST"));
    check("without one it goes on", has(session.body("x"), "GET /echo"));
    const std::string told =
        sent(get(at("good", "/to?with=1&at=" + away, "one.example", "https"), kWithToken, on));
    check("a secret in its address", has(told, "\"stoppedAt\":\"notAllowed\""), told);
    const auto typedHere = [&](const char* host) {
        return session.service.answer(
            R"({"op":"allow","doc":"d","docPath":"/a","own":[{"method":"GET","address":[{"text":")" +
            at("good", "/", host, "https") + R"("}],"secrets":[],"files":[]}]})");
    };
    typedHere("one.example"); // may be in the network, which says nothing of another
    const std::string inside =
        sent(get(tls + at("good", "/ok", "inside.example", "https"), kWithToken, on));
    check("a name that leads into the network",
          has(inside, "\"stoppedAt\":\"notAllowed\"") && has(inside, "\"status\":302"), inside);
    check("what was sent is the first one's",
          has(inReply(inside, "request"), "one.example") &&
              has(inReply(inside, "request"), "API_TOKEN"),
          inside);
    typedHere("inside.example");
    // Nobody is there, which not every system says at once
    const std::string tried =
        codeOf(sent(get(tls + at("good", "/ok", "inside.example", "https"), {},
                        R"(,"options":{"isFollowing":true,"timeoutMs":1000})")));
    check("one that's allowed there is tried",
          tried == "noConnection, sent" || tried == "timeout, sent", tried);
    const std::string file =
        session.send(get(tls + away, {}, on), "once", "x", R"(,"files":["f1"])");
    check("a linked file doesn't hold it up", has(file, "\"status\":200"), file);
}

static std::vector<std::string> redirectsIn(const std::string& answer) {
    const std::string list = inReply(answer, "redirects");
    std::vector<std::string> out;
    if (const auto all = json::items(list)) out.assign(all->begin(), all->end());
    return out;
}
static std::string redirectPart(int at) {
    return ",\"part\":{\"redirect\":" + std::to_string(at) + "}";
}

/// Each redirect is the whole request and the whole reply that it was
static void redirectsWhole() {
    Session session;
    const std::string on = R"(,"options":{"isFollowing":true})";
    const auto send = [&](const std::string& address, const std::string& headers = {},
                          const std::string& more = {}, const char* method = "GET") {
        return session.send(get(address, headers, more.empty() ? on : more, method), "once", "x");
    };
    const auto file = [&](const std::string& part) {
        session.givenFile.clear();
        return session.service.answer(R"({"op":"file","id":"x")" + part + "}");
    };
    const std::string kCovered = R"({"refused":"isCovered"})";

    // A POST that becomes a GET, by another server and back in chunks
    const std::string second = at("a", "/moved-chunks?at=/ok", "two.example");
    const std::string first = at("a", "/to?code=301&at=" + second);
    const std::string got = send(first, R"({"name":"X-A","value":[{"text":"1"}]})",
                                 on + R"(,"body":[{"text":"hi"}])", "POST");
    const auto steps = redirectsIn(got);
    check("two of them", steps.size() == 2, got);
    if (steps.size() != 2) return;
    check("the first one's reply",
          has(steps[0], R"("http":"1.1","status":301,"reason":"Elsewhere","headers":[{"name":)") &&
              has(steps[0], "\"value\":\"" + second + "\"") && has(steps[0], "\"size\":5") &&
              has(steps[0], "\"address\":\"" + first + "\"") &&
              has(steps[0], R"("ip":"127.0.0.1")") && has(steps[0], "\"times\":{"),
          steps[0]);
    check("and its request",
          has(steps[0], R"("request":{"version":1,"method":"POST")") &&
              has(steps[0], R"({"name":"X-A","value":[{"text":"1"}]})") &&
              has(steps[0], R"("body":{"size":2,)"),
          steps[0]);
    check("the second one's",
          has(steps[1], R"("method":"GET")") && !has(steps[1], "X-A") &&
              !has(steps[1], "\"body\"") && has(steps[1], "\"trailers\":["),
          steps[1]);
    check("neither is covered", !has(got, "\"covered\""), got);
    const std::string chunked =
        "HTTP/1.1 302 \r\nLocation: /ok\r\nTransfer-Encoding: "
        "chunked\r\n\r\n3;a\r\nmov\r\n2\r\ned\r\n0\r\nX-Sum: 5\r\n\r\n";
    same("as it came", session.body("x", redirectPart(1)), chunked);
    same("a piece of it", session.body("x", redirectPart(1), 9, 3), "302");
    same("as a file", file(redirectPart(1)),
         "{\"file\":\"e1\",\"size\":" + std::to_string(chunked.size()) + "}");
    same("with the same bytes", session.givenFile, chunked);
    check("the first one too",
          has(session.body("x", redirectPart(0)), "HTTP/1.1 301 Elsewhere\r\n") &&
              has(session.body("x", redirectPart(0)), "\r\n\r\nmoved"));
    same("the reply is none of them", file(redirectPart(2)), R"({"refused":"notThere"})");
    same("nor is a number beyond all", file(R"(,"part":{"redirect":9000000000})"),
         R"({"refused":"notThere"})");
    for (const char* part : {R"(,"part":{"redirect":-1})", R"(,"part":{"redirect":"0"})",
                             R"(,"part":{})", R"(,"part":0)"})
        same(std::string("no part: ") + part, file(part), R"({"refused":"badRequest"})");
    same("the reply itself", session.body("x"), "ok");
    session.service.answer(R"({"op":"drop","id":"x"})");
    same("they go with it", file(redirectPart(0)), R"({"refused":"notThere"})");

    // Each by itself: what came back in one covers that one
    const std::string safe = at("good", "/moved-with?at=", "one.example", "https");
    const std::string told = send(safe + "/ok", kWithToken);
    const auto one = redirectsIn(told);
    check("a secret that came back in it covers it",
          one.size() == 1 && has(one[0], R"("covered":["API_TOKEN"])") &&
              has(one[0], R"({"secrets":["API_TOKEN"]})") && count(told, "\"covered\":[\"") == 1,
          told);
    same("which is no file", file(redirectPart(0)), kCovered);
    same("and the reply is", file(R"(,"part":"raw")").substr(0, 12), R"({"file":"e1")");
    const std::string back = send(at("good", "/to?at=/say", "one.example", "https"), kWithToken);
    const auto clean = redirectsIn(back);
    check("one in the reply doesn't",
          clean.size() == 1 && !has(clean[0], "\"covered\"") &&
              has(inReply(back, "covered"), "API_TOKEN"),
          back);
    same("that one is a file", file(redirectPart(0)).substr(0, 12), R"({"file":"e1")");
    const std::string in = send(at("good", "/login?at=/ok", "one.example", "https"));
    const auto login = redirectsIn(in);
    check("its cookies are marked",
          login.size() == 1 && has(login[0], R"("isCovered":true)") &&
              has(login[0], "\"covered\":[["),
          in);
    same("with them it's no file", file(redirectPart(0)), kCovered);

    // One that isn't followed is the reply
    const std::string stopped =
        send(at("good", "/to?at=" + coded(at("a", "/ok")), "one.example", "https"));
    check("the reply is none of its redirects",
          has(stopped, "\"stoppedAt\":\"plain\"") && redirectsIn(stopped).empty(), stopped);

    // All of them together count
    const auto limited = [&](int most) {
        return send(at("a", "/to?at=/to?at=/ok"), {},
                    R"(,"options":{"isFollowing":true,"replyLimit":)" + std::to_string(most) + "}");
    };
    check("up to the limit", has(limited(12), "\"status\":200"));
    const std::string over = codeOf(limited(11));
    same("over it", over, "replyTooLarge, sent");

    const std::string slow = send(at("a", "/to?at=" + coded("/slow?head=300")));
    const auto quick = redirectsIn(slow);
    const auto msOf = [](const std::string& text) {
        const auto all = json::members(text);
        return all ? json::number(json::get(*all, "tookMs")).value_or(0) : 0;
    };
    const std::string whole = slow.substr(9, slow.size() - 10);
    check("each has its own time", quick.size() == 1 && msOf(quick[0]) < 250 && msOf(whole) >= 300,
          slow);
}

/// What a redirect makes of a request, where no server of a test can listen
static void sameServer() {
    Going from;
    from.method = "POST";
    from.hasBody = true;
    for (const char* name : {"Host", "Authorization", "X-A", "Cookie"})
        from.headers.push_back({name, madeOf("v"), {"KEY"}});
    from.headers.push_back({"Accept", madeOf("v"), {"KEY"}});
    from.headers.push_back({"Range", madeOf("v"), {}});
    const auto to = [&](const char* address, const char* location, int status = 307) {
        readAddress(address, from.address);
        HopReply reply;
        reply.status = status;
        reply.headers = {{"Location", location}};
        const Redirected out =
            redirectOf(from, reply, {}, [](const Target&) { return std::nullopt; });
        std::string got = out.stop ? std::string(out.stop) + ":" : out.to.method + ":";
        if (!out.stop)
            for (const auto& header : out.to.headers) got += " " + header.name;
        return got + (out.to.hasBody && !out.stop ? " body" : "");
    };
    const std::string all = "POST: Host Authorization X-A Cookie Accept Range body";
    same("http to https of one host", to("http://a.example/", "https://a.example/b"), all);
    same("the usual ports written", to("http://a.example:80/", "https://a.example:443/"), all);
    same("a path", to("https://a.example/", "/b"), all);
    same("its body not for a 303", to("http://a.example/", "https://a.example/b", 303),
         "GET: Host Authorization X-A Cookie Accept Range");
    for (const auto& [address, location] :
         {std::pair{"http://a.example/", "https://a.example:8443/"},
          {"http://a.example:8080/", "https://a.example/"},
          {"http://a.example/", "https://b.a.example/"},
          {"https://a.example/", "https://a.example:444/"},
          {"http://a.example/", "http://a.example:8080/"}}) {
        same(std::string("another server: ") + location, to(address, location), "notAllowed:");
        same("without a body it's followed", to(address, location, 302), "GET: Host Range");
    }
    same("https to http", to("https://a.example/", "http://a.example/"), "plain:");
}

static void cookieRules() {
    const auto read = [](const char* text, const char* host = "www.a.example") {
        const auto one = readCookie(text, host);
        if (!one) return std::string("none");
        return one->name + "=" + one->value + " " + one->host + (one->isDomain ? " all" : "") +
               (one->isSecure ? " secure" : "") + (one->isOver ? " over" : "");
    };
    const std::pair<const char*, const char*> known[] = {
        {"sid=a=b==", "sid=a=b== www.a.example"},
        {" sid = \"a b\" ; HttpOnly", "sid=\"a b\" www.a.example"},
        {"sid=; secure", "sid= www.a.example secure"},
        {"sid", "none"},
        {"=a", "none"},
        {"s\x01id=a", "none"},
        {"s=1; Domain=a.example", "s=1 a.example all"},
        {"s=1; domain=.A.Example; Path=/x", "s=1 a.example all"},
        {"s=1; Domain=www.a.example", "s=1 www.a.example all"},
        {"s=1; Domain=", "s=1 www.a.example"},
        {"s=1; Domain=b.a.example", "none"},
        {"s=1; Domain=ww.a.example", "none"},
        {"s=1; Domain=w.a.example", "none"},
        {"s=1; Domain=example", "none"},
        {"s=1; Domain=b.example", "none"},
        {"s=1; Max-Age=0", "s=1 www.a.example over"},
        {"s=1; Max-Age=-5", "s=1 www.a.example over"},
        {"s=1; Max-Age=60; Expires=Thu, 01 Jan 1970 00:00:00 GMT", "s=1 www.a.example"},
        {"s=1; Max-Age=x; Expires=Thu, 01 Jan 1970 00:00:00 GMT", "s=1 www.a.example over"},
        {"s=1; Expires=Fri, 31 Dec 9999 23:59:59 GMT", "s=1 www.a.example"},
        {"s=1; Expires=soon", "s=1 www.a.example"}};
    for (const auto& [text, wanted] : known)
        same(std::string("the cookie ") + text, read(text), wanted);
    same("a Domain below the host", read("s=1; Domain=b.a.example", "a.example"), "none");
    same("a host without a dot", read("s=1; Domain=localhost", "localhost"), "s=1 localhost");
    same("an address in numbers", read("s=1; Domain=0.0.1", "127.0.0.1"), "none");
    same("its own", read("s=1; Domain=127.0.0.1", "127.0.0.1"), "s=1 127.0.0.1");

    // One that goes by a redirect from http to https, and what it takes the place of
    Cookies cookies;
    HopReply reply;
    reply.headers = {{"Set-Cookie", "s=new"},
                     {"set-cookie", "safe=1; Secure"},
                     {"Set-Cookie", "old=; Max-Age=0"},
                     {"Set-Cookie", "s=newer; Path=/b"}};
    cookies.take(reply, "a.example");
    const auto at = [&](const char* address) {
        Going going;
        readAddress(address, going.address);
        going.headers.push_back({"Cookie", madeOf("s=typed; old=2;x = 3"), {}});
        going.headers.push_back({"X-A", madeOf("1"), {}});
        going.headers.push_back({"cookie", madeOf("y=4"), {}});
        std::string out;
        for (const auto& header : cookies.with(going).headers)
            out +=
                header.name + ": " + std::string(bineye::secrets::view(header.value.bytes)) + "|";
        return out;
    };
    same("to https", at("https://a.example/"), "Cookie: x = 3; y=4; safe=1; s=newer|X-A: 1|");
    same("Secure not to http", at("http://a.example/"), "Cookie: x = 3; y=4; s=newer|X-A: 1|");
    same("none for another host", at("https://b.a.example/"),
         "Cookie: s=typed; old=2;x = 3|X-A: 1|cookie: y=4|");
}

/// As the server's /login has it
static const std::string kSession = "s%3Aab12cd34ef56gh78.ij90";

static void cookiesOfTheWay() {
    Session session;
    const std::string on = R"(,"options":{"isFollowing":true})";
    const auto cookieAt = [&](const std::string& echo) {
        const size_t from = echo.find("\r\nCookie: ");
        return from == echo.npos ? ""
                                 : echo.substr(from + 10, echo.find("\r\n", from + 2) - from - 10);
    };
    const auto going = [&](const std::string& host, const std::vector<std::string>& sets,
                           const std::string& headers = {}, std::string path = {}) {
        if (path.empty())
            path = "/to?at=" + (host.empty() ? "" : at("good", "", host, "https")) + "/echo";
        for (const auto& one : sets) path += "&set=" + coded(one);
        return session.send(get(at("good", path, "one.example", "https"), headers, on), "once",
                            "x");
    };
    const auto lands = [&](const std::string& host, const std::vector<std::string>& sets,
                           const std::string& headers = {}) {
        const std::string got = going(host, sets, headers);
        return has(got, "\"reply\"") ? cookieAt(session.body("x")) : got;
    };

    // Not followed: the reply has it
    const std::string sid = "sid=" + kSession + "; HttpOnly; Path=/";
    const std::string here = at("good", "/to?at=/echo&set=" + coded(sid), "one.example", "https");
    const std::string one = inReply(session.send(get(here)), "cookies");
    std::string wanted = "[{\"value\":\"" + sid + "\",\"address\":\"" + here + "\"}]";
    same("a login that isn't followed", one, wanted);
    // Followed: one of the way, with the address that set it
    const std::string way = session.send(get(here, {}, on), "once", "x");
    same("one of the way is told", inReply(way, "cookies"), wanted);
    same("and went along", cookieAt(session.body("x")), "sid=" + kSession);
    check("without its value in what was sent",
          has(way, R"({"name":"Cookie","value":[{"cookies":true}]})") &&
              count(way, kSession) == 2, // in both lists
          way);

    same("it came back, so it's covered", inReply(going("", {}, {}, "/login?at=/echo"), "covered"),
         "[]");
    same("and no file", session.service.answer(R"({"op":"file","id":"x"})"),
         R"({"refused":"isCovered"})");
    const std::string typed = R"({"name":"Cookie","value":[{"text":"sid=old; lang=en"}]})";
    check("a short one isn't", inReply(going("", {"a=1"}), "covered").empty());
    same("decoded, one of the way", inReply(going("", {}, {}, "/login?at=/decoded"), "covered"),
         "[]");
    same("a new value is in the old one's place", lands("", {"sid=new"}, typed),
         "lang=en; sid=new");
    same("one that's over is gone", lands("", {"sid=; Max-Age=0"}, typed), "lang=en");
    same("the last of a name", lands("", {"a=1; Path=/x", "a=2; Path=/y"}), "a=2");
    same("quotes, no value, an =", lands("", {"q=\"a b\"", "none=", "e=a=b=="}),
         "q=\"a b\"; none=; e=a=b==");
    std::vector<std::string> many;
    std::string all;
    for (int k = 1; k <= 50; ++k) {
        many.push_back("c" + std::to_string(k) + "=" + std::to_string(k * k) + "; Secure");
        all += (k > 1 ? "; " : "") + many.back().substr(0, many.back().find(';'));
    }
    same("50 cookies", lands("", many), all);
    check("all told", count(inReply(going("", many), "cookies"), "\"value\"") == 50);

    same("a subdomain gets what is for all",
         lands("app.one.example", {"a=1; Domain=one.example", "b=2"}, typed), "a=1");
    same("another host gets none", lands("two.example", {"a=1", "b=2; Domain=one.example"}, typed),
         "");
    same("nor by a Domain that isn't its own",
         lands("two.example", {"a=1; Domain=two.example", "b=2; Domain=example"}), "");
    const std::string plain =
        at("a", "/to?at=/echo&set=" + coded("a=1; Secure") + "&set=" + coded("b=2"));
    session.send(get(plain, {}, on), "once", "x");
    same("Secure not over HTTP", cookieAt(session.body("x")), "b=2");

    const std::string step =
        "/to?at=" + coded(at("good", "/echo?" + kSession, "two.example", "https"));
    const std::string told = going("", {"sid=" + kSession}, {}, "/to?at=" + coded(step));
    check("nor in an address to another server", has(told, "\"stoppedAt\":\"notAllowed\""), told);

    // By two servers and back
    const std::string back =
        at("good",
           "/to?at=" + coded(at("good", "/echo", "one.example", "https")) + "&set=" + coded("t=2"),
           "two.example", "https");
    session.send(
        get(at("good", "/to?at=" + coded(back) + "&set=" + coded("o=1"), "one.example", "https"),
            typed, on),
        "once", "x");
    same("back at the first one only its own", cookieAt(session.body("x")), "o=1");
}

/// A reply that says the session that it sets itself
static void ownCookies() {
    Session session;
    // The address must not have it in any form that is sought
    const auto hidden = [](const std::string& text) {
        return coded(std::string(text.rbegin(), text.rend()));
    };
    const auto told = [&](const std::vector<std::string>& sets, const std::string& says,
                          const std::string& more = {}) {
        std::string path = "/tells?say=" + hidden(says) + more;
        for (const auto& one : sets) path += "&set=" + hidden(one);
        return session.send(
            get(at("good", path, "one.example", "https"), {}, R"(,"options":{"isFollowing":true})"),
            "once", "x");
    };
    const auto covered = [&](const std::vector<std::string>& sets, const std::string& says,
                             const std::string& more = {}) {
        const std::string got = told(sets, says, more);
        check("it came", has(got, "\"reply\""), got);
        return inReply(got, "covered");
    };
    const std::string sid = "sid=" + kSession + "; HttpOnly; Path=/";
    same("in the body", covered({sid}, R"({"session":")" + kSession + "\"}"), "[]");
    same("and no file", session.service.answer(R"({"op":"file","id":"x"})"),
         R"({"refused":"isCovered"})");
    same("in Base64 within it",
         covered({sid}, "{\"t\":\"" + bineye::secrets::toBase64("me:" + kSession) + "\"}"), "[]");
    same("decoded", covered({sid}, "s:ab12cd34ef56gh78.ij90"), "[]");
    same("one in quotes, said without", covered({"sid=\"" + kSession + "\""}, kSession), "[]");
    same("the second of two", covered({"theme=dark", sid}, kSession), "[]");
    same("in another header", covered({sid}, kSession, "&in=header"), "[]");
    same("behind the body", covered({sid}, kSession, "&in=trailer"), "[]");
    same("set behind the body", covered({sid}, kSession, "&in=late"), "[]");
    same("one for another host too", covered({sid + "; Domain=two.example"}, kSession), "[]");
    same("nowhere but in its header", covered({sid}, "ok"), "");
    same("a short one", covered({"theme=dark"}, "theme=dark"), "");
    same("what is beside it", covered({sid}, "HttpOnly; Path=/"), "");

    // A redirect to a server that doesn't get it
    const std::string to = "&to=" + at("good", "/ok", "two.example", "https");
    const auto redirect = [](const std::string& got) {
        const auto all = redirectsIn(got);
        return all.size() == 1 ? inReply("{\"reply\":" + all[0] + "}", "covered") : got;
    };
    const std::string got = told({sid}, kSession, to);
    same("a redirect that says it", redirect(got), "[]");
    same("not the reply after it", inReply(got, "covered"), "");
    same("a redirect that only sets it", redirect(told({sid}, "ok", to)), "");
    // Single sign-on: its own session in an address to another server isn't one that was sent
    const std::string over = told({sid}, "ok", to + "?ticket=" + kSession);
    check("it may give it away itself", has(over, "\"status\":200"), over);
}

/// The cookies of another reply by a wire
static void wiredCookies() {
    Session session;
    session.values["login"] = {
        Value::Is::there, secretBytes("sid=" + kSession + "; theme=dark"), {"login"}};
    session.values["kept"] = session.values["login"];
    session.values["kept"].madeWith = {"kept"};
    const auto with = [](const char* node) {
        return R"({"name":"Cookie","value":[{"node":")" + std::string(node) + R"(","port":""}]})";
    };
    const auto call = [&](const std::string& request, const std::string& more = {}) {
        return session.service.answer(
            R"({"op":"send","id":"x","doc":"d","docPath":"/a","files":[],"cookies":["login"],"secrets":{"login":"Cookies of Login","kept":"SESSION","token":"API_TOKEN"},"request":)" +
            request + more + "}");
    };
    const auto send = [&](const std::string& request) {
        std::string got = call(request);
        for (std::string asked; !(asked = Session::questionIn(got)).empty();)
            got = call(request, Session::answerTo(asked));
        return got;
    };
    const auto here = [&](const std::string& path) {
        return at("good", path, "one.example", "https");
    };
    const std::string asked = call(get(here("/echo"), with("login")));
    check("asked about by its name",
          has(asked, R"([{"secret":"Cookies of Login","place":{"in":"header","name":"Cookie"}}])"),
          asked);
    const auto isCovered = [&](const std::string& path) {
        const std::string got = send(get(here(path), with("login")));
        check("it's sent", has(got, "\"status\":200"), got);
        return has(got, R"("covered":["Cookies of Login"])");
    };
    check("the session in the text", isCovered("/again?say=" + kSession) && isCovered("/echo"));
    check("decoded", isCovered("/decoded"));
    check("the same again with each reply covers nothing",
          !isCovered("/again") && !isCovered("/again-late"));
    check("nor does a short one",
          !isCovered("/again?say=theme:dark") && !isCovered("/again?say=" + coded("theme=dark")));
    session.values["login"].bytes = secretBytes("theme=dark; lang=en-gb");
    check("nor several short ones", !isCovered("/echo"));
    session.values["login"].bytes = session.values["kept"].bytes;
    // As a Secret it's sought as one
    const std::string kept = send(get(here("/again?say=" + coded("theme=dark")), with("kept")));
    check("a Secret's whole text isn't that short", !has(kept, "\"covered\":[\"SESSION\"]"), kept);

    // To the same server only
    const auto follow = [&](const std::string& address) {
        return send(
            get(here("/to?at=" + address), with("login"), R"(,"options":{"isFollowing":true})"));
    };
    follow("/echo");
    check("goes along to the same server", has(session.body("x"), "sid=" + kSession));
    follow(at("good", "/echo", "app.one.example", "https"));
    check("not to another",
          has(session.body("x"), "GET /echo") && !has(session.body("x"), "Cookie"));
    const std::string renewed =
        send(get(here("/to?at=/echo&set=" + coded("theme=light-and-longer-now")), with("login"),
                 R"(,"options":{"isFollowing":true})"));
    check(
        "what of it goes along is told by its name",
        has(renewed,
            R"({"name":"Cookie","value":[{"secrets":["Cookies of Login"]},{"text":"; "},{"cookies":true}]})"),
        renewed);

    // Without encryption, to another computer
    nowhere = NetworkPlace::internet;
    const std::string open = at("a", "/again"), set = "/set?set=" + coded("sid=" + kSession);
    const auto code = [&](const std::string& address, const char* node) {
        return codeOf(send(get(address, with(node))));
    };
    same("nobody saw it come so", code(open, "login"), "secretOverHttp, not sent");
    session.send(get(at("a", set)));
    same("nor all of it", code(open, "login"), "secretOverHttp, not sent");
    session.send(get(at("a", "/set?set=" + coded("theme=dark; Secure"))));
    same("one with Secure stays", code(open, "login"), "secretOverHttp, not sent");
    session.send(get(at("good", "/set?set=" + coded("theme=dark"), "one.example", "https")));
    same("one that came over HTTPS too", code(open, "login"), "secretOverHttp, not sent");
    session.send(get(at("a", "/set?set=" + coded("theme=dark"))));
    check("what came so goes back so", has(send(get(open, with("login"))), "\"status\":200"));
    same("not to another host", code(at("a", "/ok", "two.example"), "login"),
         "secretOverHttp, not sent");
    same("not as a Secret", code(open, "kept"), "secretOverHttp, not sent");
    same("nor in another header",
         codeOf(send(get(open, R"({"name":"X-Sid","value":[{"node":"login","port":""}]})"))),
         "secretOverHttp, not sent");
    same("nor with another secret beside it",
         codeOf(send(get(open, with("login") + "," + kWithToken))), "secretOverHttp, not sent");
    nowhere = NetworkPlace::network;
    check("into the network too", has(send(get(open, with("login"))), "\"status\":200"));
    nowhere = NetworkPlace::internet;
    session.service.startPage();
    same("a page that starts knows none", code(open, "login"), "secretOverHttp, not sent");
}

/// libcurl's own ways to send again
static void onlyOnce() {
    Session session;
    arrived();
    const std::string expects = R"({"name":"Expect","value":[{"text":"100-continue"}]})";
    for (const std::string& body : {std::string("hi"), std::string(3 << 20, 'a')}) {
        const std::string more = R"(,"body":[{"text":")" + body + "\"}]";
        const std::string got =
            session.send(get(at("a", "/early?code=417"), expects, more, "POST"), "once", "x");
        check("a 417 is a reply", has(got, "\"status\":417"), got);
        same("that alone", session.body("x"), "no 417");
        same("sent once", counts(), "1/1");
        session.send(get(at("a", "/echo"), expects, more, "POST"), "once", "x");
        const std::string echo = session.body("x");
        check("the header goes out as it's written",
              count(echo, "Expect: 100-continue\r\n") == 1 &&
                  has(echo, "\r\n\r\n" + body.substr(0, 100)),
              echo);
        same("once too", counts(), "1/1");
    }
    for (const char* code : {"401", "408", "425", "503"}) {
        session.send(get(at("a", std::string("/status?code=") + code + "&after=1"), {}, {}, "PUT"));
        same(std::string("once for a ") + code, counts(), "1/1");
    }
}

/// A cancel that comes when all of the reply is there, in the search of it
static void cancelledLate() {
    Session session;
    std::string headers;
    for (int k = 0; k < 24; ++k) {
        const std::string name = "key" + std::to_string(k);
        session.values[name] = {Value::Is::there, secretBytes("another-secret-" + name), {"token"}};
        headers += (k ? "," : "") + (R"({"name":"X-)" + name + R"(","value":[{"node":")") + name +
                   R"(","port":""}]})";
    }
    const std::string request = get(at("good", "/large?size=67108864", "one.example", "https"),
                                    headers, R"(,"options":{"replyLimit":67108864})");
    session.send(get(at("good", "/ok", "one.example", "https"), headers), "always");
    using Time = std::chrono::steady_clock::time_point;
    const auto now = [] { return std::chrono::steady_clock::now(); };
    const auto msFrom = [&](Time from) {
        return std::chrono::duration<double, std::milli>(now() - from).count();
    };
    Time whole{}, pressed{};
    std::thread press;
    bool isPressing = false;
    session.onProgress = [&](const std::string& line) {
        if (!has(line, "\"done\":67108864")) return;
        whole = now();
        if (!isPressing || press.joinable()) return;
        press = std::thread([&] {
            std::this_thread::sleep_for(80ms);
            pressed = now();
            session.service.answer(R"({"op":"cancel","id":"c"})");
            session.service.answer(R"({"op":"drop","id":"c"})");
        });
    };
    check("a large one", has(session.ask(request, {}, "c"), "\"size\":67108864"));
    const double searching = msFrom(whole);
    isPressing = true;
    const std::string got = session.ask(request, {}, "c");
    const double took = msFrom(pressed);
    if (press.joinable()) press.join();
    same("cancelled in the search", codeOf(got), "cancelled, sent");
    check("which stops", took < 0.5 * searching && took < 400,
          std::to_string(took) + " ms, all of it " + std::to_string(searching));
    same("nothing of it is kept", session.body("c"), "");
}

static void whichServer() {
    Session session;
    const auto sent = [&](const std::string& to, const std::string& more = {}) {
        return session.send(get(at("a", "/to?at=" + coded(to)), {},
                                R"(,"options":{"isFollowing":true)" + more + "}"));
    };
    const std::string nobody = "http://two.example:" + ports["nobody"];
    const std::string got = sent(nobody + "/path?token=1");
    check("the server of a redirect that failed",
          has(got, R"("code":"noConnection","wasSent":true)") &&
              has(got, "\"server\":\"" + nobody + "\"") && !has(got, "token"),
          got);
    const std::string broken = sent(at("good", "/close", "app.one.example", "https"));
    check("one that hangs up",
          has(broken, "\"brokenOff\"") &&
              has(broken, "\"server\":\"https://app.one.example:" + ports["good"] + "\""),
          broken);
    const std::string late = sent("/stall", R"(,"timeoutMs":1000)");
    check("the same one again", has(late, "\"server\":\"http://one.example:" + ports["a"] + "\""),
          late);
    check("none without a redirect", !has(session.send(get(nobody + "/")), "\"server\""));
}

static void comingBack() {
    Session session;
    const auto covered = [&](const std::string& path) {
        const std::string got =
            session.send(get(at("good", path, "one.example", "https"), kWithToken), "once", "x");
        return has(got, R"("covered":["API_TOKEN"])");
    };
    for (const char* as : {"", "?as=base64", "?as=hex", "?as=percent", "?as=json"})
        check(std::string("comes back ") + as, covered(std::string("/say") + as));
    check("doesn't come back", !covered("/ok"));
    session.values["token"].bytes = secretBytes(kToken + " \t");
    check("without the spaces it had at its end", covered("/say"));
    same("and it's no file", session.service.answer(R"({"op":"file","id":"x"})"),
         R"({"refused":"isCovered"})");
    session.values["token"].bytes = secretBytes("blue%2Fkettle%3A42");
    check("decoded", covered("/decoded"));
    session.values["token"].bytes = secretBytes(kToken);
    // In the address of a redirect, which is part of the reply
    const std::string to = session.send(
        get(at("good", "/to?at=/ok?" + kToken, "one.example", "https"), kWithToken), "once", "x");
    check("in a header", has(to, R"("covered":["API_TOKEN"])"), to);
}

static void certificates() {
    Session session;
    const auto at443 = [&](const char* kind, const char* host = "one.example") {
        return session.send(get(at(kind, "/ok", host, "https"), {}, {}), "once", "t");
    };
    arrived();
    const std::string good = at443("good");
    check("a good one, and it's given",
          has(good, "\"status\":200") && has(good, "\"certificates\":[\"MII"), good);
    const auto fault = [&](const char* kind, const char* wanted, bool hasDay = false) {
        const std::string got = at443(kind);
        check(std::string("a certificate: ") + kind,
              has(got, std::string("\"code\":\"certificate\",\"wasSent\":false,\"fault\":\"") +
                           wanted + "\"") &&
                  has(got, "faultAt") == hasDay,
              got);
    };
    counts();
    fault("expired", "expired", true);
    fault("future", "notYetValid", true);
    fault("other", "otherName");
    fault("self", "untrusted");
    same("none of them got a request", counts().substr(counts().find('/') + 1).empty() ? "" : "0",
         "0");
    same("only an old TLS there", codeOf(at443("old")), "tls, not sent");
    same("no TLS there", codeOf(session.send(get(at("a", "/ok", "one.example", "https")))),
         "tls, not sent");
    same("hangs up in TLS", codeOf(session.send(get(at("hangUp", "/", "one.example", "https")))),
         "tls, not sent");
    // The system's own word: it doesn't know the signer
    const std::string trust = testWorld().trust;
    testWorld().trust.clear();
    fault("good", "untrusted");
    fault("expired", "expired", true);
    fault("other", "otherName");
    testWorld().trust = trust;
}

static void throughProxy() {
    Session session;
    session.proxy = "http://127.0.0.1:" + ports["proxy"];
    arrived();
    const std::string plain = session.send(get("http://somewhere.example/x?y"));
    check("HTTP by a proxy", has(plain, "\"isProxied\":true") && has(plain, "X-From"), plain);
    const std::string tls =
        session.send(get(at("good", "/ok", "one.example", "https"), kWithToken));
    check("HTTPS by it",
          has(tls, "\"isProxied\":true") && has(tls, "\"certificates\"") && !has(tls, "X-Proxy"),
          tls);
    const std::string got = arrived();
    const size_t connect = got.find("CONNECT one.example");
    const std::string toProxy = got.substr(connect, got.find("\"isProxy\"", connect) - connect);
    check("the proxy sees no header of it",
          connect != std::string::npos && !has(toProxy, "User-Agent") && !has(toProxy, kToken),
          got);
    check("and gets none that isn't said", count(got.substr(0, connect), "Proxy-Connection") == 0,
          got);
    same("one that wants a sign-in", codeOf(session.send(get("https://who.example/"))),
         "proxySignIn, not sent");
    same("for HTTP too", codeOf(session.send(get("http://who.example/"))), "proxySignIn, sent");
    // No connection tells where it leads here, only the address itself
    const auto was = testWorld().placeOf;
    testWorld().placeOf = [](const IpBytes& ip) {
        return ip == *bytesOf("10.1.2.3") ? NetworkPlace::network : NetworkPlace::internet;
    };
    const std::string inside = at("good", "/ok", "10.1.2.3", "https");
    Address parsed;
    readAddress(inside, parsed);
    Approvals(session.file).add("d|/a", {{{parsed.target, {}, {}, {}}}});
    const std::string asked = session.ask(get(inside));
    check("an address in the network",
          has(asked, R"("asks":{"near":{"ip":"10.1.2.3","place":"network"}})"), asked);
    arrived();
    const std::string led = session.send(get(at("good", "/to?at=" + inside, "one.example", "https"),
                                             {}, R"(,"options":{"isFollowing":true})"));
    check("nor does a redirect lead there", has(led, "\"stoppedAt\":\"notAllowed\""), led);
    check("which the proxy never hears of", !has(arrived(), "CONNECT 10.1.2.3"));
    testWorld().placeOf = was;
    session.proxy = "http://127.0.0.1:" + ports["nobody"];
    same("one that isn't there", codeOf(session.send(get("https://somewhere.example/"))),
         "proxy, not sent");
    Cancel cancel;
    Address address;
    readAddress("http://localhost:1/", address);
    same("none for this computer", findProxy(address, 1000, cancel).address, "");
}

static int withServer() {
    std::ifstream in(folder / "world.txt");
    for (std::string name, port; in >> name >> port;) ports[name] = port;
    auto& world = testWorld();
    world.trust = (folder / "trust.pem").string();
    for (const auto& [name, port] : ports)
        for (const char* host : {"one.example", "app.one.example", "two.example", "localhost"})
            world.names.push_back(std::string(host) + ":" + port + ":127.0.0.1");
    // Never connected to
    world.names.push_back("inside.example:" + ports["good"] + ":127.0.0.2");
    world.placeOf = [](const IpBytes& ip) {
        return ip == *bytesOf("127.0.0.2") ? NetworkPlace::network : nowhere.load();
    };
    once();
    always();
    whoseItIs();
    refusals();
    bodies();
    replies();
    asItCame();
    times();
    failing();
    cancelling();
    redirects();
    redirectsWhole();
    cookiesOfTheWay();
    ownCookies();
    wiredCookies();
    onlyOnce();
    cancelledLate();
    whichServer();
    comingBack();
    certificates();
    throughProxy();
    nearby();
    return 0;
}

// ---- by hand ------------------------------------------------------------------------------------

static int getOne(const char* address) {
    Surroundings around;
    around.owner = [](const std::string&, const std::string&) { return "d"; };
    around.onProgress = [](const std::string&) {};
    RequestService service(fs::temp_directory_path() / "never-written.json", around);
    const std::string call =
        R"({"op":"send","id":"x","doc":"d","docPath":"","secrets":{},"files":[],"request":)" +
        get(address, R"({"name":"User-Agent","value":[]})");
    std::string got = service.answer(call + "}");
    for (std::string asked; !(asked = Session::questionIn(got)).empty();)
        got = service.answer(call + Session::answerTo(asked) + "}");
    // The certificates are long, and nobody reads them
    const size_t from = got.find("\"certificates\""), to = got.find(']', from);
    if (from != std::string::npos) got.erase(from + 16, to - from - 16);
    std::printf("%s\nwhom this computer trusts: \"%s\"\n", got.c_str(), trustList().c_str());
    return has(got, "\"reply\"") ? 0 : 1;
}

int main(int argc, char** argv) {
    const std::string what = argc == 3 ? argv[1] : "";
    if (what == "--get") return getOne(argv[2]);
    if (what == "--certificates") return makeCertificates(argv[2]) ? 0 : 1;
    addresses();
    places();
    proxies();
    searching();
    sameServer();
    cookieRules();
    if (what == "--world") {
        folder = argv[2];
        approvals(folder);
        withServer();
    }
    std::printf("%d checks, %d failed\n", checks, failures);
    return failures ? 1 : 0;
}

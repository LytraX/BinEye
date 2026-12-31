// The approvals' key rule (Links.h): links are approved per owner, the document's
// id and its file, never the id alone. Built on request (`cmake --build <dir> --target
// bm-links-tests`), run with no arguments: prints each check, exits 0 when all pass.
#include "../Links.h"

#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>
#include <stdexcept>

namespace fs = std::filesystem;

static int failures = 0;
static int checks = 0;

static void check(bool ok, const char* what) {
    ++checks;
    if (!ok) ++failures;
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what);
}

int main() {
#ifdef _WIN32
    const std::string dir = "C:\\Cases\\X\\";
    const std::string link = "D:\\Data\\capture.pcap";
#else
    const std::string dir = "/cases/x/";
    const std::string link = "/data/capture.pcap";
#endif
    const std::string id = "doc-0123456789abcdef0123456789abcdef";
    const std::string a = bineye::bitsmixer::links::ownerKey(id, dir + "a.bitsmixer.bineye");
    const std::string b = bineye::bitsmixer::links::ownerKey(id, dir + "b.bitsmixer.bineye");
    const std::string c = bineye::bitsmixer::links::ownerKey(id, dir + "c.bitsmixer.bineye");
    const std::string linkKey = bineye::bitsmixer::links::normcase(link);

    check(a != b, "one id, two files: two owners");
    check(bineye::bitsmixer::links::ownerKey("doc-1", dir + "a.bitsmixer.bineye") != a,
          "two ids, one file: two owners");
    check(bineye::bitsmixer::links::isOwnerKey(a), "an owner key has the id and the file");
    check(!bineye::bitsmixer::links::isOwnerKey(id),
          "the id alone isn't an owner (an older build's entries)");
#ifdef _WIN32
    check(bineye::bitsmixer::links::ownerKey(id, "C:\\CASES\\x\\A.bitsmixer.bineye") == a,
          "Windows: the file's case doesn't make another owner");
#endif

    // A file's date: a Windows one is ticks of 100 ns since 1601, a POSIX one nanoseconds since
    // 1970
    {
        using bineye::bitsmixer::links::stampTime;
        const auto dated = [](const std::string& stamp, const std::string& date) {
            const std::string said = stampTime(stamp);
            if (said != date) std::printf("%s: %s\n", stamp.c_str(), said.c_str());
            return said == date;
        };
        check(dated("w:1:133484544001234567:1:2", "2023-12-31T00:00:00.123Z") &&
                  dated("p:1:1703980800123456789:1:2", "2023-12-31T00:00:00.123Z"),
              "a file's date, with its milliseconds");
        check(dated("w:1:116444735999500000:1:2", "1969-12-31T23:59:59.950Z") &&
                  dated("p:1:-50000000:1:2", "1969-12-31T23:59:59.950Z"),
              "just before 1970");
        check(dated("w:1:94354848001230000:1:2", "1900-01-01T00:00:00.123Z") &&
                  dated("w:1:0:1:2", "1601-01-01T00:00:00.000Z") &&
                  dated("p:1:-2208988799877000000:1:2", "1900-01-01T00:00:00.123Z"),
              "long before 1970");
    }

    const fs::path file = fs::temp_directory_path() / "bm-links-tests-approvals.json";
    std::error_code ec;
    fs::remove(file, ec);
    {
        bineye::bitsmixer::links::Approvals ap;
        ap.setFile(file.u8string());
        ap.add(a, {linkKey});
        check(ap.has(a, linkKey), "approved in sheet A");
        check(!ap.has(b, linkKey), "a copy B of A (same id) doesn't have A's approval");
        ap.copy(a, c);
        check(ap.has(c, linkKey), "Save As A to C: C has A's approval");
        check(ap.has(a, linkKey), "and A keeps it");
        check(!ap.has(b, linkKey), "B still doesn't");
    }
    {
        bineye::bitsmixer::links::Approvals ap;
        ap.setFile(file.u8string());
        check(ap.has(a, linkKey) && ap.has(c, linkKey) && !ap.has(b, linkKey),
              "the same after reading the file again");
    }
    {
        // An entry keyed by the id alone (an older build's) is ignored
        // (JSON-escaped; an owner entry beside it shows the file is read)
        auto esc = [](std::string s) {
            std::string o;
            for (char ch : s) o += ch == '\\' ? std::string("\\\\") : std::string(1, ch);
            return o;
        };
        std::ofstream out(file, std::ios::binary | std::ios::trunc);
        out << "{ \"" << id << "\": [ \"" << esc(linkKey) << "\" ], \"" << esc(c) << "\": [ \""
            << esc(linkKey) << "\" ] }";
    }
    {
        bineye::bitsmixer::links::Approvals ap;
        ap.setFile(file.u8string());
        check(ap.has(c, linkKey), "the file is read (its owner entry approves)");
        check(!ap.has(id, linkKey) && !ap.has(a, linkKey), "an id-only entry approves nothing");
    }
#ifdef _WIN32
    {
        // A mapped drive: the file's real path is on the share, and both are the file allowed
        namespace links = bineye::bitsmixer::links;
        const auto shareOf = [](char letter) {
            return std::string(letter == 'Z' ? "\\\\server\\Share" : "");
        };
        const std::string drive = "Z:\\Cases\\keys.bineye";
        const std::string share = links::onShare(drive, shareOf);
        check(share == "\\\\server\\Share\\Cases\\keys.bineye",
              "a mapped drive's path, by its share's name");
        check(links::onShare("D:\\keys.bineye", shareOf).empty() &&
                  links::onShare(share, shareOf).empty() && links::onShare(link).empty(),
              "any other path has none");
        links::Approvals ap;
        ap.setFile(file.u8string());
        const std::string real = links::normcase("\\\\SERVER\\share\\cases\\keys.bineye");
        const std::string other = links::normcase("\\\\server\\Share\\Cases\\other.bineye");
        check(!ap.has(a, real), "a file on a share isn't read before it's allowed");
        ap.add(a, {linkKey, links::normcase(share)});
        check(ap.has(a, real) && !ap.has(a, other), "then that file is, and no other one there");
        links::Approvals next;
        next.setFile(file.u8string());
        check(next.has(a, linkKey) && !next.has(a, real),
              "a network path is asked for again after a restart, a local one isn't");
    }
#endif
    fs::remove(file, ec);
    const auto destinations = file.parent_path() / "bm-links-tests-save-destinations.json";
    const auto dirPath = file.parent_path().u8string();
    fs::remove(destinations, ec);
    {
        bineye::bitsmixer::links::SaveDestinations saves;
        saves.setFile(destinations.u8string());
        check(!saves.choose(a, "node", ""), "an empty dialog result grants no destination");
        check(!saves.choose(id, "node", link), "a bare id grants no destination");
        check(saves.choose(a, "node", link), "a dialog result binds its owner and node");
        check(saves.get(a, "node") == link && saves.get(a, "other").empty(),
              "a binding opens only for its own node");
        check(saves.get(b, "node").empty() && saves.offer(b, "node") == link,
              "opening a copy offers a name without granting a write");
        saves.copy(a, c);
        check(saves.get(c, "node") == link && saves.get(a, "node") == link,
              "Save As binds both owners");
        saves.forget(c, "node");
        try {
            saves.copy(a, c, [] { throw std::runtime_error("approvals could not be saved"); });
        } catch (const std::runtime_error&) {
        }
        check(saves.get(c, "node").empty(),
              "a refused approvals copy rolls back the destination copy");
        saves.copy(a, c);
        check(saves.adopt(b, "node") == link && saves.get(b, "node") == link,
              "adoption grants the offered destination");
        check(saves.holds(a, link, false) && !saves.holds(a, link, true),
              "a node's file is known as a file, never as a folder");
        check(!saves.holds(a, link + "x", false) && !saves.holds("doc-id /none", link, false),
              "no other path, and no other document's");
        saves.choose(a, "folder:node", dirPath);
        check(saves.holds(a, dirPath, true) && !saves.holds(a, dirPath, false),
              "a node's folder is known as a folder only");
        saves.forget(a, "folder:node");
        check(!saves.holds(a, dirPath, true), "and not once it's forgotten");
        saves.forget(b, "node");
        check(saves.get(b, "node").empty(), "forget revokes the exact binding");
        saves.prune(c, {});
        check(saves.get(c, "node").empty(),
              "opening drops destinations of nodes absent from the opened sheet");
    }
    {
        // The second kind of entry: a sheet's sidebar pins, beside the destinations
        fs::remove(destinations, ec);
        bineye::bitsmixer::links::SaveDestinations saves;
        saves.setFile(destinations.u8string());
        check(saves.choose(a, "save-1", link), "a destination is bound beside pins");
        saves.setPins(a, "s1", {"n2", "n5", "n2"});
        saves.setPins(a, "s2", {"n7"});
        check(saves.pins(a, "s1") == std::vector<std::string>{"n2", "n5"},
              "pins are kept in pin order, once each");
        check(saves.offer(b, "pins:s1").empty(), "a pins entry is never offered to a node");
        saves.copy(a, c);
        check(
            saves.pins(c, "s2") == std::vector<std::string>{"n7"} && saves.get(c, "save-1") == link,
            "Save As copies both kinds");
        saves.prune(a, {"save-1"});
        check(saves.pins(a, "s2") == std::vector<std::string>{"n7"},
              "a prune without the sheets keeps the pins");
        const std::map<std::string, std::set<std::string>> sheets{{"s1", {"n5"}}};
        saves.prune(c, {"save-1"}, &sheets);
        check(saves.pins(c, "s1") == std::vector<std::string>{"n5"} &&
                  saves.pins(c, "s2").empty() && saves.get(c, "save-1") == link,
              "an open drops pins of missing sheets and monitors, keeps the destination");
        saves.setPins(a, "s1", {});
        bineye::bitsmixer::links::SaveDestinations reopened;
        reopened.setFile(destinations.u8string());
        check(reopened.pins(a, "s1").empty() &&
                  reopened.pins(a, "s2") == std::vector<std::string>{"n7"} &&
                  reopened.pins(c, "s1") == std::vector<std::string>{"n5"},
              "pins are read back from the file");
    }
    {
        using namespace bineye::bitsmixer::links;
        fs::remove(destinations, ec);
        SaveDestinations saves;
        saves.setFile(destinations.u8string());
        check(saves.choose(a, kSecretsKey, link) && saves.choose(a, "save-1", link),
              "a document's .env file is kept beside its destinations");
        saves.copy(a, c);
        check(saves.get(c, kSecretsKey) == link, "Save As takes the .env file along");
        saves.prune(c, {kSecretsKey});
        check(saves.get(c, kSecretsKey) == link && saves.get(c, "save-1").empty(),
              "it's kept while the document has a secret");
        saves.forget(a, kSecretsKey);
        saves.copy(a, c);
        check(saves.get(c, kSecretsKey).empty(),
              "saved over a file with another .env file, the document has none");
        check(isHiddenFromSnap("/home/me/.env", "/home/me") &&
                  isHiddenFromSnap("/home/me/.config/a/.env", "/home/me/") &&
                  !isHiddenFromSnap("/home/me/work/.env", "/home/me") &&
                  !isHiddenFromSnap("/home/men/.env", "/home/me") &&
                  !isHiddenFromSnap("/home/me/.env", ""),
              "a snap can't read what is hidden straight in the home folder");
    }
    {
        using namespace bineye::bitsmixer::links;
        using Ids = std::vector<std::string>;
        fs::remove(destinations, ec);
        SaveDestinations saves;
        saves.setFile(destinations.u8string());
        check(saves.deviceSecrets(a).empty(), "a document may use no secret on this device");
        saves.allowDeviceSecret(a, "k1", true);
        saves.allowDeviceSecret(a, "k2", true);
        saves.allowDeviceSecret(a, "k1", true);
        check(saves.deviceSecrets(a) == Ids{"k1", "k2"}, "it may use those the user allowed it");
        check(saves.deviceSecrets(b).empty() && saves.offer(b, kDeviceSecretsKey).empty() &&
                  saves.adopt(b, kDeviceSecretsKey).empty() && saves.deviceSecrets(b).empty(),
              "a copy of its file may use none, and none are offered to it");
        check(saves.get(a, kDeviceSecretsKey).empty() &&
                  !saves.choose(a, kDeviceSecretsKey, link) &&
                  saves.deviceSecrets(a) == Ids{"k1", "k2"},
              "the list is never read or chosen as a file");
        saves.allowDeviceSecret(c, "k9", true);
        saves.copy(a, c);
        check(saves.deviceSecrets(c) == Ids{"k1", "k2"},
              "Save As takes them along, in the place of the target's own");
        saves.copy(b, c);
        check(saves.deviceSecrets(c).empty(), "and a document with none leaves none there");
        saves.choose(a, "save-1", link);
        saves.prune(a, {"save-1"});
        check(saves.deviceSecrets(a) == Ids{"k1", "k2"},
              "they stay when the page doesn't say which it names");
        const std::set<std::string> named = {"k2", "k3"};
        saves.prune(a, {"save-1"}, nullptr, &named);
        check(saves.deviceSecrets(a) == Ids{"k2"} && saves.get(a, "save-1") == link,
              "those that the document names no more go, and it gets no other");
        SaveDestinations reopened;
        reopened.setFile(destinations.u8string());
        check(reopened.deviceSecrets(a) == Ids{"k2"}, "they're read back from the file");
        reopened.allowDeviceSecret(a, "k2", false);
        check(saves.deviceSecrets(a).empty(),
              "one taken back in another window is gone in this one");
    }
    {
        // The pins of the sidebar's own window: the same rules under their own key
        using bineye::bitsmixer::links::PinsPlace;
        using Ids = std::vector<std::string>;
        fs::remove(destinations, ec);
        bineye::bitsmixer::links::SaveDestinations saves;
        saves.setFile(destinations.u8string());
        check(saves.choose(a, "save-1", link), "a destination is bound beside the window's pins");
        check(!saves.choose(a, "window-pins:s1", link),
              "the window's pins key is never a node's destination");
        saves.setPins(a, "s1", {"n1"});
        saves.setPins(a, "s1", {"n2", "n5..preview..lock", "n2"}, PinsPlace::Window);
        saves.setPins(a, "gone", {"n3"}, PinsPlace::Window);
        check(saves.pins(a, "s1") == Ids{"n1"} &&
                  saves.pins(a, "s1", PinsPlace::Window) == Ids{"n2", "n5..preview..lock"},
              "the panel's pins and the window's are apart; a tab's mode and lock are kept");
        check(saves.get(a, "window-pins:s1").empty() && saves.offer(b, "window-pins:s1").empty() &&
                  saves.adopt(b, "window-pins:s1").empty(),
              "the window's pins are never read, offered or adopted as a file");
        saves.forget(a, "window-pins:s1");
        check(saves.pins(a, "s1", PinsPlace::Window).size() == 2,
              "forgetting a destination never takes the window's pins");
        saves.copy(a, c);
        check(saves.pins(c, "s1", PinsPlace::Window) == Ids{"n2", "n5..preview..lock"} &&
                  saves.pins(c, "s1") == Ids{"n1"} && saves.get(c, "save-1") == link,
              "Save As copies the window's pins too");
        saves.setPins(c, "s2", {"n8"});
        saves.setPins(c, "s3", {"n9"}, PinsPlace::Window);
        saves.copy(a, c);
        check(saves.pins(c, "s2").empty() && saves.pins(c, "s3", PinsPlace::Window).empty() &&
                  saves.pins(c, "s1") == Ids{"n1"} && saves.get(c, "save-1") == link,
              "Save As over a file takes its pins away");
        saves.prune(a, {"save-1"});
        check(saves.pins(a, "gone", PinsPlace::Window) == Ids{"n3"},
              "a prune without the sheets keeps the window's pins");
        const std::map<std::string, std::set<std::string>> sheets{
            {"s1", {"n1", "n5", "n5..preview..lock"}}};
        saves.prune(c, {"save-1"}, &sheets);
        check(saves.pins(c, "s1", PinsPlace::Window) == Ids{"n5..preview..lock"} &&
                  saves.pins(c, "gone", PinsPlace::Window).empty() &&
                  saves.pins(c, "s1") == Ids{"n1"} && saves.get(c, "save-1") == link,
              "an open prunes both places' pins by the same rule");
        saves.setPins(a, "s1", {}, PinsPlace::Window);
        bineye::bitsmixer::links::SaveDestinations reopened;
        reopened.setFile(destinations.u8string());
        check(!reopened.recoveredCorruptMap() &&
                  reopened.pins(a, "s1", PinsPlace::Window).empty() &&
                  reopened.pins(a, "s1") == Ids{"n1"} &&
                  reopened.pins(c, "s1", PinsPlace::Window) == Ids{"n5..preview..lock"},
              "the window's pins are read back from the file");
    }
    {
        const std::string broken = "{invalid JSON";
        std::ofstream(destinations, std::ios::binary | std::ios::trunc) << broken;
        bineye::bitsmixer::links::SaveDestinations saves;
        saves.setFile(destinations.u8string());
        check(saves.get(a, "node").empty() && saves.recoveredCorruptMap(),
              "a corrupt map reports its recovery");
        bool preserved = false;
        for (const auto& entry : fs::directory_iterator(destinations.parent_path())) {
            if (entry.path().extension() != ".corrupt" ||
                entry.path().filename().u8string().rfind(destinations.filename().u8string() + ".",
                                                         0) != 0)
                continue;
            std::ifstream input(entry.path(), std::ios::binary);
            const std::string text((std::istreambuf_iterator<char>(input)),
                                   std::istreambuf_iterator<char>());
            preserved = preserved || text == broken;
            input.close();
            fs::remove(entry.path(), ec);
        }
        check(preserved && saves.choose(a, "node", link),
              "the corrupt bytes are kept and new bindings work");
        check(!saves.recoveredCorruptMap(), "writing a valid map clears the recovery notice");
    }
    {
        bineye::bitsmixer::links::SaveDestinations saves;
        saves.setFile(destinations.u8string());
        check(saves.get(a, "node") == link && saves.get(b, "node").empty(),
              "reloading preserves only the remaining binding");
    }
    fs::remove(destinations, ec);
    fs::create_directory(destinations);
    {
        bineye::bitsmixer::links::SaveDestinations saves;
        saves.setFile(destinations.u8string());
        bool refused = false;
        try {
            saves.get(a, "node");
        } catch (const bineye::bitsmixer::links::SaveDestinationsReadError&) {
            refused = true;
        }
        check(refused && fs::is_directory(destinations) && !saves.recoveredCorruptMap(),
              "an unreadable map is refused and left in place");
    }
    fs::remove(destinations, ec);
    fs::remove(destinations.u8string() + ".lock", ec);
    std::printf("%d checks, %d failed\n", checks, failures);
    return failures == 0 ? 0 : 1;
}

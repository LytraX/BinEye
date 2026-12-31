// The places of what a sandbox was lent, on folders made like the portal's. Built only when asked
// for
// (`--target lent-tests`), never shipped
#include "../lent.h"

#include <cstdio>
#include <filesystem>
#include <fstream>

namespace fs = std::filesystem;
using bineye::lent::Facts;
using bineye::lent::Portal;

static int failures = 0;

static void check(bool ok, const std::string& what) {
    if (!ok) ++failures;
    std::printf("%s %s\n", ok ? "PASS" : "FAIL", what.c_str());
}

static void write(const std::string& path) {
    fs::create_directories(fs::u8path(path).parent_path());
    std::ofstream(fs::u8path(path), std::ios::binary) << path;
}

// The portal as Flatpak has it: a file's own folder says the folder around the file, a lent
// folder's says nothing, and all that is in one says its place
struct Mount {
    std::string at;
    std::map<std::string, std::string> files;   // by the id, the file's place
    std::map<std::string, std::string> folders; // by the id, the folder's place
    std::set<std::string> readOnly;             // ids
    std::string home;                           // the sandbox's own, at the place of the user's
    int asked = 0;

    static std::string name(const std::string& path) { return path.substr(path.rfind('/') + 1); }
    static std::string parent(const std::string& path) { return path.substr(0, path.rfind('/')); }
    std::string lendFile(const std::string& id, const std::string& place, bool there = true) {
        files[id] = place;
        const std::string path = at + "/" + id + "/" + name(place);
        fs::create_directories(fs::u8path(parent(path)));
        if (there) write(path);
        return path;
    }
    std::string lendFolder(const std::string& id, const std::string& place) {
        folders[id] = place;
        const std::string path = at + "/" + id + "/" + name(place);
        fs::create_directories(fs::u8path(path));
        return path;
    }
    void takeBack(const std::string& id) {
        files.erase(id);
        folders.erase(id);
        fs::remove_all(fs::u8path(at + "/" + id));
    }
    Facts facts() {
        Facts facts;
        facts.mounts = {at, "/run/flatpak/doc"};
        facts.placeOf = [this](const std::string& path) -> std::optional<std::string> {
            ++asked;
            if (path.compare(0, at.size() + 1, at + "/") != 0 || !fs::exists(fs::u8path(path)))
                return std::nullopt;
            const std::string rest = path.substr(at.size() + 1);
            const std::string id = rest.substr(0, rest.find('/'));
            if (const auto file = files.find(id); file != files.end())
                return rest == id ? parent(file->second) : file->second;
            const auto folder = folders.find(id);
            if (folder == folders.end() || rest == id) return std::nullopt;
            return parent(folder->second) + rest.substr(id.size());
        };
        facts.writable = [this](const std::string& path) {
            const std::string rest = path.substr(at.size() + 1);
            return readOnly.count(rest.substr(0, rest.find('/'))) == 0;
        };
        facts.own = [this](const std::string& path) {
            return !home.empty() && path.compare(0, home.size(), home) == 0;
        };
        return facts;
    }
};

int main() {
    const fs::path root = fs::temp_directory_path() / "bineye-lent-tests";
    fs::remove_all(root);
    fs::create_directories(root / "doc");

    {
        Mount mount;
        mount.at = (root / "doc").generic_u8string();
        const std::string sheet = mount.lendFile("aa", "/home/me/work/sheet.bineye");
        const std::string samples = mount.lendFolder("bb", "/home/me/samples");
        write(samples + "/deep/one.bin");
        Portal portal(mount.facts());

        check(portal.lends(sheet) && portal.lends("/run/flatpak/doc/aa/sheet.bineye") &&
                  !portal.lends(mount.at) && !portal.lends(mount.at + "s/aa/x") &&
                  !portal.lends("/home/me/work/sheet.bineye"),
              "what is lent is told by where it is");
        check(portal.placeOf(sheet) == "/home/me/work/sheet.bineye", "a file's place");
        check(portal.placeOf(samples) == "/home/me/samples" &&
                  portal.placeOf(samples + "/deep/one.bin") == "/home/me/samples/deep/one.bin",
              "a folder's place, and that of a file in it");
        check(portal.placeOf(samples + "/deep/new/two.bin") == "/home/me/samples/deep/new/two.bin",
              "a file that isn't there yet, in a lent folder");
        check(portal.placeOf("/home/me/other.bin") == "/home/me/other.bin",
              "a path that isn't lent is its own place");
    }
    {
        // Another process: nothing was asked before, as an agents' server or tomorrow's start
        Mount mount;
        mount.at = (root / "doc").generic_u8string();
        mount.files["aa"] = "/home/me/work/sheet.bineye";
        mount.folders["bb"] = "/home/me/samples";
        const std::string at = mount.at;
        Portal portal(mount.facts());
        check(portal.openable("/home/me/work/sheet.bineye") == at + "/aa/sheet.bineye",
              "a file lent before opens by its place");
        check(portal.openable("/home/me/samples/deep/one.bin") == at + "/bb/samples/deep/one.bin" &&
                  portal.openable("/home/me/samples") == at + "/bb/samples",
              "so does a file in a folder lent before, and the folder");
        check(portal.openable("/home/me/samples/new.bin") == at + "/bb/samples/new.bin",
              "a new file may be made in a lent folder");
        check(portal.openable("/home/me/work/other.bin") == "/home/me/work/other.bin",
              "a file beside a lent one isn't lent, and never made there");
        check(portal.openable("/home/me/samples2/one.bin") == "/home/me/samples2/one.bin",
              "a folder whose name only starts the same isn't lent");
        check(portal.openable(at + "/aa/sheet.bineye") == at + "/aa/sheet.bineye" &&
                  portal.openable("").empty() && portal.openable("name.bin") == "name.bin",
              "a lent name, nothing and a bare name stay");
        const int before = mount.asked;
        for (int i = 0; i < 100; ++i) portal.openable("/home/me/elsewhere/" + std::to_string(i));
        check(mount.asked == before, "files that weren't lent don't look the portal through again");

        mount.takeBack("aa");
        check(portal.openable("/home/me/work/sheet.bineye") == "/home/me/work/sheet.bineye",
              "a file taken back");
    }
    {
        Mount mount;
        mount.at = (root / "save").generic_u8string();
        const std::string chosen = mount.lendFile("cc", "/home/me/new.bineye", false);
        Portal portal(mount.facts());
        check(portal.openable("/home/me/new.bineye") == "/home/me/new.bineye",
              "a file that isn't there, before the dialog's answer");
        check(portal.placeOf(chosen) == "/home/me/new.bineye", "the place a save dialog chose");
        check(portal.openable("/home/me/new.bineye") == chosen, "where the save writes it");
        write(chosen);
        check(portal.openable("/home/me/new.bineye") == chosen, "once it's there");
        fs::remove(fs::u8path(chosen));
        check(portal.openable("/home/me/new.bineye") == chosen, "deleted since, it can be saved");
        check(portal.openable("/home/me/new.bineye.tmp") == "/home/me/new.bineye.tmp",
              "never another name beside it");
        mount.files["cc"] = "/home/me/moved/new.bineye";
        write(chosen);
        check(portal.openable("/home/me/new.bineye") == "/home/me/new.bineye",
              "a document whose place is another now");
    }
    {
        Mount mount;
        mount.at = (root / "twice").generic_u8string();
        const std::string readable = mount.lendFile("aa", "/home/me/one.bin");
        const std::string writable = mount.lendFile("bb", "/home/me/one.bin");
        mount.readOnly = {"aa"};
        Portal portal(mount.facts());
        portal.placeOf(readable);
        check(portal.openable("/home/me/one.bin") == writable,
              "lent twice, the one it can be written by");
        mount.takeBack("bb");
        check(portal.openable("/home/me/one.bin") == readable, "or else the one to read");
        mount.lendFolder("dd", "/home/me");
        write(mount.at + "/dd/me/one.bin");
        portal.placeOf(mount.at + "/dd/me");
        check(portal.openable("/home/me/one.bin") == mount.at + "/dd/me/one.bin",
              "or the folder around it, when that can be written");
    }
    {
        Mount mount;
        mount.at = (root / "home").generic_u8string();
        mount.home = "/home/me/";
        mount.lendFile("aa", "/home/me/one.bin");
        Portal portal(mount.facts());
        check(portal.openable("/home/me/one.bin") == mount.at + "/aa/one.bin",
              "a lent file of a home that the sandbox has its own of");
        const std::string never = portal.openable("/home/me/other.bin");
        check(portal.lends(never) && portal.placeOf(never) == "/home/me/other.bin",
              "one that wasn't lent is never the sandbox's own file of that name");
        check(portal.openable("/media/usb/x.bin") == "/media/usb/x.bin",
              "a folder the sandbox may see");
    }
    {
        // A portal from before the attribute
        Mount mount;
        mount.at = (root / "old").generic_u8string();
        const std::string file = mount.lendFile("aa", "/home/me/one.bin");
        Facts facts = mount.facts();
        facts.placeOf = [](const std::string&) { return std::nullopt; };
        Portal portal(facts);
        check(portal.placeOf(file) == file && portal.lends(portal.placeOf(file)),
              "a place that nobody tells stays the lent name, and can be told from one");
    }
    check(!bineye::lent::inSandbox() && !bineye::lent::lends("/run/user/1000/doc/aa/x") &&
              bineye::lent::placeOf("/run/user/1000/doc/aa/x") == "/run/user/1000/doc/aa/x" &&
              bineye::lent::openable("/home/me/x") == "/home/me/x",
          "outside of a sandbox nothing has a second name");

    fs::remove_all(root);
    std::printf("\n%s\n", failures ? (std::to_string(failures) + " failed").c_str() : "All pass");
    return failures ? 1 : 0;
}

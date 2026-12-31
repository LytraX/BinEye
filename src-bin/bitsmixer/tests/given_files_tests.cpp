// The dropped files a page asks the host for (HOST.md, "Files without a path"): those of the drop
// just made and never of another drag, whatever windows the drags crossed, and whether a file is
// one that is deleted soon. Built on request (`cmake --build <dir> --target
// bm-given-files-tests`), run with no arguments: prints each check, exits 0 when all pass.
#include "../DraggedFiles.h"
#include "../Links.h"

#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <random>
#include <string>
#include <vector>

namespace fs = std::filesystem;
using BitsMixerRoutes::DraggedFiles;
using Files = std::vector<std::string>;

static int failures = 0;
static int checks = 0;

static void check(bool ok, const char* what) {
    ++checks;
    if (!ok) ++failures;
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what);
}

static std::string u8s(const fs::path& p) {
    const auto s = p.u8string();
    return std::string(s.begin(), s.end());
}

// Drags at random, each with a file of its own, in the order GTK says things: in, on to the other
// window, out, back, dropped or not, the idle call at any time once no signal waits. An address (a
// link) brings no file
static int wrongFiles(unsigned seed) {
    std::mt19937 random(seed);
    const auto one = [&](unsigned n) { return random() % n == 0; };
    DraggedFiles dragged;
    int wrong = 0;
    static char drags[200];
    for (const char& drag : drags) {
        const Files own = one(4) ? Files{} : Files{"file " + std::to_string(&drag - drags)};
        bool in = false;
        for (int step = 0; step < 12; ++step) {
            if (!in) {
                dragged.over(&drag);
                wrong += !dragged.files().empty() && dragged.files() != own;
                dragged.bring(&drag, own);
                in = true;
            } else if (one(3)) {
                dragged.leave();
                in = false;
                if (one(2)) dragged.settle();
            } else {
                dragged.over(&drag);
                dragged.settle();
            }
            wrong += in && dragged.files() != own;
        }
        dragged.leave();
        if (in && one(2)) {
            dragged.drop(&drag);
            dragged.settle();
            // The page may not ask, where nothing takes the file
            if (one(2)) wrong += dragged.takeDropped() != own;
            wrong += !dragged.files().empty();
        } else {
            dragged.settle();
            wrong += !dragged.files().empty() || !dragged.takeDropped().empty();
        }
    }
    return wrong;
}

int main() {
    int a = 0, b = 0;
    DraggedFiles dragged;
    dragged.bring(&a, {"A"});
    check(dragged.files() == Files{"A"} && dragged.takeDropped().empty(),
          "a drag's files are known, and given only once it's dropped");
    dragged.leave();
    dragged.drop(&a);
    dragged.settle();
    check(dragged.takeDropped() == Files{"A"}, "the drop's, though GTK says it left first");
    check(dragged.takeDropped().empty(), "once");
    dragged.bring(&a, {"A"});
    dragged.leave();
    dragged.drop(&a);
    dragged.over(&b);
    dragged.drop(&b);
    check(dragged.takeDropped().empty(), "a drop with no files has none, not the last one's");
    dragged.bring(&a, {"A"});
    dragged.leave();
    dragged.over(&a);
    dragged.settle();
    check(dragged.files() == Files{"A"}, "a drag goes on to another window with its files");
    dragged.leave();
    dragged.settle();
    check(dragged.files().empty(), "and one that left has none");
    int wrong = 0;
    for (unsigned seed = 0; seed < 200; ++seed) wrong += wrongFiles(seed);
    check(wrong == 0, "40,000 drags at random: never another one's files");

    using bineye::bitsmixer::links::isTemporary;
    using bineye::bitsmixer::links::leadsInto;
    const auto name = "bm-given-files-" + std::to_string(std::random_device{}());
    const auto dir = fs::temp_directory_path() / name;
    fs::create_directories(dir);
    std::ofstream(dir / "a.bin") << "a";
    check(isTemporary(u8s(dir / "a.bin")),
          "a file unpacked into the temporary folder is temporary");
    check(isTemporary(u8s(dir / "gone.bin")), "also when it's gone already");
    const auto here = fs::current_path();
    check(!isTemporary(u8s(here / "a.bin")), "one in a folder of the user's isn't");
    check(!isTemporary(u8s(fs::path(u8s(fs::temp_directory_path().parent_path()) + "x") / "a.bin")),
          "nor one in a folder whose name only starts the same");
    const auto unknown = dir / "no real path";
    check(leadsInto(u8s(unknown), u8s(unknown / "zip" / "a.bin")),
          "a folder with no real path is taken as it's written");
    check(!leadsInto(u8s(unknown), u8s(dir / "a.bin")), "and nothing beside it");
    std::error_code ec;
    fs::create_symlink(here / "CMakeLists.txt", dir / "link.bin", ec);
    if (!ec) check(isTemporary(u8s(dir / "link.bin")), "a link there goes with its folder");
#ifndef _WIN32
    const auto runtime = here / name;
    const auto lent = runtime / "doc" / "1a2b" / "a.bin";
    fs::create_directories(lent.parent_path());
    std::ofstream(lent) << "a";
    const char* const was = std::getenv("XDG_RUNTIME_DIR");
    const std::string before = was ? was : "";
    ::setenv("XDG_RUNTIME_DIR", runtime.c_str(), 1);
    check(isTemporary(u8s(lent), false), "one lent through the portal is, outside of a sandbox");
    check(!isTemporary(u8s(lent), true), "in one it's how every file comes, and isn't");
    was ? ::setenv("XDG_RUNTIME_DIR", before.c_str(), 1) : ::unsetenv("XDG_RUNTIME_DIR");
    fs::remove_all(runtime, ec);
#endif
    fs::remove_all(dir, ec);
    std::printf("%d of %d passed\n", checks - failures, checks);
    return failures ? 1 : 0;
}

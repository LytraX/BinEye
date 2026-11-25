// One writer per document file (task 143 fix 1): a working copy or a document open for writing is
// refused to a second writer, Windows by its sharing mode, POSIX by an exclusive flock, and the
// refused open changes nothing (a create doesn't empty the file). Two opens in one process are two
// open file descriptions, so they stand for two BinEye instances. Built on request (`cmake --build
// <dir> --target bm-lock-tests`), run with no arguments: prints each check, exits 0 when all pass.
#include "../Process.h"

#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>

namespace fs = std::filesystem;
using bineye::bitsmixer::host::closeOpened;
using bineye::bitsmixer::host::openDocForEngine;
using bineye::bitsmixer::host::OpenedFile;

static int failures = 0;
static int checks = 0;

static void check(bool ok, const char* what) {
    ++checks;
    if (!ok) ++failures;
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what);
}

static std::string get(const fs::path& p) {
    std::ifstream f(p, std::ios::binary);
    return std::string((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
}

static std::string u8s(const fs::path& p) {
    auto s = p.u8string();
    return std::string(s.begin(), s.end());
}

// The words the page reads as "open in another BinEye window" (reopen-reason.ts)
static bool inUseWords(const std::string& e) {
    return e.find("(32)") != std::string::npos || e.find("(33)") != std::string::npos ||
           e.find("Resource busy") != std::string::npos;
}

int main() {
    const fs::path dir = fs::temp_directory_path() / "bm-lock-tests";
    std::error_code ec;
    fs::remove_all(dir, ec);
    fs::create_directories(dir);
    const fs::path p = dir / "work.bitsmixer.bineye";
    {
        std::ofstream f(p, std::ios::binary);
        f << "the first instance's unsaved work";
    }
    const std::string path = u8s(p);

    OpenedFile first, second;
    bool w1 = false, w2 = false;
    std::string e1, e2;
    check(openDocForEngine(path, false, first, w1, e1) && w1, "the first open: writable");

    e2.clear();
    check(!openDocForEngine(path, false, second, w2, e2), "a second writer's open: refused");
    std::printf("      (%s)\n", e2.c_str());
    check(inUseWords(e2), "in the words the page reads as another BinEye's");

    e2.clear();
    check(!openDocForEngine(path, true, second, w2, e2), "a second writer's create: refused");
    check(get(p) == "the first instance's unsaved work", "and the file isn't emptied");

    closeOpened(first);
    check(openDocForEngine(path, false, second, w2, e2) && w2, "once the first closes: opens");
    closeOpened(second);

    check(openDocForEngine(path, true, first, w1, e1) && w1, "a create with no other writer");
    check(get(p).empty(), "empties the file");
    closeOpened(first);

    fs::remove_all(dir, ec);
    std::printf("%d checks, %d failed\n", checks, failures);
    return failures ? 1 : 0;
}

// A whole file written, and why it couldn't be (FileWrite.h). Built only when asked for
// (`--target file-write-tests`), never shipped
#include "../AtomicFile.h"
#include "../FileWrite.h"
#include <cstdio>
#include <fstream>
#include <iterator>
#include <sstream>
#ifdef _WIN32
#include <process.h>
#include <windows.h>
#else
#include <csignal>
#include <fcntl.h>
#include <sys/file.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace fs = std::filesystem;
using FileWrite::Result;
using FileWrite::writeWhole;

static int failures = 0;

static void check(const char* what, bool right) {
    if (right) return;
    ++failures;
    std::printf("FAIL %s\n", what);
}

static std::string slurp(const fs::path& path) {
    std::ifstream in(path, std::ios::binary);
    std::stringstream all;
    all << in.rdbuf();
    return all.str();
}

/** No file but those the test made: nothing staged was left */
static bool holdsOnly(const fs::path& dir, std::ptrdiff_t files) {
    return std::distance(fs::directory_iterator(dir), fs::directory_iterator()) == files;
}

static const std::string kOld = "the old bytes";
static const std::string kLarge(3u << 20, 'n'); // several pieces

static void fileAt(const fs::path& path, const std::string& bytes) {
    std::ofstream(path, std::ios::binary | std::ios::trunc) << bytes;
}

static void failedWrites(const fs::path& dir) {
    fs::create_directories(dir);
    const auto file = dir / "sheet.words.bineye";
    for (const uint64_t at : {uint64_t{0}, uint64_t{1} << 20, uint64_t{2} << 20}) {
        fileAt(file, kOld);
        AtomicFile::setFillHook([at](uint64_t written) { return written < at; });
        check("the disk is full: said", writeWhole(file, kLarge) == Result::diskFull);
        check("the disk is full: the old bytes stay", slurp(file) == kOld && holdsOnly(dir, 1));
        check("the disk is full: a new file isn't left half written",
              writeWhole(dir / "new", kLarge) == Result::diskFull && holdsOnly(dir, 1));
    }
    AtomicFile::setFillHook({});

#ifdef _WIN32
    // Held as many programs hold what they read: it may be written, but not replaced
    HANDLE held = CreateFileW(file.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
                              nullptr, OPEN_EXISTING, 0, nullptr);
    check("held at the replacement", writeWhole(file, kLarge) == Result::heldOpen);
    CloseHandle(held);
    check("held at the replacement: the old bytes stay", slurp(file) == kOld && holdsOnly(dir, 1));
    AtomicFile::setReplaceFileHook(
        [](const fs::path&, const fs::path&) -> unsigned long { return ERROR_ACCESS_DENIED; });
#else
    // A real limit of the system's, which no test build is needed for
    std::signal(SIGXFSZ, SIG_IGN);
    rlimit whole{};
    getrlimit(RLIMIT_FSIZE, &whole);
    const rlimit small{1 << 20, whole.rlim_max};
    setrlimit(RLIMIT_FSIZE, &small);
    check("a file can't grow that large", writeWhole(file, kLarge) == Result::failed);
    setrlimit(RLIMIT_FSIZE, &whole);
    check("a file can't grow that large: the old bytes stay",
          slurp(file) == kOld && holdsOnly(dir, 1));

    const int held = ::open(file.c_str(), O_RDWR | O_CLOEXEC);
    ::flock(held, LOCK_EX);
    check("another BinEye has it open", writeWhole(file, "x") == Result::heldOpen);
    ::close(held);
    check("another BinEye has it open: the old bytes stay",
          slurp(file) == kOld && holdsOnly(dir, 1));
    if (geteuid() == 0) return;
    // Its folder denies the replacement once the bytes are beside it
    AtomicFile::setFillHook([dir](uint64_t) {
        fs::permissions(dir, fs::perms::owner_read | fs::perms::owner_exec);
        return true;
    });
    const auto letGo = [&dir] {
        fs::permissions(dir, fs::perms::owner_all);
        for (const auto& it : fs::directory_iterator(dir))
            if (AtomicFile::isTemp(it.path().filename().string())) fs::remove(it.path());
    };
#endif
    check("it can be written, not replaced", writeWhole(file, kLarge) == Result::done);
    check("it can be written, not replaced: the bytes", slurp(file) == kLarge);
#ifdef _WIN32
    check("it can be written, not replaced: nothing is left", holdsOnly(dir, 1));
#else
    letGo();
#endif
    fileAt(file, kOld);
    AtomicFile::setCopyHook([](uint64_t) { return false; });
    check("the copy fails at its start", writeWhole(file, kLarge) == Result::failed);
#ifndef _WIN32
    letGo();
#endif
    check("the copy fails at its start: the old bytes stay",
          slurp(file) == kOld && holdsOnly(dir, 1));
    AtomicFile::setCopyHook([](uint64_t written) { return written == 0; });
    fs::path kept;
    check("the copy stops midway", writeWhole(file, kLarge, &kept) == Result::stageKept);
    check("the copy stops midway: the whole one is said", slurp(kept) == kLarge);
    AtomicFile::setCopyHook({});
    AtomicFile::setFillHook({});
#ifdef _WIN32
    AtomicFile::setReplaceFileHook(nullptr);
#else
    letGo();
#endif
}

static void otherPlaces(const fs::path& dir) {
    fs::create_directories(dir);
    const auto file = dir / "sheet.words.bineye";
    fileAt(file, kOld);
    AtomicFile::setStagingDenied(true);
    check("a folder that allows no other file",
          writeWhole(file, "x") == Result::done && slurp(file) == "x" && holdsOnly(dir, 1));
    check("a folder that allows only the chosen name",
          writeWhole(dir / "new", "x") == Result::done && slurp(dir / "new") == "x");
    AtomicFile::setStagingDenied(false);
    fs::remove(dir / "new");

    // It leaves no room for a staged file's own name beside it, in the folder or in the whole path
#ifdef _WIN32
    const size_t room = 258 - dir.native().size();
#else
    const size_t room = 250;
#endif
    const auto name = std::string(room - 7, 'a') + ".bineye";
    check("a long name", writeWhole(dir / name, "x") == Result::done);
    check("a long name, written over",
          writeWhole(dir / name, "y") == Result::done && slurp(dir / name) == "y");
    fs::remove(dir / name);

    // What a BinEye that was killed left beside it
    auto left = file;
    left += ".999999999-0123456789ab.tmp";
    fileAt(left, "half");
    check("what a killed write left goes",
          writeWhole(file, "y") == Result::done && holdsOnly(dir, 1));

#ifndef _WIN32
    fs::permissions(file, static_cast<fs::perms>(0640));
    check("the mode stays", writeWhole(file, "z") == Result::done &&
                                fs::status(file).permissions() == static_cast<fs::perms>(0640));
    const auto pipe = dir / "pipe";
    ::mkfifo(pipe.c_str(), 0600);
    const int reader = ::open(pipe.c_str(), O_RDONLY | O_NONBLOCK);
    check("a pipe is written, not replaced",
          writeWhole(pipe, "x") == Result::done && fs::is_fifo(pipe) && holdsOnly(dir, 2));
    ::close(reader);
#endif

    std::error_code ec;
    const auto real = dir / "real";
    const auto link = dir / "link";
    fs::create_directories(real);
    fileAt(real / "target", kOld);
    // Windows makes links only for an administrator, or in its developer mode
    fs::create_symlink(fs::path("real") / "target", link, ec);
    if (ec) {
        std::printf("not tried, no link could be made: %s\n", ec.message().c_str());
        return;
    }
    check("through a link", writeWhole(link, "x") == Result::done && slurp(real / "target") == "x");
    check("a link stays one", fs::is_symlink(link) && holdsOnly(real, 1));
    AtomicFile::setFillHook([](uint64_t) { return false; });
    check("through a link, the disk is full: the old bytes stay",
          writeWhole(link, "y") == Result::diskFull && slurp(real / "target") == "x");
    AtomicFile::setFillHook({});
    fs::remove(real / "target");
    check("a link to a file that isn't there makes it",
          writeWhole(link, "y") == Result::done && slurp(real / "target") == "y");
}

int main() {
#ifdef _WIN32
    const auto id = _getpid();
#else
    const auto id = getpid();
#endif
    const fs::path dir = fs::temp_directory_path() / ("bineye-file-write-" + std::to_string(id));
    fs::create_directories(dir);
    const fs::path file = dir / fs::u8path("\xCE\xB1.bineye");

    check("a new file", writeWhole(file, "one\ntwo") == Result::done && slurp(file) == "one\ntwo");
    check("over a file", writeWhole(file, "x") == Result::done && slurp(file) == "x");
    check("a folder that isn't there", writeWhole(dir / "no" / "a", "x") == Result::failed);
    check("a folder's own name", writeWhole(dir, "x") == Result::failed);

    fs::permissions(file, fs::perms::owner_write | fs::perms::group_write | fs::perms::others_write,
                    fs::perm_options::remove);
#ifndef _WIN32
    if (geteuid() != 0)
#endif
        check("a read-only file",
              writeWhole(file, "y") == Result::fileReadOnly && slurp(file) == "x");
    fs::permissions(file, fs::perms::owner_write, fs::perm_options::add);

#ifdef _WIN32
    for (const DWORD shared : {static_cast<DWORD>(0), static_cast<DWORD>(FILE_SHARE_READ)}) {
        HANDLE held =
            CreateFileW(file.c_str(), GENERIC_READ, shared, nullptr, OPEN_EXISTING, 0, nullptr);
        check("another program holds it",
              held != INVALID_HANDLE_VALUE && writeWhole(file, "y") == Result::heldOpen);
        CloseHandle(held);
    }
    check("what it held is as it was", slurp(file) == "x");
    // A file mapped into memory can't be emptied, but another one can take its place
    HANDLE read = CreateFileW(file.c_str(), GENERIC_READ,
                              FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                              OPEN_EXISTING, 0, nullptr);
    HANDLE mapping = CreateFileMappingW(read, nullptr, PAGE_READONLY, 0, 0, nullptr);
    const void* seen = MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, 0);
    check("another program has it mapped", seen && writeWhole(file, "y") == Result::done);
    check("another program has it mapped: what it sees stays",
          seen && *static_cast<const char*>(seen) == 'x' && slurp(file) == "y");
    UnmapViewOfFile(seen);
    CloseHandle(mapping);
    CloseHandle(read);
    SetFileAttributesW(file.c_str(), FILE_ATTRIBUTE_HIDDEN);
    check("a hidden file is written, and stays hidden",
          writeWhole(file, "y") == Result::done && slurp(file) == "y" &&
              (GetFileAttributesW(file.c_str()) & FILE_ATTRIBUTE_HIDDEN));
    SetFileAttributesW(file.c_str(), FILE_ATTRIBUTE_NORMAL);
#else
    if (geteuid() != 0) {
        fs::permissions(dir, fs::perms::owner_read | fs::perms::owner_exec);
        check("a read-only folder", writeWhole(dir / "new", "x") == Result::folderReadOnly);
        fs::permissions(dir, fs::perms::owner_all);
    }
#endif
    check("written again", writeWhole(file, "z") == Result::done && slurp(file) == "z");
    check("nothing staged is left", holdsOnly(dir, 1));
    failedWrites(dir / "failed");
    otherPlaces(dir / "other");

    fs::remove_all(dir);
    std::printf(failures ? "%d failed\n" : "file-write-tests: all right\n", failures);
    return failures ? 1 : 0;
}

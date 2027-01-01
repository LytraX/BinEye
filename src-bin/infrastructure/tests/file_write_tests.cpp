// A whole file written, and why it couldn't be (FileWrite.h). Built only when asked for
// (`--target file-write-tests`), never shipped
#include "../AtomicFile.h"
#include "../FileMark.h"
#include "../FileWrite.h"
#include <chrono>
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
#ifdef __APPLE__
#include <sys/acl.h>
#include <sys/attr.h>
#endif
#include <sys/xattr.h>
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

#ifndef _WIN32
static bool tag(const fs::path& path, const std::string& value) {
#ifdef __APPLE__
    return ::setxattr(path.c_str(), "user.tag", value.data(), value.size(), 0, 0) == 0;
#else
    return ::setxattr(path.c_str(), "user.tag", value.data(), value.size(), 0) == 0;
#endif
}

static std::string tagOf(const fs::path& path) {
    char value[64];
#ifdef __APPLE__
    const auto size = ::getxattr(path.c_str(), "user.tag", value, sizeof value, 0, 0);
#else
    const auto size = ::getxattr(path.c_str(), "user.tag", value, sizeof value);
#endif
    return size < 0 ? "none" : std::string(value, static_cast<size_t>(size));
}

/** A group of this user's that isn't the file's, or the file's */
static gid_t otherGroup(gid_t group) {
    gid_t all[64];
    const int count = ::getgroups(64, all);
    for (int i = 0; i < count; ++i)
        if (all[i] != group) return all[i];
    return group;
}

#ifdef __APPLE__
static std::string accessOf(const fs::path& path) {
    acl_t list = ::acl_get_link_np(path.c_str(), ACL_TYPE_EXTENDED);
    if (!list) return {};
    char* text = ::acl_to_text(list, nullptr);
    std::string all = text ? text : "";
    ::acl_free(text);
    ::acl_free(list);
    return all;
}

/** For everybody, as `ls -le` shows it; empty: none */
static bool giveAccess(const fs::path& path, const std::string& may) {
    const auto text = "!#acl 1\n" + (may.empty() ? ""
                                                 : "group:ABCDEFAB-CDEF-ABCD-EFAB-CDEF0000000C:"
                                                   "everyone:12:" +
                                                       may + "\n");
    acl_t list = may.empty() ? ::acl_init(0) : ::acl_from_text(text.c_str());
    const bool given = list && ::acl_set_file(path.c_str(), ACL_TYPE_EXTENDED, list) == 0;
    ::acl_free(list);
    return given;
}
#else
/** Its owner reads and writes, `user` and everybody the mask lets read; as `setfacl` writes it */
static bool giveAccess(const fs::path& path, uint32_t user, const char* list) {
    std::string bytes("\2\0\0\0", 4);
    const auto entry = [&](uint16_t kind, uint16_t may, uint32_t id) {
        bytes.append(reinterpret_cast<const char*>(&kind), 2);
        bytes.append(reinterpret_cast<const char*>(&may), 2);
        bytes.append(reinterpret_cast<const char*>(&id), 4);
    };
    entry(0x01, 6, ~0u);
    entry(0x02, 4, user);
    entry(0x04, 4, ~0u);
    entry(0x10, 4, ~0u);
    entry(0x20, 0, ~0u);
    return ::setxattr(path.c_str(), list, bytes.data(), bytes.size(), 0) == 0;
}

static std::string accessOf(const fs::path& path) {
    char value[256];
    const auto size = ::getxattr(path.c_str(), "system.posix_acl_access", value, sizeof value);
    return size < 0 ? "" : std::string(value, static_cast<size_t>(size));
}
#endif
#endif

/** What belongs to a file is still there after a save */
static void belongings(const fs::path& dir) {
    fs::create_directories(dir);
    const auto file = dir / "sheet.words.bineye";
    const auto other = dir / "other name";
    fileAt(file, kOld);
    fs::create_hard_link(file, other);
    check("a second name", writeWhole(file, kLarge) == Result::done && slurp(file) == kLarge &&
                               slurp(other) == kLarge && holdsOnly(dir, 2));
    fs::remove(other);

#ifdef _WIN32
    const auto stream = fs::path(file.native() + L":note");
    fileAt(stream, "mine");
    check("a second stream",
          writeWhole(file, "x") == Result::done && slurp(file) == "x" && slurp(stream) == "mine");
#else
    struct stat before{}, after{};
    const auto same = [&] {
        return ::stat(file.c_str(), &after) == 0 && before.st_uid == after.st_uid &&
               before.st_gid == after.st_gid && before.st_mode == after.st_mode;
    };
    const bool tagged = tag(file, "red");
    if (!tagged) std::printf("not tried, the folder has no attributes\n");
    ::stat(file.c_str(), &before);
    const auto usual = before.st_gid;
    const auto group = otherGroup(usual);
    if (group == usual) std::printf("not tried, this user has one group\n");
    check("another group is given", ::chown(file.c_str(), static_cast<uid_t>(-1), group) == 0);
    ::chmod(file.c_str(), 0640);
    ::stat(file.c_str(), &before);
    check("the owner, the group and the mode stay",
          writeWhole(file, "x") == Result::done && same());
    check("it was replaced", before.st_ino != after.st_ino);
    check("an attribute stays", !tagged || tagOf(file) == "red");

    before = after;
    AtomicFile::setOwnersRefused(true);
    check("a group that can't be given stays", writeWhole(file, "y") == Result::done && same() &&
                                                   slurp(file) == "y" && holdsOnly(dir, 1));
    check("a group that can't be given: into the file itself",
          group == usual || before.st_ino == after.st_ino);
    AtomicFile::setOwnersRefused(false);

    // Such a folder says the same mode of every file
    ::chmod(file.c_str(), 0600);
    AtomicFile::setPlainPlace(true);
    check("a network folder", writeWhole(file, "z") == Result::done && slurp(file) == "z" &&
                                  (!tagged || tagOf(file) == "red") && holdsOnly(dir, 1));
    check("a network folder: a new file", writeWhole(dir / "new", "z") == Result::done &&
                                              slurp(dir / "new") == "z" && holdsOnly(dir, 2));
    AtomicFile::setPlainPlace(false);
    fs::remove(dir / "new");

#ifdef __APPLE__
    ::chflags(file.c_str(), UF_HIDDEN);
    attrlist birth{};
    birth.bitmapcount = ATTR_BIT_MAP_COUNT;
    birth.commonattr = ATTR_CMN_CRTIME;
    timespec born{1577959200, 0};
    ::setattrlist(file.c_str(), &birth, &born, sizeof born, 0);
    // The second one keeps the file from being replaced, and a staged one from being removed
    for (const std::string may : {"allow:read", "deny:delete"}) {
        check("an access list is given", giveAccess(file, may));
        ::stat(file.c_str(), &before);
        const auto access = accessOf(file);
        check("the access list stays",
              writeWhole(file, may) == Result::done && same() && accessOf(file) == access);
        check("the access list stays: the bytes", slurp(file) == may && holdsOnly(dir, 1));
        check("the access list stays: replaced where it can be",
              (before.st_ino == after.st_ino) == (may == "deny:delete"));
        check("the creation time and the flags stay",
              after.st_birthtimespec.tv_sec == born.tv_sec && (after.st_flags & UF_HIDDEN));
        check("the modification time is now", after.st_mtimespec.tv_sec + 60 > ::time(nullptr));
    }
    const bool listed = giveAccess(file, "") && giveAccess(dir, "allow,file_inherit:read");
#else
    const bool listed = giveAccess(file, 12345, "system.posix_acl_access");
    ::stat(file.c_str(), &before);
    const auto access = accessOf(file);
    check("the access list stays",
          writeWhole(file, "x") == Result::done && same() && accessOf(file) == access);
    if (listed) giveAccess(dir, 12345, "system.posix_acl_default");
    ::removexattr(file.c_str(), "system.posix_acl_access");
#endif
    if (!listed) std::printf("not tried, the folder has no access lists\n");
    fileAt(dir / "new", "x");
    check("the folder gives its files a list", !listed || !accessOf(dir / "new").empty());
    fs::remove(dir / "new");
    check("a list that the folder gives isn't taken over",
          writeWhole(file, "x") == Result::done && accessOf(file).empty());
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

/** Another time, the bytes as they are: what a sync or a backup program does to a file */
static void touch(const fs::path& path, std::chrono::hours by) {
    fs::last_write_time(path, fs::last_write_time(path) + by);
}

/** A file that another program changes while its document is open */
static void changedMeanwhile(const fs::path& dir) {
    using FileMark::Read;
    fs::create_directories(dir);
    const auto file = dir / "sheet.words.bineye";
    fileAt(file, kOld);
    const auto save = [&](const std::string& bytes, const std::string& was) {
        return writeWhole(file, bytes, nullptr, was);
    };
    std::string mark = FileMark::now(file, Read::whole);
    check("a mark", !mark.empty() && mark == FileMark::of(file, kOld));
    check("nobody changed it", save("one", mark) == Result::done && slurp(file) == "one");
    mark = FileMark::of(file, "one");
    check("the next save", save("two", mark) == Result::done && slurp(file) == "two");
    mark = FileMark::of(file, "two");
    // A day back is a clock that was set back, or a backup that came back
    for (const auto by : {std::chrono::hours(1), std::chrono::hours(-24)}) {
        touch(file, by);
        check("another time, the same bytes", save("two", mark) == Result::done);
        mark = FileMark::of(file, "two");
    }

    for (const std::string theirs : {"owt", "theirs, and longer"}) {
        fileAt(file, theirs);
        touch(file, std::chrono::hours(1));
        check("changed in place",
              save("mine", mark) == Result::changed && slurp(file) == theirs && holdsOnly(dir, 1));
    }
    fileAt(dir / "new", "replaced");
    fs::rename(dir / "new", file);
    check("replaced by another file",
          save("mine", mark) == Result::changed && slurp(file) == "replaced" && holdsOnly(dir, 1));
    const auto now = FileMark::now(file, Read::whole);
    check("the user replaces that one", save("mine", now) == Result::done && slurp(file) == "mine");
    mark = FileMark::of(file, "mine");

    // Between the look and the replacement
    AtomicFile::setFillHook([&](uint64_t) {
        fileAt(file, "late");
        return true;
    });
    check("changed while the new one is written", save("more of mine", mark) == Result::changed &&
                                                      slurp(file) == "late" && holdsOnly(dir, 1));
    AtomicFile::setFillHook({});

    fs::remove(file);
    check("removed: written again", save("mine", mark) == Result::done && slurp(file) == "mine");
    fileAt(file, "theirs");
    check("nothing known of it", save("mine", {}) == Result::done && slurp(file) == "mine");

    // A large one is looked at in three places
    std::string large(1u << 20, 'a');
    fileAt(file, large);
    mark = FileMark::now(file, Read::sampled);
    for (const size_t at : {size_t{0}, large.size() / 2, large.size() - 1}) {
        auto changed = large;
        changed[at] = 'b';
        fileAt(file, changed);
        touch(file, std::chrono::hours(1));
        check("a large file changed",
              FileMark::isChanged(mark, FileMark::now(file, Read::sampled, mark)));
    }
    fileAt(file, large);
    touch(file, std::chrono::hours(1));
    check("a large file at another time",
          !FileMark::isChanged(mark, FileMark::now(file, Read::sampled, mark)));
    check("a file that isn't there",
          FileMark::now(dir / "no", Read::whole).empty() && !FileMark::isChanged(mark, {}));
}

#ifndef _WIN32
// Several windows of a sandboxed app, which all have the same process number. Last: from here on
// this process is one of them
static void sandboxed(const fs::path& dir) {
    const auto folder = dir / "writing";
    const auto put = [&](const std::string& name) {
        std::ofstream(dir / name, std::ios::binary) << "staged";
        return dir / name;
    };
    const auto dead = put("doc.2147483647-0123456789ab.tmp");
    AtomicFile::sweepUnpublished(dir / "doc");
    check("outside, a process that ended is told by its number", !fs::exists(dead));

    AtomicFile::markStaged(folder);
    const auto outside = put("doc.2147483647-0123456789ab.tmp");
    std::ofstream(folder / "raaaaaaaaaaaa") << "";
    const auto ended = put("doc.raaaaaaaaaaaa-0123456789ab.tmp");
    std::ofstream(folder / "rbbbbbbbbbbbb") << "";
    const int other = ::open((folder / "rbbbbbbbbbbbb").c_str(), O_RDONLY);
    check("the other window's lock", other >= 0 && ::flock(other, LOCK_EX | LOCK_NB) == 0);
    const auto writing = put("doc.rbbbbbbbbbbbb-0123456789ab.tmp");
    const auto unknown = put("doc.rcccccccccccc-0123456789ab.tmp");
    std::error_code error;
    const auto own = AtomicFile::reserve(dir / "doc", error);
    check("a staged file", !error && fs::exists(own.path));
    check("it says nothing of the process number",
          own.path.filename().string().rfind("doc." + std::to_string(getpid()) + "-", 0) != 0);
    AtomicFile::sweepUnpublished(dir / "doc");
    check("what an ended window left goes", !fs::exists(ended));
    check("what another window is writing stays", fs::exists(writing));
    check("and what this one is", fs::exists(own.path));
    check("and what a program outside is, whose number is nobody's here", fs::exists(outside));
    check("and what no window here is known to have made", fs::exists(unknown));
    ::close(other);
    AtomicFile::sweepUnpublished(dir / "doc");
    check("until that window ends", !fs::exists(writing) && fs::exists(own.path));
}
#endif

#ifdef _WIN32
/** A folder where files may be made and written, and not renamed or deleted */
static void keepsAll(const fs::path& dir) {
    fs::create_directories(dir);
    const auto file = dir / "sheet.words.bineye";
    fileAt(file, kOld);
    const auto rights = [&dir](const std::string& change) {
        const auto command = "icacls \"" + dir.string() + "\" " + change + " >nul";
        return std::system(command.c_str()) == 0;
    };
    check("nothing there may be deleted", rights("/deny *S-1-1-0:(OI)(CI)(DE,DC)"));
    fs::path beside;
    const auto isLeft = [&](std::ptrdiff_t files) {
        const bool said = !beside.empty() && slurp(beside) == kLarge && holdsOnly(dir, files);
        beside.clear();
        return said;
    };
    check("nothing is deleted: over a file",
          writeWhole(file, kLarge, &beside) == Result::done && slurp(file) == kLarge);
    check("nothing is deleted: what is left is said", isLeft(2));
    const auto made = dir / "new";
    check("nothing is deleted: a new file",
          writeWhole(made, kLarge, &beside) == Result::done && slurp(made) == kLarge);
    check("nothing is deleted: what is left of a new file is said", isLeft(4));
    AtomicFile::setCopyHook([](uint64_t written) { return written == 0; });
    check("nothing is deleted: a new file that stops midway",
          writeWhole(dir / "half", kLarge, &beside) == Result::stageKept && isLeft(6));
    AtomicFile::setCopyHook({});
    check("all may be deleted again", rights("/remove:d *S-1-1-0"));
}
#endif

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
    changedMeanwhile(dir / "changed");
    belongings(dir / "belongings");
#ifndef _WIN32
    fs::create_directories(dir / "sandboxed");
    sandboxed(dir / "sandboxed");
#endif
#ifdef _WIN32
    keepsAll(dir / "keeps");
#endif

    fs::remove_all(dir);
    std::printf(failures ? "%d failed\n" : "file-write-tests: all right\n", failures);
    return failures ? 1 : 0;
}

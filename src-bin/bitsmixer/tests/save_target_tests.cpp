// A save target (the host's `open` with `create` and `target: "save"`) is never a file the
// host holds open for the engine to read: a picked input, a document, by any name of it. Any other
// file it's saved over stays as it was until the new one is whole. The host is driven as a page
// drives it, with no engine started. Built on request (`cmake --build <dir> --target
// bm-save-target-tests`), run with no arguments: prints each check, exits 0 when all pass.
#include "../EngineHost.h"
#include "../../infrastructure/AtomicFile.h"

#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <future>
#include <iterator>
#include <mutex>
#include <string>
#include <thread>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <signal.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>
#ifdef __linux__
#include <sys/xattr.h>
#endif
#endif

namespace fs = std::filesystem;
using bineye::bitsmixer::host::EngineHost;

static int failures = 0;
static int checks = 0;

static void check(bool ok, const std::string& what) {
    ++checks;
    if (!ok) ++failures;
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what.c_str());
    std::fflush(stdout);
}

static std::string u8s(const fs::path& p) {
    auto s = p.u8string();
    return std::string(s.begin(), s.end());
}

static std::string esc(const std::string& s) {
    std::string r;
    for (char c : s) {
        if (c == '\\' || c == '"') r.push_back('\\');
        r.push_back(c);
    }
    return r;
}

// One reply, waited for (every op here answers at once)
static std::string docFile(const std::string& json) {
    std::mutex mu;
    std::condition_variable cv;
    bool done = false;
    std::string reply;
    EngineHost::instance().docFile(json, [&](const std::string& r) {
        std::lock_guard<std::mutex> l(mu);
        reply = r;
        done = true;
        cv.notify_all();
    });
    std::unique_lock<std::mutex> l(mu);
    if (!cv.wait_for(l, std::chrono::seconds(30), [&] { return done; })) return "(no answer)";
    return reply;
}

static bool ok(const std::string& r) {
    return r.find("\"ok\": true") != std::string::npos ||
           r.find("\"ok\":true") != std::string::npos;
}

static std::string fileId(const std::string& reply) {
    const auto key = reply.find("\"file\"");
    const auto from = key == std::string::npos ? key : reply.find('"', reply.find(':', key)) + 1;
    return from == std::string::npos ? std::string()
                                     : reply.substr(from, reply.find('"', from) - from);
}

static std::string slurp(const fs::path& p) {
    std::ifstream f(p, std::ios::binary);
    return std::string(std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>());
}

#if defined(_WIN32) && defined(BM_SAVE_TARGET_TEST_HOOKS)
static int replaceCalls;
static DWORD replaceError;
static bool holdStaging;
static HANDLE stagingHandle = INVALID_HANDLE_VALUE;

static DWORD interruptedReplace(const fs::path& temp, const fs::path& target) {
    std::ofstream(temp, std::ios::binary) << "completed output";
    if (holdStaging)
        stagingHandle = CreateFileW(temp.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr,
                                    OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (!DeleteFileW(target.c_str())) return GetLastError();
    return replaceError;
}

static DWORD deniedOnce(const fs::path& temp, const fs::path& target) {
    if (++replaceCalls == 1) return ERROR_ACCESS_DENIED;
    return ReplaceFileW(target.c_str(), temp.c_str(), nullptr, 0, nullptr, nullptr)
               ? ERROR_SUCCESS
               : GetLastError();
}

// Windows' own replacement, once the staging file has bytes: the host shares it with no other
// writer
static std::string stagedBytes;
static DWORD filledReplace(const fs::path& temp, const fs::path& target) {
    std::ofstream(temp, std::ios::binary) << stagedBytes;
    return ReplaceFileW(target.c_str(), temp.c_str(), nullptr, 0, nullptr, nullptr)
               ? ERROR_SUCCESS
               : GetLastError();
}

static DWORD filledDenied(const fs::path& temp, const fs::path&) {
    std::ofstream(temp, std::ios::binary) << stagedBytes;
    return ERROR_ACCESS_DENIED;
}

static DWORD mappedFile(const fs::path&, const fs::path&) {
    ++replaceCalls;
    return ERROR_UNABLE_TO_REMOVE_REPLACED;
}
#endif

// A document's file replaced again and again, by a process that is killed at some moment of it
// (`--swap`: a document's own Save; `--replace`: any other save)
static int replaceForever(bool isSwap, const fs::path& target) {
    const auto put = isSwap ? AtomicFile::swapStaged : AtomicFile::replaceStaged;
    for (char byte = 'a';; byte = byte == 'z' ? 'a' : static_cast<char>(byte + 1)) {
        std::error_code error;
        const auto temp = AtomicFile::reserve(target, error);
        const bool swapped = !temp.path.empty() &&
                             AtomicFile::fillStaged(temp, std::string(5000, byte), error) &&
                             put(temp, target, nullptr) == AtomicFile::ReplaceResult::replaced;
        if (!swapped) return 1;
    }
}

class Killed {
public:
    Killed(const std::string& program, const std::string& how, const fs::path& target) {
#ifdef _WIN32
        STARTUPINFOW start{};
        start.cb = sizeof start;
        std::wstring line = L"\"" + fs::u8path(program).native() + L"\" " +
                            fs::u8path(how).native() + L" \"" + target.native() + L"\"";
        started = CreateProcessW(nullptr, line.data(), nullptr, nullptr, FALSE, 0, nullptr, nullptr,
                                 &start, &process) != 0;
#else
        pid = ::fork();
        if (pid == 0) {
            ::execl(program.c_str(), program.c_str(), how.c_str(), target.c_str(), nullptr);
            ::_exit(1);
        }
        started = pid > 0;
#endif
    }
    // Whether it still ran
    bool kill() {
        if (!started) return false;
#ifdef _WIN32
        const bool ran = WaitForSingleObject(process.hProcess, 0) == WAIT_TIMEOUT;
        TerminateProcess(process.hProcess, 1);
        WaitForSingleObject(process.hProcess, INFINITE);
        CloseHandle(process.hProcess);
        CloseHandle(process.hThread);
        return ran;
#else
        int status = 0;
        const bool ran = ::waitpid(pid, &status, WNOHANG) == 0;
        if (ran) {
            ::kill(pid, SIGKILL);
            ::waitpid(pid, &status, 0);
        }
        return ran;
#endif
    }

private:
    bool started = false;
#ifdef _WIN32
    PROCESS_INFORMATION process{};
#else
    pid_t pid = -1;
#endif
};

int main(int argc, char** argv) {
    for (const std::string how : {"--swap", "--replace"})
        if (argc == 3 && argv[1] == how)
            return replaceForever(how == "--swap", fs::u8path(argv[2]));
    // The host starts its engine as this program with --engine (closing a file closes the engine's
    // handle first): no engine here, so that start ends at once
    for (int i = 1; i < argc; ++i)
        if (std::strcmp(argv[i], "--engine") == 0) return 0;
    const fs::path dir =
        fs::temp_directory_path() /
        ("bm-save-target-tests-" +
         std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    fs::create_directories(dir / "work");
    auto& host = EngineHost::instance();
    host.setWorkDir(u8s(dir / "work"));

    // A picked input, open for the engine to read
    const fs::path inPath = dir / "input.bin";
    const std::string bytes = "the input's bytes";
    {
        std::ofstream(inPath, std::ios::binary) << bytes;
    }
    const std::string in = u8s(inPath);
    host.approvePath(in);
    check(ok(host.openFile(in)), "a picked input is open for the engine");

    // A document, open as the page opens its file
    const fs::path docPath = dir / "A.bitsmixer.bineye";
    {
        std::ofstream(docPath, std::ios::binary) << "A's bytes";
    }
    const std::string doc = u8s(docPath);
    host.approvePath(doc);
    std::string r = docFile("{\"op\":\"open\",\"path\":\"" + esc(doc) + "\"}");
    check(ok(r), "the document's file is open: " + r);
    const std::string docId = fileId(r);

    auto saveOpen = [&](const std::string& p) {
        host.approveSavePath(p);
        return docFile("{\"op\":\"open\",\"path\":\"" + esc(p) +
                       "\",\"create\":true,\"target\":\"save\"}");
    };
    auto refused = [](const std::string& reply) {
        return !ok(reply) && reply.find("being-read") != std::string::npos;
    };

    r = saveOpen(in);
    check(refused(r), "a save into the picked input is refused: " + r);
#ifdef _WIN32
    std::string other = in;
    other.replace(other.rfind("input.bin"), 9, "INPUT.BIN");
    const std::string how = "its name in other letters";
#else
    const fs::path link = dir / "input-link.bin";
    fs::create_symlink(inPath, link);
    const std::string other = u8s(link);
    const std::string how = "a symbolic link to it";
#endif
    r = saveOpen(other);
    check(refused(r), "a save into the input by " + how + " is refused: " + r);
    r = saveOpen(u8s(dir / "work" / ".." / "input.bin"));
    check(refused(r), "a save into the input by a path through another folder is refused: " + r);
    // A hard link is another name of the same file: its path says nothing, its identity does
    const fs::path hard = dir / "input-hard.bin";
    std::error_code linked;
    fs::create_hard_link(inPath, hard, linked);
    check(!linked, "a hard link to the input is made: " + linked.message());
    r = saveOpen(u8s(hard));
    check(refused(r), "a save into the input by a hard link to it is refused: " + r);
    r = saveOpen(doc);
    check(refused(r), "a save into the open document's file is refused: " + r);
    check(slurp(inPath) == bytes, "the input keeps its bytes");
    check(slurp(docPath) == "A's bytes", "the document keeps its bytes");

    // Save As asks whether the chosen path is the document's own file
    const auto same = [&](const fs::path& p) {
        host.approveSavePath(u8s(p));
        return docFile("{\"op\":\"sameFile\",\"file\":\"" + esc(docId) + "\",\"path\":\"" +
                       esc(u8s(p)) + "\"}");
    };
    const auto isSame = [](const std::string& reply) {
        return ok(reply) && (reply.find("\"same\":true") != std::string::npos ||
                             reply.find("\"same\": true") != std::string::npos);
    };
    const fs::path docLink = dir / "A-link.bitsmixer.bineye";
    fs::create_hard_link(docPath, docLink, linked);
    check(isSame(same(docPath)), "the document's own path is its file");
    check(!linked && isSame(same(docLink)), "a hard link to it too");
    check(isSame(same(dir / "work" / ".." / "A.bitsmixer.bineye")), "and a path around");
#ifdef _WIN32
    check(isSame(same(dir / "a.BITSMIXER.bineye")), "and its name in other letters");
#endif
    r = same(inPath);
    const auto isAt = [](const std::string& reply, const std::string& what) {
        const auto key = reply.find("\"at\"");
        return ok(reply) && key != std::string::npos &&
               reply.compare(reply.find('"', reply.find(':', key)), what.size() + 2,
                             "\"" + what + "\"") == 0;
    };
    check(isAt(same(docPath), "same"), "the document's own path has its file");
    check(!isSame(r) && isAt(r, "other"), "another file isn't: " + r);
    r = same(dir / "nothing.bitsmixer.bineye");
    check(!isSame(r) && isAt(r, "missing"), "nor a name with no file: " + r);
    r = same(dir / "gone" / "nothing.bitsmixer.bineye");
    check(!isSame(r) && isAt(r, "unknown"), "a folder that isn't there says nothing: " + r);
#ifdef _WIN32
    r = same("Q:\\nothing.bitsmixer.bineye");
#else
    // Another disk under the folder's name
    r = same("/dev/nothing.bitsmixer.bineye");
#endif
    check(!isSame(r) && isAt(r, "unknown"), "nor does a disk that isn't the file's: " + r);
    r = docFile("{\"op\":\"sameFile\",\"file\":\"" + esc(docId) + "\",\"path\":\"" +
                esc(u8s(dir / "unasked.bin")) + "\"}");
    check(!ok(r) && r.find("not-approved") != std::string::npos, "a path nobody chose: " + r);
    fs::remove(docLink, linked);
    fs::rename(docPath, dir / "moved.bitsmixer.bineye");
    std::ofstream(docPath, std::ios::binary) << "another program's";
    r = same(docPath);
    check(!isSame(r) && isAt(r, "other"), "its path with another file there isn't its file: " + r);

    // What a save wrote is told from a later version of another program's
    const auto mark = [&] {
        const std::string reply = same(docPath);
        const auto key = reply.find("\"mark\"");
        if (key == std::string::npos) return std::string();
        const auto from = reply.find('"', reply.find(':', key));
        return reply.substr(from + 1, reply.find('"', from + 1) - from - 1);
    };
    const std::string written = mark();
    const auto isOther = [&] {
        const auto reply =
            docFile("{\"op\":\"sameFile\",\"file\":\"" + esc(docId) + "\",\"path\":\"" +
                    esc(u8s(docPath)) + "\",\"was\":\"" + written + "\"}");
        return ok(reply) && reply.find("\"changed\":true") != std::string::npos;
    };
    {
#ifdef _WIN32
        HANDLE held =
            CreateFileW(docPath.c_str(), GENERIC_READ, 0, nullptr, OPEN_EXISTING, 0, nullptr);
        check(held != INVALID_HANDLE_VALUE, "another program holds the file for itself");
#endif
        check(written.size() > 20 && !isOther(), "it's still the one that was written: " + written);
#ifdef _WIN32
        CloseHandle(held);
#endif
    }
    std::ofstream(docPath, std::ios::binary) << "another program's too";
    check(isOther(), "another once it's written again: " + mark());
    std::ofstream(docPath, std::ios::binary) << "another program's";

    // The document's own path, written anew: the other file, or nothing, is there. No dialog gave
    // it
    const auto saveOwn = [&] {
        return docFile("{\"op\":\"open\",\"path\":\"" + esc(doc) +
                       "\",\"create\":true,\"target\":\"save\"}");
    };
    const auto endSave = [&](const char* action, const std::string& opened) {
        return docFile(std::string("{\"op\":\"") + action + "\",\"file\":\"" + esc(fileId(opened)) +
                       "\"}");
    };
    r = saveOwn();
    check(ok(r) && slurp(docPath) == "another program's", "its path is written beside: " + r);
    check(ok(endSave("saveAbort", r)) && slurp(docPath) == "another program's",
          "a save that stops leaves the other program's file");

    // What the page knows the file as: a commit that says so leaves another version alone
    const auto look = [&](const std::string& was) {
        return docFile("{\"op\":\"sameFile\",\"file\":\"" + esc(docId) + "\",\"path\":\"" +
                       esc(doc) + "\",\"was\":\"" + was + "\"}");
    };
    const auto isChanged = [](const std::string& reply) {
        return reply.find("\"changed\":true") != std::string::npos;
    };
    const auto markIn = [](const std::string& reply) {
        const std::string key = "\"mark\":\"";
        const auto from = reply.find(key) + key.size();
        return reply.substr(from, reply.find('"', from) - from);
    };
    const auto commit = [&](const std::string& opened, const std::string& was) {
        return docFile("{\"op\":\"saveCommit\",\"file\":\"" + esc(fileId(opened)) +
                       "\",\"was\":\"" + was + "\"}");
    };
    r = look("");
    const std::string known = markIn(r);
    check(ok(r) && known.size() > 20 && !isChanged(r), "a file has its mark: " + r);
    fs::last_write_time(docPath, fs::last_write_time(docPath) - std::chrono::hours(24));
    r = look(known);
    check(!isChanged(r) && markIn(r) != known, "another time alone isn't a change: " + r);
    r = saveOwn();
    {
        std::ofstream(docPath, std::ios::binary) << "a version that came meanwhile";
    }
    const std::string left = commit(r, known);
    check(!ok(left) && left.find("file-changed") != std::string::npos &&
              slurp(docPath) == "a version that came meanwhile",
          "a version that came while the save wrote stays: " + left);
    r = look(known);
    check(isChanged(r), "it's another one: " + r);
    const std::string theirs = markIn(r);
    r = saveOwn();
    check(ok(r) && ok(commit(r, theirs)) && slurp(docPath).empty(),
          "the user who saw it replaces it: " + r);
    fs::remove(docPath);
    r = saveOwn();
    check(ok(r) && ok(endSave("saveCommit", r)) && fs::exists(docPath), "with nothing there: " + r);
    r = docFile("{\"op\":\"open\",\"path\":\"" + esc(doc) + "\"}");
    const std::string newId = fileId(r);
    check(ok(r) && newId != docId, "the path opens the file that was written: " + r);
    r = docFile("{\"op\":\"sameFile\",\"file\":\"" + esc(newId) + "\",\"path\":\"" + esc(doc) +
                "\"}");
    check(isAt(r, "same"), "which is the document's from now on: " + r);
    r = docFile("{\"op\":\"close\",\"file\":\"" + esc(docId) + "\"}");
    check(r.find("\"found\":true") != std::string::npos,
          "the one before is still held, and closes: " + r);
    check(ok(docFile("{\"op\":\"close\",\"file\":\"" + esc(newId) + "\"}")),
          "and so does this one");
    fs::remove(docPath);
    fs::rename(dir / "moved.bitsmixer.bineye", docPath);
    r = docFile("{\"op\":\"open\",\"path\":\"" + esc(doc) + "\"}");
    check(ok(r), "the document's file is open again: " + r);

    // Another file: staged beside its name, which holds what it held until the save is whole
    const auto done = [&](const char* action, const std::string& opened) {
        return docFile(std::string("{\"op\":\"") + action + "\",\"file\":\"" + esc(fileId(opened)) +
                       "\"}");
    };
    const auto stagedIn = [&](const fs::path& folder) {
        size_t n = 0;
        for (const auto& entry : fs::directory_iterator(folder))
            n += AtomicFile::isTemp(u8s(entry.path().filename()));
        return n;
    };
    const auto isTrue = [](const std::string& reply, const std::string& key) {
        return reply.find("\"" + key + "\":true") != std::string::npos ||
               reply.find("\"" + key + "\": true") != std::string::npos;
    };
    const fs::path savedPath = dir / "saved.bin";
    r = saveOpen(u8s(savedPath));
    check(ok(r) && isTrue(r, "staged") && !isTrue(r, "replaces") && !fs::exists(savedPath) &&
              stagedIn(dir) == 1,
          "a save to a new name makes no file of that name yet: " + r);
    check(ok(done("saveAbort", r)) && !fs::exists(savedPath) && stagedIn(dir) == 0,
          "a save to a new name that stops leaves nothing");
    r = saveOpen(u8s(savedPath));
    check(ok(r) && ok(done("saveCommit", r)) && fs::exists(savedPath) && stagedIn(dir) == 0,
          "a save to a new name that finishes makes the file");

    const fs::path oldPath = dir / "old.bin";
    {
        std::ofstream(oldPath, std::ios::binary) << "old";
    }
    const auto lastWeek = fs::last_write_time(oldPath) - std::chrono::hours(24 * 7);
    fs::last_write_time(oldPath, lastWeek);
    const auto asItWas = [&] {
        return slurp(oldPath) == "old" && fs::last_write_time(oldPath) == lastWeek;
    };
    r = saveOpen(u8s(oldPath));
    check(ok(r) && isTrue(r, "replaces") && asItWas(),
          "a save over a file leaves it as it was while the data is written: " + r);
    check(saveOpen(u8s(oldPath)).find("being-written") != std::string::npos,
          "a second save cannot replace a writer's handle");
    check(ok(done("saveAbort", r)) && asItWas() && stagedIn(dir) == 0,
          "a save over a file that stops leaves its old bytes and its old time");
    r = docFile("{\"op\":\"open\",\"path\":\"" + esc(u8s(dir / "not-chosen.bin")) +
                "\",\"create\":true,\"target\":\"save\"}");
    check(!ok(r) && r.find("not-approved") != std::string::npos && stagedIn(dir) == 0,
          "a path no dialog returned stages nothing: " + r);

    // What a direct write would refuse is refused before any data is written
    fs::permissions(oldPath,
                    fs::perms::owner_write | fs::perms::group_write | fs::perms::others_write,
                    fs::perm_options::remove);
#ifndef _WIN32
    if (::geteuid() != 0)
#endif
    {
        r = saveOpen(u8s(oldPath));
        check(!ok(r) && r.find("file-read-only") != std::string::npos && asItWas() &&
                  stagedIn(dir) == 0,
              "a save over a read-only file is refused at once: " + r);
    }
    fs::permissions(oldPath, fs::perms::owner_write, fs::perm_options::add);
#ifdef _WIN32
    {
        const auto other = CreateFileW(oldPath.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr,
                                       OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        r = saveOpen(u8s(oldPath));
        if (other != INVALID_HANDLE_VALUE) CloseHandle(other);
        check(other != INVALID_HANDLE_VALUE && !ok(r) &&
                  r.find("save-file-open") != std::string::npos && asItWas() && stagedIn(dir) == 0,
              "a save over a file another program holds is refused at once: " + r);
    }
#endif
    r = saveOpen(u8s(oldPath));
    check(ok(r) && ok(done("saveCommit", r)) && slurp(oldPath).empty() && stagedIn(dir) == 0,
          "a save over a file that finishes replaces it");

    // Save As opens a document's file by its own name. One that fails removes only what it made
    const auto saveDocument = [&](const fs::path& p) {
        host.approveSavePath(u8s(p));
        return docFile("{\"op\":\"open\",\"path\":\"" + esc(u8s(p)) + "\",\"create\":true}");
    };
    const auto discard = [&](const std::string& opened) {
        return docFile("{\"op\":\"close\",\"file\":\"" + esc(fileId(opened)) +
                       "\",\"discard\":true}");
    };
    const fs::path sheet = dir / "sheet.bitsmixer.bineye";
    r = saveDocument(sheet);
    check(ok(r) && fs::exists(sheet) && ok(discard(r)) && !fs::exists(sheet),
          "the new file of a Save As that failed is removed: " + r);
    std::ofstream(sheet, std::ios::binary) << "there before";
    r = saveDocument(sheet);
    check(ok(r) && ok(discard(r)) && fs::exists(sheet), "a file that was there stays: " + r);
    std::ofstream(sheet, std::ios::binary) << "read-only";
    const auto writes = fs::perms::owner_write | fs::perms::group_write | fs::perms::others_write;
    fs::permissions(sheet, writes, fs::perm_options::remove);
#ifndef _WIN32
    if (::geteuid() != 0)
#endif
    {
        r = saveDocument(sheet);
        check(
            !ok(r) && r.find("file-read-only") != std::string::npos && slurp(sheet) == "read-only",
            "a document isn't saved over a read-only file: " + r);
    }
    fs::permissions(sheet, fs::perms::owner_write, fs::perm_options::add);
    fs::remove(sheet);

    // A folder that allows no new file, with a file in it that can be written
    const fs::path closed = dir / "closed";
    fs::create_directory(closed);
    const fs::path closedFile = closed / "week.bin";
    std::ofstream(closedFile, std::ios::binary) << "last week";
#ifdef _WIN32
    const auto rights = [&](const std::string& change) {
        return std::system(("icacls \"" + u8s(closed) + "\" " + change + " >nul").c_str()) == 0;
    };
    const bool shut = rights("/deny *S-1-1-0:(WD)");
#else
    // Root makes files in any folder
    const bool root = ::geteuid() == 0;
    const bool shut = ::chmod(closed.c_str(), 0555) == 0;
    if (!root)
#endif
    {
        r = saveOpen(u8s(closedFile));
        check(shut && ok(r) && !isTrue(r, "staged") && slurp(closedFile).empty(),
              "a save there writes into the file itself: " + r);
        check(ok(done("close", r)) && fs::exists(closedFile) && stagedIn(closed) == 0,
              "and closing it leaves the file");
        r = saveOpen(u8s(closed / "new.bin"));
        check(!ok(r) && r.find("folder-read-only") != std::string::npos &&
                  !fs::exists(closed / "new.bin"),
              "a new name there is refused: " + r);
        const auto made = closed / "sheet.bitsmixer.bineye";
        r = saveDocument(made);
        check(!ok(r) && r.find("folder-read-only") != std::string::npos && !fs::exists(made),
              "so is a document: " + r);
    }
#ifdef _WIN32
    check(rights("/remove:d *S-1-1-0"), "the folder allows new files again");
#else
    ::chmod(closed.c_str(), 0755);
    {
        const auto target = dir / "work" / "chosen.bin";
        const auto chosen = dir / "chosen-link.bin";
        std::ofstream(target, std::ios::binary) << "old";
        ::chmod(target.c_str(), 0640);
        fs::create_symlink(fs::path("work") / "chosen.bin", chosen);
        r = saveOpen(u8s(chosen));
        struct stat mode{};
        check(ok(r) && stagedIn(dir / "work") == 1 && ok(done("saveCommit", r)) &&
                  fs::is_symlink(chosen) && slurp(target).empty() &&
                  ::stat(target.c_str(), &mode) == 0 && (mode.st_mode & 0777) == 0640,
              "a save through a symbolic link keeps the link, and the file's mode");
    }
#endif

    {
        // A document's .env file: read by the document it was chosen for, and by no other
        const auto env = dir / ".env";
        std::ofstream(env, std::ios::binary) << "A=1\n";
        const auto ask = [&](const std::string& action, const std::string& owner,
                             const std::string& extra = "") {
            return docFile("{\"op\":\"" + action + "\",\"doc\":\"sheet\",\"docPath\":\"" +
                           esc(owner) + "\"" + extra + "}");
        };
        const auto says = [](const std::string& reply, const std::string& text) {
            return reply.find(text) != std::string::npos;
        };
        r = ask("secretsRead", doc);
        check(ok(r) && !says(r, "path") && !says(r, "data"), "no .env file was chosen: " + r);
        check(host.rememberSecretsFile("sheet", doc, u8s(env)), "the dialog's file is kept");
        check(host.secretsFolder("sheet", doc) == u8s(dir), "the dialog starts where it is");
        r = ask("secretsFile", doc);
        check(ok(r) && says(r, "\"name\":\".env\"") && !says(r, "data"), "its name: " + r);
        r = ask("secretsRead", doc);
        check(says(r, "\"ready\"") && says(r, "QT0xCg=="), "its bytes: " + r);
        const auto at = r.find("\"stamp\":\"") + 9;
        const auto known = ",\"known\":\"" + r.substr(at, r.find('"', at) - at) + "\"";
        r = ask("secretsRead", doc, known);
        check(says(r, "\"same\"") && !says(r, "data"), "unchanged, it isn't read: " + r);
        std::ofstream(env, std::ios::binary) << "A=12\n";
        r = ask("secretsRead", doc, known);
        check(says(r, "\"ready\"") && says(r, "QT0xMgo="), "changed, it is: " + r);
        const auto other = u8s(dir / "other-copy.bitsmixer.bineye");
        std::ofstream(fs::u8path(other), std::ios::binary) << "a copy";
        host.approvePath(other);
        r = ask("secretsFile", other);
        check(ok(r) && !says(r, "path") && !says(r, "offer"), "a copy has none: " + r);
        {
            // Another program has it open for writing
            std::ofstream writer(env, std::ios::binary | std::ios::app);
            check(says(ask("secretsRead", doc), "\"ready\""), "one that is being written is read");
        }
#ifdef _WIN32
        {
            HANDLE held =
                CreateFileW(env.c_str(), GENERIC_READ, 0, nullptr, OPEN_EXISTING, 0, nullptr);
            check(says(ask("secretsRead", doc), "\"locked\""), "one that is held says so");
            CloseHandle(held);
        }
#else
        const auto link = dir / "env-link";
        fs::create_symlink(".env", link);
        check(host.rememberSecretsFile("sheet", doc, u8s(link)) &&
                  says(ask("secretsRead", doc), "QT0xMgo="),
              "a link to a file is followed");
        check(host.rememberSecretsFile("sheet", doc, u8s(env)), "and back");
#endif
        std::ofstream(env, std::ios::binary) << std::string((1u << 20) + 1, 'x');
        r = ask("secretsRead", doc);
        check(says(r, "\"tooLarge\"") && !says(r, "data"), "one over 1 MiB isn't read");
        fs::remove(env);
        check(says(ask("secretsRead", doc), "\"gone\""), "one that is gone says so");
        check(ok(ask("secretsForget", doc)) && !says(ask("secretsFile", doc), "path"),
              "given up, it is forgotten");
    }

    const fs::path bound = dir / "bound.bin";
    const fs::path copied = dir / "B.bitsmixer.bineye";
    std::ofstream(copied, std::ios::binary) << "A's bytes";
    const auto request = [&](const std::string& action, const std::string& owner,
                             const std::string& extra = "") {
        return docFile("{\"op\":\"" + action +
                       "\",\"doc\":\"sheet\",\"node\":\"save\",\"docPath\":\"" + esc(owner) + "\"" +
                       extra + "}");
    };
    check(!ok(request("saveOpen", doc, ",\"path\":\"" + esc(u8s(bound)) + "\"")),
          "a page cannot supply a path for a destination");
    check(host.rememberSaveDestination("sheet", doc, "save", u8s(bound)) && !fs::exists(bound),
          "the dialog binds a destination without writing it");
    host.approvePath(u8s(copied));
    r = request("saveStatus", u8s(copied));
    check(ok(r) && r.find("\"offer\"") != std::string::npos &&
              r.find("\"path\"") == std::string::npos,
          "a copy sees only the offered name");
    check(!ok(request("saveOpen", u8s(copied))) && !fs::exists(bound),
          "an offered destination cannot open for writing");
    check(ok(request("saveAdopt", u8s(copied))) && !fs::exists(bound),
          "adopting a destination grants it without writing");
    std::ofstream(bound, std::ios::binary) << "the previous output";
    const auto openBound = [&] { return request("saveOpen", u8s(copied)); };
    const auto finish = [&](const std::string& action, const std::string& opened) {
        return docFile("{\"op\":\"" + action + "\",\"file\":\"" + esc(fileId(opened)) + "\"}");
    };
    {
        const auto folder = dir / "frames";
        fs::create_directory(folder);
        check(host.rememberSaveDestination("sheet", doc, "save", u8s(folder), true),
              "the folder picker can bind the same node independently");
        check(
            request("saveStatus", doc).find("bound.bin") != std::string::npos &&
                request("saveStatus", doc, ",\"folder\":true").find("frames") != std::string::npos,
            "file status and folder status are separate");
        const auto known = [&](const fs::path& path, bool asFolder, const std::string& of) {
            return ok(request("known", of,
                              ",\"path\":\"" + esc(u8s(path)) +
                                  "\",\"folder\":" + (asFolder ? "true" : "false")));
        };
        check(known(folder, true, doc) && known(bound, false, doc),
              "the file manager may open the folder a node writes to, and show its file");
        check(!known(dir, true, doc) && !known(bound, true, doc) && !known(folder, false, doc) &&
                  !known(folder, true, u8s(copied)),
              "but no other folder, no file as one, and not for another document");
        const auto entry = [&](const std::string& name, bool replace = false) {
            return request(
                "saveFolderOpen", doc,
                ",\"name\":\"" + esc(name) + "\",\"replace\":" + (replace ? "true" : "false"));
        };
        check(!ok(entry("../bound.bin")) && !ok(entry("NUL.png")) && !ok(entry("name:stream")) &&
                  !ok(entry("..\\outside.bin")),
              "a folder save cannot open an entry outside the folder or a device");
        const auto first = folder / "frame-01.png";
        const auto pending = entry("frame-01.png");
        check(ok(pending) && !fs::exists(first) && ok(finish("saveAbort", pending)) &&
                  fs::is_empty(folder),
              "aborting a folder save leaves no target or staging file");
        std::ofstream(first, std::ios::binary) << "old";
        check(request("saveFolderEntries", doc).find("frame-01.png") != std::string::npos &&
                  !ok(entry("frame-01.png")) && slurp(first) == "old",
              "an existing entry requires replacement approval");
        const auto approved = entry("frame-01.png", true);
        check(ok(approved) && ok(finish("saveCommit", approved)) && slurp(first).empty(),
              "a folder save replaces a file only after staging");
        // A file with another name can't be replaced without breaking the two apart: it's written
        // into, as a single save writes into it
        const auto other = dir / "frame-other-name.png";
        std::error_code linking;
        std::ofstream(first, std::ios::binary) << "old";
        fs::create_hard_link(first, other, linking);
        const auto linked = entry("frame-01.png", true);
        check(!linking && ok(linked) && ok(finish("saveCommit", linked)) && slurp(first).empty() &&
                  slurp(other).empty() && fs::hard_link_count(first) == 2,
              "a folder save into a file with another name keeps both names");
        fs::remove(other, linking);
        const auto away = dir / "frames-away";
        fs::rename(folder, away);
        check(request("saveFolderEntries", doc).find("save-folder-gone") != std::string::npos,
              "a folder that isn't there any more is said so");
        fs::rename(away, folder);
        check(ok(request("saveForget", doc, ",\"folder\":true")) && !ok(entry("frame-02.png")) &&
                  fs::exists(first) &&
                  request("saveStatus", doc).find("bound.bin") != std::string::npos,
              "forgetting the folder keeps the contents and the file binding");
    }

    const auto staging = [&] {
        for (const auto& entry : fs::directory_iterator(dir)) {
            if (entry.path().filename().u8string().rfind("bound.bin.", 0) == 0) return entry.path();
        }
        return fs::path{};
    };
    r = openBound();
    check(ok(r) && !staging().empty() && slurp(bound) == "the previous output",
          "the bound write stages beside the old output");
    check(ok(finish("saveAbort", r)) && staging().empty() && slurp(bound) == "the previous output",
          "an aborted write leaves the old bytes and removes its staging file");
    r = openBound();
    check(ok(r) && ok(docFile("{\"op\":\"page\"}")) && staging().empty() &&
              slurp(bound) == "the previous output",
          "a page reload discards the interrupted write");
    check(!ok(finish("saveCommit", r)), "a reloaded page cannot commit its discarded write");
    r = openBound();
    check(ok(r) && ok(finish("saveCommit", r)) && fs::exists(bound) && slurp(bound).empty() &&
              staging().empty(),
          "after reload a completed empty write replaces all old bytes");

    std::ofstream(bound, std::ios::binary) << "old bytes";
    r = openBound();
    host.approvePath(u8s(bound));
    const auto reader = docFile("{\"op\":\"open\",\"path\":\"" + esc(u8s(bound)) + "\"}");
    check(ok(r) && ok(reader) && refused(finish("saveCommit", r)) && slurp(bound) == "old bytes" &&
              staging().empty(),
          "a reader that arrives during streaming prevents replacement");
    docFile("{\"op\":\"close\",\"file\":\"" + esc(fileId(reader)) + "\"}");

#ifdef _WIN32
    const auto pid = GetCurrentProcessId();
    const auto dead = 4294967292UL;
    r = openBound();
    const auto held = CreateFileW(bound.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
                                  nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    const auto locked = finish("saveCommit", r);
    if (held != INVALID_HANDLE_VALUE) CloseHandle(held);
    check(ok(r) && held != INVALID_HANDLE_VALUE &&
              locked.find("save-file-open") != std::string::npos && slurp(bound) == "old bytes",
          "a program that holds the file without delete sharing prevents replacement: " + locked);
    r = openBound();
    const auto stuck = staging();
    const auto stuckHandle =
        CreateFileW(stuck.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr,
                    OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    r = finish("saveAbort", r);
    if (stuckHandle != INVALID_HANDLE_VALUE) CloseHandle(stuckHandle);
    check(stuckHandle != INVALID_HANDLE_VALUE && r.find("save-left") != std::string::npos &&
              r.find(esc(u8s(stuck))) != std::string::npos && slurp(bound) == "old bytes",
          "a staging file that can't be removed is named: " + r);
    fs::remove(stuck);
#ifdef BM_SAVE_TARGET_TEST_HOOKS
    r = openBound();
    replaceError = ERROR_UNABLE_TO_MOVE_REPLACEMENT;
    holdStaging = false;
    AtomicFile::setReplaceFileHook(interruptedReplace);
    const auto recovered = finish("saveCommit", r);
    AtomicFile::setReplaceFileHook(nullptr);
    check(ok(r) && ok(recovered) && slurp(bound) == "completed output" && staging().empty(),
          "a partial replacement with a missing destination publishes the staged bytes");

    r = openBound();
    const auto kept = staging();
    replaceError = ERROR_UNABLE_TO_MOVE_REPLACEMENT_2;
    holdStaging = true;
    AtomicFile::setReplaceFileHook(interruptedReplace);
    const auto retained = finish("saveCommit", r);
    AtomicFile::setReplaceFileHook(nullptr);
    if (stagingHandle != INVALID_HANDLE_VALUE) CloseHandle(stagingHandle);
    check(ok(r) && stagingHandle != INVALID_HANDLE_VALUE && !ok(retained) && !fs::exists(bound) &&
              slurp(kept) == "completed output" &&
              retained.find("save-stage-kept") != std::string::npos &&
              retained.find(esc(u8s(kept))) != std::string::npos,
          "a blocked recovery keeps the complete staging file and reports its path: " + retained);
    const auto recoveryFile = dir / ("bound.bin." + std::to_string(dead) + "-023456789abc.tmp");
    fs::rename(kept, recoveryFile);
    check(
        host.rememberSaveDestination("sheet", doc, "save", u8s(bound)) && fs::exists(recoveryFile),
        "sweeping a missing destination keeps a complete staging file from a dead process");
    fs::remove(recoveryFile);

    std::ofstream(bound, std::ios::binary) << "old bytes";
    r = openBound();
    replaceCalls = 0;
    AtomicFile::setReplaceFileHook(deniedOnce);
    const auto retried = finish("saveCommit", r);
    AtomicFile::setReplaceFileHook(nullptr);
    check(ok(r) && ok(retried) && replaceCalls == 2,
          "replacement retries a transient access denial");

    std::ofstream(bound, std::ios::binary) << "old bytes";
    r = openBound();
    replaceCalls = 0;
    AtomicFile::setReplaceFileHook(mappedFile);
    const auto mapped = finish("saveCommit", r);
    AtomicFile::setReplaceFileHook(nullptr);
    check(ok(r) && replaceCalls > 1 && mapped.find("save-file-open") != std::string::npos &&
              slurp(bound) == "old bytes",
          "a mapped destination is retried and then reported as open");
#endif
#else
    const auto pid = getpid();
    const auto dead = 2147483647UL;
    const auto real = dir / "work" / "real.bin";
    const auto alias = dir / "alias.bin";
    std::ofstream(real, std::ios::binary) << "old bytes at the link's target";
    ::chmod(real.c_str(), 0640);
    fs::create_symlink(fs::path("work") / "real.bin", alias);
    check(host.rememberSaveDestination("sheet", doc, "save", u8s(alias)),
          "bind a relative symbolic link");
    r = request("saveOpen", doc);
    check(ok(r) && r.find("real.bin.") != std::string::npos && slurp(alias).size() > 0 &&
              ok(finish("saveCommit", r)) && fs::is_symlink(alias) && slurp(real).empty(),
          "a symbolic link keeps pointing to the file beside which the write stages");
    struct stat mode{};
    check(::stat(real.c_str(), &mode) == 0 && (mode.st_mode & 0777) == 0640,
          "the destination keeps its permission mode");
    const auto fresh = dir / "new.bin";
    check(host.rememberSaveDestination("sheet", doc, "save", u8s(fresh)),
          "bind a destination without existing permissions");
    const auto oldMask = ::umask(0027);
    r = request("saveOpen", doc);
    ::umask(oldMask);
    check(ok(r) && ok(finish("saveCommit", r)) && ::stat(fresh.c_str(), &mode) == 0 &&
              (mode.st_mode & 0777) == 0640,
          "a new destination receives the normal creation mode");
    const auto denied = dir / "denied";
    fs::create_directory(denied);
    const auto deniedFile = denied / "keep.bin";
    std::ofstream(deniedFile, std::ios::binary) << "keep these bytes";
    ::chmod(denied.c_str(), 0555);
    check(host.rememberSaveDestination("sheet", doc, "save", u8s(deniedFile)),
          "bind a file whose parent disallows staging");
    r = request("saveOpen", doc);
    ::chmod(denied.c_str(), 0755);
    check(!ok(r) && r.find("save-folder") != std::string::npos &&
              slurp(deniedFile) == "keep these bytes",
          "a folder without create permission is refused before writing");
#endif

#ifdef BM_SAVE_TARGET_TEST_HOOKS
    // A new name where only that name may be made, as a system that asks the user can allow
    const fs::path only = dir / "only.bin";
    AtomicFile::setStagingDenied(true);
    r = saveOpen(u8s(only));
    check(ok(r) && isTrue(r, "created") && !isTrue(r, "staged") && fs::exists(only),
          "a save to a new name makes the chosen file itself: " + r);
    check(saveOpen(u8s(only)).find("being-written") != std::string::npos,
          "no other save starts over it");
    check(ok(done("saveAbort", r)) && !fs::exists(only), "a save that stops removes it");
    r = saveOpen(u8s(only));
    check(ok(r) && ok(docFile("{\"op\":\"page\"}")) && !fs::exists(only),
          "a page reload removes it");
#ifdef _WIN32
    r = saveOpen(u8s(only));
    const auto holder = CreateFileW(only.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
                                    nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    r = done("saveAbort", r);
    if (holder != INVALID_HANDLE_VALUE) CloseHandle(holder);
    check(holder != INVALID_HANDLE_VALUE && r.find("save-left") != std::string::npos &&
              r.find(esc(u8s(only))) != std::string::npos && fs::exists(only),
          "one that can't be removed is said to be left: " + r);
    fs::remove(only);
#endif
    r = saveOpen(u8s(only));
    check(ok(r) && ok(done("saveCommit", r)) && fs::exists(only), "a save that finishes leaves it");
    r = saveOpen(u8s(only));
    check(ok(r) && !isTrue(r, "created") && ok(done("close", r)) && fs::exists(only),
          "a file that was there isn't one the save made: " + r);
    AtomicFile::setStagingDenied(false);

    // A file that may be written and not replaced: the staged bytes are copied into it
    const std::string whole = std::string(1 << 20, 'a') + std::string(1 << 20, 'b') + "the end";
    const std::string old = std::string(5 << 20, 'o');
    const auto limited = dir / "limited";
    const auto limitedFile = limited / "week.bin";
    fs::create_directory(limited);
    std::ofstream(limitedFile, std::ios::binary) << old;
    const auto limitedTime = fs::last_write_time(limitedFile) - std::chrono::hours(24 * 7);
    const auto resetLimited = [&] {
        std::ofstream(limitedFile, std::ios::binary) << old;
        fs::last_write_time(limitedFile, limitedTime);
    };
    const auto limitedAsItWas = [&] {
        return slurp(limitedFile) == old && fs::last_write_time(limitedFile) == limitedTime;
    };
    const auto saveLimited = [&] {
        const auto opened = saveOpen(u8s(limitedFile));
#ifndef _WIN32
        for (const auto& entry : fs::directory_iterator(limited))
            if (AtomicFile::isTemp(u8s(entry.path().filename())))
                std::ofstream(entry.path(), std::ios::binary) << whole;
#endif
        return opened;
    };
#ifdef _WIN32
    const auto icacls = [](const fs::path& p, const std::string& change) {
        return std::system(("icacls \"" + u8s(p) + "\" " + change + " >nul").c_str()) == 0;
    };
    stagedBytes = whole;
    AtomicFile::setReplaceFileHook(filledReplace);
    // Its owner may change the file, and not the rights on it
    const auto owned = dir / "owned";
    const auto ownedFile = owned / "week.bin";
    fs::create_directory(owned);
    check(icacls(owned,
                 "/inheritance:r /grant:r *S-1-1-0:F *S-1-1-0:(OI)(CI)(IO)M "
                 "*S-1-3-4:(OI)(CI)(IO)M"),
          "a folder whose files' rights nobody may change");
    std::ofstream(ownedFile, std::ios::binary) << old;
    r = saveOpen(u8s(ownedFile));
    r = done("saveCommit", r);
    check(ok(r) && slurp(ownedFile) == whole && stagedIn(owned) == 0,
          "a save over a file there puts the new bytes in it, and leaves nothing beside it: " + r);
    check(icacls(limitedFile, "/deny *S-1-1-0:(DE)") && icacls(limited, "/deny *S-1-1-0:(DC)"),
          "a file that may be written and not deleted");
    const auto unlimit = [&] {
        return icacls(limited, "/remove:d *S-1-1-0") && icacls(limitedFile, "/remove:d *S-1-1-0");
    };
#else
    // The folder stops allowing changes once the staging file is there. That file can't be removed
    // either, so the checks below clear it away themselves
    const auto unlimit = [&] { return ::chmod(limited.c_str(), 0755) == 0; };
    const auto limit = [&] { return ::chmod(limited.c_str(), 0555) == 0; };
#endif
    const auto clearStaging = [&] {
#ifndef _WIN32
        unlimit();
        for (const auto& entry : fs::directory_iterator(limited))
            if (AtomicFile::isTemp(u8s(entry.path().filename()))) fs::remove(entry.path());
#endif
        return stagedIn(limited) == 0;
    };
    const auto commitLimited = [&](const std::string& opened) {
#ifndef _WIN32
        limit();
#endif
        return done("saveCommit", opened);
    };
    // Midway, the staging file is the only whole one
    std::promise<void> go;
    std::promise<void> midway;
    const auto pauseMidway = [&] {
        go = {};
        midway = {};
        AtomicFile::setCopyHook([&, paused = false](uint64_t written) mutable {
            if (written < 1 << 20 || paused) return true;
            paused = true;
            midway.set_value();
            go.get_future().wait();
            return true;
        });
    };
    const auto isMidway = [&] {
        return midway.get_future().wait_for(std::chrono::seconds(20)) == std::future_status::ready;
    };
#ifndef _WIN32
    if (!root)
#endif
    {
        resetLimited();
        r = commitLimited(saveLimited());
#ifndef _WIN32
        check(r.find("left") != std::string::npos,
              "a save that can't remove what it wrote first says where that is: " + r);
#endif
        check(ok(r) && slurp(limitedFile) == whole && clearStaging(),
              "a save over it puts the new bytes in it: " + r);
        resetLimited();
        check(ok(done("saveAbort", saveLimited())) && limitedAsItWas() && clearStaging(),
              "a save over it that stops leaves its old bytes and its old time");

        AtomicFile::setCopyHook([](uint64_t) { return false; });
        r = commitLimited(saveLimited());
        check(!ok(r) && r.find("save-stage-kept") == std::string::npos && limitedAsItWas() &&
                  clearStaging(),
              "a copy that fails before its first byte changes nothing: " + r);

        AtomicFile::setCopyHook([](uint64_t written) { return written < 1 << 20; });
        r = commitLimited(saveLimited());
        AtomicFile::setCopyHook({});
        fs::path left;
        for (const auto& entry : fs::directory_iterator(limited))
            if (AtomicFile::isTemp(u8s(entry.path().filename()))) left = entry.path();
        check(!ok(r) && r.find("save-stage-kept") != std::string::npos && !left.empty() &&
                  slurp(left) == whole && r.find(u8s(left.filename())) != std::string::npos,
              "a copy that fails midway keeps the whole staging file, and says where: " + r);
#ifdef _WIN32
        check(u8s(left.filename()).find(std::to_string(GetCurrentProcessId())) == std::string::npos,
              "under a name no later save sweeps");
        fs::remove(left);
#endif
        clearStaging();

#ifdef _WIN32
        resetLimited();
        r = saveLimited();
        const auto readerOf = CreateFileW(limitedFile.c_str(), GENERIC_READ,
                                          FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                                          nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        r = commitLimited(r);
        if (readerOf != INVALID_HANDLE_VALUE) CloseHandle(readerOf);
        check(readerOf != INVALID_HANDLE_VALUE && r.find("save-file-open") != std::string::npos &&
                  limitedAsItWas() && stagedIn(limited) == 0,
              "nothing is copied into a file another program has open: " + r);
#endif

        resetLimited();
        pauseMidway();
        r = saveLimited();
        auto saving = std::async(std::launch::async, [&] { return commitLimited(r); });
        check(isMidway() && ok(docFile("{\"op\":\"page\"}")) && stagedIn(limited) == 1,
              "a page that reloads midway is answered, and the staging file stays");
        check(saveOpen(u8s(limitedFile)).find("being-written") != std::string::npos,
              "and no other save starts over the file");
        go.set_value();
        r = saving.get();
        check(ok(r) && slurp(limitedFile) == whole && clearStaging(),
              "and the copy goes on to its end: " + r);
        AtomicFile::setCopyHook({});
    }
#ifdef _WIN32
    AtomicFile::setReplaceFileHook(nullptr);
    check(unlimit(), "the file may be deleted again");

    // A folder where files may be made and written, and not renamed or deleted
    const auto keeping = dir / "keeping";
    const auto keptFile = keeping / "week.bin";
    fs::create_directory(keeping);
    std::ofstream(keptFile, std::ios::binary) << old;
    check(icacls(keeping, "/deny *S-1-1-0:(OI)(CI)(DE,DC)"), "a folder that keeps every file");
    for (const auto& file : {keptFile, keeping / "new.bin"}) {
        r = done("saveCommit", saveOpen(u8s(file)));
        check(ok(r) && slurp(file).empty() && r.find("\"left\"") != std::string::npos &&
                  r.find(esc(u8s(keeping))) != std::string::npos,
              "a save there finishes, and says where the file it wrote first is: " + r);
    }
    check(stagedIn(keeping) == 2 && icacls(keeping, "/remove:d *S-1-1-0"),
          "they may be deleted again");
#else
    if (root) {
        // Somebody else's file in a sticky folder, which anyone may write and only they replace
        const auto sticky = dir / "sticky";
        const auto stickyFile = sticky / "week.bin";
        fs::create_directory(sticky);
        std::ofstream(stickyFile, std::ios::binary) << old;
        const bool made = ::chown(sticky.c_str(), 1, 1) == 0 &&
                          ::chmod(sticky.c_str(), 01777) == 0 &&
                          ::chown(stickyFile.c_str(), 1, 1) == 0 &&
                          ::chmod(stickyFile.c_str(), 0666) == 0 && ::seteuid(65534) == 0;
        r = saveOpen(u8s(stickyFile));
        for (const auto& entry : fs::directory_iterator(sticky))
            if (AtomicFile::isTemp(u8s(entry.path().filename())))
                std::ofstream(entry.path(), std::ios::binary) << whole;
        r = done("saveCommit", r);
        const bool back = ::seteuid(0) == 0;
        check(made && back && ok(r) && slurp(stickyFile) == whole && stagedIn(sticky) == 0,
              "a save over somebody else's file in a sticky folder puts the new bytes in it: " + r);
    }
#endif
#endif

    const auto lexical = dir / "work" / ".." / "lexical.bin";
    std::error_code destinationError;
    check(AtomicFile::destination(lexical, destinationError) == lexical && !destinationError &&
              host.rememberSaveDestination("sheet", doc, "save", u8s(lexical)),
          "a chosen absolute path without a final symbolic link is kept as supplied");
    r = request("saveOpen", doc);
    check(ok(r) && r.find("lexical.bin.") != std::string::npos && ok(finish("saveCommit", r)) &&
              fs::is_regular_file(lexical),
          "a bound write stages and publishes through the supplied absolute path");

    const auto longPath = dir / std::string(250, 'a');
#ifdef _WIN32
    const auto longTarget = fs::path(L"\\\\?\\" + longPath.wstring());
#else
    const auto& longTarget = longPath;
#endif
    std::ofstream(longTarget, std::ios::binary) << "original bytes";
    check(slurp(longTarget) == "original bytes" &&
              host.rememberSaveDestination("sheet", doc, "save", u8s(longTarget)),
          "a destination name fits while its staging name is too long");
    r = request("saveOpen", doc);
    check(ok(r) && slurp(longTarget) == "original bytes" && ok(finish("saveAbort", r)) &&
              slurp(longTarget) == "original bytes" && stagedIn(dir) == 0,
          "it stages under a short name, and stopping leaves the old bytes: " + r);
    r = request("saveOpen", doc);
    check(ok(r) && ok(finish("saveCommit", r)) && slurp(longTarget).empty() && stagedIn(dir) == 0,
          "and finishing replaces the file: " + r);
    fs::remove(longTarget);

    const auto abandoned = dir / ("bound.bin." + std::to_string(dead) + "-0123456789ab.tmp");
    const auto active = dir / ("bound.bin." + std::to_string(pid) + "-0123456789ab.tmp");
    const auto unrelated = dir / ("other.bin." + std::to_string(dead) + "-0123456789ab.tmp");
    const auto malformed = dir / ("bound.bin." + std::to_string(dead) + "-not-ours.tmp");
    for (const auto& file : {abandoned, active, unrelated, malformed})
        std::ofstream(file, std::ios::binary) << "staging data";
    check(host.rememberSaveDestination("sheet", doc, "save", u8s(bound)) &&
              !fs::exists(abandoned) && fs::exists(active) && fs::exists(unrelated) &&
              fs::exists(malformed),
          "choosing a file only sweeps its own abandoned staged files");
    std::ofstream(abandoned, std::ios::binary) << "staging data";
    r = request("saveOpen", doc);
    check(ok(r) && !fs::exists(abandoned) && fs::exists(active) && ok(finish("saveAbort", r)),
          "a bound write sweeps abandoned staging left after it was chosen");

    const auto blocked = dir / "directory-target";
    fs::create_directory(blocked);
    std::ofstream(blocked / "keep", std::ios::binary) << "keep these bytes";
    check(host.rememberSaveDestination("sheet", doc, "save", u8s(blocked)),
          "bind the path to test a failed replacement");
    r = request("saveOpen", doc);
    check(ok(r) && !ok(finish("saveCommit", r)) && slurp(blocked / "keep") == "keep these bytes",
          "a failed replacement keeps the destination as it was");

    // The document's own file, open here, written anew by a Save
    {
        const fs::path folder = dir / "own";
        const fs::path file = folder / "own.bitsmixer.bineye";
        const std::string path = u8s(file);
        fs::create_directories(folder);
        const auto write = [](const fs::path& to, const std::string& text) {
            std::ofstream(to, std::ios::binary) << text;
        };
        write(file, "the old document");
        host.approvePath(path);
        const auto openIt = [&] {
            return docFile("{\"op\":\"open\",\"path\":\"" + esc(path) + "\"}");
        };
        std::string own = fileId(openIt());
        const auto anew = [&](const std::string& id) {
            return docFile("{\"op\":\"open\",\"path\":\"" + esc(path) +
                           "\",\"create\":true,\"target\":\"save\",\"own\":\"" + esc(id) + "\"}");
        };
        const auto leftBeside = [&] {
            size_t n = 0;
            for (const auto& entry : fs::directory_iterator(folder))
                n += AtomicFile::isTemp(u8s(entry.path().filename()));
            return n;
        };
        const auto cannot = [&](const std::string& reply, const std::string& bytes) {
            return !ok(reply) && reply.find("cannot-replace") != std::string::npos &&
                   leftBeside() == 0 && slurp(file) == bytes;
        };
        r = anew("d99999");
        check(cannot(r, "the old document"), "only the file that is open is written anew: " + r);
        r = anew(own);
        check(ok(r) && leftBeside() == 1 && slurp(file) == "the old document",
              "a new file is made beside it: " + r);
        check(ok(done("saveAbort", r)) && leftBeside() == 0 && slurp(file) == "the old document",
              "a save that stops leaves the old one");

#ifdef _WIN32
        write(file.native() + L":Zone.Identifier", "[ZoneTransfer]");
        write(file.native() + L":note", "a stream");
        const auto run = [](const std::wstring& what) {
            return _wsystem((L"\"" + what + L" >nul\"").c_str()) == 0;
        };
        const auto quoted = L"\"" + file.native() + L"\"";
        check(run(L"icacls " + quoted + L" /inheritance:d") &&
                  run(L"icacls " + quoted + L" /grant *S-1-5-19:(R)") &&
                  run(L"attrib +h " + quoted),
              "the file has rights and attributes of its own");
        const auto times = [&] {
            WIN32_FILE_ATTRIBUTE_DATA data{};
            GetFileAttributesExW(file.c_str(), GetFileExInfoStandard, &data);
            return data;
        };
        const auto rightsOf = [&] {
            const fs::path list = dir / "rights.txt";
            _wsystem((L"\"icacls " + quoted + L" > \"" + list.native() + L"\"\"").c_str());
            return slurp(list);
        };
        const auto before = times();
        const std::string rights = rightsOf();
#else
        const auto stateOf = [&] {
            struct stat now{};
            ::stat(file.c_str(), &now);
            return now;
        };
        ::chmod(file.c_str(), 0640);
#ifdef __linux__
        ::setxattr(file.c_str(), "user.note", "a value", 7, 0);
#endif
        const auto before = stateOf();
#endif
        r = anew(own);
        check(ok(r) && ok(done("saveCommit", r)) && leftBeside() == 0 && slurp(file).empty(),
              "a save that finishes puts it in the old one's place, which is open here: " + r);
#ifdef _WIN32
        const auto after = times();
        check((after.dwFileAttributes & FILE_ATTRIBUTE_HIDDEN) &&
                  CompareFileTime(&after.ftCreationTime, &before.ftCreationTime) == 0,
              "with its attributes and its creation time");
        check(!rights.empty() && rightsOf() == rights, "its access list: " + rights);
        check(slurp(file.native() + L":Zone.Identifier") == "[ZoneTransfer]" &&
                  slurp(file.native() + L":note") == "a stream",
              "and its streams");
#else
        const auto after = stateOf();
        check((after.st_mode & 07777) == 0640 && after.st_uid == before.st_uid &&
                  after.st_gid == before.st_gid && after.st_ino != before.st_ino,
              "with its mode and its owner");
#ifdef __linux__
        char value[8] = {};
        check(::getxattr(file.c_str(), "user.note", value, sizeof value) == 7 &&
                  std::string(value) == "a value",
              "and its attributes");
#endif
#endif
        r = docFile("{\"op\":\"sameFile\",\"file\":\"" + esc(own) + "\",\"path\":\"" + esc(path) +
                    "\"}");
        check(isAt(r, "other"), "the file open here is the one before: " + r);
        r = anew(own);
        check(cannot(r, ""), "which isn't written anew any more: " + r);
        const std::string next = fileId(openIt());
        check(!next.empty() && next != own &&
                  ok(docFile("{\"op\":\"close\",\"file\":\"" + esc(own) + "\"}")),
              "the new one opens, and the one before closes");
        own = next;

        // A working copy is written anew in the same way
        const auto work = [&](const std::string& more) {
            return docFile("{\"op\":\"work\",\"doc\":\"sheet\",\"docPath\":\"\"" + more + "}");
        };
        const fs::path workFile = dir / "work" / "sheet.bitsmixer.bineye";
        r = work(",\"create\":true");
        const std::string worked = fileId(r);
        r = work(",\"own\":\"" + worked + "\"");
        check(ok(r) && ok(done("saveCommit", r)), "a working copy is replaced: " + r);
        r = work("");
        check(ok(r) && fileId(r) != worked && stagedIn(dir / "work") == 0,
              "and the new one opens: " + r);
        docFile("{\"op\":\"close\",\"file\":\"" + esc(worked) + "\"}");
        check(ok(docFile("{\"op\":\"workRemove\",\"doc\":\"sheet\",\"docPath\":\"\"}")) &&
                  !fs::exists(workFile),
              "it goes as any other");

#ifndef _WIN32
        // The file itself gets other bytes while the new one is written: Windows lets nobody
        write(file, "the document's");
        r = docFile("{\"op\":\"sameFile\",\"file\":\"" + esc(own) + "\",\"path\":\"" + esc(path) +
                    "\"}");
        const auto at = r.find("\"mark\":\"") + 8;
        const std::string was = r.substr(at, r.find('"', at) - at);
        r = anew(own);
        write(file, "another program's in place");
        const std::string inPlace = docFile("{\"op\":\"saveCommit\",\"file\":\"" + esc(fileId(r)) +
                                            "\",\"was\":\"" + was + "\"}");
        check(ok(r) && !ok(inPlace) && inPlace.find("file-changed") != std::string::npos &&
                  slurp(file) == "another program's in place" && leftBeside() == 0,
              "it is left alone: " + inPlace);
        write(file, "");
#endif

        // Another program puts its own file there while the new one is written
        r = anew(own);
        const fs::path aside = folder / "aside";
        fs::rename(file, aside);
        write(file, "another program's");
        const std::string late = done("saveCommit", r);
        check(ok(r) && cannot(late, "another program's"), "another file is left alone: " + late);
        fs::remove(file);
        r = anew(own);
        check(!ok(r) && r.find("cannot-replace") != std::string::npos && !fs::exists(file) &&
                  leftBeside() == 0,
              "a file that is gone isn't made again: " + r);
        fs::rename(aside, file);

        const fs::path otherName = folder / "other-name";
        std::error_code linkError;
        fs::create_hard_link(file, otherName, linkError);
        r = anew(own);
        check(!linkError && cannot(r, ""), "nor is one with another name replaced: " + r);
        fs::remove(otherName);

#ifdef _WIN32
        const auto hold = [&](DWORD share) {
            return CreateFileW(file.c_str(), GENERIC_READ, share, nullptr, OPEN_EXISTING, 0,
                               nullptr);
        };
        HANDLE other = hold(FILE_SHARE_READ | FILE_SHARE_WRITE);
        r = anew(own);
        check(other != INVALID_HANDLE_VALUE && cannot(r, ""),
              "nor one that another program holds: " + r);
        CloseHandle(other);
        r = anew(own);
        other = hold(FILE_SHARE_READ | FILE_SHARE_WRITE);
        const std::string held = done("saveCommit", r);
        check(ok(r) && other != INVALID_HANDLE_VALUE && cannot(held, ""),
              "also when it comes while the new one is written: " + held);
        CloseHandle(other);
        other = hold(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE);
        r = anew(own);
        check(other != INVALID_HANDLE_VALUE && ok(r) && ok(done("saveAbort", r)),
              "one that lets it be deleted does no harm: " + r);
        CloseHandle(other);
        run(L"attrib -h " + quoted);
        const std::wstring in = L"icacls \"" + folder.native() + L"\"";
        check(run(in + L" /deny *S-1-1-0:(WD)"), "the folder allows no new file");
        r = anew(own);
        check(cannot(r, ""), "nothing is made there: " + r);
        run(in + L" /remove:d *S-1-1-0");
#else
        if (::geteuid() != 0) {
            fs::permissions(folder, fs::perms::owner_read | fs::perms::owner_exec);
            r = anew(own);
            check(cannot(r, ""), "a folder that allows no new file: " + r);
            fs::permissions(folder, fs::perms::owner_all);
        }
#endif
        docFile("{\"op\":\"close\",\"file\":\"" + esc(own) + "\"}");

        // Killed at any moment, one of both is there whole
        const auto isWhole = [&] {
            const std::string now = slurp(file);
            return now.size() == 5000 && now.find_first_not_of(now[0]) == std::string::npos;
        };
        for (const std::string how : {"--swap", "--replace"}) {
            write(file, std::string(5000, '0'));
            int unharmed = 0, ran = 0;
            const int rounds = 60;
            for (int round = 0; round < rounds; ++round) {
                Killed writer(argv[0], how, file);
                std::this_thread::sleep_for(std::chrono::microseconds(40000 + round * 377 % 5000));
                ran += writer.kill();
                unharmed += isWhole();
            }
            check(ran == rounds && unharmed == rounds && slurp(file)[0] != '0',
                  how + ", killed " + std::to_string(ran) + " times, whole " +
                      std::to_string(unharmed));
        }
        AtomicFile::sweepAbandoned(file);
        check(leftBeside() == 0, "what the killed ones left goes with the next save");
    }

#ifdef BM_SAVE_TARGET_TEST_HOOKS
#ifdef _WIN32
    AtomicFile::setReplaceFileHook(filledDenied);
#else
    if (!root)
#endif
    {
        resetLimited();
        pauseMidway();
        r = saveLimited();
        auto saving = std::async(std::launch::async, [&] { return commitLimited(r); });
        const bool reached = isMidway();
        auto closing = std::async(std::launch::async, [&] { host.shutdown(); });
        check(reached &&
                  closing.wait_for(std::chrono::milliseconds(500)) == std::future_status::timeout &&
                  stagedIn(limited) == 1,
              "an app that closes midway waits, and the staging file stays");
        go.set_value();
        closing.get();
        check(ok(saving.get()) && slurp(limitedFile) == whole && clearStaging(),
              "until the file has all its new bytes");
    }
#endif

    // The secrets on this device that a document may use, by its id and its file
    using Ids = std::vector<std::string>;
    const auto mayUse = [&](const std::string& id, const std::string& path) {
        return host.deviceSecrets(id, path).value_or(Ids{"(unknown)"});
    };
    const auto ask = [&](const std::string& op, const std::string& more) {
        return docFile("{\"op\":\"" + op + "\",\"doc\":\"doc-1\",\"docPath\":\"" + esc(doc) +
                       "\"," + more + "}");
    };
    const std::string copyPath = u8s(dir / "copy.bitsmixer.bineye");
    check(!host.deviceSecrets("doc-1", copyPath) &&
              !host.allowDeviceSecret("doc-1", copyPath, "k1", true),
          "a file the user never chose is no document");
    check(!host.deviceSecrets("", doc) && host.deviceSecrets("doc-1", ""),
          "nor is one without an id; one not saved yet is");
    check(host.allowDeviceSecret("doc-1", doc, "k1", true) &&
              host.allowDeviceSecret("doc-1", doc, "k2", true) &&
              mayUse("doc-1", doc) == Ids{"k1", "k2"} && mayUse("doc-2", doc).empty(),
          "a document may use what it was allowed, another at its path nothing");
    r = ask("approvalsCopy", "\"to\":\"" + esc(copyPath) + "\"");
    check(!ok(r), "it takes them to no file but one the user saves it to: " + r);
    host.approvePath(copyPath);
    check(mayUse("doc-1", copyPath).empty(), "a copy of its file may use none");
    host.approveSavePath(copyPath);
    r = ask("approvalsCopy", "\"to\":\"" + esc(copyPath) + "\"");
    check(ok(r) && mayUse("doc-1", copyPath) == Ids{"k1", "k2"}, "Save As takes them along: " + r);
    host.setSecretIds([](const std::vector<std::string>& names) {
        return names == Ids{"A"} ? std::optional<Ids>(Ids{"k1"}) : std::nullopt;
    });
    r = ask("savePrune", "\"nodes\":[]");
    check(ok(r) && mayUse("doc-1", doc) == Ids{"k1", "k2"},
          "an open that names no secrets leaves them: " + r);
    r = ask("savePrune", "\"nodes\":[],\"secrets\":[\"B\"]");
    check(ok(r) && mayUse("doc-1", doc) == Ids{"k1", "k2"},
          "so does one while the secrets' file can't be read: " + r);
    r = ask("savePrune", "\"nodes\":[],\"secrets\":[\"A\"]");
    check(ok(r) && mayUse("doc-1", doc) == Ids{"k1"}, "the rest go with their names: " + r);
    host.shutdown();
    std::error_code ec;
    fs::remove_all(dir, ec);
    std::printf("%d of %d passed\n", checks - failures, checks);
    return failures ? 1 : 0;
}

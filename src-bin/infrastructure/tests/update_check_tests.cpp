// The update check without a window: how a copy was installed (InstallKind.h), an answer's version
// and the page's results (UpdateRequest.h). Built on request
// (`cmake --build <dir> --target update-check-tests`). With no arguments it prints each check and
// exits 0 when all pass. `update-check-tests <url> [version]` makes the one request, as BinEye of
// that version does, and prints the result and the time it took; `--cancel <ms>` after it ends the
// request early, as the quit does. `update-check-tests --kind` says how the running copy was
// installed.
#include "../InstallKind.h"
#include "../UpdateRequest.h"

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>
#include <thread>

namespace fs = std::filesystem;

static int failures = 0;

static void check(bool ok, const char* what) {
    if (!ok) ++failures;
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what);
}

static void installKinds() {
    using namespace InstallKind;
    const fs::path root = fs::temp_directory_path() / "bineye-update-check-tests";
    fs::remove_all(root);
    const auto file = [](const fs::path& path) {
        fs::create_directories(path.parent_path());
        std::ofstream(path) << "x";
        return path;
    };

    Facts windows;
    windows.system = System::Windows;
    windows.exe = file(root / "installed" / "bin" / "BinEye.exe");
    file(root / "installed" / "Uninstall.exe");
    check(classify(windows) == Kind::WindowsInstaller,
          "the installer's copy: its uninstaller is there");
    windows.packaged = true;
    check(classify(windows) == Kind::MicrosoftStore,
          "a package is the Store's, whatever is beside it");
    windows.packaged = false;
    windows.exe = file(root / "portable" / "BinEye.exe");
    check(classify(windows) == Kind::WindowsPortable, "an exe alone is the portable one");
    windows.exe = file(root / "installed" / "BinEye.exe");
    check(classify(windows) == Kind::WindowsPortable,
          "an exe beside another program's uninstaller is the portable one");
    windows.exe = file(root / "tools" / "bin" / "BinEye.exe");
    check(classify(windows) == Kind::WindowsPortable,
          "an exe in a bin folder alone is the portable one");

    Facts mac;
    mac.system = System::MacOS;
    check(classify(mac) == Kind::MacOS, "macOS");

    const std::string snap = (root / "snap" / "bineye" / "x1").string();
    const std::string otherSnap = (root / "snap" / "code" / "284").string();
    const std::string mount = (root / ".mount_BinEyeAbc").string();
    const std::string otherMount = (root / ".mount_Termin").string();
    Facts linux;
    linux.system = System::Linux;
    linux.exe = file(fs::path(snap) / "usr" / "bin" / "bineye");
    linux.snap = snap;
    check(classify(linux) == Kind::Snap, "the snap");
    linux.snap.clear();
    check(classify(linux) == Kind::Unknown,
          "the snap's file run without its environment: not known");
    linux.snap = otherSnap;
    fs::create_directories(otherSnap);
    check(classify(linux) == Kind::Unknown, "another snap's environment doesn't count");

    linux.exe = file(fs::path(mount) / "usr" / "bin" / "bineye");
    linux.snap.clear();
    linux.appImage = "/home/me/BinEye.AppImage";
    linux.appDir = mount;
    check(classify(linux) == Kind::AppImage, "the AppImage");
    linux.appDir = mount + "/";
    check(classify(linux) == Kind::AppImage, "APPDIR with a slash at its end");
    linux.snap = otherSnap;
    check(classify(linux) == Kind::AppImage, "the AppImage started from a snap's terminal");
    linux.snap.clear();

    linux.exe = file(root / "opt" / "bineye");
    check(classify(linux) == Kind::Unknown, "a binary that inherited an AppImage's environment");
    linux.appDir = otherMount;
    fs::create_directories(otherMount);
    linux.exe = file(fs::path(otherMount + "ator") / "bineye");
    check(classify(linux) == Kind::Unknown, "a folder whose name only starts like APPDIR");
    linux.appDir = "/";
    check(classify(linux) == Kind::Unknown, "the whole disk is no AppImage");
    linux.appDir = "relative";
    check(classify(linux) == Kind::Unknown, "a relative APPDIR");
    linux.appDir.clear();
    linux.appImage.clear();
    check(classify(linux) == Kind::Unknown, "a plain Linux binary: not known");

    const std::string info =
        "[Application]\nname=io.lytrax.bineye\nruntime=runtime/a/x86_64/51\n"
        "\n[Instance]\ninstance-id=1\n\n[Context]\nname=another\n";
    Facts flatpak;
    flatpak.system = System::Linux;
    flatpak.flatpakApp = root / "app";
    flatpak.exe = file(root / "app" / "bin" / "bineye");
    check(classify(flatpak) == Kind::Unknown, "a folder named app outside a sandbox");
    flatpak.flatpakInfo = info;
    check(classify(flatpak) == Kind::Flatpak, "the Flatpak");
    flatpak.snap = otherSnap;
    flatpak.appImage = "/home/me/BinEye.AppImage";
    flatpak.appDir = otherMount;
    check(classify(flatpak) == Kind::Flatpak, "the Flatpak, with another program's environment");
    flatpak.exe = linux.exe;
    check(classify(flatpak) == Kind::Unknown, "a binary in another Flatpak's terminal");
    check(flatpakId(info) == "io.lytrax.bineye", "the app's id");
    check(flatpakId("[Runtime]\nname=org.gnome.Platform\n").empty(), "a runtime is no app");
    check(flatpakId("").empty(), "an empty file has no id");

    check(checksForUpdates(Kind::WindowsInstaller) && checksForUpdates(Kind::WindowsPortable) &&
              checksForUpdates(Kind::MacOS) && checksForUpdates(Kind::AppImage) &&
              !checksForUpdates(Kind::MicrosoftStore) && !checksForUpdates(Kind::Snap) &&
              !checksForUpdates(Kind::Flatpak) && !checksForUpdates(Kind::Unknown),
          "only the copies without another updater check");
    check(name(Kind::Unknown) == nullptr, "a copy that isn't known has no name");
    fs::remove_all(root);
}

static void versions() {
    using UpdateRequest::versionIn;
    check(versionIn("{\"version\":\"4.3.0\"}") == "4.3.0", "a version");
    check(versionIn("{\n  \"version\": \"10.20.30\",\n  \"date\": \"2026-11-12\",\n"
                    "  \"files\": {\"a\": {\"url\": \"https://example.com\"}}\n}\n") == "10.20.30",
          "latest.json's own shape, with a line end after it");
    check(versionIn("{\"version\":\"65535.0.0\"}") == "65535.0.0", "the largest part");
    for (const char* body : {"",
                             "  \n",
                             "<html>hello</html>",
                             "{\"version\":\"4.3.0\"",
                             "{\"version\":\"4.3.0\"} more",
                             "[\"4.3.0\"]",
                             "\"4.3.0\"",
                             "null",
                             "{}",
                             "{\"version\":4.3}",
                             "{\"version\":null}",
                             "{\"version\":\"\"}",
                             "{\"version\":\"4.3\"}",
                             "{\"version\":\"4.3.0.1\"}",
                             "{\"version\":\"4.3.0-rc.1\"}",
                             "{\"version\":\"4.3.x\"}",
                             "{\"version\":\"v4.3.0\"}",
                             "{\"version\":\" 4.3.0\"}",
                             "{\"version\":\"4.3.0\\n\"}",
                             "{\"version\":\"4.3.0\\u0000\"}",
                             "{\"version\":\"04.3.0\"}",
                             "{\"version\":\"4.3.65536\"}",
                             "{\"version\":\"4.3.99999999999\"}",
                             "{\"version\":\"4..0\"}",
                             "{\"version\":\"4.3.-1\"}",
                             "{'version':'4.3.0'}"}) {
        check(versionIn(body).empty(), ("no version in: " + std::string(body)).c_str());
    }
}

static void results() {
    using namespace UpdateRequest;
    Answer answer;
    check(resultJson(answer) == "{\"success\":false,\"error\":\"offline\"}",
          "nothing reached: offline");
    answer.sent = true;
    check(resultJson(answer) == "{\"success\":false,\"error\":\"invalid\"}",
          "broken off after the request went out: invalid, never offline");
    answer.end = Answer::End::TimedOut;
    check(resultJson(answer) == "{\"success\":false,\"error\":\"timeout\"}",
          "no answer in time: timeout");
    answer.sent = false;
    check(resultJson(answer) == "{\"success\":false,\"error\":\"offline\"}",
          "no connection in time: offline");
    answer.sent = true;
    answer.end = Answer::End::TooLong;
    check(resultJson(answer) == "{\"success\":false,\"error\":\"invalid\"}", "too long: invalid");
    answer.end = Answer::End::Answered;
    answer.status = 302;
    check(resultJson(answer) == "{\"success\":false,\"error\":\"http\",\"status\":302}",
          "a redirect: http");
    answer.status = 200;
    answer.body = "{\"version\":\"4.4.0\"}";
    check(resultJson(answer) == "{\"success\":true,\"version\":\"4.4.0\"}", "an answer");
}

static void addresses() {
    using namespace UpdateRequest;
    Address a;
    check(parseAddress("http://localhost:8080/a/b?c=1", a) && !a.secure && a.host == "localhost" &&
              a.port == 8080 && a.path == "/a/b?c=1" && a.url() == "http://localhost:8080/a/b?c=1",
          "an address with a port");
    check(parseAddress("https://example.com", a) && a.secure && a.port == 443 &&
              a.url() == "https://example.com/",
          "an address without a path");
    check(!parseAddress("file:///etc/passwd", a) && !parseAddress("https://", a) &&
              !parseAddress("http://host:0/", a),
          "what isn't one");
    check(address().url() == "https://bineye.lytrax.io/downloads/latest.json" ||
              std::getenv("BINEYE_UPDATE_URL"),
          "the one address");
}

int main(int argc, char* argv[]) {
    if (argc > 1 && !std::strcmp(argv[1], "--kind")) {
        const char* kind = InstallKind::name(InstallKind::detect());
        std::printf("%s\n", kind ? kind : "none");
        return 0;
    }
    if (argc > 1) {
        UpdateRequest::Address address;
        if (!UpdateRequest::parseAddress(argv[1], address)) return 2;
        const std::string version = argc > 2 ? argv[2] : "0.0.0";
        const int cancelAfter =
            argc > 4 && !std::strcmp(argv[3], "--cancel") ? std::atoi(argv[4]) : 0;
        UpdateRequest::Cancellation cancellation;
        std::thread quit;
        if (cancelAfter) {
            quit = std::thread([&] {
                std::this_thread::sleep_for(std::chrono::milliseconds(cancelAfter));
                cancellation.cancel();
            });
        }
        const auto start = std::chrono::steady_clock::now();
        const auto answer = UpdateRequest::fetch(address, "BinEye/" + version, cancellation);
        const std::chrono::duration<double> took = std::chrono::steady_clock::now() - start;
        if (quit.joinable()) quit.join();
        std::printf("%s%s  %.2f s\n", UpdateRequest::resultJson(answer).c_str(),
                    answer.end == UpdateRequest::Answer::End::Cancelled ? " (cancelled)" : "",
                    took.count());
        return 0;
    }
    installKinds();
    versions();
    results();
    addresses();
    std::printf("\n%s\n", failures ? "FAILED" : "All pass");
    return failures ? 1 : 0;
}

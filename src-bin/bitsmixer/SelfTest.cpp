// BitsMixer's self-test driver (SelfTest.h): the host's side. The script itself is the page's
// (src-shared/typescript/tools/bitsmixer/selftest/), so it measures what a page sees.
#include "SelfTest.h"

// httplib.h (through Server.h) before webview.h: on Linux, webview pulls in gtk/X11 headers that
// define macros (Success, None) which break httplib.h if it's parsed after them (bineye.cpp)
#include "infrastructure/Server.h"

#include "Bindings.h"
#include "EngineHost.h"
#include "Process.h"

#include <cmrc/cmrc.hpp>
#include <json-c/json.h>
#include <webview.h>

#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>

#ifdef _WIN32
#include <share.h>
#include <windows.h>
// After windows.h
#include <tlhelp32.h>
#elif defined(__APPLE__)
#import <AppKit/AppKit.h>
#elif defined(__linux__)
#include <gtk/gtk.h>
#endif

CMRC_DECLARE(bmselftest);

namespace BmSelfTest {

namespace fs = std::filesystem;
using Clock = std::chrono::steady_clock;

namespace {

// The generated input: Base64 text of the bytes b(i) below, 2 GiB of it (1.5 GiB decoded, a
// multiple of AES's 16-byte block). The page computes the same bytes to check windows.
constexpr uint64_t kInputSize = 2ull << 30;

inline uint8_t patternByte(uint32_t i) {
    return static_cast<uint8_t>(((i * 2654435761u) >> 24) ^ (i >> 13));
}

const char kB64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// Writes [from, to) of the text (both multiples of 4) at its offset
bool writeRange(const fs::path& file, uint64_t from, uint64_t to) {
    std::FILE* f = nullptr;
#ifdef _WIN32
    // _wfopen_s opens without sharing, and every thread writes its own range of the same file
    f = _wfsopen(file.c_str(), L"r+b", _SH_DENYNO);
    if (!f) return false;
    if (_fseeki64(f, static_cast<long long>(from), SEEK_SET) != 0) {
        std::fclose(f);
        return false;
    }
#else
    f = std::fopen(file.c_str(), "r+b");
    if (!f) return false;
    if (fseeko(f, static_cast<off_t>(from), SEEK_SET) != 0) {
        std::fclose(f);
        return false;
    }
#endif
    std::vector<char> buf(4u << 20);
    bool ok = true;
    for (uint64_t pos = from; pos < to && ok;) {
        size_t n = static_cast<size_t>((std::min<uint64_t>)(buf.size(), to - pos));
        for (size_t k = 0; k < n; k += 4) {
            uint32_t g = static_cast<uint32_t>((pos + k) / 4) * 3u;
            uint32_t v = static_cast<uint32_t>(patternByte(g)) << 16 |
                         static_cast<uint32_t>(patternByte(g + 1)) << 8 | patternByte(g + 2);
            buf[k] = kB64[(v >> 18) & 63];
            buf[k + 1] = kB64[(v >> 12) & 63];
            buf[k + 2] = kB64[(v >> 6) & 63];
            buf[k + 3] = kB64[v & 63];
        }
        ok = std::fwrite(buf.data(), 1, n, f) == n;
        pos += n;
    }
    ok = std::fclose(f) == 0 && ok;
    return ok;
}

bool generateInput(const fs::path& file, double& ms) {
    auto t0 = Clock::now();
    {
        std::ofstream o(file, std::ios::binary | std::ios::trunc);
        if (!o) return false;
        o.seekp(static_cast<std::streamoff>(kInputSize - 1));
        o.put('\0');
        if (!o) return false;
    }
    unsigned threads = (std::max)(1u, (std::min)(8u, std::thread::hardware_concurrency()));
    uint64_t part = (kInputSize / threads) & ~uint64_t(4 * 1024 * 1024 - 1);
    std::vector<std::thread> ts;
    std::atomic<bool> ok{true};
    for (unsigned t = 0; t < threads; ++t) {
        uint64_t from = part * t, to = t + 1 == threads ? kInputSize : part * (t + 1);
        ts.emplace_back([&, from, to] {
            if (!writeRange(file, from, to)) ok = false;
        });
    }
    for (auto& t : ts) t.join();
    ms = std::chrono::duration<double, std::milli>(Clock::now() - t0).count();
    return ok;
}

bool removeAll(const fs::path& p) {
    // WebView2's processes can hold files a moment after the window is gone
    for (int k = 0; k < 50; ++k) {
        std::error_code ec;
        fs::remove_all(p, ec);
        if (!fs::exists(p, ec)) return true;
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    return false;
}

std::string jsonString(const std::string& s) {
    json_object* o = json_object_new_string(s.c_str());
    std::string out = json_object_to_json_string_ext(o, JSON_C_TO_STRING_PLAIN);
    json_object_put(o);
    return out;
}

std::string field(const std::string& json, const char* name) {
    json_object* o = json_tokener_parse(json.c_str());
    std::string out;
    json_object* v = nullptr;
    if (o && json_object_object_get_ex(o, name, &v) && v) {
        out = json_object_to_json_string_ext(v, JSON_C_TO_STRING_PLAIN);
    }
    if (o) json_object_put(o);
    return out;
}

void hideWindow(webview::webview& w) {
    auto win = w.window();
    if (!win.ok()) return;
#ifdef _WIN32
    // Off screen, no taskbar button, never activated; the browser flags keep its frames running
    HWND hwnd = static_cast<HWND>(win.value());
    SetWindowLongPtrW(hwnd, GWL_EXSTYLE,
                      GetWindowLongPtrW(hwnd, GWL_EXSTYLE) | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE);
    SetWindowPos(hwnd, nullptr, -32000, -32000, 800, 600,
                 SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
#elif defined(__APPLE__)
    // Nearly transparent and click-through: at alpha 0 macOS counts the window as occluded and
    // WebKit stops its frames; at 0.02 it draws them and nobody sees it
    NSWindow* nw = (__bridge NSWindow*)win.value();
    [nw setAlphaValue:0.02];
    [nw setIgnoresMouseEvents:YES];
    // Above the other windows: a covered window counts as occluded, and WebKit then throttles its
    // page and in the end suspends its process (the frames stop, then the timers)
    [nw setLevel:NSFloatingWindowLevel];
    [nw setFrame:NSMakeRect(0, 0, 400, 300) display:YES];
    [nw orderFrontRegardless];
    // A background app's timers and its web content are throttled by App Nap, and the script's
    // timings would be App Nap's: the self-test says it's latency-critical work while it runs
    static id activity = [[[NSProcessInfo processInfo]
        beginActivityWithOptions:NSActivityUserInitiated | NSActivityLatencyCritical
                          reason:@"BinEye self-test"] retain];
    (void)activity;
#elif defined(__linux__)
    GtkWidget* gw = static_cast<GtkWidget*>(win.value());
    gtk_window_set_skip_taskbar_hint(GTK_WINDOW(gw), TRUE);
    gtk_window_set_skip_pager_hint(GTK_WINDOW(gw), TRUE);
    gtk_window_set_keep_above(GTK_WINDOW(gw), TRUE); // never covered, so never throttled
    // As on macOS: nearly transparent, not fully, so the compositor keeps sending frames
    gtk_widget_set_opacity(gw, 0.02);
#endif
}

// What the window is to the OS while the frames are measured (task 108 fix 1): whether it's
// visible, occluded, on screen
std::string windowState(webview::webview& w) {
    auto win = w.window();
    if (!win.ok()) return "{}";
#ifdef _WIN32
    HWND hwnd = static_cast<HWND>(win.value());
    RECT r{};
    GetWindowRect(hwnd, &r);
    return "{\"visible\":" + std::string(IsWindowVisible(hwnd) ? "true" : "false") +
           ",\"iconic\":" + (IsIconic(hwnd) ? "true" : "false") +
           ",\"left\":" + std::to_string(r.left) + ",\"top\":" + std::to_string(r.top) + "}";
#elif defined(__APPLE__)
    NSWindow* nw = (__bridge NSWindow*)win.value();
    bool occlusionVisible = (nw.occlusionState & NSWindowOcclusionStateVisible) != 0;
    return "{\"occlusionVisible\":" + std::string(occlusionVisible ? "true" : "false") +
           ",\"visible\":" + (nw.isVisible ? "true" : "false") +
           ",\"onActiveSpace\":" + (nw.isOnActiveSpace ? "true" : "false") +
           ",\"onScreen\":" + (nw.screen ? "true" : "false") +
           ",\"alpha\":" + std::to_string(nw.alphaValue) +
           ",\"level\":" + std::to_string(static_cast<long>(nw.level)) +
           ",\"appActive\":" + (NSApp.isActive ? "true" : "false") +
           ",\"appHidden\":" + (NSApp.isHidden ? "true" : "false") + "}";
#elif defined(__linux__)
    GtkWidget* gw = static_cast<GtkWidget*>(win.value());
    GdkWindow* gdk = gtk_widget_get_window(gw);
    GdkWindowState st = gdk ? gdk_window_get_state(gdk) : GdkWindowState(0);
    return "{\"visible\":" + std::string(gtk_widget_get_visible(gw) ? "true" : "false") +
           ",\"mapped\":" + (gtk_widget_get_mapped(gw) ? "true" : "false") +
           ",\"withdrawn\":" + ((st & GDK_WINDOW_STATE_WITHDRAWN) ? "true" : "false") +
           ",\"iconified\":" + ((st & GDK_WINDOW_STATE_ICONIFIED) ? "true" : "false") +
           ",\"opacity\":" + std::to_string(gtk_widget_get_opacity(gw)) + "}";
#else
    return "{}";
#endif
}

#ifdef _WIN32
// The WebView2 browser this process started: its profile is in the scratch folder, and its files
// stay locked while it runs. Only our own children, started after us, named msedgewebview2.exe.
void killWebViewChildren() {
    FILETIME selfCreated{}, x1{}, x2{}, x3{};
    GetProcessTimes(GetCurrentProcess(), &selfCreated, &x1, &x2, &x3);
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return;
    PROCESSENTRY32W e{};
    e.dwSize = sizeof(e);
    const DWORD self = GetCurrentProcessId();
    for (BOOL more = Process32FirstW(snap, &e); more; more = Process32NextW(snap, &e)) {
        if (e.th32ParentProcessID != self || _wcsicmp(e.szExeFile, L"msedgewebview2.exe") != 0)
            continue;
        HANDLE h = OpenProcess(PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE,
                               e.th32ProcessID);
        if (!h) continue;
        FILETIME created{};
        if (GetProcessTimes(h, &created, &x1, &x2, &x3) &&
            CompareFileTime(&created, &selfCreated) >= 0) {
            TerminateProcess(h, 1);
            WaitForSingleObject(h, 5000);
        }
        CloseHandle(h);
    }
    CloseHandle(snap);
}
#endif

// out.json: what the page gave, and whether the scratch folder went. Returns that.
bool writeResults(const fs::path& out, const fs::path& scratch, bool completed, bool passed,
                  bool generated, double generateMs, double totalS, const std::string& page,
                  const char* forced) {
    std::string json = "{\"completed\":" + std::string(completed ? "true" : "false") +
                       ",\"passed\":" + std::string(passed ? "true" : "false") +
                       ",\"inputGenerated\":" + std::string(generated ? "true" : "false") +
                       ",\"generateMs\":" + std::to_string(generateMs) +
                       ",\"totalS\":" + std::to_string(totalS) +
                       ",\"page\":" + (page.empty() ? std::string("null") : page);
    if (forced) json += ",\"forced\":" + jsonString(forced);
    std::ofstream o(out, std::ios::binary | std::ios::trunc);
    o << json << ",\"scratchRemoved\":";
    o.flush();
    bool removed = removeAll(scratch);
    o << (removed ? "true" : "false") << "}\n";
    return removed;
}

// A test-only stall (task 108 fix 1, to prove the deadline): BINEYE_BM_SELFTEST_STALL=frames, the
// page's frame step never ends; =main, the host's main thread blocks for good once the page has
// saved its partial results (as the macOS deadlock did)
std::string stallMode() {
    const char* v = std::getenv("BINEYE_BM_SELFTEST_STALL");
    return v ? v : "";
}

} // namespace

bool requested(int argc, char** argv, std::string& outPath) {
    for (int i = 1; i < argc; ++i) {
        if (std::string(argv[i]) == "--bm-selftest") {
            outPath = i + 1 < argc ? argv[i + 1] : "bm-selftest.json";
            return true;
        }
    }
    return false;
}

int run(const std::string& outPath) {
    const auto t0 = Clock::now();
    const fs::path out = fs::u8path(outPath);
    std::error_code ec;
    const fs::path scratch =
        fs::temp_directory_path(ec) /
        ("bineye-bm-selftest-" + std::to_string(bineye::bitsmixer::host::selfPid()));
    fs::create_directories(scratch / "spill", ec);
    const fs::path input = scratch / "input.b64";

    // Timed: the deadline's own end never waits for a thread that is stuck holding it
    std::timed_mutex resultMu;
    std::string results;               // the page's results, when it said done
    std::string partial;               // the page's results so far
    std::atomic<int64_t> partialAt{0}; // when they came (steady clock ticks)
    const std::string stall = stallMode();

#ifdef _WIN32
    // The WebView2 profile goes in the scratch folder, never %APPDATA% (README rule 9); frames
    // and timers keep running in the hidden window
    SetEnvironmentVariableW(L"WEBVIEW2_USER_DATA_FOLDER", (scratch / "wv2").wstring().c_str());
    SetEnvironmentVariableW(L"WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                            L"--disable-features=CalculateNativeWinOcclusion "
                            L"--disable-backgrounding-occluded-windows "
                            L"--disable-renderer-backgrounding "
                            L"--disable-background-timer-throttling");
#endif

    double generateMs = 0;
    bool generated = generateInput(input, generateMs);

    bineye::bitsmixer::host::HostConfig cfg;
    cfg.budget = 512ull << 20; // small, so the limit breach takes little memory
    cfg.spillRoot = (scratch / "spill").u8string();
    cfg.spillLimit = 8ull << 30;
    cfg.test = true;
    // For measuring the OS limit's headroom (task 108): BINEYE_BM_OS_EXTRA_MB
    if (const char* extra = std::getenv("BINEYE_BM_OS_EXTRA_MB")) {
        cfg.osLimitExtra = static_cast<uint64_t>(std::atoll(extra)) << 20;
    }
    auto& host = bineye::bitsmixer::host::EngineHost::instance();
    host.configure(cfg);
    if (generated) host.approvePath(input.u8string());

    // The page, from the app's own server (the same origin the app's page has in a release build)
    auto pageFs = cmrc::bmselftest::get_filesystem();
    Server::initialize([pageFs](httplib::Server& svr) {
        svr.Get(R"(/__bineye/bm-selftest/(.*))",
                [pageFs](const httplib::Request& req, httplib::Response& res) {
                    std::string path = req.matches[1];
                    try {
                        cmrc::file f = pageFs.open(path);
                        std::string ext = fs::path(path).extension().string();
                        res.set_content(std::string(f.begin(), f.end()),
                                        ext == ".html" ? "text/html" : "application/javascript");
                    } catch (const std::exception&) {
                        res.status = 404;
                    }
                });
    });
    if (!Server::start()) {
        std::fprintf(stderr, "bm-selftest: the server could not start\n");
        removeAll(scratch);
        return 2;
    }
    const std::string origin = "http://localhost:" + std::to_string(Server::serverPort);
    BitsMixerBindings::Options opts;
    opts.appOrigin = origin;
    opts.serverOrigin = origin;
    opts.selfTest = true;
    BitsMixerBindings::prepareScheme(opts);

    auto view = std::make_unique<webview::webview>(false, nullptr);
    webview::webview& w = *view;
    w.set_title("BinEye self-test");
    hideWindow(w);
    BitsMixerBindings::registerBindings(w, opts);
    webview::webview* wp = &w;
    std::atomic<bool> finished{false};
    const std::string inputPath = input.u8string();

    BitsMixerBindings::setTestHandler([&, wp](
                                          const std::string& op, const std::string& args,
                                          std::function<void(int, const std::string&)> resolve) {
        auto& h = bineye::bitsmixer::host::EngineHost::instance();
        if (op == "file") {
            resolve(0, "{\"ok\":" + std::string(generated ? "true" : "false") + ",\"path\":" +
                           jsonString(inputPath) + ",\"size\":" + std::to_string(kInputSize) +
                           ",\"generateMs\":" + std::to_string(generateMs) + "}");
        } else if (op == "kill") {
            auto t = Clock::now();
            bool killed = h.kill();
            double ms = std::chrono::duration<double, std::milli>(Clock::now() - t).count();
            resolve(0, "{\"ok\":" + std::string(killed ? "true" : "false") +
                           ",\"ms\":" + std::to_string(ms) + "}");
        } else if (op == "test") {
            h.sendTest(field(args, "frame"), [resolve](const std::string& r) { resolve(0, r); });
        } else if (op == "raw") {
            h.sendRaw(field(args, "frames"), [resolve](const std::string& r) { resolve(0, r); });
        } else if (op == "mismatch") {
            h.protocolMismatchProbe([resolve](const std::string& r) { resolve(0, r); });
        } else if (op == "info") {
            resolve(0, h.info());
        } else if (op == "window") {
            resolve(0, windowState(*wp));
        } else if (op == "log") {
            std::fprintf(stderr, "bm-selftest: %s\n", field(args, "line").c_str());
            std::fflush(stderr);
            resolve(0, "{\"ok\":true}");
        } else if (op == "partial") {
            // What the page has so far: written if it never says done (the deadline)
            {
                std::lock_guard<std::timed_mutex> l(resultMu);
                partial = field(args, "results");
            }
            partialAt = std::chrono::steady_clock::now().time_since_epoch().count();
            resolve(0, "{\"ok\":true}");
            if (stall == "main") {
                std::fprintf(stderr,
                             "bm-selftest: stall: the main thread blocks for good "
                             "(BINEYE_BM_SELFTEST_STALL=main)\n");
                for (;;) std::this_thread::sleep_for(std::chrono::hours(1));
            }
        } else if (op == "done") {
            {
                std::lock_guard<std::timed_mutex> l(resultMu);
                results = field(args, "results");
            }
            finished = true;
            resolve(0, "{\"ok\":true}");
            wp->dispatch([wp] { wp->terminate(); });
        } else {
            resolve(1, "{\"error\":\"unknown op\"}");
        }
    });

    // A deadline: a script that stops is a failure, never a hang (README, "Test machines")
    // 15 minutes in all, and 2 minutes once the page has saved all but the frame gaps (a locked
    // screen draws no frames, and the page's timers stop with them). The main thread then ends
    // the run; if it hasn't written the results 30 s later (it's stuck: task 108 fix 1, the macOS
    // route's deadlock), this thread ends the run itself, without it: the engine, the WebView2
    // browser (Windows), the results, the folder, and exit code 2.
    std::atomic<bool> claimed{false}; // the results are being written, by one thread only
    std::atomic<bool> done{false};    // the main thread wrote them
    auto& h = host;
    std::thread deadline([&, wp] {
        using SC = std::chrono::steady_clock;
        // By the clock, not by counting sleeps: a sleep can last much longer than asked (macOS
        // coalesces timers)
        const auto end = SC::now() + std::chrono::seconds(900);
        const char* why = nullptr;
        while (!finished) {
            std::this_thread::sleep_for(std::chrono::milliseconds(1000));
            if (SC::now() >= end) {
                why = "the 15-minute deadline";
                break;
            }
            if (partialAt.load() && SC::now().time_since_epoch().count() - partialAt.load() >
                                        SC::duration(std::chrono::seconds(120)).count()) {
                why = "no end 2 minutes after the partial results";
                break;
            }
        }
        if (why) {
            std::fprintf(stderr, "bm-selftest: %s\n", why);
            wp->dispatch([wp] { wp->terminate(); });
        }
        const auto grace = SC::now() + std::chrono::seconds(30);
        while (!done && SC::now() < grace)
            std::this_thread::sleep_for(std::chrono::milliseconds(200));
        if (done || claimed.exchange(true)) return;
        std::fprintf(stderr,
                     "bm-selftest: the main thread did not end the run in 30 s: the "
                     "deadline ends it\n");
        std::fflush(stderr);
        h.abandon();
#ifdef _WIN32
        killWebViewChildren();
#endif
        std::string page;
        bool completed = false;
        if (resultMu.try_lock_for(std::chrono::seconds(2))) {
            completed = !results.empty() && results != "null";
            page = completed ? results : partial;
            resultMu.unlock();
        } else {
            std::fprintf(stderr, "bm-selftest: the results are locked: written without them\n");
        }
        bool passed = completed && field(page, "passed") == "true";
        double totalS = std::chrono::duration<double>(Clock::now() - t0).count();
        bool removed = writeResults(out, scratch, completed, passed, generated, generateMs, totalS,
                                    page, "the main thread did not end the run");
        std::fprintf(stderr, "bm-selftest: ended by the deadline, %.1f s, folder %s -> %s\n",
                     totalS, removed ? "removed" : "NOT removed", outPath.c_str());
        std::fflush(stderr);
        std::fflush(stdout);
        // No destructor runs: the main thread and the webview are stuck. On Windows not even the
        // DLLs' detach (ExitProcess runs it, and a DLL waiting there would hang the exit too)
#ifdef _WIN32
        TerminateProcess(GetCurrentProcess(), 2);
#endif
        std::_Exit(2);
    });

    if (generated) {
        w.navigate(origin + "/__bineye/bm-selftest/selftest/index.html" +
                   (stall.empty() ? std::string() : "?stall=" + stall));
    } else {
        w.dispatch([wp] { wp->terminate(); });
    }
    w.run();
    finished = true;

    std::fprintf(stderr, "bm-selftest: cleanup: the engine\n");
    BitsMixerBindings::detach();
    host.shutdown();
    std::fprintf(stderr, "bm-selftest: cleanup: the server\n");
    Server::stop();
    std::fprintf(stderr, "bm-selftest: cleanup: the window\n");
    // The window and its webview processes go before the folder that holds their profile
    view.reset();
    double totalS = std::chrono::duration<double>(Clock::now() - t0).count();

    std::fprintf(stderr, "bm-selftest: cleanup: the results\n");
    // The deadline's thread may be ending the run already (it then exits the process)
    if (claimed.exchange(true)) {
        for (;;) std::this_thread::sleep_for(std::chrono::hours(1));
    }
    std::string page;
    {
        std::lock_guard<std::timed_mutex> l(resultMu);
        page = results;
    }
    bool completed = !page.empty() && page != "null";
    if (!completed) {
        std::lock_guard<std::timed_mutex> l(resultMu);
        page = partial;
    }
    bool passed = completed && field(page, "passed") == "true";
    writeResults(out, scratch, completed, passed, generated, generateMs, totalS, page, nullptr);
    done = true;
    deadline.join();
    std::fprintf(stderr, "bm-selftest: %s, %s, %.1f s -> %s\n",
                 completed ? "completed" : "did not complete", passed ? "passed" : "FAILED", totalS,
                 outPath.c_str());
    return !completed ? 2 : passed ? 0 : 1;
}

} // namespace BmSelfTest

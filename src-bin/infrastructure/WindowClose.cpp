#include "WindowClose.h"
#include "Console.h"

#ifdef _WIN32
#include <windows.h>
#endif

namespace WindowClose {

#ifdef _WIN32

enum class State { Open, Waiting, Ready };

static webview::webview* view = nullptr;
static HWND window = nullptr;
static WNDPROC originalProc = nullptr;
static State state = State::Open;
static constexpr UINT_PTR TIMER_ID = 0xB1E;

// Asks the page to flush, then calls `readyToClose`. A page without `beforeClose` (still loading,
// or not the app) answers at once; a page that doesn't answer is left to the timeout.
static const char* BEFORE_CLOSE_JS = R"(
    (function () {
        if (typeof window.readyToClose !== 'function') return;
        var done = function () { window.readyToClose(); };
        try {
            var beforeClose = window.bineye && window.bineye.beforeClose;
            var pending = beforeClose ? beforeClose() : null;
            if (pending && typeof pending.then === 'function') {
                pending.then(done, done);
            } else {
                done();
            }
        } catch (error) {
            done();
        }
    })();
)";

static void closeNow() {
    KillTimer(window, TIMER_ID);
    state = State::Ready;
    PostMessageW(window, WM_CLOSE, 0, 0);
}

static LRESULT CALLBACK windowProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == WM_CLOSE && state != State::Ready) {
        if (state == State::Open) {
            state = State::Waiting;
            SetTimer(hwnd, TIMER_ID, CLOSE_TIMEOUT_MS, nullptr);
            view->eval(BEFORE_CLOSE_JS);
        }
        // Waiting: a second close request waits for the same answer
        return 0;
    }

    if (msg == WM_TIMER && wp == TIMER_ID) {
        fmtprint("[Window] The page didn't answer the close request in time; closing\n");
        closeNow();
        return 0;
    }

    return CallWindowProcW(originalProc, hwnd, msg, wp, lp);
}

void install(webview::webview& w) {
    auto handle = w.window();
    if (!handle.ok() || !handle.value()) {
        return;
    }

    view = &w;
    window = static_cast<HWND>(handle.value());
    originalProc = reinterpret_cast<WNDPROC>(
        SetWindowLongPtrW(window, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(windowProc)));

    // Called by the page when its writes are done. Posted, so the window isn't destroyed inside
    // the webview's message handler.
    w.bind("readyToClose", [](const std::string&) -> std::string {
        if (state == State::Waiting) {
            closeNow();
        }
        return "null";
    });
}

#else

void install(webview::webview&) {}

#endif

} // namespace WindowClose

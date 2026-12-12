#include "WindowClose.h"
#include "../utils/BindingGuard.h"
#include "Console.h"
#include "WindowGeometry.h"

#include <chrono>

#ifdef _WIN32
#include <windows.h>
#elif defined(__APPLE__)
// Objective-C++ on macOS (CMakeLists.txt): the runtime additions below follow system/MacOpenDocuments.h
#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <dispatch/dispatch.h>
#elif defined(__linux__)
#include <gtk/gtk.h>
#endif

#if defined(_WIN32) || defined(__APPLE__) || defined(__linux__)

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

static webview::webview* view = nullptr;

#endif

namespace WindowClose {

#ifdef _WIN32

enum class State { Open, Waiting, Ready };

static HWND window = nullptr;
static WNDPROC originalProc = nullptr;
static State state = State::Open;
static constexpr UINT_PTR TIMER_ID = 0xB1E;

static void closeNow() {
    KillTimer(window, TIMER_ID);
    state = State::Ready;
    WindowGeometry::quitting();
    PostMessageW(window, WM_CLOSE, 0, 0);
}

static LRESULT CALLBACK windowProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == WM_CLOSE && state != State::Ready) {
        if (state == State::Open) {
            state = State::Waiting;
            WindowGeometry::mainCloseAsked();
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
    BindingGuard::bindGuarded(w, "readyToClose", [](const std::string&) -> std::string {
        if (state == State::Waiting) {
            closeNow();
        }
        return "null";
    });
}

#elif defined(__APPLE__)

// The close button is AppKit's `windowShouldClose:` on the window delegate and ⌘Q (and every
// other terminate:) is `applicationShouldTerminate:` on the application delegate. The webview's
// delegates implement neither, so AppKit closed at once; both are added to the delegate classes
// at runtime, only where missing - the pattern of system/MacOpenDocuments.h, no changes in the
// webview fork. Both delegates exist here: the webview constructor sets the application delegate
// and creates the window with its delegate.

enum class State { Open, Waiting, Ready };

static NSWindow* window = nil;
static State state = State::Open;
// What the waiting request was asked for: the window to close, or the app to quit
static bool waitingToQuit = false;
static std::chrono::steady_clock::time_point requestedAt;

// The page answered (or the timeout fired): go on and close. Ready first, so the window's close
// passes `windowShouldClose:` and a `terminate:` after it passes `applicationShouldTerminate:`.
// Deferred to the next loop pass, so the window isn't closed inside the webview's message handler
// (the Windows version posts, for the same reason).
static void closeNow() {
    if (state != State::Waiting) {
        return;
    }
    state = State::Ready;
    WindowGeometry::quitting();
    const unsigned long elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
                                      std::chrono::steady_clock::now() - requestedAt)
                                      .count();
    fmtprint("[Window] The page answered the close request in {} ms; closing\n", elapsed);
    if (waitingToQuit) {
        dispatch_async(dispatch_get_main_queue(), ^{
          [NSApp replyToApplicationShouldTerminate:YES];
        });
    } else if (window) {
        NSWindow* win = window;
        dispatch_async(dispatch_get_main_queue(), ^{
          [win close];
        });
    }
}

// The first request: ask the page, watch the timeout, and swallow this request; the window or
// the app goes away from closeNow() (or from the timeout) when Ready.
static void askPage(id requestWindow, bool toQuit) {
    if (requestWindow) {
        window = requestWindow;  // the app dies with the window; no retain needed
    }
    waitingToQuit = toQuit;
    state = State::Waiting;
    WindowGeometry::mainCloseAsked();
    requestedAt = std::chrono::steady_clock::now();
    dispatch_after(
        dispatch_time(DISPATCH_TIME_NOW, (int64_t)CLOSE_TIMEOUT_MS * NSEC_PER_MSEC),
        dispatch_get_main_queue(), ^{
            if (state == State::Waiting) {
                fmtprint("[Window] The page didn't answer the close request in time; closing\n");
                closeNow();
            }
        });
    view->eval(BEFORE_CLOSE_JS);
}

void install(webview::webview& w) {
    auto handle = w.window();
    if (!handle.ok() || !handle.value()) {
        return;
    }

    view = &w;
    window = static_cast<NSWindow*>(handle.value());

    id windowDelegate = [window delegate];
    if (windowDelegate && !class_getInstanceMethod([windowDelegate class],
                                                  @selector(windowShouldClose:))) {
        IMP imp = imp_implementationWithBlock(^BOOL(id /*delegate*/, NSWindow* sender) {
            if (state == State::Ready) {
                return YES;
            }
            if (state == State::Open) {
                askPage(sender, false);
            }
            return NO;
        });
        class_addMethod([windowDelegate class], @selector(windowShouldClose:), imp, "B@:@");
    }

    id appDelegate = [NSApp delegate];
    if (appDelegate && !class_getInstanceMethod([appDelegate class],
                                                @selector(applicationShouldTerminate:))) {
        IMP imp = imp_implementationWithBlock(^NSInteger(id, id) {
            if (state == State::Ready) {
                return NSTerminateNow;
            }
            if (state == State::Open) {
                askPage(nil, true);
            }
            return NSTerminateLater;
        });
        class_addMethod([appDelegate class], @selector(applicationShouldTerminate:), imp, "q@:@");
    }

    BindingGuard::bindGuarded(w, "readyToClose", [](const std::string&) -> std::string {
        if (state == State::Waiting) {
            closeNow();
        }
        return "null";
    });
}

#elif defined(__linux__)

enum class State { Open, Waiting, Ready };

static GtkWidget* window = nullptr;
static State state = State::Open;
static std::chrono::steady_clock::time_point requestedAt;

// Deferred to an idle pass, so the window isn't destroyed inside the webview's message handler
// (the Windows version posts, for the same reason). Ready was set before this is queued, so the
// delete-event this close emits passes through.
static gboolean closeNowIdle(gpointer) {
    if (window) {
        gtk_window_close(GTK_WINDOW(window));
    }
    return G_SOURCE_REMOVE;
}

static void closeNow() {
    if (state != State::Waiting) {
        return;
    }
    state = State::Ready;
    WindowGeometry::quitting();
    const unsigned long elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
                                      std::chrono::steady_clock::now() - requestedAt)
                                      .count();
    fmtprint("[Window] The page answered the close request in {} ms; closing\n", elapsed);
    g_idle_add(closeNowIdle, nullptr);
}

// The X button (and Alt+F4, the panel's close) emits delete-event before any destruction; TRUE
// stops it. The window closes from closeNowIdle() (or the timeout) when Ready.
static gboolean onDeleteEvent(GtkWidget*, GdkEvent*, gpointer) {
    if (state == State::Ready) {
        return FALSE;
    }
    if (state == State::Open) {
        state = State::Waiting;
        WindowGeometry::mainCloseAsked();
        requestedAt = std::chrono::steady_clock::now();
        g_timeout_add(
            CLOSE_TIMEOUT_MS,
            +[](gpointer) -> gboolean {
                if (state == State::Waiting) {
                    fmtprint("[Window] The page didn't answer the close request in time; closing\n");
                    closeNow();
                }
                return G_SOURCE_REMOVE;
            },
            nullptr);
        view->eval(BEFORE_CLOSE_JS);
    }
    return TRUE;
}

void install(webview::webview& w) {
    auto handle = w.window();
    if (!handle.ok() || !handle.value()) {
        return;
    }

    view = &w;
    window = static_cast<GtkWidget*>(handle.value());
    g_signal_connect(window, "delete-event", G_CALLBACK(onDeleteEvent), nullptr);

    BindingGuard::bindGuarded(w, "readyToClose", [](const std::string&) -> std::string {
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

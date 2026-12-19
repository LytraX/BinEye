#include "WindowClose.h"
#include "../utils/BindingGuard.h"
#include "Console.h"
#include "WindowFront.h"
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

// Asks the page to flush, then calls `readyToClose`, or `staysOpen` where the user wants that. A
// page without `beforeClose` (still loading, or not the app) answers at once; a page that doesn't
// answer is left to the timeout.
static const char* BEFORE_CLOSE_JS = R"(
    (function () {
        if (typeof window.readyToClose !== 'function') return;
        var done = function (closes) {
            if (closes === false) window.staysOpen();
            else window.readyToClose();
        };
        try {
            var beforeClose = window.bineye && window.bineye.beforeClose;
            var pending = beforeClose ? beforeClose() : null;
            if (pending && typeof pending.then === 'function') {
                pending.then(done, function () { done(); });
            } else {
                done();
            }
        } catch (error) {
            done();
        }
    })();
)";

static webview::webview* view = nullptr;

// Waiting: the page was told, and has the timeout's time. Asking: it said that it asks the user,
// who may take any time. Ready: the window goes at its next close request
enum class State { Open, Waiting, Asking, Ready };

static State state = State::Open;
static std::chrono::steady_clock::time_point requestedAt;

// The platform's part. All of it runs on the UI thread.
// Calls `timedOut` after the timeout, in place of a call that still waits
static void startTimer();
static void stopTimer();
// The window, or the app when that was asked for, goes: posted, since the page's answer comes in
// the webview's message handler, where the window can't be destroyed
static void closeSoon();
static void* nativeWindow();
// The page asks the user: what waits for this close in the system is let go
static void questionShown();

static void closeNow() {
    if (state != State::Waiting && state != State::Asking) return;
    stopTimer();
    state = State::Ready;
    WindowGeometry::quitting();
    const auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - requestedAt);
    fmtprint("[Window] Closing {} ms after the request\n", elapsed.count());
    closeSoon();
}

static void timedOut() {
    fmtprint("[Window] The page didn't answer the close request in time\n");
    closeNow();
}

// A request to close. One while the page asks calls it again: one that lives says at once that it
// still asks, and one that hangs is closed
static void askPage() {
    if (state != State::Open && state != State::Asking) return;
    if (state == State::Open) {
        state = State::Waiting;
        WindowGeometry::mainCloseAsked();
    }
    requestedAt = std::chrono::steady_clock::now();
    startTimer();
    view->eval(BEFORE_CLOSE_JS);
}

static void bindAnswers(webview::webview& w) {
    BindingGuard::bindGuarded(w, "readyToClose", [](const std::string&) -> std::string {
        closeNow();
        return "null";
    });
    BindingGuard::bindGuarded(w, "closeAsks", [](const std::string&) -> std::string {
        if (state == State::Waiting || state == State::Asking) {
            stopTimer();
            state = State::Asking;
            WindowFront::raise(nativeWindow());
            if (!WindowFront::isFront(nativeWindow())) WindowFront::askAttention(nativeWindow());
            questionShown();
        }
        return "null";
    });
    BindingGuard::bindGuarded(w, "staysOpen", [](const std::string&) -> std::string {
        if (state == State::Waiting || state == State::Asking) {
            stopTimer();
            questionShown();
            state = State::Open;
            WindowGeometry::mainStays();
        }
        return "null";
    });
}

#endif

#ifdef _WIN32

static HWND window = nullptr;
static WNDPROC originalProc = nullptr;
static constexpr UINT_PTR TIMER_ID = 0xB1E;

static void startTimer() {
    SetTimer(window, TIMER_ID, WindowClose::CLOSE_TIMEOUT_MS, nullptr);
}

static void stopTimer() {
    KillTimer(window, TIMER_ID);
}

static void closeSoon() {
    PostMessageW(window, WM_CLOSE, 0, 0);
}

static void* nativeWindow() {
    return window;
}

static void questionShown() {}

static LRESULT CALLBACK windowProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == WM_CLOSE && state != State::Ready) {
        askPage();
        return 0;
    }
    if (msg == WM_TIMER && wp == TIMER_ID) {
        timedOut();
        return 0;
    }
    return CallWindowProcW(originalProc, hwnd, msg, wp, lp);
}

static void hearCloses() {
    originalProc = reinterpret_cast<WNDPROC>(
        SetWindowLongPtrW(window, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(windowProc)));
}

#elif defined(__APPLE__)

// The close button is AppKit's `windowShouldClose:` on the window delegate and ⌘Q (and every
// other terminate:) is `applicationShouldTerminate:` on the application delegate. The webview's
// delegates implement neither, so AppKit closed at once; both are added to the delegate classes
// at runtime, only where missing - the pattern of system/MacOpenDocuments.h, no changes in the
// webview fork. Both delegates exist here: the webview constructor sets the application delegate
// and creates the window with its delegate.

static NSWindow* window = nil;
// What was asked for: the window to close, or the app to quit
static bool isQuit = false;
// AppKit waits for `replyToApplicationShouldTerminate:`
static bool quitWaits = false;
static unsigned long timer = 0;

static void startTimer() {
    const unsigned long own = ++timer;
    dispatch_after(
        dispatch_time(DISPATCH_TIME_NOW, (int64_t)WindowClose::CLOSE_TIMEOUT_MS * NSEC_PER_MSEC),
        dispatch_get_main_queue(), ^{
          if (own == timer) timedOut();
        });
}

static void stopTimer() {
    ++timer;
}

static void closeSoon() {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (quitWaits) {
          [NSApp replyToApplicationShouldTerminate:YES];
      } else if (isQuit) {
          [NSApp terminate:nil];
      } else {
          [window close];
      }
    });
}

static void* nativeWindow() {
    return window;
}

// While AppKit waits for the reply it runs a loop of its own, which takes no events of the window:
// the user couldn't answer. So the quit is called off, and asked for again after the answer
static void questionShown() {
    if (!quitWaits) return;
    quitWaits = false;
    [NSApp replyToApplicationShouldTerminate:NO];
}

static void hearCloses() {
    id windowDelegate = [window delegate];
    if (windowDelegate &&
        !class_getInstanceMethod([windowDelegate class], @selector(windowShouldClose:))) {
        IMP imp = imp_implementationWithBlock(^BOOL(id, NSWindow*) {
          if (state == State::Ready) return YES;
          if (state == State::Open) isQuit = false;
          askPage();
          return NO;
        });
        class_addMethod([windowDelegate class], @selector(windowShouldClose:), imp, "B@:@");
    }

    id appDelegate = [NSApp delegate];
    if (appDelegate &&
        !class_getInstanceMethod([appDelegate class], @selector(applicationShouldTerminate:))) {
        IMP imp = imp_implementationWithBlock(^NSInteger(id, id) {
          if (state == State::Ready) return NSTerminateNow;
          isQuit = true;
          // Asked for while the page asks already: the app goes with the answer
          const bool asks = state == State::Asking;
          if (!asks) quitWaits = true;
          askPage();
          return asks ? NSTerminateCancel : NSTerminateLater;
        });
        class_addMethod([appDelegate class], @selector(applicationShouldTerminate:), imp, "q@:@");
    }
}

#elif defined(__linux__)

static GtkWidget* window = nullptr;
static guint timer = 0;

static void startTimer() {
    stopTimer();
    timer = g_timeout_add(
        WindowClose::CLOSE_TIMEOUT_MS,
        +[](gpointer) -> gboolean {
            timer = 0;
            timedOut();
            return G_SOURCE_REMOVE;
        },
        nullptr);
}

static void stopTimer() {
    if (timer) g_source_remove(timer);
    timer = 0;
}

static void closeSoon() {
    g_idle_add(
        +[](gpointer) -> gboolean {
            if (window) gtk_window_close(GTK_WINDOW(window));
            return G_SOURCE_REMOVE;
        },
        nullptr);
}

static void* nativeWindow() {
    return window;
}

static void questionShown() {}

// The X button (and Alt+F4, the panel's close) emits delete-event before any destruction; TRUE
// stops it
static gboolean onDeleteEvent(GtkWidget*, GdkEvent*, gpointer) {
    if (state == State::Ready) return FALSE;
    askPage();
    return TRUE;
}

static void hearCloses() {
    g_signal_connect(window, "delete-event", G_CALLBACK(onDeleteEvent), nullptr);
}

#endif

namespace WindowClose {

void install(webview::webview& w) {
#if defined(_WIN32) || defined(__APPLE__) || defined(__linux__)
    auto handle = w.window();
    if (!handle.ok() || !handle.value()) {
        return;
    }
    view = &w;
    window = static_cast<decltype(window)>(handle.value());
    hearCloses();
    bindAnswers(w);
#else
    (void)w;
#endif
}

} // namespace WindowClose

#pragma once

// macOS open-document bridge: Finder double-click, "Open With" and a drop on the Dock icon
// deliver a document as an Apple Event ('odoc', kCoreEventClass), not in argv. AppKit answers
// that event by calling the application delegate's application:openURLs:/openFiles: - and the
// webview fork's delegate implements none of them, so the event is dropped silently. A handler
// registered with NSAppleEventManager does not help: AppKit's own 'odoc' handler (installed
// while finishing the launch) wins over it - measured on macOS 26.
//
// So the bridge adds the open methods to the delegate's class while the app is being set up,
// before the run loop starts. Two cases:
//  - Cold start: the launch event arrives right after finishLaunching, while the page is still
//    loading; delivery retries a few times until the eval lands (or the staged init script
//    catches the reload).
//  - Already running: the event goes to the live app (macOS does not start a second process, as
//    Windows and Linux do). The path is handed to the same code that opens an argv file:
//    stage it as `window.bineye.args` and move the app to the index route (a router pop for the
//    SPA, a reload for a cold page); the index controller then reads and opens the file.
//
// No changes in the webview fork or the web app; the other platforms get empty inline versions.

#include <webview.h>

#include <filesystem>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

#include "CliArgs.h"
#include "../infrastructure/Console.h"
#include "../utils/JsUtils.h"

#ifdef __APPLE__

#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>

#include <dispatch/dispatch.h>

// The open methods are added to the delegate's class at runtime, so the bridge needs only a
// forward declaration of the funnel; it is included by bineye.cpp alone (Objective-C++ on macOS).
namespace MacOpenDocuments {
    void pathsReceived(const std::vector<std::string>& paths);
}

namespace MacOpenDocuments {

namespace impl {

struct State {
    std::mutex mutex;
    // Paths that arrived before delivery was enabled (during launch): mergeStartupFile drains it
    std::vector<std::string> startupQueue;
    webview::webview* view = nullptr;
    bool live = false;
    // The live-delivery state machine below runs on the main thread only
    std::string pendingPath;
    unsigned long generation = 0;
    // The path of the init script last added, so repeats of the same file add it once
    std::optional<std::string> stagedInitPath;
};

inline State& state() {
    static State s;
    return s;
}

// The event can arrive while the page is still loading and the eval can be lost when its document
// is replaced; a few bounded, guarded retries cover both.
inline constexpr int AttemptDelaysMs[] = {0, 600, 1800, 3600};
inline constexpr int AttemptCount = sizeof(AttemptDelaysMs) / sizeof(AttemptDelaysMs[0]);

// Stages `window.bineye.args` for every later page load (init scripts run at document start, in
// the order added, so this one wins over the one InitializeFrontend registered).
inline void stageInitScript(webview::webview& w, const std::string& path) {
    State& s = state();
    if (s.stagedInitPath && *s.stagedInitPath == path) {
        return;
    }
    std::string js = "window.bineye.args = { error: null, filePath: " +
        JsUtils::formatJsValue(path) + " };";
    w.init(js);
    s.stagedInitPath = path;
}

// The delivery script: idempotent per attempt. The first attempt always stages the file and
// moves the app to the index route; later attempts stop when it is already staged there, so a
// retry can never interrupt a load the previous attempt started.
inline std::string deliveryJs(const std::string& path, bool guarded) {
    std::string js = R"JS((function (p, guarded) {
    try {
        if (guarded && window.bineye && window.bineye.args && window.bineye.args.filePath === p) {
            return 'staged';
        }
        window.bineye = window.bineye || {};
        window.bineye.args = { error: null, filePath: p };
        if (window.location.pathname !== '/') {
            // The app is an SPA: move it to the index route the way the Back button does, and
            // the index controller opens window.bineye.args.filePath as it does on a cold start
            window.history.pushState(window.history.state, '', '/');
            window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
        } else {
            // Already on the index route: a reload re-runs the app start with the staged file
            window.location.reload();
        }
        return 'nav';
    } catch (e) {
        return 'err:' + (e && e.message ? e.message : e);
    }
})
)JS";
    js += "(" + JsUtils::formatJsValue(path) + ", " + (guarded ? "true" : "false") + ")";
    return js;
}

// Runs on the main thread.
inline void attemptDelivery(unsigned long generation, int attempt);

inline void scheduleAttempt(unsigned long generation, int attempt) {
    dispatch_after(
        dispatch_time(DISPATCH_TIME_NOW, AttemptDelaysMs[attempt] * NSEC_PER_MSEC),
        dispatch_get_main_queue(), ^{ attemptDelivery(generation, attempt); });
}

inline void attemptDelivery(unsigned long generation, int attempt) {
    State& s = state();
    std::string path;
    webview::webview* view = nullptr;
    {
        std::lock_guard<std::mutex> lock(s.mutex);
        if (generation != s.generation) {
            return;  // superseded by a newer open request
        }
        path = s.pendingPath;
        view = s.view;
    }
    if (!view) {
        return;
    }

    auto controller = view->browser_controller();
    WKWebView* webView =
        (controller.ok() && controller.value()) ? static_cast<WKWebView*>(controller.value()) : nil;
    if (!webView || webView.URL == nil) {
        // The page has not started loading yet (the window is gone, or navigate hasn't committed)
        if (attempt + 1 < AttemptCount) {
            scheduleAttempt(generation, attempt + 1);
        } else {
            fmtprint("[Mac] Gave up delivering the open-document request; the page never loaded\n");
        }
        return;
    }

    NSString* js = [NSString stringWithUTF8String:deliveryJs(path, attempt > 0).c_str()];
    [webView evaluateJavaScript:js
              completionHandler:^(id result, NSError* error) {
                  NSString* answer = [result isKindOfClass:NSString.class] ? result : nil;
                  if ([answer isEqualToString:@"staged"]) {
                      fmtprint("[Mac] The document is already staged for the web app\n");
                      return;
                  }
                  if (error) {
                      fmtprint("[Mac] The open-document script failed: {}\n",
                               error.localizedDescription.UTF8String);
                  } else if ([answer hasPrefix:@"err"]) {
                      fmtprint("[Mac] The open-document script reported: {}\n",
                               answer.UTF8String);
                  }
                  // 'nav' with no further result usually means the reload destroyed the document;
                  // the staged init script covers that. Retry on anything else.
                  if (attempt + 1 < AttemptCount) {
                      scheduleAttempt(generation, attempt + 1);
                  } else {
                      fmtprint("[Mac] Gave up delivering the open-document request\n");
                  }
              }];
}

// Runs on the main thread, with the lock held.
inline void startDeliveryLocked(const std::string& path) {
    State& s = state();
    stageInitScript(*s.view, path);
    s.pendingPath = path;
    unsigned long generation = ++s.generation;
    fmtprint("[Mac] The running app was asked to open: {}\n", path);
    scheduleAttempt(generation, 0);
}

} // namespace impl

// The open methods AppKit calls to hand documents over. application:openURLs: is the modern
// route (macOS 26 calls it for 'odoc'), the other two are the older ones AppKit prefers when
// they exist; all three funnel into the same pathsReceived. Added only where missing, so a
// delegate that implements one of them itself keeps its own behavior.
inline void addMissingOpenMethods(Class cls) {
    if (!class_getInstanceMethod(cls, @selector(application:openURLs:))) {
        IMP impURLs = imp_implementationWithBlock(^(id self_, NSApplication* app, NSArray<NSURL*>* urls) {
            (void)self_;
            (void)app;
            std::vector<std::string> paths;
            for (NSURL* url in urls) {
                NSString* path = url.path;
                if (path.length > 0) {
                    paths.push_back(path.UTF8String);
                }
            }
            MacOpenDocuments::pathsReceived(paths);
        });
        class_addMethod(cls, @selector(application:openURLs:), impURLs, "v@:@@");
    }
    if (!class_getInstanceMethod(cls, @selector(application:openFiles:))) {
        IMP impFiles = imp_implementationWithBlock(^(id self_, NSApplication* app, NSArray<NSString*>* files) {
            (void)self_;
            (void)app;
            std::vector<std::string> paths;
            for (NSString* file in files) {
                if (file.length > 0) {
                    paths.push_back(file.UTF8String);
                }
            }
            MacOpenDocuments::pathsReceived(paths);
        });
        class_addMethod(cls, @selector(application:openFiles:), impFiles, "v@:@@");
    }
    if (!class_getInstanceMethod(cls, @selector(application:openFile:))) {
        IMP impFile = imp_implementationWithBlock(^BOOL(id self_, NSApplication* app, NSString* file) {
            (void)self_;
            (void)app;
            std::vector<std::string> paths;
            if (file.length > 0) {
                paths.push_back(file.UTF8String);
            }
            MacOpenDocuments::pathsReceived(paths);
            return YES;
        });
        class_addMethod(cls, @selector(application:openFile:), impFile, "B@:@@");
    }
}

// Add the open methods to the current delegate's class, wherever it came from. Idempotent.
inline void attachDelegateHandler() {
    id appDelegate = [NSApp delegate];
    if (!appDelegate) {
        return;
    }
    BOOL hadOpenURLs = [appDelegate respondsToSelector:@selector(application:openURLs:)];
    addMissingOpenMethods([appDelegate class]);
    if (!hadOpenURLs) {
        fmtprint("[Mac] Added the open methods to the delegate class {}\n",
                 NSStringFromClass([appDelegate class]).UTF8String);
    }
}

// AppKit answers 'odoc' by calling the application delegate's open methods; a handler
// registered with NSAppleEventManager is never consulted, its own always wins - all measured
// on macOS 26. The cold start's event is dispatched inside the webview constructor: it runs a
// temporary run loop (so the delegate gets did-finish-launching) and the launch event is
// dispatched in it, before enableDelivery() could hook a delegate that exists. The fork's own
// delegate class cannot be replaced (its did-finish-launching performs the fork's lifecycle).
// So observe the will/did-finish-launching notifications (registered before the constructor):
// at either point the fork's delegate is set, and adding the open methods then is in time for
// the launch event; enableDelivery() still attaches them as well, in case the loop ever
// finishes before the observer runs.
inline void install() {
    [NSApplication sharedApplication];
    static BOOL observing = NO;
    if (!observing) {
        observing = YES;
        for (NSNotificationName name in @[NSApplicationWillFinishLaunchingNotification,
                                          NSApplicationDidFinishLaunchingNotification]) {
            [[NSNotificationCenter defaultCenter]
                addObserverForName:name
                            object:nil
                             queue:[NSOperationQueue mainQueue]
                        usingBlock:^(NSNotification*) {
                            MacOpenDocuments::attachDelegateHandler();
                        }];
        }
    }
    attachDelegateHandler(); // for a delegate that exists already
}

// The Apple Event handler's answer, on the main thread.
inline void pathsReceived(const std::vector<std::string>& paths) {
    if (paths.empty()) {
        return;
    }
    if (paths.size() > 1) {
        fmtprint("[Mac] {} documents in one open request; the first one is used\n", paths.size());
    }
    const std::string& path = paths.front();
    std::error_code ec;
    if (!std::filesystem::exists(std::filesystem::u8path(path), ec)) {
        fmtprint("[Mac] Ignoring an open-document request for a missing file: {}\n", path);
        return;
    }

    impl::State& s = impl::state();
    std::lock_guard<std::mutex> lock(s.mutex);
    if (!s.live) {
        // During launch: InitializeFrontend hasn't registered its init script yet, and the run
        // loop is not running between mergeStartupFile() and enableDelivery(), so nothing is lost
        s.startupQueue.push_back(path);
        fmtprint("[Mac] Queued the document for startup: {}\n", path);
        return;
    }
    impl::startDeliveryLocked(path);
}

// A file the OS handed over opens exactly like an argv file: the one startup slot, argv first.
inline void mergeStartupFile(CliArgs::ParseResult& cliResult) {
    impl::State& s = impl::state();
    std::lock_guard<std::mutex> lock(s.mutex);
    if (s.startupQueue.empty()) {
        return;
    }
    if (!cliResult.success) {
        fmtprint("[Mac] The CLI arguments failed; not opening the startup document\n");
    } else if (cliResult.filePath) {
        fmtprint("[Mac] A file from the command line wins over one from the Finder\n");
    } else {
        cliResult.filePath = s.startupQueue.front();
        fmtprint("[Mac] Opening the document the Finder handed over: {}\n", *cliResult.filePath);
    }
    s.startupQueue.clear(); // one startup document, as with argv
}

// From here on an 'odoc' event goes to the live app. Call after InitializeFrontend::initialize
// (whose init script must be the one this overrides) and before w.run().
inline void enableDelivery(webview::webview& w) {
    impl::State& s = impl::state();
    install();               // NSApplication, and the delegate hook where it can already exist
    attachDelegateHandler(); // the delegate itself exists only since the webview was created
    std::lock_guard<std::mutex> lock(s.mutex);
    s.view = &w;
    s.live = true;
    if (!s.startupQueue.empty()) {
        // Nothing can arrive here between mergeStartupFile() and this call (the main thread never
        // returns to the run loop in between), but deliver rather than drop if that ever changes.
        impl::startDeliveryLocked(s.startupQueue.front());
        s.startupQueue.clear();
    }
}

} // namespace MacOpenDocuments

#else // !__APPLE__

namespace MacOpenDocuments {
    // Windows and Linux hand documents in argv only: nothing to do
    inline void install() {}
    inline void mergeStartupFile(CliArgs::ParseResult&) {}
    inline void enableDelivery(webview::webview&) {}
} // namespace MacOpenDocuments

#endif

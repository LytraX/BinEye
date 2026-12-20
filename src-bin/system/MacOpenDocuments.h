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
//  - Cold start: the launch event arrives right after finishLaunching, before the page exists;
//    the path is queued and merged into the CLI result (mergeStartupFile), so it opens exactly
//    like an argv file.
//  - Already running: the event goes to the live app (macOS does not start a second process, as
//    Windows and Linux do). The bridge calls the web app's own entry for it,
//    `window.bineye.openFile(path)` (src-app/services/host-open-file.tsx), which asks about
//    unsaved changes like the toolbar's Open does; delivery retries only while that entry is
//    not defined yet (the page is still loading).
//
// No changes in the webview fork; the other platforms get empty inline versions.

#include <webview.h>

#include <filesystem>
#include <mutex>
#include <string>
#include <vector>

#include "CliArgs.h"
#include "../infrastructure/Console.h"
#include "../utils/JsUtils.h"
#ifdef BINEYE_HAS_ENGINE
#include "../bitsmixer/Bindings.h"
#endif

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
};

inline State& state() {
    static State s;
    return s;
}

// The entry can be missing while the page is still loading and an eval can be lost when its
// document is replaced; a few bounded, guarded retries cover both.
inline constexpr int AttemptDelaysMs[] = {0, 600, 1800, 3600};
inline constexpr int AttemptCount = sizeof(AttemptDelaysMs) / sizeof(AttemptDelaysMs[0]);

// Ask the web app to open the file: `window.bineye.openFile` is registered when the app mounts
// (src-app/services/host-open-file.tsx). The answer tells the loop below whether the entry took
// the request; only while it has not is the script repeated, so the app is asked once.
inline std::string openFileJs(const std::string& path) {
    std::string js = R"JS((function (p) {
    try {
        if (!(window.bineye && typeof window.bineye.openFile === 'function')) {
            return 'pending';
        }
        window.bineye.openFile(p);
        return 'called';
    } catch (e) {
        return 'err:' + (e && e.message ? e.message : e);
    }
})
)JS";
    js += "(" + JsUtils::formatJsValue(path) + ")";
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
            fmtprintln("[Mac] Gave up delivering the open-document request; the page never loaded");
        }
        return;
    }

#ifdef BINEYE_HAS_ENGINE
    // The user handed this file over (the Finder): a BitsMixer document may be opened from it
    BitsMixerBindings::approveHandedFile(path);
#endif
    NSString* js = [NSString stringWithUTF8String:openFileJs(path).c_str()];
    [webView evaluateJavaScript:js
              completionHandler:^(id result, NSError* error) {
                  NSString* answer = [result isKindOfClass:NSString.class] ? result : nil;
                  if (!error && [answer isEqualToString:@"called"]) {
                      fmtprintln("[Mac] The web app took the document to open");
                      return;
                  }
                  if (error) {
                      fmtprintln("[Mac] The open-document script failed: {}",
                                 error.localizedDescription.UTF8String);
                  } else if ([answer hasPrefix:@"err"]) {
                      // The web entry itself threw: calling it again would only raise it again
                      fmtprintln("[Mac] The web app refused the open-document request: {}",
                                 answer.UTF8String);
                      return;
                  }
                  // 'pending': the app has not mounted its entry yet. A lost eval or a failed
                  // eval usually means the page was replaced. Retry while attempts remain.
                  if (attempt + 1 < AttemptCount) {
                      scheduleAttempt(generation, attempt + 1);
                  } else {
                      fmtprintln("[Mac] Gave up delivering the open-document request; the web app "
                                 "never took it");
                  }
              }];
}

// Runs on the main thread, with the lock held.
inline void startDeliveryLocked(const std::string& path) {
    State& s = state();
    s.pendingPath = path;
    unsigned long generation = ++s.generation;
    fmtprintln("[Mac] The running app was asked to open: {}", path);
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
        fmtprintln("[Mac] Added the open methods to the delegate class {}",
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
        fmtprintln("[Mac] {} documents in one open request; the first one is used", paths.size());
    }
    const std::string& path = paths.front();
    std::error_code ec;
    if (!std::filesystem::exists(std::filesystem::u8path(path), ec)) {
        fmtprintln("[Mac] Ignoring an open-document request for a missing file: {}", path);
        return;
    }

    impl::State& s = impl::state();
    std::lock_guard<std::mutex> lock(s.mutex);
    if (!s.live) {
        // During launch: InitializeFrontend hasn't registered its init script yet, and the run
        // loop is not running between mergeStartupFile() and enableDelivery(), so nothing is lost
        s.startupQueue.push_back(path);
        fmtprintln("[Mac] Queued the document for startup: {}", path);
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
        fmtprintln("[Mac] The CLI arguments failed; not opening the startup document");
    } else if (cliResult.filePath) {
        fmtprintln("[Mac] A file from the command line wins over one from the Finder");
    } else {
        cliResult.filePath = s.startupQueue.front();
        fmtprintln("[Mac] Opening the document the Finder handed over: {}", *cliResult.filePath);
    }
    s.startupQueue.clear(); // one startup document, as with argv
}

// From here on an 'odoc' event goes to the live app. Call before w.run().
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

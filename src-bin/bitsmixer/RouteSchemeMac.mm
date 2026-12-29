// BitsMixer on WKWebView: the custom scheme bineye-bm: (D), the measured route: 0.14 ms per 64 KB
// window. The handler goes on the WKWebViewConfiguration before the view is created (the webview
// fork's configure hook). startURLSchemeTask: runs on the main thread only long enough to check
// the origin and queue the request; the engine's reply is copied on the host's reader thread and
// fed back on the main thread (didReceiveResponse:, didReceiveData: in pieces of at most 4 MB,
// didFinish), the way the GTK route finishes on its main loop.
//
// Everything that touches a task is on the main thread, so a task WebKit stopped is never called
// again, and no lock is needed. Not from the reader thread: WebKit accepts those
// calls off the main thread, but each one waits there for the main thread
// (callOnMainRunLoopAndWait). With the handler's lock held across them, a start or a stop on the
// main thread waiting for that lock was a deadlock: the reader thread stopped, then every engine
// reply, and the main thread with it (the self-test's frame step, 4 requests in flight at once).
//
// Manual reference counting, like the rest of the app's Objective-C++: the webview fork's
// headers don't build under ARC.
#ifdef __APPLE__

#include "Routes.h"

#include "EngineHost.h"
#include "SchemeCommon.h"

#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
#import <WebKit/WebKit.h>

#include <dispatch/dispatch.h>
#include <objc/runtime.h>

#include <set>
#include <utility>
#include <vector>

namespace {
BitsMixerBindings::Options g_options;
} // namespace

@interface BmSchemeHandler : NSObject <WKURLSchemeHandler>
- (void)finish:(id<WKURLSchemeTask>)task
           key:(void*)key
          body:(const std::vector<uint8_t>&)body
        origin:(NSString*)origin
           url:(NSURL*)url;
@end

namespace {
// A reply on its way to the main thread; the task, the origin and the URL are retained
struct Finish {
    BmSchemeHandler* handler;
    id<WKURLSchemeTask> task;
    void* key;
    NSString* origin;
    NSURL* url;
    std::vector<uint8_t> body;
};

void finishOnMain(void* p) {
    Finish* f = static_cast<Finish*>(p);
    @autoreleasepool {
        [f->handler finish:f->task key:f->key body:f->body origin:f->origin url:f->url];
    }
    [(id)f->task release];
    [f->origin release];
    [f->url release];
    delete f;
}
} // namespace

@implementation BmSchemeHandler {
    std::set<void*> _live; // tasks started and not stopped; the main thread's only
}

- (void)webView:(WKWebView*)webView startURLSchemeTask:(id<WKURLSchemeTask>)task {
    NSURLRequest* rq = task.request;
    NSString* originHeader = [rq valueForHTTPHeaderField:@"Origin"];
    std::string origin = originHeader ? originHeader.UTF8String : "";
    if (origin.empty() && rq.mainDocumentURL) {
        origin = BitsMixerScheme::originOf(rq.mainDocumentURL.absoluteString.UTF8String);
    }
    for (auto& c : origin) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    std::string query;
    if ((origin != g_options.appOrigin && origin != g_options.serverOrigin) ||
        !BitsMixerScheme::windowQuery(rq.URL.absoluteString.UTF8String, query)) {
        [task didFailWithError:[NSError errorWithDomain:NSURLErrorDomain
                                                   code:NSURLErrorNoPermissionsToReadFile
                                               userInfo:nil]];
        return;
    }
    void* key = (__bridge void*)task;
    _live.insert(key);
    // Kept until the reply is fed (released in finishOnMain)
    id<WKURLSchemeTask> strongTask = [(id)task retain];
    BmSchemeHandler* handler = self;
    NSString* allowOrigin = [[NSString alloc] initWithUTF8String:origin.c_str()];
    NSURL* url = [rq.URL retain];
    bineye::bitsmixer::host::EngineHost::instance().requestScheme(
        BitsMixerScheme::requestFromQuery(query),
        [strongTask, handler, key, allowOrigin, url](const std::string& json, const uint8_t* bytes,
                                                     size_t n) {
            // On the reader thread: one copy, into the reply's body; WebKit is called on main
            auto* f =
                new Finish{handler,     strongTask, key,
                           allowOrigin, url,        BitsMixerScheme::frameBody(json, bytes, n)};
            dispatch_async_f(dispatch_get_main_queue(), f, finishOnMain);
        });
}

- (void)finish:(id<WKURLSchemeTask>)task
           key:(void*)key
          body:(const std::vector<uint8_t>&)body
        origin:(NSString*)origin
           url:(NSURL*)url {
    if (!_live.erase(key)) return; // stopped meanwhile
    NSHTTPURLResponse* resp = [[[NSHTTPURLResponse alloc]
         initWithURL:url
          statusCode:200
         HTTPVersion:@"HTTP/1.1"
        headerFields:@{
            @"Content-Type" : @"application/octet-stream",
            @"Content-Length" : [NSString stringWithFormat:@"%zu", body.size()],
            @"Access-Control-Allow-Origin" : origin,
            @"Cache-Control" : @"no-store"
        }] autorelease];
    @try {
        [task didReceiveResponse:resp];
        const size_t piece = 4u << 20;
        for (size_t off = 0; off < body.size(); off += piece) {
            size_t len = std::min(piece, body.size() - off);
            [task didReceiveData:[NSData dataWithBytes:body.data() + off length:len]];
        }
        [task didFinish];
    } @catch (NSException*) {
        // WebKit refused the task (its page went away): nothing to answer
    }
}

- (void)webView:(WKWebView*)webView stopURLSchemeTask:(id<WKURLSchemeTask>)task {
    _live.erase((__bridge void*)task);
}

@end

namespace BitsMixerRoutes {

namespace {
BmSchemeHandler* g_handler = nil;

using PerformDrop = BOOL (*)(id, SEL, id<NSDraggingInfo>);
PerformDrop g_performDrop = nullptr; // WebKit's
std::vector<std::string> g_dropped;

std::vector<std::string> pathsOn(NSPasteboard* board) {
    std::vector<std::string> paths;
    NSArray* urls = [board readObjectsForClasses:@[ [NSURL class] ]
                                         options:@{
                                             NSPasteboardURLReadingFileURLsOnlyKey : @YES
                                         }];
    for (NSURL* url in urls)
        // The Finder's can say a file by its number
        if (const char* path = url.filePathURL.path.UTF8String) paths.emplace_back(path);
    return paths;
}

BOOL performDrop(id view, SEL command, id<NSDraggingInfo> drag) {
    @autoreleasepool {
        g_dropped = pathsOn(drag.draggingPasteboard);
    }
    return g_performDrop(view, command, drag);
}

// The files of a drop are read as it's made, before its page hears of it: the pasteboard has those
// of a drag that was let go of elsewhere, and of the next one. In every web view: the sidebar's own
// window has another one than the app's
void listenForDrops() {
    Method drop = class_getInstanceMethod([WKWebView class], @selector(performDragOperation:));
    if (drop && !g_performDrop)
        g_performDrop = reinterpret_cast<PerformDrop>(
            method_setImplementation(drop, reinterpret_cast<IMP>(performDrop)));
}
} // namespace

const char* routeName() {
    return "scheme";
}

void prepareScheme(const BitsMixerBindings::Options& options) {
    g_options = options;
    g_handler = [[BmSchemeHandler alloc] init];
    const bool selfTest = options.selfTest;
    webview::configure_hook() = [selfTest](void* native) {
        WKWebViewConfiguration* config = (__bridge WKWebViewConfiguration*)native;
        [config setURLSchemeHandler:g_handler
                       forURLScheme:[NSString stringWithUTF8String:BitsMixerBindings::kScheme]];
        // The self-test leaves nothing behind: no website data on disk
        if (selfTest) config.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];
    };
    listenForDrops();
}

bool initSharedBuffer(webview::webview&, uint64_t&, std::string& error) {
    error = "WKWebView uses the custom scheme";
    return false;
}

void givenFiles(Given from, std::function<void(const std::vector<std::string>&)> done) {
    @autoreleasepool {
        if (from == Given::drop) return done(std::exchange(g_dropped, {}));
        done(from == Given::clipboard ? pathsOn([NSPasteboard generalPasteboard])
                                      : std::vector<std::string>{});
    }
}

bool revealInFileManager(const std::string& utf8Path, bool folder, std::string& error) {
    @autoreleasepool {
        NSString* path = [NSString stringWithUTF8String:utf8Path.c_str()];
        BOOL directory = NO;
        if (!path ||
            ![[NSFileManager defaultManager] fileExistsAtPath:path isDirectory:&directory] ||
            (folder && !directory)) {
            error = folder ? "the folder isn't there" : "the file isn't there";
            return false;
        }
        NSURL* url = [NSURL fileURLWithPath:path];
        NSWorkspace* workspace = [NSWorkspace sharedWorkspace];
        // An app is a folder too, and opening it would start it: it's shown instead
        if (folder && ![workspace isFilePackageAtPath:path]) {
            if ([workspace openURL:url]) return true;
            error = "Finder didn't open";
            return false;
        }
        [workspace activateFileViewerSelectingURLs:@[ url ]];
        return true;
    }
}

} // namespace BitsMixerRoutes

#endif

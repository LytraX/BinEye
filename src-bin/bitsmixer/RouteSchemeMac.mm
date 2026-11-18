// BitsMixer on WKWebView: the custom scheme bineye-bm: (D), task 101's route: 0.14 ms per 64 KB
// window. The handler goes on the WKWebViewConfiguration before the view is created (the webview
// fork's configure hook). startURLSchemeTask: runs on the main thread only long enough to check
// the origin and queue the request; the engine's reply is fed from the host's reader thread with
// didReceiveData: in pieces of at most 4 MB (WebKit takes these calls off the main thread, task
// 101 fix 1). A task WebKit stopped is never called again.
//
// Manual reference counting, like the rest of the app's Objective-C++: the webview fork's
// headers don't build under ARC.
#ifdef __APPLE__

#include "Routes.h"

#include "EngineHost.h"
#include "SchemeCommon.h"

#import <Foundation/Foundation.h>
#import <WebKit/WebKit.h>

#include <mutex>
#include <set>

namespace {
BitsMixerBindings::Options g_options;
} // namespace

@interface BmSchemeHandler : NSObject <WKURLSchemeHandler>
@end

@implementation BmSchemeHandler {
    std::mutex _mu;
    std::set<void*> _live; // tasks started and not stopped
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
    {
        std::lock_guard<std::mutex> l(_mu);
        _live.insert(key);
    }
    // Kept until the reply is fed (released in finish:)
    id<WKURLSchemeTask> strongTask = [(id)task retain];
    BmSchemeHandler* handler = self;
    NSString* allowOrigin = [[NSString alloc] initWithUTF8String:origin.c_str()];
    NSURL* url = [rq.URL retain];
    bmhost::EngineHost::instance().requestScheme(
        BitsMixerScheme::requestFromQuery(query),
        [strongTask, handler, key, allowOrigin, url](const std::string& json, const uint8_t* bytes,
                                                     size_t n) {
            std::vector<uint8_t> body = BitsMixerScheme::frameBody(json, bytes, n);
            @autoreleasepool {
                [handler finish:strongTask key:key body:body origin:allowOrigin url:url];
            }
            [(id)strongTask release];
            [allowOrigin release];
            [url release];
        });
}

- (void)finish:(id<WKURLSchemeTask>)task
           key:(void*)key
          body:(const std::vector<uint8_t>&)body
        origin:(NSString*)origin
           url:(NSURL*)url {
    // Under the lock, so a stop on the main thread waits for these calls (they take microseconds)
    std::lock_guard<std::mutex> l(_mu);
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
        // WebKit stopped the task between our check and the call: nothing to answer
    }
}

- (void)webView:(WKWebView*)webView stopURLSchemeTask:(id<WKURLSchemeTask>)task {
    std::lock_guard<std::mutex> l(_mu);
    _live.erase((__bridge void*)task);
}

@end

namespace BitsMixerRoutes {

namespace {
BmSchemeHandler* g_handler = nil;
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
}

bool initSharedBuffer(webview::webview&, uint64_t&, std::string& error) {
    error = "WKWebView uses the custom scheme";
    return false;
}

} // namespace BitsMixerRoutes

#endif

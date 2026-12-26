// The files of a drop on macOS (RouteSchemeMac.mm; HOST.md, "Files without a path"): real web views
// are given drops as AppKit gives them, by a pasteboard of the test's own. Built on request
// (`cmake --build <dir> --target bm-dropped-files-tests`), run with no arguments: prints each
// check, exits 0 when all pass.
#include "../Routes.h"

#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

#include <cstdio>
#include <string>
#include <vector>

using BitsMixerRoutes::Given;
using Files = std::vector<std::string>;

static int failures = 0;
static int checks = 0;

static void check(bool ok, const char* what) {
    ++checks;
    if (!ok) ++failures;
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what);
}

// A drag over `window`, of what `draggingPasteboard` has
@interface TestDrag : NSObject <NSDraggingInfo>
@property(assign) NSPasteboard* draggingPasteboard;
@property(assign) NSWindow* draggingDestinationWindow;
@property NSDragOperation draggingSourceOperationMask;
@property NSPoint draggingLocation;
@property NSPoint draggedImageLocation;
@property(assign) NSImage* draggedImage;
@property(assign) id draggingSource;
@property NSInteger draggingSequenceNumber;
@property NSDraggingFormation draggingFormation;
@property BOOL animatesToDestination;
@property NSInteger numberOfValidItemsForDrop;
@property(readonly) NSSpringLoadingHighlight springLoadingHighlight;
@end
@implementation TestDrag
- (NSSpringLoadingHighlight)springLoadingHighlight {
    return NSSpringLoadingHighlightNone;
}
- (void)slideDraggedImageTo:(NSPoint)point {
}
- (void)resetSpringLoading {
}
- (void)enumerateDraggingItemsWithOptions:(NSDraggingItemEnumerationOptions)options
                                  forView:(NSView*)view
                                  classes:(NSArray<Class>*)classes
                            searchOptions:(NSDictionary*)searchOptions
                               usingBlock:(void (^)(NSDraggingItem*, NSInteger, BOOL*))block {
}
@end

static WKWebView* webViewIn(NSWindow* window) {
    WKWebViewConfiguration* config = [[[WKWebViewConfiguration alloc] init] autorelease];
    config.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];
    WKWebView* view = [[[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 200, 200)
                                          configuration:config] autorelease];
    window.contentView = view;
    return view;
}

static NSWindow* hiddenWindow() {
    return [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 200, 200)
                                       styleMask:NSWindowStyleMaskTitled
                                         backing:NSBackingStoreBuffered
                                           defer:YES];
}

static Files given(Given from) {
    Files files{"not answered"};
    BitsMixerRoutes::givenFiles(from, [&](const Files& got) { files = got; });
    return files;
}

int main() {
    @autoreleasepool {
        [NSApplication sharedApplication];
        BitsMixerRoutes::prepareScheme({});
        WKWebView* app = webViewIn(hiddenWindow());
        WKWebView* sidebar = webViewIn(hiddenWindow());
        NSPasteboard* board = [NSPasteboard pasteboardWithUniqueName];

        const auto drag = [&](const Files& paths) {
            NSMutableArray* urls = [NSMutableArray array];
            for (const auto& path : paths) [urls addObject:[NSURL fileURLWithPath:@(path.c_str())]];
            [board clearContents];
            [board writeObjects:urls];
        };
        const auto drop = [&](WKWebView* view) {
            TestDrag* info = [[[TestDrag alloc] init] autorelease];
            info.draggingPasteboard = board;
            info.draggingDestinationWindow = view.window;
            info.draggingSourceOperationMask = NSDragOperationCopy;
            [view performDragOperation:info];
        };

        // An accent would come back as a character of its own
        const Files all{"/tmp/a/one #1.bin", "/tmp/b/one #1.bin", "/tmp/μεγαλο αρχειο.bin"};
        drag(all);
        check(given(Given::drop).empty() && given(Given::drag).empty(),
              "a drag that isn't let go of gives nothing");
        drop(app);
        check(given(Given::drop) == all, "a drop's files, in their order");
        check(given(Given::drop).empty(), "once");

        drop(sidebar);
        drag({"/tmp/later.bin"});
        check(given(Given::drop) == all, "in another window too, and not those of a later drag");

        drop(app);
        [board clearContents];
        [board writeObjects:@[ [NSURL URLWithString:@"https://localhost/a.bin"], @"a text" ]];
        drop(sidebar);
        check(given(Given::drop).empty(), "a drop of an address has none, nor the last one's");

        [board releaseGlobally];
    }
    std::printf("%d of %d passed\n", checks - failures, checks);
    return failures ? 1 : 0;
}

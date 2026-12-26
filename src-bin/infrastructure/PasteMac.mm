#include "PasteBindings.h"

#import <AppKit/AppKit.h>

// Manual reference counting, like the rest of the app's Objective-C++

namespace {

std::function<void()> onChange;
NSInteger seen = -1;

void look() {
    const NSInteger now = NSPasteboard.generalPasteboard.changeCount;
    if (now == seen) return;
    seen = now;
    if (onChange) onChange();
}

} // namespace

// The system tells nobody of a change: the pasteboard's count of them is looked at as the app comes
// to the front, and each second while it's there
@interface BinEyePasteboardWatch : NSObject {
    NSTimer* _timer;
}
- (void)start;
- (void)stop;
@end

@implementation BinEyePasteboardWatch
- (void)start {
    [self stop];
    look();
    _timer = [NSTimer timerWithTimeInterval:1
                                     target:self
                                   selector:@selector(tick)
                                   userInfo:nil
                                    repeats:YES];
    _timer.tolerance = 0.25;
    [NSRunLoop.mainRunLoop addTimer:_timer forMode:NSRunLoopCommonModes];
}
- (void)tick {
    look();
}
- (void)stop {
    [_timer invalidate]; // the run loop has the only reference
    _timer = nil;
}
@end

namespace PasteBindings::System {

namespace {
BinEyePasteboardWatch* watch = nil;
}

// The types alone: asking for what one of them holds may bring up the system's question to the user
void ask(std::function<void(Kind)> told) {
    @autoreleasepool {
        NSPasteboard* board = NSPasteboard.generalPasteboard;
        if ([board availableTypeFromArray:@[ NSPasteboardTypeFileURL ]]) return told(Kind::files);
        const bool text = [board availableTypeFromArray:@[ NSPasteboardTypeString ]] != nil;
        const bool picture =
            [board availableTypeFromArray:@[
                NSPasteboardTypePNG, NSPasteboardTypeTIFF, @"public.jpeg", @"com.compuserve.gif"
            ]] != nil;
        told(text && picture ? Kind::both
             : text          ? Kind::text
             : picture       ? Kind::picture
                             : Kind::none);
    }
}

void follow(std::function<void()> changed) {
    onChange = std::move(changed);
    seen = NSPasteboard.generalPasteboard.changeCount;
    watch = [[BinEyePasteboardWatch alloc] init];
    NSNotificationCenter* center = NSNotificationCenter.defaultCenter;
    [center addObserver:watch
               selector:@selector(start)
                   name:NSApplicationDidBecomeActiveNotification
                 object:nil];
    [center addObserver:watch
               selector:@selector(stop)
                   name:NSApplicationDidResignActiveNotification
                 object:nil];
    if (NSApp.active) [watch start];
}

void unfollow() {
    onChange = nullptr;
    [NSNotificationCenter.defaultCenter removeObserver:watch];
    [watch stop];
    [watch release];
    watch = nil;
}

bool paste(void* view) {
    return [NSApp sendAction:@selector(paste:) to:static_cast<id>(view) from:nil];
}

} // namespace PasteBindings::System

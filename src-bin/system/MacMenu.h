#pragma once

// macOS main menu: the webview fork never installs one (its cocoa backend only creates NSApp,
// its delegate and the window - measured on macOS 26 with the pinned fork), so the app shows no
// menu bar and AppKit never routes the standard key equivalents: in the web view's text fields
// Cmd+C/V/X/A do nothing and Cmd+Q does not quit (only the Dock's Quit / the quit Apple Event
// does). This bridge builds the standard menu once, before the webview is constructed:
//  - BinEye: About, Settings (Cmd+,), Hide (Cmd+H), Hide Others (Opt+Cmd+H), Show All,
//    Quit (Cmd+Q);
//  - Edit: Undo/Redo/Cut/Copy/Paste/Select All, all with the standard responder-chain actions,
//    so they reach the focused text field - WKWebView implements these actions for the web
//    content and enables the items from the page's editor state;
//  - Window: Close (Cmd+W), Minimize, Zoom and the standard window list (NSApp.windowsMenu).
// Settings and Close are the page's (BinEyePageMenuTarget). The BitsMixer page supplies history
// availability while its canvas has focus.
// The other platforms get empty inline versions.

#include <string>
#include <webview.h>

#ifdef __APPLE__

#import <AppKit/AppKit.h>

#include "../infrastructure/Console.h"
#include "../infrastructure/WindowFront.h"

#include <nlohmann/json.hpp>

@interface BinEyeHistoryMenuTarget : NSObject <NSMenuItemValidation> {
@public
    webview::webview* page;
    BOOL canUndo;
    BOOL canRedo;
}
- (void)undo:(id)sender;
- (void)redo:(id)sender;
@end

@implementation BinEyeHistoryMenuTarget
- (BOOL)validateMenuItem:(NSMenuItem*)item {
    return page && (item.action == @selector(undo:) ? canUndo : canRedo);
}
- (void)undo:(id)sender {
    (void)sender;
    if (page && canUndo)
        page->eval("window.dispatchEvent(new CustomEvent('bineye-history', { detail: 'undo' }))");
}
- (void)redo:(id)sender {
    (void)sender;
    if (page && canRedo)
        page->eval("window.dispatchEvent(new CustomEvent('bineye-history', { detail: 'redo' }))");
}
@end

// Settings and Close: what the page has to open and to close, it does itself, as its gear and its
// document's close button. Close never reaches the main window's own close, which ends the app
@interface BinEyePageMenuTarget : NSObject <NSMenuItemValidation> {
@public
    webview::webview* page;
    NSWindow* mainWindow;
    BOOL canOpenSettings;
    BOOL canClose;
}
- (void)openSettings:(id)sender;
- (void)closeFront:(id)sender;
@end

@implementation BinEyePageMenuTarget
// A dialog of the system's is in front, or hangs from the window in front
- (BOOL)isAsking {
    NSWindow* front = [NSApp keyWindow];
    return [NSApp modalWindow] || [front isSheet] || [front attachedSheet] ||
           [mainWindow attachedSheet];
}
- (BOOL)validateMenuItem:(NSMenuItem*)item {
    if (!page || [self isAsking]) return NO;
    if (item.action == @selector(openSettings:)) return canOpenSettings;
    NSWindow* front = [NSApp keyWindow];
    if (front == mainWindow) return canClose;
    return front && ([front styleMask] & NSWindowStyleMaskClosable);
}
- (void)openSettings:(id)sender {
    (void)sender;
    if (!page) return;
    WindowFront::raise(mainWindow);
    page->eval("window.dispatchEvent(new CustomEvent('bineye-menu', { detail: 'settings' }))");
}
- (void)closeFront:(id)sender {
    NSWindow* front = [NSApp keyWindow];
    if (!page || !front) return;
    if (front != mainWindow) {
        [front performClose:sender];
        return;
    }
    page->eval("window.dispatchEvent(new CustomEvent('bineye-menu', { detail: 'close' }))");
}
@end

namespace MacMenu {

namespace impl {

inline BinEyePageMenuTarget* pageTarget = nil;
inline BinEyeHistoryMenuTarget* historyTarget = nil;
inline NSMenuItem* undoItem = nil;
inline NSMenuItem* redoItem = nil;

// A menu item with the standard action and key. Items are autoreleased and kept by the menu.
inline NSMenuItem* addItem(NSMenu* menu, NSString* title, SEL action, NSString* key,
                           NSEventModifierFlags mods) {
    NSMenuItem* item = [menu addItemWithTitle:title action:action keyEquivalent:key];
    item.keyEquivalentModifierMask = mods;
    return item;
}

inline void addSeparator(NSMenu* menu) {
    [menu addItem:[NSMenuItem separatorItem]];
}

} // namespace impl

// Build the menu and set it as NSApp's. The objects live as long as the app: they are kept on
// purpose (no release), which is what a lifetime object like the main menu is.
inline void install(const std::string& appName) {
    [NSApplication sharedApplication];
    if ([NSApp mainMenu]) {
        return; // set up once
    }

    // Else AppKit puts its window tabs in the Window menu, and the app has none
    NSWindow.allowsAutomaticWindowTabbing = NO;

    @autoreleasepool {
        NSString* name = [NSString stringWithUTF8String:appName.c_str()];
        NSMenu* mainMenu = [[NSMenu alloc] init];

        // The app menu: AppKit shows the app name for it regardless of these titles.
        NSMenuItem* appItem = [mainMenu addItemWithTitle:name action:nullptr keyEquivalent:@""];
        NSMenu* appMenu = [[NSMenu alloc] init];
        [appItem setSubmenu:appMenu]; // the menu retains it
        impl::addItem(appMenu, [@"About " stringByAppendingString:name],
                      @selector(orderFrontStandardAboutPanel:), @"", 0);
        impl::addSeparator(appMenu);
        impl::pageTarget = [[BinEyePageMenuTarget alloc] init];
        impl::addItem(appMenu, @"Settings…", @selector(openSettings:), @",",
                      NSEventModifierFlagCommand)
            .target = impl::pageTarget;
        impl::addSeparator(appMenu);
        impl::addItem(appMenu, [@"Hide " stringByAppendingString:name], @selector(hide:), @"h",
                      NSEventModifierFlagCommand);
        impl::addItem(appMenu, @"Hide Others", @selector(hideOtherApplications:), @"h",
                      NSEventModifierFlagCommand | NSEventModifierFlagOption);
        impl::addItem(appMenu, @"Show All", @selector(unhideAllApplications:), @"", 0);
        impl::addSeparator(appMenu);
        impl::addItem(appMenu, [@"Quit " stringByAppendingString:name], @selector(terminate:), @"q",
                      NSEventModifierFlagCommand);

        // Edit: the standard actions, target nil so they travel the responder chain to the
        // focused element in the web view; autoenablesItems (the default) validates them there.
        NSMenuItem* editItem = [mainMenu addItemWithTitle:@"Edit" action:nullptr keyEquivalent:@""];
        NSMenu* editMenu = [[NSMenu alloc] init];
        [editItem setSubmenu:editMenu];
        impl::undoItem =
            impl::addItem(editMenu, @"Undo", @selector(undo:), @"z", NSEventModifierFlagCommand);
        impl::redoItem = impl::addItem(editMenu, @"Redo", @selector(redo:), @"z",
                                       NSEventModifierFlagCommand | NSEventModifierFlagShift);
        impl::addSeparator(editMenu);
        impl::addItem(editMenu, @"Cut", @selector(cut:), @"x", NSEventModifierFlagCommand);
        impl::addItem(editMenu, @"Copy", @selector(copy:), @"c", NSEventModifierFlagCommand);
        impl::addItem(editMenu, @"Paste", @selector(paste:), @"v", NSEventModifierFlagCommand);
        impl::addItem(editMenu, @"Select All", @selector(selectAll:), @"a",
                      NSEventModifierFlagCommand);

        // Window: Minimize, Zoom and the window list AppKit maintains in windowsMenu.
        NSMenuItem* windowItem =
            [mainMenu addItemWithTitle:@"Window" action:nullptr keyEquivalent:@""];
        NSMenu* windowMenu = [[NSMenu alloc] init];
        [windowItem setSubmenu:windowMenu];
        impl::addItem(windowMenu, @"Close", @selector(closeFront:), @"w",
                      NSEventModifierFlagCommand)
            .target = impl::pageTarget;
        impl::addItem(windowMenu, @"Minimize", @selector(performMiniaturize:), @"m",
                      NSEventModifierFlagCommand);
        impl::addItem(windowMenu, @"Zoom", @selector(performZoom:), @"", 0);
        [NSApp setWindowsMenu:windowMenu];

        [NSApp setMainMenu:mainMenu];
    }
    fmtprintln("[Mac] Installed the main menu: {}, Edit, Window", appName);
}

inline void bindPage(webview::webview& w) {
    if (!impl::pageTarget) return;
    impl::pageTarget->page = &w;
    if (auto window = w.window(); window.ok())
        impl::pageTarget->mainWindow = static_cast<NSWindow*>(window.value());
    w.bind(
        "__appMenu",
        [&w](std::string seq, std::string args, void*) {
            const auto state = nlohmann::json::parse(args, nullptr, false);
            if (!state.is_array() || state.size() != 2 || !state[0].is_boolean() ||
                !state[1].is_boolean()) {
                w.resolve(seq, 1, R"("invalid menu state")");
                return;
            }
            impl::pageTarget->canOpenSettings = state[0].get<bool>();
            impl::pageTarget->canClose = state[1].get<bool>();
            w.resolve(seq, 0, "null");
        },
        nullptr);
}

/// The items stay, and can't act: their target lives as long as the menu
inline void detachPage() {
    if (impl::pageTarget) impl::pageTarget->page = nullptr;
}

inline void bindHistory(webview::webview& w) {
    if (!impl::undoItem || !impl::redoItem) return;
    impl::historyTarget = [[BinEyeHistoryMenuTarget alloc] init];
    impl::historyTarget->page = &w;
    w.bind(
        "__bmHistoryMenu",
        [&w](std::string seq, std::string args, void*) {
            // A message still in the queue when the app quits is delivered after detachHistory
            if (!impl::historyTarget) return;
            const auto state = nlohmann::json::parse(args, nullptr, false);
            if (!state.is_array() || state.size() != 3 || !state[0].is_boolean() ||
                !state[1].is_boolean() || !state[2].is_boolean()) {
                w.resolve(seq, 1, R"("invalid Edit menu state")");
                return;
            }
            impl::historyTarget->canUndo = state[1].get<bool>();
            impl::historyTarget->canRedo = state[2].get<bool>();
            id target = state[0].get<bool>() ? nil : impl::historyTarget;
            impl::undoItem.target = target;
            impl::redoItem.target = target;
            w.resolve(seq, 0, "null");
        },
        nullptr);
}

inline void detachHistory() {
    if (!impl::historyTarget) return;
    impl::undoItem.target = nil;
    impl::redoItem.target = nil;
    [impl::historyTarget release];
    impl::historyTarget = nil;
}

} // namespace MacMenu

#else // !__APPLE__

namespace MacMenu {
// Windows and Linux keep the menu-less window; the app's own menus are the only menus.
inline void install(const std::string&) {}
inline void bindPage(webview::webview&) {}
inline void detachPage() {}
inline void bindHistory(webview::webview&) {}
inline void detachHistory() {}
} // namespace MacMenu

#endif

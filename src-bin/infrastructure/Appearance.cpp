// httplib.h (through HostStorage.h) before webview.h: on Linux GTK brings X11's `Success` macro,
// which breaks httplib's Error::Success
#include "HostStorage.h"
#include "Appearance.h"
#include "StoredAppearance.h"
#include "../../src-shared/cpp/running/whole_file.h"
#include "../utils/BindingGuard.h"

#include <string>

#ifdef _WIN32
#include <windows.h>
#include <WebView2.h>
#include <wrl/client.h>
#endif

namespace Appearance {

// On the UI thread only
static Choice choice = Choice::System;
static bool light = false;

#ifdef _WIN32
// Windows' own setting for apps. The other systems' windows show a page from their first frame, so
// there the page tells
static bool systemIsLight() {
    DWORD value = 1;
    DWORD size = sizeof(value);
    RegGetValueW(HKEY_CURRENT_USER,
                 L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
                 L"AppsUseLightTheme", RRF_RT_REG_DWORD, nullptr, &value, &size);
    return value != 0;
}

// The empty document before the page's, the scroll bars and WebView2's own menus: in Windows' dark
// mode they are dark whatever the window's colour is, unless the profile says otherwise
static void applyToView(webview::webview& w) {
    using Microsoft::WRL::ComPtr;
    auto controller = w.browser_controller();
    if (!controller.ok()) return;
    ComPtr<ICoreWebView2> view;
    static_cast<ICoreWebView2Controller*>(controller.value())->get_CoreWebView2(&view);
    ComPtr<ICoreWebView2_13> view13;
    if (!view || FAILED(view.As(&view13))) return;
    ComPtr<ICoreWebView2Profile> profile;
    if (FAILED(view13->get_Profile(&profile))) return;
    profile->put_PreferredColorScheme(
        choice == Choice::Light  ? COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT
        : choice == Choice::Dark ? COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK
                                 : COREWEBVIEW2_PREFERRED_COLOR_SCHEME_AUTO);
}
#else
static bool systemIsLight() {
    return false;
}
static void applyToView(webview::webview&) {}
#endif

void prepare() {
    std::string storage;
    // A missing file is a first start, which follows the system
    bineye::running::readWhole(HostStorage::directory() / HostStorage::FILE_NAME, storage);
    choice = choiceIn(storage);
    light = choice == Choice::Light || (choice == Choice::System && systemIsLight());
}

unsigned int background() {
    return light ? BINEYE_APP_BGCOLOR_LIGHT : BINEYE_APP_BGCOLOR;
}

void registerBindings(webview::webview& w) {
    applyToView(w);
    BindingGuard::bindGuarded(w, "showAppearance", [&w](const std::string& args) -> std::string {
        choice = choiceNamed(BindingGuard::firstText(args).value_or(""));
        light = BindingGuard::textAt(args, 1) == "light";
        applyToView(w);
        return R"({"success":true})";
    });
}

} // namespace Appearance

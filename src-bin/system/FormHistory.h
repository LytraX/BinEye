#pragma once

// WebView2 keeps what is typed into a page's fields in its profile, to offer it again, also of
// fields that ask it not to with autocomplete="off": keys and passwords typed on a sheet among
// them. BinEye never offers it, so it's turned off, and what it has by then is cleared. The profile
// keeps the setting, and the sidebars' windows have the same one. The other platforms' web views
// have no such history and get an empty inline version.

#include <webview.h>

#ifdef _WIN32

#include <windows.h>
#include <WebView2.h>
#include <wrl/client.h>

namespace FormHistory {

/// Before the page is loaded
inline void turnOff(webview::webview& w) {
    using Microsoft::WRL::ComPtr;
    const auto controller = w.browser_controller();
    if (!controller.ok()) return;
    ComPtr<ICoreWebView2> view;
    static_cast<ICoreWebView2Controller*>(controller.value())->get_CoreWebView2(&view);
    ComPtr<ICoreWebView2_13> view13;
    if (!view || FAILED(view.As(&view13))) return;
    ComPtr<ICoreWebView2Profile> profile;
    ComPtr<ICoreWebView2Profile6> profile6;
    if (FAILED(view13->get_Profile(&profile)) || FAILED(profile.As(&profile6))) return;
    BOOL isKept = FALSE;
    ComPtr<ICoreWebView2Profile2> profile2;
    if (SUCCEEDED(profile6->get_IsGeneralAutofillEnabled(&isKept)) && isKept &&
        SUCCEEDED(profile.As(&profile2)))
        profile2->ClearBrowsingData(static_cast<COREWEBVIEW2_BROWSING_DATA_KINDS>(
                                        COREWEBVIEW2_BROWSING_DATA_KINDS_GENERAL_AUTOFILL |
                                        COREWEBVIEW2_BROWSING_DATA_KINDS_PASSWORD_AUTOSAVE),
                                    nullptr);
    profile6->put_IsGeneralAutofillEnabled(FALSE);
    profile6->put_IsPasswordAutosaveEnabled(FALSE);
}

} // namespace FormHistory

#else

namespace FormHistory {
inline void turnOff(webview::webview&) {}
} // namespace FormHistory

#endif

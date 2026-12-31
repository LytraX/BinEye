#pragma once

// WebView2 keeps what is typed into a page's fields in its profile, to offer it again, also of
// fields that ask it not to with autocomplete="off": keys and passwords typed on a sheet among
// them. BinEye never offers it, so it's turned off, and what it has by then is cleared. The profile
// keeps the setting, and the sidebars' windows have the same one. The clearing goes on in the
// background and is lost when BinEye is closed meanwhile, so a file in the profile says that it was
// done; without it, the next start clears again. The other platforms' web views have no such
// history and get an empty inline version.

#include <webview.h>

#ifdef _WIN32

#include <windows.h>
#include <WebView2.h>
#include <filesystem>
#include <fstream>
#include <objbase.h>
#include <system_error>
#include <wrl/client.h>
#include <wrl/event.h>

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
    profile6->put_IsGeneralAutofillEnabled(FALSE);
    profile6->put_IsPasswordAutosaveEnabled(FALSE);

    LPWSTR path = nullptr;
    ComPtr<ICoreWebView2Profile2> profile2;
    if (FAILED(profile->get_ProfilePath(&path)) || FAILED(profile.As(&profile2))) return;
    const auto done = std::filesystem::path(path) / L"BinEye form history cleared";
    CoTaskMemFree(path);
    std::error_code ec;
    if (std::filesystem::exists(done, ec)) return;
    profile2->ClearBrowsingData(
        static_cast<COREWEBVIEW2_BROWSING_DATA_KINDS>(
            COREWEBVIEW2_BROWSING_DATA_KINDS_GENERAL_AUTOFILL |
            COREWEBVIEW2_BROWSING_DATA_KINDS_PASSWORD_AUTOSAVE),
        Microsoft::WRL::Callback<ICoreWebView2ClearBrowsingDataCompletedHandler>(
            [done](HRESULT result) -> HRESULT {
                if (SUCCEEDED(result)) std::ofstream{done};
                return S_OK;
            })
            .Get());
}

} // namespace FormHistory

#else

namespace FormHistory {
inline void turnOff(webview::webview&) {}
} // namespace FormHistory

#endif

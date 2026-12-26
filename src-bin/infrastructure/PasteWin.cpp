#include "PasteBindings.h"

#include <windows.h>

#include <WebView2.h>

namespace PasteBindings::System {

namespace {

constexpr wchar_t kClass[] = L"BinEyeClipboard";
constexpr UINT_PTR kSettled = 1;
HWND listener = nullptr;
std::function<void()> onChange;

LRESULT CALLBACK listenerProc(HWND window, UINT message, WPARAM wParam, LPARAM lParam) {
    if (message == WM_CLIPBOARDUPDATE) {
        // A copy may empty the clipboard first and fill it after: it's told once
        SetTimer(window, kSettled, 50, nullptr);
        return 0;
    }
    if (message == WM_TIMER && wParam == kSettled) {
        KillTimer(window, kSettled);
        if (onChange) onChange();
        return 0;
    }
    return DefWindowProcW(window, message, wParam, lParam);
}

} // namespace

// None of these opens the clipboard. The system says it has the other forms of a text and of a
// picture too, which it makes itself
void ask(std::function<void(Kind)> told) {
    static const UINT png = RegisterClipboardFormatW(L"PNG");
    static const UINT html = RegisterClipboardFormatW(L"HTML Format");
    static const UINT ofPage = RegisterClipboardFormatW(L"Chromium Web Custom MIME Data Format");
    told(kindOf(IsClipboardFormatAvailable(CF_HDROP), IsClipboardFormatAvailable(CF_UNICODETEXT),
                IsClipboardFormatAvailable(CF_DIB) || IsClipboardFormatAvailable(png),
                IsClipboardFormatAvailable(html) && IsClipboardFormatAvailable(ofPage)));
}

void follow(std::function<void()> changed) {
    onChange = std::move(changed);
    WNDCLASSEXW cls{sizeof cls};
    cls.lpfnWndProc = listenerProc;
    cls.hInstance = GetModuleHandleW(nullptr);
    cls.lpszClassName = kClass;
    RegisterClassExW(&cls);
    listener = CreateWindowExW(0, kClass, nullptr, 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr,
                               cls.hInstance, nullptr);
    if (listener) AddClipboardFormatListener(listener);
}

void unfollow() {
    if (listener) DestroyWindow(listener); // its listening ends with it
    listener = nullptr;
    onChange = nullptr;
}

// The browser's own editing command, as Ctrl+V gives it, by no key: one sent to the window would
// come with the Shift or the Alt that the user holds
bool paste(void* view) {
    ICoreWebView2* core = nullptr;
    auto* controller = static_cast<ICoreWebView2Controller*>(view);
    if (FAILED(controller->get_CoreWebView2(&core)) || !core) return false;
    const HRESULT hr = core->CallDevToolsProtocolMethod(
        L"Input.dispatchKeyEvent", LR"({"type":"rawKeyDown","commands":["paste"]})", nullptr);
    core->Release();
    return SUCCEEDED(hr);
}

} // namespace PasteBindings::System

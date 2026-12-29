// BitsMixer on WebView2: the SharedBuffer (E), the measured route: 0.40 ms per 64 KB window.
// The host creates one buffer, posts it to the page once, and gives its file mapping to every
// engine (EngineHost::setSharedRegion). The engine writes each window straight into the page's
// slot; nothing is copied by the host, and nothing large crosses the bind.
#ifdef _WIN32

#include "Routes.h"

#include "EngineHost.h"

#include <WebView2.h>
#include <shellapi.h>
#include <shlobj.h>
#include <wrl.h>

#pragma comment(lib, "shell32.lib")

namespace BitsMixerRoutes {

namespace {

// 64 MiB: the page cuts it into its own slots (the client's maxPiece is one slot)
constexpr uint64_t kSharedSize = 64ull << 20;

ICoreWebView2SharedBuffer* g_buffer = nullptr; // lives as long as the app

template <typename T>
struct Com {
    T* p = nullptr;
    ~Com() {
        if (p) p->Release();
    }
    T** put() { return &p; }
    T* operator->() const { return p; }
    explicit operator bool() const { return p != nullptr; }
};

std::string utf8Of(const wchar_t* wide) {
    const int n = WideCharToMultiByte(CP_UTF8, 0, wide, -1, nullptr, 0, nullptr, nullptr);
    std::string s(static_cast<size_t>(n > 0 ? n : 1), '\0');
    if (n > 0) WideCharToMultiByte(CP_UTF8, 0, wide, -1, s.data(), n, nullptr, nullptr);
    s.pop_back();
    return s;
}

} // namespace

const char* routeName() {
    return "shared-buffer";
}

void prepareScheme(const BitsMixerBindings::Options&) {}

bool initSharedBuffer(webview::webview& w, uint64_t& size, std::string& error) {
    auto ctlResult = w.browser_controller();
    if (!ctlResult.ok()) {
        error = "no WebView2 controller";
        return false;
    }
    auto* ctl = static_cast<ICoreWebView2Controller*>(ctlResult.value());
    Com<ICoreWebView2> wv;
    Com<ICoreWebView2_2> wv2;
    Com<ICoreWebView2_17> wv17;
    Com<ICoreWebView2Environment> env;
    Com<ICoreWebView2Environment12> env12;
    if (FAILED(ctl->get_CoreWebView2(wv.put())) || !wv ||
        FAILED(wv->QueryInterface(IID_PPV_ARGS(wv2.put()))) ||
        FAILED(wv2->get_Environment(env.put())) ||
        FAILED(env->QueryInterface(IID_PPV_ARGS(env12.put()))) ||
        FAILED(wv->QueryInterface(IID_PPV_ARGS(wv17.put())))) {
        error = "this WebView2 runtime has no SharedBuffer API (it needs 1.0.1661 or later)";
        return false;
    }
    if (!g_buffer) {
        if (FAILED(env12->CreateSharedBuffer(kSharedSize, &g_buffer)) || !g_buffer) {
            g_buffer = nullptr;
            error = "CreateSharedBuffer failed";
            return false;
        }
        HANDLE mapping = nullptr;
        if (FAILED(g_buffer->get_FileMappingHandle(&mapping)) || !mapping) {
            error = "the SharedBuffer has no file mapping";
            return false;
        }
        // The host keeps the buffer, so the handle stays valid; each engine gets a duplicate
        bineye::bitsmixer::host::EngineHost::instance().setSharedRegion(
            reinterpret_cast<intptr_t>(mapping), kSharedSize);
    }
    // Posted again on each call: a reloaded page gets the same buffer
    if (FAILED(wv17->PostSharedBufferToScript(
            g_buffer, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE, L"{\"bineyeBm\":1}"))) {
        error = "PostSharedBufferToScript failed";
        return false;
    }
    size = kSharedSize;
    return true;
}

void listenForFiles(webview::webview& w, std::function<void(std::vector<std::string>)> posted) {
    auto controller = w.browser_controller();
    if (!controller.ok()) return;
    Com<ICoreWebView2> view;
    static_cast<ICoreWebView2Controller*>(controller.value())->get_CoreWebView2(view.put());
    if (!view) return;
    using Handler = ICoreWebView2WebMessageReceivedEventHandler;
    auto onMessage = [posted = std::move(posted)](ICoreWebView2*,
                                                  ICoreWebView2WebMessageReceivedEventArgs* args) {
        Com<ICoreWebView2WebMessageReceivedEventArgs2> args2;
        Com<ICoreWebView2ObjectCollectionView> objects;
        if (FAILED(args->QueryInterface(IID_PPV_ARGS(args2.put()))) ||
            FAILED(args2->get_AdditionalObjects(objects.put())) || !objects)
            return S_OK;
        UINT32 count = 0;
        objects->get_Count(&count);
        std::vector<std::string> paths(count);
        for (UINT32 i = 0; i < count; ++i) {
            Com<IUnknown> object;
            Com<ICoreWebView2File> file;
            wchar_t* path = nullptr;
            if (FAILED(objects->GetValueAtIndex(i, object.put())) || !object ||
                FAILED(object->QueryInterface(IID_PPV_ARGS(file.put()))) ||
                FAILED(file->get_Path(&path)) || !path)
                continue;
            paths[i] = utf8Of(path);
            CoTaskMemFree(path);
        }
        if (count) posted(std::move(paths));
        return S_OK;
    };
    EventRegistrationToken token;
    view->add_WebMessageReceived(Microsoft::WRL::Callback<Handler>(std::move(onMessage)).Get(),
                                 &token);
}

bool revealInFileManager(const std::string& utf8Path, bool folder, std::string& error) {
    int n = MultiByteToWideChar(CP_UTF8, 0, utf8Path.c_str(), -1, nullptr, 0);
    if (n <= 0) {
        error = "not a path";
        return false;
    }
    std::wstring wide(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, utf8Path.c_str(), -1, wide.data(), n);
    if (folder) {
        const DWORD attributes = GetFileAttributesW(wide.c_str());
        if (attributes == INVALID_FILE_ATTRIBUTES || !(attributes & FILE_ATTRIBUTE_DIRECTORY)) {
            error = "the folder isn't there";
            return false;
        }
    }
    // On the UI thread, whose apartment the webview initialized; a thread without one gets its own
    HRESULT co = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    PIDLIST_ABSOLUTE item = ILCreateFromPathW(wide.c_str());
    HRESULT hr = E_FAIL;
    if (item && folder) {
        SHELLEXECUTEINFOW open{};
        open.cbSize = sizeof(open);
        open.fMask = SEE_MASK_IDLIST | SEE_MASK_FLAG_NO_UI;
        open.lpVerb = L"explore";
        open.lpIDList = item;
        open.nShow = SW_SHOWNORMAL;
        hr = ShellExecuteExW(&open) ? S_OK : HRESULT_FROM_WIN32(GetLastError());
    } else if (item) {
        hr = SHOpenFolderAndSelectItems(item, 0, nullptr, 0);
    }
    if (item) ILFree(item);
    if (SUCCEEDED(co)) CoUninitialize();
    if (!item) {
        error = folder ? "the folder isn't there" : "the file isn't there";
        return false;
    }
    if (FAILED(hr)) {
        error = "Explorer didn't open (" + std::to_string(static_cast<long>(hr)) + ")";
        return false;
    }
    return true;
}

} // namespace BitsMixerRoutes

#endif

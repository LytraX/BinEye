#pragma once

#include <webview.h>

class IconManager {
public:
    static void setIcon(webview::webview& w);
    /// A window's icon, by its native handle (HWND, NSWindow*, GtkWidget*)
    static void setIcon(void* nativeWindow);

private:
#ifdef _WIN32
    static void setWindowsIcon(void* nativeWindow);
#endif

#ifdef __APPLE__
    static void setMacOSIcon(void* nativeWindow);
#endif

#ifdef __linux__
    static void setLinuxIcon(void* nativeWindow);
#endif
};


#pragma once

#include <webview.h>

class IconManager {
public:
    static void setIcon(webview::webview& w);

private:
#ifdef _WIN32
    static void setWindowsIcon(webview::webview& w);
#endif

#ifdef __APPLE__
    static void setMacOSIcon(webview::webview& w);
#endif

#ifdef __linux__
    static void setLinuxIcon(webview::webview& w);
#endif
};


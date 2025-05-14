#include <fmt/core.h>
#include <webview.h>

int main()
{
    fmt::print("Hello New World!\n");

    webview::webview w(true, nullptr);
    w.set_title("Bineye");
    w.set_size(800, 600, WEBVIEW_HINT_NONE);
    w.navigate("https://lytrax.io");
    w.run();

    return 0;
}

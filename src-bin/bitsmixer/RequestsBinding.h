#pragma once
// bmRequests: the service that sends (src-bin/requests/RequestService.h) between the page, the
// engine's values and this device's own folder. C++17
#include <string>
#include <webview.h>

namespace BitsMixerBindings {

void bindRequests(webview::webview& w, const std::string& version);
/// Before the webview goes: what is under way is cancelled, and nothing reaches the page any more
void detachRequests();

} // namespace BitsMixerBindings

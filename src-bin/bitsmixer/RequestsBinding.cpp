// HostStorage.h (and with it httplib.h) before webview.h: on Linux, webview.h pulls in gdkx.h and
// Xlib.h, whose macros None and Success break httplib.h when it's parsed after them
#include "../infrastructure/HostStorage.h"

#include "RequestsBinding.h"

#include "../../src-shared/cpp/bineye/secrets/json_text.h"
#include "../requests/RequestService.h"
#include "../requests/Transfer.h"
#include "EngineHost.h"
#include "EngineValue.h"

#include <cstdlib>
#include <functional>
#include <mutex>
#include <thread>

namespace BitsMixerBindings {

namespace {

using bineye::bitsmixer::host::EngineHost;
using bineye::requests::RequestService;
using bineye::requests::Surroundings;
namespace json = bineye::secrets::json;

struct Page {
    std::mutex mutex;
    webview::webview* window = nullptr;
};
Page& page() {
    static auto* const it = new Page();
    return *it;
}

// On the window's own thread, and only while it's here: what is queued when it goes is still run,
// with its browser gone
void onPage(const std::function<void(webview::webview&)>& tell) {
    const std::lock_guard lock(page().mutex);
    if (!page().window) return;
    page().window->dispatch([tell] {
        webview::webview* window = nullptr;
        {
            const std::lock_guard itsLock(page().mutex);
            window = page().window;
        }
        if (window) tell(*window);
    });
}

std::string& userAgent() {
    static auto* const it = new std::string();
    return *it;
}

// For the app's whole life: a request is answered on a thread that the window doesn't wait for
RequestService& service() {
    static auto* const it = [] {
        auto& host = EngineHost::instance();
        Surroundings around;
        around.owner = [&host](const std::string& doc, const std::string& docPath) {
            return host.documentOwner(doc, docPath);
        };
        around.value = [&host](const std::string& node, const std::string& port, uint64_t most,
                               const bineye::requests::Cancel& cancel) {
            return bineye::bitsmixer::host::engineValue(host, node, port, most, cancel);
        };
        around.pathOf = [&host](const std::string& file) { return host.pathOf(file); };
        around.giveFile = [&host](std::string_view bytes, std::string_view more) {
            const std::string given = host.giveBytes(bytes, more);
            const auto reply = json::members(given);
            return reply && json::get(*reply, "ok") == "true" ? given : std::string();
        };
        around.onProgress = [](const std::string& progress) {
            onPage([progress](webview::webview& window) {
                window.eval("window.onBmRequestProgress && window.onBmRequestProgress(" + progress +
                            ")");
            });
        };
        around.userAgent = userAgent();
        auto* made = new RequestService(
            HostStorage::directory() / "bitsmixer" / "request-approvals.json", std::move(around));
        host.setFollowers([made] { made->startPage(); },
                          [made](const std::string& from, const std::string& to) {
                              made->copyApprovals(from, to);
                          });
        return made;
    }();
    return *it;
}

// macOS ends the app inside exit(), where main never reaches detach(). Registered behind libcurl's
// own end, so that no request is under way any more when that runs
void endAtExit() {
    static const bool isSet = bineye::requests::setUp() && !std::atexit([] { service().end(); });
    (void)isSet;
}

} // namespace

void bindRequests(webview::webview& w, const std::string& version) {
    userAgent() = "BinEye/" + version;
    service();
    {
        const std::lock_guard lock(page().mutex);
        page().window = &w;
    }
    w.bind(
        "bmRequests",
        [](const std::string& id, const std::string& req, void*) {
            std::thread([id, req] {
                endAtExit();
                const auto arguments = json::items(req);
                const std::string reply = service().answer(
                    arguments && !arguments->empty() ? arguments->front() : std::string_view());
                onPage([id, reply](webview::webview& window) { window.resolve(id, 0, reply); });
            }).detach();
        },
        nullptr);
}

void detachRequests() {
    {
        const std::lock_guard lock(page().mutex);
        page().window = nullptr;
    }
    service().end();
}

} // namespace BitsMixerBindings

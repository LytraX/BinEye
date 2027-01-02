// HostStorage.h (and with it httplib.h) before Bindings.h: on Linux, Bindings.h's webview.h pulls
// in gdkx.h and Xlib.h, whose macros None and Success break httplib.h when it's parsed after them
#include "../infrastructure/HostStorage.h"

#include "Bindings.h"

#include "../secrets/DeviceSecrets.h"
#include "../../src-shared/cpp/bineye/secrets/json_text.h"
#include "EngineHost.h"
#include "Links.h"
#include "RequestsBinding.h"
#include "Process.h"
#include "Routes.h"

#include <json-c/json.h>
#include <lent.h>

#include <atomic>
#include <deque>
#include <cstdlib>
#include <filesystem>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>

namespace BitsMixerBindings {

namespace {

// The first argument of a binding call (the page passes one JSON value), as JSON text
std::string firstArg(const std::string& req) {
    json_object* arr = json_tokener_parse(req.c_str());
    std::string out = "null";
    if (arr && json_object_get_type(arr) == json_type_array && json_object_array_length(arr) > 0) {
        json_object* v = json_object_array_get_idx(arr, 0);
        out = v ? json_object_to_json_string_ext(v, JSON_C_TO_STRING_PLAIN) : "null";
    }
    if (arr) json_object_put(arr);
    return out;
}

std::string firstString(const std::string& req) {
    json_object* arr = json_tokener_parse(req.c_str());
    std::string out;
    if (arr && json_object_get_type(arr) == json_type_array && json_object_array_length(arr) > 0) {
        json_object* v = json_object_array_get_idx(arr, 0);
        if (v && json_object_get_type(v) == json_type_string) out = json_object_get_string(v);
    }
    if (arr) json_object_put(arr);
    return out;
}

std::string errorJson(const std::string& code, const std::string& message) {
    json_object* e = json_object_new_object();
    json_object_object_add(e, "code", json_object_new_string(code.c_str()));
    json_object_object_add(e, "message", json_object_new_string(message.c_str()));
    json_object* r = json_object_new_object();
    json_object_object_add(r, "ok", json_object_new_boolean(false));
    json_object_object_add(r, "error", e);
    std::string s = json_object_to_json_string_ext(r, JSON_C_TO_STRING_PLAIN);
    json_object_put(r);
    return s;
}

// The files of __bmGivenFiles. `chosen`: the user dropped or pasted them, and picked them by it, as
// by a dialog. Of others only the paths are told, and no disk is asked: it's called at each element
// a drag comes over, on the UI thread. "" is one of no file
std::string givenJson(const std::vector<std::string>& paths, bool chosen = true) {
    json_object* files = json_object_new_array();
    for (const auto& given : paths) {
        const std::string path = chosen ? bineye::lent::placeOf(given) : given;
        const auto p = std::filesystem::u8path(path);
        const auto name = p.filename().u8string();
        json_object* one = json_object_new_object();
        json_object_object_add(one, "path", json_object_new_string(path.c_str()));
        json_object_object_add(
            one, "name", json_object_new_string(std::string(name.begin(), name.end()).c_str()));
        json_object_array_add(files, one);
        if (!chosen) continue;
        std::error_code ec;
        const auto here = std::filesystem::u8path(bineye::lent::openable(path));
        const bool folder = std::filesystem::is_directory(here, ec);
        if (!folder) approveHandedFile(path);
        const auto size = folder ? 0 : std::filesystem::file_size(here, ec);
        json_object_object_add(one, "folder", json_object_new_boolean(folder));
        json_object_object_add(one, "size",
                               json_object_new_int64(ec ? 0 : static_cast<int64_t>(size)));
        json_object_object_add(
            one, "temporary",
            json_object_new_boolean(!folder && bineye::bitsmixer::links::isTemporary(path)));
    }
    json_object* o = json_object_new_object();
    json_object_object_add(o, "ok", json_object_new_boolean(true));
    json_object_object_add(o, "files", files);
    std::string s = json_object_to_json_string_ext(o, JSON_C_TO_STRING_PLAIN);
    json_object_put(o);
    return s;
}

std::mutex testMu;
TestHandler testHandler;
std::shared_ptr<std::atomic<bool>> g_alive;

// The secrets on this device, for the app's whole life. Their requests are answered on threads that
// the window doesn't wait for, so an answer goes to it only while it's here
bineye::secrets::DeviceSecrets& deviceSecrets() {
    static auto* const secrets = [] {
        auto& host = bineye::bitsmixer::host::EngineHost::instance();
        auto* made = new bineye::secrets::DeviceSecrets(
            HostStorage::directory(), bineye::secrets::systemKey(),
            {[&host](const std::string& doc, const std::string& docPath) {
                 return host.deviceSecrets(doc, docPath);
             },
             [&host](const std::string& doc, const std::string& docPath, const std::string& id,
                     bool isAllowed) {
                 return host.allowDeviceSecret(doc, docPath, id, isAllowed);
             }});
        // macOS ends the app inside exit(), where main never reaches detach()
        std::atexit([] { deviceSecrets().end(); });
        return made;
    }();
    return *secrets;
}

struct SecretsPage {
    std::mutex mu;
    webview::webview* window = nullptr;
};
SecretsPage& secretsPage() {
    static auto* const page = new SecretsPage();
    return *page;
}

void bindDeviceSecrets(webview::webview& w) {
    bineye::bitsmixer::host::EngineHost::instance().setSecretIds(
        [](const std::vector<std::string>& names) { return deviceSecrets().idsOf(names); });
    {
        std::lock_guard<std::mutex> l(secretsPage().mu);
        secretsPage().window = &w;
    }
    w.bind(
        "bmDeviceSecrets",
        [](const std::string& id, const std::string& req, void*) {
            const auto arguments = bineye::secrets::json::items(req);
            const auto request = bineye::secrets::secretBytes(
                arguments && !arguments->empty() ? arguments->front() : std::string_view());
            std::thread([id, request] {
                const auto answered = deviceSecrets().answer(bineye::secrets::view(request));
                std::string reply(bineye::secrets::view(answered));
                {
                    std::lock_guard<std::mutex> l(secretsPage().mu);
                    if (secretsPage().window) secretsPage().window->resolve(id, 0, reply);
                }
                bineye::secrets::wipe(reply.data(), reply.size());
            }).detach();
        },
        nullptr);
}

} // namespace

void detach() {
    detachRequests();
    deviceSecrets().end();
    {
        std::lock_guard<std::mutex> l(secretsPage().mu);
        secretsPage().window = nullptr;
    }
    std::shared_ptr<std::atomic<bool>> alive;
    {
        std::lock_guard<std::mutex> l(testMu);
        alive = g_alive;
        testHandler = nullptr;
    }
    if (alive) alive->store(false);
    bineye::bitsmixer::host::EngineHost::instance().setEventListener({});
}

void setTestHandler(TestHandler handler) {
    std::lock_guard<std::mutex> l(testMu);
    testHandler = std::move(handler);
}

void approvePickedFile(const std::string& dialogResultJson) {
    json_object* o = json_tokener_parse(dialogResultJson.c_str());
    if (!o) return;
    json_object *ok = nullptr, *path = nullptr, *paths = nullptr;
    auto approve = [](json_object* one) {
        if (json_object_get_type(one) == json_type_string)
            bineye::bitsmixer::host::EngineHost::instance().approvePath(
                json_object_get_string(one));
    };
    if (json_object_object_get_ex(o, "success", &ok) && json_object_get_boolean(ok)) {
        if (json_object_object_get_ex(o, "path", &path)) approve(path);
        if (json_object_object_get_ex(o, "paths", &paths) &&
            json_object_get_type(paths) == json_type_array)
            for (size_t i = 0; i < json_object_array_length(paths); ++i)
                approve(json_object_array_get_idx(paths, i));
    }
    json_object_put(o);
}

void approveSaveTarget(const std::string& dialogResultJson) {
    json_object* o = json_tokener_parse(dialogResultJson.c_str());
    if (!o) return;
    json_object *ok = nullptr, *path = nullptr;
    if (json_object_object_get_ex(o, "success", &ok) && json_object_get_boolean(ok) &&
        json_object_object_get_ex(o, "path", &path) &&
        json_object_get_type(path) == json_type_string) {
        bineye::bitsmixer::host::EngineHost::instance().approveSavePath(
            json_object_get_string(path));
    }
    json_object_put(o);
}

void approveHandedFile(const std::string& path) {
    if (!path.empty()) bineye::bitsmixer::host::EngineHost::instance().approvePath(path);
}

// The path a dialog's JSON result has, empty for a cancelled one
static std::string chosenPath(const std::string& dialogResultJson) {
    std::string path;
    json_object* o = json_tokener_parse(dialogResultJson.c_str());
    if (o) {
        json_object *ok = nullptr, *value = nullptr;
        if (json_object_object_get_ex(o, "success", &ok) && json_object_get_boolean(ok) &&
            json_object_object_get_ex(o, "path", &value) &&
            json_object_get_type(value) == json_type_string)
            path = json_object_get_string(value);
        json_object_put(o);
    }
    return path;
}

bool rememberSaveDestination(const std::string& doc, const std::string& docPath,
                             const std::string& node, const std::string& dialogResultJson,
                             bool folder) {
    const std::string path = chosenPath(dialogResultJson);
    return path.empty() || bineye::bitsmixer::host::EngineHost::instance().rememberSaveDestination(
                               doc, docPath, node, path, folder);
}

bool rememberSecretsFile(const std::string& doc, const std::string& docPath,
                         const std::string& dialogResultJson) {
    const std::string path = chosenPath(dialogResultJson);
    return path.empty() ||
           bineye::bitsmixer::host::EngineHost::instance().rememberSecretsFile(doc, docPath, path);
}

std::string secretsFolder(const std::string& doc, const std::string& docPath) {
    return bineye::bitsmixer::host::EngineHost::instance().secretsFolder(doc, docPath);
}

void prepareScheme(const Options& options) {
    BitsMixerRoutes::prepareScheme(options);
}

void registerBindings(webview::webview& w, const Options& options) {
    auto& host = bineye::bitsmixer::host::EngineHost::instance();
    webview::webview* wp = &w;
    {
        // The working copies of documents: beside the storage file, so a test profile's
        // APPDATA (HOME, XDG_DATA_HOME) holds them too
        auto u = (HostStorage::directory() / "bitsmixer" / "work").u8string();
        host.setWorkDir(std::string(u.begin(), u.end()));
        if (bineye::lent::inSandbox())
            bineye::bitsmixer::host::setLockFolder(
                (HostStorage::directory() / "bitsmixer" / "locks").u8string());
    }
    {
        // The chain library, beside them (Library.h)
        auto u = (HostStorage::directory() / "bitsmixer" / "library").u8string();
        host.setLibraryDir(std::string(u.begin(), u.end()));
    }

    bindDeviceSecrets(w);
    bindRequests(w, options.version);

    // Events: from the host's threads to the page, on the UI thread. A dispatched call can still
    // be queued when the window goes (the webview runs its queue in its destructor, after its
    // browser is released): detach() makes those do nothing.
    auto alive = std::make_shared<std::atomic<bool>>(true);
    {
        std::lock_guard<std::mutex> l(testMu);
        g_alive = alive;
    }
    host.setEventListener([wp, alive](const std::string& json) {
        if (!alive->load()) return;
        wp->dispatch([wp, json, alive] {
            if (!alive->load()) return;
            wp->eval("window.__bineyeBm && window.__bineyeBm.onEvent(" + json + ")");
        });
    });

    w.bind(
        "__bmInfo",
        [wp, options](const std::string& id, const std::string&, void*) {
            std::string info = bineye::bitsmixer::host::EngineHost::instance().info();
            json_object* o = json_tokener_parse(info.c_str());
            if (!o) o = json_object_new_object();
            json_object_object_add(o, "ok", json_object_new_boolean(true));
            json_object_object_add(o, "route",
                                   json_object_new_string(BitsMixerRoutes::routeName()));
            json_object_object_add(o, "scheme", json_object_new_string(kScheme));
            json_object_object_add(o, "selfTest", json_object_new_boolean(options.selfTest));
            json_object_object_add(o, "bindings", json_object_new_int(kBindingsVersion));
            std::string s = json_object_to_json_string_ext(o, JSON_C_TO_STRING_PLAIN);
            json_object_put(o);
            wp->resolve(id, 0, s);
        },
        nullptr);

    w.bind(
        "__bmCommand",
        [wp](const std::string& id, const std::string& req, void*) {
            bineye::bitsmixer::host::EngineHost::instance().command(
                firstArg(req), [wp, id](const std::string& reply) { wp->resolve(id, 0, reply); });
        },
        nullptr);

    w.bind(
        "__bmRead",
        [wp](const std::string& id, const std::string& req, void*) {
            std::string arg = firstArg(req);
            json_object* o = json_tokener_parse(arg.c_str());
            int64_t dst = -1, cap = -1;
            json_object* v = nullptr;
            if (o && json_object_object_get_ex(o, "dst", &v)) dst = json_object_get_int64(v);
            if (o && json_object_object_get_ex(o, "cap", &v)) cap = json_object_get_int64(v);
            if (o) json_object_put(o);
            if (dst < 0 || cap <= 0) {
                wp->resolve(id, 0, errorJson("bad-request", "a read needs dst and cap"));
                return;
            }
            bineye::bitsmixer::host::EngineHost::instance().requestShared(
                arg, static_cast<uint64_t>(dst), static_cast<uint64_t>(cap),
                [wp, id](const std::string& reply) { wp->resolve(id, 0, reply); });
        },
        nullptr);

    w.bind(
        "__bmCancel",
        [wp](const std::string& id, const std::string& req, void*) {
            json_object* arr = json_tokener_parse(req.c_str());
            int64_t rid = 0;
            if (arr && json_object_get_type(arr) == json_type_array &&
                json_object_array_length(arr) > 0) {
                rid = json_object_get_int64(json_object_array_get_idx(arr, 0));
            }
            if (arr) json_object_put(arr);
            if (rid > 0)
                bineye::bitsmixer::host::EngineHost::instance().cancel(static_cast<uint64_t>(rid));
            wp->resolve(id, 0, "{\"ok\":true}");
        },
        nullptr);

    w.bind(
        "__bmOpenFile",
        [wp](const std::string& id, const std::string& req, void*) {
            wp->resolve(id, 0,
                        bineye::bitsmixer::host::EngineHost::instance().openFile(firstString(req)));
        },
        nullptr);

    // A reply can come from another thread (the chain library's operations) after the window has
    // started to go: it reaches the page only while `alive`, checked again on the UI thread, as the
    // events are (detach() clears it before the host's shutdown() waits for those threads)
    w.bind(
        "__bmDocFile",
        [wp, alive](const std::string& id, const std::string& req, void*) {
            bineye::bitsmixer::host::EngineHost::instance().docFile(
                firstArg(req), [wp, id, alive](const std::string& reply) {
                    if (!alive->load()) return;
                    wp->dispatch([wp, id, reply, alive] {
                        if (alive->load()) wp->resolve(id, 0, reply);
                    });
                });
        },
        nullptr);

    // Show in folder: the host checks it knows the path (EngineHost, `known`), then the platform's
    // file manager opens on the UI thread (Routes.h)
    w.bind(
        "__bmReveal",
        [wp](const std::string& id, const std::string& req, void*) {
            std::string arg = firstArg(req);
            json_object* o = json_tokener_parse(arg.c_str());
            if (!o || json_object_get_type(o) != json_type_object) {
                if (o) json_object_put(o);
                wp->resolve(
                    id, 0,
                    errorJson("bad-request", "a reveal is { path, doc?, docPath?, folder? }"));
                return;
            }
            json_object* path = nullptr;
            std::string p;
            if (json_object_object_get_ex(o, "path", &path) &&
                json_object_get_type(path) == json_type_string) {
                p = json_object_get_string(path);
            }
            json_object* asked = nullptr;
            const bool folder =
                json_object_object_get_ex(o, "folder", &asked) && json_object_get_boolean(asked);
            json_object_object_add(o, "op", json_object_new_string("known"));
            std::string known = json_object_to_json_string_ext(o, JSON_C_TO_STRING_PLAIN);
            json_object_put(o);
            bineye::bitsmixer::host::EngineHost::instance().docFile(
                known, [wp, id, p, folder](const std::string& reply) {
                    json_object* r = json_tokener_parse(reply.c_str());
                    json_object* ok = nullptr;
                    bool known =
                        r && json_object_object_get_ex(r, "ok", &ok) && json_object_get_boolean(ok);
                    if (r) json_object_put(r);
                    if (!known) {
                        wp->resolve(id, 0, reply);
                        return;
                    }
                    wp->dispatch([wp, id, p, folder] {
                        std::string error;
                        if (BitsMixerRoutes::revealInFileManager(p, folder, error)) {
                            wp->resolve(id, 0, "{\"ok\":true}");
                        } else {
                            wp->resolve(id, 0, errorJson("unavailable", error));
                        }
                    });
                });
        },
        nullptr);

#if defined(__linux__) || defined(__APPLE__)
    // The files of a drag or of the clipboard: the page isn't given them, or not where they are
    w.bind(
        "__bmGivenFiles",
        [wp, alive](const std::string& id, const std::string& req, void*) {
            using BitsMixerRoutes::Given;
            const auto asked = firstString(req);
            const auto from = asked == "clipboard" ? Given::clipboard
                              : asked == "drop"    ? Given::drop
                                                   : Given::drag;
            // A drag may only pass over the window
            const bool chosen = from != Given::drag;
            BitsMixerRoutes::givenFiles(
                from, [wp, id, alive, chosen](const std::vector<std::string>& got) {
                    if (alive->load()) wp->resolve(id, 0, givenJson(got, chosen));
                });
        },
        nullptr);
#elif defined(_WIN32)
    // The files the page has just posted. It posts them and asks in one go, and the calls come in
    // that order: the first of the lists is the one asked for
    auto posted = std::make_shared<std::deque<std::vector<std::string>>>();
    BitsMixerRoutes::listenForFiles(
        w, [posted](std::vector<std::string> paths) { posted->push_back(std::move(paths)); });
    w.bind(
        "__bmGivenFiles",
        [wp, posted](const std::string& id, const std::string&, void*) {
            std::vector<std::string> paths;
            if (!posted->empty()) {
                paths = std::move(posted->front());
                posted->pop_front();
            }
            wp->resolve(id, 0, givenJson(paths));
        },
        nullptr);
#endif

    w.bind(
        "__bmSharedInit",
        [wp](const std::string& id, const std::string&, void*) {
            std::string error;
            uint64_t size = 0;
            if (BitsMixerRoutes::initSharedBuffer(*wp, size, error)) {
                wp->resolve(id, 0, "{\"ok\":true,\"size\":" + std::to_string(size) + "}");
            } else {
                wp->resolve(id, 0, errorJson("unavailable", error));
            }
        },
        nullptr);

    if (options.selfTest) {
        w.bind(
            "__bmTest",
            [wp](const std::string& id, const std::string& req, void*) {
                std::string arg = firstArg(req);
                json_object* o = json_tokener_parse(arg.c_str());
                std::string op;
                json_object* v = nullptr;
                if (o && json_object_object_get_ex(o, "op", &v) &&
                    json_object_get_type(v) == json_type_string) {
                    op = json_object_get_string(v);
                }
                if (o) json_object_put(o);
                TestHandler h;
                {
                    std::lock_guard<std::mutex> l(testMu);
                    h = testHandler;
                }
                if (!h) {
                    wp->resolve(id, 0, errorJson("refused", "no self-test"));
                    return;
                }
                h(op, arg,
                  [wp, id](int status, const std::string& json) { wp->resolve(id, status, json); });
            },
            nullptr);
    }
}

} // namespace BitsMixerBindings

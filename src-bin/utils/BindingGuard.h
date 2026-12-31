#pragma once

// The safe way to register a webview binding.
//
// The webview fork's synchronous bind() (core/include/webview/detail/engine_base.hh) wraps the
// callback in `resolve(id, 0, fn(req))` without any try/catch: an exception that leaves a binding
// body reaches std::terminate and fail-fast kills the process (H1: a link with a refused
// scheme threw in openExternalUrl and took the whole app down, exit 0xc0000409). So no exception
// may leave a binding callback, and every binding of the host is registered through bindGuarded()
// below.
//
// The contract with the page (docs/en/architecture/HOST.md#bindings):
// - expected failures stay result objects: the body returns { "success": false, "error": code }
//   and the promise resolves;
// - anything the body throws (or a body that fails unexpectedly) rejects the promise with
//   { "error": "<message>" } - the async bind() form answers with status 1, which the fork's
//   page script turns into promise.reject(result). The message is free text for the console and
//   for the page's own handling; the app shows a short snack when a link cannot be opened
//   (src-app/ui/markdown-links.tsx).

#include <cstddef>
#include <functional>
#include <json-c/json.h>
#include <optional>
#include <string>
#include <utility>
#include <webview.h>

namespace BindingGuard {

// The rejection value: { "error": "<message>" }. The page script parses the result as JSON before
// it rejects, so a plain string would turn into the parser's own error and lose the message.
inline std::string errorJson(const std::string& message) {
    json_object* obj = json_object_new_object();
    json_object_object_add(obj, "error", json_object_new_string(message.c_str()));
    std::string result(json_object_to_json_string(obj));
    json_object_put(obj);
    return result;
}

/// An argument of a binding's call (`args`, a JSON list), when it's a text
inline std::optional<std::string> textAt(const std::string& args, std::size_t at) {
    json_object* list = json_tokener_parse(args.c_str());
    std::optional<std::string> text;
    if (list && json_object_get_type(list) == json_type_array &&
        json_object_array_length(list) > at) {
        json_object* argument = json_object_array_get_idx(list, at);
        if (argument && json_object_get_type(argument) == json_type_string)
            text = json_object_get_string(argument);
    }
    if (list) json_object_put(list);
    return text;
}

inline std::optional<std::string> firstText(const std::string& args) {
    return textAt(args, 0);
}

/**
 * Registers `body` under `name` so that no exception can leave it: the body's return value
 * resolves the promise (status 0, exactly like the synchronous bind), any exception rejects it
 * with errorJson() (status 1). A body signals failure by throwing - that is how
 * ExternalUrlBindings reports a refused URL - and stays free of the marshalling.
 */
template <typename Fn>
inline void bindGuarded(webview::webview& w, const std::string& name, Fn body) {
    w.bind(
        name,
        // The webview outlives its bindings (both live as long as main()'s window), so the
        // captured reference is alive whenever the callback runs.
        [&w, name, body = std::move(body)](const std::string& id, const std::string& req,
                                           void* /*arg*/) {
            std::string result;
            int status = 0;
            try {
                result = body(req);
            } catch (const std::exception& error) {
                status = 1;
                result = errorJson(error.what());
            } catch (...) {
                status = 1;
                result = errorJson("Unexpected error in " + name);
            }
            w.resolve(id, status, result);
        },
        nullptr);
}

// Answers an async binding: callable once, from any thread (webview's resolve dispatches to the UI
// thread)
using Done = std::function<void(const std::string&)>;

/**
 * As bindGuarded, for a body that answers later: it gets the request and a Done, which resolves
 * the promise (status 0) when it's called, from any thread. A throw from the body itself rejects
 * the promise as bindGuarded does; the body must call Done exactly once otherwise. The open
 * dialog answers so, from its own thread at the press of Open.
 */
template <typename Fn>
inline void bindGuardedAsync(webview::webview& w, const std::string& name, Fn body) {
    w.bind(
        name,
        [&w, name, body = std::move(body)](const std::string& id, const std::string& req,
                                           void* /*arg*/) {
            try {
                body(req, Done([&w, id](const std::string& result) { w.resolve(id, 0, result); }));
            } catch (const std::exception& error) {
                w.resolve(id, 1, errorJson(error.what()));
            } catch (...) {
                w.resolve(id, 1, errorJson("Unexpected error in " + name));
            }
        },
        nullptr);
}

} // namespace BindingGuard

// The update check's request on Linux: libsoup 3, which WebKitGTK already brings, with a main
// context of its own on the calling thread. The desktop's proxy settings and the system's
// certificates apply (GIO). A session has no cookie jar and no cache unless one is added.
#ifdef __linux__

#include "UpdateRequest.h"

#include <vector>

#include <libsoup/soup.h>

namespace UpdateRequest {

namespace {

struct Exchange {
    GMainLoop* loop = nullptr;
    GCancellable* cancellable = nullptr;
    SoupMessage* message = nullptr;
    GInputStream* stream = nullptr;
    Answer answer;
    bool timedOut = false;
    std::vector<char> buffer = std::vector<char>(16 * 1024);
};

void finish(Exchange* exchange, Answer::End end) {
    exchange->answer.end = exchange->timedOut ? Answer::End::TimedOut : end;
    g_main_loop_quit(exchange->loop);
}

void onRead(GObject*, GAsyncResult* result, gpointer data);

void readMore(Exchange* exchange) {
    g_input_stream_read_async(exchange->stream, exchange->buffer.data(), exchange->buffer.size(),
                              G_PRIORITY_DEFAULT, exchange->cancellable, onRead, exchange);
}

void onRead(GObject*, GAsyncResult* result, gpointer data) {
    auto* exchange = static_cast<Exchange*>(data);
    const gssize count = g_input_stream_read_finish(exchange->stream, result, nullptr);
    if (count < 0) {
        finish(exchange, Answer::End::Failed);
        return;
    }
    if (count == 0) {
        finish(exchange, Answer::End::Answered);
        return;
    }
    std::string& body = exchange->answer.body;
    body.append(exchange->buffer.data(), static_cast<std::size_t>(count));
    if (body.size() > MAX_BODY) {
        body.clear();
        finish(exchange, Answer::End::TooLong);
        return;
    }
    readMore(exchange);
}

void onAnswer(GObject* source, GAsyncResult* result, gpointer data) {
    auto* exchange = static_cast<Exchange*>(data);
    exchange->stream = soup_session_send_finish(SOUP_SESSION(source), result, nullptr);
    if (!exchange->stream) {
        finish(exchange, Answer::End::Failed);
        return;
    }
    exchange->answer.status = static_cast<int>(soup_message_get_status(exchange->message));
    if (exchange->answer.status != 200) {
        finish(exchange, Answer::End::Answered);
        return;
    }
    readMore(exchange);
}

void onSent(SoupMessage*, gpointer data) {
    static_cast<Exchange*>(data)->answer.sent = true;
}

gboolean onTimeLimit(gpointer data) {
    auto* exchange = static_cast<Exchange*>(data);
    exchange->timedOut = true;
    g_cancellable_cancel(exchange->cancellable);
    return G_SOURCE_CONTINUE;
}

} // namespace

Answer fetch(const Address& address, const std::string& userAgent, Cancellation& cancellation) {
    Exchange exchange;
    exchange.message = soup_message_new("GET", address.url().c_str());
    if (!exchange.message) return exchange.answer;
    soup_message_add_flags(exchange.message, SOUP_MESSAGE_NO_REDIRECT);
    soup_message_headers_replace(soup_message_get_request_headers(exchange.message), "Accept",
                                 "application/json");
    g_signal_connect(exchange.message, "wrote-headers", G_CALLBACK(onSent), &exchange);

    GMainContext* context = g_main_context_new();
    g_main_context_push_thread_default(context);
    exchange.loop = g_main_loop_new(context, FALSE);
    exchange.cancellable = g_cancellable_new();

    // No Accept-Language, and no content decoder, which would add Accept-Encoding
    SoupSession* session = soup_session_new_with_options("user-agent", userAgent.c_str(),
                                                         "accept-language-auto", FALSE, nullptr);
    soup_session_remove_feature_by_type(session, SOUP_TYPE_CONTENT_DECODER);

    GSource* limit = g_timeout_source_new_seconds(static_cast<guint>(TIME_LIMIT.count()));
    g_source_set_callback(limit, onTimeLimit, &exchange, nullptr);
    g_source_attach(limit, context);

    cancellation.onCancel([&exchange] { g_cancellable_cancel(exchange.cancellable); });
    soup_session_send_async(session, exchange.message, G_PRIORITY_DEFAULT, exchange.cancellable,
                            onAnswer, &exchange);
    g_main_loop_run(exchange.loop);
    cancellation.onCancel(nullptr);
    if (cancellation.cancelled()) exchange.answer.end = Answer::End::Cancelled;

    g_source_destroy(limit);
    g_source_unref(limit);
    g_clear_object(&exchange.stream);
    soup_session_abort(session);
    // What the session still has to close, closed in its own context
    while (g_main_context_iteration(context, FALSE)) {
    }
    g_object_unref(session);
    g_object_unref(exchange.message);
    g_object_unref(exchange.cancellable);
    g_main_loop_unref(exchange.loop);
    g_main_context_pop_thread_default(context);
    g_main_context_unref(context);
    return exchange.answer;
}

} // namespace UpdateRequest

#endif

#include "PasteBindings.h"

#include <gtk/gtk.h>
#include <webkit2/webkit2.h>

#include <memory>
#include <string_view>

namespace PasteBindings::System {

namespace {

std::function<void()> onChange;
gulong following = 0;

constexpr guint kSlowMs = 1000;

struct Question {
    std::function<void(Kind)> told;
    /// The timer that says `unknown` meanwhile; 0 once it has
    guint slow = 0;
};

GtkClipboard* clipboard() {
    return gtk_clipboard_get(GDK_SELECTION_CLIPBOARD);
}

/// As this web view names a page's own type, or a Chromium browser beside it
bool hasNodes(const GdkAtom* targets, gint count) {
    bool html = false;
    bool ofPage = false;
    for (gint i = 0; i < count; i++) {
        const std::unique_ptr<gchar, decltype(&g_free)> name(gdk_atom_name(targets[i]), g_free);
        const std::string_view target(name.get());
        if (target == "text/html") html = true;
        if (target == "org.webkitgtk.WebKit.custom-pasteboard-data" ||
            target == "chromium/x-web-custom-data")
            ofPage = true;
    }
    return html && ofPage;
}

} // namespace

// The answer comes from the program that has the clipboard, after the call. One that hangs gives
// none: GTK waits half a minute for it, then has no forms to tell either, as with nothing copied
void ask(std::function<void(Kind)> told) {
    auto* question = new Question{std::move(told)};
    question->slow = g_timeout_add(
        kSlowMs,
        [](gpointer p) -> gboolean {
            auto* question = static_cast<Question*>(p);
            question->slow = 0;
            question->told(Kind::unknown);
            return G_SOURCE_REMOVE;
        },
        question);
    gtk_clipboard_request_targets(
        clipboard(),
        [](GtkClipboard*, GdkAtom* targets, gint count, gpointer p) {
            const std::unique_ptr<Question> question(static_cast<Question*>(p));
            if (question->slow) g_source_remove(question->slow);
            if (!targets || count <= 0)
                return question->told(question->slow ? Kind::none : Kind::unknown);
            question->told(kindOf(
                gtk_targets_include_uri(targets, count), gtk_targets_include_text(targets, count),
                gtk_targets_include_image(targets, count, FALSE), hasNodes(targets, count)));
        },
        question);
}

void follow(std::function<void()> changed) {
    onChange = std::move(changed);
    following = g_signal_connect(clipboard(), "owner-change",
                                 G_CALLBACK(+[](GtkClipboard*, GdkEvent*, gpointer) {
                                     if (onChange) onChange();
                                 }),
                                 nullptr);
}

void unfollow() {
    if (following) g_signal_handler_disconnect(clipboard(), following);
    following = 0;
    onChange = nullptr;
}

bool paste(void* view) {
    webkit_web_view_execute_editing_command(WEBKIT_WEB_VIEW(view), WEBKIT_EDITING_COMMAND_PASTE);
    return true;
}

} // namespace PasteBindings::System

#include "PasteBindings.h"

#include <gtk/gtk.h>
#include <webkit2/webkit2.h>

#include <memory>

namespace PasteBindings::System {

namespace {

std::function<void()> onChange;
gulong following = 0;

GtkClipboard* clipboard() {
    return gtk_clipboard_get(GDK_SELECTION_CLIPBOARD);
}

} // namespace

// The answer comes from the program that has the clipboard, after the call
void ask(std::function<void(Kind)> told) {
    using Told = decltype(told);
    gtk_clipboard_request_targets(
        clipboard(),
        [](GtkClipboard*, GdkAtom* targets, gint count, gpointer p) {
            std::unique_ptr<Told> told(static_cast<Told*>(p));
            if (!targets || count <= 0) return (*told)(Kind::none);
            if (gtk_targets_include_uri(targets, count)) return (*told)(Kind::files);
            const bool text = gtk_targets_include_text(targets, count);
            const bool picture = gtk_targets_include_image(targets, count, FALSE);
            (*told)(text&& picture ? Kind::both
                    : text         ? Kind::text
                    : picture      ? Kind::picture
                                   : Kind::none);
        },
        new Told(std::move(told)));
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

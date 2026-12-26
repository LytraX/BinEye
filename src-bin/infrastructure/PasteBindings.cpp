#include "PasteBindings.h"
#include "../utils/BindingGuard.h"

#include <memory>
#include <string>

namespace PasteBindings {

namespace {

// By the window: what is asked can be answered after it's gone
std::shared_ptr<bool> alive;
Kind lastTold = Kind::unknown;

const char* nameOf(Kind kind) {
    switch (kind) {
    case Kind::none:
        return "none";
    case Kind::files:
        return "files";
    case Kind::picture:
        return "picture";
    case Kind::text:
        return "text";
    case Kind::both:
        return "both";
    case Kind::unknown:
        break;
    }
    return "unknown";
}

} // namespace

void registerBindings(webview::webview& w) {
    alive = std::make_shared<bool>(true);

    BindingGuard::bindGuardedAsync(
        w, "clipboardKind", [](const std::string&, const BindingGuard::Done& done) {
            System::ask([done, open = alive](Kind kind) {
                if (!*open) return;
                lastTold = kind;
                done(std::string("{\"success\":true,\"kind\":\"") + nameOf(kind) + "\"}");
            });
        });

    BindingGuard::bindGuarded(w, "pasteClipboard", [&w](const std::string&) {
        const auto view = w.browser_controller();
        const bool pasted = view.ok() && System::paste(view.value());
        return std::string(pasted ? "{\"success\":true}" : "{\"success\":false}");
    });

    System::follow([&w] {
        System::ask([&w, open = alive](Kind kind) {
            if (!*open || kind == lastTold) return;
            lastTold = kind;
            w.eval(std::string("window.bineye && window.bineye.clipboard && "
                               "window.bineye.clipboard('") +
                   nameOf(kind) + "')");
        });
    });
}

void shutdown() {
    if (alive) *alive = false;
    System::unfollow();
}

} // namespace PasteBindings

#include "PasteBindings.h"
#include "../utils/BindingGuard.h"

#include <memory>
#include <string>

namespace PasteBindings {

namespace {

// By the window: what is asked can be answered after it's gone
std::shared_ptr<bool> alive;
Questions questions;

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
    case Kind::nodes:
        return "nodes";
    case Kind::unknown:
        break;
    }
    return "unknown";
}

void tell(webview::webview& w, Kind kind) {
    w.eval(std::string("window.bineye && window.bineye.clipboard && window.bineye.clipboard('") +
           nameOf(kind) + "')");
}

} // namespace

void registerBindings(webview::webview& w) {
    alive = std::make_shared<bool>(true);

    BindingGuard::bindGuardedAsync(
        w, "clipboardKind", [&w](const std::string&, const BindingGuard::Done& done) {
            const int question = questions.ask();
            System::ask([&w, done, question, answered = false, open = alive](Kind kind) mutable {
                if (!*open) return;
                const bool last = questions.isLast(question, kind);
                if (answered) {
                    if (last) tell(w, kind);
                    return;
                }
                answered = true;
                done(std::string("{\"success\":true,\"kind\":\"") + nameOf(questions.told()) +
                     "\"}");
            });
        });

    BindingGuard::bindGuarded(w, "pasteClipboard", [&w](const std::string&) {
        const auto view = w.browser_controller();
        const bool pasted = view.ok() && System::paste(view.value());
        return std::string(pasted ? "{\"success\":true}" : "{\"success\":false}");
    });

    System::follow([&w] {
        const int question = questions.ask();
        System::ask([&w, question, open = alive](Kind kind) {
            if (*open && questions.isLast(question, kind)) tell(w, kind);
        });
    });
}

void shutdown() {
    if (alive) *alive = false;
    System::unfollow();
}

} // namespace PasteBindings

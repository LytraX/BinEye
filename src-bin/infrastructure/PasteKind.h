#pragma once

// What the clipboard has, for the page's Paste command, and which answer about it counts. Without a
// window or a system in it, for its test

namespace PasteBindings {

/// `unknown`: the system doesn't tell, or not yet
enum class Kind { unknown, none, files, picture, text, both, nodes };

/// By the forms that the clipboard's content has. `nodes`: HTML with a page's own type beside it,
/// as the app's page copies its nodes; other programs' HTML has a text or a picture too
inline Kind kindOf(bool files, bool text, bool picture, bool nodes) {
    if (files) return Kind::files;
    if (text) return picture ? Kind::both : Kind::text;
    if (picture) return Kind::picture;
    return nodes ? Kind::nodes : Kind::none;
}

/// The questions to the system, and its last answer. A program that hangs with the
/// clipboard answers late: after another copy its answer is of what isn't there any more
class Questions {
public:
    int ask() { return ++last; }

    /// Whether the page is to be told: an answer to the last question. Of the same kind as before
    /// too, as it's another copy: the page may have found nothing in the one before
    bool isLast(int question, Kind kind) {
        if (question != last) return false;
        known = kind;
        return true;
    }

    Kind told() const { return known; }

private:
    int last = 0;
    Kind known = Kind::unknown;
};

} // namespace PasteBindings

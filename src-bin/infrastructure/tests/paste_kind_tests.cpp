// What the clipboard has for the page's Paste command, and which answer counts (PasteKind.h). Built
// only when asked for (`--target paste-kind-tests`), never shipped
#include "../PasteKind.h"
#include <cstdio>

using namespace PasteBindings;

static int failures = 0;

static void check(const char* what, bool right) {
    if (right) return;
    ++failures;
    std::printf("FAIL %s\n", what);
}

int main() {
    check("files, with their names and an icon", kindOf(true, true, true, true) == Kind::files);
    check("a text with a picture of it", kindOf(false, true, true, false) == Kind::both);
    check("a text", kindOf(false, true, false, true) == Kind::text);
    check("a picture", kindOf(false, false, true, true) == Kind::picture);
    check("nodes", kindOf(false, false, false, true) == Kind::nodes);
    check("nothing a sheet takes", kindOf(false, false, false, false) == Kind::none);

    Questions questions;
    const int first = questions.ask();
    check("not known at the start", questions.told() == Kind::unknown);
    check("an answer is told", questions.isLast(first, Kind::text));
    check("another copy of the same kind too", questions.isLast(questions.ask(), Kind::text));

    const int hanging = questions.ask();
    check("no answer yet is told", questions.isLast(hanging, Kind::unknown));
    const int second = questions.ask();
    check("a newer copy's answer", questions.isLast(second, Kind::picture));
    check("the older one's comes too late", !questions.isLast(hanging, Kind::none));
    check("and changes nothing", questions.told() == Kind::picture);
    std::printf(failures ? "%d failed\n" : "paste-kind-tests: all right\n", failures);
    return failures ? 1 : 0;
}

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
    check("files, with their names and an icon", kindOf(true, true, true) == Kind::files);
    check("a text with a picture of it", kindOf(false, true, true) == Kind::both);
    check("a text", kindOf(false, true, false) == Kind::text);
    check("a picture", kindOf(false, false, true) == Kind::picture);
    check("nothing a sheet takes", kindOf(false, false, false) == Kind::none);

    Questions questions;
    const int first = questions.ask();
    check("not known at the start", questions.told() == Kind::unknown);
    check("an answer is news", questions.isNews(first, Kind::text));
    check("the same again isn't", !questions.isNews(first, Kind::text));

    const int hanging = questions.ask();
    check("no answer yet is news", questions.isNews(hanging, Kind::unknown));
    const int second = questions.ask();
    check("a newer copy's answer", questions.isNews(second, Kind::picture));
    check("the older one's comes too late", !questions.isNews(hanging, Kind::none));
    check("and changes nothing", questions.told() == Kind::picture);
    std::printf(failures ? "%d failed\n" : "paste-kind-tests: all right\n", failures);
    return failures ? 1 : 0;
}

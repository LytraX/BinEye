// Settings' *Appearance* read from the text of storage.json (StoredAppearance.h). Built only when
// asked for (`--target stored-appearance-tests`), never shipped
#include "../StoredAppearance.h"
#include <cstdio>

using Appearance::Choice;

static int failures = 0;

static void check(const char* what, const std::string& storage, Choice expected) {
    if (Appearance::choiceIn(storage) == expected) return;
    ++failures;
    std::printf("FAIL %s\n", what);
}

int main() {
    check("no file", "", Choice::System);
    check("a file with nothing in it", "{}", Choice::System);
    check("a file of a version with only the dark look", R"({"bineye.lastTool":"words"})",
          Choice::Dark);
    check("light", R"({"bineye.lastTool":"words","joy-mode":"light"})", Choice::Light);
    check("dark", R"({"joy-mode":"dark","bineye.lastTool":"words"})", Choice::Dark);
    check("system", R"({"joy-mode":"system"})", Choice::System);
    check("another name", R"({"joy-mode":"sepia"})", Choice::System);
    check("the key inside a value", R"({"session":"{\"joy-mode\":\"light\"}","joy-mode":"dark"})",
          Choice::Dark);
    check("the key only inside a value", R"({"session":"{\"joy-mode\":\"light\"}"})", Choice::Dark);
    check("a file cut in the value", R"({"joy-mode":"li)", Choice::System);
    std::printf(failures ? "%d failed\n" : "stored-appearance-tests: all right\n", failures);
    return failures ? 1 : 0;
}

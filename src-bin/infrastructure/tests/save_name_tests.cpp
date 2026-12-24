// The names the save dialogs give (SaveName.h). Built only when asked for
// (`--target save-name-tests`), never shipped
#include "../SaveName.h"
#include <cstdio>

static int failures = 0;

static void check(const std::string& got, const std::string& wanted) {
    if (got == wanted) return;
    ++failures;
    std::printf("FAIL %s, not %s\n", got.c_str(), wanted.c_str());
}

int main() {
    const std::string sheet = "bitsmixer.bineye", words = "words.bineye";
    const auto name = SaveName::complete;
    check(name("typed", sheet), "typed.bitsmixer.bineye");
    check(name("typed.bineye", sheet), "typed.bitsmixer.bineye");
    check(name("typed.bitsmixer", sheet), "typed.bitsmixer.bineye");
    check(name("typed.bitsmixer.bineye", sheet), "typed.bitsmixer.bineye");
    check(name("Typed.BitsMixer.BINEYE", sheet), "Typed.BitsMixer.BINEYE");
    check(name("typed.BINEYE", sheet), "typed.bitsmixer.bineye");
    check(name("typed.words.bineye", sheet), "typed.bitsmixer.bineye");
    check(name("typed.bitsmixer.bineye", words), "typed.words.bineye");
    check(name("typed.words", words), "typed.words.bineye");
    // Not an ending: a version, a sentence, letters that aren't a file type's, a dot at the end
    check(name("typed v1.2", sheet), "typed v1.2.bitsmixer.bineye");
    check(name("2026.12.24", words), "2026.12.24.words.bineye");
    check(name("Mr. Smith's sheet", sheet), "Mr. Smith's sheet.bitsmixer.bineye");
    check(name("\xCE\xB1.\xCE\xB2", sheet), "\xCE\xB1.\xCE\xB2.bitsmixer.bineye");
    check(name("typed.", sheet), "typed.bitsmixer.bineye");
    check(name(".hidden", sheet), ".hidden.bitsmixer.bineye");
    // Typed on purpose
    check(name("typed.json", sheet), "typed.json");
    check(name("typed.7z", words), "typed.7z");
    // An export's
    check(name("Sheet 1", "png"), "Sheet 1.png");
    check(name("Sheet 1.PNG", "png"), "Sheet 1.PNG");
    check(name("Sheet 1.bineye", "png"), "Sheet 1.bineye");
    check(name("Sheet 1", ""), "Sheet 1");
    check(name("", sheet), "");
    check(SaveName::completePath("/home/a.b/typed", sheet), "/home/a.b/typed.bitsmixer.bineye");
#ifdef _WIN32
    check(SaveName::completePath("C:\\a.b\\typed.bineye", words), "C:\\a.b\\typed.words.bineye");
#endif
    check(std::to_string(SaveName::stemLength("typed.bitsmixer.bineye", sheet)), "5");
    check(std::to_string(SaveName::stemLength("typed.json", sheet)), "10");
    std::printf(failures ? "%d failed\n" : "save-name-tests: all right\n", failures);
    return failures ? 1 : 0;
}

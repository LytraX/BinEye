// bineye-cli: BinEye's command line. Its commands are the script's
// (src-shared/typescript/headless/commands)
#include "run_script.h"

#include <string>
#include <vector>

#ifdef _WIN32
#include <filesystem>

// The arguments as Windows has them: `char` ones lose what the machine's code page can't hold
int wmain(int argc, wchar_t** argv) {
    std::vector<std::string> arguments;
    for (int i = 1; i < argc; ++i) {
        const std::u8string text = std::filesystem::path(argv[i]).u8string();
        arguments.emplace_back(text.begin(), text.end());
    }
    return bineye::headless::runScript("main", arguments, "bineye-cli");
}
#else
int main(int argc, char** argv) {
    return bineye::headless::runScript("main", {argv + 1, argv + argc}, "bineye-cli");
}
#endif

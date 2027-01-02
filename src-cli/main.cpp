// bineye-cli: BinEye's command line. Its commands are the script's
// (src-shared/typescript/headless/commands)
#include "run_script.h"

#include "../src-bin/secrets/ReadStores.h"

#include <string>
#include <vector>

#ifdef _WIN32
#include <filesystem>
#endif

// Only this program has the way to them, and the app's `--mcp` is started without
static int run(const std::vector<std::string>& arguments) {
    const auto deviceSecrets = [](std::string_view request) {
        bineye::secrets::ReadStores stores(bineye::secrets::storePlaces());
        return std::string(bineye::secrets::view(stores.answer(request)));
    };
    return bineye::headless::runScript("main", arguments, "bineye-cli", deviceSecrets);
}

#ifdef _WIN32
// The arguments as Windows has them: `char` ones lose what the machine's code page can't hold
int wmain(int argc, wchar_t** argv) {
    std::vector<std::string> arguments;
    for (int i = 1; i < argc; ++i) {
        const std::u8string text = std::filesystem::path(argv[i]).u8string();
        arguments.emplace_back(text.begin(), text.end());
    }
    return run(arguments);
}
#else
int main(int argc, char** argv) {
    return run({argv + 1, argv + argc});
}
#endif

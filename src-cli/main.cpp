// bineye-cli: BinEye's command line. `run <document>` prints the document's named outputs as JSON;
// the exit code is 0 when all of them have a value, else 1.
#include "script_host.h"

#include <cmrc/cmrc.hpp>

#include <cstdio>
#include <exception>
#include <string>
#include <string_view>
#include <vector>

#ifdef _WIN32
#include <fcntl.h>
#include <filesystem>
#include <io.h>
#endif

CMRC_DECLARE(bineye_cli);

namespace {

int runCommand(const std::vector<std::string>& arguments) {
    if (arguments.size() != 2 || arguments[0] != "run") {
        std::fputs("usage: bineye-cli run <document>\n", stderr);
        return 2;
    }
    try {
        const auto file = cmrc::bineye_cli::get_filesystem().open("cli.js");
        bineye::cli::ScriptHost host;
        host.load(std::string_view(file.begin(), file.size()));
        const auto [text, exitCode] = host.run(arguments[1]);
        std::fwrite(text.data(), 1, text.size(), stdout);
        return exitCode;
    } catch (const std::exception& e) {
        std::fprintf(stderr, "bineye-cli: %s\n", e.what());
        return 1;
    }
}

} // namespace

#ifdef _WIN32
// The arguments as Windows has them: `char` ones lose what the machine's code page can't hold
int wmain(int argc, wchar_t** argv) {
    // The output's line ends are its own on every system
    _setmode(_fileno(stdout), _O_BINARY);
    std::vector<std::string> arguments;
    for (int i = 1; i < argc; ++i) {
        const std::u8string text = std::filesystem::path(argv[i]).u8string();
        arguments.emplace_back(text.begin(), text.end());
    }
    return runCommand(arguments);
}
#else
int main(int argc, char** argv) {
    return runCommand({argv + 1, argv + argc});
}
#endif

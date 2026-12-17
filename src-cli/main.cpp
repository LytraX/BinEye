// bineye-cli: BinEye's command line. `run <document>` prints the document's named outputs as JSON;
// the exit code is 0 when all of them have a value, 1 when one has none, 3 when the document can't
// be read.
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
#else
#include <pthread.h>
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
        // A full disk or a closed pipe shows at the flush, after the program would have said 0
        if (std::fwrite(text.data(), 1, text.size(), stdout) != text.size() ||
            std::fflush(stdout) != 0) {
            std::fputs("bineye-cli: the output can't be written\n", stderr);
            return 1;
        }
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
struct Run {
    std::vector<std::string> arguments;
    int exitCode = 1;
};

int main(int argc, char** argv) {
    // The system decides the main thread's stack, and it's smaller than the script's
    Run run{{argv + 1, argv + argc}};
    const auto body = [](void* at) -> void* {
        Run& its = *static_cast<Run*>(at);
        its.exitCode = runCommand(its.arguments);
        return nullptr;
    };
    pthread_attr_t attributes;
    pthread_t thread;
    if (pthread_attr_init(&attributes) != 0 ||
        pthread_attr_setstacksize(&attributes, bineye::cli::kThreadStack) != 0 ||
        pthread_create(&thread, &attributes, body, &run) != 0) {
        std::fputs("bineye-cli: no thread to run on\n", stderr);
        return 1;
    }
    pthread_join(thread, nullptr);
    return run.exitCode;
}
#endif

// bineye-cli: BinEye's command line. Its commands are the script's
// (src-shared/typescript/headless/commands)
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

// The script knows the commands: here are only the sentences for when it can't say one
int runScript(const std::vector<std::string>& arguments) {
    try {
        const auto file = cmrc::bineye_cli::get_filesystem().open("cli.js");
        bineye::cli::ScriptHost host;
        host.load(std::string_view(file.begin(), file.size()));
        const int exitCode = host.run(arguments);
        if (!host.flushOutput()) {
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
    // Windows would change the line ends, and take a 0x1A in the input for its end
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
    std::vector<std::string> arguments;
    for (int i = 1; i < argc; ++i) {
        const std::u8string text = std::filesystem::path(argv[i]).u8string();
        arguments.emplace_back(text.begin(), text.end());
    }
    return runScript(arguments);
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
        its.exitCode = runScript(its.arguments);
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

#include "run_script.h"

#include "script_host.h"

#include <cmrc/cmrc.hpp>

#include <cstdio>
#include <exception>
#include <optional>
#include <string_view>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <windows.h>
#else
#include <pthread.h>
#endif

CMRC_DECLARE(bineye_headless);

namespace bineye::headless {

namespace {

struct Run {
    const std::string& entry;
    const std::vector<std::string>& arguments;
    const char* program;
    const DeviceSecretsAnswer& deviceSecrets;
    int exitCode = 1;
};

// The script knows the commands: here are only the sentences for when it can't say one
int run(const Run& its) {
    try {
        const auto files = cmrc::bineye_headless::get_filesystem();
        const auto file = files.open("cli.js");
        ScriptHost host;
        host.setResources([files](const std::string& name) -> std::optional<std::string_view> {
            if (name == "cli.js" || !files.is_file(name)) return std::nullopt;
            const auto resource = files.open(name);
            return std::string_view(resource.begin(), resource.size());
        });
        host.setDeviceSecrets(its.deviceSecrets);
        host.load(std::string_view(file.begin(), file.size()));
        const int exitCode = host.run(its.entry, its.arguments);
        if (!host.flushOutput()) {
            std::fprintf(stderr, "%s: the output can't be written\n", its.program);
            return 1;
        }
        return exitCode;
    } catch (const std::exception& e) {
        std::fprintf(stderr, "%s: %s\n", its.program, e.what());
        return 1;
    }
}

} // namespace

// The system decides the main thread's stack, and it's smaller than the script's
int runScript(const std::string& entry, const std::vector<std::string>& arguments,
              const char* program, const DeviceSecretsAnswer& deviceSecrets) {
    Run its{entry, arguments, program, deviceSecrets};
#ifdef _WIN32
    // Windows would change the line ends, and take a 0x1A in the input for its end. A windowed
    // program may have no streams, and then no descriptor either
    for (FILE* stream : {stdin, stdout}) {
        const int descriptor = _fileno(stream);
        if (descriptor >= 0) _setmode(descriptor, _O_BINARY);
    }
    const auto body = [](void* at) -> DWORD {
        Run& run_ = *static_cast<Run*>(at);
        run_.exitCode = run(run_);
        return 0;
    };
    HANDLE thread =
        CreateThread(nullptr, kThreadStack, body, &its, STACK_SIZE_PARAM_IS_A_RESERVATION, nullptr);
    const bool started = thread != nullptr;
    if (started) {
        WaitForSingleObject(thread, INFINITE);
        CloseHandle(thread);
    }
#else
    const auto body = [](void* at) -> void* {
        Run& run_ = *static_cast<Run*>(at);
        run_.exitCode = run(run_);
        return nullptr;
    };
    pthread_attr_t attributes;
    pthread_t thread;
    const bool started = pthread_attr_init(&attributes) == 0 &&
                         pthread_attr_setstacksize(&attributes, kThreadStack) == 0 &&
                         pthread_create(&thread, &attributes, body, &its) == 0;
    if (started) pthread_join(thread, nullptr);
#endif
    if (!started) std::fprintf(stderr, "%s: no thread to run on\n", program);
    return its.exitCode;
}

} // namespace bineye::headless

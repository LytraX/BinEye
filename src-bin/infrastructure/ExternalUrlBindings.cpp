#include "ExternalUrlBindings.h"
#include "../utils/BindingGuard.h"
#include "../utils/StringUtils.h"
#include <json-c/json.h>
#include <string>
#include <stdexcept>

#ifdef _WIN32
#include <windows.h>
#include <shellapi.h>
#elif __APPLE__
#include <CoreFoundation/CoreFoundation.h>
#include <ApplicationServices/ApplicationServices.h>
#elif __linux__
#include <cerrno>
#include <fcntl.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

namespace ExternalUrlBindings {

#if defined(__linux__)
// Starts a program from an argv without a shell and without waiting for it: the classic double
// fork. The grandchild is reparented to init when the middle process exits, so nothing becomes a
// zombie even though we never wait for the launcher itself; waitpid() below only reaps the middle
// process, which exits at once. The pipe write end carries the close-on-exec flag: a successful
// execvp closes it and the read gets 0 bytes, a failed one reports exec's errno. So the result
// says what is knowable here - xdg-open was started (its own exit, long after this returns, says
// whether a browser handled the URL).
static bool spawnWithoutShell(const char* const argv[]) {
    int statusPipe[2];
    if (pipe(statusPipe) != 0) {
        return false;
    }
    if (fcntl(statusPipe[1], F_SETFD, FD_CLOEXEC) == -1) {
        close(statusPipe[0]);
        close(statusPipe[1]);
        return false;
    }

    const pid_t middle = fork();
    if (middle == -1) {
        close(statusPipe[0]);
        close(statusPipe[1]);
        return false;
    }
    if (middle == 0) {
        close(statusPipe[0]);
        const pid_t child = fork();
        if (child == 0) {
            execvp(argv[0], const_cast<char* const*>(argv));
            const int execErrno = errno;
            // write() and _exit() are async-signal-safe: nothing between fork and exec runs
            // anything else in this forked child of the GUI process.
            (void)!write(statusPipe[1], &execErrno, sizeof(execErrno));
            _exit(127);
        }
        _exit(child == -1 ? 1 : 0);
    }

    close(statusPipe[1]);
    int execErrno = 0;
    const ssize_t got = read(statusPipe[0], &execErrno, sizeof(execErrno));
    close(statusPipe[0]);
    int waitStatus = 0;
    while (waitpid(middle, &waitStatus, 0) == -1 && errno == EINTR) {
    }
    return got == 0 && WIFEXITED(waitStatus) && WEXITSTATUS(waitStatus) == 0;
}
#endif

bool openUrlInBrowser(const std::string& url) {
#ifdef _WIN32
    // Windows: ShellExecuteW with the URL converted from UTF-8. The old ShellExecuteA squeezed
    // the UTF-8 bytes through the ANSI code page: a link with characters outside it (é, CJK)
    // opened the wrong address or none (task 68, M4).
    const std::wstring wideUrl = StringUtils::utf8ToWide(url);
    INT_PTR result = (INT_PTR)ShellExecuteW(nullptr, L"open", wideUrl.c_str(), nullptr, nullptr,
                                            SW_SHOWNORMAL);
    return result > 32; // ShellExecute returns > 32 on success
#elif __APPLE__
    // macOS: Use LSOpenCFURLRef
    CFURLRef cfUrl = CFURLCreateWithBytes(
        nullptr,
        (const UInt8*)url.c_str(),
        url.length(),
        kCFStringEncodingUTF8,
        nullptr
    );

    if (!cfUrl) {
        return false;
    }

    OSStatus status = LSOpenCFURLRef(cfUrl, nullptr);
    CFRelease(cfUrl);
    return status == noErr;
#elif __linux__
    // Linux: xdg-open started with an argv, never through a shell. The old code built
    // `system("xdg-open \"<url>\" &")`, and /bin/sh expanded what the URL contained before
    // xdg-open saw it: a markdown link like https://x/$(touch /tmp/pwned) ran code as the user
    // (task 68, H2). With execvp the URL is one literal argument, whatever it holds.
    const char* const argv[] = {"xdg-open", url.c_str(), nullptr};
    return spawnWithoutShell(argv);
#else
    return false;
#endif
}

void registerBindings(webview::webview& w) {
    // Bind: openExternalUrl(url: string) => Promise<null>
    // A throw becomes a rejected promise { error } through the guard (never a crash):
    // HOST.md#bindings. The app catches it in src-app/ui/markdown-links.tsx.
    BindingGuard::bindGuarded(w, "openExternalUrl", [](const std::string& raw) -> std::string {
        // Parse JSON array: ["url"]
        json_object* jarr = json_tokener_parse(raw.c_str());
        if (!jarr || json_object_get_type(jarr) != json_type_array || json_object_array_length(jarr) < 1) {
            if (jarr) json_object_put(jarr);
            throw std::runtime_error("Invalid arguments for openExternalUrl");
        }

        json_object* jurl = json_object_array_get_idx(jarr, 0);
        if (json_object_get_type(jurl) != json_type_string) {
            json_object_put(jarr);
            throw std::runtime_error("URL must be a string");
        }

        std::string url = json_object_get_string(jurl);
        json_object_put(jarr);

        // Basic URL validation: the allowlist is the boundary between "link" and "anything the
        // OS would happily run for us" (isAllowedProtocol).
        if (!isAllowedProtocol(url)) {
            throw std::runtime_error("Invalid URL protocol. Only http://, https://, and mailto: are allowed");
        }

        bool success = openUrlInBrowser(url);

        if (!success) {
            throw std::runtime_error("Failed to open URL in browser");
        }

        // Return empty success response (void promise)
        return "null";
    });
}

} // namespace ExternalUrlBindings

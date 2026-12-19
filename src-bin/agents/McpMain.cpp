#include "McpMain.h"

#include "run_script.h"

#include <cstdio>

#ifdef _WIN32
#include <windows.h>
#else
#include <csignal>
#endif

namespace {

#ifdef _WIN32
// Started from a terminal, a windowed program gets no stream, or a console's that isn't its own
bool given(DWORD stream) {
    const HANDLE handle = GetStdHandle(stream);
    return handle != nullptr && handle != INVALID_HANDLE_VALUE &&
           GetFileType(handle) != FILE_TYPE_UNKNOWN;
}
#endif

} // namespace

int bineyeMcpMain(int argc, char**) {
    if (argc != 2) {
        std::fputs("BinEye: --mcp takes no other argument\n", stderr);
        return 2;
    }
#ifdef _WIN32
    if (!given(STD_INPUT_HANDLE) || !given(STD_OUTPUT_HANDLE)) return 1;
    // A crash ends the session; a box would wait for someone who doesn't know of this process
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
#else
    // A client that closes its side of stdout ends the server through its stdin
    signal(SIGPIPE, SIG_IGN);
#endif
    return bineye::headless::runScript("serveApp", {}, "BinEye");
}

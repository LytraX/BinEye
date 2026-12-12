#pragma once
// BitsMixer's self-test: BinEye --bm-selftest <out.json> (docs/en/architecture/bitsmixer/HOST.md,
// "The self-test"). It ships in every build so the release workflow can run it on each package, and
// nothing in the app's UI reaches it.
//
// It writes a 2 GiB generated file in a scratch folder, opens a hidden page served by the app's
// own server, and that page runs a fixed script against the real engine through the real client
// and route: a chain of Base64 decode, AES-CBC decrypt and Reverse, previews, seeks, an edit, a
// cancel, a kill mid-run, a limit breach, hostile frames, a host of another protocol version, and
// the frame gaps. It writes the results, removes its folder and exits: 0 when every check passed, 1
// when one failed, 2 when the script didn't finish in time.
#include <string>

namespace BmSelfTest {

// True if argv asks for the self-test; `outPath` is its results file
bool requested(int argc, char** argv, std::string& outPath);

// Runs it; returns the process's exit code
int run(const std::string& outPath);

} // namespace BmSelfTest

#pragma once
// Runs the embedded script (src-shared/typescript/headless) with stdin and stdout as they were
// given. C++17 can include it: the app's `--mcp` does.
#include <functional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::headless {

// A request and its answer, both JSON (src-bin/secrets/ReadStores.h)
using DeviceSecretsAnswer = std::function<std::string(std::string_view)>;

// Calls the bundle's function `entry` with the arguments, on a thread with the script's own stack,
// and gives the process's exit code. `program` names the program in the few sentences the script
// can't say itself. `deviceSecrets`: what answers about the secrets kept on this computer; only a
// program that the user runs for itself has it, so a server for an agent is started without
int runScript(const std::string& entry, const std::vector<std::string>& arguments,
              const char* program, const DeviceSecretsAnswer& deviceSecrets = nullptr);

} // namespace bineye::headless

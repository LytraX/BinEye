#pragma once
// Runs the embedded script (src-shared/typescript/headless) with stdin and stdout as they were
// given. C++17 can include it: the app's `--mcp` does.
#include <string>
#include <vector>

namespace bineye::headless {

// Calls the bundle's function `entry` with the arguments, on a thread with the script's own stack,
// and gives the process's exit code. `program` names the program in the few sentences the script
// can't say itself
int runScript(const std::string& entry, const std::vector<std::string>& arguments,
              const char* program);

} // namespace bineye::headless

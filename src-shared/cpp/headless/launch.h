#pragma once
// BinEye started by its own `--mcp`, as a program of the user's and not of the server's: a client
// ends its server with all the processes under it, and some keep them in a job

namespace bineye::headless {

// Starts another process of this executable: as the user does, or `fresh`, with none of the last
// session's documents. False when it couldn't be; whether its window opens is seen by its entry
// (entry.h)
bool startApp(bool fresh);

} // namespace bineye::headless

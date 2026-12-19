#pragma once
// The MCP server's entry point. BinEye started with --mcp by an agent's client runs this instead of
// the app (docs/en/architecture/MCP.md, "In the app"). C++17: bineye.cpp includes it.

// Serves over stdin and stdout until the client closes stdin; returns the process's exit code.
// Opens no window, no log and no server
int bineyeMcpMain(int argc, char** argv);

#pragma once
// BitsMixer: the engine process's entry point. BinEye started with --engine runs this instead of
// the app (docs/en/architecture/bitsmixer/HOST.md, "The engine process"). C++17: bineye.cpp
// includes it; the engine itself is built as C++20 (bineye_bm_engine in CMakeLists.txt).

// Runs the engine on the channel the host gave it; returns the process's exit code
// (bineye::bitsmixer::proto::kExit*). Never touches the app's window, settings or log.
int bmEngineMain(int argc, char** argv);

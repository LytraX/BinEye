#include <filesystem>
#include <fmt/core.h>
#include <iostream>

int main(int argc, char* argv[]) {

    fmt::print("BinEye Development information\n\n");

    fmt::print("Executable path: {}\n", argv[0]);
    fmt::print("Executable path (canonical): {}\n", std::filesystem::canonical(argv[0]).u8string());

    return 0;
}

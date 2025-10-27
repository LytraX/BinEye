#include <filesystem>
#include <fmt/core.h>
#include <iostream>

#include "system/SystemDirectory.h"

int main(int argc, char* argv[]) {

    fmt::print("BinEye Development information\n\n");

    fmt::print("Executable path: {}\n", argv[0]);
    fmt::print("Executable path (canonical): {}\n", std::filesystem::canonical(argv[0]).u8string());
    fmt::print("First argument: {?s}\n\n", (argc > 1) ? argv[1] : "(none)");

    SystemDirectory::setAppIdentifier("io.lytrax.bineye");

    // try {
    //     // Ensure the directory exists
    //     SystemDirectory::ensureExists(SystemDirectory::DirType::AppDataDir);

    //     // Create a file path
    //     std::filesystem::path filePath = SystemDirectory::systemDir(SystemDirectory::DirType::AppDataDir) / "example.txt";

    //     // Open file for writing
    //     std::ofstream outFile(filePath);
    //     if (outFile.is_open()) {
    //         outFile << "This is a sample text written to " << filePath << std::endl;
    //         outFile << "Current time: " << std::time(nullptr) << std::endl;
    //         outFile.close();
    //         std::cout << "Successfully wrote to file: " << filePath << std::endl;
    //     } else {
    //         std::cerr << "Failed to open file for writing: " << filePath << std::endl;
    //     }
    // } catch (const std::exception& e) {
    //     std::cerr << "Error: " << e.what() << std::endl;
    // }

    std::cout << "\nAll System Directories:" << std::endl;
    std::cout << "=======================" << std::endl;

    for (const auto& [dirName, dirType] : SystemDirectory::dirTypeMap) {
        try {
            std::filesystem::path path = SystemDirectory::systemDir(dirName);
            bool exists = SystemDirectory::exists(dirName);

            std::cout << dirName << ":\n  Path: " << path.string()
                      << "\n  Exists: " << (exists ? "Yes" : "No") << std::endl;
        } catch (const std::exception& e) {
            std::cout << dirName << ": Error - " << e.what() << std::endl;
        }
    }

    return 0;
}

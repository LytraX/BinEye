#pragma once

#include <string>
#include <optional>
#include <filesystem>
#include <lent.h>
#include <argparse/argparse.hpp>
#include "../infrastructure/FrontPackageInfo.h"

namespace CliArgs {
    struct ParseResult {
        bool success = true;
        std::string errorMessage;
        std::optional<std::string> filePath;
        // The last session's documents stay where they are, and the window opens with none
        bool fresh = false;
    };

    /**
     * Parse command-line arguments. The arguments are UTF-8 on every platform (Windows converts
     * the wide command line in bineye.cpp), so paths are built with u8path and
     * handed back as UTF-8 too - the ANSI interpretations of std::filesystem::path(std::string)
     * would mangle characters outside the machine's code page.
     * @param argc Argument count
     * @param argv Argument values (UTF-8)
     * @return ParseResult with parsed data or error
     */
    inline ParseResult parse(int argc, char* argv[]) {
        ParseResult result;
        auto& pkg = FrontPackageInfo::instance();

        argparse::ArgumentParser program(pkg.name(), pkg.version());

        program.add_argument("file")
            .help("Path to file to open")
            .nargs(argparse::nargs_pattern::optional);
        program.add_argument("--fresh")
            .help("Open without the documents of the last session")
            .flag();

        try {
            program.parse_args(argc, argv);
        } catch (const std::exception& err) {
            result.success = false;
            result.errorMessage = std::string(err.what()) + "\n\n" + program.help().str();
            return result;
        }

        result.fresh = program.get<bool>("--fresh");

        // Check if file argument was provided
        if (auto file = program.present("file")) {
            // In a sandbox the file is lent, by the name it has there or by its place
            std::filesystem::path path = std::filesystem::u8path(bineye::lent::openable(*file));

            // Check if file exists
            if (!std::filesystem::exists(path)) {
                result.success = false;
                result.errorMessage = "File not found: " + *file;
                return result;
            }

            // Pass absolute path to app (UTF-8: the frontend gets this string)
            result.filePath = bineye::lent::placeOf(std::filesystem::absolute(path).u8string());
        }

        return result;
    }
}

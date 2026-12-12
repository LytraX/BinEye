// The build's check of the format descriptions (ENGINE.md, "Format descriptions"): each file given
// is parsed as the engine parses it, and one that doesn't parse stops the build with its file, line
// and column. CMake runs it before the descriptions are embedded
// (scripts/bitsmixer/gen-formats.mjs).
#include "format/description.h"

#include <cstdio>
#include <fstream>
#include <sstream>
#include <string>

int main(int argc, char** argv) {
    int failed = 0;
    for (int i = 1; i < argc; ++i) {
        std::ifstream in(argv[i], std::ios::binary);
        if (!in) {
            std::fprintf(stderr, "%s: error: can't be read\n", argv[i]);
            ++failed;
            continue;
        }
        std::ostringstream text;
        text << in.rdbuf();
        bineye::format::LoadResult r = bineye::format::loadDescription(text.str());
        if (!r.desc) {
            std::fprintf(stderr, "%s:%d:%d: error: %s\n", argv[i], r.line, r.column,
                         r.error.c_str());
            ++failed;
        }
    }
    return failed ? 1 : 0;
}

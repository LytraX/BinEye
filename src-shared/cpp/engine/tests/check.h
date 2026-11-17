#pragma once
// A small test harness: named checks, counted, with the failures printed
#include <cstdio>
#include <string>

namespace bm::test {

struct Tally {
    int passed = 0;
    int failed = 0;

    bool check(bool ok, const std::string& what) {
        if (ok) {
            ++passed;
        } else {
            ++failed;
            std::printf("  FAIL %s\n", what.c_str());
            std::fflush(stdout);
        }
        return ok;
    }
};

// The core's own tests (core_tests.cpp)
void runCoreTests(Tally& t, const std::string& spillRoot);

} // namespace bm::test

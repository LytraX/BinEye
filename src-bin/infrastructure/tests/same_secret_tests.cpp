// The storage route's token compare (SameSecret.h). Built only when asked for
// (`--target same-secret-tests`), never shipped
#include "../SameSecret.h"
#include <cstdio>

static int failures = 0;

static void check(const char* what, bool given, bool expected) {
    if (given == expected) return;
    ++failures;
    std::printf("FAIL %s\n", what);
}

int main() {
    const std::string token = "0123456789abcdef0123456789abcdef";
    check("the token", isSameSecret(token, token), true);
    check("its first byte other", isSameSecret("x" + token.substr(1), token), false);
    check("its last byte other", isSameSecret(token.substr(0, 31) + "x", token), false);
    for (std::size_t n = 0; n < token.size(); ++n)
        check("shorter", isSameSecret(token.substr(0, n), token), false);
    check("longer", isSameSecret(token + "0", token), false);
    check("the token twice", isSameSecret(token + token, token), false);
    check("a zero byte in place of the last", isSameSecret(token.substr(0, 31) + '\0', token), false);
    check("no token made yet", isSameSecret("", ""), false);
    std::printf(failures ? "%d failed\n" : "same-secret-tests: all right\n", failures);
    return failures ? 1 : 0;
}

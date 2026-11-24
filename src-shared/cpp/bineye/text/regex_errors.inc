// A regex's errors as an op's own (task 132): included inside an op's namespace, after its
// `spec` alias. Every op that compiles a pattern declares these error ids in its texts.en.json
// (Find all, Matches regex, Replace by regex, Split's pattern; JSONPath's match() and search()
// don't: an I-Regexp that isn't valid makes them false, RFC 9535 2.4.6).
[[noreturn]] inline void throwRegex(const bineye::regex::RegexError& e) {
    static const std::pair<const char*, bineye::ErrorId> ids[] = {
        {"patternEmpty", spec::errors::patternEmpty},
        {"backreference", spec::errors::backreference},
        {"lookaround", spec::errors::lookaround},
        {"badEscape", spec::errors::badEscape},
        {"badCharClass", spec::errors::badCharClass},
        {"badCharRange", spec::errors::badCharRange},
        {"missingBracket", spec::errors::missingBracket},
        {"missingParen", spec::errors::missingParen},
        {"unexpectedParen", spec::errors::unexpectedParen},
        {"trailingBackslash", spec::errors::trailingBackslash},
        {"repeatArgument", spec::errors::repeatArgument},
        {"repeatSize", spec::errors::repeatSize},
        {"repeatOp", spec::errors::repeatOp},
        {"badPerlOp", spec::errors::badPerlOp},
        {"badUtf8", spec::errors::badUtf8},
        {"badNamedCapture", spec::errors::badNamedCapture},
        {"patternTooLarge", spec::errors::patternTooLarge},
        {"byteChar", spec::errors::byteChar},
    };
    for (const auto& [name, id] : ids) {
        if (e.name == name) throw bineye::InputError(id, e.values());
    }
    throw bineye::InputError(spec::errors::regexInternal, e.values());
}

// The path errors (Check a JSONPath's): a table from an error's name to the op's own constant. Included in an op's
// .cpp after `namespace spec = bineye::bitsmixer::ops::<op>;`, inside its anonymous namespace.
const std::map<std::string, bineye::ErrorId>& errorIds() {
    static const std::map<std::string, bineye::ErrorId> ids = {
        {"pathEmpty", spec::errors::pathEmpty},
        {"pathRoot", spec::errors::pathRoot},
        {"pathExpected", spec::errors::pathExpected},
        {"pathBadIndex", spec::errors::pathBadIndex},
        {"pathBadEscape", spec::errors::pathBadEscape},
        {"pathBadString", spec::errors::pathBadString},
        {"pathBadUtf8", spec::errors::pathBadUtf8},
        {"pathBadNumber", spec::errors::pathBadNumber},
        {"pathNotTest", spec::errors::pathNotTest},
        {"pathNotSingular", spec::errors::pathNotSingular},
        {"pathNotComparable", spec::errors::pathNotComparable},
        {"pathUnknownFunction", spec::errors::pathUnknownFunction},
        {"pathFunctionArgs", spec::errors::pathFunctionArgs},
        {"pathArgumentType", spec::errors::pathArgumentType},
        {"pathFunctionLater", spec::errors::pathFunctionLater},
        {"pathTooDeep", spec::errors::pathTooDeep},
        {"pathXPathRoot", spec::errors::pathXPathRoot},
        {"xpathJsonPathRoot", spec::errors::xpathJsonPathRoot},
        {"xpathEmpty", spec::errors::xpathEmpty},
        {"xpathExpected", spec::errors::xpathExpected},
        {"xpathUnclosedString", spec::errors::xpathUnclosedString},
        {"xpathUnknownFunction", spec::errors::xpathUnknownFunction},
        {"xpathFunctionArgs", spec::errors::xpathFunctionArgs},
        {"xpathUnknownAxis", spec::errors::xpathUnknownAxis},
        {"xpathVariable", spec::errors::xpathVariable},
        {"xpathTooDeep", spec::errors::xpathTooDeep},
        {"xpathBadChar", spec::errors::xpathBadChar},
        {"xpathBadUtf8", spec::errors::xpathBadUtf8},
        {"xpathNotNodeSet", spec::errors::xpathNotNodeSet},
        {"xpathUnboundPrefix", spec::errors::xpathUnboundPrefix},
        {"xpathTooMany", spec::errors::xpathTooMany},
        {"cssExpected", spec::errors::cssExpected},
        {"cssUnknownPseudo", spec::errors::cssUnknownPseudo},
        {"cssStatePseudo", spec::errors::cssStatePseudo},
        {"cssPseudoElement", spec::errors::cssPseudoElement},
        {"cssNamespace", spec::errors::cssNamespace},
        {"cssUnclosedString", spec::errors::cssUnclosedString},
        {"cssUnclosedComment", spec::errors::cssUnclosedComment},
        {"cssBadEscape", spec::errors::cssBadEscape},
        {"cssBadNth", spec::errors::cssBadNth},
        {"cssTooDeep", spec::errors::cssTooDeep},
        {"cssTooMany", spec::errors::cssTooMany},
    };
    return ids;
}

[[noreturn]] void rethrow(const bineye::record::SelectError& e) {
    std::vector<bineye::ErrorValue> values;
    for (auto& [k, v] : e.values) values.push_back({k, v});
    auto it = errorIds().find(e.name);
    if (e.name == "pathTooMany" || e.name == "xpathTooMany" || e.name == "cssTooMany" ||
        it == errorIds().end()) {
        throw bineye::LimitError(it != errorIds().end() ? it->second : errorIds().begin()->second, std::move(values));
    }
    throw bineye::InputError(it->second, std::move(values));
}

// Passwords (bineye/password/password.h) against src-shared/password/vectors.json, which
// TypeScript runs too: each choice as what it's between and what it gives.
#include "check.h"
#include "password/password.h"

#include <nlohmann/json.hpp>

#include <fstream>
#include <map>
#include <sstream>
#include <string>

namespace bineye::bitsmixer::test {
namespace {

using json = nlohmann::json;

class Scripted : public password::Numbers {
public:
    explicit Scripted(const std::string& choices) : choices_(choices) {}

    uint32_t choice(uint32_t n) override {
        uint32_t of = 0, value = 0;
        char colon = 0;
        if (!(choices_ >> of >> colon >> value)) throw std::runtime_error("too many choices");
        if (of != n)
            throw std::runtime_error("a choice is between " + std::to_string(n) + ", not " +
                                     std::to_string(of));
        return value;
    }

    bool areUsed() { return (choices_ >> std::ws).eof(); }

private:
    std::istringstream choices_;
};

password::Options optionsOf(const json& of) {
    password::Options o;
    const std::map<std::string, bool*> bools = {{"lower", &o.lower},
                                                {"upper", &o.upper},
                                                {"digits", &o.digits},
                                                {"symbols", &o.symbols},
                                                {"oneOfEach", &o.oneOfEach},
                                                {"noLookAlikes", &o.noLookAlikes},
                                                {"letterFirst", &o.letterFirst},
                                                {"groups", &o.groups},
                                                {"capitals", &o.capitals},
                                                {"addDigit", &o.addDigit}};
    const std::map<std::string, int*> numbers = {
        {"length", &o.length}, {"groupSize", &o.groupSize}, {"words", &o.wordCount}};
    const std::map<std::string, std::string*> texts = {{"symbolSet", &o.symbolSet},
                                                       {"ownSymbols", &o.ownSymbols},
                                                       {"leaveOut", &o.leaveOut},
                                                       {"groupSeparator", &o.groupSeparator},
                                                       {"wordSeparator", &o.wordSeparator}};
    for (const auto& [key, value] : of.items()) {
        if (key == "of")
            o.words = value.get<std::string>() == "words";
        else if (value.is_boolean())
            *bools.at(key) = value;
        else if (value.is_number())
            *numbers.at(key) = value;
        else
            *texts.at(key) = value.get<std::string>();
    }
    return o;
}

// What is wrong with a case; empty for nothing
std::string problemOf(const json& c) {
    std::map<std::string, std::string> error;
    try {
        const password::Generator generator(optionsOf(c["options"]));
        if (c.contains("error")) return "isn't refused";
        Scripted numbers(c["choices"].get<std::string>());
        std::string text;
        generator.make(numbers, text);
        if (text != c["password"].get<std::string>()) return "is " + text;
        if (!numbers.areUsed()) return "uses too few choices";
        if (generator.strength() != c["strength"].get<uint32_t>())
            return "has " + std::to_string(generator.strength()) + " bits";
        return {};
    } catch (const password::Problem& p) {
        error["key"] = p.key;
        for (const auto& [key, value] : p.values) error[key] = value;
    } catch (const std::exception& e) {
        return e.what();
    }
    const bool isExpected =
        c.contains("error") && c["error"].get<std::map<std::string, std::string>>() == error;
    return isExpected ? "" : "is refused: " + json(error).dump();
}

} // namespace

void runPasswordTests(Tally& t, const std::string& opsDir) {
    std::ifstream in(opsDir + "/../password/vectors.json", std::ios::binary);
    const json vectors = json::parse(in);
    for (const json& c : vectors["cases"]) {
        const std::string problem = problemOf(c);
        t.check(problem.empty(), "password/" + c["name"].get<std::string>() + ": " + problem);
    }
}

} // namespace bineye::bitsmixer::test

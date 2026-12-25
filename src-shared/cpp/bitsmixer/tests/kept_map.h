#pragma once
// What an op keeps for its later runs on the same input, kept in the test's hands
#include "engine/op.h"

#include <map>
#include <string>

namespace bineye::bitsmixer::test {

struct KeptMap : KeptValues {
    bool get(const std::string& name, Rope& out) override {
        const auto it = values.find(name);
        if (it == values.end()) return false;
        out = it->second;
        return true;
    }
    void put(const std::string& name, const Rope& value) override { values[name] = value; }
    std::map<std::string, Rope> values;
};

} // namespace bineye::bitsmixer::test

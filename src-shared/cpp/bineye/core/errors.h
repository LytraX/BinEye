#pragma once
// The typed errors an op run can end with (bitsmixer-nodes.md 3.4). Each carries an i18n key and
// its values, never English: the UI words it from texts.en.json.
//
// - An op's own errors are named in its texts.en.json ("errors"); the generated header gives each
//   a constant (bineye::bitsmixer::ops::<op>::errors::<name>), so an op can only throw what its
//   texts declare. The key is "<op id>.errors.<name>".
// - The engine's errors (limits, cancel, parameters, constraints) are below; their texts are in
//   src-shared/ops/engine.texts.en.json, and the key is "engine.errors.<name>".
#include <cstdint>
#include <exception>
#include <string>
#include <utility>
#include <vector>

namespace bineye {

struct ErrorId {
    const char* name;
    bool engine; // an engine error (engine.errors.*) or the op's own (<op id>.errors.*)
};

namespace engine_errors {
// The limits, the cancel, the I/O errors and the number reader's (the store, the sinks, the
// record's readers and the number code throw them); BitsMixer's engine adds the graph's, the
// parameters' and the lists' in its own engine_errors (bitsmixer/engine/errors.h), with the list of
// all of them
inline constexpr ErrorId limitMemory{"limitMemory", true};
inline constexpr ErrorId limitSpill{"limitSpill", true};
inline constexpr ErrorId limitSpillOff{"limitSpillOff", true};
inline constexpr ErrorId limitOutput{"limitOutput", true};
inline constexpr ErrorId limitInput{"limitInput", true};
inline constexpr ErrorId outOfMemory{"outOfMemory", true};
inline constexpr ErrorId ioError{"ioError", true};
inline constexpr ErrorId cancelled{"cancelled", true};
inline constexpr ErrorId limitTime{"limitTime", true};
// A walk of a record followed too many YAML aliases (record.h, kMaxAliasVisits; task 124)
inline constexpr ErrorId limitVisits{"limitVisits", true};
// A list or a record past the count limit (task 131)
inline constexpr ErrorId limitItems{"limitItems", true};
// A number value of a kind this build doesn't read (core/number.h: 2 is a decimal, reserved), or
// one that isn't a number value
inline constexpr ErrorId numberKind{"numberKind", true};
inline constexpr ErrorId numberInvalid{"numberInvalid", true};
} // namespace engine_errors

struct ErrorValue {
    std::string name;
    std::string value;
};

class OpError : public std::exception {
public:
    enum class Kind {
        Input,     // the input or the parameters are wrong for the op
        Limit,     // a limit was reached (14.4): memory, spill, output, input size
        Cancelled, // the run was cancelled
        Engine,    // the engine failed (an I/O error on spill)
    };

    OpError(Kind kind, ErrorId id, std::vector<ErrorValue> values);
    Kind kind() const { return kind_; }
    const ErrorId& id() const { return id_; }
    const std::vector<ErrorValue>& values() const { return values_; }
    // The i18n key: "engine.errors.<name>", or "<opId>.errors.<name>" for the op's own
    std::string key(const std::string& opId) const;
    // The value of `name`, or "" (for tests and logs)
    std::string value(const std::string& name) const;
    // The name and the values, for logs: never shown to the user
    const char* what() const noexcept override { return what_.c_str(); }

private:
    Kind kind_;
    ErrorId id_;
    std::vector<ErrorValue> values_;
    std::string what_;
};

struct InputError : OpError {
    explicit InputError(ErrorId id, std::vector<ErrorValue> values = {})
        : OpError(Kind::Input, id, std::move(values)) {}
};

struct LimitError : OpError {
    explicit LimitError(ErrorId id, std::vector<ErrorValue> values = {})
        : OpError(Kind::Limit, id, std::move(values)) {}
};

struct Cancelled : OpError {
    Cancelled() : OpError(Kind::Cancelled, engine_errors::cancelled, {}) {}
};

struct EngineError : OpError {
    explicit EngineError(ErrorId id, std::vector<ErrorValue> values = {})
        : OpError(Kind::Engine, id, std::move(values)) {}
};

// A byte count for an error's values ("1 048 576 bytes" is the UI's to format; this is plain)
std::string byteCount(uint64_t n);

} // namespace bineye

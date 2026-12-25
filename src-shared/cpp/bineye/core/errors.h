#pragma once
// The typed errors an op run can end with (bitsmixer-nodes.md 3.4). Each carries an i18n key and
// its values, never English: the UI words it from texts.en.json.
//
// - An op's own errors are named in its texts.en.json ("errors"); the generated header gives each
//   a constant (bineye::bitsmixer::ops::<op>::errors::<name>), so an op can only throw what its
//   texts declare. The key is "<op id>.errors.<name>".
// - The engine's errors (limits, cancel, parameters, constraints) are below; their texts are in
//   src-shared/ops/engine.texts.en.json, and the key is "engine.errors.<name>".
// - A value is read by a person, so it is capped where the error is made (kErrorValueChars): a
//   longer one keeps its start and says its full length, the one place an error's values hold
//   words ("…(52,428,800 characters)", as the texts word a length). No layer after it holds a long
//   value. OpError caps in its constructor; the engine's failures made without one (a chain's
//   refusal, the evaluator's own) cap theirs with cappedErrorValues as they are made. Capping a
//   capped value leaves it as it is, so a failure made from an OpError's values keeps them.
#include <cstdint>
#include <exception>
#include <string>
#include <string_view>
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
// An allocation of the code around the store was refused, so its size isn't known
inline constexpr ErrorId limitNoMemory{"limitNoMemory", true};
inline constexpr ErrorId ioError{"ioError", true};
inline constexpr ErrorId cancelled{"cancelled", true};
inline constexpr ErrorId limitTime{"limitTime", true};
// A walk of a record followed too many YAML aliases (record.h, kMaxAliasVisits)
inline constexpr ErrorId limitVisits{"limitVisits", true};
// A list or a record past the count limit
inline constexpr ErrorId limitItems{"limitItems", true};
// A number value of a kind this build doesn't read (core/number.h: 2 is a decimal, reserved), or
// one that isn't a number value
inline constexpr ErrorId numberKind{"numberKind", true};
inline constexpr ErrorId numberInvalid{"numberInvalid", true};
// A value that isn't an image this build reads (image/pixels.h), and a pixel whose index its
// palette doesn't have
inline constexpr ErrorId imageInvalid{"imageInvalid", true};
inline constexpr ErrorId imageIndex{"imageIndex", true};
inline constexpr ErrorId integerResultTooWide{"integerResultTooWide", true};
inline constexpr ErrorId chooseIntegerWidth{"chooseIntegerWidth", true};
inline constexpr ErrorId integerWidthRange{"integerWidthRange", true};
} // namespace engine_errors

struct ErrorValue {
    std::string name;
    std::string value;
    // The value's full length in characters when `value` holds only its start (0: it is whole), so
    // that a long value is never built only to be capped
    uint64_t length = 0;
};

// The most characters an error's value keeps
inline constexpr size_t kErrorValueChars = 256;
// UTF-8 characters: each well-formed sequence counts as one, and so does every byte that isn't
// part of one (a stray continuation byte, a lead byte without its continuations)
uint64_t utf8Chars(std::string_view s);
// Where `s`'s first `chars` characters end (all of it when it has fewer)
size_t utf8Prefix(std::string_view s, size_t chars);
// `value` as an error keeps it: whole up to kErrorValueChars characters; past that its first ones,
// cut on a whole character, then "…(N characters)", N its full length (`length`, or counted)
std::string cappedErrorValue(std::string_view value, uint64_t length = 0);
// Each value as an error keeps it (cappedErrorValue, its `length` then 0)
std::vector<ErrorValue> cappedErrorValues(std::vector<ErrorValue> values);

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

struct SourceReadError : EngineError {
    explicit SourceReadError(std::string node, std::string stamp = {}, bool closed = false)
        : EngineError(engine_errors::ioError, valuesFor(std::move(stamp))),
          node(std::move(node)),
          closed(closed) {}
    std::string node;
    // The host had let go of the source: nothing is wrong with its bytes, and opened again it reads
    bool closed;

private:
    static std::vector<ErrorValue> valuesFor(std::string stamp) {
        std::vector<ErrorValue> values{{"what", "reading an input"}};
        if (!stamp.empty()) values.push_back({"fileStamp", std::move(stamp)});
        return values;
    }
};

inline const std::string& sourceErrorNode(const OpError& error, const std::string& fallback) {
    const auto* source = dynamic_cast<const SourceReadError*>(&error);
    return source && !source->node.empty() ? source->node : fallback;
}

inline bool sourceClosed(const OpError& error) {
    const auto* source = dynamic_cast<const SourceReadError*>(&error);
    return source && source->closed;
}

// A byte count for an error's values ("1 048 576 bytes" is the UI's to format; this is plain)
std::string byteCount(uint64_t n);

} // namespace bineye

#pragma once
// What a native host answers with, for a session's commands and window requests
// (docs/en/architecture/bitsmixer/HOST.md): the engine process and the command-line program.
#include "session/session.h"

#include <nlohmann/json.hpp>

#include <cstdint>
#include <string>

namespace bineye::bitsmixer {

// { ok: false, error: { code, message } }
nlohmann::json errorReply(const std::string& code, const std::string& message);

// The reply to a command that threw; call it where the exception is caught
nlohmann::json caughtErrorReply();

// { ok, outcome, state, length?, size?, formats?, cut?, error?, repeat?, lift? }: `length` is how
// many bytes of the window go with it, at most `capacity`
nlohmann::json completionReply(const Completion& c, uint64_t capacity);

// `reply` when reading its window threw: the error instead of the value; call it where the
// exception is caught
nlohmann::json failedWindowReply(const nlohmann::json& reply);

} // namespace bineye::bitsmixer

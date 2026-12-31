#include "session/replies.h"

#include "engine/errors.h"

#include <algorithm>
#include <exception>

using json = nlohmann::json;

namespace bineye::bitsmixer {

namespace {

const char* outcomeName(Ticket::Outcome o) {
    switch (o) {
    case Ticket::Outcome::Value:
        return "value";
    case Ticket::Outcome::Error:
        return "error";
    case Ticket::Outcome::Cancelled:
        return "cancelled";
    case Ticket::Outcome::Stale:
        return "stale";
    default:
        return "pending";
    }
}

} // namespace

json errorReply(const std::string& code, const std::string& message) {
    return json{{"ok", false}, {"error", {{"code", code}, {"message", message}}}};
}

json caughtErrorReply() {
    try {
        throw;
    } catch (const OpError& e) {
        json error = Session::errorJson(e.key(""), e.values());
        error["code"] = "refused";
        return json{{"ok", false}, {"error", error}};
    } catch (const doc::ContainerError& e) {
        // A document's container refused (DOCUMENT.md, "Errors"): its code is the reason
        json r = errorReply("document", e.detail());
        r["error"]["reason"] = e.code();
        return r;
    } catch (const FormError& e) {
        return errorReply("bad-command", e.what());
    } catch (const json::parse_error& e) {
        // Its message quotes the text it read last, which can hold a secret
        return errorReply("bad-command",
                          "the JSON ends or breaks at byte " + std::to_string(e.byte));
    } catch (const json::exception& e) {
        return errorReply("bad-command", e.what());
    } catch (const std::exception& e) {
        return errorReply("failed", e.what());
    }
}

json completionReply(const Completion& c, uint64_t capacity) {
    json r{{"ok", true},
           {"outcome", outcomeName(c.outcome)},
           {"state", nodeStateName(c.status.state)}};
    if (c.outcome == Ticket::Outcome::Value) {
        r["length"] = std::min<uint64_t>(c.window.size(), capacity);
        r["size"] = c.size;
        if (c.formats) r["formats"] = Session::formatsToJson(*c.formats);
        if (!c.status.cutLimit.empty()) {
            r["cut"] = json{{"limit", c.status.cutLimit}, {"value", c.status.cutValue}};
        }
    } else if (c.outcome == Ticket::Outcome::Error) {
        r["error"] =
            Session::errorJson(c.status.errorKey, c.status.errorValues, c.status.errorNode);
        if (!c.status.covered.empty()) r["covered"] = *c.status.covered.front().second;
    }
    if (c.status.repeat.on) r["repeat"] = Session::repeatToJson(c.status.repeat);
    if (c.status.lift.on) r["lift"] = Session::liftToJson(c.status.lift);
    return r;
}

json writeReply(const Completion& c) {
    if (c.failure) {
        try {
            std::rethrow_exception(c.failure);
        } catch (const OpError&) {
            // The value's bytes couldn't be read
            return failedWindowReply(json::object());
        } catch (...) {
            return caughtErrorReply();
        }
    }
    json r = completionReply(c, 0);
    r.erase("length");
    if (c.outcome == Ticket::Outcome::Value) r["written"] = c.written;
    return r;
}

json secretsReply(const Completion& c) {
    if (c.outcome == Ticket::Outcome::Cancelled) return {{"ok", true}, {"outcome", "cancelled"}};
    if (c.secrets->failure) {
        try {
            std::rethrow_exception(c.secrets->failure);
        } catch (...) {
            return caughtErrorReply();
        }
    }
    json r = c.secrets->answer;
    r["ok"] = true;
    return r;
}

json failedWindowReply(const json& reply) {
    json r{{"ok", true}, {"outcome", "error"}, {"state", "error"}};
    try {
        throw;
    } catch (const OpError& e) {
        r["error"] = Session::errorJson(e.key(""), e.values());
    } catch (const std::exception& e) {
        r["error"] = json{{"key", "engine.errors.ioError"}, {"message", e.what()}};
    }
    for (const char* run : {"repeat", "lift"}) {
        if (reply.contains(run)) r[run] = reply[run];
    }
    return r;
}

} // namespace bineye::bitsmixer

#pragma once
// The HTTP requests that a user sends (docs/en/architecture/bitsmixer/HOST.md, "Requests"): what
// the page asks for with bmRequests, in JSON, by the types of
// src-shared/typescript/tools/bitsmixer/requests.ts. Nothing goes out without an answer of the
// user's to a question that was made here, or what they always allow. C++17
#include "Approvals.h"
#include "Pieces.h"

#include <filesystem>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <string_view>

namespace bineye::requests {

class Cancel;

/// What it asks of the app
struct Surroundings {
    /// The key of a document that the user chose; empty for another
    std::function<std::string(const std::string& doc, const std::string& docPath)> owner;
    /// A node's value, and how it's told that nobody waits any more
    std::function<Value(const std::string& node, const std::string& port, uint64_t most,
                        const Cancel& cancel)>
        value;
    /// The path of a file that was opened for a document: "" for one that came without (dropped),
    /// nothing for one it doesn't know
    std::function<std::optional<std::string>(const std::string& file)> pathOf;
    /// Bytes as a file for the engine, `more` behind the first: `{ "file", "size" }`, empty when it
    /// can't be
    std::function<std::string(std::string_view bytes, std::string_view more)> giveFile;
    /// A line of JSON for the page; on a thread of a request's
    std::function<void(const std::string& json)> onProgress;
    /// The proxy for an address, for a test; absent: the system's
    std::function<std::string(const Address&)> proxyOf;
    std::string userAgent;
};

class RequestService {
public:
    RequestService(const std::filesystem::path& approvals, Surroundings surroundings);
    ~RequestService();
    RequestService(const RequestService&) = delete;
    RequestService& operator=(const RequestService&) = delete;

    /// Answers a call, when it's a `send` only once its reply is there: on a thread of its own
    std::string answer(std::string_view call);
    /// A page starts: what the one before it sent is cancelled, and its replies and questions go
    void startPage();
    /// The app ends: all is cancelled, and nothing is answered any more. Waits a moment for them
    void end();
    /// What a document always may, for the file the user saved it as too
    void copyApprovals(const std::string& from, const std::string& to);

private:
    struct Work;
    std::unique_ptr<Work> work_;
};

} // namespace bineye::requests

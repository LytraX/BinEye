#pragma once
// BinEye's own TypeScript (src-shared/typescript/headless, bundled into one script) running in
// QuickJS beside BitsMixer's engine. The script has no I/O of its own: what it may call is the
// object `bineyeHost` (headless/host.ts), and a value's bytes reach it only a window at a time.
#include "session/session.h"

#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <string>
#include <string_view>

struct JSContext;
struct JSRuntime;

namespace bineye::cli {

// The stack of the thread a ScriptHost is made and used on (CMakeLists.txt, for Windows). Only what
// is used of it takes memory; a level of script calls takes kilobytes of it, and the sheets' code
// goes one or more levels deeper with every node on a path
constexpr size_t kThreadStack = 64u << 20;

class ScriptHost {
public:
    ScriptHost();
    ~ScriptHost();
    ScriptHost(const ScriptHost&) = delete;
    ScriptHost& operator=(const ScriptHost&) = delete;

    JSContext* context() { return context_; }

    // Evaluates the bundle; throws std::runtime_error when it fails
    void load(std::string_view script);

    struct Result {
        std::string text;
        int exitCode = 1;
    };
    // The bundle's `run`; throws std::runtime_error when the script does
    Result run(const std::string& document);

    // The functions of `bineyeHost`
    std::string openFile(const std::string& path);
    bool readFile(const std::string& id, uint64_t offset, uint64_t length, std::string& bytes);
    std::string command(const std::string& text);
    std::string window(const std::string& node, const std::string& port, uint64_t offset,
                       uint64_t length, std::string& bytes);

private:
    // Started by the first command: a Words document needs no engine
    bitsmixer::Session& session();

    JSRuntime* runtime_ = nullptr;
    JSContext* context_ = nullptr;

    // Outlive the session: its threads signal them
    std::mutex wakeMutex_;
    std::condition_variable wakeSignal_;
    bool woken_ = false;
    std::unique_ptr<bitsmixer::Session> session_;
    std::map<std::string, std::shared_ptr<const FileSource>> files_;
    // Of these, the ones the session has
    std::set<std::string> shared_;
    uint64_t nextRequest_ = 1;
};

} // namespace bineye::cli

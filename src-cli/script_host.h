#pragma once
// BinEye's own TypeScript (src-shared/typescript/headless, bundled into one script) running in
// QuickJS beside BitsMixer's engine. The script has no I/O of its own: what it may call is the
// object `bineyeHost` (headless/host.ts), and a value's bytes reach it only a window at a time.
#include "output_file.h"
#include "session/session.h"

#include <quickjs.h>

#include <chrono>
#include <condition_variable>
#include <functional>
#include <cstddef>
#include <cstdint>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::cli {

// The stack of the thread a ScriptHost is made and used on (CMakeLists.txt, for Windows). Only what
// is used of it takes memory; a level of script calls takes kilobytes of it, and the sheets' code
// goes one or more levels deeper with every node on a path
constexpr size_t kThreadStack = 64u << 20;

class ReleasableFile;

class ScriptHost {
public:
    ScriptHost();
    ~ScriptHost();
    ScriptHost(const ScriptHost&) = delete;
    ScriptHost& operator=(const ScriptHost&) = delete;

    JSContext* context() { return context_; }

    // The program's embedded files besides the script, by name: nothing for one it hasn't
    using Resources = std::function<std::optional<std::string_view>(const std::string&)>;
    void setResources(Resources resources) { resources_ = std::move(resources); }
    std::optional<std::string_view> resource(const std::string& name) const {
        return resources_ ? resources_(name) : std::nullopt;
    }

    // Evaluates the bundle; throws std::runtime_error when it fails
    void load(std::string_view script);

    // The bundle's `main`, with all the program's arguments: the exit code. Throws
    // std::runtime_error when the script does
    int run(const std::vector<std::string>& arguments);

    enum class Stream { Out, Error };
    // Whether everything written to stdout is out: a full disk or a closed pipe may show only here
    bool flushOutput();

    // The functions of `bineyeHost`
    // `releasable`: a batch's file, which `releaseFile` closes though the engine has chunks of it
    std::string openFile(const std::string& path, bool releasable = false);
    void releaseFile(const std::string& id);
    bool readFile(const std::string& id, uint64_t offset, uint64_t length, std::string& bytes);
    std::string command(const std::string& text);
    std::string window(const std::string& node, const std::string& port, uint64_t offset,
                       uint64_t length, std::string& bytes);
    void write(Stream stream, std::string_view text);
    std::string writeValue(const std::string& node, const std::string& port);
    std::string createOutput(const std::string& path, bool replace);
    std::string writeOutput(const std::string& id, std::string_view bytes);
    std::string writeOutputValue(const std::string& id, const std::string& node,
                                 const std::string& port);
    std::string finishOutput(const std::string& id);
    void dropOutput(const std::string& id);
    std::string openStdin();
    void setDeadline(double seconds);

private:
    std::string addFile(const std::shared_ptr<const FileSource>& file, bool releasable = false);
    // All of a value, a window at a time; `sink` false stops it. The reply of the last window
    std::string eachWindow(const std::string& node, const std::string& port,
                           const std::function<bool(std::string_view)>& sink);
    OutputFile& outputOf(const std::string& id);
    bool pastDeadline() const;
    int settle(JSValueConst promise);
    static int interrupt(JSRuntime*, void* host);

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
    // Of these, the ones the session reads through a source that can let go of them
    std::map<std::string, std::shared_ptr<ReleasableFile>> releasable_;
    // The files results are written into, until they're whole or dropped
    std::map<std::string, std::unique_ptr<OutputFile>> outputs_;
    uint64_t nextOutput_ = 1;
    uint64_t nextFile_ = 1;
    uint64_t nextRequest_ = 1;

    Resources resources_;
    bool outputFailed_ = false;
    // A console's: the start of a character whose other bytes come with the next write
    std::string halfCharacter_;
    std::optional<std::chrono::steady_clock::time_point> deadline_;
    // The script knows that its time is over, and has yet to say so
    bool scriptKnows_ = false;
};

} // namespace bineye::cli

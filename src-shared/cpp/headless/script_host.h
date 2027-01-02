#pragma once
// BinEye's own TypeScript (src-shared/typescript/headless, bundled into one script) running in
// QuickJS beside BitsMixer's engine. The script has no I/O of its own: what it may call is the
// object `bineyeHost` (headless/host.ts), and a value's bytes reach it only a window at a time.
#include "folders.h"
#include "links.h"
#include "output_file.h"
#include "run_script.h"
#include "session/session.h"

#include <quickjs.h>

#include <chrono>
#include <condition_variable>
#include <functional>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <atomic>
#include <thread>
#include <vector>

namespace bineye::headless {

// The stack of the thread a ScriptHost is made and used on (run_script.cpp). Only what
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

    // What answers about this computer's secrets; a host without it has none to give
    void setDeviceSecrets(DeviceSecretsAnswer answer) { deviceSecrets_ = std::move(answer); }
    // Throws std::runtime_error without one, and once the folders are guarded: then an agent is
    // served
    std::string deviceSecrets(std::string_view request) const;

    // Evaluates the bundle; throws std::runtime_error when it fails
    void load(std::string_view script);

    // One of the bundle's functions, with the program's arguments: the exit code. Throws
    // std::runtime_error when the script does
    int run(const std::string& entry, const std::vector<std::string>& arguments);

    enum class Stream { Out, Error };
    // Whether everything written to stdout is out: a full disk or a closed pipe may show only here
    bool flushOutput();

    // The functions of `bineyeHost`
    // `releasable`: a batch's file, which `releaseFile` closes though the engine has chunks of it
    std::string openFile(const std::string& path, bool releasable = false);
    // One that a window said is its own document's (`askWindows`), by the name given here: the user
    // let this server in, so no folder needs to allow it. One that holds a document isn't
    // releasable: the engine opens only a plain file as a container
    std::string openShared(const std::string& name, bool releasable = false);
    void releaseFile(const std::string& id);
    bool readFile(const std::string& id, uint64_t offset, uint64_t length, std::string& bytes);
    std::string command(const std::string& text);
    // What a request says of the cover (Request::shown and runCovered). Once the folders are
    // guarded, an agent is served: it can name no secret as shown
    struct Cover {
        std::vector<std::string> shown{};
        bool runCovered = false;
    };
    std::string window(const std::string& node, const std::string& port, uint64_t offset,
                       uint64_t length, const Cover& cover, std::string& bytes);
    void write(Stream stream, std::string_view text);
    std::string writeValue(const std::string& node, const std::string& port, const Cover& cover);
    std::string createOutput(const std::string& path, bool replace);
    std::string writeOutput(const std::string& id, std::string_view bytes);
    std::string writeOutputBase64(const std::string& id, std::string_view text);
    std::string writeOutputValue(const std::string& id, const std::string& node,
                                 const std::string& port, const Cover& cover);
    std::string finishOutput(const std::string& id);
    void dropOutput(const std::string& id);
    // A file of the program's own that the engine may write a document's container into, gone
    // with the program; its bytes go into a result's file with writeOutputFile
    std::string scratchFile();
    std::string writeOutputFile(const std::string& id, const std::string& file);
    std::string openStdin();
    // From now on, how long the engine may be waited for and the script compute; none when null
    // With `waitsOnly` the script itself is never stopped
    void setDeadline(std::optional<double> seconds, bool waitsOnly = false);

    // stdin as messages, a line each, read on a thread of its own: a server's next one, waiting
    // for it, or nothing once stdin has ended. What was written to stdout is out first
    std::optional<std::string> nextMessage();
    // The script's function that hears a message come while the engine works on a call: it
    // answers "stop" to end the call's waits as a deadline does, "later" to keep the message for
    // nextMessage, or anything else when it has dealt with it
    void listen(JSValueConst function);
    // From now on every path must lie in an allowed folder (folders.h); once only
    void guardFolders(std::vector<std::filesystem::path> read,
                      std::vector<std::filesystem::path> write);
    const FolderGuard& guard() const { return guard_; }

    // `BinEye --mcp` only: the running windows (links.h), which know this program by the app's
    // version it was built with
    void linkWindows(const std::string& version);
    bineye::running::Links& links();
    // The BinEyes that run; with none beside those given, waits this long for another
    std::vector<std::string> windows(double seconds, const std::vector<std::string>& besides);
    // Asks windows the same at once; messages that come meanwhile are heard, and a cancel, the
    // call's deadline or *Stop* ends the wait
    std::vector<bineye::running::Answer> askWindows(const std::string& request,
                                                    const std::vector<std::string>& windows,
                                                    double seconds, bool front);
    // The name a window's file has here: no path an agent gives is ever one
    std::string shareFile(const std::string& path);

private:
    std::string openedFile(const std::string& path, bool releasable, bool shared);
    std::string addFile(const std::shared_ptr<const FileSource>& file, bool releasable = false);
    // All of a value, a window at a time; `sink` false stops it. The reply of the last window
    std::string eachWindow(const std::string& node, const std::string& port, const Cover& cover,
                           const std::function<bool(std::string_view)>& sink);
    struct Output {
        std::filesystem::path path;
        OutputFile file;
    };
    OutputFile& outputOf(const std::string& id);
    // Ends the waits of the call under way, as its deadline does
    void endWaits();
    // Whether a wait of the call under way is over: its deadline, a cancel, *Stop*, the client gone
    bool givenUp();
    bool pastDeadline() const;
    void startReading();
    // Gives the messages that came during a wait to the script's listener; true when it says stop
    bool heardStop();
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
    // Of these, the scratch files, which the engine may write
    std::set<std::string> writable_;
    // Of these, the ones the session has
    std::set<std::string> shared_;
    // Of these, the ones the session reads through a source that can let go of them
    std::map<std::string, std::shared_ptr<ReleasableFile>> releasable_;
    // The files results are written into, until they're whole or dropped
    std::map<std::string, std::unique_ptr<Output>> outputs_;
    uint64_t nextOutput_ = 1;
    uint64_t nextFile_ = 1;
    uint64_t nextRequest_ = 1;

    Resources resources_;
    DeviceSecretsAnswer deviceSecrets_;
    bool outputFailed_ = false;
    // A console's: the start of a character whose other bytes come with the next write
    std::string halfCharacter_;
    std::optional<std::chrono::steady_clock::time_point> deadline_;
    // The script knows that its time is over, and has yet to say so
    bool scriptKnows_ = false;

    // stdin's messages, guarded by wakeMutex_: a wait for the engine wakes for them too
    std::thread reader_;
    std::deque<std::string> messages_;
    // The first of messages_ the listener has heard and kept for later
    size_t heard_ = 0;
    // Read by the interrupt, outside the lock: a call is stopped once its client has gone
    std::atomic<bool> inputEnded_{false};
    // A call was stopped because stdin ended: nothing more is served
    mutable std::atomic<bool> clientGone_{false};
    // The user stopped the agent's session: the call under way ends
    std::atomic<bool> userStopped_{false};
    JSValue listener_ = JS_UNDEFINED;
    FolderGuard guard_;
    // The last refusal of an output file's place, for its reply
    FolderGuard::Verdict refused_;
    // The windows' own files this server was given: by path, and by the name it has here
    std::map<std::string, std::string> shareNames_;
    std::map<std::string, std::string> sharePaths_;
    // Last: its threads signal the rest
    std::unique_ptr<bineye::running::Links> links_;
};

} // namespace bineye::headless

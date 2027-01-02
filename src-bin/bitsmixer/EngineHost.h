#pragma once
// BitsMixer: the host's engine (docs/en/architecture/bitsmixer/HOST.md). One engine process per
// app, started lazily at the first command, restarted at the next command after it dies.
//
// - Nothing here runs on the UI thread for long: commands are queued to a worker thread that
//   starts the engine and writes the frames; replies come on a reader thread per engine.
// - A crash, a kill or a limit breach ends every pending command with an error the page can
//   show ({ ok: false, error: { code: "engine-gone", reason } }), and an "engine" event.
// - The host owns the shared regions and the files it opened; a new engine gets them all again
//   before its first command.
// - Only files the user picked go to the engine (approvePath, from the open dialog); the engine
//   never sees a path.
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace bineye::bitsmixer::host {

struct HostConfig {
    uint64_t budget = 1ull << 30;        // the engine's memory budget (the real limit)
    uint64_t osLimitExtra = 64ull << 20; // the OS limit sits at the budget plus this (14.5.1)
    uint64_t spillLimit = 16ull << 30;
    std::string spillRoot; // "" for the OS's temp folder
    bool test = false;     // the self-test: test frames and kill() are allowed
    uint64_t schemeRegionSize = 16ull << 20;
    uint64_t schemeSlotSize = 1ull << 20; // the largest custom-scheme reply (14.5.1)
};

class EngineHost {
public:
    // A reply: the engine's JSON, or the host's own error JSON
    using ReplyFn = std::function<void(const std::string& json)>;
    // A window through the scheme region: the reply and its bytes, valid only during the call
    using BytesFn =
        std::function<void(const std::string& json, const uint8_t* bytes, size_t length)>;
    using EventFn = std::function<void(const std::string& json)>;

    // The app's one engine host; never destroyed (shutdown() ends its threads at exit)
    static EngineHost& instance();

    void configure(const HostConfig& config);
    const HostConfig& config() const;
    void setEventListener(EventFn fn);

    // A page command (a JSON object: load, edit, status, stats, cancel, closeFile)
    void command(const std::string& json, ReplyFn done);
    // A window request from the page ({ rid, node, port, offset, length, priority, pin }), its
    // bytes written by the engine into the WebView2 shared buffer at [dst, dst + cap)
    void requestShared(const std::string& json, uint64_t dst, uint64_t cap, ReplyFn done);
    // The same through the host's scheme region: the host picks a slot, and frees it when `done`
    // returns. length must be at most the slot size.
    void requestScheme(const std::string& json, BytesFn done);
    // The page's cancel of its own request id
    void cancel(uint64_t pageRid);

    // The WebView2 SharedBuffer's file mapping (Windows): given to every engine from now on
    void setSharedRegion(intptr_t mappingHandle, uint64_t size);

    // The user picked this file (the open dialog): it may go to the engine
    void approvePath(const std::string& utf8Path);
    // The user chose this path in the save dialog: a document may be written there
    void approveSavePath(const std::string& utf8Path);
    // Where the working copies of documents live: <app data>/bitsmixer/work
    void setWorkDir(const std::string& utf8Dir);
    // Where the chain library lives: <app data>/bitsmixer/library (Library.h)
    void setLibraryDir(const std::string& utf8Dir);
    // A document file operation from the page (__bmDocFile, HOST.md "Documents"):
    //   { op: "page" }                  a page starts: the engine the page before it used ends
    //                                   (when it was given files) and the host's handles close
    //   { op: "open", path, create? }   an approved path, for a container
    //   { op: "work", doc, create? }    the working copy of document `doc`
    //   { op: "workList" }              the working copies left, with their notes
    //   { op: "workMeta", doc, meta }   the host's note beside a working copy
    //   { op: "workRemove", doc }       a working copy and its note, gone
    //   { op: "sameFile", file, path, was? }  what a path has: that open file, another or none, and
    //                                   its `mark` (FileMark.h); `changed`: whether it isn't `was`
    //   { op: "close", file }           the host's handle and the engine's, closed
    //   { op: "head", path }            the first bytes of a file the user picked (Open's type);
    //                                   `whole`: all of them, as base64
    //   { op: "base", doc }             the user's file a working copy's note names
    //   { op: "resolve", doc, docPath, ref }  a link, by the rules of Links.h: its state, and the
    //                                   file opened for the engine when it's ready;
    //                                   `read`: its bytes for the page instead, as base64
    //   { op: "allow" | "linkCreated", doc, path, relative?, real? }  an approval
    //   { op: "stat", doc, path }       an approved link's size and time (a focus check)
    //   { op: "library", action, ... }  the chain library (Library.h): { ok: true, reply }, on a
    //                                   thread of its own (a write may wait for another window's
    //                                   lock)
    //   { op: "take", id?, data, last } the bytes of a file the page has no path for, in pieces:
    //                                   { id } to send the next one under, at the last one the
    //                                   file open for the engine; `drop` gives it up
    //   { op: "secretsFile" | "secretsForget", doc, docPath }  the document's `.env` file on this
    //                                   device: { path, name }, neither without one
    //   { op: "secretsRead", doc, docPath, known? }  the same with a `state` and, when it's
    //                                   "ready", the bytes as base64 and a `stamp`; "same" for
    //                                   the stamp `known`
    void docFile(const std::string& json, ReplyFn done);
    bool rememberSaveDestination(const std::string& doc, const std::string& docPath,
                                 const std::string& node, const std::string& dialogPath,
                                 bool folder = false);
    // The `.env` file chosen for a document in the open dialog, and the folder the dialog starts in
    bool rememberSecretsFile(const std::string& doc, const std::string& docPath,
                             const std::string& dialogPath);
    std::string secretsFolder(const std::string& doc, const std::string& docPath);
    // The secrets on this device that a document may use, by their ids; nothing for a document the
    // user didn't choose. Any thread
    std::optional<std::vector<std::string>> deviceSecrets(const std::string& doc,
                                                          const std::string& docPath);
    bool allowDeviceSecret(const std::string& doc, const std::string& docPath,
                           const std::string& id, bool isAllowed);
    // Who knows the ids that the secrets' names have now, for `savePrune`: nothing when it can't
    // tell
    using SecretIdsFn =
        std::function<std::optional<std::vector<std::string>>(const std::vector<std::string>&)>;
    void setSecretIds(SecretIdsFn idsOf);
    // Opens an approved file for the engine: { ok, file, size } or an error
    std::string openFile(const std::string& utf8Path);
    // The path of a file the host has open for the engine, by its id there: "" for one that came
    // without (dropped, pasted), nothing for an id it doesn't know
    std::optional<std::string> pathOf(const std::string& file) const;
    // Bytes of the host's own, `more` behind the first, as a file for the engine, as `take` makes
    // one of the page's: { ok, file, size } or an error
    std::string giveBytes(std::string_view bytes, std::string_view more = {});
    // Under which key this device keeps what the user allowed a document (Links.h, ownerKey); empty
    // for a document the user didn't choose. Any thread
    std::string documentOwner(const std::string& doc, const std::string& docPath);
    // What else goes by the page and its documents: `onPage` at a page's start, `onSavedAs` with
    // the owners from and to, as the approvals follow a document. Set before the first page
    void setFollowers(std::function<void()> onPage,
                      std::function<void(const std::string&, const std::string&)> onSavedAs);
    // How often the graph was changed: two windows of one value are of one only when it's the same
    uint64_t edits() const;

    // The engine's state: { running, pid, starts, protocol, route limits }
    std::string info();

    // Self-test only (config.test)
    bool kill();
    void sendTest(const std::string& json, ReplyFn done);
    // Hostile frames on the current engine: each { kind, payload, magic?, length? }; the
    // replies, in order
    void sendRaw(const std::string& framesJson, ReplyFn done);
    // A second engine spoken to with another protocol version: { reply, exitCode, ms }
    void protocolMismatchProbe(ReplyFn done);

    // Ends the engine (Bye) and the threads; at app exit
    void shutdown();
    // Kills the engine at once, without the host's locks or threads (they may be the ones that
    // are stuck): for an exit that can't wait for them, the self-test's deadline when the main
    // thread doesn't answer. Nothing else of the host may be used after it; the process exits.
    void abandon();

private:
    std::string takeBytes(const std::string& id, const std::string& base64, bool last, bool drop);
    EngineHost();
    ~EngineHost();
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

} // namespace bineye::bitsmixer::host

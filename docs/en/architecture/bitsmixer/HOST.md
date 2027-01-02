# BitsMixer's desktop host

How the desktop app runs BitsMixer's engine (ENGINE.md): the engine process, the protocol between
it and the host, the routes from the page to it on each webview, the page's client, and the
self-test. The decisions behind it come from measurements on each webview.

The web and VS Code run the same engine in WebAssembly, in a worker, behind the same client
interface: WEB.md. The UI that drives it is UI.md. The document, its links and their approvals are
DOCUMENT.md. Not here yet: sources beyond local files.

## The layout

```
src-bin/bitsmixer/
  EngineMain.*      the engine process (BinEye --engine): C++20, linked privately into BinEye
  Protocol.h        the frames, the version, the exit codes (both sides)
  Channel.h         reading and writing frames, per OS (both sides)
  Process.*         starting, limiting and ending the engine; the regions and files it gets
  EngineHost.*      the host's engine: lazy start, replies, death and restart; documents and links
  Links.*           paths: refused kinds, network paths, real paths; the approvals file
  WorkCopies.*      the working copies' names by owner (the id and the file), old names moved
  Library.*         the chain library: its files, the lock, the revision check, Removed
  EngineValue.*     a node's value for a request, and the Secrets it's made with
  RequestsBinding.* `bmRequests`, between the page, the engine and src-bin/requests
src-bin/secrets/     the secrets kept on this device (below, "Secrets on this device")
  DeviceSecrets.*   what the page asks, the key in memory, several windows
  SecretsFile.*     the file's text (../formats/DEVICE_SECRETS.md)
  SystemKey*        the key with Windows, macOS or the Linux desktop
src-bin/requests/    the HTTP requests a user sends (below, "Requests"): a library of its own
  RequestService.*  what the page asks, the questions, the redirects, the replies' bodies
  Ready.*           a call read and checked, with its values, and what in it isn't allowed yet
  Pieces.*          what an address, a header or a body is made of
  Going.*           one request of a send, and what a redirect makes of it
  Answers.*         the JSON of the answers
  Approvals.*       what documents may send, on this device
  Transfer.*        one request with libcurl, and why it failed
  Certificate.*     what isn't right with a certificate
  Address.*         an address and its parts
  NetworkPlace.*    an IP address: out on the internet, in the user's network, or this computer
  Proxy*            the system's proxy, one file per system
  SecretSearch.*    the sent secrets in a reply
src-shared/cpp/bineye/secrets/  for these and for the secrets in a document
  crypto.*          AES-GCM, Argon2id and HKDF, and memory that is wiped
  json_text.*       a file's JSON, read into such memory
src-bin/infrastructure/
  AtomicFile.*      a file written whole (a temp file renamed over it): every file the host writes whole
  Bindings.*        the page's bindings and events
  Routes.h          one route per webview:
  RouteWebView2.cpp   the SharedBuffer (E)
  RouteSchemeMac.mm   the custom scheme on WKWebView (D)
  RouteSchemeGtk.cpp  the custom scheme on WebKitGTK (D)
  SchemeCommon.h    the scheme's URL and reply body
  SelfTest.*        BinEye --bm-selftest
src-shared/cpp/bitsmixer/session/
  graph_form.*      the graph's JSON form (the tests use it too)
  session.*         the engine's side of the commands, for every host
src-shared/typescript/tools/bitsmixer/
  client/           the client: one interface, the desktop's transports
  selftest/         the self-test's page and script (the script is shared with the web, WEB.md)
scripts/bitsmixer/build-selftest-page.mjs   the page, built into the app with Node's type stripping
```

## The engine process

**It's BinEye itself, started with `--engine`.** `main()` checks for it first, before the log, the
server or a window, and runs `bmEngineMain`. So the portable exe stays one file, and the
installers, the MSIX, the snap and the AppImage need nothing new: the engine is inside the binary
they already carry. The engine's C++20 code is a static library linked privately, so the app's
own sources stay C++17.

**Started lazily:** nothing runs until the page sends its first command. The app's start does
nothing for BitsMixer beyond registering its bindings (and, on macOS and Linux, its scheme).

**It dies with the host:**

| | How |
| --- | --- |
| Windows | a job object per engine with kill-on-close: the host's death closes the job's handle |
| Linux | `PR_SET_PDEATHSIG` (`SIGKILL`), set between fork and exec; the engine checks its parent after |
| macOS | the engine waits for the host's pid to exit (kqueue `EVFILT_PROC`); a watch that can't be set falls back to polling the parent pid every 250 ms, and only a parent that isn't the host any more ends the engine |
| all | the channel closing ends the engine too |

**Descriptors 0 to 2 are never left free in the engine**. macOS's spawn
(`POSIX_SPAWN_CLOEXEC_DEFAULT`) closes every descriptor but the channel's, so the engine's next
`open` would take 0, 1 or 2. If the host watch's thread called `kqueue()` while the
main thread opened `/dev/null` and `dup2`'d it onto 1, the kqueue could get 1 in between: the `dup2`
would close it, its `kevent` would fail, and a new engine would quit at once with `kExitHostGone`
(4), before its hello, the host alive. So the engine fills 0 to 2 with `/dev/null` first (stdout
always), and only then starts the watch. It also means nothing the engine opens later (a spill file)
can be fd 2, where a `fprintf(stderr)` would write into it. Shown on the M4 with the start slowed
where a loaded machine is preempted: 119 of 200 starts ended with 4 without this, 0 of 200 with it;
unslowed, 0 of 1,000 either way under load (the window is microseconds there).

**Limits.** The engine's own memory budget (`StoreConfig`) is the real limit: its chunks and
the ops' own memory stay under it together, and an op whose chunks would go over gets `LimitError`.
(An op that needs more than the budget and less than the OS limit still runs: ENGINE.md, "An op's
own memory".) The OS limit is the backstop, at the budget plus a
headroom:

| | The OS limit | When it's hit |
| --- | --- | --- |
| Windows | the job object's `ProcessMemoryLimit` (commit) | an allocation fails; the engine's new-handler exits with code 3; the job's completion port says so too |
| Linux | `RLIMIT_DATA` (`RLIMIT_AS` breaks a threaded engine) | as on Windows: exit code 3 |
| macOS | none works (`RLIMIT_AS` and `RLIMIT_DATA` are refused): the host's watchdog reads the engine's physical footprint every 20 ms and kills it over the limit | the host knows it killed it |

On Linux the engine is also non-dumpable (`PR_SET_DUMPABLE 0`): apport added 1.2 s to every crash,
and a core file would hold the user's data.

**A crash is the host's to report, not the OS's**. The engine is BinEye itself,
so an OS crash report would name BinEye, and on macOS it would show "BinEye quit unexpectedly"
while the app goes on. On macOS and Linux, the engine's handler for SIGSEGV, SIGBUS, SIGILL,
SIGFPE, SIGABRT and SIGTRAP only calls `_exit(5)` (`kExitCrash`), on its own signal stack in the
engine's main and completer threads, and in the evaluator's pool threads: the engine
library calls a thread-start hook first on each thread its pool starts
(`bineye::bitsmixer::setThreadStartHook`), and the engine process sets it, so the library stays free of signal
code. Without it, a stack overflow on a pool thread couldn't run the handler, and macOS wrote a
crash report (the self-test's `overflow` step, below). On Windows, `SetErrorMode(SEM_FAILCRITICALERRORS |
SEM_NOGPFAULTERRORBOX | ...)` and `WerSetFlags(WER_FAULT_REPORTING_NO_UI)`.

**Death.** When the engine crashes, is killed, or breaches a limit:

1. The host sees the channel close. It works out why: its own kill (`killed`), its watchdog or the
   OS limit (`limit`), a protocol refusal (`protocol`), an exit (`exit`), anything else (`crash`).
   A kill by the host is known at once; otherwise the exit code says (Windows takes hundreds of ms
   to tear a large process down, so a kill doesn't wait for that).
2. The page gets an `engine` event `{ state: "gone", reason, exitCode }` first, then every pending
   command and request ends with `{ ok: false, error: { code: "engine-gone", reason } }`.
3. The next command starts a new engine. The host gives it the regions and the files again; the
   client sends it the graph and the edits again (below). The page never breaks.

**Files.** The engine never resolves a path (`bitsmixer-sources.md` 1.2):

- Only files the user picked go to the engine: the open dialog's binding approves each path it
  returns (`BitsMixerBindings::approvePickedFile`). `__bmOpenFile(path)` refuses any other path.
- **The open and save dialogs** (`FileSystemBindings.cpp`):
  - **One "All Files" entry:** the page asks for every file with `*.*` (a File node, an Input's
    Load file, a link), and the dialogs no longer add their own entry beside it. On Linux every
    file is GTK's `*` (its `*.*` leaves out the names without a dot); macOS's panels never had the
    entry.
  - **Owned by BinEye's window on Windows:** it's disabled while a dialog is open, so nothing behind
    it takes a click, and the dialog stays above it. GTK's and macOS's dialogs are as before (GTK's
    has no parent; NSOpenPanel's `runModal` is app-modal).
  - **The open dialog answers at Open on Windows:** it's an `IFileOpenDialog` on a thread of its
    own (STA COM), owned by the main window; its `IFileDialogEvents::OnFileOk` approves the path
    and answers the page then (an async binding, `BindingGuard::bindGuardedAsync`). Windows' dialog
    takes another 300 to 700 ms to tear itself down after Open (measured in a bare program and in
    BinEye), which the page used to wait for: a File node showed its file 640 to 740 ms after Open,
    now 39 to 62 ms. A cancel answers when the dialog has gone. The save dialog is as before.
- The host opens the file read-only (a regular file only: no FIFOs, devices or `/proc`), and gives
  the engine a handle (Windows, `DuplicateHandle`) or a descriptor (POSIX, `SCM_RIGHTS`) with a
  change stamp: its size, its mtime and the OS's file id (volume serial and file index on Windows,
  device and inode elsewhere). The engine keys the file input by the stamp; the size it
  reads is the handle's own.
- The page names the file by the id the host gave it (`{ "file": "f1" }` in an input's value).
- **Documents** are opened read and write (`FILE_SHARE_READ | FILE_SHARE_DELETE` on
  Windows, read-only when that fails) and given to the engine as a File frame with `writable`.

**`__bmDocFile(op, args)`**: the page's way to the document's files and links. The page names a
path only for what the user chose; the host checks every one.

| `op` | What |
| --- | --- |
| `page` | a page starts: what the page before it held goes (below, "A page's start") |
| `open` | the user's document file (approved by the open or save dialog, the command line or the Finder's open event): its handle to the engine. A file that is open already keeps its id, unless its path has another file by now: that one is opened, and the one before stays open under its id until it's closed. The file of a document open for writing may be saved into with no dialog. With `create` and `target: "save"`, a save into a path the save dialog returned: a staging file beside it (`staged`; `replaces` says whether a file has the name already) or, where none may be made beside it, the new file itself (`created`), finished by `saveCommit` or `saveAbort` (below, "A save over a file"). With `create` alone, the path itself, emptied and written in place (an exported chain); `close` with `discard` then removes a file that wasn't there before. `valueWrite` and `fileWrite` take only such a file. With `target: "save"` and `own`, the id of the document's file that is open here: a staging file for that file itself (below, "The document's own file, replaced"), or `cannot-replace`. A save target that is a file the host holds open for the engine to read (a picked file, a link's, a document) is refused with `being-read`: the same file by its identity (the volume's serial and the file's index on Windows, `st_dev` and `st_ino` on POSIX), so another name, a symbolic link or a hard link is the same file, and by its real path where the identity can't be read, before anything is opened |
| `take` | a file the page has the bytes of and no path for (dropped, pasted: "Files without a path" below), in pieces of at most 3 MiB, `data` in base64: the first without an `id`, whose reply has the one to send the next under; the last (`last`) is answered with the file open for the engine to read, as a picked one is. `drop` gives it up, and so does a page's start |
| `sameFile` | whether a `path` the user chose is the file the host has open as `file`, by the file's identity, so another spelling or a link is the same file: *Save As* onto the document's own file is a Save. `at` tells a *Save* what the path has now: `same`, `other`, `missing` (its folder is there, on the file's disk, without it) or `unknown` (a drive or a share that's gone). `mark`: what the file there is (`FileMark.h`: size, time and a hash), and `changed`: whether its contents are others than those of `was`, the mark the page sends |
| `secretsFile`, `secretsRead`, `secretsForget` | the document's `.env` file: its name and path, its bytes (on a thread of its own), or given up |
| `saveFolderEntries`, `saveFolderOpen` | the entries in the folder bound to this owner and node, or a staged save of a checked plain name inside it. The page supplies the entry name and whether replacement was confirmed. |
| `saveCommit`, `saveAbort` | a staged save (`file`), its Save to file node's or its dialog's: put in the chosen file's place, or removed. With `was`, the mark the page knows the file by, `saveCommit` looks at the file once more right before that and answers `file-changed` when its contents are others ([DOCUMENT.md](DOCUMENT.md), "A Save when another program has changed the file") |
| `work`, `workList`, `workMeta`, `workRemove`, `workMove` | the working copies in `<app data>/BinEye/bitsmixer/work/` and their notes, named by the document's id and its file (`docPath`, its real path found by the host; DOCUMENT.md "The working copy"); a note may name only an approved path, and has the file's `mark`; `workMove` (*Locate…*, the unsaved edits without their file) never takes a name in use. `work` with `own`, the id of the working copy that is open: a staging file that takes its place, as `open` with `own` gives one. The old names (`<doc id>.*`) move to their note's file's at the first of these in a run |
| `base`, `head`, `close`, `stat` | the session's file, from the note of that file's working copy (`docPath`); its first bytes (the app's Open), or with `whole` all of a file the user picked, up to 64 MiB in base64 (a Words document to link to); closing an engine file; a link's size and time |
| `resolve` | a link's candidates (relative, absolute, same name), DOCUMENT.md's order and rules; answers its state, and its file id when ready. With `read` it answers the bytes instead, up to 64 MiB in base64, and opens nothing for the engine (a Number's Words document). A link not approved is never touched |
| `allow`, `linkCreated` | an approval (a network path for the session only); a link the user just made, approved with its real path |
| `approvalsCopy` | the user's own Save As: the document's approvals to the file they saved it to |
| `known` | whether the host knows a path (for `__bmReveal`): a file picked, handed over or saved to this session, an allowed network link, a link this document's approvals hold, a file one of its nodes writes to, or a `.bineye` document on this computer; with `folder`, only a folder one of its nodes writes to; else `not-approved` |
| `library` | the chain library (below "The chain library"): `{ op: "library", action, ... }`, one of the operations of `tools/bitsmixer/library/store.ts`, answered `{ ok: true, reply }` with that operation's own reply (`changed` is an answer, not a refusal), on a thread of its own |

Every link op (`resolve`, `allow`, `linkCreated`, `stat`, `approvalsCopy`) names the document's id
and its file (`docPath`, empty for a document with no file): approvals belong to both (DOCUMENT.md,
"Security"). A `docPath` the user didn't choose is refused.

Save to file uses the same owner check. `bmChooseSaveFolder` opens a native folder dialog
and binds its result to `folder:<node id>`. The page uses that binding to enumerate entries and
open staging files by name. It cannot grant access to a folder by passing a path. Each file is staged and put in place as a
single one is (below, "A save over a file"), and a symbolic link in the folder is refused. The desktop stores the file bindings in
`save-destinations.json` beside `approvals.json` and replaces that file atomically. The Save
dialog passes its result directly to the host's binding store. The page asks for status, adoption,
forgetting or opening a save target by document owner and node id. Opening requires an exact owner
match.

### The `.env` file

**A document's `.env` file** has the same owner check, and the same map ([DOCUMENT.md](DOCUMENT.md), "Security").
`bmChooseSecretsFile(doc, docPath)` opens the dialog and records what was chosen; it starts in the folder of the file in
use, else of the document. It lists hidden files: `FOS_FORCESHOWHIDDEN` on Windows, `showsHiddenFiles` on macOS. GTK keeps
its choice for the next dialog too, so it's put back when the dialog closes. Windows' dialog answers a symbolic link
with the file it points to.

`secretsRead` answers the file's bytes, at most 1 MiB, or why there are none (`state`: `gone`, `locked`, `denied`,
`notFile`, `tooLarge`, and `snapHidden` for a hidden file straight in the home folder, which the snap's `home` interface
doesn't give). With `known`, the change stamp of the last reading, an unchanged file answers `same`. It's opened as a file
for the engine is, so a program that has it open for writing doesn't matter; one that is gone or locked is tried again for
about 0.1 s, as an editor that saves replaces it. The page asks when the document opens, when the window gets the focus
and when a Secret gets a name that is new: nothing watches the file. The page takes it apart
(`src-shared/typescript/utils/dotenv.ts`) and keeps the names that the document has.

The page asks each host through one interface (`features/secrets/secrets-file-hosts.ts`). VS Code's extension answers the same
([VSCODE.md](VSCODE.md#secrets)). On the web the page reads the file itself ([WEB.md](WEB.md#a-documents-env-file)).

### Secrets on this device

`bmDeviceSecrets(request)`: the secrets that the user keeps on this computer, one encrypted file for all documents
([the format](../formats/DEVICE_SECRETS.md)). The requests and the answers are typed in
`src-shared/typescript/tools/bitsmixer/device-secrets.ts`; a refusal is `{ error }` and never in words. VS Code's extension
answers them too, all but those for a master password, from its own store ([VSCODE.md](VSCODE.md#secrets)). The web has no such store.

| `op` | What |
| --- | --- |
| `list` | the secrets' names, ids and times, never a value; the state; whether this system can keep a key, or why not. Asks the user nothing |
| `read` | for a document (`doc`, `docPath`): the ids it may use, and with the store open their values by name |
| `allow`, `leave` | the document may use a secret, or not any more |
| `keep`, `delete` | a new secret or a new value for one (`replaces`), or one gone. The first `keep` makes the file |
| `unlock`, `lock` | the store opened with the master password, or with the system asked again; the key gone from memory |
| `protect` | the key with the system or from a master password, or from another one: a new key, and everything written again. A store with a master password wants it for that (`current`), also while it's open: the key in memory isn't enough |
| `startEmpty` | the file put aside under another name |
| `giveUp` | ends the wait for the system's question |

- **A document gets only what it was allowed.** The owner check is the one of the document's other choices on this device, and
  the ids are in their map ([DOCUMENT.md](DOCUMENT.md), "Security"): a file with the right id at another path starts with none.
  `read` is the one request with a value in its answer. An agent's server has no such binding, and `bineye-cli` reads the
  store in its own way (below).
- **The states** are `none` (no file yet), `ready`, `locked`, `noSystem` (the key is with a system that isn't here now),
  `keyLost`, `damaged` and `newer`. In the last three nothing writes the file.
- **When the user is asked.** Opening a document asks nothing as long as its keyring is open: a locked one is said to be `locked`,
  and only a request that comes from a press (`isAsked`, `unlock`, and every change) lets the system put its question up.
  A sandbox's portal can't tell beforehand if it will ask, so there the first reading may bring the question up,
  once in a run. A document with no allowed secret never has the key asked for.
- **On threads of their own.** A request may wait for as long as the user looks at the system's question, and a password's key takes
  60 to 150 ms (measured on an M4 and in a virtual machine). The requests that need the key go one after another. A reading nobody pressed for waits 3 s behind a
  question and is `locked` then. `giveUp` and the window's end stop the wait; the key is taken whole or not at all.
- **The systems:**
  - Windows (DPAPI) never asks.
  - macOS: the host uses `/usr/bin/security`, with the key on its standard input. An item that BinEye made itself would belong to
    that build of BinEye, and macOS would ask for the keychain's password after each update. Started over SSH, BinEye can't use the
    keychain (`overSsh`).
  - Linux: the Secret Service over D-Bus, without libsecret. A desktop where the user has no keyring yet says
    `noKeyring`: one is never made. A snap and a Flatpak use the Secret portal. KDE's answers
    a cancelled question with new bytes each time, so there the store says `keyLost` until it's asked again.
- **A new key is read back** from the system and compared before a file is written with it: one that says it kept the key and
  didn't would cost every secret at the next start. If it isn't there the file stays as it was, and the answer is `noSystem`
  (`locked` from a portal, where it's what a cancelled question on KDE gives).
- **Several windows** are several processes, each with the key in its own memory. The file is read again for each
  request, and changed under `secrets.lock`. A window whose key was changed by another one is `locked` for a
  password, and asks the system for the new key by itself otherwise.
- **What it protects from:** somebody with a copy of the file, a backup or another account on the computer. A program that runs as
  the same user can ask the system for the key as BinEye does; with a master password it can't, until it's typed. So
  `bineye-cli --device-secret NAME` gives nobody more than they had: any script or program that the user runs could
  start it, and could read the same key without it. Only a master password keeps the secrets from those.
- **In memory** the host wipes the key, the values and the password after their use. The page gets the values as text,
  which JavaScript can't wipe, and the web view keeps its own copies of the messages for as long as it likes.

**`bineye-cli` reads the same file** (`src-bin/secrets/ReadStores.*`), for a user who asks with `--device-secrets` or
`--device-secret`, and never writes:

- `list` opens no key: the names, and which of them the document may use, by the same owner check. `read` gives the values of
  the ids it's asked for. The script decides which (`headless/commands/device-secrets.ts`): with `--device-secrets` the allowed ones,
  with `--device-secret` the one named, allowed or not.
- **No question ever comes up or waits**, as a pipeline has nobody to answer it. A locked keyring is said to be locked, and a system that
  doesn't answer within 10 s is given up.
- **Each BinEye of the computer** is looked at: the app's folder, then a Windows Store package's, the snap's and the Flatpak's.
  The key of a snap or a Flatpak comes from the portal, which gives it only to the app itself, so those stores open here only with a
  master password.
- **On Linux GIO is loaded when it's first needed** (`gio_at_run_time.h`), so the program starts in a container without GLib, and says
  there that no keyring is to be had.
- **A server for an agent can't get there.** `bineye-cli mcp` and `BinEye --mcp` have no option or tool for it, the app's server is started without the
  function, and the host refuses it once an agent is served (`ScriptHost::deviceSecrets`). `read-stores-tests`, a target of `src-cli`,
  holds that and the reading.

`device-secrets-tests` (`src-bin/secrets/tests/`, built with `--target device-secrets-tests`) holds the format, the requests and the
rules against a made-up system; `--system <folder>` tries this computer's own, with its own items alone.

### The secrets in a document

A document may keep values itself, encrypted with a password ([the format](../formats/DOCUMENT_SECRETS.md)). The engine does it,
the same one for every host, by three commands of `__bmCommand`:

- `secretsOpen` gives the values for the block and its password, `secretsSeal` a block for values. A new password
  makes a new key. Without one, the key of the last block that was opened or made is used, so nobody is asked again.
- **The engine has the key, and nobody the password.** The page sends the password once and keeps neither. `secretsLock`
  wipes the key, as the end of the engine does. The page sends it when the document is closed or another one opens;
  `docClose` doesn't do it, as Save As closes containers too.
- **`old`** is the block there was: what this version doesn't know in it is kept. That can't be read without its key, so the
  block has to be the one that is open, or the answer is `locked`.
- **A password's key takes 64 MiB and about 0.2 s** (measured in Chrome and with `bineye-cli`), so it's made in steps: on a thread of
  its own in the desktop's engine, and between the other work in the browser's. Other requests are answered meanwhile, in the
  browser within 13 ms, and a cancel gives it up. The browser's engine keeps the 64 MiB for later work, as it does with all memory. The memory is part of the store's
  budget; when it can't be had, the answer is `noMemory`.
- **An agent's server refuses all three** (`headless/script_host.cpp`), so an agent learns that a document keeps a secret and no more.
  `bineye-cli run --password-env` opens them for the user.
- **A refusal is a word**, `refused`: `locked`, `wrongPassword`, `damaged`, `newer`, `noMemory` or `tooLarge`. An error of the
  form names the member that is wrong and never what was in it. The engine wipes the key, the values and the texts of
  the command and of its answer after their use. The copies that the page, the web view and the host make on the way aren't wiped.

**Files without a path.** No webview tells the page where a dropped or a pasted file is, only its bytes. The
host may know, and the page asks it with `__bmGivenFiles(from)`, answered
`{ ok: true, files: [{ path, name, folder, size, temporary }] }`. A file it names is approved, as one picked
in the open dialog is, but not while it's only dragged over the window: `"drag"` tells the paths and the
names alone, without a look at the disk.

`temporary` (`links::isTemporary`) is a file in the system's temporary folder, or on Linux and macOS in `/tmp` or in
the folder a sandbox's portal lends files in (`$XDG_RUNTIME_DIR/doc`); in a Flatpak the place it was lent from decides. A file dragged out of a ZIP folder,
an archiver or a mail program is unpacked there and deleted later, so a link to it would soon find nothing:
the page keeps it in the document as one with no path, or refuses it when it's too large: the sentence says
to save it to a folder first.

- **Windows:** the page posts a `File` with `chrome.webview.postMessageWithAdditionalObjects({ bineyeFile },
  [file])`, which throws for one of no file, and asks for it as `"posted"` in the same go. WebView2 gives the
  host its path. The page asks for a file the document won't keep, to link it, and for one of 0 bytes:
  Chromium gives a symbolic link its own size, 0, and the host the size of what it points to. When the host
  has a larger one, the file is taken by its path.
- **Linux:** WebKitGTK gives the page no files at all: a drag of files shows as `text/uri-list` with nothing
  in it, and so does a paste ([webkit.org/b/271957](https://webkit.org/b/271957)). The host reads the
  addresses GTK hands any web view of the app, the sidebar's own window's too, as a drag comes in: those of
  the drag over it (`"drag"`, for their number), of the drop just made (`"drop"`, once), and the clipboard's
  (`"clipboard"`). A drag's files are forgotten when it leaves and when another comes (`DraggedFiles.h`), so
  a drop never gets another one's (`bm-given-files-tests`). An address that names another computer is left
  out. A drop there is always by the path. In a Flatpak the addresses lend nothing: the host asks the drag for the
  portal's key as it comes in, and takes the files with it in the drop itself, before WebKit hears of it. The program
  they come from ends the transfer as soon as the drop is done.
- **macOS:** the page has the bytes, and the paths are on the pasteboard WebKit reads them from. The one of
  drags keeps the last drag's files after its end, and has the next one's as soon as that starts: so the
  host reads it in WebKit's own `performDragOperation:`, in any web view of the app, before the page hears of
  the drop (`RouteSchemeMac.mm`, `bm-dropped-files-tests`). The page asks in the event of the drop (`"drop"`,
  once) or of the paste (`"clipboard"`, read then), and only when a file is one the document won't keep or
  is of 0 bytes (`askPaths`, `given-files.ts`). The two lists are in one order, which tells two files of one
  name apart. When they differ in length, as with a mail's attachment that has no file yet, or in a file's
  size, there is no path.
- **VS Code:** no path. The binding isn't there.

A file with no path comes as its bytes. The host writes the pieces of `take` into a file of its own beside
the working copies (`added.<pid>-<random>.tmp`), opens it to read as it does a picked one, and removes its
name at once: the bytes last as long as a handle of them, so neither a crash nor an engine started again
leaves or loses anything. A crash before the last piece leaves the file, and the next start of BinEye
removes it: by its process, which is gone, or by its age (an hour), as in a sandbox each run may have the
same number. The document has them in its working copy at its next write. Such a file can't be linked,
having no path, so the page sends only what the document will keep (UI.md, "Files dropped and pasted").

**A save over a file.** A Save to file node's Write and a save through the save dialog (a monitor's
value, a Diff's or a Report's text, an embedded source's data) go the same way: the destination
holds its old bytes until the new ones are whole. Open and commit both check for a file the engine
is reading. The host follows a symbolic link and stages the bytes beside the resolved destination,
under a short name when the file's own leaves no room for the suffix. The two differ only here:

- A bound Write needs a folder that allows a new file. A save through the dialog, over a file in a
  folder that allows none, writes into the file itself (the reply has no `staged`), and one that
  fails leaves it there with part of the data: once removed, it couldn't be made again.
- A save through the dialog to a new name, in a folder that allows no other new file, makes the chosen
  file itself (`created`): macOS and the Linux sandboxes can allow an app the name the user chose and
  nothing beside it. `saveCommit` leaves that file, `saveAbort` and a page's start remove it. When not
  even that name may be made, the answer is `folder-read-only`.
- A save through the dialog first opens the file that's there for writing, and closes it. One that
  another program holds, or that's read-only, is refused then, not after its data was written.

**A file that can be written but not replaced.** A replacement needs more rights than writing: on
Windows to change the file's permissions and to delete it, on POSIX to change its folder (a sticky
folder keeps somebody else's file from it). Some file systems can't do it at all, such as a WSL
folder seen from Windows. The host then copies the staged bytes into the file, cuts it to its new
length, flushes it and removes the staged file. A folder that lets files be made but not deleted
refuses the rename to a new name too: the host makes that file and copies into it. The file keeps its identity, its owner and all its
rights. `REPLACEFILE_IGNORE_MERGE_ERRORS` would get past the first of these on Windows, but the file
would lose the permissions given to it alone.

- On Windows the copy needs the file to itself: one that any program has open is refused with
  `save-file-open`. POSIX shows only another BinEye that writes it.
- A copy that fails before its first byte changes nothing. One that fails midway keeps the staged file
  and answers `save-stage-kept` with its path. That file has no process in its name, so no sweep
  removes it.
- The copy runs on a thread of its own, without the registry's lock. A page's start leaves it alone,
  and the app's close waits for its end: the staged file is the only whole one until then.

**In one step.** A staged file takes the old one's place with `rename` on POSIX, and on Windows with a rename
with POSIX semantics (`FileRenameInfoEx`, `AtomicFile::swapStaged`). `ReplaceFile` moves the old file to
`<name>~RF<…>.TMP` first: ended there, no file has the name (21 of 500 tries; none in one step). It's used only
where the one step can't be done, such as on a drive that isn't NTFS.

**The document's own file, replaced** (`own`). A Save that writes the file anew has the
old one open meanwhile, and that one would be lost with a replacement that has steps in between. So only the one
step will do, which also works while BinEye has the file open. What belongs to the file is given to the new one before, and if any of it can't be, the
file isn't replaced: its owner, access list, attributes, streams up to 1 MiB each and creation time.

- `open` and `work` ask first whether it can be done, before the page fills the staging file (`canSwap`), and
  `saveCommit` checks again that the path still has the file that was open. Any no is `cannot-replace`, with the
  file as it was and nothing beside it. The bytes are never copied into the file, as a stopped copy would be the
  only one: the page appends instead.
- The old file stays open under its id until the page closes it. The page opens the new one by its path.
- What an ended BinEye left beside a document goes when the document is opened for writing.

**What a refused save answers**, each code with words of its own in the app
(`tools.bitsmixer.document.failed`):

| Code | When |
| --- | --- |
| `being-read`, `being-written` | the sheet reads the file, or another save of this BinEye writes it |
| `save-file-open` | another program has the file open |
| `save-folder` | the folder of a Save to file node allows no new file |
| `folder-read-only`, `file-read-only` | the system denies a new file in the folder, or writing the one that's there |
| `disk-full` | the system says the disk is full. The engine's own writes say it as `diskFull` ([DOCUMENT.md](DOCUMENT.md)) |
| `file-changed` | another program has changed the file since the page looked; nothing was written. No words: the page asks |
| `save-destination` | the finished data couldn't be put into the file, which is as it was |
| `save-stage-kept` | the chosen file is missing, or holds part of the data; the staged file is the only whole one: `values.path` |
| `save-left` | `saveAbort` couldn't remove the unfinished file |
| `cannot-replace` | the document's own file, or its working copy, can't be replaced. No words: the page saves in the other way |
| `save-choice`, `save-destinations-unreadable` | the nodes' chosen files couldn't be recorded (a forgotten one or a Save As's copies too), or read |

An error with `values.left` names an unfinished file that couldn't be removed, and the message says
where it is. A `saveCommit` that worked names one in `left`: the staged file, whose bytes the chosen
file has.

A replacement keeps what belongs to the file: on Windows its access list, attributes, streams and
creation time; on POSIX its owner, group, mode, access list and extended attributes (macOS tags and
comments among them), and on macOS its flags and creation time. When one of them can't be given to the
new file, such as somebody else's file or a group the user isn't in, or when the file has other names
(hard links), the bytes are copied into the file itself, as above. A creation time that can't be set is
no reason for that, nor is a mode in a folder that has none, such as a WebDAV one that gvfs mounts.
A new POSIX file receives the usual mode from `0666` and the process umask.
If a Windows replacement leaves the destination missing, the host attempts to move the complete
staged file into place. When that fails, the host keeps the staged file and shows its path.
An abort or page reload removes uncommitted staging. A crash can leave a staged file for the next
Choose, Write or save to sweep, unless it has a short name, which doesn't say whose it is. The sweep
checks process IDs on this machine, so it can also remove staging written by another machine on a
shared folder. On Windows, the sweep skips a missing destination so a staged recovery copy stays
available.
The map briefly waits for its lock and retries read errors. A malformed map is kept under a
timestamped `.corrupt` name, and a successful read or write clears the recovery notice.
`approvalsCopy` copies bindings and approvals together on Save As. Opening a document prunes
bindings for nodes absent from its manifest.

The same map holds the monitor sidebar's pins (DOCUMENT.md, "The per-device map"): the
docFile ops `savePins` (`{ doc, docPath, sheet }`, answered `{ pins }`) and `saveSetPins` (with
`pins`, the monitors' ids in the tabs' order) read and write a sheet's entry under the same owner, and
`savePrune` takes an optional `pins` (each sheet's monitor ids) to prune the pins too, and an optional `secrets`
(the names of the document's Secrets) for those on this device that it may use. The two pins ops take
`place: "window"` for the pins of the sidebar's own window, kept under `window-pins:<sheet>` by the same
rules. A pins key of either kind is never a destination: `get`, `choose`, `adopt`, `forget` and the
offer ignore it.

`Links.cpp` classifies paths (refused, network, plain), normalizes them, finds the real path and
keeps the approvals (`approvals.json`, by document id; a network path's in memory); DOCUMENT.md, "Security".

### Requests

`bmRequests(call)` sends the HTTP requests that a user writes and presses *Send* for. The calls and the answers are typed in
`src-shared/typescript/tools/bitsmixer/requests.ts`, a reply in `src-shared/typescript/format/bitsmixer/request.ts`; how far one
is comes as `window.onBmRequestProgress(progress)`, at most ten times a second. An error is a code, never words: what libcurl
or the system says goes nowhere. A host without the binding sends nothing. Tests and the page's own work have a host of the
same shape without a network: `requests-test-utils.ts`.

| `op` | What |
| --- | --- |
| `send` | answered once the reply is there, or with a question (`ask`), or an error that says whether the server may have it (`wasSent`) |
| `cancel` | ends one at once |
| `body` | a piece of a reply's body, or with `part: "raw"` of the whole reply as it came; `file`: all of the body, or with the same `part` of the whole reply, as a file for the engine; `drop`: it goes |
| `allow` | what the user put in themselves, as the page says: it's sent without a question |
| `approvals`, `forget` | what the document may without one, by where it goes; one of them taken back |

- **The page names the values, and the host reads them** (`EngineValue`), as the last thing before the request goes. The engine refuses
  a covered value with the ids of its secrets ([ENGINE.md](ENGINE.md), "The cover"), so the host knows what each value is made with,
  whatever the page says. A secret whose name the page doesn't give is refused. A long value is read in windows: an edit
  between two of them begins it again, so it's never half of one value and half of another.
- **What the user put in themselves never asks. What came with a file or from an agent asks once,** and the host looks at each send
  whether it's allowed:

| What | What happens |
| --- | --- |
| The host was typed or pasted here, and so was each secret's place | sent, also to this computer, into the user's network, without encryption, and with a secret in the body |
| The host or a secret's place came with a file, or from an agent | one question |
| A value says which host it is, by a wire or a `{{name}}` that the user put there | sent when it has no secret and no linked file and goes out to the internet; else one question for each new server |
| The same, and it came with a file | one question for each new server |
| A secret in the address, or to another computer without encryption; a certificate that isn't right | refused |
| A cookie of a reply that came without encryption, back to the host that set it | sent the same way; never one with `Secure`, nor one that was made a Secret |

- **The user's own** is the page's word (`allow`), and the host believes it: the page is BinEye's own code. Whatever isn't covered is a question, whatever
  the page thinks. What a value gives is never said as the user's: for servers from values there is one word for the document (`fromValues`).
- **The document's variables** aren't values for the host: the page puts their texts into the address and the other fields, and the host looks at the address
  that comes out. A text that the user typed for a variable is the user's own, also in an environment that isn't picked yet, so picking it asks nothing. One that
  came with the file or from an agent is the file's, and picking its environment doesn't change that: a server with such a text in it is asked about, also when the
  user typed the rest.
- **A question** is made from what the host found: the address, the secrets and where each goes, the linked files, whether it leads into the user's network
  or to this computer. An answer names its question, holds once, for this document, method and address, and for nothing that wasn't in the question.
- **What is allowed** is kept by the scheme, host and port, with the secrets by their places, in
  `<app data>/BinEye/bitsmixer/request-approvals.json`: the user's own and *Always allow* alike, by the same owner as
  [a link's approval](DOCUMENT.md): a copy of the file at another path starts with none, and *Save As* takes them along, also none: those of a file that is replaced don't stay. The file is read at each send, so what
  another window takes back counts at once. A header's place is its name. A body's is the method and the path as it's written, with `{{}}` for a value
  (`POST /items/{{}}`), so a file that somebody changed to another path asks again. A value that gives the path may give any, also in such a file.
- **A secret is never in an address, and never goes to another computer unencrypted.** Both are refused. The cookies in the table are told from others by what
  the host saw come since the page's start.
- **Where it leads** is looked at twice: by libcurl's callback before each connection, with the address it connects to, and once
  more when it's connected. So a name that is looked up again to somewhere else doesn't get past it. Everything that isn't given out for the internet
  (`src-shared/iana/`) counts as near and is asked about. `localhost` is always this computer. Behind a proxy the
  host never learns the address, and only one that is written in numbers is noticed.
- **Redirects are the host's own**, off unless the request asks for them, and at most five. To the same host, port and scheme, and from HTTP to HTTPS of one host at their
  usual ports, everything goes along. To another server only `Accept`, `Accept-Language`, `Accept-Encoding`, `User-Agent` and `Range` do, so it's followed without a
  question; not so one that would take the body along (307 and 308), one whose address has a sent secret in it, one into the user's network or to this
  computer that isn't allowed, and the step from HTTPS to HTTP. There the redirect is the reply, with `stoppedAt`. 303, and 301 and 302 after a POST, go on as
  a GET without the body. A `Location` with spaces or UTF-8 in its path or query is read as browsers do, percent-encoded first, and all of the above looks at
  that address. Each that was followed is told and kept as the reply is (`redirects`): its status and headers, its own times, its request as it was sent, and
  its bytes as they came (`part: { redirect: n }`). Their bodies and the reply's together are held to the largest reply's limit. What came back in one
  covers that one alone. An error after a redirect says at which server it was (`server`), without the path and the query.
- **Cookies** that a reply on the way sets go along to every host they are for (RFC 6265, 5.1.3), within this one send, and `cookies` has each with the address that
  set it. A `Domain` must cover the host that set it and have a dot in it; paths aren't looked at. The host keeps none for the next send: the page does, and a wire takes them
  there (`cookies` in the call names the nodes whose value they are).
- **Nothing is sent twice.** Each request has a connection of its own: libcurl sends again by itself on a kept one that turns out
  closed. It also does after a 417, when a request has `Expect: 100-continue`. So that header goes out as it's written, but the body follows
  at once, without waiting for a 100, and the 417 is the reply.
- **A cancel** counts until the answer is given, also while the reply is searched: it's then `cancelled` with `wasSent`, and nothing of the reply is kept.
- **Limits:** TLS 1.2 or newer, HTTP/1.1; 10 s to connect and 60 s for everything (a request can say 1 s to an hour); a reply's body to 16 MiB (to
  256 MiB); what is sent to 256 MiB, its headers to 256 KiB. A reply that breaks off, or is larger, leaves nothing.
- **Certificates are the system's matter**: Schannel on Windows, SecTrust on macOS, OpenSSL with the distribution's list on Linux. There
  is no way past a bad one. Schannel doesn't give the certificate that it refused, so a second connection, which isn't checked and on
  which nothing is sent, reads it for the sentence and its day.
- **The proxy is the system's**: WinHTTP's on Windows, CFNetwork's on macOS, GIO's on Linux, scripts too. Never the
  environment's, never for this computer. One that wants a sign-in is an error.
- **A reply with a secret in it is covered.** Each secret that was sent, and each value made with one, is looked for in the body, the headers and the
  addresses: as it is, in hex, Base64 (also within other bytes), percent-encoded and as JSON escapes it, from 8 bytes on. Spaces and line ends at its ends
  don't count, and one that is itself percent-encoded is looked for decoded too. Such a
  reply isn't given to the engine as a file, as that one is on the disk as it is. A server that changes a secret in another way isn't noticed.
  A compressed reply (to a request with an `Accept-Encoding` of the user's) isn't searched inside, so a secret in it isn't noticed.
  `Set-Cookie` isn't searched, as it's covered anyway, and servers send the same session again with each reply. A cookie that was sent counts from 16 bytes on, each
  value by itself. So does each that this reply or one of its redirects sets: a login often says in its text, too, the session that its `Set-Cookie` sets. Cookies
  that no wire brought cover without a name (`covered` is empty then).
- **The reply as it came** (`raw`) is the last one's bytes: what libcurl's header callback gets up to the empty line, then the body. When it came in
  chunks, those bytes are kept beside the body, from libcurl's debug callback, which gets them before the chunks are taken apart: nothing here reads
  HTTP a second time. They may take twice the limit and 1 MiB; past that `raw` has the body without its chunks, and says so (`isJoined`). libcurl puts a header
  that is folded over several lines on one. `covered` names the stretches with the values of `Set-Cookie`, for who saves it.
  With one of these, or a secret in the reply, it isn't given to the engine as a file; the body alone is, when only the cookies are covered.
- **The time** (`tookMs`) goes from the send to the reply's last byte, with the redirects; what is done with the reply afterwards isn't in it. `times` has its parts for
  the last request, from libcurl's clock. The search for the proxy is ours. libcurl counts the way through a proxy's tunnel as TLS; here it's part of the
  connection, by the moment the proxy's answer comes. With a SOCKS proxy nothing tells that moment.
- **What is kept of a request** is what was sent with the secrets' names in the place of their values. When one is in the body, the
  size and the hash are left out, which tell something of it. No value goes into a log, an error or a file. What a document keeps of a reply is in
  [DOCUMENT.md, A reply](DOCUMENT.md#a-reply). libcurl's own memory isn't wiped.
- **A page's start** cancels what the page before it sent, and its replies and questions go. Closing the app cancels and waits at most 2 s.

`requests-tests` (`src-bin/requests/tests/`) has the service and libcurl against a server on this computer that answers as servers do and as
they mustn't, and counts what arrives; certificates and names are its own, so nothing leaves the computer:

```
cmake --build <build> --target requests-tests bm-engine-value-tests
node src-bin/requests/tests/run.mjs <build>/requests-tests
<build>/bm-engine-value-tests
```

`bm-engine-value-tests` reads from a real engine. `node src-bin/requests/tests/server.mjs` is that server by hand, and
`requests-tests --get <address>` one GET.

### A page's start

The engine and the host live as long as the app; a page doesn't. A reload of the page (the
webview can reload it) leaves what the page before it opened: its containers in the engine, each
reading its file through the engine's own handle (a duplicate of the host's), and the host's
records of those files. A second open of a document file the host holds is answered with the same
file id (no second handle: on Windows it would be a sharing violation). But once the host's record
of a file is gone while the engine still holds it for writing (closed by a page while an older
container still read it), the next open of that file fails: `CreateFile failed (32)`, and the
sheet says it couldn't reopen it ("locked") until the app restarts.

**The rule: a page's start gives up what the page before it held.** The page sends
`__bmDocFile({ op: "page" })` once, at its document's start on the desktop, before it restores its
session (`document.ts`). The host then:
1. ends the engine, when that engine was ever given a file (the first page of a run, or a page
   that opened nothing, keeps its engine and its cache);
2. closes every handle it opened for it (documents, inputs, links), and forgets their ids;
3. answers once the engine has ended, so the engine's `gone` event reaches the page before the
   answer, never in the middle of the restore that follows. The next command starts a new engine.

**Ended means the engine's process has exited**, not that its channel closed.
Until then the host waited for the channel: a large engine (hundreds of MB, a document of many
sheets and embedded sources) closes its channel well before its other handles, so the dying
engine still held its duplicates of the working copy and the document file when the restore
opened them. Windows refused that open (`CreateFile failed (32)`), and the reload's restore said
"The last document is open in another BinEye window" and started a new sheet, on every other
reload: the new sheet's engine was small and ended at once. POSIX's exit closes the descriptors
one by one after the memory, so the lock (`flock`) could outlive the channel there too. Now
`died()` marks the engine `exited` once it has been reaped, and `page` waits for that (up to
15 s; past that it says so in the log and answers anyway). An engine that ended by itself just
before (a crash, its limit) and is still going is waited for the same way. `bm-page-tests` drives
the host as a page does, with a 1.5 GiB engine killed while busy: on HEAD before the fix, 12 of 12
answers came while the engine's process still existed.

Approvals stay: they're the app run's (a path picked, handed over or saved to). Why not reuse the
handles the host has instead: that's what it already does, and it isn't enough. The old page's
containers stay open in the engine, so a later close of that file by the new page (a Save As
elsewhere) drops the host's record while the engine still holds the file, and the next open fails
the same way. Giving everything up at a page's start leaves nothing behind.

The op is optional: a host that doesn't know it refuses it (`bad-command`) and the page goes on, and a
page that doesn't know it never sends it. So the bindings' version isn't raised.

The page has its part too: an *Open* of the document already open (the session's file reopened
at the start, then the same file from the command line) gets the same file id for its new
container, and closing the old container leaves that file open (`closeContainer`'s `keepFile`).
Before 119 it closed it, which dropped the host's record while the new container read the file.

Proven on a Release build: Save As a document of three sheets, close the app, start it
with the file as its argument, reload the page twice. Before: the first reload showed "couldn't
reopen", `locked`, `CreateFile failed (32)`; the second an Untitled sheet (the working copy's own
open failed the same way). After: the three sheets each time, the active one shown, the old
engine ended about 7 ms after the host's kill.

**`__bmReveal({ path, doc?, docPath?, folder? })`**: *Show in folder*. The host asks its
own `known` (above) first, and refuses any other path (`not-approved`): a page can't make it open
the file manager anywhere it names. The document's name in the file row asks it in both tools, from
its popover and its menu (`ui/file-toolbar/document-name.tsx`); Words' document reopened at launch was picked in an
earlier session, so the app's own documents are known by their extension. Then, on the UI thread, the platform's file manager opens the
file's folder with the file selected (`revealInFileManager`, in each platform's route file, as
they're the files built one per platform):

- Windows: `ILCreateFromPathW` and `SHOpenFolderAndSelectItems`;
- macOS: `NSWorkspace activateFileViewerSelectingURLs:`;
- Linux: `org.freedesktop.FileManager1.ShowItems` on the session bus (Nautilus, Nemo, Dolphin,
  Thunar...), else `xdg-open` of the folder (nothing selected). In a Flatpak, `OpenURI.OpenDirectory` of the portal,
  which takes the opened file.

With `folder: true` (*Open folder* on Save to file) it opens the folder itself (`ShellExecuteEx` on
its item list, `openURL:`, `ShowFolders`), and only a folder one of the document's nodes writes to.

A file that isn't there, or a file manager that doesn't open, answers `unavailable` with the
reason, which the popover shows. A sheet reopened in a later session names files the host no
longer knows (an embedded file's `origin`): those are refused until they're approved for the
document. A file picked to embed is approved for the document as it's picked
(`linkCreated`), so the user's own sheets show it; for any other path the popover asks with the
links' *Allow* (`allow`), then asks the host again, which still decides.

## The page and the host

The page and the host it runs in are built apart in development: a debug build of BinEye loads
the dev server's page, which may be newer or older than the build. A release embeds its own page, so
the two always match.

- **The host's bindings have a version:** `kBindingsVersion` (`Bindings.h`), which `__bmInfo` gives
  as `bindings`. It's raised whenever a binding, its arguments or its replies change. The engine's
  protocol version (`bineye::bitsmixer::proto::kVersion`, below) is the host's and the engine's, not the page's.
- **The page checks it** (`hostMatch` in `client/desktop.ts`, against its `BM_HOST_BINDINGS`)
  before it uses any document file: at the document's start (`document.ts`). Not the presence of
  one binding: a host may have `__bmDocFile` and still differ from the page.
- **A host without the version, or of another one,** is one the page doesn't match:
  - nothing about documents runs: no working copy, no restore, New, Open, Save and Save As off;
  - the sheet says it once, at its top left, quietly: "This BinEye app is older than this page.
    Rebuild the app." or "This BinEye app is newer than this page. Rebuild the page.", then "Open and
    Save are off until they match; the sheet itself works." Dismissed, it stays away for the
    session;
  - the sheet itself works (the engine's commands are the same).
- **Versions:**
  - 1: the bindings of the table above, `__bmDocFile`'s first ops. A host without the field is older
    still.
  - 2: `__bmReveal`, and `__bmDocFile`'s `known`. A host of version 1 under this
    page says "This BinEye app is older than this page. Rebuild the app."
  - 3: no binding changed, but the engine the host runs takes a patched input (`{ entry
    | file, patch }`, DOCUMENT.md "The patch") and `add` from one, which the page sends for a large
    Input value's edits. An app built before it would refuse them, so it is "older" and is told to
    rebuild. The web and VS Code carry their engine with the page (the engine's stamp keeps it
    current), so only the desktop needs this.
  - 4: the working-copy ops take the document's file (`docPath`), and `workMove`.
  - 5: `__bmDocFile`'s `library`.
  - 6: `__bmHistoryMenu(editing, undo, redo)` updates the macOS Edit menu. AppKit handles
    field undo and redo when a field has focus. Otherwise the native items call the page.
  - 7: `__bmCommand` takes `valueWrite`, which `__bmCancel` cancels by its `rid`.
  - 8: `docCompact` takes a `step`, and `docCompactMore` goes on.
  - 9: `__bmDocFile`'s `take`, and `__bmGivenFiles`.
  - 10: `__bmDocFile`'s `resolve` with `read`, and `head` with `whole`.
  - 11: `docCheck`.
  - 12: `bmChooseSecretsFile`, and `__bmDocFile`'s `secretsFile`, `secretsRead` and `secretsForget`.
  - 13: `bmDeviceSecrets`, and `savePrune`'s `secrets`.
  - 14: `__bmCommand` takes `secretsOpen`, `secretsSeal` and `secretsLock`; `__bmCancel` cancels the first two by their `rid`.
  - 15: `bmRequests`.

Proven: the page of this change under a debug build of the commit before it (which has
`__bmDocFile` but no version) said "older", turned the four buttons off, put nothing in the
toolbar, and ran the AES chain; this change's own Release build matched (`bindings: 1`).

### The chain library

**Export and import** add no command: an export is written as a document's Save As is
(`showSaveDialog`, `__bmDocFile` `open` with `create`, then the engine's `docCreate` and `docSave`
of a container holding only its manifest); an import reads the document the user picks in
`showOpenDialog` through the engine's own read-only file open (`__bmOpenFile`, as an input's file is
read) and `docOpen`.

The library of chains (bitsmixer-chains.md 2.6) is `<app data>/BinEye/bitsmixer/library/`, beside
`work/` and `approvals.json`, so a test profile's `APPDATA` (`HOME`, `XDG_DATA_HOME`) holds it too:

```
library/
  .lock                                   the library's lock file
  chains/<chain id>.json                  one file per chain
  removed/<chain id>.<time>.json          a removed chain, kept 30 days
```

- **A file** is `{ "tool": "bitsmixer-library", "version": 1, "revision", "chain", "uses" }`
  (`format/bitsmixer/library.ts`). `revision` is a token each write makes afresh (`r-` and 32
  random hex digits), never a counter, so a chain removed and added again never brings an old one
  back. The host reads only a file's header; the page reads the definitions through the format's
  checks before it writes, and lists a file that fails them as unreadable, with its words.
- **One rule set:** the header (one JSON value as `JSON.parse` reads it, this tool, version 1,
  `uses`, a revision token, a chain id), the ids and a removed file's time are written in
  TypeScript and in C++, and both run the same cases, `format/bitsmixer/library-cases.json`
  (Jest, and `bm-library-tests`). The JSON check is the engine's own JSON reader (`JsonIndexer`,
  the JSON dialect, through `bineye/record/json_check.h`, a C++20 library linked privately as the
  engine's entry point is): json-c, even strict, accepts more than JSON (`NaN`, single quotes), so
  json-c only reads the fields of a text the reader accepted. A file is read as UTF-8: bytes that
  aren't UTF-8 (a lone continuation byte, an overlong form, a surrogate) read as the empty text,
  which no check accepts, as the page's hosts read them (`libraryTextOf`, a fatal `TextDecoder`).
- **A write** names the token it read (`expect`, null: the chain must not exist), and its text has
  a token of its own. Under the lock the host reads the file again: another token, a file gone or
  one there already is `changed`, with the current text; a file that can't be read (or holds
  another chain) is `unreadable`, and is never overwritten. Then the text is written whole by
  `AtomicFile`: a temp file beside it (`<name>.<pid>-<48 random bits>.tmp`, made only if no file
  has the name, so a temp file a killed process left never blocks a write), flushed
  (`FlushFileBuffers`, `fsync`), renamed over the old one
  (`MoveFileExW` with `MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH`, retried while a reader
  holds it; `rename` and the folder's `fsync`).
- **The lock** is held while a write, a remove, a restore, a delete or the open's sweep checks and
  renames: Windows opens `.lock` sharing nothing, so another window's open fails until the handle
  closes; POSIX takes an exclusive `flock` on it. Both go with the process: a window killed holding
  it never leaves the library locked. A writer waits up to 30 s (`busy` after that), polling every
  20 ms, on a thread of its own, never the UI thread.
- **The threads:** each operation's thread is counted. `shutdown()` ends their lock waits at once
  (`cancelled`) and waits for them, and a reply reaches the page only while the window is alive
  (`Bindings`, `alive`, checked again on the UI thread), so none answers a webview that's gone.
  `shutdown()` runs once: the exit handler's call after main's returns at once.
- **Removed** moves the file to `removed/<id>.<time>.json` (UTC to the millisecond, no colons),
  under the same check; **Restore** moves it back while no file of that id is there (`exists`
  otherwise, with that file). **A removed file is deleted only when its time is 30 days old by the
  host's own clock** (`young` before), whoever asks; the page asks at the library's first open.
- **Open** removes the temp files a writer killed mid-write left: under the lock nobody is in the
  middle of one.
- **The other windows** are other processes with no news between them: a page reads the library
  again when its window is focused or shown, and before every write (`desktop-library.ts`).
- **A test build's pause:** CMake's `BM_LIBRARY_TEST_HOOKS=ON` (off by default) passes `AtomicFile` a
  pause between the temp file and its rename (`BINEYE_BM_LIBRARY_WRITE_DELAY_MS`), so a window can
  be killed while it holds the lock; a shipped write has no seam. It can't reach a release: a
  Release configure with it on stops (CMake), a Release compile stops (`#error` with `NDEBUG`), and
  `build:release` configures with it off. `bm-library-tests` (built on request) checks the shared
  cases, the lock and its cancel, the whole write, the tokens, scenario 7, two writers and Removed.

Proven: two windows of a scratch build on one scratch `APPDATA`; a write in one, seen in
the other when it was focused; a stale write answered `changed`; two writes of one chain at once,
one `changed`; two chains at once, both written; remove and restore; a third window killed halfway
through a write left its temp file and the old file intact, and the next open removed the temp
file. A stale write (read, removed and added again elsewhere, then written) answered `changed` with
the new chain's token; a window closed while its write waited on another window's lock exited
cleanly (code 0) in 392 ms, and the other window's write went on. A killed writer's temp file had a
random name, and the next open removed it. `bm-library-tests` passes on Windows, macOS and Ubuntu
with the engine's JSON reader.

### Files written whole

Every file the host writes whole goes through `AtomicFile`: the app's storage file
(`HostStorage`), the chain library, the link approvals (`Links.cpp`, `Approvals::save`) and the
working copies' notes (`WorkCopies.cpp`, `writeNote`). A temp file a killed process left is swept
by the folder's owner once it's an hour old (`AtomicFile::sweep`; a younger one may be another
window's write in progress): the storage file's at the first read, the approvals' at their first
load, the notes' when the working copies' folder is first listed (`adoptOld`), and the library's at
each open, under its lock, at any age.

## The protocol (version 2)

**The channel:** two anonymous pipes on Windows (the engine's stdin and stdout, the only handles it
inherits), a Unix stream socket pair on macOS and Linux (descriptor 3 in the engine). The engine
duplicates them and points its stdin and stdout at the null device, so nothing else can write into
the channel.

**A frame:** a 24-byte header, little-endian, then `length` bytes of UTF-8 JSON.

| Field | Bytes | |
| --- | --- | --- |
| `magic` | 4 | `BMH1` (`0x31484D42`) |
| `kind` | 2 | below |
| `flags` | 2 | bit 0: a descriptor travels with the frame (POSIX, `SCM_RIGHTS` on its first byte) |
| `id` | 8 | the command's id; its reply carries it |
| `length` | 4 | at most 16 MiB; a longer payload is read past and refused |
| `reserved` | 4 | 0 |

| Kind | From | Payload |
| --- | --- | --- |
| 1 Hello | host | `{ protocol, budget, limit, spillLimit, spillRoot, threads, test }`: the first frame; `limit`: the most the engine's process may hold (the OS limit below, or the watchdog's) |
| 2 Command | host | `{ cmd, ... }` (below) |
| 3 Reply | engine | the answer to the frame of the same id: `{ ok: true, ... }` or `{ ok: false, error: { code, message, key?, values? } }` |
| 4 Event | engine | `{ event: "status", generation, nodes: { id: status } }`: 10 a second at most while work goes on, and once when it stops |
| 5 File | host | `{ file, stamp, size, writable?, handle? }` and the handle; `writable`: a document the engine may append to |
| 6 Region | host | `{ region, size, handle? }` and the handle: shared memory the engine writes windows into |
| 7 Test | host | `{ test: "crash" \| "alloc", bytes }`: only an engine whose Hello said `test` (the self-test) |
| 8 Bye | host | the engine exits |

**The version.** `bineye::bitsmixer::proto::kVersion` in `Protocol.h`, raised on any change to the frames or their
payloads. The engine refuses a Hello of another version: it replies `{ ok: false, error: { code:
"protocol" } }` and exits with code 2. Each version:

- **1**: the frames above.
- **2**: the File frame's `writable`; the document commands.
- **3**: the Hello frame's `limit`.

**Commands:**

| `cmd` | Fields | Reply |
| --- | --- | --- |
| `load` | `graph` (the JSON form, ENGINE.md and `session/graph_form.h`; an input's value is `{ file }`, `{ entry }`, either with a `patch`, `{ hex }` or `{ text }`) | `generation` |
| `edit` | `edit` | `generation` |
| `status` | `nodes?` | `generation`, `nodes` |
| `stats` | | the store's numbers |
| `request` | `node`, `port?`, `offset`, `length`, `priority?`, `pin?`, `region`, `dst`, `cap` | when it's done: `outcome` (`value`, `error`, `cancelled`, `stale`), `state`, `length`, `size`, `cut?`, `error?` |
| `valueWrite` | `node`, `port?`, `offset`, `length` (≤ 64 MiB; 0 with `last` alone), `priority?`, `file`, `at`, `last?`; from the page also `rid`, which `__bmCancel` takes | when it's written: `outcome` and `state` as a request's, `written` (less than `length` where the value ends), `size`, `cut?`, `error?`. The file is cut at `at` first, and `last` flushes it; the same files and the same `at` as `fileWrite` |
| `cancel` | `rid`: the request's or the write's frame id | `found` |
| `secretsOpen` | `block`, `password`; from the page also `rid` | when it's done: `values` by name, `refused`, or `outcome` `cancelled` ("The secrets in a document") |
| `secretsSeal` | `values` (all that the block is to keep: `{ name, value, was? }`, `was` being its name in `old`), `password?`, `old?`; from the page also `rid` | when it's done: `block`, `refused`, or `outcome` `cancelled` |
| `secretsLock` | | nothing; ends the two above as `cancelled` |
| `closeFile` | `file` | `found`; the `valueWrite`s into it end first, as `cancelled` |
| `docOpen` | `doc` (the page's name for it), `file`, `writable?` | `entries`, `fileSize`, `dead`, `manifest`, `torn`, `truncated`, `scanned`, `ms` |
| `docCreate` | `doc`, `file` (a new, empty file) | `created` |
| `docSave` | `doc`, `manifest`, `add?` (`{ name, mask?, from }`: `from` is `{ file }`, `{ doc, entry }`, `{ hex }`, `{ text }`, or `{ file, patch }` / `{ doc, entry, mask?, patch }`), `drop?` | `written`, `fileSize`, `dead`, `entries`, `ms` |
| `docCompact` | `doc`, `into`, `file` (an empty file), `manifest`, `add?`, `drop?`, `step?` | as `docSave`; `into` is then open. With a `step` it writes at most that many bytes of entries, and answers `more: true` with `done` and `total` while there are more; a `docClose` of `into` gives it up |
| `docCompactMore` | `into`, `step?` | the next step of that compaction, answered the same way |
| `docExport` | `doc`, `entry`, `mask?`, `file`, `step?`, `at?` | `written`, `more`, `ms`: the entry unmasked into the file. With a `step` it writes at most that many bytes; the next step takes the `written` of this one's answer as its `at`, from any open document that has the entry. At 0 the file is emptied first, and the last step flushes it |
| `fileWrite` | `file`, `at`, `hex`, `last?` | `written`, `ms`: the bytes at `at` (at 0 the file is emptied first; `last` flushes it); only a save target's file (its File frame's `saveTarget`), `at` at most its length |
| `docInfo` | `doc` | as `docOpen`'s entries |
| `docCheck` | `doc`, `entry`, `step?`, `at?`, `crc?` | `at`, `crc`, `more`, and at the end `damaged`: whether the entry's bytes differ from the CRC they were stored with. With a `step` it reads at most that many bytes; the next step takes the `at` and `crc` of this one's answer, from any open document that has the entry |
| `docClose` | `doc`, `keep?`: the file is let go of and the id kept, for a `docOpen` of the same file under it, whose entries' values the cache still has | `found` |
| `fileQuick` | `file` | `size`, `quick`, `ms` |

ENGINE.md, "Documents", has the fields of `add` (copied from a file or another document's entry).

A request's bytes go to `[dst, dst + length)` of the region; `length` is at most `cap`. Bulk
never goes on the channel.

**Hostile input.** The engine checks every frame: the magic, the kind, the JSON, every field's type
and range, the region and the destination (`dst + cap` inside the region), `length` against `cap`,
`offset + length` against overflow, a handle that isn't an open file or a mapping. A bad frame gets
an error reply and the engine goes on; only a closed channel or another protocol version ends it.
The self-test sends 21 hostile frames and checks the same engine answers after them.

**Threads in the engine:** one reads frames and answers the synchronous ones; a completer, woken by
the evaluator's listener (`Evaluator::setListener`), copies finished windows into their regions,
replies, and sends the status events. The evaluator's thread pool has the hardware's threads less
one, 2 to 8.

## The routes

The bindings carry the commands and the small replies everywhere; the bytes go by the webview's
own route:

| Webview | Route | How a window gets to the page |
| --- | --- | --- |
| WebView2 | **E: the SharedBuffer** | the host creates one 64 MiB `ICoreWebView2SharedBuffer`, posts it to the page, and gives its file mapping to every engine. The page cuts it into 16 slots of 4 MiB; a read (`__bmRead`) names its slot, the engine writes the window there, and the reply says how many bytes. The host copies nothing. Needs WebView2 SDK 1.0.1661 or later (the app pins 1.0.2903.40) and as new a runtime |
| WKWebView | **D: the custom scheme** `bineye-bm:` | a `WKURLSchemeHandler` set on the `WKWebViewConfiguration` before the view exists, through the webview fork's `configure_hook`. It checks the origin on the main thread and queues the request; the reply is copied on the host's reader thread and fed on the main thread (`didReceiveResponse:`, `didReceiveData:` in 4 MB pieces at most, `didFinish`). Not from the reader thread: WebKit accepts those calls there, but each waits for the main thread, and with the handler's lock held across them that was a deadlock |
| WebKitGTK | **D: the custom scheme** | registered on the default web context before the view exists, CORS-enabled. It checks the view and the origin and queues the request; the reply is one `GBytes`, finished back on the main loop |

**The rules (14.5.1):**

- **No custom-scheme reply larger than about 1 MiB.** The host's scheme region is 16 MiB in 16
  slots of 1 MiB, and a request asks for one slot at most; bulk is a series of requests (the
  client's pieces). A request that finds no free slot waits for one.
- **The host's main thread is held only briefly:** each handler checks and queues; the engine's
  answer arrives on the host's reader thread, which never waits for the main thread. What must
  run on the main thread (WebKitGTK's and WKWebView's replies) is posted there.
- **Only the app's page reaches the scheme:** the handler refuses any origin but the app's (the
  embedded server's, or Vite's in a debug build) and, on WebKitGTK, any other view. The reply's
  `Access-Control-Allow-Origin` is that exact origin, never `*`.

**The scheme's request and reply:**

```
bineye-bm://engine/w?rid=7&node=aes&port=out&offset=0&length=65536&priority=10&pin=1
```

The reply's body is framed, so no custom header or CORS exposure is needed: `[the JSON's length:
u32, little-endian][the reply's JSON][the window's bytes]`.

**Events** reach the page as `window.__bineyeBm.onEvent({ event: "engine" | "status", ... })`.
When the window goes, `BitsMixerBindings::detach()` stops them first: the webview runs its
queued calls in its destructor, after its browser is released (the fork's WebView2 backend now
ignores a script evaluated then).

## The client API

`src-shared/typescript/tools/bitsmixer/client/`: **one interface (`BmClient`), several transports
(`BmTransport`).** The desktop's transports are in `desktop.ts`; the web worker's, which VS Code
uses too, is `web/transport.ts` (WEB.md, kind `"worker"`). Nothing WebView2-specific is in the
client.

```ts
const client = new BmClient(await createDesktopTransport());
const { file } = await client.openFile(path);          // a file the user picked (the web: a File)
await client.load(graph);                               // the generation
await client.edit({ setParam: { node: 'aes', param: 'iv', value: { hex: '...' } } });
const r = client.request('aes', undefined, 0, 65536, { priority: 10, pin: true });
const w = await r.result;  // { bytes, offset, size (null while a prefix), state, cut? }
r.cancel();                // or { signal } in the options
client.on(e => { /* status, engine-started, engine-gone, restart, failing */ });
await client.status(['aes']);
```

- **Pieces.** A window larger than the transport carries in one call (`maxPiece`: 4 MiB on the
  shared buffer, 1 MiB on the scheme) is asked as a series of pieces, which stop where the value
  ends.
- **A cancel** is sent every 300 ms until the engine answers, by a client with `waitsAfterStops`. The
  desktop's can come before the engine has the request, as when all 16 slots of the scheme are in use: it
  finds nothing to cancel then, and what works on for nobody would keep a slot.
- **Errors** are `BmError` with a `code`: `engine-gone` (with its `reason`), `cancelled`, `stale`,
  `op-error` and `refused` (with the engine's i18n `key`, `values` and `node`), `bad-command`,
  `unavailable`, `transport`.
- **A restart.** When the engine goes, every pending request ends with `engine-gone`. The next call
  first sends the new engine the last loaded graph and every edit command since, in order, then
  emits `restart`. A `started` event from an engine the client hasn't seen (another pid) does the same,
  unless a replay is under way: the worker's transport starts its engine as the replay's first
  command comes, and a second replay would follow. A document's command needs only the documents opened
  again, not the graph. A document that `docCreate` made and no `docSave` has answered for is opened
  first too, as a save can be written and its answer lost with the engine. It's made again only when its
  file has no container (`notContainer`, `notBitsMixer`, `noDirectory`, `badDirectory`, `badZip64`);
  any other error is the call's.
- **What stops each engine** (`waitsAfterStops`, the app's client; `stop-suspects.ts`). Views ask again
  by themselves, so a sheet that ends the engine would start one after another without an end. An engine
  that ends doesn't say why, and it can have had many calls.
  - All it had without an answer are _suspects_. Everything else is asked as always. The suspects are
    asked again one at a time, once the engine has nothing else to do: what is worked out from another
    suspect after it (`value-needs.ts` reads that from the graph), then the one with the fewest stops,
    then the last one asked for. An answer clears one.
  - What works for long is given up for them: when a suspect has waited for 300 ms, all that the engine works
    on is cancelled there, suspect or not, and asked again after the others; whoever asked for it hears
    nothing of that. Those left have all worked for long, and go on together, but for one that another suspect
    waits for: it can be a quick one behind a long one in the engine, and goes alone. When their engine ends too, they
    are tried alone in turns, each four times as long as the one before, so that one that works for a while
    before it ends the engine is found beside one that works for hours.
  - A suspect that ends an engine alone is a _culprit_: two engines ended at it, the second with nothing
    else to do. It waits, and so does what is worked out from it. The rest of the sheet has its results.
  - A load or an edit that is taken, and `resume()`, have the culprits tried once more, each in its turn. For
    `resume()` and `tryAgain()` what works is given up as above. After an edit they wait until it's done: else each letter
    typed elsewhere would begin a long calculation anew. What the edit changed is asked at once, as it's
    another value, and what is known of the value before it goes, as an engine can have ended at that one
    after it had the change.
  - `failing` names the culprits' nodes that a view asks for, and `culpritOf` the one that a value waits
    for. A culprit that is tried again stays named until the engine has worked on it for 300 ms, so
    that the page doesn't blink, but not after `tryAgain()`, the user's own: then it's named once it has
    ended another engine; one that nobody asks for any more is named no longer. It stays known until
    the next load, edit or `resume()`, for a view that asks late, as one in a hidden tab does.
  - A graph that was being sent as an engine ended goes to the next one before anything is asked. One that
    ends two engines alone isn't sent again until it's another one (`graphHeld`, and `graph` in
    `failing`). Nothing is asked of an engine without a graph.
  - **How many engines start:** for a change of the sheet or a `resume()`, at most two and one more for
    each culprit, however late anyone asks. The first ends with everything it was asked, each culprit ends
    one, and the last goes on. One more ends when a culprit works for a while first, together with others that
    do. A request that comes in just as a culprit is tried is suspected with it, which can cost one more.
  - A request with `now` is the user's own, as a copy: where a view's would wait for a culprit, it ends
    with `engine-gone` and the reason `held`. That is the client's own answer: no engine stopped, and
    the one that runs keeps its graph.
  - An engine that the page replaced itself (`killed`) counts for nothing. A client without the option,
    as the command line's, waits for nothing: each call ends with its error.
- **Files.** `openFile` takes a path on the desktop (one the user picked in the open dialog), and a
  `File` or an OPFS file handle on the web (WEB.md); each transport refuses the other kind.

Jest tests: `framing.test.ts` (the scheme's URL and body, pieces, the slot pool) and
`client.test.ts` (the client's state over a fake transport: pieces, errors, cancel, the restart
and its replay); the web's in `web/` (WEB.md).

## The self-test

**`BinEye --bm-selftest <out.json>`** ships in every build, so the release task can run it on each
package. Nothing in the app's UI reaches it: the page is served by the app's own server only in
this mode (`/__bineye/bm-selftest/`), and never goes into `dist/`. `build-selftest-page.mjs` takes
the client, the script and every module they import, each in its folder under
`src-shared/typescript`. An import the page can't have (a package, an alias) stops the build, and a
Jest test before it.

1. It writes a 2 GiB generated Base64 file in `<temp>/bineye-bm-selftest-<pid>/` and approves it.
2. It opens a hidden window on the page (Windows: off screen, its frames kept running with
   WebView2's background flags; macOS: nearly transparent, above the other windows, with App Nap
   off; Linux: nearly transparent, above the others) with its own WebView2 profile in that folder.
3. The page runs a fixed script through the real client and route, against an engine with a
   512 MiB budget: a chain (Base64 → AES-CBC → Reverse) on the file; previews, a seek,
   edits and their undo, kept and cold 64 KB windows, a full run, cancels; the engine killed
   mid-run, a crash, a stack overflow on one of the engine's pool threads, a limit
   breach, the next request after each; hostile frames; a host of another protocol version; and,
   last, the frame gaps at 4 windows per frame, against an idle control and the same allocations
   with no engine. It checks bytes against the generator, Base64 against the input, Reverse
   against AES-CBC. The script is the web's too (`selftest/script.ts`, WEB.md); `selftest.ts`
   gives it the desktop's host: the file, and the desktop's own failures.
4. It writes `out.json` (every check, every measure, the engine's events), removes its folder and
   exits: 0 when every check passed, 1 when one failed, 2 when the script didn't finish.

A deadline bounds it: 15 minutes, and 2 minutes after the page saved its results before the frame
gaps. A locked screen draws no frames, and WebKit's timers stop with them, so on a locked Mac or
GNOME session the run ends there, with every check but the frame gaps. At the deadline the main
thread ends the run as usual; if it hasn't written the results 30 s later (it's stuck), the
deadline's thread ends the run without it: it kills the engine by its pid, and on Windows the
WebView2 browser it started; writes `out.json` with what the page saved (`"forced"`), removes the
folder, and exits with 2.

`BINEYE_BM_SELFTEST_STALL` (test only) proves that: `frames`, the page's frame step never ends;
`main`, the host's main thread blocks for good once the page has saved its results.

The overflow (test only, a test frame `{ test: "overflow" }`, which only a self-test engine
takes): the engine sets an evaluator hook that recurses as the next slice starts, on a pool
thread, until its stack runs out. On macOS and Linux the engine must end by its own handler (exit
code 5, `crash`) and macOS must write no crash report: without the handler the same run ends with
exit code 132 and a report in `~/Library/Logs/DiagnosticReports` on the M4.

The targets it checks: previews and cancels under 100 ms and 50 ms (14.5.2), kept windows under
5 ms at the median (S1), seeks and cold windows under 100 ms, frame gaps at *k* = 4 no worse than
the worse of the two controls (the longest gap at most 4 ms longer, no more gaps over 34 ms). The
allocation control is there for WKWebView: about 180 frames after the warm-up's 64 MiB of windows,
the page's heap takes one pause of 25–35 ms on the M4, wherever those frames fall.

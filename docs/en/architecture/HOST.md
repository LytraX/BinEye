# Hosts

BinEye's app (`src-app`) runs in four places: the browser, the installed PWA, the desktop app (a C++
host with a WebView2 / WebKit webview, `src-bin`), and a VS Code webview (`src-vscode`). The browser and
the PWA add nothing to the web platform. This page describes what the other two give the app, and what
the app gives them.

Types: `src-shared/typescript/host/bindings.ts` (bindings, results, error codes, `window.bineye`).
`src-app/global.d.ts` declares them on `window`.

## Desktop (C++ host)

The host (`src-bin/bineye.cpp`) starts an embedded HTTP server, opens a webview window on it and adds:

- **bindings**: functions on `window` that call C++ (the webview library's `bind`);
- **init scripts**: code that runs at the start of every document, before the page's scripts.

### The UI's origin

The embedded server binds to a **random free port** on `localhost` (`Server.cpp`,
`bind_to_any_port`), and the release app is served from `http://localhost:<port>`. A debug build
(`BINEYE_DEBUG`) loads the Vite dev server instead (`http://localhost:5173`); the embedded server
still runs, for the storage route below.

Because the port changes on every launch, the origin changes too, and anything the web platform keys
by origin (localStorage, IndexedDB, the File System Access permissions) starts empty on every launch.
That is why the desktop stores its data in a [storage file](#the-storage-file) through the host.
A fixed port was considered and rejected (D6): its fallback, when the port is taken, would silently
lose the data, and another program could own the port.

### `window.bineye`

Set by the init scripts, in this order, on every document:

| Property | Set by | Value |
| --- | --- | --- |
| `os` | `AcknowledgeBackend.h` | `{ platform: 'windows' \| 'macos' \| 'linux' \| 'unknown', arch: 'x64' \| 'x86' \| 'arm64' \| 'arm' \| 'riscv64' \| 'riscv32' \| 'unknown' }` (compile-time) |
| `backend` | `AcknowledgeBackend.h` | `{ implementation: 'cpp', msPackageName: string \| null }`: the MSIX package's full name, or null when the app isn't packaged |
| `args` | `InitializeFrontend.h` | `{ error: string \| null, filePath: string \| null }`: the command line. `filePath` is the absolute path of the file argument (it must exist); `error` is the reason the arguments were refused, with the usage text |
| `storage` | `HostStorage.cpp` | the storage file's content, `Record<string, string>`, read when the document is created; `null` when the host couldn't read it |
| `storageUnreadable` | `HostStorage.cpp` | the name of the unreadable storage file the host kept aside for this load, or `null` |
| `beforeClose` | the app (`persistence.ts`) | called by the host when the window is asked to close; see [Closing](#closing) |

`storage` and `storageUnreadable` are only set in the app's own top-level document (not in frames or
the initial blank page).

The app reads them in `src-app/utils/system.ts` (`isCppBackend`, `isWindows`, `isMsStorePackage`),
`use-index-controller-handler.ts` (`args`) and `src-app/utils/store/host-storage.ts` (`storage`).

### Bindings

The webview passes a binding's arguments to C++ as a JSON array, parsed by hand with json-c. Each
binding returns a promise. All of them except `openExternalUrl` and `readyToClose` resolve to a result
object `{ success: boolean, ... }`, and never reject for an expected failure. `error` is one of the
[error codes](#error-codes). Paths are UTF-8 strings.

| Binding | Arguments | Result | Errors |
| --- | --- | --- | --- |
| `showOpenDialog` | `filterName?`, `filterExtensions?` (`'*.words.bineye;*.bineye'`) | `{ success, path? }` | `user-cancelled`, `unsupported-platform` |
| `showSaveDialog` | `suggestedName?`, `filterName?`, `filterExtensions?`, `defaultExt?` (no dot: `'words.bineye'`) | `{ success, path? }`; the dialog asks before replacing a file | `user-cancelled`, `unsupported-platform` |
| `readFile` | `path` | `{ success, data? }`: the bytes as a string, no newline translation | `invalid-arguments`, `file-not-found` (also any file that can't be opened), `file-read-failed` |
| `writeFile` | `path`, `content` | `{ success }`: the string's bytes, binary mode (no newline translation) | `invalid-arguments`, `file-write-failed` |
| `writeBinaryFile` | `path`, `base64` (standard, padding required, no line breaks) | `{ success }` | `invalid-arguments` (also invalid base64), `file-write-failed` |
| `openExternalUrl` | `url` (`http://`, `https://` or `mailto:` only) | `null`; **rejects** on an invalid URL or a failure to open it | – (the rejection's message is free text) |
| `writeStorage` | `json`: the whole storage object as a string | `{ success }`; see [The storage file](#the-storage-file) | `invalid-arguments` (not a JSON object of string values), `file-write-failed` |
| `readyToClose` | – | `null`. Internal: the page's answer to the close request | – |

Defined in `FileSystemBindings.cpp` (dialogs and files), `ExternalUrlBindings.cpp`,
`HostStorage.cpp` and `WindowClose.cpp`. `ClipboardBindings.cpp` implements `clipboardWriteText(text)`
(`{ success, error? }`, with a free-text error), but `bineye.cpp` doesn't register it, so it is absent
and the app uses the web clipboard.

The app uses the file bindings through `FileSystemAdapter` (`src-app/utils/filesystem.ts`) and
the storage through `hostStorage` (`src-app/utils/store/host-storage.ts`).

### Error codes

One list, `HostErrorCodes` in `bindings.ts`, the same strings as the constants in
`FileSystemBindings.h`. `src-shared/typescript/host/bindings.test.ts` reads the C++ headers and fails when
the two lists differ.

| Code | Meaning |
| --- | --- |
| `user-cancelled` | the user closed a dialog without choosing |
| `invalid-arguments` | missing or mistyped arguments, invalid base64, a storage value that isn't an object of strings |
| `file-not-found` | the file couldn't be opened for reading |
| `file-read-failed` | reading failed after the file was opened |
| `file-write-failed` | the file couldn't be written (or replaced) |
| `unsupported-platform` | no dialog on this platform |

### The storage file

What the browser keeps in localStorage, the desktop keeps in one file
(`src-bin/infrastructure/HostStorage.cpp`).

**Location.** `storage.json` in the per-user app data folder:

| Platform | Folder |
| --- | --- |
| Windows | `%APPDATA%\BinEye` (roaming; from the wide `APPDATA` variable, so non-ASCII user names work) |
| macOS | `~/Library/Application Support/BinEye` |
| Linux | `$XDG_DATA_HOME/BinEye`, by default `~/.local/share/BinEye` |

The folder is created by the first write. (The WebView2 profile is a separate folder,
`%APPDATA%\BinEye.exe`, made by the webview library.)

**Format.** One JSON object of string values by key, as localStorage holds them. The keys are the
app's localStorage keys: `bineye.session`, its kept copies (`bineye.session.unreadable.<ISO time>`,
`bineye.session.crashed.<ISO time>`), `tool-words-settings` and its `.unreadable.<ISO time>` copies.
The values are the same strings ([Session v2](formats/SESSION_V2.md),
[Other persisted data](formats/OTHER_PERSISTED_DATA.md)). The MUI Joy theme keys stay in
localStorage: they aren't app data.

**Reading.** An init script reads the file before the page's scripts run, because the session is
restored synchronously when `persistence.ts` loads. The script makes a synchronous `XMLHttpRequest`
to the embedded server (`GET http://localhost:<port>/__bineye/storage?token=<token>`, no cache),
which reads the file at that moment and answers
`{ "storage": { ... }, "unreadable": "<kept file>" | null }`. The script sets
`window.bineye.storage` and `window.bineye.storageUnreadable`.

- The file is fetched, not embedded in the init script: the webview's init scripts are fixed once
  added, so on a reload (the error page's buttons, F5) an embedded copy would be the content from
  the launch, and the app would restore it and write it back over newer data.
- The token is random per process and only in the init script, so other local programs and web
  pages can't read the session through the server. In a debug build the response allows the Vite
  origin (CORS); in a release build the page and the server share the origin.
- The script is about 1 KB whatever the file's size. The response is the file plus ~30 bytes.
  Measured on a debug build (task 38): a session with 8 calculator sheets and 9 number sheets
  (one 1024-bit) is 33 KB and reads in ~70 ms; a 5 MB value reads in ~360 ms.
- A missing file reads as `{}`.
- **Unreadable file** (not JSON, not an object, or a value that isn't a string): the host renames it
  to `storage.unreadable.<UTC time>.json` in the same folder (for example
  `storage.unreadable.20261028T225000.581Z.json`), never deletes it, and answers `{}` with the kept
  name. The app starts empty and shows the same snack as for an unreadable session
  (`messages.session.restore.unreadable`). The next write creates a new `storage.json`. The name is
  reported once (to the first load after the rename).
- If the file can't be read at all (an I/O error), or an unreadable file can't be renamed, the
  server answers 500 and `window.bineye.storage` is `null`. The app then keeps its storage in memory
  only and writes nothing, so nothing is written over the file. In the second case the host also
  refuses `writeStorage` (`file-write-failed`).

**Writing.** The app keeps the object in memory (reads never call the host) and writes the whole
object through `writeStorage` after a change (`src-app/utils/store/desktop-storage.ts`):

- the changes of one task are one write; writes run one at a time, and changes made during a write
  are written once after it;
- the host checks the JSON (an object of string values), writes it to
  `storage.json.<process id>.tmp` in the same folder, flushes it to disk and replaces `storage.json`
  with it (`MoveFileExW` with `MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH` on Windows,
  `rename` elsewhere). A reader never sees a partial file. On Windows a replace that fails because
  another program has the file open without delete sharing is retried for up to ~200 ms;
- a failed write is logged in the console, and the next write (after a change, or a flush) writes
  everything again;
- the session's own debounce (250 ms) and the settings' (100 ms) limit how often this happens.
  A 33 KB write takes ~40 ms, a 5 MB one ~160 ms (debug build, UI thread).

**Two windows.** Each window reads the file when it loads and then writes its whole object: the
last write wins, for the whole file (not per key, unlike browser tabs sharing localStorage). The
file is never corrupted: writes are atomic, and the temp files are per process. Two windows writing
as fast as they can, while the file was read in a loop, gave no unreadable read (task 38).

### Closing

**Windows.** A session change is written 250 ms after the change, and flushed when the page is
hidden. A binding call made then (`pagehide`) doesn't complete before the window goes away:
a change closed 2 ms later was lost every time (task 38). So the host asks first
(`WindowClose.cpp`):

1. The window's first `WM_CLOSE` (the X button, Alt+F4, the taskbar) doesn't destroy it. The host
   calls `window.bineye.beforeClose()` in the page.
2. The app's `beforeClose` is `flushSession`: it writes a pending session and settings and resolves
   when `writeStorage` has written the file.
3. When the promise settles, the page calls `readyToClose`, and the host closes the window.
4. If the page doesn't answer within 2 s (it hangs, or it is still loading), the window closes
   anyway. A second close request while waiting doesn't close it sooner.

A change closed 2–3 ms after it was made was kept every time; the window closes ~120 ms after the
request.

**macOS and Linux.** Not implemented: the window closes at once, as before, so a change made in the
last 250 ms before closing can be lost. The page's `beforeClose` is set there too; only the host side
is missing.

**Reloads.** The error page's "Start with an empty session" waits for the file write before it
reloads. A reload the user starts (F5) relies on the `pagehide` flush reaching the host before the
new page's read, which it does in practice but isn't guaranteed.

## VS Code

> **To be replaced in R6b** (typed protocol shared with the extension, view-state-only webview
> session). This section describes the messages as they are today.

The extension (`src-vscode/src/editors/words-editor-provider.ts`) opens `*.words.bineye` files in a
custom editor whose webview loads the app (`src-vscode/src/view.ts`). Messages are untyped
`{ type, ... }` objects.

| Direction | Message | When | Content |
| --- | --- | --- | --- |
| webview → extension | `ready` | the app has started (`use-index-controller-handler.ts`) | – |
| extension → webview | `loadSession` | after `ready` (and on external changes of the text document) | `data`: the document text parsed as JSON, or `{ rawContent: text }` when it isn't JSON; `filePath`: the document's path |
| webview → extension | `updateDocument` | 300 ms after the last document change (`persistence.ts`) | `data`: the document JSON (`toDocumentJson`); the extension replaces the text document's content with it, 2-space indented |

- An inline script in `view.ts` receives `loadSession` (and `reloadSession`, which nothing sends)
  and re-dispatches it as a `vscode-session-data` DOM event, which the app listens to
  (`load-vscode-document.ts`). The script also sets `window.sessionData` and `window.filePath`,
  which nothing reads. (`global.d.ts` declares `vscodeSessionData`/`vscodeFilePath`, which nothing
  sets.)
- The app's session lives in the webview state (`vscodeApi.getState()`/`setState()`, property
  `bineye.session`); the settings stay in the webview's localStorage. The document itself comes
  from the text document on every `ready`.
- The extension keeps backups of untitled documents in `workspaceState`
  ([Other persisted data](formats/OTHER_PERSISTED_DATA.md)).
- The file bindings don't exist in VS Code; `FileSystemAdapter` throws for Open and Save there.

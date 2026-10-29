# Hosts

BinEye's app (`src-app`) runs in four places: the browser, the installed PWA, the desktop app (a C++
host with a WebView2 / WebKit webview, `src-bin`), and a VS Code webview (`src-vscode`). The browser and
the PWA add nothing to the web platform. This page describes what the other two give the app, and what
the app gives them.

Types: `src-shared/typescript/host/bindings.ts` (bindings, results, error codes, `window.bineye`).
`src-app/global.d.ts` declares them on `window`. VS Code's messages:
`src-shared/typescript/host/vscode-protocol.ts` ([Protocol](#protocol)).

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

The extension (`src-vscode`) opens `*.words.bineye` files in a custom text editor
(`src-vscode/src/editors/words-editor-provider.ts`, a `CustomTextEditorProvider`) whose webview
loads the app (`src-vscode/src/view.ts`). VS Code owns the **text document**: dirty state, Save,
Save As, Revert, undo/redo (one step per write from the app) and hot exit are VS Code's. The
editor's job is to keep every BinEye webview of a document showing that text, and to write the
app's edits into it without overwriting anyone else's.

The editor, the [New command](#new-documents) and the language are all the extension contributes. 1.x
also had an "Open App" panel and a BinEye side bar in the Activity Bar; 2.0 removed both.

### Loading the app

`src-vscode/src/view.ts` gives the webview its HTML (`app-html.ts` writes it; tested without VS
Code). The extension uses no Node API (`fs`, `path`, …), so it stays possible in vscode.dev; the one
`process` read is the dev-server switch below, and it is guarded.

- **Bundled (always, unless the switch is on):** the app built for the extension in
  `src-vscode/dist` ([Building](#building-the-extension)). The entry script and CSS come from the
  Vite manifest (`dist/.vite/manifest.json`), read with `workspace.fs.readFile` when an editor
  opens (the resolve is async). Read at run time rather than inlined at build time, so the
  extension's bundle doesn't depend on the order of the two builds and can't point at another
  build's file names. A missing or broken manifest shows an error page in the editor. The
  webview's only `localResourceRoots` is `dist/`.
- **Dev server (development only):** when the extension runs in development mode
  (`context.extensionMode === ExtensionMode.Development`, an Extension Development Host) **and**
  the environment variable `BINEYE_DEV_SERVER_URL` is an http(s) URL, e.g.
  `http://localhost:5173`, the webview loads the app from that Vite dev server (`/@vite/client`,
  `/main.tsx` and React Fast Refresh's preamble) and HMR works. The launch configuration
  "Run BinEye Extension (Vite dev server)" (`.vscode/launch.json`) sets it; "Run Bineye Extension"
  doesn't and loads `dist/`. An installed extension (production mode) ignores the variable. Vite's
  `server.origin` is `http://localhost:5173`, so the CSS's font URLs name the dev server and not
  the webview's own origin.

**Content Security Policy** (a `<meta>` in the HTML; `contentSecurityPolicy` in `app-html.ts`).
The nonce is 128 bits from `crypto.getRandomValues`, new for every HTML. Bundled, with
`cspSource` the webview's resource origin:

| Directive | Value | Needed by |
| --- | --- | --- |
| `default-src` | `'none'` | everything not listed is refused |
| `script-src` | `'nonce-…'` | the entry module (the bundle is one file, so nothing else); no inline scripts, no `eval` |
| `style-src` | `cspSource 'unsafe-inline'` | the app's CSS file; the styles emotion (MUI Joy) injects |
| `font-src` | `cspSource` | Inter (`@fontsource`, from the CSS) |
| `img-src` | `data:` | the PNG export loads its SVG from a `data:` URL (`rasterize.ts`) |
| `connect-src` | `cspSource` | the SVG export fetches the Inter woff2 again to embed it (`fonts.ts`) |
| `base-uri`, `form-action` | `'none'` | not used |

The dev-server page has the same directives with the dev server's origin in place of `cspSource`
(`script-src` also allows that origin, since its modules are separate files), plus the HMR socket
(`ws://…`, or `wss://` for https) in `connect-src`. Checked in VS Code Insiders 1.145 (task 42): an
installed `.vsix` shows no CSP message through open, edit, undo, save, SVG and PNG export, copy and
a new document, and an inline script or an outside image injected into the page is refused.

### Building the extension

`npm run build:vscode` (from the repository root) builds the app with `vite build --mode vscode`
straight into `src-vscode/dist` (not through the root `dist/`, which is the C++ build's input), then
type-checks and bundles the extension (`npm run --prefix src-vscode package`: `esbuild.js
--production` into `src-vscode/out/extension.js`). The `vscode` mode leaves out what only the web
app needs: the PWA plugin (service worker, workbox, `manifest.webmanifest`) and `public/` (favicons,
`app-icons/`); source maps are off. `vsce package` in `src-vscode` runs `vscode:prepublish`, which
is `build:vscode`, so a package always has a fresh build. `.vscodeignore` also leaves out Vite's
`dist/index.html` (the extension writes its own HTML), the source SVGs in `assets/` (the manifest's
icons are the PNGs), `esbuild.js`, maps and `node_modules/`: the extension has no runtime
dependencies, everything it imports is bundled.

**Packaging** (in `src-vscode`): `npm run vsix -- --out <file>` runs `vsce package
--allow-missing-repository --no-rewrite-relative-links`. The repository is private, so the manifest
has no `repository` and vsce can't turn the README's relative image links (`images/*.png`) into
URLs. VS Code doesn't show relative images in an extension's README either, even when the files are
in the package (its sanitizer drops the `src`), so the local package shows the README without its
images, and `images/` is left out of it. For the Marketplace the images must be at a public https
URL: `scripts/publish.mjs` (`npm run publish:marketplace`) takes it as `--images-url` and passes it
to vsce's `--baseImagesUrl`. It publishes the version in `package.json` as it is (no bump; the
root `npm run set-version` writes it, the same as the app's), only with `--yes` and a clean working
tree, and refuses a release candidate (`X.Y.Z-rc.N`: the Marketplace doesn't take semver
pre-release versions; its `.vsix` is installed by hand). It doesn't tag: one `v<version>` tag
covers every channel ([README, Versions](../../../README.md#versions)). `"private": true` keeps
`npm publish` from publishing the extension to npm.

### Protocol

Types and guards: `src-shared/typescript/host/vscode-protocol.ts`, imported by the app and bundled
into the extension (the extension's `tsconfig.json` maps `@shared/*` to `src-shared/typescript/*`;
esbuild reads it, and `src-shared/tsconfig.json` for the src-shared files). Every message is a
`{ type, ... }` object; a message of a type a side doesn't know is ignored.

| Direction | Message | When | Content |
| --- | --- | --- | --- |
| webview → extension | `ready` | once, when the app has started (`src-app/services/vscode/host.ts`) | `protocol`: the app's `VSCODE_PROTOCOL_VERSION`; `role: "editor"` |
| extension → webview | `loadDocument` | after `ready`, and after every change of the text document that this webview didn't make itself (undo, redo, revert, another editor of the same file, a text editor, a change on disk) | `text`: the document's text as it is; `fileName`: the last segment of its path (`Untitled-1` for a new document); `isUntitled`; `revision`: the number of this load (increasing per document) |
| webview → extension | `documentChanged` | 300 ms after the last document change in the app (`persistence.ts`), never for a load | `text`: the document's file text (`serializeDocument`); `revision`: the `revision` of the last `loadDocument` the app applied |
| extension → webview | `protocolMismatch` | instead of `loadDocument`, when `ready`'s `protocol` isn't the extension's | `protocol`: the extension's version. Its shape never changes |
| webview → extension | `pickSaveFile` | an export: before it is built ([Requests](#requests)) | `requestId`; `suggestedName`, e.g. `Calculator A.png`; `filter`: `{ name, extensions }`, extensions without the dot (`{ name: "PNG Image", extensions: ["png"] }`) |
| extension → webview | `pickSaveFileResult` | the answer | `requestId`; `status: "picked"` with `token` and `name` (the chosen file's name), `"cancelled"`, or `"failed"` with `error` |
| webview → extension | `writeSaveFile` | after the export is built | `requestId`; `token` from `pickSaveFileResult`; `bytes`: the file, a `Uint8Array` |
| extension → webview | `writeSaveFileResult` | the answer | `requestId`; `success: true`, or `success: false` with `error` |

**Versions.** `VSCODE_PROTOCOL_VERSION` (1) is bumped when a message changes shape or meaning. The
app and the extension ship together, so a mismatch means a stale webview or a development setup.
On a mismatch the extension shows an error notification and ignores that webview (its writes are
never applied); the app shows the error in place of the document and applies nothing the extension
sends. A 1.x extension (it sends `loadSession`) counts as protocol 0 for the app, and a 1.x app
(`ready` without `protocol`) counts as protocol 0 for the extension.

### Requests

Messages that expect an answer carry a `requestId` (a string the app chooses, unique per page) that
the answer repeats. Today these are the two steps of saving an export, the same two steps as on the
other hosts (`FileSystemAdapter.pickSaveFile`, then `writeSaveFile`;
[Export, file output per host](sheets/calculator/EXPORT.md#file-output-per-host)): the dialog
first, so a cancel builds nothing.

- **App** (`src-app/services/vscode/requests.ts`): posts the request and waits for the answer with
  the same `requestId` and the expected type; the host's listener (`host.ts`) hands it every
  message. The dialog step has no timeout (the user may leave the dialog open); the write step fails
  after 60 s without an answer. A `protocolMismatch` rejects every pending request, and every later
  one, with the mismatch message.
- **Extension** (`src-vscode/src/editors/save-file.ts`, tested without VS Code; the VS Code calls
  are in `save-file-host.ts`): only for an editor that said `ready` with the right protocol.
  - `pickSaveFile` shows `window.showSaveDialog` with the filter as its only file type and a
    default of the document's folder plus `suggestedName` (only its last segment); for an untitled
    document, the first workspace folder plus the name, or, without a workspace, VS Code's default
    folder (without the name: VS Code needs a folder to go with it). Picked: the URI is kept and the
    webview gets a random `token` (`crypto.randomUUID()`) and the file's `name`, never the path.
    A dialog that throws: `failed`, `file-write-failed`.
  - `writeSaveFile` writes `bytes` with `workspace.fs.writeFile` to the URI of `token`. **The
    extension writes only what the user picked:** a token is valid once, for the editor it was
    given to; a token that is unknown, already used or another editor's is refused with
    `invalid-arguments` and writes nothing. A failed write is `file-write-failed` (and the token is
    used up). An editor's unused tokens (an export whose build failed after the pick) are dropped
    when it closes. VS Code's dialog creates no file, so there is nothing to remove after a failed
    build.
  - A `pickSaveFile` or `writeSaveFile` that its guard refuses but that has a `requestId` is
    answered as failed with `invalid-arguments`, so the app doesn't wait forever.
  - Only `window` and `workspace.fs` are used (no Node `fs` or `path`), so this can run in
    vscode.dev.
- **Bytes:** webview messages carry typed arrays as they are (VS Code 1.57 and later), so
  `bytes` is a `Uint8Array`, with no base64; the guard requires one. Checked in VS Code Insiders
  1.145 with a 4 MB PNG (task 41).
- Error codes are the desktop's (`HostErrorCodes`): `invalid-arguments` and `file-write-failed`.

### Loading a document (app)

`src-app/services/vscode/host.ts` starts with the app (`main.tsx`), after the stores have restored
the [view state](formats/VSCODE_VIEW.md), adds the one `message` listener and sends `ready`. For
every `loadDocument` it:

- reads `text` with the document codec, exactly as Open does (`tryLoadDocumentData`): every
  document version is read and upgraded the same way; an empty text is a new document
  (`createEmptyDocument()`);
- replaces the document with `openDocument(…, { name: fileName }, { keepViewState: true,
  unsaved: false })`: the active sheet stays when the document still has it, number sheets still in
  the document keep their focus, scroll and flags, nothing is marked unsaved (the text document
  tracks that), and nothing is sent back (a load is not an edit). A pending `documentChanged` is
  dropped: the text changed underneath it (see the rule below);
- remembers `revision` for the next `documentChanged`.

A text the codec refuses (broken JSON from a text editor, a newer version) leaves the document as it
was and shows the error on the index route; the app is back on the tool with the next readable
`loadDocument`. The route follows the host's state (`vscode-navigation.tsx`); the router is a
`MemoryRouter` in VS Code, since the webview's URL is the extension's `index.html` with a query,
which no route matches. Nothing is sent before the first `loadDocument`.

### Keeping editors in step (extension)

`src-vscode/src/editors/document-sync.ts` (`DocumentSync`, one per document with a BinEye editor,
tested without VS Code). VS Code may open several BinEye editors on one document (a split), even
with `supportsMultipleEditorsPerDocument: false`. For each editor the sync remembers the text it
shows and the revision of the last load it was sent.

- **Echo suppression by content.** One `onDidChangeTextDocument` listener: on every change, each
  ready editor whose shown text isn't the new text gets `loadDocument`. The editor whose write
  caused the change already shows that text and is skipped; everything else (the other half of a
  split, undo, redo, revert, text editors, git) is sent. No timers. Texts are compared with
  `\r\n` read as `\n`, since VS Code writes the document's line endings.
- **Writes.** A `documentChanged` replaces the whole text (one `WorkspaceEdit`, so one undo step)
  only when its `revision` is the last load sent to that editor and the document still has the text
  that editor was shown. A write that changes nothing isn't applied. Writes are applied one at a
  time, so a second editor's write is checked against the first one's result.
- **Edits elsewhere during the app's 300 ms debounce.** The rule: *the newer text wins; an app edit
  based on an older text is dropped.* If the text changes (a text editor, undo, the other editor)
  while the app has an edit waiting, the extension sends the new text; the app's load drops the
  waiting edit. If the app's `documentChanged` was already on its way, its `revision` is older than
  the load the extension sent, and the extension drops it. Either way the text edit is kept, the
  view shows it, and the next app edit is based on it. (The app edit is lost; it was made on a
  document that no longer existed. Merging edits would need an operation model the document
  doesn't have.)
- A write VS Code refuses (`applyEdit` false) sends that editor the text that is there.

### New documents

"New BinEye Words Document" (`bineye.words.newDocument`, category "BinEye"; in **File > New
File…** it shows its `shortTitle`, "BinEye Words Document") opens a new untitled document with
`serializeDocument(createEmptyDocument())`: a v2 document with one number sheet, "Number A", the
same as the app's New (`src-shared/typescript/format/document/new-document.ts`), in its own BinEye
editor (`vscode.openWith` with the editor's view type).

- **VS Code creates the document:** `workspace.openTextDocument({ language: 'bineye-words-session',
  content })`, so it is a plain untitled document like the ones Ctrl+N makes. VS Code names it
  `Untitled-N` (the tab title, and the `fileName` the app gets), with the first N that no untitled
  document of the window has, the ones hot exit restored included. A second New in a session and a
  New after a reload both get a new name.
- **Save asks where to save:** the document has no associated file, so Save (Ctrl+S) and Save As
  open the save dialog. It proposes the name plus the language's extension,
  `Untitled-N.words.bineye`, in VS Code's default folder: the folder of the last active file, else
  the workspace folder, else the home folder. Nothing is written before the dialog is confirmed.
- **Why not an `untitled:` URI with a name:** `workspace.openTextDocument(uri)` with an untitled URI
  whose path isn't empty makes that path the document's **associated file** (VS Code's
  `MainThreadDocuments._handleUntitledScheme`, which passes it as `associatedResource` to the
  untitled text editor service). Save then writes to that path without a dialog: for
  `untitled:/<workspace folder>/<name>` into the workspace folder, and for
  `untitled:<name>` into the root of the current drive (`C:\<name>`). Only
  `openTextDocument({ language, content })` makes an untitled document without one. 1.x and the
  first 2.0 builds used such URIs; the documents hot exit keeps from them keep their URIs.

The extension contributes the language `bineye-words-session` (alias "BinEye Words Document", the
file icon), so a `.words.bineye` file opened as text ("Reopen Editor With… > Text Editor") shows
that language mode. The id stays as 1.x had it: users' `files.associations` and `[language]`
settings may name it, and it isn't shown anywhere.

**Default editor.** The custom editor has `priority: "default"`, so a `.words.bineye` file opens in
BinEye from the explorer, Quick Open and the command line, with no `workbench.editorAssociations`
(checked with an installed `.vsix` in a fresh profile, task 43). In an Extension Development Host,
a file opened while the window starts (on the command line, or a tab restored from the last
session) opens as text: VS Code resolves it before the development extension's contributions are
registered, and a tab restored as text stays text. Reopen it with BinEye, or open it after start.

### State

- **Webview state** (`getState`/`setState`, per editor, kept across window reloads while the tab is
  open): the view state only, `bineye.vscode.view` ([VS Code view state](formats/VSCODE_VIEW.md)).
  The document always comes from the text document.
- **Settings**: the webview's localStorage (its origin is the same for all BinEye editors).
- **Untitled documents** are kept by VS Code's hot exit, like any untitled text. The 1.x extension
  also copied them into `workspaceState` (`bineye.untitledBackups`,
  [Other persisted data](formats/OTHER_PERSISTED_DATA.md)); 2.0 writes none. At activation it reads
  that key once into memory and clears it (`legacy-backups.ts`). When an editor opens an untitled
  document that is **empty** and has a backup there, the backup is written into it (before the
  webview loads, so the first `loadDocument` has it); any other backup is dropped when its document
  opens, and the rest with the session. So a leftover is restored at most once and nothing stays
  in the workspace state.
- The file bindings don't exist in VS Code. `FileSystemAdapter` throws for Open and Save there (the
  extension owns the text document; the main toolbar is hidden); `pickSaveFile` and
  `writeSaveFile`, used by export, go through the [requests](#requests).

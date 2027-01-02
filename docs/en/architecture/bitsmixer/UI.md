# BitsMixer's UI

The tool's parts in the app: the route and the sidebar entry, the sheet and its store, the
client's lifetime, the glue to the engine, the node kinds, the hex monitor's windows, the status
icon and progress, the picker, and the document's parts: the toolbar, the sources and their states,
the Input node. The sheet's document, saved and opened, its inputs linked or embedded, is in
[DOCUMENT.md](DOCUMENT.md) (the format, saving per host, security).

The canvas, its nodes' chrome, ports, wires, placement and the minimap are the node canvas
library's: [Node Canvas](../node-canvas/README.md). The engine is [ENGINE.md](ENGINE.md); the
desktop's process and the client API are [HOST.md](HOST.md); the web's worker is
[WEB.md](WEB.md). The design behind it is `bitsmixer-nodes.md` section 4 (the plans folder).

## Tooltips

[Shared hints](../STRUCTURE.md#tooltip-kinds) show help after 500 ms and state after 100 ms.
Turning off *Show tooltips* hides explanations. Errors, unavailable actions and their reasons,
cut names, exact values and document state stay. When it isn't clear, it's state.

A port reads the sheet on entry. With help off, a wired port keeps the wiring sentence including
the converter. A free port has no help to show. A Check input kept after disconnection still
says its checks wait. An invalid port keeps its reason. The socket on the other edge says the same.

## The layout

```
src-app/features/tools/bitsmixer/
  bitsmixer.tsx          the tool: mounts the surface; registers the ops' texts, starts the runtime
                         and the document
  open-request.ts        the app's Open, for a BitsMixer file (its type from its first bytes)
  e2e-handle.ts          the checks' handle on the page (window.__bitsmixer; dev builds only)
  engine/                the tool's service, not a feature
    ops.ts               the ops this build knows (specs and texts), their texts and errors in words
    engine-client.ts     the one BmClient: started at the first need, on the desktop's or the worker's transport
    graph-glue.ts        the sheet as the engine's graph, and the edits between two graphs (pure)
    graph-sync.ts        sends the graph: load once, then edits, one at a time
    frame-pace.ts        a frame of an animation waits for the one before it to be drawn
    runtime.ts           the glue, the client's events, the result strips, cancel and run, restarts
    scoped-client.ts     the client as the shown sheet sees it: its ids under an instance's path
    scope-graph.ts       the shown sheet's graph, what's after a node in it, its cancellations' keys
    cancellations.ts     which nodes are cancelled: a view and its hidden ops, as what they read is
    kept-results.ts      the results an edit keeps
    diff-status.ts       a Diff monitor's status, from its hidden ops'
    probes.ts            graphs computed beside the sheet's (a chain version's checks)
    link-read.ts         a linked file the engine couldn't read: its sources' state
    strip-sizes.ts       how many bytes the strips ask for
  stores/
    types.ts             the sheet's nodes: op, file, input, monitor.hex, monitor.text,
                         monitor.tree (with its pins), and opaque (unknown kinds)
    sheet-store.ts       the sheet shown and its canvas state (zustand)
    sheets-store.ts      the document's sheets: the tabs, the active one, the others as left
    param-drafts.ts      the active sheet's parameter drafts: each one's problem and text
    source-store.ts      the sources: each one's reference, state and the engine's value for it
    engine-store.ts      what the engine says about each node: status, strip, cancelled
    doc-store.ts         the toolbar's state: the name, changes, a save under way, its message
    bm-settings.ts       the tool's settings
    ports.ts             each kind's ports, and which may connect
    pin-drafts.ts        a pin's path being typed, per Tree monitor; the pins' engine ids
    highlight.ts         the Tree monitor's selected range and a byte picked in a hex view
  features/
    surface/             the document's toolbar, the sheet tabs (sheet-strip.tsx), the picker and the sheet
    sidebar/             the monitor sidebar: the shared one with BitsMixer's monitors, a Report
                         tab's mode (report-tabs.ts), the pins on the device (pins-host.ts), Show in sidebar and the output's menu; its own
                         window (sidebar-window.ts, sidebar-window-state.ts, sidebar-window-view.tsx);
                         the tab that edits an Input or a List (edit-input.ts, input-tab.tsx)
    document/
      document.ts        the document: the working copy, Open, Save, Save As, New, the session
      manifest-parts.ts  a file's manifest read, and its parts
      document-errors.ts what an open or a save that failed says
      claim-page.ts      one document of the page's window, also over a hot update
      input-flush.ts     the fields that write their typing before a save
      document-limits.ts when the working copy is written, and the sizes that change how
      patch-fold.ts      when an Input value's patch is folded into a new entry
      file-stamp.ts      what tells a picked File from another
      random-seed.ts     a new random seed
      links.ts           linked sources: resolving, focus checks, the states' actions
      web-storage.ts     the web's OPFS working copies and its kept file handles (IndexedDB);
                         VS Code's per-editor folders and their sweep
      vscode-host.ts     VS Code: the page's side of the extension's messages (VSCODE.md)
      vscode-pick.ts     VS Code: a file from the extension's dialog, a link's copy
      open.ts            the open dialog and the host's open requests
      doc-bar.tsx        the toolbar (the app's file row, ui/file-toolbar/)
    nodes/               the node frame, the op node and its parameter rows, the file node, the
                         input node, the opaque node, the hex monitor, the result strip, the status
                         icon and the source status (status/)
    input-editor/        the Input node's editor: the field, the hex editor, the text
                         area, the encoding chip (the encoding control), the line ends (their
                         kinds kept through an edit, the chip), where it is edited (editor-place.ts); the bytes it holds (a piece table),
                         its editing model, paste and copy, the value's manifest form (all four
                         pure and tested)
    encoding-picker/     the encoding control: the trigger, the panel, its search (pure)
    text/                the text monitor: its layout and scroll position (pure), its
                         line index, its canvas view
    tree/                the Tree monitor: the record's reads, the rows (pure), the
                         view, what's open, the pins (their model is pure), the path field's
                         check, the key a pin by key uses, the deepest row of a byte
    hex/                 the hex monitor's windows (pure), the hook that reads them, the canvas
                         view, and the rows' renderer the view and the Input's hex editor share
    picker/              the picker: the shared operations sidebar with BitsMixer's entries, groups,
                         chains and glyphs
    sheets/
      bitsmixer-sheet/   the canvas, placement, the engine notice, the sources' review line, the
                         notice of a file that didn't reopen
  utils/
    format.ts            sizes and hex as the tool writes them
src-app/ui/controls/
  segmented/             the segmented control (new)
  channel-switches/      a picture's four channels as switches: Channels' node and the Image view's bar
  splitter/              the splitter: the picker's resizable edge
  bytes-field/           the bytes field (new) and its logic
  edge-frame/            the edge: Words' number input's frame, its chip pill and
                         its corner button, shared by the number input and the Input field
src-shared/typescript/tools/bitsmixer/edit/   the sheet's edit rules and the manifest's glue
                         (`manifest-glue.ts`), pure, shared with the MCP server's tools: the
                         `edit/` of this page ([The code's structure](../STRUCTURE.md))
src-shared/typescript/tools/bitsmixer/encodings/   text encodings at the edges: the Input's Text mode, the
                         text monitor; the same table as the engine's Decode and Encode text
                         (generated, ENGINE.md "Text encodings")
scripts/bitsmixer/vite-plugin-bitsmixer.mjs   the build's virtual modules (below)
```

The route `/tools/bitsmixer` loads `bitsmixer.tsx` with `React.lazy`, so it is a chunk of its own:
Words never loads BitsMixer or its engine. The sidebar's entry comes after Words', with
`src-app/assets/bitsmixericon.svg`.

## The start's loader

One line that says what the start is doing, over a slim bar, in the window's centre
(`src-app/ui/start-loader/`, one for the whole app: Words, the index and BitsMixer all end it at
their first frame). The measured
stages behind it are in [LOADING.md](../LOADING.md).

**The words, one line that changes:**

- "Loading BinEye": until the tool's code is there (BitsMixer's chunk; Words and the index are in
  the main bundle).
- "Starting the engine": BitsMixer, until the engine answers its hello (the desktop's process, the
  web's worker and its `.wasm`).
- "Opening <document>": BitsMixer, until the session's document is restored. The name is the
  session's, without `.bitsmixer.bineye` ("Opening Untitled"); without one, "Opening the document".

The start ends at the tool's first frame with its document (`tool-painted`); BitsMixer's when its
engine has answered too (an empty sheet is drawn before the engine is there, and on a slow network
the `.wasm` is most of the start). Then the loader goes.

**The bar shows only a real measure:**

- **The web, BitsMixer:** the bytes of BitsMixer's chunk, its CSS, the engine's worker, its glue and
  its `.wasm` against their sizes from the build (`vite.config.ts` writes them into the main bundle,
  `start-bytes.ts`): the chunk's files count when they've come (Resource Timing), the `.wasm` as it
  streams. Then the engine's start and the document's restore as known steps, each weighted by the
  medians LOADING.md measured (`STEP_WEIGHTS` in `start-status.ts`). The dev server's page has no
  sizes, so no bar.
- **The desktop, BitsMixer:** its steps, weighted the same way (the page is on the machine: there are
  no bytes worth a measure).
- **Words and the index:** nothing measurable between the main bundle and their first frame: a short
  segment that travels (the indeterminate state). Never a bar that stops somewhere.

**When it shows:** nothing for the first 700 ms after the HTML drew it (`SHOW_AFTER_MS`; from its
stylesheet's arrival), so a warm start
never shows it; once shown, at least 300 ms (`MIN_SHOWN_MS`), so it doesn't blink. The numbers come
from LOADING.md ("The loader's numbers"): a warm Windows start paints its tool 290 to 650 ms after
the HTML, the Mac's 90 to 330 ms, so 300 ms would have flashed it on most warm Windows starts; a
cold one paints at 580 to 960 ms.

**Before React:** index.html draws the first stage itself, in `#root`, with no script
(`src-shared/typescript/ui/start-loader-html.ts`, which VS Code's page uses too). Its look,
`start-loader.css`, is inline in index.html (vite.config.ts reads it), so the HTML draws it styled
from its first frame on the dev server too, whose CSS comes through a script; the bundle has it as
well, for VS Code's page and React. Its 700 ms are a CSS animation delay. React replaces `#root`'s
content at its first commit with the same markup (`StartLoaderHost`, mounted once by `App`): the
same place and size, and the animation delay carried over (negative once the HTML's loader was
shown), so it doesn't appear twice or jump.

**After the shell:** the loader stays a little above the window's centre (clear of BitsMixer's
empty-sheet hint) while the shell renders around it:
the side bar, then BitsMixer's toolbar and tabs, and the sheet under it, while the engine starts and
the document opens. BitsMixer's toolbar is in BitsMixer's chunk, so it can't come before that chunk.

**A failure** says what failed, with Retry (a reload of the page), and stays: "The engine couldn't be
loaded: its WebAssembly file didn't arrive" (the web's `.wasm`), "BitsMixer needs to be opened once
while online before it works offline" (the web, offline with no `.wasm` kept yet, a first visit's
background download not finished: HOST.md, "Web and PWA"), or "The engine didn't start". It
comes from the runtime's `unavailable` (the engine's start failed) or its `failing` (two engines
stopped at the same work) before the engine has ever answered; after that the sheet's own notice says it
(`engine-notice.tsx`). A `.wasm` that isn't WebAssembly (a server's page for a missing file) is
refused at once, and the worker's start has its own deadline (30 s), so it never waits forever.

**Its look:** a small panel in the app's colours (Joy's tokens once React has set them, Joy's own
values before it in the mode that index.html's script found), a 184 × 3 px track, 13 px text. The panel doesn't take
pointer events, except a failure's Retry. Reduced motion: no fade, and the indeterminate segment is
a still track.

## The build

`scripts/bitsmixer/vite-plugin-bitsmixer.mjs` gives the app two virtual modules:

| Module                     | What                                                                                                                                                                                                      | Under Jest                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `virtual:bitsmixer-ops`    | every op's `op.json` (`opSpecs`, by id), its folder (`opFolders`) and the texts' tree (`bitsmixerTexts`: `ops.<id>` and `engine.errors`, `op-texts.ts`), read from `src-shared/ops/` at build time. A new op needs no UI code       | `scripts/jest/bitsmixer-ops.ts` reads the same folders |
| `virtual:bitsmixer-engine` | the URLs of the engine's worker (Vite bundles `src-shared/typescript/tools/bitsmixer/web/engine-worker.ts` as a module worker), its Emscripten glue and its `.wasm`, copied into `dist/` as hashed assets | `null` (`scripts/jest/bitsmixer-engine.ts`)            |

The glue and the `.wasm` come from the engine's WebAssembly build (`build-engine.mjs --wasm
--target bm-engine-worker`, WEB.md) in `BINEYE_BM_WASM`, by default `build/bm-wasm`. A build
without them warns and gives `null`: BitsMixer on the web then says its engine isn't in this
build, and the desktop app, which runs its own engine process, is unaffected. The VS Code build
carries them too: BitsMixer's editor runs the same worker in its webview
([VSCODE.md](VSCODE.md)).

A build never ships a stale engine. `build-engine.mjs` hashes the engine's sources
before a WebAssembly build of `bm-engine-worker` starts and, when the build succeeds, writes
`bm-engine-worker.stamp.json` beside the glue and the `.wasm`: that hash and the two files' own
SHA-256 (`scripts/bitsmixer/lib/engine-stamp.ts`). The sources are every file but
the Markdown pages under `src-shared/cpp/`, `src-shared/ops/` and `src-shared/formats/` (the format descriptions, embedded in
the engine), the generators CMake runs (`gen-op-table.mjs`, `gen-formats.mjs`,
`scripts/bitsmixer/lib/*.mjs` and the two modules of the page they import), and `vcpkg.json` with
`vcpkg-configuration.json`, which say the libraries' versions (`SOURCE_DIRS`, `SOURCE_FILES`); CRLF
hashes as LF. What isn't in the repo isn't in the hash: Emscripten's version, and the flags
`build-engine.mjs` was given (`--exclude`, `--config`). At
its start, `vite build` (the web build and the VS Code build alike) checks the engine it would
ship and stops when the stamp is missing, the sources changed since, or the glue or the `.wasm`
isn't the file the build made; its message names the reason and the command that rebuilds the
engine. A source saved during the engine's build leaves the stamp stale, never wrongly fresh. The
dev server only warns, as the engine is rebuilt while its C++ changes. An engine that isn't there
still only warns, as above, unless `BINEYE_NEED_ENGINE=1` asks for one: `build.yml` sets it for the web
app and the `.vsix`.

The dev server follows the engine (`scripts/bitsmixer/lib/engine-watch.ts`). It watches the stamp,
which `build-engine.mjs` writes last: when it changes, the engine module is dropped (so an engine
built after the server started is found), the stamp is checked again, and the page reloads. It
also watches the engine's sources: the first change that makes the engine stale says so once,
with the rebuild command, until the engine changes. It never rebuilds the engine itself.

**BitsMixer's modules are never hot-swapped** (`scripts/bitsmixer/lib/hot-reload.ts`).
A change the dev server would apply as a hot update that runs any module under
`src-app/features/tools/bitsmixer/` or `src-shared/typescript/tools/bitsmixer/` again (the module itself,
or anything that imports one of them, however far up) reloads the page instead; the server logs
"BitsMixer: <file> changed: the page reloads". A stylesheet that isn't a CSS module is still
swapped in place. Why: BitsMixer's state lives in module singletons (the sheet's stores, the
sources' store, the document, the engine's client). A hot update runs again only the modules
between the changed file and a React component, so the page held two documents, each with its own
sheet stores and sharing the rest. The newer one's start gave up what the page held (the host's
`page` op), its restore failed on the engine client's replay of the older one's containers, and
its empty sheet emptied the shared sources' store. The older one, still subscribed, then wrote its
sheets with no sources into the working copy; the next start opened that, and Save put it into the
file. A desktop debug build loads its page from the dev server too, so typed values can be lost that
way. A reload loses nothing (the working copy has every change 300 ms after it). Two guards stand
behind it in the page: a document started in a page retires the one before it (`claimPage`: a
retired document never writes again), and the save's guard (DOCUMENT.md, "A node whose source is
missing"). Only a dev page has hot updates: a built app (the web's, the desktop's Release, VS
Code's) never ran two documents.

The service worker precaches the worker and the glue with the rest of the app (`.mjs` in its
patterns). Not the `.wasm`: the page keeps it, after every start, so BitsMixer works offline once
BinEye has been opened online (HOST.md, "Web and PWA"). The desktop app embeds `dist/`, so it
carries them too, unused. What they add (gzip 9):

| File                                   | Size                | Gzipped            |
| -------------------------------------- | ------------------- | ------------------ |
| `bm-engine-worker-*.wasm`              | 1,566 KB            | 592 KB             |
| `bm-engine-worker-*.mjs` (glue)        | 12.6 KB             | 4.5 KB             |
| `engine-worker-*.js`                   | 11.2 KB             | 4.6 KB             |
| `bitsmixer-*.js` and `.css` (the tool) | 82.8 KB and 14.8 KB | 28.6 KB and 3.3 KB |

## The client's lifetime

`engine-client.ts` holds the app's one `BmClient`. Nothing starts it until BitsMixer needs the
engine: the runtime's first sync, or a file the user picks.

- **The desktop app** (`hasDesktopHost`): `createDesktopTransport()`, the host's route (HOST.md).
- **The web:** a `WorkerTransport` over the build's worker, glue and `.wasm` (WEB.md). The `.wasm`
  is fetched once and kept for the next worker.

**A restart is invisible.** When the engine goes (a crash, a kill, a trap), every pending request
ends with `engine-gone`; the client replays the graph and its edits at the next call (HOST.md, "A
restart"), and the runtime and the monitors ask again what they were waiting for, 100 ms later.
The client finds what stops each engine (HOST.md, "What stops each engine"), and only that waits. The
node's strip says so as its error ("The engine stops at this node"), and what comes after it says what it
says after any error ("no value: SHA-2 failed"), in its strip and in the views: the runtime puts an error
in place of the result (`stopOf`, `sayStopped`), and a view that reads a value by its own windows asks for
it (`useStop`). Every other node has its result. The sheet's one notice is there meanwhile ("The engine
stopped twice at the same node", or "nodes", with _Try again_). The node is tried again after an edit, another
sheet, a Cancel, a Run or _Try again_; the notice goes once it has its answer, or the engine works on it for a
moment, or nobody asks for it. A press on _Try again_ is seen, however soon the engine ends again: the notice goes
at once, and the node and those that wait for it say "working…" for half a second at least (`TRYING_MS` in
`runtime.ts`). When the graph itself stops each engine as it's sent, no node is named, and
each strip without a result says what the notice says (`strip-working.tsx`). What the user asks for by
hand meanwhile, as a copy, a save or an input's field (`ensureClient({ now: true })`), doesn't wait. Words
has no engine. A build without an engine (`unavailable`) shows the notice too, once.

## The sheet and its stores

**The sheet store** (`sheet-store.ts`, zustand) holds the graph and the canvas's state, as Words'
calculator store does: the nodes (`op`, `file`, `monitor.hex`), the edges (the library's
`src-shared/typescript/domain/edges.ts`), the viewport, the z-order, the dragged connection, the hovered port, Space, and
whether the sheet hides its speed notes. It lives as long as the page: leaving BitsMixer for Words
and coming back keeps the sheet. Every change is written to the document's working copy
(DOCUMENT.md); what isn't the manifest's (a drag under way, a hovered port) isn't.

- An op node keeps its op's id and every parameter's value, defaults filled in; a bytes
  parameter's form (hex or text) and whether its advanced parameters show are the node's too.
- An op node may be bypassed (`bypass`, below in "Bypass"), and repeat (`repeat`, below in
  "Repeat").
- A file node and an input node name their **source** (`source`: its id); the source store holds
  it (below).
- A monitor keeps its size. An opaque node keeps what the file had, unchanged (`extra`).
- Fields the app doesn't know, on any node, are kept in `extra` and written back.

**The view controls**: a slim row over the sheet, at the right of the picker, as
Words' calculator toolbar has them under its file row: _Move_ and _Select_, _Reset Zoom_,
_Center & Fit_, _Export_ and the zoom in % (the sheet's settled zoom, `viewport.zoom`). They're the node
canvas's (`features/node-canvas/ui/view-controls.tsx`), shared with Words. _Move_ and _Select_, a hand
and a dashed box, choose what a drag on the empty sheet does: it pans, or it draws a selection box
([Interactions](../node-canvas/README.md#interactions)). The one in use is filled. The choice is BitsMixer's
setting `sheet.dragLock`, _Move_ by default (`stores/bm-settings.ts`, `tool-bitsmixer-settings`,
formats/OTHER_PERSISTED_DATA.md). Where the row has no room for them, they are in the "⋯" menu, ticked.
_Export_ is the canvas's menu too (_Exporting the sheet_, below). The sheet's notices (top left) and
the minimap (bottom right) are inside the canvas, under the row. The row is one line at any width
in both tools: the labels never wrap, and the controls that don't fit, from the last,
go into a "⋯" button at the group's end that opens them in the shared menu (the toggles ticked).
The room is the row's less Export, the zoom chip and the legend; it is measured again on every resize and
when a font finishes loading. The "⋯" menu closes when the row widens until nothing is hidden. The
group's first and last _shown_ buttons have its rounded corners, whatever is hidden (the group is
given only the buttons it shows). Where the canvas is narrow (both sidebars open in a small window, 240 px
at the least) Export shows its icon alone, then the zoom goes, then _Move_ and _Select_ go into the "⋯"
menu, then the gaps narrow.

**Exporting the sheet**: _Export_ saves the sheet shown as SVG or PNG: every node wherever the view is, each sized, folded and
scrolled as it is, with the wires and their chips. With a chain open it's the chain's own canvas,
under the chain's name. **Everything the sheet shows is in the file, keys and passwords included.**
The PNG's scale (1× to 4×, `sheet.exportPngScale`) is in the menu and in the settings. An export isn't
an edit (no undo step, no unsaved mark) and doesn't wait for the engine: a value still being computed
is in the file as the sheet shows it. What goes in the file, what stays out and how a view takes part
are in [Export](../sheets/calculator/EXPORT.md#bitsmixers-sheet).


**The panels' toggles** (`surface/panel-toggles.tsx`) are the row's, at its ends, through the view
controls' `start` and `end` slots (Words has the first two, at `start`; they're the node canvas's
`OpsSidebarToggles`): `[the operations panel's toggle][Search]`
first, the row's actions after them, and at the row's far end the monitor sidebar's window
(`SidebarControls`, where the host has it: "The sidebar's window") and toggle. They're
never hidden in the "⋯" menu: the group fits the room they leave. The same button opens and closes
its panel, its icon (`LuPanelLeftOpen` / `LuPanelLeftClose`, `LuPanelRightOpen` /
`LuPanelRightClose`) and hover text saying which; a collapsed panel takes no width (no rail). A
button is filled while what it opens is open, the window's too, as _Converters_ is while on. The
panels have no collapse buttons of their own. Search opens the operations panel with its search box
focused (again when it's open already). The keys: the toggles are in the row's Tab order; the
sidebar's toggle pressed with Enter or Space opens the panel with the focus on its active tab (or
the empty panel's text), as its rail's button did; closing leaves the focus on the toggle. Space
and the pan (`node-canvas/canvas/use-space-pan.ts`, both tools): with the pointer over the canvas,
Space held pans whatever control outside it has the focus (a toolbar button, a tab, a toggle just
clicked), and that control hears neither key; with the pointer elsewhere, Space is the focused
control's (the keys' way to the toggles). Typing targets and open menus and popovers keep Space. A
node's control gets Space when a key moved the focus since the last press of the pointer (Tab, or an
arrow between a control's parts); after a click on it, Space pans. A node's × never gets it
(`REMOVES`, `node-surface.ts`): Space pans there too, so typing a value, Tab and Space to move the
sheet lose no node; Enter presses it. A
pan ends on Space's keyup wherever the focus went meanwhile, and when the window loses the keys.
The row is compact so it fits the canvas's 240 px with both panels open: 8 px between its parts,
the toggles 28 px wide, the "⋯" 32 px. Where the window's button is in it, the zoom hides on a canvas
of 280 px or less. The zoom chip and the legend come after the group (the view
controls' `trail` slot), before the sidebar's toggle, so the Tab order is the order on screen.

**The source store** (`source-store.ts`) holds each source: its reference (the
manifest's, written back as it was read), its state (DOCUMENT.md, "The states"), what the engine
reads for it (`{ file }` or `{ entry }`, or nothing while it isn't ready), its resolved path, and
the state's detail. The glue asks it each source's value (`sourceValue`).

**Validity** (`ports.ts`): an op's ports come from its spec: its inputs, a receiver for each
parameter with a `port`, its outputs. A wire goes from an output to an input of the same type (a
monitor takes any), never closes a loop, and replaces the input's wire.

**The engine store** (`engine-store.ts`) holds what the engine says about each node: its status
(from the client's status events, merged so an unchanged node keeps its object and doesn't
re-render), its result strip, whether the user cancelled it, when its run started, the engine's
spill and the sheet's notice. Each node's parts (its status icon, its bar, its strip) read only
their own entries.

## Sheets

A document holds several sheets, each a tab, as Words' documents do (DOCUMENT.md, "The manifest").

**The tabs** use `src-app/ui/tab-strip/`, shared by the Words sheet bar, the BitsMixer sheet bar
(`features/surface/sheet-strip.tsx`) and the monitor sidebar. The rounded active tab joins the
canvas toolbar. Each sheet tab starts with a short vertical mark in BitsMixer's sheet colour
(`tools.bitsmixer.sheet.accent`). The active tab also has a rounded top accent in that colour.

- A click shows a sheet; a double-click renames it in the edit popper: Enter or a press elsewhere takes
  the name, and Escape drops it. An empty name is refused, and
  so is another sheet's (the popper stays open and says whose it is); a file that has two sheets of
  one name opens and saves as it is. The `+` adds an empty sheet after the others and shows it.
- New names are "Sheet N": N counts from the number of sheets there are plus one, skipping a name
  taken (a document of "AES" and "Greek" adds "Sheet 3").
- The `×` (on the active tab, and on a tab under the pointer) closes a sheet, and so does a middle click,
  pressed and let go on the same tab. A sheet with nodes
  asks first, in the app's dialog ("Close Sheet 2? Its 3 nodes go with it."), and so does one that has only
  frames ("Its 2 frames go with it."). Words uses the same
  dialog for sheets with content. An empty sheet closes at once. Closing the sheet shown shows
  the one before it (after it, when it was the first).
- The last sheet can't be closed: it has no `×`.
- A tab [dragged](../node-canvas/README.md#dragging-a-tab) to another place, or moved there by Ctrl+Shift+Left and
  Right, puts the sheets in that order (`sheets-store.ts` `move`), here and in Words. It's a change of the document
  and one undo step, *Reorder sheets*. The sheet shown stays shown. With a chain open, the sheet it's on isn't
  among the tabs: the one moved is put beside the last tab it passed (`drawn-order.ts`), so the hidden sheet
  is passed only when it was on the way.
- Left and Right, Home and End move focus. Enter or Space activates the focused sheet, Delete
  closes it when allowed, and Shift+F10 or the menu key opens its context menu. A truncated title
  shows in full on hover or keyboard focus. The wheel and overlay scrollbar scroll the strip
  sideways when tabs overflow.

**The sheet states.** `sheet-store.ts` stays the sheet shown, and everything that draws or edits a
node reads and changes it as before. `sheets-store.ts` holds the tabs in the document's order, the
active sheet's id, and every other sheet as it was left (`held`): its nodes and edges, its
viewport, its order of nodes (z), its next node id, and its parameters' drafts. A switch:

1. the Input editors' waiting edits are committed (they're the sources', the document's);
2. the canvas's viewport, if a commit of it is due, goes to the sheet shown (`onBeforeLoad`), so it
   never lands on the next one;
3. the sheet shown is held as it is, with its drafts;
4. the chosen one is loaded into the sheet store (`load`, which counts a load: the nodes are drawn
   afresh, as node ids repeat between sheets) with its drafts, and the canvas takes its viewport.

So each sheet comes back with its viewport, its node sizes and its drafts. The drafts (a refused
text in a field) keep their text now (`param-drafts.ts`); a text field drawn again
starts from it (`EdgeField`'s `initialDraft`). They aren't the document's: a reopen doesn't bring
them back.

**A hidden sheet computes nothing.** The engine has only the active sheet's graph: a switch is a
`load` of the chosen sheet's graph (below, "The glue"); what the engine said about the nodes of the
sheet before (statuses, strips, cancels) is forgotten. Its values stay in the engine's cache,
which is keyed by content, so going back is mostly cache hits. Measured in Chrome Beta,
from the click on the tab to the monitor drawn with the value, five rounds each:

| Going back to                                              | 100 %                  | 200 %                  |
| ---------------------------------------------------------- | ---------------------- | ---------------------- |
| AES-256-CBC (NIST vector), a hex monitor                   | 63 to 82 ms, median 69 | 59 to 78 ms, median 66 |
| Decode text on a 10 MiB Windows-1253 value, a text monitor | 86 to 91 ms, median 89 | 74 to 86 ms, median 81 |

One graph of every sheet (with ids prefixed by sheet) was turned down: every sheet's edits would
reach the engine, and nothing is evaluated without a window asking for it anyway.

**No wires between sheets.** Reuse across sheets is the chains' work (bitsmixer-nodes.md 2.6).

**Sources are the document's**, not a sheet's: a source read by nodes of two sheets is one source.
A source goes when no node of any sheet reads it any more: when its last node is removed, and when
the last sheet that read it is closed. _Remove the link_ takes the file from every sheet's File
nodes that read it.

## The glue

`graph-glue.ts` is pure and tested:

- **`projectGraph(sheet, valueOf)`**: the engine's graph. An op node is an engine `op` node with
  its `opVersion` and parameters; a file or input node whose source is ready is an `input` node
  reading its value (`valueOf`: the source store's; typed bytes as `{ hex }`). Any other source
  node, an opaque node and the monitors aren't the engine's: a monitor only reads windows of the value
  wired into it. A wire is the engine's when both its ends are; a wire into a parameter's port is
  a wired parameter (`n3.key`).
- **`diffGraphs(prev, next)`**: the edits from one graph to the next, in an order the engine
  accepts: wires out, nodes out, nodes in (another op in the same node is a removal and an
  addition, with its wires again), parameters (`setParam`, `resetParam`) and inputs (`setInput`),
  wires in.

`graph-sync.ts` sends them: `client.load` once (the first graph, often empty), then every change as
its edits in one command (`client.editAll`, ENGINE.md's "Edits"): the engine checks and runs only
the graph after the last of them, so a view never shows a value of one between two edits, and work
the change only passes by goes on. Another sheet shown (a tab, an Open) is a `load` again
(`reload`): the edits of the graph before that still wait aren't sent. A change made while edits are
under way is folded into the next diff, so a burst of typing sends the edits that still matter, not
one per keystroke. It keeps `sent`, the graph the engine accepted. A batch the engine refuses (the
sheet checks types and loops first, so it shouldn't) is sent again edit by edit, so that a bad edit
costs only itself; one refused before a later one was taken gets another try. An edit refused alone
is logged, isn't sent again until the sheet changes, and then goes on its own after the batch, which
it would have refused again. A probe's refused edit waits for the probe's next version instead. An
edit is a probe's when its node id is under `probePrefix`, when it sets a chain the sheet's graph of
the batch doesn't have, or when it drops a chain only a probe contributed (the sync keeps those
chains until neither the wanted graph nor the engine's has them); a drop the sheet's change made
stays the sheet's however often it's refused. Moving a node changes nothing the engine has, so it
sends nothing.

An edit stops the run of the one before it. Decode image's frames can be stepped through faster than they're
made, and then none would be seen until the last: `frame-pace.ts` puts such an edit off (the sync's `hold`)
until the frame under way is drawn, a second at most, and the frames asked for meanwhile are skipped. Each view of
a picture says whether it has asked for the value it was last told of (`pictureView`), as on a large sheet that
comes late; with no view to wait for, the next frame goes at once. A
chain's own parameter that only goes to such frames counts too, and then the chain's views are waited for. Inside
an opened chain the change is another version of the definition, and of each one that holds it: it's put off when
frames are all that differs. The one before is said `synced` first, so that it's seen. One change of a
definition reaches the runtime from several stores, so the shown nodes are asked for again only once the
engine has it, and the picker, whose chains changed, is drawn after the rest.

A browser gives keys before the worker's messages. Where a step of a held arrow key takes longer than the key's
repeat, as on a sheet of about 200 nodes, none of the engine's answers would come until the key is let go. The stepper
(`use-held-steps.ts`) takes the repeats that came meanwhile as one step, and rests after a slow step as long as it took.

The client keeps the graph and the edits since for its replay, those sent as one command again as
one. At every settle the sync's graph, which is the client's graph with those edits applied, takes
their place (`checkpoint`), so the list holds only the edits since the last batch, not every value
an Input had while it was typed into.

### Chain instances

A readable chain instance uses the op frame. Its input and output sockets use the definition's
port ids. The port nodes' order and names supply the row order and labels. A promoted parameter
uses its first target's control and texts and writes the instance's value under the promotion
id. When all targets have compatible parameter ports, the same socket can wire the promotion
to every target.

The manifest glue projects all readable versions into the active sheet's graph under
`chains[hash]`. It uses the same wire, converter, and monitor projection as an ordinary sheet.
Chain inputs become typed boundary sources, and outputs point to the engine endpoints that
feed them. A tab load carries the document's definitions. The graph diff installs added
definitions, changes instance versions, reconnects retained wires, and drops old definitions.

Result strips and downstream windows address the instance and its port. Inner requests use a
path such as `n5/n2`, with a window key derived from the instance, path and port. An inner
error uses the same path to name the chain and inner op in the status popover. Progress follows
the running inner op. Cancel sends `cancelNode` for the instance and stops downstream reads.

An unreadable definition keeps its saved sockets and wires on the canvas. The status and the
node body show the document reader's reason. The frame of a readable outside edit shows a
changed-definition status.

### Per item, Repeat and Bypass on a chain

bitsmixer-chains.md 3.2 to 3.6; the engine's side is ENGINE.md's "Per item, Repeat and Bypass: the
group node".

**A list into a chain.** A Chain input of a single type takes a list of what it takes, as an op's
port does (`inputTakes`, `canConnect`; a list Chain input still takes its list exactly): the chain
runs per item. The instance's flow (`chainFlow`, the shared projection's port rules) gives each
output a list of its type, with the `each` badge, and a chain with no output but ones that would give a list or a
record per item is refused on the wire with the drop's words ("‹chain› gives a list for each
item…", the chain's name). Text items into a bytes Chain input get the wire's UTF-8 chip, as into
an op.

**Bypass and Repeat…** in an instance's menu, as on an op: offered when its definition has a pair
(`chainPair`: the properties' main input and output, or its one input and one output of one type),
else greyed with "Needs a main input and output". Hovering explains where to name the pair.
Bypass is the document node's `bypass` (`setBypass`), drawn as a bypassed op is (the
frame dimmed, the pair's line across); Repeat… opens the Repeat popover, whose _It fails_ is
offered only when an op inside, at any depth, fails on its input (`chainFailsOnInput`), with
"Nothing inside ‹chain› fails on its input, so it never fails" otherwise, and whose first mode is
_It fails_ then, else _N times_, 2 (`defaultChainRepeat`). The mode is the instance's `repeat`,
written as an op's.

**Progress and errors.**

- Running per item, the ring's hover: "Strip PEM and decode: item 312 of 10,000" (the chain's name,
  the item under way); repeating, "‹chain›: pass 3", with the item when it runs per item too.
- An item's failure: "Item 7 of 12: Strip PEM and decode › Base64 decode: Not valid Base64 at byte
  3" (`chainErrorText`); a pass's: "Pass 4: …". _Open at that node_ opens the definition on that item
  (or pass), centred on the inner node, selected.

**The stepper** (`stores/chain-step.ts`, `ChainStepper` in the breadcrumb's bar): a definition
opened from an instance that runs per item or repeats has "‹ item 1 of 40 ›" or "‹ pass 3 of 5 ›"
(both when it does both). The instance stepped is the outermost one on the levels opened
(`steppedInstance`); its counts come with the inner statuses (the run's `lift` or `repeat` facts, or
a failed run's `items`). Every value asked for under its path names the item and the pass
(`stepOptions`, on the scoped client's requests and the strips'), and the shown nodes' value keys
carry them (`stepKey`), so a step asks again only what's under the instance; a Chain input there
shows its item's (or its pass's) value. Nested instances that run per item show their first item.
The stepper keeps the latest known count while the next run is preparing its input. When the new
count arrives, a step past it moves within it. Another instance stepped starts at its first item.

### A chain's definition opened

bitsmixer-chains.md 1.6 and 5.3. `stores/open-chain.ts` holds the levels; the canvas edits a
definition as it edits a tab.

**Open.**

- From an instance:
  - a double-click on its header;
  - _Open_ beside _Close_ in the header's right-hand actions. _More_, _Open_ and _Close_ use the
    same `NodeHeader` buttons and hints. The title reserves room for the actions. Pressing an
    action is independent of dragging or double-clicking the title;
  - Enter on a selected one;
  - _Open_ in its menu.
- _Open at that node_, on an inner error's line in the status popover, opens the error's path
  (`chainErrorTarget`) and selects the node.
- On its own:
  - _New chain_ (the `+` on the picker's _Chains_ group's title);
  - _Open on its own_ in the instance's menu, and _Open_ in a picker entry's menu.

**The levels.**

- The sheet store holds the level shown, so the canvas, the picker and each node's own edits are
  the sheet's.
- The levels above are held (`above`): `above[0]` is the tab's sheet, `above[k]` the definition
  shown before level k.
- While a level is open, `sheets-store.ts` writes and reads the tab's sheet from `above[0]`
  (`setOpenHooks`).
- A tab switch, the tab row's first part, or another document leaves every level.

**The breadcrumb** (`features/surface/breadcrumb.tsx`) leads the tab row, at its height
(`SheetTabs`' `lead`, its bar the row's `trail`):

- `Sheet 1 › Strip PEM and decode › Base64 part`: each part goes back to its level;
- the document's other sheets stay the row's tabs, none of them active: a click shows one;
- its bar at the row's right end says what an edit does here:
  - "Used 3 times in this document: edits change every use", with _Use a copy here_;
  - "Built in: read-only", with _Use a copy here_. Inside another built-in chain, the bar says
    "Copy the outer chain first" with no button (a copy there would change the built-in chain);
  - "On its own: test values", with a hint;
  - a refused edit's words, in amber, beside the level's line and its button. Each refusal
    flashes its line once when it comes (one flash per refused action), whatever the render's
    timing; the bar drawn again (a level left and opened again) never flashes.

**Frames** ([node canvas](../node-canvas/README.md#frames)) are the level's own: a definition's are in its
sheet, seen wherever the chain is opened and nowhere on its instances. A change of one alone keeps the
chain's hash. A built-in chain's are shown and can't be changed.

**Keys** (`useSelectionKeys`, `node-canvas/canvas/selection-keys.ts`, the Words calculator's too; the
sheet adds Alt+B, Ctrl+G and Enter around it):

- **Ctrl+A** selects the sheet's nodes wherever the focus is, in a sidebar and on a checkbox too, and the keys
  are the canvas's then: a control lets go of the focus, so Delete takes the nodes. In a field that takes text
  it's the field's. With a menu, a list, a popover or a dialog open, and in the sidebar's own window, it does
  nothing. The interface's text is never selected by it, in any window: `ui/no-text-select-all.ts` refuses the
  key's own effect before anything else sees it.
- **A drag selects within one value, or nothing.** `ui/no-drag-select.ts` decides it once for every drag, at
  the press. On the canvas and in the sidebar, a drag from a text, or from up to 16 px beside it on its line,
  selects in that text's box alone (`ui/text-value.ts`: a size in a bar, a row, a message), however far the
  pointer goes and in either direction. A drag from what is selected already selects anew: the selected
  letters can't be dragged away there. From the room between, and from what is `user-select: none`, it
  selects nothing. A field, and what has `data-selects-text` (a Report's page), select as the browser does; so
  do a double click and Shift+click.
- **Delete** (on a Mac Backspace too) takes the selected nodes away, each as its own delete does, in
  one undo step (`removeNodes`), and doesn't ask. In a built-in chain's definition it's refused and
  the bar's line flashes once. It works only when the keys are the sheet's:
  - the last press or move of the focus, whichever came later, was on the canvas or on a node's own
    surface: its header with the header's buttons, its frame, an empty part of its body or plain
    text. After a field is left with Enter or Escape, or a tab is closed, the sheet has to be pressed
    again;
  - a press on a control in a node's body keeps the key off the nodes, also when the control leaves
    the focus where it was, on another node's header even. What a control is:
    [Selection](../node-canvas/README.md#selection);
  - nothing is open over the sheet, no mouse button is held, and the key isn't repeating;
  - in a field, on a control in a node's body, on a sheet tab, in the sidebars and in the toolbar
    it's that place's key, or no one's.
- **Ctrl+V** makes a node of what is on the clipboard ([Files dropped and
  pasted](#files-dropped-and-pasted)). It's the sheet's unless the user is where a paste, or a key, is
  something else's (`sheet-clipboard.ts`): in a field or an editor, with anything open over the sheet, or
  with a mouse button held; and in a view or a tree (also one that takes no paste) while no node is selected. A press on the sheet
  gives it back, also one that leaves the caret in the operations' search (on a port, on a node), until
  something is typed there. A button, a tab, a checkbox and an entry of the operations hold nothing to
  paste into, so there it's the sheet's too; _Hex_ and _Text_ in an Input's bar give the caret to its
  editor.
- **In VS Code** Ctrl+C, X, V, A, Z and Y are its own commands, and it gives the focus back to the field that had it
  last before it runs one. `ui/forget-left-focus.ts` makes it forget a field that was left, so they are the sheet's
  there too, in both tools. The page's own focus isn't touched: nothing has it, and Tab goes on from the press.
- **Ctrl+C, Ctrl+X and Ctrl+D** copy, cut and duplicate the selected nodes ([Copied nodes](#copied-nodes)) where
  Ctrl+V is the sheet's. The nodes aren't copied or cut while a text is selected on the page, or a part of the
  value in the view the user is in (`data-part-selected` on the view: bytes, a text, a tree's row). What is still selected in a field
  that was left doesn't count. A Text
  view's Ctrl+C always copies its text. With nodes selected and no field in use, a browser never gets Ctrl+D.
- **A selected frame** stands for all the nodes in it, for these three, the toolbar and a paste after them. One
  with no nodes in it is copied by none.
- **Escape:** an open popover or menu takes it first. Otherwise it clears a selection first, then
  goes up one level, a button focused or not. Only a field keeps it (one typed into, or one left
  by Escape: it keeps the focus, and Escape there is the field's), and the controls with keys of
  their own: a sheet tab, the picker's list (its Escape clears the search or closes it).
- **Enter** on a selected chain instance opens it, unless the focus is on a button, a link, a
  menu or inside a node.
- **F2** on a selected Chain input or output renames it, as its menu's _Rename_ does; a focused
  button doesn't stop it; a field, a sheet tab, the picker's list, or an open popover or menu
  does. Each request is handled once,
  by the node drawn when it's made: a level opened again never opens a rename by itself.

**An edit.**

- Each real change of the sheet shown, its viewport, or one of the definition's own values
  commits:
  - the definition's body is built from the sheet (`chain-sheet.ts`, the manifest glue's
    `sheetToDoc`);
  - it is checked (`chainRefusal`, 1.4);
  - it goes through `commitDefinition` in `src-shared/typescript/tools/bitsmixer/chain-edit.ts`.
- **When typed values commit:**
  - an Input or List input inside a definition: once typing pauses (500 ms), never per
    keystroke; and at once when the document reads its sheets (a working-copy write, Save, a
    level left, New, another document), through the document's input flush
    (`commitPendingTyping`). Typing marks the document changed at once, as typing on a sheet does,
    and the prompt before New and Open counts what's typed and not yet written;
  - a Chain input's _Default_ and _Test value_: bytes, text and lists when their field is left;
    a number at the number input's own commit (Enter, or the field left); a bool at its click.
  - A number is shown as the integer it is in every form the format takes (decimal, `0x`, `0b`,
    `0o`, a sign), at its full width and in its prefix's base; only a real float takes the float
    input. Its width and sign follow a value set elsewhere, never wrapping it. A commit that gives
    the same number writes nothing; a new one is written in the base shown (`0x20`).
- **The document hears of every commit** (`onChainsChanged`); while a definition is shown it
  doesn't take the sheet store's changes as its own (a built-in chain's view and a refused edit
  change nothing of it), nor a definition's own sources, also while a level being left drops
  them. A pan or a zoom alone is kept with the version, so the next write takes it, and is a view
  change as on a tab (`onChainViewChanged`): Save offered, the document not marked.
- **A refused edit** puts the sheet and the definition's values back as they were committed, and
  each field shows what the definition holds again. The bar says why.
- **A new version** moves every instance of the old one, on every sheet and inside every held
  level. A definition that holds it gets a new version the same way, built from its newest version
  until none names an old one (a chain held both directly and through another ends on the final
  versions of both). Every new version of a commit is checked: a holder pushed past 16 deep
  refuses the edit, and no built-in chain's version ever changes (`commitRefusal`).
- **What's kept** is the format's rule (DOCUMENT.md, `keptChainEntries`): what the sheets and
  unreadable entries name, each chain's latest versions, what those hold. The rest leaves the
  store whenever what the sheets use changes (a node removed, a tab closed, a level left;
  `settle`), so the graph diff sends `dropChain` for what the engine had.
- A port removed drops the instances' wires on it, named in the toolbar's message.

**What the engine computes** (`engineScope`):

- **From an instance:** the tab's graph, unchanged by opening.
  - The runtime reads each shown node under the instance's path (`n5/n3/` + id): strips, every
    window a monitor asks (the client `ensureClient` returns is scoped), statuses (`status` by
    path), cancel (`cancelNode` by path).
  - A Chain input inside an instance reads what the engine reads (`chainInputSource`): what feeds
    the instance's port, its wire's converter when one runs (`<instance>~conv~<port>`); with the
    port unwired, its default inside (the projection's `chainInputDefaultEnd`: a list's producer
    `n5/c3~listDefault`, or `n5/c1` holding a scalar); with neither, nothing is asked, and it and
    what it feeds say "no input", as on a sheet. The strip labels the value's source as “from the
    instance” or “from the instance: its default”. The editable Test value is muted here with the
    note “Used when the chain is opened on its own”. On its own, the strip instead labels the size
    “test value” or “default”, and the Test value field uses its normal styling.
  - An error the engine names by its path is the shown node's (`n5/rev` → `rev`; an inner
    instance's `part/dec` stays under `part`); a node outside the instance is named from the level
    that holds it (`nodeOfEnginePath`), so "… failed" always names a node.
  - Value keys are the instance's, by path (`windowValueKey`).
  - **A monitor's view inside a definition is its version's** (`pageStateKey`,
    `versionViewKey`: `~<hash>/<id>`): a Text view's item and Auto's encoding, a copy's probe
    from a Tree's pin, and a row menu's queries (its counts). Each is keyed when it's written, so
    a value found right after an edit goes to the version the edit made. The engine computes one definition per version, so every instance of it
    shows the same item, and a tab node of the same id never shares it. It isn't an edit: no new
    version, the document not marked. Every scope's graph projects each version with its view
    (`scopeGraph`), so leaving the level changes nothing the engine has: no reload, and the tab's
    statuses stay. The view is kept for the session (a level left keeps Auto's encoding), and an
    edit's new version takes it over.
  - Leaving an instance asks the tab's statuses once; a level changed while inner statuses are
    asked asks again for the new one; a cancel is cleared by an edit upstream of the same level's
    node, never a tab node of the same id.
- **On its own:** the definition's graph (`projectAlone`), its monitors' view the version's as
  above. A Chain input gives its test value, else its default, else nothing.
- Only a pin path being typed and a Query's completion stay keyed by the node's id, the page's
  graph's: inside a definition, those two aids don't run.

**Read-only.**

- A built-in chain's definition refuses what its hash covers: the sheet store's edit guard, by
  action name. Its view is free for the session and never committed (no version, the document not
  marked): pan, zoom, a monitor's size, a Text view's encoding, Entropy's view, _Advanced_.
- A drag that moves is refused at its start, a click still selects. A wire's drag is refused too.
- Each refused action flashes the bar's line once, however many changes it tried.
- _Use a copy here_ (`copyHere`, `copyChain`):
  - the instance gets a copy under a new `ch-` id, named by the same rule as _Duplicate chain_;
  - the copy is its own base and starts with an empty history;
  - the other instances keep the old version;
  - an instance inside a definition gives that definition a new version; when that definition
    refuses it, nothing changes (the copy, the levels and the instance as they were).

**The Chain input and Chain output nodes** (`features/nodes/chain-port-node.tsx`):

- the Input node's frame in the chains' colour (`tools.bitsmixer.chain.c1`);
- the port's name is the title, renamed by a double-click on it, its menu's _Rename_ (More, or a
  right-click on the header), or F2 on it selected;
- a type chip (`ChoiceChip`, no `any`). The first wire made to the node sets its type (the sheet
  store's `connect`); a type changed by the chip drops the wires and values that don't fit;
- a Chain input folds _Default and test value_ using the same chevron control as an op's
  _More options_. A closed fold can show _Default · Test_. Open bytes and text fields widen the
  node to fit the offset, eight hex bytes, and the text column. Each type uses its own editor:
  - the Input node's field (bytes, text);
  - Words' number input, at the Number input's widths (up to 1024 bits, signed or not, its chips).
    Long integers scroll horizontally while editing. When the readout clips, its ellipsis opens
    a selectable value with Copy. The number keeps its current radix and mathematical sign.
  - a segmented control (bool);
  - the List input's lines field (`ListLinesField`), the refused line marked. A numeric list's saved
    decimal mark, grouping and number mode apply when a line is checked and when it runs. The
    field checks number lines with the same reader options as the List input, including the
    defaults. Its Jest test reads the engine's number-reader vectors.
- A value that doesn't fit (`constantFits`) is said on its field and isn't committed.
- A new port takes the next id never given in the chain (`lastPorts`, DOCUMENT.md) and the end of
  the order.
- The picker offers _Chain input_ and _Chain output_ under the inputs inside a definition, and
  leaves File out.

An op row shows the spec's default for a parameter a definition doesn't save (the built-in
fixtures save only the ones they set).

### Collapse, Expand, promoted parameters, the chain's properties

bitsmixer-chains.md 1.2, 1.5, 1.6, 5.2, 5.3. The computation is `edit/collapse.ts` (pure); the page
applies it in `stores/chain-actions.ts`. Every change of a definition goes through
`commitDefinition`, a new chain's first version too (`from` null: its history empty, its own base).

**Collapse selection into a chain** (the node menu with several selected, Ctrl+G; in VS Code the
extension's keybinding, Ctrl+G or Cmd+G while a BitsMixer editor has the focus (not the sidebar, a
panel, the quick input or one of VS Code's own text boxes), sends the page its `collapse` command,
and elsewhere Ctrl+G stays _Go to Line_; a field inside the page is the page's own check, as for
the key on the web: nothing collapses while typing):

- the selected nodes move into a new definition at their places; File nodes stay outside, and so do
  a definition's own Chain inputs and outputs;
- one Chain input per outside port wired in (one source into three selected inputs is one Chain
  input fanning out), typed as the wire, named after the source's port (a named input's name, its
  op's label, a chain's port, a pin's name, else the node's title; a name taken on that side gets a
  number: "Input 2");
  a wire into a parameter's port is a Chain input wired to that port inside;
- an input that brought a list takes **one item**, typed as the ports it feeds take it, and so do
  the outputs that come from it, when that can't change a result (`edit/per-item.ts`): the chain then
  takes a single value too, and runs once an item on a list. It stays a list when a node inside takes
  the list whole, directly or after others (Sort, Join, Reduce, a view, a node with Repeat or with
  *Skip* on), and when it can't be told. Run per item, a chain is one node: it fails whole when an item
  fails, and runs nothing on an empty list. So it also stays a list when an output doesn't come from
  every input, when a node that may fail isn't on the way to every output, and when one that may fail
  is worked out apart from the list. Chains made before keep their types;
- one Chain output per selected port wired out, named after the first named view that shows its
  value whole (Hex, Text, Tree, Entropy or Image, through reroutes too; a Check, Diff or Report shows
  several), else after the port;
- a converter chip stays with its receiver: inside for a wire in, outside for a wire out; each end
  keeps its socket;
- a frame goes along when all the nodes in it do, and an empty one that lies in such a frame. The others
  stay outside;
- when nothing crosses the selection, each bytes, Number or List input becomes a Chain input of
  its type with its value as both default and test. One in a frame that goes along stays where it was, in that
  frame; the other Chain inputs and outputs stand outside every frame. An operation that feeds only monitors or
  has no receivers exposes its first output. If its type cannot be a Chain port, the chain
  opens with a note naming the omitted output. Monitors stay in the definition;
- port nodes use the existing nodes' bounds and the canvas gap. An input goes left of its
  receivers and an output goes right of its source, down the column where the bounds are clear.
  The canvas estimates chain input bounds with the value fold closed by default. Collapse
  reserves room to unfold the values on inferred inputs that carry a constant.
- the instance takes the selection's top left with the crossing wires and opens for editing.
  The new definition is named "Chain N". A chain with no ports shows "No inputs or outputs yet"
  and an _Open_ button;
- one edit: the new chain's version, then the sheet; the document is marked changed. Inside a
  definition the instance is an edit of it (a new version by the history rule); refused there (16
  deep), nothing changes and the new chain goes;
- **refused in words** in the toolbar's message (and the bar's flash inside a definition), nothing
  changed: a wire that leaves the selection and comes back through an outside node (both named), a
  selection of only File nodes, monitors or reroutes, a node whose parameter the definition shows
  on its chain, a wire of no type a port takes, a wire from a newer BinEye's node whose readers want
  different types, or none of which tells one (a port beside such a node takes the type its readers
  want), and what 1.4 refuses (`chainRefusal`: a constant past
  64 KiB, 1 MiB together, 16 deep, an effect);
- **a value over 4 KiB** isn't in the page once the document has written it into an entry. It's read first,
  for all four actions (`features/surface/make-chain.ts`), and goes in as it was typed: a text as that text,
  in its encoding, else its bytes. What says beforehand whether nodes can be a chain reads nothing: a value
  counts by its size (`unreadSource`), so one that is too long is refused before any is read. Nothing waits
  meanwhile. When the values are there the chain is made of the sheet as it is then, or of nothing, with a
  sentence, if it wouldn't be the same chain with the same wires: nodes, wires, settings or values changed,
  another sheet or document is open, or a step was undone. So is a value that can't be read. The bytes read
  stay nowhere but in the chain.

**Collapse all into a chain** uses the same operation on a tab's nodes, with File nodes outside.
Undo restores the sheet, values and versions together, including the parent version when the
collapse was inside a definition.

**Save as a chain in the library…** is in the tab's menu. It takes a copy through the same
boundary inference, opens the card for naming and writing details, and passes the result to
`addVersions`. The tab, its data and the document's chain catalogue stay as they were. As it is the whole
sheet, a frame goes when at least one of its nodes does: one around a File node and an op is kept.
**Save selection as a chain in the library…** is the same copy of the selected nodes alone
(`saveSelectionChain`), named as a new chain. It works inside a definition too, a built-in one's
included, as it changes nothing there.

**Duplicate chain** copies the chosen version and its card under a new document id, then opens it
on its own as a new document chain. It takes the first free name among document and library chains
using " copy", " copy 2", and so on. The comparison ignores case, and duplicating "X copy" stays
in the "X copy" series. It is available on an instance, in the picker and library,
and from the breadcrumb. The copy can be added to the library from its chain actions.

**Expand** (the instance's menu): its definition's nodes under new ids, the definition's top left on
the instance's (Chain inputs and outputs left out of that measure, so Collapse then Expand gives the
same places). A frame that had the instance grows around its nodes and frames, and takes in no other
node where there is room beside those (`framesWithParts`, `domain/frames.ts`). It never changes a value:

- Chain inputs dissolve as a reroute does, outputs the other way; each wire keeps its own sockets (a
  Chain input with one inner wire takes the outside wire's socket);
- each dissolved path ran the chips its segments needed (the wire into the instance, the inner wire,
  the wire out), in order. The wire that replaces it runs the chip its own two ends need: when that
  is the path's only conversion, the chip carries the path's parameters; otherwise each conversion
  is an ordinary Decode text or Encode text node on the path, with the same parameters (the
  instance's own chip one node for all its receivers);
- the definition's frames come out with its nodes, under new ids. The node that holds a Chain input's default
  is in the frames the Chain input was in;
- the definition's Inputs keep their sources whole (form, a text's encoding, view, name);
- the definition's nodes keep their names, numbered when the sheet has them ("Key 2"), and the node
  that holds a Chain input's default takes the port's name, unless the app gave the port that name
  ("Input 2", "Number");
- promoted values (and forms) are written into their targets, a newer BinEye's op too, a wire into a
  promoted parameter into each target's port;
- an unwired Chain input with a default becomes the node that holds it: an Input (bytes; a text
  default an Input holding the text, in the encoding its inner wires all encode it in without a BOM,
  else as UTF-8 decoded back by a Decode text node), a Number input (an integer in decimal, the
  Number input's only integer form, at the narrowest width that holds it, signed when negative; a
  float with its zero's sign), a List input. A bool default has no node to hold it: Expand is
  refused in words until it's wired;
- each conversion is one node: the instance's own chip one node for all its receivers, a Chain
  output's inner chip one node for all the receivers of the instance's port, and a conversion made
  a node runs only there, never also as a receiver's chip;
- a converter this build can't read (a newer BinEye's) stays on the new wire as it is when it's its
  path's one conversion; otherwise Expand is refused in words, naming the wire's receiver;
- inside a definition, a parameter it shows that targets the instance's own parameter targets what
  that one targets, under their new ids: the row stays, and its instances keep their values;
- the nodes Expand makes (default holders, conversion nodes) go to the free place nearest the Chain
  input's or output's. One level; the version stays while something uses it (a chain's latest
  stays anyway).

**Promoted parameters** (an inner op's parameter row inside a definition: a right-click on its
label, `promote-menu.tsx`):

- _Show on the chain_: a new promoted parameter, named as the row, its id `p<k>` never reused (the
  counter `lastPorts.p`, layout); its default is the inner value. Greyed while the row's port is
  wired inside (a shown parameter takes the instance's value);
- _Use ‹Key› of the chain_ on a row that takes a value the same way as the parameter's first
  target: the same spec type, control and port, the same choices in the same order, the same `min`,
  `max`, alphabet and constraint (one value goes to every target). Joining sets the row's inner
  value (and form) to the first target's effective one (its stored value, else its spec's
  default) in the same edit, so an instance that sets no value gives every target that one;
- _Stop showing on the chain_: the row leaves it; the last row gone, the parameter goes, and with it
  the instances' values (`params`, `forms`) and wires on it, on every sheet;
- a shown row has the chain mark after its label, its hover naming the chain's parameter. Opened
  from an instance, the row shows the value the engine uses there, read-only: the instance's own
  (and its form), else each target's own inner value (and form), or "Wired on the chain" when the
  instance's port is wired; the rows and outputs that value turns on follow it (a GCM set on the
  instance shows GCM's rows over an inner CBC). Every control is read-only there, a Regex field and
  its templates and Query's expression too; the mark's hover says it's set on the chain. Opened on
  its own, the row shows and edits the inner value;
- a wire into a shown parameter's port, made inside, is refused in words by the edit step
  (`chainRefusal`, so every path into a version gets it): "Key is shown on the chain: stop showing
  it first, or wire the chain's Key", the bar's line flashing, nothing changed;
- each is an edit (a new version; every instance at the version follows). In a built-in chain the
  items are greyed with "Built in: read-only".
- On the instance the row is the op node's own `ParamRow` with its control, its port when every
  target's parameter has one (a wire into it reaches each target's port: the engine routes it),
  `visibleWhen` among the promoted ones.

**The chain's actions** are assembled in `features/library/chain-menu.ts` for the instance, picker,
library and breadcrumb. Each surface offers the actions it can apply there. Disabled menu items
give a short reason beside the label and the full explanation on hover. The breadcrumb's menu
opens at its _More_ button, whose hint closes while the menu or properties are open.

**The chain's properties** (choose _Properties…_ in the chain actions;
`chain-properties.tsx`, in the app's menu surface by the part):

- the card: name (1 to 64 characters, its length chip counting against the cap: `7 / 64`; a
  `TextField` given a `max` shows its count so), the description's line, a longer text, keywords (commas),
  category (none or a built-in one), colour (the category's, or one of `c1`…`c8`, swatches);
- the interface order: inputs, outputs and promoted parameters, each a list whose rows drag by
  their handle, or move by ↑ and ↓ (Alt+↑ and Alt+↓ too) on the focused handle; one move is one
  edit. The rows' types are in words (`typeWords`);
- the pair for bypass and repeat: an input and an output of one type, or none (one input and one
  output of one type are inferred, and said so);
- the card and the order are presentation (outside the hash): no new version, every instance's
  header shows the change at once, the document is marked. The pair is in the hash: a new version;
- a built-in chain's are shown, every control greyed; Escape (outside a field) closes them and
  leaves the level shown; a press outside closes them too, the field being typed in confirmed first
  (its blur); a text typed there that its check refuses (an empty name) keeps them open, red, with
  its problem, as Enter does. A stored value that fails its check (a description with a line
  break) shows its problem but never keeps them open, and a close asked several ways closes once. They take the focus when they open (the first field; a built-in chain's popover
  itself) and give it back to the `⋯` when they close. A handle moves its row with ↑ and ↓, or with
  Alt, never with Ctrl, Shift or Meta. The popover is at most as wide as its menu surface.
- A refused edit inside a definition puts the sheet store back as it was before it: nodes, wires,
  selection, z order, the id counter. Typing not yet committed is committed on its own first, on the
  sheet as it was, so a refused change never takes it with it.
- An instance's title renames its chain in place too (its menu's _Rename_, F2): the card's name.
  Built-in chains have fixed names. An instance inside a read-only definition gives that reason
  next to _Rename_ if its own chain is editable on its own.
- A card, pair or promotion edit starts from the version as committed (what was typed committed
  first), never from a body rebuilt from the sheet.

Jest: `stores/per-item.model.test.ts` (random sheets with lists: the values before, after a Collapse,
one around it, and an Expand, worked out apart from the page's typing); `stores/collapse.test.ts` (Collapse's ports, values unchanged by inlining every chain
(`chain-test-utils.ts`), chips and sockets, the refusals, Collapse all; Expand's round trip on four
graphs and mixed sockets, promoted values, defaults into their nodes, a text default's encoding,
two conversions on one path, a pass-through's two chips, the bool refusal, one level) and
`stores/chain-actions.test.ts` (promotions, a wired one, Stop showing, `visibleWhen`, the id
counter, the join rule and the joined value, the wire into a shown port refused, a shown row inside
an instance, the card, the order in one edit and the pair, Collapse and Expand through the stores,
the sources kept whole, refused edits putting the sheet back). VS Code's keybinding:
`src-vscode/src/bitsmixer/keybindings.test.ts`.

### The library and BinEye: marks, the update dialog, Add to library

bitsmixer-chains.md 1.7, 2.1–2.5, 5.2, 5.4. Each chain version of the document is compared with its
source: the library for the user's chains, this BinEye's shipped version for a built-in one.

**The lineage, pure** (`src-shared/typescript/tools/bitsmixer/chain-lineage.ts`). From the document's
versions, the library's entries and the built-in chains:

- **the origin**: an op-style id is built in; a `ch-` id is the library's when the library holds that
  id, else this document's;
- **the case**, from the two versions' `history`: the same; newer at the source (the document's hash
  in the source's history); changed here (the source's hash in the document's); both changed
  (neither); a user chain not in the library; changed here and kept (_Keep it here_);
- **a built-in chain** against this BinEye's version: a copy with this BinEye's hash in its history
  was made by a newer BinEye, unless it was edited outside BinEye (then it's changed here); a
  built-in chain this BinEye doesn't ship is computed from the document's copy;
- `addCaseOf` says what _Add to library_ does with one chain; `presentationDiffers`, that a same-hash
  entry's names, layout or card differ.

**The page's library** (`stores/library-store.ts`): the library's entries in a store, read as the
tool starts (`watchLibrary`, from `bitsmixer.tsx`: the picker lists them) and again at each `onChange`
(this window's write, another tab's or editor's, the window shown again). Every instance's mark
reads them (`useLineage`), so a change in the library shows on every sheet at once. Until the
library is read nothing is said of a user chain. This BinEye's built-in chains are the bundle's
(`engine/builtin-chains.ts`), read with the format's reader (`stores/builtin-versions.ts`).

**The marks** are status icon states (the table under "The status icon and progress"), each a
line in the popover with its actions under it:

| Case                                     | Glyph                 | Line                                                                                                                     | Actions                                                                                                                 |
| ---------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Newer at the source                      | a small up arrow      | "A newer version is in the library" / "in BinEye"                                                                        | _Review update…_                                                                                                        |
| Changed here                             | a small dot           | "Changed here since the library's version" / "since BinEye's version"                                                    | _Push to library_, _Keep it here_, _Revert to the library's_; a built-in chain: _Use a copy here_, _Revert to BinEye's_ |
| Both changed                             | the arrow and the dot | "Changed here and in the library" / "and in BinEye"                                                                      | _Review…_                                                                                                               |
| Not in the library                       | none                  | "Not in the library: this document's own chain" in the origin hover                                                      | _Add to library_ in the node menu                                                                                       |
| Library copy unreadable                  | warning triangle      | The file's reason appears in the popover                                                                                 | none                                                                                                                    |
| Made by a newer BinEye; not shipped here | none                  | "Made by a newer BinEye: the document's own copy is used"; "Built in to another BinEye: the document's own copy is used" | none                                                                                                                    |
| The same; kept here                      | none                  | nothing                                                                                                                  | none                                                                                                                    |

A line without a glyph shows when the popover is open for another state. **The chain mark's hover**
(the glyph before an instance's title) says where it comes from: "Built in", "In the library", "In
this document only", or the two built-in lines above. When the whole library cannot be read, the
document bar shows one warning with its reason, in the app's words for the error's code (the
browser's storage refusal, a host's), the error's own text only when it has no code. The line can
be dismissed; the node menu still offers _Add to library_ for a document's chain, and it says why
it adds nothing, every time.

**The node's menu** has the same actions by case, after _Expand_: _Review update…_; _Review…_ and
_Add to library_ (both changed); _Push to library_, _Keep it here_, _Revert_; after _Keep it here_,
_Push to library_ and _Revert_; _Add to library_; and _Push to library_ for the same version with
other names, layout or card. Never _Add to library_ for a built-in chain.

**Keep it here** writes `keptHere: true` on the version's entry (DOCUMENT.md), through the edit
step with the same hash: a change to the document, no new version. It hides only "changed here".
Returning to that version in the same editing session restores its mark preference.

**The update dialog** (`features/library/library-actions.ts` `openUpdateDialog`, its content
`library-dialogs.tsx` `UpdateDiff`, in the app's dialog through `@shared/ui/dialog-system/ask.ts`): two columns, this
document's version and the source's (name and short hash), and only the sections that differ, from
the pure comparison (`src-shared/typescript/tools/bitsmixer/chain-compare.ts`):

- _Ports_ (by id: removed, added, renamed, type, default, test value and binding changes);
- _Wires that would drop_ ("Hex view ← Masked, on Sheet 2", for every use on the tabs);
- _Parameters_ (removed, added, default or target changes, each target by its node's title and
  the parameter's label), and the values set here that go;
- _Inside_ ("2 nodes changed, 1 added": the other nodes by id as the hash sees them, the wires into
  each counted at it, converters included, plus changes to constants), and each Chain output's
  wire by the node's title (with the port's label where the node has several outputs);
- _Chains inside_ (nested instances that changed, by name and short hash);
- _Bypass and repeat_ when the pair changes;
- _Checks_: the source version's, run as the dialog opens.

Every field the hash covers shows in one of these sections (`chain-compare.test.ts` changes each
alone).

Both changed adds a note: the two are compared with each other, as their last shared version isn't
kept. Buttons: _Update this node_, _Update all N uses_ (every tab; offered when the version has
several uses there and no definition is open), _Cancel_; a button that drops wires says how many
("Update and drop 1 wire") and has the danger colour. Escape cancels. _Revert to the library's_ and
_to BinEye's_ are this dialog with "Revert" in its title and buttons. The update goes through
`takeVersionFor` (`stores/open-chain.ts`): the shared edit step with `take`, only the instances named
moving, their wires on removed ports and their values of removed parameters gone (the toolbar's
message names the wires), the document changed, one edit. An instance inside the definition shown
changes that definition, as any edit there. _Update this node_ targets the sheet or open definition
where the dialog opened. Inside a read-only built-in definition the menu and status popover omit
the update, revert and copy actions (one rule for both, `allowedActions`). A refused edit flashes
the definition bar.

Shared dialog buttons wrap when space runs out, keep each label together and place Cancel last. On
a phone's sheet (the `xs` width) each button takes a row of its own, full width, its label
wrapping.

**Add to library and Push to library** read the library, then list the root and its nested user
chains. Each chain id gets one row. Of the versions used, the newest by lineage is written.
When versions changed independently, the row says "Changed separately here: choose which goes to
the library" and offers them as segments, each by its card's name and short hash. Other versions
are embedded in the files' `uses` alongside any nested built-in chains. _Add_ keeps the list open
while the checks run ("Running the checks…" under the rows, the button busy, the choices fixed),
its _Cancel_ stopping them. Adding a single chain asks _Replace the library's_ / _Keep both_ first
when both changed, then shows the same running state in a dialog of its own, with its _Cancel_.
When the checks can't run at all, nothing is added and the message says why. Before writing, the
add compares the versions it writes, and the ones that hold them, with the document's (what it
writes of each, not the document's own flags): a change of one of them meanwhile, or the instance
it was asked on leaving its version, stops it with "Nothing was added: this document's chains
changed while the checks ran"; any other change (another chain, a definition opened or left)
doesn't.

_Keep both_ writes a new id with the first free numbered name in the library and document.
The suffix starts at " (2)" and the base is shortened to leave room for it.
On a nested row, the list names the chains that hold the version chosen in it directly: "Middle
will use the copy". The document's outer and its library file both name the copy. Each copy's id
and name are worked out before the checks, from the library as read: the checks run on the
versions as written (a holder naming the copy). The write reads the library again: a name another
window took meanwhile gives the next free number, and the closing message names the name
written. A
same-hash root with a different presentation is written with its nested entries. The closing
toolbar message reports which entries were written and gives the reason for each that wasn't; it's
an error only for a failure, never for _Use that one_, which is the user's choice. After a competing write, _Use that one_ and _Keep both_ target the selected instance,
including inside an editable definition.

**The checks** (`features/library/chain-checks.ts`): a version's Check monitors run on its test
values, without drawing it. `checksProbe` projects the definition on its own (`projectAlone`, each
Chain input its test value, else its default) under ids of its own (`~checks-N~…`); the runtime
computes it beside the sheet's graph (`runtime.setProbe`, merged by `withProbes`; `whenSent`), each
row's result is read, then the probe goes. Every enabled row is a check: "4 of 4 checks passed", or
each failing one's monitor and words (the monitor's own `rowLine`, now in `check-words.ts`); a row
that can't be checked has its own result. Each version selected for writing runs its checks.
One question lists all failures and any checks that could not run, with their reasons, and gives
both counts when there are both ("1 check fails, and 2 couldn't run. Add it anyway?"). Closing an
update dialog cancels its checks. A new question cancels the previous question. A probe arrives
after a sheet load and takes precedence only for definitions unique to the probe. Never stored.

**Built-in chains in proofs**: the Vite mode `builtin-fixtures` (`probe-mode.ts`,
`isBuiltInFixtures`) bundles
`src-shared/ops-fixtures/chains/` and their texts. Production and VS Code modes exclude them
regardless of shell environment. Jest maps `engine/builtin-chains` to a stub a test fills.

Jest: `chain-lineage.test.ts` (every case for both sources, histories of length 0, 1 and 64, the
64th and a later ancestor, kept here, the add cases, a presentation-only push),
`chain-compare.test.ts` (ports, parameters, inside, chains inside, the losses on the sheets),
`chain-edit.test.ts` (a version taken whole, a built-in one, `keptHere` through edits),
`format/bitsmixer/chains.test.ts` (`keptHere` outside the hash, read and written back, the archived
codec's round trip), `features/library/chain-checks.test.ts` (a probe's test values and rows, a
passing and a failing check, a row that can't be checked, no checks), `status-model.test.ts` (each
mark, its place between _Bypassed_ and _Spilling_, the lines without a glyph).

### The picker's chains, the library's place, export and import

bitsmixer-chains.md 1.5, 1.7, 2.2, 2.4–2.7, 5.1, 5.4, 5.5.

**What the picker lists** (`stores/chain-list.ts`, pure, tested): one row per chain id, with the
version a click or a drop adds and where it goes:

- **this BinEye's built-in chains** in their category, BinEye's version;
- **the library's chains** in the _Chains_ group, the library's version. When the document holds
  another version, the entry says so under its title ("This document: A newer version is in the
  library", the case's words), and still adds the library's (scenario 1);
- **the document's chains the library doesn't have**, quietly under "In this document": the
  user's, and an embedded built-in chain this BinEye doesn't ship (scenario 11); the document's
  newest version. Until the library is read, every user chain of the document is here.

**The entries** (`features/picker/chain-entries.ts`) are picker entries as an op's are (`key`
`chain:<id>`, the title, the card's keywords as `aliases`, the description, the signature from the
interface's ports), so the search (`sidebar-search.ts`'s rules and order), Quick add and drop-to-add
find and offer them with no rules of their own. A user chain is found by its name and keywords,
then its description, never by its random id (`searchId` empty); a built-in chain by the same fields
as an op, its id included. A built-in chain is placed among its category's ops before the first
whose title comes after its own; the ops keep their order (by id); the chain folder's checks refuse
a category that isn't one of the picker's. The _Chains_ group comes after the monitors: the
library's by title, then "In this document" by title; while searching, the two parts stay apart,
each in the search's order. It folds like the others and stays, its title with _New chain_ (`+`) and
the library's place (`⋯`), though it lists nothing: in its place without a search, after the
matches with one. "No chains yet: + makes one" shows only when neither the library nor the
document has a chain. A chain open in the sheet shown, or one holding it, isn't offered (a chain
can't hold itself). The entries are worked out once for the picker and the sheet's Quick add
(`chainEntriesOf`), again only when the document's chains, the library's entries, the built-in
chains or the language change; kept by the language, not by a reader's own `t`, so every reader
gets the same arrays.

**The row** (`features/library/chain-row.tsx`): the chain mark (`LuComponent`, the title's colour at
60 %), the name in the card's colour bar, its category, the description's line, and a quiet line
under it. The picker's chain entries, the library's list and the import's list (Add to library's
list) all draw it. The words are its module's, one of each: `originText` (the picker's hover and the
node's mark), and `caseText`, one vocabulary of cases (`library.case.*`) for the instances' status
marks, the picker's lines, and what _Add to library_ and an import would do. The add's list puts
its own short result after a case where it writes nothing (`addCaseLine`: "A newer version is in
the library: it stays", "The library's copy can't be read: it stays as it is", "The library has
this version: nothing to write").

**A chain added** is a `NewNode` of kind `chain`, with the version and the versions it holds;
`addNode` asks the open chain's module first (`bringVersions`): the versions the document lacks
come in as they are (each its own base) and every sheet takes the catalogue, nothing pruned until
the instance that keeps them is there. Inside a definition that is or holds the chain it's
refused, with the bar's flash.

**The hover** (`chain-entry-hint.tsx`), on the entry laid over it: the origin ("Built in", "In the
library", "In this document only", or "Built in to another BinEye: …"), the description and its
longer text, the signature in words ("Data · bytes → Out · bytes"), then "3 uses in this document ·
1 of 1 checks passed", and the document's version against the library's when it differs. It opens
on the pointer or the entry's keyboard focus, with the app's hover delay (`useHoverOpen`, which
`HoverHint` uses too); a press on the entry closes it, and it stays closed while the entry's menu
is open. The checks start once it has shown for
300 ms (a pass down the list runs none), through `useChainChecks` over `chain-checks.ts`, never
stored; while they run the line says so.

**The entry's menu** (`chain-entry-menu.tsx`; a right-click, the `⋯` in the op row's pin slot on
hover or focus, or the
context menu key or Shift+F10 on a focused entry, opened at the row; the `contextmenu` event
Chrome sends after the context menu key doesn't move it). It reads the entry as listed now, so a change of
the library or the document while it's open shows in its items. The port glyphs occupy the same
column on ops and chains. The chain's actions include _Open_ (the entry's version on its own,
brought in first), _Properties…_, _Duplicate chain_, _Add to library_ or _Review update…_
(by the document's newest version against the library; never for a built-in chain; _Review…_
opens the update dialog for every use on the tabs, `openUpdateDialog` given a version), _Export…_
(the document's version when it holds the chain), _Pin_ or _Unpin_, and for a chain the document
holds (not one this BinEye ships) _Delete chain_. The item is greyed while the chain is open or
in use. The open reason comes first, and its hint asks to close the chain. For a closed chain in use,
the menu gives the count and its hint names the places, for example "Used 3 times: Sheet 1, Sheet 2".
Uses are the sheets' instances (an opaque one too), the
other chains' instances, and the references of an entry this BinEye can't read ("a chain this
BinEye can't read"). Asked first ("The library keeps its own", or "It's in
no library: it will be gone"); then every version of its id leaves the document (`deleteChain`,
`keepOnly`), its unreadable entries with them, and what the store remembered of the id (_Keep it
here_, superseded versions) is forgotten; one change of the document. An instance's own menu has _Export…_ too.

**Add to library, generalized** (`library-actions.ts` `addVersions`): the add of an instance, of a
picker entry and of an import are one path, its roots and where they come from given:

- **from the document** (`addToLibrary`, `addChainToLibrary`): as before; the instance picked is
  checked again just before the root's write, after the dependencies' writes, with the same
  "changed meanwhile" words;
- **from a file** (an import): every user chain of the file is a row of the list, each ticked when
  it would write something; a ticked chain takes the chains it holds with it (their rows ticked
  and greyed, "Goes with a chain that uses it"); both-changed rows ask _Replace the library's_ or
  _Keep both_; the checks run on what's written; the document isn't touched.

**The library's place** (`features/library/library-place.tsx`, the app's dialog, from the `⋯`): a
search (the picker's rules), _Import…_, _Export N ticked…_, the library's chains (each with a tick
for the export, unreadable files with their warning and the file's words), and for the chain
chosen:

- _Edit_: the library's version into the document (or the document's, when it has that one) and
  opened on its own; the dialog closes (a card draft with changes asks first);
- _Rename and card…_ for an editable library chain: the properties' card fields (`CardFields`,
  shared with the chain's properties) on a draft, _Save_ writing the library's file for the same hash
  (`writeCard`): no new
  version, no document marked. While a card is edited, another window's change of the chain
  updates the header, the checks and where it's used at once; the draft stays as typed. The write
  starts from the entry as it was when the edit began, so that change is met at _Save_, the one
  place that asks: the card goes on the
  chain as the library holds it when written (a newer version keeps its hash and content and gets
  the card), and each time the card there differs from the one the write began from, it asks
  "_Use that one_" or "_Replace it with this one_". The draft stays until the card is written or
  _Use that one_ is chosen; Cancel or a failure leaves it as typed. A draft with changes stays
  shown while a search hides its chain, and showing another chain, closing the dialog, _Edit_ or a
  where-used link asks first ("Discard the changes to ‹name›'s card?");
- _Run checks_: the result now, and each failing check;
- _Export…_, and _Remove_ (asked: "Documents that use it keep their copies"), to _Removed_;
- scenario 4: "Uses an older version of ‹inner›" (an inner user chain the library holds at a
  version whose history has the one named), with _Update it to the library's_: the inner chain's
  checks, run once (their result is the question's and the dialog's); then the update is worked
  out (`planUpdate`): the library's inner version taken through `commitDefinition` with its
  propagation, so every holder on the path (a chain between them, then the outer chain) gets a new
  version, as an edit inside a nested definition does. What goes is read from that same commit: its
  dropped wires, plain and converted (a twin socket's entry goes with its wire), and the values of
  removed parameters it took off the instances, each holder named by its version and its nodes by
  their titles. With any to drop, the update dialog's comparison is shown first ("In ‹outer›"
  against the library), its button counting those wires. The outer chain's new version is written
  with its revision and the versions it holds now. When another window wrote the outer chain
  meanwhile, the update is worked out again on it as it is now, with the library's inner chain as
  it is now too (a newer one another window wrote is taken, its checks run first, so the older one
  isn't written back over it), and written, asking again only for drops not yet agreed. If the
  current outer chain uses an older inner version, the update asks about that version. When the
  inner version is already current, the dialog says there's nothing to do. The library's entries
  of the chains between are left (`updateInner`);
- _Where it's used_: this document's instances by sheet, each a link that closes the dialog and
  shows the instance (its tab, the node selected and centred; a card draft with changes asks
  first), and the library's chains that hold it, each a link to that chain.

At its foot: _Removed_ (folded), each removed chain with when it was removed and when it goes, and
_Restore_; on the web, "Kept in this browser. Clearing this site's data deletes it: export it to
keep a copy." What the actions say (the toolbar's message, under the dialog) is shown in it too. A
library that can't be read says so with the reason in place of the list. The list follows the
library store, so another window's change shows at once.

**Export and import** (`features/library/chain-files.ts`; DOCUMENT.md, "An export of chains"):

- **Export…** (the library's place, the picker entry's menu, an instance's menu): the format's
  `chainsDocument`, written by the document's writer and the engine's container commands, to the
  host's save dialog (the desktop's, the web's picker or a download, VS Code's `pickSave` and
  `writeFile`). One chain's file is named after it, several "Chains".
- **Import…** (the library's place): the host's open dialog, the document read by the engine's
  `docOpen` and `parseManifest`; a file that can't be read says the reader's words and imports
  nothing. Its user chains, those with an instance on a sheet first (in the sheets' order), go to
  `addVersions` from the file; built-in chains aren't listed. Its entries this BinEye can't read are
  counted and named under the list, each with the reader's reason in a few words of the import's
  own (`cantReadWhy`), left out of the import ("2 chains in this file can't be read by this BinEye,
  so they aren't imported: From the future (made by a newer BinEye), …"), and a file with only
  those says so. VS Code's copy of the file in the editor's folder is removed after the read. The
  web's export scratch files (`chains-export-<time>-<n>`) older than 10 minutes, by the time in
  their names, are swept at the tool's start; a newer one may be another tab's export in progress.
  In VS Code the dialogs' filter is named by the page (`document` in `pick` and `pickSave`).

**Tested** (Jest): the listing (`chain-list.test.ts`), the entries' order and search
(`chain-entries.test.ts`), the picker's chains in Quick add and drop-to-add (`drop-add.test.tsx`),
bringing a version in and refusing it inside itself, _Delete chain_ refused while used, then
deleted, saved and read back without it, an import's ticks and a both-changed import, what an import
offers, an export's flags, the card's write, scenario 4's update, where a chain is used
(`open-chain.test.ts`), and the export as an ordinary document an older reader keeps whole
(`chains.test.ts`).

## The runtime

`runtime.ts`, one per app, started by the tool's first mount:

- **After every sync** it asks each engine node's **result strip**: one 64 KB window at offset 0,
  at priority 1 (below what a monitor shows), from which the strip takes the first 16 bytes and the
  size (or "≥ 64 KiB" while the value is a prefix). An unchanged node is a cache hit. A strip whose
  value finishes later (a streaming prefix the full run of a whole op behind it completed) is asked
  once more, for its size. The first answer is shown at once, and those close behind it 25 a turn
  (`inTurn`), so the page paints and takes keys between two turns. Each turn is one change of the
  store (`atOnce`), as are all the strips that a sync empties: every change is compared with
  everything the sheet shows, so one per node costs seconds on a sheet of 600.
- **An edit elsewhere never touches a node's shown value**. Adding or deleting
  a node, or changing another branch, changes nothing on a node whose inputs didn't change: no
  blank, no "running", no re-layout, nothing asked again. Each sync gives every engine node a
  **value key** (`engine/value-keys.ts`): a hash of the node as the engine has it and of
  everything upstream of it (the wires into it, their chips, and their sources' keys), as the
  engine's own run key is made. The keys go into the engine store (`keys`, an unchanged entry
  kept). A node whose read ended as stale though its key stayed (changed and changed back between two
  syncs) has no key for a moment, so the read is asked again. And:
  - what reads a node's value asks again when **its node's key** changes, never on the sheet's
    sync (`synced`): the Tree view's reader (`use-record.ts`), the Hex and Text views' windows
    (`use-hex-windows.ts`), a Query's count (`use-query-count.ts`) and a path's check
    (`use-path-check.ts`);
  - a strip's reply with the key and the content of the result shown keeps that result object
    (`sameResult`), so what's derived from it (a record's format and items, `record-facts.ts`) isn't
    read again.

  Before, every sync set every strip's result again and every Query, Tree view and path check read
  again: for some 20–50 ms after an add or a delete, the other Queries' counts showed "…", a
  record's chip its byte size, and the Tree views their stale mark. A node whose key does change
  keeps its previous value shown until the new one comes, for a second at most (a Query's count goes to its
  running look, `12 …`, and its strip to "…", until the new count).

- **A result of older inputs is shown as old after 300 ms** (`OLD_RESULT_MS`, `stores/old-results.ts`), in the
  colour of quiet words, **and goes after a second** (`STALE_MS`, the views' too): the strip says "working…". Most
  values come sooner and nothing blinks; past that it would be read as the result of the inputs beside it. A
  node that takes half a second goes from value to value, never by way of "working…".
  Both are counted from the first change that the result doesn't have, so typing on doesn't keep it. The engine
  store does it for all who read `results` (`aged`, then the result is dropped), `use-is-late.ts` the same for
  what a view or a row reads itself, and `GraphSync` says `late` when the engine doesn't even take the change.
  So look the strips, what a wired row or parameter says of its source, a pin's value, and a Check's rows and
  outputs. Whatever reads a result for something else than showing it doesn't ask whether it's old.

- **An answer is only ever the asked value's.** An answer names no value, and one made while an edit is on
  its way can be of the graph with that edit, while the page's keys are still those of the graph before. The
  engine's graph changes only by what the sync sends, so the sync says each graph before it goes
  (`sending`), and `engine/value-asks.ts` compares the node's key in it with the page's: a strip's or a
  view's window counts only while they're the same from its ask to its answer. Otherwise it ends as `stale`
  at once, or isn't sent. The sync says `synced` for every change the engine took before it rests, also when
  what was wanted meanwhile leaves nothing to send (undo and redo at once): else the page would keep the keys
  and the rows of before. A save's writes aren't ended so, as nothing may be written once a write has ended:
  `steady-reads.ts` checks each piece. A Report's slots are read only while the engine has the graph they
  were planned from (`GraphSync.settled`).
- **Status events** fill the engine store, less those of nodes that have left the graph. While a node
  runs, the runtime reads the engine's `stats` twice a second for its spill (the Spilling state).
- **Errors** are the engine's: a strip's request that ends with `op-error` keeps the error's key,
  values and node; `stale` (an edit made it so) and `cancelled` are left for the next sync.
- **Cancel** (`runtime.cancel(node)`, the ring's ×) marks the node and every node after it
  cancelled, and cancels their requests, the reads of their other outputs among them
  (`usePortHeadResult`); the monitors after it cancel theirs. Whatever else reads them, as a Decode image's
  notes, a Channels or a Read QR do, is withdrawn and waits in `engine/value-asks.ts`: one read left would
  keep the work going. Nothing is asked for
  them again until **Run** (the strip's button), a change to their engine inputs or parameters,
  or a terminal result from work that finished as the node was cancelled. The "done" of a value that was made
  before, and again because its bytes had been dropped, isn't such a result (`engine-store.ts`). For a Report, what is wired
  into its slots counts as its engine inputs, though the engine has no such wires. A cancellation belongs
  to the loaded document and the level where it happened. Opening, creating or reloading a document
  clears them. Switching levels keeps them for nodes whose engine work stays the same. Run on an
  instance clears the cancellations below it. An edit that changes an instance's version clears
  cancellations downstream of it, including on a parked tab level. Text detection, stepping a
  view and editing a pin draft leave cancellations in place.
- **A view never waits for a cancelled node's value that is there.** Only a node whose strip has Run is
  cancelled for itself: an input, an op, a chain. A view, a Check's rows, a Tree view's pins and every
  hidden op that works for them are cancelled while a node they read is, and no longer
  (`engine/cancellations.ts`, applied after each change of the cancellations and each sync). So they come
  back with the value however it comes: Run on the node or on one after it, a new op wired to it, another
  op with the same value. A view wired to a cancelled node says "Cancelled" and starts nothing. An op after
  the cancelled one keeps its own mark and its Run. Run on that op alone has the engine work on the
  cancelled one as well: it shows its run, with Cancel, while an op behind it that isn't cancelled runs or
  waits (`workingCancelled`), and keeps its mark until its value is there. Any other "running" of a cancelled node is a
  message from before its Cancel, and is dropped. A Diff has a ring, so it can also be cancelled for
  itself; its Run is then in the view. `cancel.model.test.tsx` tries random edits, cancels and Runs.

## Ports

The one home of the ports' rules: every node kind, the picker and the canvas's legend follow them.
**One meaning per visual cue:** the shape and fill say the type, the brightness says wired or not,
the colour says the side.

**The shape is the type**, on every input, output, parameter port and Check letter, wired or not,
and in the picker (`glyphOf`, `portGlyph` in `node-ports.ts`; the library's `glyph` and `stacked`):

| Type                                    | Shape                                                                                                                                                                                   |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bytes`                                 | a filled square (`square`)                                                                                                                                                              |
| `text`                                  | a hollow square: a 2 px ring in the port's colour, the node's ground inside (`hollowSquare`)                                                                                            |
| `record`                                | the ring with a small filled square inside, a box of fields (`framedSquare`)                                                                                                            |
| `image`                                 | the ring with its lower half filled (`halfSquare`)                                                                                                                                      |
| `bool`                                  | a diamond                                                                                                                                                                               |
| `number`, or a port that takes any type | a circle                                                                                                                                                                                |
| a list of any of these                  | the item's shape with an outline of the same shape around it, 1 px of the node's ground between (`stacked`, `listOutlineShadow`); a port that takes any list: a circle with its outline |

- **A parameter's port** is its type's shape: Length a circle, Key a filled square (today's
  parameter ports are numbers and bytes). It's never hollow until wired: that reads as text.
- **The Check's letters** take any type: circles, the free `+` port too. A letter kept for its rows
  after its wire was removed is a free port.
- **The views' inputs** take any value and show their kind: the Hex view's a filled square (it
  shows bytes), the Text view's a hollow square (it shows text), the Tree view's the framed square.
  The Image view's is a filled square too: it takes an image file's bytes, and an `image`.
- **The List input's output** is a list of its item type, outlined.
- **An output whose type follows its input** (Replace by regex, Matches regex, Find all on bytes
  or text) has the type it gives in the sheet; with nothing wired in, its first type (bytes).

**The brightness is the wire.** A port with a wire is drawn at full strength; a free one is faded:
its colour mixed with the node's ground, 55 % of the colour (`FREE_STRENGTH`, `mixWithGround` in
`connection-dot.tsx`), for the fill, the ring and a list's outline alike. Hollow and record shapes
keep the node's ground inside. **The faded port is opaque**: nothing behind it (the node's border,
a wire passing under it) shows through. The mix is computed in JS from the theme's colours, in the mode shown (any
WebView draws it, macOS 12's too); CSS `color-mix` only when a colour isn't a plain one. Never
opacity: with it the node's border line shows through a free port on the node's edge. A dragged wire
over a free port lights it at full strength in the hover colour, as it lights any port.

- **The same on every node kind**: an op's inputs, outputs and parameters, the views' inputs, the
  Check's letters and outputs, the inputs' outputs, a Tree view's pins.
- **Where it's decided:** once, in the frame (`bm-node-frame.tsx`), from the edges:
  `wiredPortsKey(edges, node)` (`node-canvas/graph/wired-ports.ts`) gives the node's ports with a wire in or out (a
  wire with a converter chip on it is a wire at both ends; a kept Check letter has none), and the
  frame passes it to the library's `BaseNode` as `wiredPorts`, with the node's ground as
  `portGround`. No node kind has a rule of its own. Words' calculator does the same in its
  `NodeBody`.
- **The library's component** (`connection-dot.tsx`): `PortShape` draws a port's shape anywhere
  (on a node, in the picker, in the legend); `ConnectionDot` places one on a node. Nothing draws
  hollow for a state (`wired` only fades); hollow is only the text shape.

**Why the fill never shows the state:** hollow would mean two things, on a Text view's input _text_
and on a parameter _not wired_. A wired Text view would look unwired, a wired Check letter (a filled
square) like bytes, and a free bytes input wired. So the fill is only the type and the state is the
brightness, on every port.

**Hovering a port says it in words** (`features/nodes/port-hover.ts`; the sentences around the types
are the library's, `node-canvas/nodes/port-hover.ts` and `ui.ports`, shared with Words), then the
port's own tooltip of up to 160 characters. The words are worked out when the pointer reaches the port, from the
sheet then (`BaseNode`'s `portHover`, `ConnectionDot`'s `hover`):

- an input: what it gets when wired, what it takes when free, then where from: "Bytes or text in.
  Not wired.", "Text in. Wired from Change case.", "Text in. Wired from Input, through Decode
  text." (a converter chip that runs), "A record or a list in. Not wired." (a Tree view);
- an output: "Bytes out. Wired to Hex view and Check.", "A list of texts out. Not wired.",
  "Bytes or text out, as what goes in." (one that follows an input nothing's wired into),
  "An item of the list out." (Item at, First, Last on any list); past three targets "Hex view,
  Text view and 2 more";
- a parameter: "Key: bytes or text. Not wired: the value typed here is used.", "Offset: a number.
  Wired from Number: its value is used.", or, while the wire brings nothing, "Wired from File, which
  has no value.";
- a port among others on its side says its name first: "Passed: true or false out.", "a: bytes in.
  Wired from XOR."; a kept Check letter: "b: any value in. Not wired: its checks wait until
  something is wired here again.";
- the types in words (`tools.bitsmixer.ports.types`): bytes, text, a number, true or false, a
  record, any value, a list of texts; several joined with "or" ("bytes or text"). A list's items
  are the type's own words (`types.items`): "a list of true or false", not the
  chip's "a list of bools".

**The legend** (`sheets/bitsmixer-sheet/port-legend.tsx` gives the rows; the button, the panel and
the parts every tool has are the library's, [The ports' legend](../node-canvas/README.md#the-ports-legend)):
a small `?` button at the end of the
canvas's view bar, after the zoom chip, opens it. One panel on the menu's surface: each type's
shape, a list's outline, a free port against a wired one, an input's and an output's colour, and a
wire's converter chip. **The list row** says the outline goes on any shape: "A
list: its item's shape, outlined", beside bytes', text's, true or false's and a number's shapes,
each outlined, on one strip of node ground 2 px apart; each sample's hover is the ports' own words
for that list ("A list of bytes", "A list of texts", "A list of true or false", "A list of
numbers"). Every shape is `PortShape` on a tile of the node's ground (as on a node), and
the chip has the wire chip's own look (`wireChipClass`), so the legend can't drift from the canvas.
It takes the focus when it opens; Escape, a press outside it or its button close it, and Escape
gives the focus back to the button. Its texts are `tools.bitsmixer.ports.legend`.

**The picker's signatures** (bitsmixer-ports.md 5): each entry ends with its inputs' glyphs, `→`,
its outputs' glyphs, drawn by `PortShape` (`PortMarks`, `node-canvas/picker/port-marks.tsx`, shared
with Words) at the picker's size (8 px, a 1 px edge), never CSS copies
of the shapes (the copies had drifted: the List input showed `→ □`, a text, though it gives a
list). Inputs pink and outputs blue, as on a node, always at full strength (an entry has no wires:
it's a signature of types, not a state). A list gets its outline (the List input, Split's output,
Join's, Filter's and Sort's inputs, Find bytes' offsets). An op whose type follows its input shows
its first type, and its hover says both. Each glyph's hover is the port's first sentence on a node
("Bytes or text in.", "A list of bytes or a list of texts out, as what goes in.", "Passed: true or
false out."). Parameter ports aren't shown. The glyphs' ground is the panel's (a hovered entry's
while hovered), for the inside of a hollow shape and a list's gap (`opSignature`, `kindSignature`).

## Reroutes and drop-to-add

**The Reroute** is a wire's dot: a bend the wire passes through — one input, any number of wires
out — for untangling a long wire or splitting one wire to several nodes. It is the shared canvas's
junction node (`node-canvas/nodes/junction-node.tsx`, its README "Junctions and drop-to-add");
BitsMixer names it (`nodes.reroute`), draws it through `JunctionDot` on the node ground
(`features/nodes/reroute-node.tsx`), and owns its rules. The **32 px dot** gives the body a grab area between its 12 px sockets. Each socket is centred
on the ring. Press and drag the body to move the entire dot. Drag a socket to wire it. Click the
body to select it.

- **Making one.** Double-click a wire's line, or Alt-click it: a dot is made in it at that point
  (`splitEdge`; the canvas hands the gesture over as `onEdgeMake`). The picker has it too, as the
  only entry of its **Wiring** group (aliases "junction", "dot", "bend", "split wire"), and the
  drop-to-add popover below pins it first. Its search-list row carries the in-any/out-any signature.
- **Socket knobs.** Hover over the dot or select it to reveal a small knob outside each socket.
  Drag a knob around the dot to move its socket and wire. A faint ring shows the eight 45° snap
  positions while you drag. Hold **Shift** for 15° steps. A knob stops when its socket reaches
  45° from the other one.
- **Right-click menu.** _Turn a quarter_ rotates both sockets 90° clockwise. **Alt+R** does the
  same for the selected reroutes. _Reset directions_ returns the input to the left and the output
  to the right. _Delete reroute_ dissolves the dot and carries its incoming wire through to each
  destination. A dot with an empty input has no source to carry through.
- **Connecting either way.** Drag an output to an input or drag an empty input to an output.
  Both gestures evaluate the same type rules and make the wire from output to input.
  The wire meets each reroute socket along its radial direction.

- **What it carries** (`stores/ports.ts`): its output is the type of the wire on its input — a
  reroute with nothing on it says _any value_; while its input has something it takes any wire (a
  reroute is typeless on purpose), and it feeds a view or an op exactly as its source does; with
  nothing on its input, what it feeds waits, as for an unplugged input.
- **The engine never sees it.** A wire that reaches a reroute's input leaves from its output, so
  `engine/graph-glue.ts`'s `engineEndOf` walks every wire back through the reroutes it passed and
  the graph carries one wire from the real source to the real receiver — including through chains of
  reroutes and in and out of converters and monitors. A wire's converter chip belongs to the
  segment its receiver ends on and comes along with the resolved wire. A reroute is never a graph
  node, so the diff never sends the engine one.

Jest: `stores/reroute.test.ts` (the dot's port rules, `splitEdge` in and out of converters,
dissolve, rotate, sides), `engine/graph-glue-reroute.test.ts` (a reroute is never in the engine's
graph; its source, its fan-out and its converter come out right), and the canvas's own suites
below in the node-canvas README.

**Drop-to-add: letting go of a wire on empty canvas.** A _new_ connection drag released on empty
canvas — clear of every port and node, after a real move — opens the tool's popover at the point
instead of ending the wire (the canvas's `onDropOnEmpty` and `DropAddPopover`; node-canvas README
"Junctions and drop-to-add" for the frame, and `canvas/drop-to-add.ts` for the one rule). Two
drags are new wires and get here:

- **from an output**: the popover lists what could take what the wire carries. The line under the
  search says it ("The wire carries bytes"); each row is the node's title with the quiet word for
  the input the wire would land in ("into Key") right after it, at the row's left, and the node's
  picker signature at the row's right, in a glyph column of its own, packed to its end, so the
  marks end flush down the list (the pinned Reroute's mark shares the column).
- **from an input with nothing on it**: the input drags too, drawing the wire backwards from
  itself; the popover lists what could feed that port ("The port wants a number", rows say
  "from Output"), and the choice's output is wired into it.

A **picked-up standing wire** let go on empty canvas is not a new wire and never opens the popover:
it disconnects, exactly as it did before the popover existed — the canvas routes
that release to the ordinary connection drop (`to: null` with the `pickedUp` port) and the tool's
existing rule ends the wire.

BitsMixer's candidates (`features/sheets/bitsmixer-sheet/drop-add.tsx`) are the picker's own
entries, every one it lists, with each entry's ports taken from the node it would make
(`newNodeOf`, the sheet store's, which `addNode` adds) through the sheet's own `portsOf`: no table
of their own, so a new kind, and a chain's entry with its interface's ports, needs nothing more. A
Chain input or output (inside a definition) fits any value type a wire carries, as its first wire
gives it its type. They're filtered and ordered by the port rules the sheet actually uses
(`inputTakes`, `howTaken`): an input that takes what's carried **as it is** first, then one that takes it **per
item** (a list's items into a lifted port), then the ones that only stretch to it — a converter
chip or an `any` port. A bytes input takes a text wire (its bytes) as an exact match, as always;
a text input takes a bytes wire only behind its _Decode text_ chip, and lands lowest for it. An
op whose list output follows its input (a bare spec `list`) is offered to list ports in the input
direction last, for whole lists. The **Reroute leads the list**, pinned. The search finds by title
or alias; Enter takes the first row, or the best match once something is typed (a title typed in full first; nothing when there is none); Escape or a click outside leaves nothing.
An entry that takes the value as it is and has what is typed as an alias comes before a title that needs a
converter: "rotate" on a picture gives Turn, then Rotate bits. Among those that take the wire equally well, in the
list and inside a node, a port with the dragged one's name leads, in an op of the same category: a wire from Decode
image's _Orientation_ offers Turn first, and one pulled back from Turn's lands on _Orientation_, not on _Frames_. In
another category the same name is another thing, such as the private key of another algorithm.

**The chosen node lands on the point**: it is added near the drop and, the moment it is measured,
moved so its chosen socket sits exactly on the drop point (`engine.placeNodeWithPortAt`). The rules
here are the canvas's, the same in Words (`canvas/drop-place.ts`); `place-new.ts` is the sheet's part.
The dragged end keeps its socket. The new end follows the release direction from that socket,
in world coordinates:

- From an output's side socket, use the new input's top twin when the release is below the dragged
  socket and goes at least three times as far down as right, or to the left. Otherwise use the left
  socket. From its bottom twin, the top one already when it goes at most as far right as down.
- From an empty input's side socket, use the new output's bottom twin when the release is above the
  dragged socket and goes at least three times as far up as left, or to the right. Otherwise use the
  right socket. From its top twin, the bottom one already when it goes at most as far left as up.
- If the landing port has only a side socket, as on a Tree record node or a Reroute, use it.

Undo removes the node and wire in one step. If the connection fails, the candidate node is removed.

**From a right-click on the empty canvas** (`onEmptyCanvas`, the canvas's: its ground, between the wires; not a node, a wire, its
chip, a port, the view bar or a notice), Quick add opens at the pointer with no wire: every entry the
picker lists here, in the picker's own order with no search (`pickerOrder`: its groups, inputs,
wiring, monitors, then the categories, each in its order; `everyCandidate`), the same search. Inside
a definition that includes _Chain input_ and _Chain output_ among the inputs (and leaves File out,
as the picker does). The chosen entry is added where the right-click was, as a picker entry
dropped there is placed (its top left `Math.min(40, width / 2)` px left and 12 px up of the
point). Escape or a click outside closes it. While nothing is typed
_Paste_ is its first row, with its keys at the right and a line under it ([Files dropped and
pasted](#files-dropped-and-pasted)); a search finds it as an entry. Inside a built-in chain
the right-click opens nothing: the add is refused, the bar's line flashing. A right-click on a node,
a wire or a port keeps what it does.

Jest: `features/sheets/bitsmixer-sheet/drop-add.test.tsx` (the candidate rules in both directions,
the chip-only offers lowest, the pinned Reroute, the bare-list rule, Chain input and output inside a
definition, every picker entry reaching Quick add for a wire that fits it, and every entry, in the
picker's grouped order, offered from a right-click on a sheet and inside a definition).
`apply-drop-add.test.ts` covers the socket choice in both directions, the side fallback, and the
placement and wire for each choice.

## Twin sockets

Every port has a second socket, its **twin**: an input's on the node's **top edge**, an output's
(a Tree view's pins included) on its **bottom edge**. A wire chooses its socket at each end, so a
vertical stack (File above NOT) wires straight down while the same sheet keeps its left-to-right
chains, and no node changes its layout. A sheet-wide orientation was rejected: it would lock a
document to one direction.

- **Where they sit.** Each edge's twins follow the order of their rows from top to bottom.
  Input twins spread across the top edge on either side of the title, with the earlier rows on
  the left. A lone input twin sits left of the title. Output twins spread evenly across the
  bottom, with a lone output twin centered. A twin faces outwards and has the same shape,
  glyph, list outline and size as its side socket. The node's height and layout stay the same.
- **When they show.**
  - a twin with a wire: always, at full strength;
  - the hovered node's twins: faintly, so a wire can be started from one (the twin under the
    pointer fully);
  - while a wire is dragged: the twins of the node under or near the pointer (48 px) on the side
    the wire can land on, with the same hover, active and refused marks as the side sockets;
  - otherwise hidden: an unwired, unhovered node looks as before.
    The reroute has no twins (it steers its own sockets), nor does an older BinEye's opaque node.
- **Which port a twin belongs to.** Pointing at either socket lights the other socket and the
  whole row, including the editor for a parameter such as Query. The twin's tooltip is its port's.
- **A socket's strength** follows its own wires: a port wired only through its twin draws its side
  socket faded, and the other way round.
- **One input, one wire.** An input still takes one wire, on its side socket or on its twin. A wire
  dropped on either replaces the one on the other, as a second wire into an input always did. An
  output feeds any number of wires from either socket.
- **The gestures.** A wire uses the socket it was drawn from and the one it was dropped on: there is
  no automatic choice, and moving a node never changes a socket.
  - Draw from a twin as from a side socket; drop on a twin as on a side socket.
  - Pick a wire up from either socket of its input; let go on empty canvas to disconnect it.
  - Drop a picked-up wire on the other socket of the same input to move it there: the same wire,
    its converter and its parameters kept. A click on either socket of a wired input changes
    nothing.
  - Drop-to-add keeps the dragged socket and picks the new node's socket from the drop direction,
    as described above.
  - A wire made through a reroute (`splitEdge`), a reroute dissolved, and a node put in a wire
    (Parse JSON, Text to number, _Turn into a node_) keep each end's socket.
- **The curve.** One cubic, as for every wire. **For a twin's end only**, the handle's length is
  measured along the twin's axis: `min(|dy| × 0.5, 100)`, the vertical distance with the horizontal
  rule's proportion and cap. Every other end (a side port, a reroute's socket) keeps
  `min(|dx| × 0.5, 100)` and its exact path.
- **The document:** the wires that use a twin are named in the sheet's `twinSockets`
  ([DOCUMENT.md](DOCUMENT.md)); an older BinEye draws them on the side sockets and keeps the field.

Jest: `stores/twin-sockets.test.ts` (sockets through a move, a reroute made and dissolved, the
document field), `stores/wired-ports.test.ts` (each socket its own wires), and the canvas's
`geometry/twin-curve.test.ts` and `src-shared/typescript/domain/edge-sockets.test.ts`.

## The monitor sidebar

A collapsible panel after the canvas, in the picker's row, that shows one monitor at reading size
beside the sheet. The page has it on every host (the desktop app, the web app and the PWA, VS
Code's custom editor). The panel, its tabs, their keys and menu, the lock, the pins and *Reveal* are
the node canvas's: [The monitor sidebar](../node-canvas/README.md#the-monitor-sidebar). What is
BitsMixer's:

- **The settings:** `sidebar` in `bm-settings.ts`. The toolbar's toggle: "The panels' toggles".
- **Narrow windows.** The panel's minimum is 280 px (its body's content takes that less the
  panel's 1 px border, so the body never scrolls sideways at the minimum): the narrowest view that
  has to fit, Hex, draws 4 bytes a row there when 8 and their text don't fit (about 230 px with
  8-digit offsets), and every bar's actions fit in it (Text's, the widest: its encoding, four icons
  and Save, about 240 px). The canvas keeps 240 px: the panels' toggles, the view controls' "⋯",
  the zoom and the legend, and room to see and drag a node. In a 800 px window with the ops panel
  open both are at their minimum.
- **The monitors:** every kind but Save to file, which the sidebar never shows. A tab has the
  header's status icon (the same `NodeStatus`, live, with its popover) when the monitor has one.
- **An Input and a List** have a tab only while they are edited there: "Editing in the sidebar".
- **The menu's own item:** on the web, in the PWA and on the desktop, **Open in a window** ("The
  sidebar's window"). *Show in sidebar* and the window's items ask for a tab by name, so a locked
  place shows it.
- **A Report tab's mode** (Edit, Split, Preview) is the tab's own. A pinned tab's is kept on
  this device with its pin (the per-device map, DOCUMENT.md), never in the document, so it comes
  back when the document opens again or the app restarts; unpinning removes it. A temporary
  tab's, and any tab's in an Untitled document or a chain's definition, is the session's, as
  the pins there are.
- **With no tab** the window's words name BitsMixer, since it stays open beside Words.
- **What's kept.** The pinned tabs of each sheet are this device's, in the per-device map
  ([DOCUMENT.md](DOCUMENT.md), "The per-device map"). Each sheet has its own. Save As copies them to the new file. The
  active and temporary tabs are the session's; so are an Untitled document's pins until its first
  save writes them, and the tabs on a chain definition's level. Each load of a document starts
  its session afresh (a copy with the same document id too): the tabs stand still while it opens,
  then read its pins against its own sheets. A change of identity is settled when the document is
  no longer busy: a save's takes the session's pins to the new file, an open's leaves them to the
  load. In VS Code a Save As's file opens in a new editor, so the save itself carries the pins
  ([VSCODE.md](VSCODE.md)).

### The sidebar's window

The sidebar can also be in a window of its own, for a second screen, on every host but VS Code. Its
rules are the node canvas's, the same for every tool:
[The sidebar's window](../node-canvas/README.md#the-sidebars-window). What is BitsMixer's:

- **Its title** is "‹document name› · BitsMixer sidebar". The browser's name of it is `bineye-sidebar`,
  and its address has no tool in it.
- **What opens it.** The canvas toolbar's button (`SidebarControls`), every monitor's header menu but
  Save to file's, and a tab's menu.
- **Its own tabs** are `windowTabs`; its Reports' modes are its own too. Its pins are kept beside the
  panel's on this device, under their own key ([DOCUMENT.md](DOCUMENT.md), "The per-device map"). Both
  places follow the sheet, the chain level and the document shown.
- **Its panes** ([Panes](../node-canvas/README.md#panes)): the pane of each pinned tab is in the settings
  (`stores/pane-places.ts`), not in that map.
- ***Show in sidebar*** goes where a selection goes, and with both places locked to the window while
  it's open. The panel opens for it when the window doesn't show it. The window isn't brought to the
  front for it.
- **Undo's keys** are there while the window is open (`installWindowHistory`,
  `document/history-controls.ts`).
- **Saves.** A save asked in the window opens the window's own picker: a browser allows one only
  after a click in the same window. Its notice (progress, "Ready to save", a failure) shows in the
  window, along its bottom, and one asked in the page shows there (`save/save-notice-store.ts`, a
  notice per window). A window that closes hands its saves to the page's notice, and they go on. On
  the desktop a save's dialog is the host's, over the window that asked.
- **Its place** in a browser is `sidebar.windowPlace` in `bm-settings.ts`.

Jest: `sidebar/sidebar-window.test.tsx` (the button and the menu, its tabs, pins and modes, following,
reloads and closing, its place, the lock, *Reveal* and undo with the tool hidden, its saves' notice),
`sidebar/sidebar.model.test.ts` (the rules of the locks and the window's panes, against a plain model over
seeded runs of events), `sidebar/sidebar-window-desktop.test.tsx` (the desktop's: not placed by the page,
opened again at a start), `sidebar/sidebar-window-vscode.test.tsx` (VS Code hasn't it),
`links/save-bindings.test.ts` (the pins' key and its entries' forms).

### Show in sidebar

An output's menu (a right-click or Shift+F10 on its port's side socket, its twin socket or its
result strip): **Show in sidebar** shows the value in its view (Text for text and scalars, Tree for
records and lists, Hex for bytes); **Show in sidebar as…** lists the other views whose input takes
it (Image and Entropy for bytes). Save to file and the Check monitor are never offered.

- It uses the exact output: a secondary output (Query's Values, QR's Text) is its own.
- It reuses the first monitor of that view already wired to that output (either socket), in the
  sheet's wire order, with no chooser. Otherwise it adds one beside the source, its input on a point
  80 px past the output (under the node for a twin socket), placed by drop-to-add's rule
  (`place-new.ts`), wired from the same socket. The add and the wire are one undoable edit; a wire
  the sheet refuses leaves no node. A built-in chain's definition refuses it as any add.
- It works before the value is ready: the view shows its waiting state. It shows the value
  where a selection goes ("The sidebar's window"), the panel opened when the window doesn't show it.

### Editing in the sidebar

An Input's and a List's header menu has **Edit in sidebar**, and **Edit in window** where there is a window
(not in VS Code). It opens a tab with the node's own field at the size of the pane (`sidebar/input-tab.tsx`,
over the same `InputField` and `ListLinesField`): everything the node's bar has, _Load file…_, a drop and
_Clear_ too. A Number, a File and a node of a built-in chain haven't the items, and a selection never
opens an editor. What such a tab is, for every tool: "An editor's tab" in
[The monitor sidebar](../node-canvas/README.md#the-monitor-sidebar).

- **One editor at a time.** While the tab's editor is drawn (`useEditorHere`, `input-editor/editor-place.ts`),
  the node's field is read-only: it shows the value as it's typed, with a note, _Editing in sidebar_ or
  _Editing in window_, and **Edit here**, which closes the tab and gives the node the caret. Behind another tab, in
  a closed panel or on another sheet nothing is drawn, so the node takes typing again. An item chosen
  while the other place has the tab moves it.
- **The caret** comes along to the place that opens, in view; a field that had none starts at its end.
- **_Edit here_** brings the bar's buttons back under the pointer, so they are covered until it moves
  or half a second is over (`useEditHere`): the second press of a double click reaches none of them. A finger's
  tap has no cover.
- **A long text** (past 64 K characters) follows in the node once the typing pauses for a second, as the
  browser lays it out whole for each change.
- **What was typed** is committed before the editor goes anywhere (`flushInputs`, and each field's own as it's
  taken away): another tab, another sheet, a closed window, a save or a quit in the middle of a word.
- **Undo** is the sheet's, one list of steps wherever the text was typed. The steps of the own undo of a Text
  field or a List's stay in the field that made them, so they end with it. In the read-only field undo's
  keys are the sheet's.
- **What both places share** is what the source keeps: the value, Hex or Text, the encoding, what Enter types.
  A List's _Items_ stay in the node, where they can be changed meanwhile.
- **A drop** of several files on the tab loads the first and makes File nodes of the others, as on the node.
  A file dropped on an Input that is edited elsewhere loads into it too.
- **The session's only.** The tab isn't kept with the pins. A deleted node takes it, and undo brings back the node
  without it.

Jest: `sidebar/edit-input.model.test.tsx` (typing in each place, the tabs, other sheets, undo, deletes and an
agent's edits, against a plain model over seeded runs), `sidebar/edit-input.test.tsx` (the menus, the
read-only node, drops), `lists/use-list-lines.test.tsx`.

### One monitor in two places

A monitor in a tab is the same node as on the canvas, drawn twice. Each kind's body and bar are one
component (`HexMonitorView`, `TextMonitorView`, `TreeMonitorView`, `ImageMonitorView`,
`EntropyMonitorView`, `CheckMonitorView`). The node keeps its frame, ports, twin sockets, corner
resize and drop target. The tab gets the panel's size. Hex, Text, Tree, Entropy and Image also
accept `place: 'slot'`, the Report's receiving node and port, and settings with a write callback.
Their node and sidebar views use the monitor's input and sheet actions by default.

| What                                                                                                                                                    | Where it lives                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings that change what's shown, copied, saved or output (encoding, view options, the stepper's item, pins, a Report's text, syntax and slot options) | The node: both places edit it through the same graph edits, undoable                                                                                                                                                                                                 |
| A Report's mode (Edit, Split, Preview): how this place looks at it, as scroll is, changing nothing the Report outputs                                   | The place: the canvas keeps the node's saved `mode`; a sidebar tab its own (`sidebar-store.ts`), starting from the node's when the tab is first drawn and kept while the tab stays open; a pinned tab's is stored with its pin on this device, never in the document |
| A Tree's folds, white space and comments shown                                                                                                          | Shared live by the monitor's views (`tree/tree-folds.ts`), the session's only. A selection a fold in the other view hides moves to the row that hides it                                                                                                             |
| Scroll, Hex jump offset, selection, hover, menus, focus                                                                                                 | Each view. A tab's reading position comes back while the tab stays open and the value is the same; a Report's whatever its values are                                                                                                                                |
| A menu's hidden requests (a pin's query, a path check)                                                                                                  | Owned per view (`pin-drafts.ts`, `queryOwners`): one view closing its menu doesn't drop the other's                                                                                                                                                                  |
| The Text view's Auto encoding                                                                                                                           | One detection per monitor, kept while either view shows it                                                                                                                                                                                                           |

**Large values.** Only the active tab mounts a view. Both places read through
`engine/shared-reads.ts`: a window already asked for the same value is joined (one engine request,
cancelled when every view has cancelled), and the last 64 windows of finished values (at most 8 MiB)
are kept for the other view; an Image's decode is one per monitor. A joined window runs at the
highest priority any view asked, pinned when any view pins it: the engine has no way to raise a
request already sent, so a stronger joiner sends it again and lets the first go, and every view
gets the first answer. The Text view's line index reads its counts the same way (each chunk of
counts asked once; the engine keeps the index op's output in its cache like any value, and makes
it again if it was evicted); an answer short of the counts the value will have (the index not
counted that far yet) isn't kept, so its retries reach the engine. A Tree row menu's query counts
are kept by expression, not by the probe's id: when the merged list of both views' queries shifts,
a probe id that now runs another expression shows it running, never the other one's count, and is
asked only once the engine's hidden op runs that expression (`runtime.engineParam`). A refused edit
of the op shows its refusal instead; for an op the engine doesn't have, the hold ends when the
graph's sync next has nothing more to send (`settled`, also after a change that came to nothing).
That settle is the change's own: the query list's change reaches the sync (the runtime's store
subscription) before the hook holds, and the sync says it settled only for a batch of the latest
graph wanted. The counts are asked once per settled batch (`settled`, not the sync's generation
published just before it). A wider panel shows more within each view's existing limits.

Jest: `sidebar/sidebar-store.model.test.ts` (the tabs against a model, invariants after every
event), `sidebar/show-in-sidebar.test.ts`, `tree/tree-folds.test.ts`, `engine/shared-reads.test.ts`,
`ui/side-panel/side-panel.test.tsx` (both components, and that neither imports a tool).

### Drawn in another window

The sidebar's body can be drawn into a second, same-origin window. The app stays one: its stores,
contexts and engine are the page's, and only the elements are in the other window. The window is
opened by its owner ("The sidebar's window").

- **The owner window.** `ui/owner-window/`: `useOwnerWindow()` gives the window a piece of UI is
  drawn in (set at the portal's root, the global `window` outside any), `ownerWindowOf(el)` the
  same from an element. Everything the sidebar reaches (the panel, the tab strip, menus, popovers,
  hover hints, `FlexyScrollbar`, the edit popper, the views with their bars, steppers, editors and
  previews, the node status popover) listens, measures, observes, focuses and mounts its Poppers
  in that window. Elements of another window are its own classes' instances, so `instanceof
  HTMLElement` is false for them: `isNode`, `isElement` and `isHTMLElement` answer for any window.
  Code that serves every window at once (which input came last, for the menus' keys mode; undo's keys
  and the typing that makes its steps) runs for each open window (`everyWindow`). A window is listed
  until the last portal that draws into it goes. A copy writes through the clipboard of the window that has the
  focus (`focusedWindow()`), since a document without the focus is refused.
- **The rule.** An ESLint rule (`eslint.config.mjs`, over the files the sidebar reaches, tests
  aside) refuses the global window there: `window.`/`document.addEventListener`,
  `document.activeElement`, `document.body`, the global `getComputedStyle` and `matchMedia`, the
  global observers, and `instanceof` against the DOM's classes. A use that is meant (a canvas's
  frame, which is the main page's) goes behind `eslint-disable-next-line` with its reason. Timers
  stay global; so do canvases made only to measure or encode.
- **`WindowPortal`** (`ui/window-portal/`): draws its children into the window through a portal,
  below the owner-window context, with the window's title. The window closing (its `pagehide` or
  `beforeunload`, or `closed` found by a poll) is reported once, and the owner unmounts the portal;
  unmounting leaves the window open.
  - **The page's styles** are copied into the window's head in the page's order (`copy-styles.ts`) and
    kept in step: a sheet added, changed, taken away, switched off (`disabled`) or given another
    `media`, and the root element's attributes (the colour scheme) and the body's classes. A production
    build's style library adds its rules through the CSS object model, where no element changes: the
    copy gets the added rules alone, at once (the library's cache says when it adds one), and is made
    again only when rules went or moved. The children are drawn once the copied links have loaded, or
    after 2 seconds.
  - **The children's styles** are made in the window, by an emotion cache of its own. It inserts right
    after the copies of the page cache's elements, so what comes after the library's styles in the page
    (a CSS module) comes after them in the window too, and two rules of equal weight win the same way in
    both.
  - **UI the page's tree draws into the window** (the app's one edit popper) is wrapped in
    `WindowStyles`, which gives it that window's cache. A copied rule isn't enough: a browser reads a
    rule back without a shorthand set from a variable and partly overridden.
  - **Events.** React's events from the window stop at the portal's root, so the page's tree (the
    sheet's keys, the canvas) never sees them; only React's walk stops, and the event goes on in the
    window's own document. A **capture** handler (`onClickCapture`) above the portal can't be kept out:
    React runs it on the way down. None may be there, and a development build says so in the console
    when one is (`captureHandlersAbove`).

Jest: `ui/owner-window/owner-window.test.tsx`, `ui/window-portal/window-portal.test.tsx` (the copies
and their rules, the order, `media` and `disabled`, the window's own styles, events and capture
handlers, close), `ui/owner-window/owner-window-lint.test.ts` (the rule fails on the old code),
`document/history-controls.test.tsx` and `bitsmixer-sheet/sheet-keys.test.ts` (another window's
elements and keys).

## The node kinds

Every node is drawn in the frame `features/nodes/bm-node-frame.tsx`: the library's `NodeShell`,
`NodeHeader` and `BaseNode`, the header in the node's colour, the status icon right of the title
and the progress bar along the header's bottom edge. The colours are the theme's
`tools.bitsmixer` section: a colour per op category (`categories.*`), the sources' and the
monitors', the canvas, the nodes' background and lines, the hex view's tones.

### Names

A node's **name** is the document's optional `name` (DOCUMENT.md, "Names"). The inputs (File, Input,
Number, List), every view and Save to file can have one; an op's, a chain's and a reroute's can't
(`isNameable`, `projection/node-names.ts`; a Chain input or output has its own, below). It replaces
the title wherever the node is named: the header, the sidebar and its window, the Check's and the
Diff's inputs, the Report's slot list, a port's hover and undo's words (`nodeTitle`,
`features/nodes/node-look.ts`). A view's is also the first name suggested for its saved data ("Saving a
monitor's data").

- **Renamed in place** (`features/node-canvas/nodes/name-editor.ts`, both tools'): a double-click on
  the title, _Rename…_ in the node's menu, or F2 with the node selected. It opens the edit popper
  the sheet tabs use, with the name, or empty with the kind's title as its placeholder. An empty
  name removes it. The title still drags the node, and a name is one undo step. A press elsewhere
  takes the name as Enter does, and Escape drops it. Both keys are the input method's while it composes a word. A double-click or a right-click in a popover of the
  header is the popover's: its text has the browser's own menu.
- **In a chain nobody can change** (a built-in one), the menu has no _Rename…_, and F2 and the
  double-click open nothing: the bar's line flashes, as for every refused edit.
- **The rules** (`src-shared/typescript/utils/names.ts`): trimmed, NFC, 1 to 64 characters, no
  control characters or line breaks, and no other node's of the sheet. A name that breaks one is
  refused in words and the editor stays open. Only a changed name is checked: a document's own
  duplicates and broken names open, show and save as they are. Where the app gives names it adds a
  number (`numberedName`: "Key", "Key 2"). A new Chain input or output is numbered as its port is
  ("Input 3"), or with the first number free on its side when another port was given that name.
- **The kind stays visible:** a view's header keeps its icon, and a named input's header gets its
  kind's (the hover says the kind in words).
- **A File node without a name** shows its file's name as the title, and its editor opens empty with
  the file's name as the placeholder. Named, the file's name is in its body only.
- **A long name** is cut in the title and whole on hover; it never widens the node.
- **Copy ID**, in every node's menu and a reroute's, copies the node's address, `sheet-1/n3`; in an
  opened chain the chain's id stands for the sheet's. The button that opened the menu becomes a
  check.

### The op node

One kind for every op, drawn from its spec (`bitsmixer-nodes.md` 2.2 and 4.1); nothing in it is
op-specific. Top to bottom:

- **The input rows**: each input's label, its type and the size of what is wired in; its port at
  the node's left edge, anchored to the row, its type's shape, faded until wired ("Ports", above).
  **A `text` wire into a `bytes` port** (an input or a wired parameter) is taken
  as the text's UTF-8 bytes: `canConnect` allows it (`inputTakes`, with `op-spec.ts`'s
  `portTakes`), and so does the engine's graph check (ENGINE.md). The wire carries an _Encode text_
  chip, UTF-8 by default, and **`bytes` into a `text` port** is taken with a _Decode text_ chip
  ("The converter on a wire", below). An input whose spec `accepts` another type takes it as it is
  too.
- **The parameter rows**, in the spec's order: the label left, with the parameter's tooltip as its
  hover text (`HoverHint`), the control right. The `advanced` ones fold under _More options_, which
  names the changed ones that are folded away (a wired one's row stays: "A port follows its row",
  below); `visibleWhen` hides a row: shown while another parameter has a value (`equals`), or one of
  several (`in`: `paramShown` in `op-spec.ts`; the engine drops a hidden one from the
  cache key the same way). A parameter with a `port` has its type's port at the row's left edge,
  faded until wired ("Ports", above); wired, the control shows the wired value, disabled (a bytes
  parameter shows the source's first bytes and its size).
  - **By the port's type, whatever the control** (`ParamRow`): a `bytes` port's
    row shows the bytes; a `number` port's the number (`WiredNumber`: "7" and its kind), a
    stepper's and a text field's too (Range's _From_, _Step_ and _To_, Within's _Tolerance_,
    Caesar's _Shift_); a `text` port's the text in the parameter's own field, disabled
    (`WiredText`: Extract file's _Entry_ from a pinned `name`), cut at the head's 132 bytes with an
    ellipsis. A list wired in shows its summary ("list · 6 texts"; the node runs per item), and a
    pin with no value its state. Before, a text field and a stepper kept showing their own value
    (Extract file's _Entry_ "empty" while it extracted the pinned name). Query's _Expression_ has
    its own field (`QueryField`), which already showed the wired text.
  - **A record dropped on a parameter that has words for it** (its texts' `fromRecord`) is refused
    with them added: Extract file's _Entry_, "This takes text; this wire carries a record. Pin the
    entry's name instead: in the Tree view, a pin on the entry's name row, not on the whole entry".
- **A port follows its row** (`param-rows.ts`, shared):
  - **Level with its label:** a parameter's port is anchored to the row's label
    (`data-bm-param-label`, the ref `ParamRow` forwards; Query's _Expression_ label through
    `QueryField`'s `labelRef`), not to the whole row, so it sits on the label's line whatever the
    control beside it. A number field (its BASE and SIGNED chips under it), a bytes field and a
    text field are taller than the label; their ports were drawn 4 to 12 px under it (26 ports on
    17 ops). The tall row's label is pushed down by a margin, not a padding, so its box is its line.
  - **A hidden row hides its port:** only the shown rows' ports are drawn (`rowsShown`). Before, a
    port whose row `visibleWhen` hid had no anchor and fell back to the node's middle, between two
    rows (Slice list's _Up to_ with _To the end_ checked).
  - **A wired parameter's row is never hidden:** while its port has a wire, the row shows whatever
    hides it, and the setting that would hide it is locked (`hidingLocks`): its control is
    disabled, its hover "Up to is wired; remove the wire first". So a wire never disappears or is
    ignored silently. A sheet saved that way (written by hand, say) loads with the row shown and the
    setting showing its saved value, locked; nothing is removed. (The engine follows the saved
    setting there, so the wire is ignored until it's removed or the setting changed back.) The ops:
    Slice list (_Up to_ by _To the end_), Slice bytes (_Length_ by _To the end_), Number to text
    (_Places_ by _Decimals_), Bit test (_Bit_ by _Operation_). The whole control is locked, a
    segmented one too.
  - **An option folded under _More options_ has no port** (AES encrypt's _Tag length_, ChaCha20's
    _Counter_, RC4's _Drop_, Split's _Most items_), on the side or on the top edge. While its port
    has a wire, its row stays under _More options_ with the port on it and the others folded; its
    wire removed, it folds away again. `paramRows` is the one rule: the node draws by it, and the
    sizes and port places estimated for a node not drawn yet (`opRows`, `portHeight`) follow it, so
    they need the sheet's wires. A document change that shows or folds such a row drops the size
    the window measured for the node (`document-edits.ts`).
  - `portsOf` (the model's ports, which typing and the wires' checks use) still lists every
    parameter's port, so a saved wire on a hidden row stays valid.
- **What's wired in**: the input rows' sizes and a wired parameter's value are
  read from the wire's source result, `wiredSource` in `stores/ports.ts`
  (`features/nodes/use-wired-source.ts`): a Tree view's pin is its hidden op's result
  (`<tree>~pin~<pin>`), any other node its own. They had read the source node's id, so a Key wired
  from a pin showed `empty` and a red `0 B`, and an input wired from one showed no size. A wired
  `text` shows its UTF-8 bytes (what goes in) and their size, in hex. A pin with no value shows its
  state instead ("the pin finds nothing"), never a stale value.
- **The result strip** (`features/nodes/result-strip.tsx`), the output's port anchored to the
  middle of its right edge. It has 10 px above and below its text (42 px at least),
  so the port stands 22 px above the node's bottom edge, clear of the corner and of a resizable
  node's handle (an op's, a File's and an Input's output alike).
  An op output's row says its output's name and what it gives on hover, as an input's row shows its
  name ("Text" and its port's tooltip; `outputHint`), from the row's own area only: over a part
  with its own hint (a record's size chip, marked `data-bm-own-hint`) or a title (an error's text,
  a record's facts) that part's says it alone. An output whose value's start says nothing in
  a row declares a summary in its op.json (`previewSummary`): the row shows words in the
  preview's place, in the muted style, the value's size chip as before. `textArt` is a picture
  drawn in characters, "Text art · 37 × 19" (the widest line's characters by the lines, read from
  the value, up to 1 MiB; `text-art.ts`): Generate QR's Text, whose first line is the quiet zone's
  full blocks. Its Image output keeps its hex.
- **Output names.** A node drawing two or more outputs starts each output's row with its name
  (`.stripName`, quiet upright text before the size chip, then any note), so they're told apart
  without a hover and in a picture of the sheet. A node drawing one output says only its value
  (AES encrypt names its two for GCM, neither otherwise). An op's name is its port's `label` in
  texts.en.json, or `short` where the label is longer than 12 characters (`OUTPUT_NAME_MAX`;
  `output-names.test.tsx` checks every op). A chain instance of several outputs uses the chain's
  own names, cut at the strip's room and whole on hover. Query's Count and a parser's Comments
  rows start the same way. The Check and Diff views name their outputs in their own rows.
- **The bottom edge, every node** (the rule above made general): a node's last
  row keeps its port at least 22 px above the bottom edge, whatever that row is: a result strip,
  a parser's _Comments_ row (`.outputRow:last-child` takes the strip's 42 px; it was 15 px), the
  Check monitor's outputs (a strip: 10 px above _passed_ and below _failures_; _failures_ was
  17 px, 8 px at the minimum size, inside the handle), a Tree view's last pin (the Pins section 7
  px under it; it was 21 px). Checked on the File, Input, an op, Parse JSON, Query, the Hex, Text,
  Tree and Check views, at their minimum size and larger, at 100 % and 200 %: no port meets the
  handle (`s-fix1.mjs`, `portsOf`).

A node's width comes from its parameter rows (and its minimum, 300 px): the strip and the input
rows take the node's width without setting it (`width: 0; min-width: 100%`, the header's rule), so
a node never changes width while the engine works and their texts change.

The controls, by the spec's `control` (4.2):

| Control     | For                                              | Component                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `choice`    | `enum`                                           | Joy `Select` in the borderless style (`ui/controls/borderless-select/`), the value's text from `texts.en.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `segmented` | `enum` of 2 to 4 short options                   | `Segmented` (`ui/controls/segmented/`, new): one outline in the amount stepper's look, a radio group. A segment shows the value's text before its parenthesis; the whole text is its hover                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `channels`  | `enum` of the channel sets                       | `ChannelSwitches` (`ui/controls/channel-switches/`): R, G, B and A in the segmented control's look, each a switch. A click switches one, a double click or Enter leaves only that one or brings all back; the arrow keys move and Space switches. A click changes the picture at once; the second one of a double click takes the place of the first one's change, in the same step of undo (`againHistoryStep`), and further clicks of that quick series change nothing, nor do those of a series that began on something else                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `toggle`    | `bool`                                           | Joy `Checkbox`, as the calculator's option rows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `stepper`   | small `int`: a pick or count in a small range    | `AmountStepper` (`ui/controls/amount-stepper/`) with the range beside it; a pick among what the op found ends its range at the count (PEM decode's _Block_: "1 .. N"), and a frame of a picture shows it after the number, "‹ 7 / 48 ›". − is disabled at the bottom and + at the top, and the stepper never writes the amount it shows. The number is typeable (`typeable`): a click selects it, Enter or leaving writes it, Escape gives it up, the arrows step; an amount outside the range, typed or stored, isn't written and shows red with the number field's words ("3 is outside 1 to 2: the node keeps 2", or "-3 is too small, 0 or more" where the other end is only the largest number: `range-words.ts`); focused again, a refused amount stays to be corrected, until the amount or its range changes. A key that can't be part of a number leaves the text and its selection. With nothing typed, or a text equal to the amount, the field shows the amount as it changes and Ctrl+Z is the sheet's. The Words calculator's stepper isn't typeable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `bytes`     | `bytes`                                          | `BytesField` (`ui/controls/bytes-field/`, new): the value as hex in 4-byte groups (or text) in the compact number's look, HEX and TEXT on the edge (the chosen one lit) and a length chip, red when the spec's `len` constraint fails. It's edited in place (`EdgeField`, below), in its form; hex that isn't whole bytes is red as it's typed and isn't sent                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `text`      | `text` (a separator, a custom alphabet)          | `TextField` (`ui/controls/text-field/`): the value in the edge, line breaks and tabs drawn as ⏎ and →, with a LINES chip and its length on the edge. One line stands at the right; a value that takes more is read from the left and breaks at its spaces (a longer word, and a value without spaces, anywhere), at rest and while it's edited, so a click moves nothing. It's edited in place (`EdgeField`, below): on one line, where Enter confirms; LINES, a value with a line break or a pasted one edits it in several lines in the same frame (4 rows, growing to 10, then it scrolls), where Enter breaks a line and Ctrl+Enter (Cmd+Enter) confirms. A parameter with `lines: false` in its op.json (a name, a number, a path: Format XML's _Root name_, Range's _From_, a path op's _Path_) is one line: no LINES chip and no length chip, and a line break is refused (red, not sent). A parameter with an `alphabet` rule is one line too: no LINES chip, a line break is refused; its length chip counts against the size (`57 / 58`, red until it's right), and the empty field's quiet text says what it takes (_58 characters_). It's checked as it's typed: a failing value is red at once, the op's own error text on hover (`alphabetLength`, `alphabetRepeat`, `alphabetPad`, `alphabetAscii`, from `src-shared/typescript/tools/bitsmixer/alphabet.ts`), and isn't sent: the node keeps its last good value, as the number field does, and its status says which alphabet the output still uses (_Draft_, below). A sheet with no value for the parameter shows the spec's default, which is what the engine takes |
| `encoding`  | `encoding`                                       | `EncodingPicker` (`features/encoding-picker/`): "The encoding control" below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `number`    | wide `int`, `number` (an offset, a size, a seed) | `NumberParamField` (`features/nodes/number-param-field.tsx`): Words' `CompactNumberInput` at a row's width (168 px), without the width chip and the bit strip; its BASE chip a toggle between 10 and 16, kept in the node's `forms` (DOCUMENT.md); its sign chip only when the spec's `min` is negative. The value is a BigInt while it's edited, so it's exact; a value outside `min` and `max` is drawn red, with the range on hover, and isn't stored: the node keeps its last good value (`features/nodes/number-param.ts`). A wired number parameter (none yet) shows its stored value, locked                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

A control this build doesn't draw yet shows the value as text. An op the build doesn't know is the
library's `UnknownNode`.

#### Editing in place: `EdgeField`

`ui/controls/edge-field/`: the number input's way of editing (`CompactNumberInput`,
the edge of `ui/controls/edge-frame/`) for a value typed as text. The text and bytes fields are
built on it; neither opens the edit popper.

- **At rest:** the value with no box; the edge's amber tint and frame on hover. A click turns the
  same frame to its editing state (the dark ground, the amber frame, the text amber) with the caret
  where it was clicked. The view and the editor (a text area) share one box and one font, and the
  editor's height is whole lines of the view's line height, floored to the layout's 1/64 px as the
  view's lines are, so neither the field nor the node moves.
- **Keys:** Enter confirms (Ctrl+Enter or Cmd+Enter in several lines); Escape cancels and puts the
  value back; a press outside confirms, as Tab does, and the focus goes on to the next control.
  Keys typed in it don't reach the sheet.
- **The check runs as you type:** a text with a problem is red at once, the problem on hover (the
  frame and the length chip). Confirmed, it isn't sent: it stays as the field's draft, red, until
  it's right or Escape drops it. A value changed from outside (an undo) drops the draft.
- **The chips** are the edge's pill (`EdgePill`) on the frame's bottom edge, inside the row; the
  value's 7 px bottom padding keeps its last line clear of the pill.
- **The draft is the node's status too:** the field tells the node (`onDraft`) and the
  parameter's row keeps it in `stores/param-drafts.ts` (not in the document) for the status icon.

**Picking Custom starts from the alphabet you had** (`edit/custom-alphabet.ts`, in the sheet's
`setParam`): when a choice turns to the value that shows a text parameter with an `alphabet` rule,
and that parameter was never set (missing, empty or still the spec's default), it takes the letters
of the alphabet that was chosen, from `NAMED_ALPHABETS` (`alphabet.ts`, the engine's own letters
from `core/alphabet.h`, checked equal by `alphabet.test.ts`). The node stays valid and its output
doesn't change. A custom alphabet the user set is kept.

**What the engine gets while Custom isn't valid:** the page never sends a refused alphabet, so the
engine has the last good one; the node's status (_Draft_) names it, by name when it's a standard
one (_Until it's right, the output uses the Ripple alphabet: rpshnaf…_). A sheet with no custom
alphabet sends none, and the engine takes the spec's default (Bitcoin's for Base58, RFC 4648's for
Base64 and Base32): the field shows that default. A saved alphabet that isn't valid (a document
written by hand) is sent, and the op refuses it with its own error.

#### The encoding control

`features/encoding-picker/encoding-picker.tsx` (`bitsmixer-nodes.md` 4.2, the format picker's
pattern): one crafted component, two triggers. In an op's row (`variant="field"`) it's the
encoding's short name (`WIN-1253 ▾`) in the node's text, outlined on hover; on the Input's field
(`variant="edge"`) it's a chip of the edge's pill (the Input's `encoding-chip.tsx` is this
component). Both open the same panel, on a Popper over the canvas:

- **a search field**, focused: every word must be in the name, the chip's name, the id or the
  group (case, spaces and dashes ignored: `cp 866`, `UTF16`, `dos greek`); the arrows move through
  the rows, Enter picks, the first match is the active row;
- **the common encodings as chips** (UTF-8, UTF-16LE, Latin-1, Windows-1252, 1253, 1251), while
  nothing is typed;
- **the list**, every encoding of the table in its group (Unicode, ISO-8859, Windows, Mac, DOS,
  KOI8, Japanese, Chinese, Korean, Thai): the name, and the short name beside
  it; the current one marked. The list scrolls itself, never the page. The search also reads
  WHATWG's labels (`sjis`, `csbig5`, `x-euc-jp`, `ks_c_5601-1987`);
- **a parameter's own choices** (its spec's `values`: Decode text's _Detect_, Fix mojibake's
  _Auto_) as chips before the common ones, the current one lit.

A CJK encoding's codec is a chunk of its own, loaded on the first pick (`loadEncoding`): the
picker waits for it before it sets the encoding, and a view or Input reading one shows nothing
until it's here (`useEncodingReady`), never a wrong decoding.

It closes on a pick, on Escape (the focus back on the trigger) and on a press anywhere outside it
and its trigger (the sheet keeps the focus where it was, so a close on blur
isn't enough). An id the table doesn't have (a newer document's) shows as itself in the warning
colour, its title saying so; it's never shown as another encoding. The search is
`encoding-search.ts` (pure, tested); `encoding-chip.test.tsx` tests the panel's behaviour.

**Validation** comes from the spec: a bytes parameter's length chip turns red as soon as the length
is outside its constraint, before anything runs, and the engine's own error (`constraintLen`, with
the parameter's label) is the node's.

### The file node

A file the user picks; its bytes on the output. _Choose a file…_ opens the desktop's open dialog
(its host approves the path for the engine, HOST.md "Files"), or the web's picker (Chromium's
`showOpenFilePicker`, for a handle to keep; elsewhere the file input). The node shows the name,
the size and its mode ("in the sheet" or "linked"). **The name and size open the source's
popover**, as the Input's "from <name>" mark does, and so does the mode word: the
same `SourceStatus`, its hover a dotted underline (`flush`: no padding of its own, so the text
stays where it was). **Only the name is cut** with an ellipsis (`.fileLine`, a flex row capped at
320 px); the size and the mode word always show whole, down to the node's least width (300 px), so
the whole row is a way in. Before, the row's end was cut, the mode word went to "…" with a long
name, and only that word opened the popover. Choosing again replaces the source. **Embed added
files up to** lives in the BitsMixer settings store with a default of 16 MiB and a range of 0 to
256 MiB. Its control will appear under **BitsMixer → Files** in the settings screen. A file above
the setting stays linked, and 0 always links a newly added file. In Firefox and Safari,
_Pick again…_ reopens a link after a reload.

**The source's status** (`features/nodes/status/source-status.tsx`, `source-model.ts`, pure and
tested): a glyph in the header for every state but `ready` (a dot, a broken link, a lock, a shield,
a dimmed link, a warning), and the popover: the state's line, the path where it helps, and its
actions (DOCUMENT.md's table). The nodes after it say "no input".

On a ready link, **Embed in the sheet** shows how much the file adds. Above 256 MiB, choosing it
opens a confirmation with _Embed_ and _Keep the link_. _Keep the link_ has focus by default.
Above 4 GiB the action is disabled. The popover explains the size limit and points to keeping the
link or using _Save the data as a file…_ on a connected view.

**Where the file lives** (`sourceLocation`): the popover's block under its lines,
for a linked file, an embedded one, and an Input node's loaded file:

- **The full path**, selectable (a link's resolved path; an embedded source's `origin`, the file it
  was loaded or embedded from), its size, and when it was loaded (a link: "read where it is").
- **Copy path**, and **Show in folder** where the host has a file manager to open: the desktop
  (`__bmReveal`, HOST.md "Files") and VS Code (`revealFileInOS`, VSCODE.md "Links"), through
  `features/document/reveal.ts`. The host shows only a path it knows, a file picked or loaded this
  session or an approved link. **A path it doesn't know asks**, in the popover, with
  the links' _Allow_: "Show C:\Work\AccessConverter in the file manager?" (a network path's
  question adds that opening it sends the user's sign-in there). _Allow_ approves the path for
  this document, as a link's _Allow_ does, then the host is asked again and decides; a refusal
  after that is a red line.
- **The web:** a browser gives the page no path. The block shows the name and one quiet line,
  "Picked in the browser: its folder isn't known to the page", and neither action.
- _Locate…_ (a missing link) is as it was.
- A source with a name and no `origin`: the name only.

**An embedded source's actions** (DOCUMENT.md, "Embedded data read again"), in this
order, the file read again first: _Update from the file_ (the web without a kept handle: _Pick
<name> again…_), _Link to this file_ (a File node's data, the desktop and VS Code), then _Save the
data as a file…_ and _Link to a file instead_ (section 3's table). An Input's loaded file, typed
or in an entry, has _Update from the file_ (an Input never links). These actions answer in the
popover, which stays open: "The file hasn't changed"; the links' _Allow_ or _Don't read_ for an
origin not approved for the sheet; "The file changed since it was embedded: link to it and use its
current data?" with _Link and use it_ or _Cancel_; or why not, in red. Done, the popover closes.

**The review line** (`features/sheets/bitsmixer-sheet/source-notice.tsx`): one line at the sheet's
top left while sources need the user ("This sheet links to N files. Review…", its list with _Allow_,
_Don't read_ and _Allow all_; or _Grant_). Never a modal: the sheet stays usable.

**A document that didn't reopen** (`features/sheets/bitsmixer-sheet/reopen-notice.tsx`): a
card over the sheet saying why, with _Retry_ and _New sheet_, and for a file of the desktop _Locate…_
and _Open the unsaved edits_, or _Open without them_ when those can't be read (DOCUMENT.md, "Saving per host"). It covers the empty sheet in its place, and Save and Save As wait,
because nothing done there could be kept. The reason comes from the host's error
(`features/document/reopen-reason.ts`, tested).

### The input node

Bytes the user types, pastes or loads, edited in place: a small hex editor or a text area under a
bar, the monitors' own. _Load file…_ in the bar copies a file in and shows a quiet "from <name>"
mark in the bar. _Load file…_ and _Update from the file_ both accept files up to the greater of 16
MiB and _Embed added files up to_. The mark opens the source's popover: where the file was, Copy
path, Show in folder (above). The source keeps the file's `origin` (DOCUMENT.md), through edits too.
Up to 4 KiB the bytes are the manifest's (`inline`), above they're an embedded entry (DOCUMENT.md,
"Sources"). The engine gets typed bytes as a `{ hex }` input, an entry as `{ entry }`.

**The node resizes** from its bottom-right corner: its width, and its field's height (`width`,
`height` on the node; at least 360 px wide and one row high). At 600 px, the default, a row holds 16
bytes, under it 8.

- **Until its height is dragged,** the field grows with the value up to a limit, then scrolls (the
  wheel, the scrollbar). The limit is 240 px, or the `height` a document has (60 at least).
- **Once it is dragged,** the field is exactly that high, whatever the value (`exactHeight`; in a
  document the sheet's `exactHeights`, DOCUMENT.md). Typing, a loaded file and *Clear* don't change
  it. The face's ground fills what the lines don't: the placeholder stays at the top, Hex's rows
  stay whole, and a press under the last line puts the caret at the end of the value.
- **The drag starts from the height shown,** so the field follows the pointer from its first pixel.
  A drag of the width alone leaves the height automatic, also when the hand drifts up or down a
  little: the height moves from 4 px on, or a tenth of the way sideways, 12 px at most.
- **A double click on the corner** makes the height automatic again and keeps the width, one step to
  undo; it does nothing when it is automatic already. The List's corner does the same.

**An Input never covers a node under it** (`free-room.ts`, `useRoomBelow` in
`input-node.tsx`), its height automatic or dragged. The field takes its height only into the free
room above the nearest node below it (one
whose top is lower than the Input's and whose span across overlaps it), 12 px short of it, and
scrolls past that; never under one row. The room is measured again whenever a node moves or
re-measures (the canvas's `subscribeLayout`), so the field takes the rest of its height once the
node below is moved away, and the corner handle stops at it too. The room is what the node leaves
without its field, and both heights for that are read on the page at once: the engine learns of a
node's new height only later. The sheet has no way of moving the
nodes below a
growing one (placement only finds a free spot for a new node), and moving the user's nodes would
change their layout behind their back.

#### The field: a view you type into

The field looks like the views it feeds: a Hex view or a Text view whose bytes can be typed.

- **The bar** is the monitors' bar (`monitorBar`, 30 px, the same chips and icon buttons), the
  only place the field's controls are; nothing sits on the face's edge. The value's facts on the
  left: the size (`MonitorSizeChip`), then "from <file>" for a loaded file, the first thing to give
  way when the node is narrow (an ellipsis, then nothing; its popover names the file). The tools on
  the right, in the order the views have theirs: what the text is read as (the encoding, the
  Text view's encoding control, then the line ends, `ChoiceChip`, both Text mode only), then
  **Hex | Text** (`Segmented`, the Entropy view's mode switch; pressed with the mouse it puts the caret
  in the editor, in Hex after the last byte, so that a paste after it is added to this Input; pressed by
  a key it keeps the focus), then the actions: _Load file…_
  (`LuFolderOpen`), _Clear_ (`LuEraser`, while there's something to clear) and Copy last, as in
  every view (hex in Hex, `de ad be ef`; the text in Text; up to 1 MiB; the button turns into a
  check). The order is the same in both modes: Text only adds its two chips before the switch.
  When the bar is short of room (the node at its least width, 360 px, with a long encoding name
  and Mixed), _Load file…_ and _Clear_ go into a ⋯ menu (`ContextMenu`, the Diff view's) and the
  encoding's name shortens with an ellipsis; the bar keeps the width it needed and opens again
  once it has that much. Copy stays out, its button turning into a check.
- **The face** is the views': their ground (`tools.bitsmixer.hex.view`), font (12 px monospace),
  17 px rows and colours; the hex editor draws with the Hex view's renderer, the text area takes
  the Text view's padding (3 px, 8 px; the Input's own, `.textEditor`: the Template's and the
  Report's areas keep the shared 4 px 10 px 11 px, room for the pill on their bottom edge, and the
  tertiary placeholder). An empty value shows "Type or paste text, or open a file"
  (Text) or "Type or paste hex, or open a file" (Hex) in the views' muted colour (the offsets').
  Hovered, a faint frame; editing, a quiet amber one inside the edge, red for characters the
  encoding can't hold. A click edits in place, the caret where it was clicked; every edit is
  committed as it's typed (at once up to 4 KiB, else 300 ms after the last edit); **Escape
  leaves** editing and keeps the focus on the field, so Tab goes on to the next control.
- **A new Input opens in Text (UTF-8)**: from the sidebar (a click or a drop), Quick add, or a
  wire picked off any input but a bytes port. A wire picked off a port whose own type is bytes (a
  hash's input) makes it in Hex; a bytes port takes a text wire too, so it's the port's type that
  says it wants bytes (`inputModeFor`, `drop-add.tsx`). Only new nodes: an Input saved with no
  mode (older documents) opens in Hex as before.
- **A loaded file opens in Text (UTF-8) when it reads as text** (`textCheck`, `input-value.ts`;
  `openFileInto`): the whole file up to 1 MiB (the size Text edits in memory), read in the
  engine's 64 KiB windows and stopped at the first that doesn't read, is valid UTF-8 with no
  control byte below 0x20 other than tab, LF, FF and CR (a NUL or an ESC says binary; DEL is
  allowed). Anything else opens in Hex, so a text head over binary bytes past 64 KiB is Hex. A file
  past 1 MiB is decided from its first 64 KiB (a character cut at their end forgiven) and saved in
  Text, but its field is windowed, which edits in Hex only (above).
- **A file dropped on an Input** loads into it as _Load file…_ does: the Input's own
  `load` (`inputDrops`, `input-node.tsx`; in the sidebar, the tab's own), so the same Text or Hex rule, "from ‹name›", failure
  messages and one undo step. While a drag of files is over an Input, the sheet's drop frame is
  drawn around that node instead of the sheet, in amber, with its words under it on their own
  ground ("Drop to load it into this Input"). Several files dropped on an Input: the first loads
  into it and each other one becomes a File node right of it, stacked (`planDrop`,
  `file-drop.ts`); the words say so while they're dragged. None of them is lost, and the Input
  takes one value as it does from _Load file…_. A drop anywhere else (the empty sheet, any other
  node) makes File nodes where it's dropped, as before. In the sidebar's own window the file is of that
  window's `File`, so a file is known by `isFile` (`shared/utils/is-file.ts`), never by `instanceof`:
  ESLint refuses it.
- **A new value is read once the engine has it** for the node (`use-input-bytes.ts`,
  `runtime.inputSent`). Until then a window of the node's value would be another value's bytes:
  the old value cut to the new size, the same entry laid out by an older patch, or, while
  another sheet's graph is still loaded, the node of the same id there (node ids repeat between
  sheets). So the field waits, in its loading look, until:
  - the engine's graph is the shown sheet's: its `load` landed, and none is wanted or under way
    (`GraphSync.current`);
  - the engine's value for the node is the source's whole value: its patch too, the container
    its entry is read from left out. A node the engine has no input for, once the graph is the
    shown sheet's, counts as sent: the read says what's wrong.

  The wait is on the engine's events (`runtime.onSyncChange`: a sync, a settled batch, a load
  refused, the engine unavailable), not a timer. It's checked again after the read. A large
  value (in windows) waits the same way before its bytes are there to type over. Only a field
  that waits listens: a field that has its bytes doesn't render at every sync while another is
  typed into. A field checks once more when it starts listening, so an event between its render
  and then isn't missed.
- **When it can't be shown**, the field says why in the problem colour, with _Try again_ (which
  waits and reads again):
  - the engine refused the edit setting this value and still holds another: "The engine refused
    this value: ‹its words›". A refusal counts for the value refused only
    (`GraphSync.inputRefused` compares it), never for the node's next value; an edit of a sheet
    no longer shown, refused once another is loading, is no refusal of the shown sheet's node of
    the same id;
  - the engine hasn't taken it in 10 s (`ENGINE_WAIT_MS`: a load refused, an engine that can't
    run): "The engine hasn't taken this value yet". The field keeps listening: the line goes at
    the first sync event where the engine has the value (a worker restarted, a load that landed
    late), and the value is read;
  - a read failed three times on its own (`READ_TRIES`: an entry that can't be read, a file
    changed on disk): "The value couldn't be read: ‹the engine's words›". A read cancelled by an
    edit or by the engine restarting is read again within the same wait.
- **Clear** gives the node a new, empty source and puts the focus in the new field's typing area,
  so a keyboard user types the new value at once.

**The edge** (`ui/controls/edge-frame/`) was taken out of Words' number input
(`CompactNumberInput`) for the Input's first field. Its mixins (`_edge-frame.scss`) hold the values
(the frame's 4 px radius and colours in each state, the pill's 6 px radius and 0.7 rem chips, the
7 px the strip is lifted by, the corner button), and its components (`EdgeFrame`, `EdgeStrip`,
`EdgePill`, `EdgeChip`, `EdgeCorner`) draw them. The Input's field no longer uses it.

**Edge pills are an edit box's helpers and info, on its edge.** They aren't a general control:
row pickers (a check's terms, a Tree row's kind, a slot's rules, a pin's type) keep their own
components and look (`ChoiceChip`'s button). On an edit box (the Template's syntax, `bytes-field`,
`paste-field`, `text-field`, `edge-field`, Words' number input) the pill is
`EdgePill` and its items the edge's: `EdgeValue` (a value, `6 B`), `EdgeChip` (a control: `active`
for a switch's side, `dropdown` with its chevron, `unavailable` or `disabled`, `verbatim` to keep a
value's case); a `ChoiceChip` there is `inPill`, the edge's dropdown item. An item has no ground,
radius or padding of its own, and its hover only lightens its text. `edge-pill-styles.test.ts`
keeps it so: it finds every class given to a pill or an item in the components that draw an edge
pill, compiles their stylesheets and fails on a radius, padding, height, line height, weight or
size of their own, or a ground on hover.

A quiet line under the field says what needs saying: the paste hint, bytes not valid in the
encoding, characters it can't hold (in red, the frame too), a large edit past the engine's 1 MiB
waiting for its fold, and insert mode while typing in Hex (the caret is a bar then, not a
box).

**The encoding** is the encoding control ("The op node", "The encoding control"): it closes on
a pick, on Escape (the focus back on its trigger) and on a press anywhere outside it. The sheet keeps
the focus where it was when it's pressed, so a close on blur isn't enough: a press outside closes
it too (`encoding-chip.test.tsx`).

#### Hex: a small hex editor (`hex-editor.tsx`, `hex-edit-model.ts`)

- **Its rows** are the hex view's (offset, 16 or 8 bytes in groups of 8, their text), drawn by the
  same renderer (`features/hex/hex-render.ts`), with the caret and the selection on top. The offsets
  have 4 digits at least (`0000`), not the hex view's 8. No column header.
- **The caret** stands on a digit (the hex column) or a character (the text column): a box in
  overwrite, a bar in insert; the other column underlines the same byte. At the end of a full row
  it stands after the last byte rather than on a row of its own.
- **Typing:** a hex digit sets the digit at the caret, a nibble at a time; at the end it appends.
  In the text column a character types its bytes in the field's encoding (UTF-8 unless Text chose
  another), an IME's text too.
- **The keys:**

  | Key                            |                                                                                 |
  | ------------------------------ | ------------------------------------------------------------------------------- |
  | 0–9, a–f                       | the digit at the caret (hex column)                                             |
  | any character                  | its bytes (text column); Enter is a new line's                                  |
  | Insert                         | overwrite (the default) or insert                                               |
  | Backspace                      | the selection; else, after a high digit, back to it; else the byte before       |
  | Delete                         | the selection, else the byte at the caret                                       |
  | ← →                            | a digit (hex), a byte (text); with a selection and no Shift, to its edge        |
  | ↑ ↓, Page Up, Page Down        | a row, a page                                                                   |
  | Home, End; Ctrl+Home, Ctrl+End | the row's ends; the value's                                                     |
  | Shift with any move            | extends the selection, a byte at a time                                         |
  | Ctrl+A                         | selects all                                                                     |
  | Ctrl+C, Ctrl+X                 | the selection as hex pairs (hex column) or text (text column)                   |
  | Ctrl+V                         | pastes: replaces the selection, else inserts (insert) or types over (overwrite) |
  | Ctrl+Z, Ctrl+Y                 | no undo or redo of hexadecimal edits                                            |
  | Escape                         | leaves editing                                                                  |
  | Tab                            | leaves the field                                                                |

- **The mouse:** a press puts the caret on the digit or character under it (Shift extends the
  selection); a drag selects whole bytes. The selection is the same range in both columns, lit in
  the column typed in and quieter in the other.
- **Paste** (`paste.ts`): in the hex column, hex text gives its bytes: spaces, newlines, commas,
  colons, `0x` or `\x` before a byte, brackets round a C or JSON array. Anything else is pasted as
  its UTF-8 bytes, and the line under the field says so the first time in a session. The text
  column pastes text in the field's encoding.
- **How it works:** the keys go to a hidden textarea under the caret, which takes the clipboard's
  events and an IME's text (and puts the IME's window at the caret); the canvas draws.

#### Text (`text-editor.tsx`)

- A real textarea (for typing, an IME and the clipboard), drawn as the Text view draws text: its
  font, its 17 px rows, its padding; no browser look. Every change is the bytes of the text in the
  encoding.
- **The encoding** is the bar's, before Hex | Text: UTF-8 (the default), or any of the table's 48
  (`src-shared/typescript/tools/bitsmixer/encodings/`, generated with the engine's from the standards'
  files: ENGINE.md, "Text encodings").
- **Switching:** Text → Hex shows the same bytes. Hex → Text, when the bytes aren't valid in the
  encoding: the field shows the text it can read with each bad stretch as its bytes (`\xff`, in
  red), the line under it says how many, and the value doesn't change until the user types (a
  click puts the caret where it was, in the text with each bad stretch as U+FFFD).
- **A character the encoding can't hold** (Greek in Latin-1): the line names it, in red, and the
  value keeps its last good bytes until the text is one the encoding holds. The text typed stays
  (`unheld-text.ts`) when the field is left, in the node as in the sidebar, until it's corrected, the
  value is changed elsewhere, or the encoding picked holds it: then it's written in that one. An undo that
  brings back the value and the encoding shows the text again. Only the
  value is saved: closing the document or reloading the page drops the text.
- **Ctrl+Z** is the field's own undo (below, "Line ends in Text mode"): one edit a step, each step
  it takes back committed as an edit (the value follows the text). While the field has no step of its
  own to undo or redo, and always in Hex, which has none, the keys are the sheet's. A List's lines and
  the Template's text are the same.
- **_Load file…_ and _Clear_ give the node another source**, and the field is made afresh, as by the undo of
  either. When the focus was in it, it goes on in the new one (`keepEditorFocus`): the caret at the value's
  end, at a loaded file's start, and the node isn't selected by an undo asked in its text.
- **A value changed elsewhere** while the caret is in the field (undo, an agent's edit) takes the typed
  text's place, in a List too.
- Text takes values up to 1 MiB (in memory); a larger one is edited in Hex, and the TEXT chip,
  dimmed, says so on hover.

#### Line ends in Text mode (`line-ends.ts`, `line-ends-chip.tsx`)

A textarea's value holds LF alone: a browser turns CR LF and CR into LF as it takes a value, so
writing the area's text back as the bytes turned every CR LF of a loaded file into LF at the first
key. The editor keeps the text in two parts instead: the text the area holds, and each line end's
kind (LF, CR LF or CR) in order, the n-th LF of the area being the n-th kind.

- **An edit keeps the line ends it didn't touch.** The area's text after a change is compared with
  the one before: the line ends before and after the changed stretch keep their kinds, and the ones
  in it, typed with Enter or pasted, are the kind **Enter types**. The stretch is exact where the
  browser's `beforeinput` gave the selection the edit typed over (with the caret after it); else
  it's found from the caret and the longest common start and end. A smaller replace of just the
  changed bytes wasn't needed: every kind is kept by its place, so encoding the whole text gives
  every untouched line end its own bytes back, mixed texts too.
- **A lone CR right before a lone LF** is one CR LF in bytes, and the text would lose a line when
  it's read back. Where an edit puts the two together (an Enter typed beside the other, or the text
  between them deleted), one is written as CR LF: the one the edit typed, else the second.
- **A paste's line ends** become what Enter types: the browser hands the area a paste's CR LF and
  CR as LF already. A text copied or cut in the field and pasted back whole keeps its kinds (the
  field keeps the copied stretch's kinds; Ctrl+A, Ctrl+X, Ctrl+V gives the same bytes back).
- **The field's own undo and redo are ours** (`use-line-ends-edit.ts`): Ctrl+Z, Ctrl+Y
  and Ctrl+Shift+Z in the area (Cmd on a Mac, by the key's place so any layout works), and the
  context menu's Undo (the browser's `historyUndo`, cancelled). One edit is one step: the stretch
  it replaced and what it typed, and the kinds of the line ends it took out and put in, so a step
  gives back the exact bytes. A step holds its own copy of its stretches: a slice of the area's
  value would keep the whole value alive (V8 keeps a slice of 13 characters or more as a view of
  its parent; 50 lines pasted into a 1 MiB text kept ~107 MB that way). An input method's
  composition is one edit, taken as it ends (its updates are half-typed text). While it lasts the
  area's value is never written (`text-area.tsx`): a re-render (an engine result, a commit of
  keys typed before it) leaves the half-typed text alone. If the text changed from elsewhere
  meanwhile, that text wins: it's written once as the composition ends, and the composition is
  dropped. A layered area (the Template's, the Report's) draws its own text while composing, as
  a plain one does, and its layer steps aside: the browser paints the composition's mark over
  the area, so the layer's copy under a transparent text would show an empty mark. A step is put
  back by writing the area's value and sending its input event, so the editor takes it as any
  edit; an undo selects what came back. A change from elsewhere (new bytes, Convert, the sheet's undo)
  starts the steps again. The steps are bounded by their size together (2^22 characters and
  kinds), the oldest dropped first.
  - **The context menu's Redo stays greyed:** Chrome offers Redo only after an undo of its own,
    and the field's undo isn't one (`document.queryCommandEnabled('redo')` stays false; measured).
    Its Undo stays offered while the area has typing and reaches the field's undo. Ctrl+Y and
    Ctrl+Shift+Z redo.
  - **Why ours and not the browser's:** with the area left to itself (below), Chrome groups a run
    of typing into one undo step, in places of its own (`[abc⏎d][e]`, `[aXY][b]`; measured), and
    fires `historyUndo` only while its own stack has a step and `historyRedo` never after an undo
    it didn't do. Keeping kinds beside those groups meant guessing which text the browser went
    back to; one step an edit, done by the field, gives the bytes back exactly.
  - **An area whose undo keys are the sheet's** (`data-bm-input-keys`, the Report's) records no
    steps and keeps no keys: they go on to the sheet.
  - **The browser's undo is the page's,** one list for all of its fields: asked in a field with nothing of its
    own to undo, it goes to the one typed in last. An area that hasn't the focus cancels it.
- **The text area keeps its own value** (`text-area.tsx`, shared with a List, the Template and the
  Report): React writes a textarea's `defaultValue` on every render of it, and its change event's
  restore writes it again after each input, so a 1 MiB text was written into the area at every
  key. The area is uncontrolled: the editor's text is written into it only when it differs from
  what the area holds (a change from elsewhere), its own input and change events go to the editor
  directly (React's change plugin never sees them), and its props stay the same between keys so
  React leaves it alone.
- **Selecting a line end and pressing Enter** leaves the area's text as it was, so the browser
  sends no change and the line end keeps its bytes.
- **The chip**, after the encoding: `LF`, `CRLF`, `CR` or `Mixed`, shown once the text has a line
  end (or Enter was chosen for an empty one); not in Hex. Its menu (`ChoiceChip` in the pill):
  - **Enter types** LF, CR LF or CR, the current one checked. Kept in the source's look as
    `enter` (DOCUMENT.md, "Sources"), written only when it isn't the default: the text's own kind
    when it has one; the kind most of its line ends are when it has several; LF when it has none.
    So typing into a CR LF file types CR LF with nothing chosen.
  - **Convert all to** LF, CR LF or CR: every line end rewritten, one step of the sheet's undo
    (↶ takes it back, "Convert line ends"); Enter then follows the text again. Greyed when the
    text has no line end or is already all of that kind, or when its bytes aren't exactly the
    text in the encoding ("Not valid …", the same words as bad bytes): bytes that aren't valid,
    or a second byte form of a character (ISO-2022-JP's `ESC ( J`, Shift_JIS's duplicate codes),
    which the whole text encoded again would change. Rewriting only the line-end bytes was the
    other way; the Line ends op does that for any bytes. Worked out as the menu opens (it encodes
    the whole text again), not at every keystroke.
- **Mixed texts stay editable**: each line end keeps its bytes through an edit.
- **A loaded file** (_Load file…_) keeps its exact bytes until it's edited. An edit encodes
  the whole text again, so it changes only the bytes it typed or deleted where the encoding gives a
  text one byte form (UTF-8, the single-byte encodings); in one with a second form (ISO-2022-JP's
  `ESC ( J`, Shift_JIS's duplicate codes) bytes away from the edit can change too, as they did
  before line ends were kept.
- The Template node's editor and the Report's share the text area and keep a text's line ends the
  same way (Enter types the text's own kind; no chip). The Template's area has the field's own undo
  and redo, as above; the Report's Ctrl+Z and Ctrl+Y are the sheet's (its area is
  `data-bm-input-keys`), which writes the text back whole with its line ends. The Report's marks,
  slots and commands work on the area's text (LF alone), so their places are the area's.

#### The Input node's states

An Input always says why it has no value, on the node; "no input" alone is never the answer.

| Its source                                                               | The field                                                                                                                                                                                                                                                                                                                        | The strip                        |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| ready                                                                    | the editor                                                                                                                                                                                                                                                                                                                       | the value's size and first bytes |
| not in the document                                                      | the editor, empty, and under it in red: "This Input’s value isn’t in the document: type a new one or load a file". The first edit (a key, a paste, Hex or Text) gives it a new, empty inline source (`emptyInlineSource`) and the bytes typed; the field stays (its key follows the old id, `adoptedSources`), so the caret does | "no value: not in the document"  |
| `resolving` (a text's encoding loading)                                  | "Reading…"                                                                                                                                                                                                                                                                                                                       | "no value: see above"            |
| `error`                                                                  | its words: an entry missing from the file ("This embedded input is missing from the file; an antivirus may have removed it"), or the error's own                                                                                                                                                                                 | "no value: see above"            |
| `unsupported-here`                                                       | "This needs a newer BinEye", or the encoding this build lacks                                                                                                                                                                                                                                                                    | "no value: see above"            |
| `missing`, `needs-permission`, `awaiting-approval`, `blocked`, `changed` | the state's line, as its popover has it (the header's glyph opens the actions)                                                                                                                                                                                                                                                   | "no value: see above"            |

The words are the popover's first line (`useSourceReason`, `use-source-reason.ts`), so the field and
the popover never differ. A state with no line of its own (never expected) says its name: "No
value (error)". The File node shows the same line under its buttons ("This File’s file isn’t in the
document: choose one" when its source isn't there), and the List input above its strip ("This
List’s items aren’t in the document: type new ones"; typing gives it a new source).

**While its value is read** (a sheet shown again makes its nodes anew, and an entry is read from the
engine again) the field is as high as it will be with it, so neither the nodes nor the wires move: in Hex the
height comes from the source's size, in Text it's the last one the same value had at the same width
(`lastTexts` in `input-field.tsx`; the first time there is none). The size and the line ends are there
at once, and "Reading…" only after half a second (`useSteadyText`).

#### The value the editor holds (`use-input-bytes.ts`, `patched-bytes.ts`)

- **Up to 1 MiB, in memory:** typed bytes from the manifest, or an entry (a loaded file, typed bytes
  past 4 KiB) read once from the engine. Edits are committed at once up to 4 KiB, else 300 ms after
  the last edit.
  - **Typed bytes** go as `{ hex }`; past 4 KiB the document moves them into an entry.
  - **A value over an entry** (or a picked file not copied yet) is a piece table over the entry's
    bytes, as a large value's is, and its edits go as a **patch** over the entry, the same
    `{ entry, patch }` and manifest `patch`. So an edit costs the sheet's history, the document and
    the engine the bytes it changed, not the value again: each history step holds a patch whose
    unchanged pieces it shares with the step before (`sharePatchPieces`). An edit past what a
    patch holds (1 MiB), or one that leaves 4 KiB or less (all of it replaced by a few bytes),
    goes as `{ hex }`, as typed bytes do.
  - **The base** the piece table is over is known by the entry's name and mask (or the picked
    file), not by the container the entry is read from: a Save, and a step of the history restored,
    read the same entry from another container, and the edits after them are still a patch.
  - **Text mode** gives the piece table the whole text's bytes after each keystroke
    (`setBytes`): only the stretch between their common start and end is an edit, so the piece
    table holds what was typed, not the text again per keystroke.
  - **The document's writes:** when it moves typed bytes into an entry, folds a patch into a new
    one, or writes a loaded file's entry (its hash added, read from the entry instead of the picked
    file), it reports the new reference to the history (`rewriteHistorySource`). The editor keeps
    its bytes only for that reference (`rewrittenRef`), with the edits not committed yet, the caret
    and the focus. The same entry with the same patch keeps the piece table as it is; a new entry
    gets the piece table moved over it. Any other change of the reference (an undo, even to a
    value of the same size) takes the bytes again. The windowed path follows the same rule.
  - **An undo or a redo over the same entry** is taken from the base the editor holds at once
    (`withPatch`), when every base byte it needs is there; else the value is read again.
- **Past 1 MiB, in windows, as a patch**, the same on every host:
  - The editor draws the engine's 64 KB windows of the node's own value (`useHexWindows`, as the
    hex view). Its edits are a piece table over the value's **entry** (`PatchedBytes`). The base
    stays in the engine; the edits are a few bytes here. The editor never holds the value as text.
  - **300 ms after the last edit** the piece table's `toPatch()` goes to the source: the manifest
    keeps it as the source's `patch` (`kindVersion` 2), and the engine gets `{ entry, patch }`
    (DOCUMENT.md, "The patch"). An edit is a few bytes sent, never the value written again. The
    document's own write (300 ms later) puts the manifest in the working copy, so a crash loses
    at most those 300 ms, as for any change.
  - **The windows are of one value, named by their `key`** (the node's value key when they were
    asked): the patch the engine last accepted, applied over its entry. `runtime.inputUnder` gives
    the value of a key, and the editor reads a base byte at its place in that value
    (`baseStretches`, `valueOffsetOf`), only when that value is over the editor's own base (or is
    the one a fold has just written into it). After another file, an undo or another document, the
    engine and its windows are of the old value for a while: the new rows stay empty until their
    own windows come. The editor keeps the base bytes it has read, 4 KiB blocks up to 1 MiB: an
    entry never changes, so a commit shows no missing bytes. A paste past 1 MiB, which the engine
    refuses, keeps the engine on the value it had, and the editor's places with it, until the fold.
  - **A window is of the value its key names:** a read around an edit ends as stale and is asked
    again (`value-asks.ts`, "The runtime").
  - **A hex digit alone over a byte that isn't here yet changes nothing:** the byte's other half is
    unknown, and it is saved with the digit. The first digit waits for the second, and the two
    write the whole byte, whether it has come by then or not. Leaving the field, an undo, a click or
    a move of the caret gives the waiting digit up. A click on such a byte puts the caret on its
    first digit.
  - **A value in memory that grows past 1 MiB stays in memory** while the engine is behind or an
    edit waits to be committed; then it goes on in windows, with every edit in its patch.
  - **The fold** (DOCUMENT.md): past 4 KiB of edits (or 1024 pieces), and at every Save, the
    document has the engine write the patched value into a new entry, and the source names it
    with no patch. The editor's commit waiting on its delay goes first (`onInputFlush`); the
    editor then starts again over the new entry, with the same bytes. Keys typed while the write
    runs, still waiting on their delay when it lands, are made again over the new entry: the
    piece table keeps each edit since the last commit (`journal`), and the commit after the
    delay sends them as a patch over the new entry (or over what's left of a patch folded in
    steps). A commit that comes due after the source names the new entry but before the field
    renders it (or the field leaving then) makes the edits again over the new entry itself and
    commits them: a patch made over the old entry would be wrong over the new one. Over any other
    base the edits wait for the render.
  - **Only bytes known to be the base's count as typed over themselves** (`replace` asks for
    them `strict`): a base byte kept, or read while the engine reads this base with the patch
    its places come from. A window that may be of another value draws, but a key typed over one
    of its bytes is always an edit.
  - Measured (10 MiB, a byte typed over in the middle, a hex monitor on the Input gone to
    it): **from the second digit's key to the monitor showing the byte, 361 ms** in Chrome Beta and
    349 ms in the desktop app: the 300 ms delay and about 50–60 ms more. The monitor went from the
    old byte to the new in one frame, with no frame of missing bytes.
  - A start sweeps the `edit-*.bin` files an early build left in the origin's private file system
    (`web-storage.ts` `sweepEdits`).


#### What the hex view would need for editing

The hex monitor shows any node's value; editing it is editing the source it comes from:

- Only a value that is a source's own bytes could be edited there: an Input node's, or an embedded
  file's. A computed value (an op's output) can't be: the monitor would need to say whose bytes
  they are, and offer to edit them at their source.
- The editor's parts are ready for it: the renderer draws the caret and the selection, the model
  and the piece table are the view's windows plus a patch.
- **The engine part is done**: an input that is a patch over an entry or a file
  (`{ entry | file, patch }`), so an edit is a few bytes sent, and its fold into a new entry
  (`add` from `{ doc, entry, patch }` or `{ file, patch }`), which Save does. The Input node's
  large values use both. What's left is the monitor's side.
- The monitor's own state (its scroll, its selection, the selection's _Selection_ port, 2.5) would
  be the caret's, and its Go to would move the caret.

### Opaque nodes

A node of a kind this build doesn't know, or of a kind it knows at a newer `kindVersion`
(DOCUMENT.md, "Versioning"), is drawn as the library's `UnknownNode` at its place: moved and
deleted, never run, written back unchanged. Its title is the op's, the chain's or the kind's name in
words when this build has one, and its text says it needs a newer BinEye. With a name of its own, the
title is the name and the text says the kind. Its menu has _Copy ID_.

### The corner resize

The six resizable nodes (the Tree, Hex, Text, Entropy and Check views and the Input node) share one
handler, `useCornerResize` (`features/nodes/use-corner-resize.ts`), each with its own least size.
Before, each had its own copy, which set the frame's size on the DOM during the drag and laid the
content out only on release: the rows, the columns and the scrollbars kept the old size inside the
new frame.

- **The content follows the drag:** the size is the node's own state while the button is down, set
  at most once per animation frame (the moves of a frame are one render), so only that node
  re-renders. The ports and the wires follow: the canvas measures the frame with its
  ResizeObserver.
- **The sheet once, on release:** one `resizeNode`, so the document is marked changed once and undo
  has one step; a press that moves under 3 px writes nothing, and a drag of the width alone writes no height.
  A drag ends on the button's release, the window
  losing focus, or the node going.
- **Reads wait for the size** (`useSettled`): what a view asks the engine for by its size is keyed by
  the settled size, the one the drag started with until it pauses for 180 ms (`SETTLE_MS`) or ends.
  Meanwhile the view lays out what it holds.
  - **Hex view:** its rows follow the drag; its windows are planned for the settled rows, so a drag
    asks nothing, and the windows it uncovers come on release (a 64 KB window holds 4,096 rows, so
    most drags need none). Its row width (16 bytes or 8, "The hex monitor") follows the drag too:
    it's the layout's, not the reads'; the windows are asked by bytes, so they're the same at
    either width.
  - **Tree view:** its rows follow; the rows a drag uncovers that aren't read yet say _Loading…_
    until it settles (`TreeView`'s `readHeight`). Without it, an engine reply landing mid-drag cost
    a frame in the desktop's Release build.
  - **Text view:** the rows wrap again at each width from the blocks it holds; its reads are by
    block, not by size, so a drag asks nothing.
  - **Entropy view:** the chart is one canvas, drawn again at the new size each frame from the
    values it holds (the blocks' entropies or the 256 counts); nothing is read.
  - **Check view:** DOM rows, laid out at the new size each frame; nothing is read.
  - **Input node:** its field at the new width, and at the new height once the drag moves it (`grown`
    gives the hook the height shown while it is automatic).
- **Measured** (a drag of about 2 s out and back, under a Performance trace): a Hex view
  of 256 MiB and a Tree view of a 13.5 MB Parse JSON record with rows open, in the desktop's
  Release build (WebView2, 2560 px wide) and in Chrome Beta on a production bundle. The longest
  main-thread task was 10.3 ms (Release) and 12.2 ms (Chrome Beta).

### The hex monitor

An input port and a hex view of the value wired into it (`features/nodes/hex-monitor-node.tsx`): a
bar with the value's size and three icon buttons, _Go to offset_ (it opens the edit popper; hex with
`0x` or a-f, or decimal), _Start_ and _End_; the view under it; a corner handle to resize the node
(the corner resize, above: the rows follow the drag, the windows are asked once it settles).

**It looks like a view, never a field.** Every monitor, including Save to file, uses
`features/nodes/monitor-header.tsx` for its title, dark monitor accent, light theme text, and
hinted icon in the shared glyph wrapper. The Hex bar opens Go to in a popper, keyboard focus uses
a quiet frame, and the bytes sit on the view’s own darker ground (`tools.bitsmixer.hex.view`).

**On a list** it shows one item at a time (below, "Lists"): the node and its sidebar tab show
the same item, and Save, from the bar or the node's menu, writes that item's bytes.

**The view** (`features/hex/hex-view.tsx`) is one canvas, its rows drawn by
`features/hex/hex-render.ts` (shared with the Input node's hex editor, which draws
them the same pixel for pixel), as the bits sheet's bitmaps are (`prepareCanvas` at the displayed
resolution, the theme's colours, nothing in the DOM per byte): the column header, then per row the
offset, 16 bytes in two groups of 8 and their text (printable ASCII, else a dot), or 8 bytes when
16 don't fit (below). Zero bytes are
dimmer; a byte whose window hasn't come yet is a dim `··`; the byte under the pointer is lit in both
columns and its offset shows in the bar. The scrollbar is the minimaps' thumb: a press on the track moves
the view there, and a drag goes on from it (`ui/scrollbar-drag.ts`, for every scrollbar). The wheel scrolls
rows; with Ctrl it zooms the sheet, as over every node ([the wheel rule](../node-canvas/README.md#interactions)).
The arrow keys, Page Up and Down, Home and End move it when it has the focus. The canvas keeps the rows it drew
last (`bmRows`), for checks to read.

**16 bytes a row, or 8**: the Input node's rule, one function for both
(`fitRowBytes` in `hex-layout.ts`). A row is 16 bytes when the
16-byte layout (`hexLayout`: the offset, the bytes with the gap between their groups, the text,
10 px each side) fits the canvas, else 8, and the header shows 8 columns. The width is measured from
the font (`hexCharWidth`, `measureText`), so it follows the offsets' digits and the platform's font.

- **At 100 % on Windows** (Cascadia Mono 12 px, 7.03 px a character): 16 bytes with 8-digit offsets
  need 554.4 px of canvas, so a node of 567 px; each further offset digit needs 7 px more. Before,
  the view always drew 16: the default node (560 px) cut the text column by a few pixels, and the
  least (420 px) cut the bytes ("… 0d 0e 0") with no text at all.
- **Its sizes** (`HEX_MONITOR_MIN_SIZE`, `HEX_MONITOR_DEFAULT_SIZE`) are the layout's at the widest
  character of the font's list (`HEX_CHAR_WIDTH`, 7.23 px: SF Mono and Menlo on macOS) and offsets
  of up to 10 digits (1 TiB), plus the scrollbar and the frame; a test holds them to it. **The
  least is 358 px** (8 bytes and their text; it was 420), **the default 600** (16 bytes; it was 560).
  A document with a Hex view narrower than the least opens at the least (`useCornerResize`), and
  the document isn't changed until the node is resized.
- **Its place is a byte:** the view keeps the first byte it shows, not a row. A change of the row
  width (a drag across the boundary) keeps that byte in the first row: at 8 it starts the row, at
  16 it's in the row that holds it. Going to an offset, a Tree view's "Its bytes", the hover, Start
  and End work in the rows of either width.
- **The windows are asked by bytes** (`bytesView`): the bytes of the settled rows at 16 a row, the
  most a row holds, so the reads don't depend on the row width; the Input's editor does the same
  (`setView`).

**The windows** (`features/hex/hex-windows.ts`, pure and tested; `features/hex/use-hex-windows.ts`
asks them):

- The value is read in **64 KB windows**, never whole. `planWindows(view, bytes)` names the
  windows under the visible rows, and one on each side.
- The visible ones are asked first, at priority 10 and **pinned**; the ones around them at 5, not
  pinned. A window the view no longer needs is cancelled before it's answered.
- At most **64 windows** (4 MiB) are kept, least recently used first out, never one the view
  needs.
- A new value (another source, or the source's strip asked again after an edit) forgets them.
  **Of the same source, it doesn't blank the view** (`ShownWindows` in
  `hex-windows.ts`):
  - what was drawn stays as a **stale layer**: the view draws a fresh window where there is one,
    else the stale one, with the old size and extent until the new ones are known;
  - stale bytes are dimmed only after 300 ms, as a strip's old result is: the layer lasts a frame or two while
    typing, and a dim would itself flicker. The Tree and the Diff do the same;
  - the layer goes when every visible window is fresh, on an error, after 1 s (`STALE_MS`), and at
    once when the source changes;
  - reads never see it: `window()` gives only windows asked for the value the engine has now (the
    Input's editor reads its base bytes through it); only the drawing uses
    `shownWindow()`;
  - measured: 0 blank frames while typing into a 3 KB and a 10 MiB Input, against 28 and 14 before.
- **A value whose size isn't known** (a streaming prefix) grows as its windows come back full.
  _End_ asks for its size (a request at the largest offset the engine takes): the engine makes the
  value to its end, with its progress on the nodes doing it, and the view goes there.

### The text monitor

`features/nodes/text-monitor-node.tsx` (`monitor.text`; `bitsmixer-nodes.md` 2.5): the value
wired into it as text, with line numbers, scrolled through the whole value. Like the hex monitor it
reads the engine's 64 KB windows (`use-hex-windows.ts`, with its pins, priorities and stale layer)
and never receives the whole value. Its parts are in `features/text/`: the layout
(`text-layout.ts`), the scroll position (`text-rows.ts`), the line index (`use-line-index.ts`) and
the canvas view (`text-view.tsx`), the first two pure and tested.

- **The decoding is a selector on the monitor**, the encoding control in its bar, kept in the
  node (`encoding`, DOCUMENT.md). It changes what's shown, never the value. A `text` value is UTF-8
  (the selector shows it, locked); a `bytes` value is decoded here, in the page, with the encodings'
  table (`src-shared/typescript/tools/bitsmixer/encodings/`), the engine's table too. A new view is on
  **Auto** ("The Text view's Auto"): the engine's Detect encoding names the encoding.
- **A block at a time:** the view lays out one 64 KiB block (a window) on its own, with the ends of
  its neighbours. A character that starts in a block and ends in the next belongs to the
  block it starts in: that block reads the next one's first bytes, and the next block starts after
  them (`carryBytes` in `encodings.ts`: a UTF-8 sequence still incomplete at the edge, a UTF-16 high
  surrogate as the last unit). So a character split by the windows decodes once, whole. **A CJK
  encoding** can't be read from any byte: its block decodes from a context in the
  previous block (`contextStart`: after its last byte below 0x30, which no trail byte is, or from
  ISO-2022-JP's last escape sequence), and each character's bytes are kept (`decodeRange`'s starts
  and ends) for the highlights. Until a
  neighbour's window is here, the block is laid out _provisionally_ (drawn, and laid out again when
  it comes).
- **Rows:** a newline (LF, its CR before it drawn as nothing) ends a row; a row wraps at the view's
  columns. A line over a block's edge belongs whole to the block it starts in: both blocks look for its
  ends within 4 KiB of the edge. A longer one, and the value's last line when no newline ends it, is cut
  at the edge: it goes on in the next block's first row. **Long
  lines wrap, never scroll sideways:** a minified file or a 10 MB log line is one line, and with
  wrapping every byte of it is reached by scrolling down, with no horizontal position to keep across
  windows (finding column N of a line would mean decoding the line from its start). A row that goes
  on from the one above has `↪` in the gutter. Characters: 1 column, 2 for East Asian wide
  characters and emoji, a tab to the next multiple of 4, a control as its Unicode picture, dimmed.
- **Invalid bytes are marked** as the Input's Text view marks them: each byte of an invalid
  sequence is a `\xNN` cell in red on a red ground.
- **The scroll position** is an anchor, a block and a row of its layout. The wheel and the arrows
  move it by rows, across blocks, as far as the layouts that are here go (the windows around the view
  are asked for, so a scroll never waits long). At the value's end the anchor moves up so the last
  rows fill the view. The scrollbar's thumb stands for the first row's **byte offset** in the value
  (the rows of a value aren't counted, so its offset is what's known); a drag on it or a click on the
  track jumps to an offset, and the row holding it comes first. Until that row's block is here the
  thumb stands for the offset itself.
- **The bar:** the size and the lines (`42874 lines`, or `Counting lines… 3 MiB of 10 MiB`), the
  encoding, Go to line (the edit popper: a line number, or `0x…` for a byte offset), Start, End and
  Copy. The node's size is the corner handle's, as the hex monitor's (`TEXT_MONITOR_MIN_SIZE`): the
  rows wrap again at the drag's width each frame (the corner resize).
- **Selection and copy:** a drag selects characters (Shift extends), Ctrl+A selects all, Ctrl+C or
  Copy copies the selection, or the whole value when nothing is selected: up to 16 MiB, read from
  the engine for the current value (never from a stale window) and decoded as shown. The selection is a
  range of bytes, so another encoding drops it.
- **Block elements** (`▀ ▄ █`, the eighths and the quadrants; `block-elements.ts`) fill their
  cells as rectangles, not glyphs, each edge snapped to a device pixel of the canvas's bitmap
  (at 100 %, 125 % and 150 %), so text art such as Generate QR's has no seams. Where the sheet
  places the canvas at a fraction of a device pixel (125 %, 150 %), the compositor blends every
  edge alike by one pixel; no seams come of it. A selected one has the selection's
  highlight drawn over its blocks too, so the selection shows through it as around other
  characters; the selection's bands snap to device pixels as well, meeting without seams.
- **The stale layer** is the hex monitor's: while the value changes, the view keeps drawing what it
  drew until the new windows are here (Chrome Beta: about 170 frames over 15 edits, none blank).
- **The e2e checks** read the drawn rows from the canvas (`bmRows`: each row's line number, bytes and
  text; `bmTextX`, `bmSelection`).

#### The text monitor's line index

Line numbers at a scroll position need the newlines before it. The page never reads the value to
count them; the engine does, and the page reads a count per block:

- **A hidden op per monitor.** `engine/graph-glue.ts` adds, for each text monitor whose value is in
  the engine's graph, a node `<monitor>~lines` (a sheet's ids never have a `~`) wired from the same
  value: `text.lines.index` for a `text` value, `bytes.lines.index` for `bytes` (a wire's types
  must match). Both are ordinary ops (ENGINE.md, "The line index"), marked `internal` so the picker
  leaves them out, cached and keyed like any other; the runtime asks no strip of a hidden node.
- **Its output** is a little-endian u32 per 64 KiB block of the value: the newlines in the block.
  A newline is LF in the unit the monitor's encoding has (`unit`: the byte `0A` for UTF-8 and the
  single-byte encodings, `0A 00` / `00 0A` for UTF-16 LE/BE, `0A 00 00 00` / `00 00 00 0A` for
  UTF-32 LE/BE, at an offset that is a multiple of the unit). A block is a multiple of 4 bytes, so a
  unit never straddles two blocks, and a character the layout carries across an edge is never a
  newline: the engine's counts and the layout's blocks agree.
- **4 bytes a block:** the counts of a 1 GiB value are 64 KiB, one window. The op is streaming and
  seekable (output `[4b, 4b + 4)` is input block _b_), so a window of counts starts at its first
  block.
- **The page** (`use-line-index.ts`) asks the counts in order from block 0, 1,024 blocks (64 MiB of
  the value) a request, at a priority under the visible windows, and keeps their sums: newlines before
  block _b_. A row that starts a line in block _b_ is line `1 + before(b) + its newlines before it in
the block`. A value whose size is known is counted to its last block; a stream, until its counts
  end. A new value, or the same one in another encoding, starts the counts again: they belong to the hidden
  op's value key (the engine's cache makes an unchanged value's counts a hit).
- **While a block's count isn't known** (a large value early on), its lines show their byte offset
  (`0x…`, dimmer) in place of a number, and the bar says so (`0x…`, with the reason on hover). Go to
  line waits for the count to reach the line.
- **Proved in Chrome Beta** against Node, which reads the whole file itself: a 10 MiB UTF-8 text
  (42,874 lines, through Decode text) and a 10 MiB Windows-1253 text (172,891 lines, as bytes with
  the monitor's selector), at the start, Go to line, the middle by offset and the end: every
  numbered row's line, byte offset and text are Node's.
- **No total that isn't one**. A Text view wired to a record showed "1 line": the
  engine refused the index's wire (a `record` into a `bytes` input, `graphTypeMismatch`), the
  unwired op answered no counts, and the page took a short answer for the value's end. Now:
  - a record gets no index (it draws no text, below);
  - for a value whose size is known, an answer that stops before its last block isn't its end
    (`answerEnds`: the index had nothing to count yet): it's asked again (5 times, 200 ms apart)
    and the bar shows no total meanwhile;
  - counts that ended before the size was known, short of it, go on once it is;
  - the bar shows a total only once the size is known (a new file opening showed "1 line" for a
    few milliseconds).

  Proved in Chrome Beta on the compose-like file as bytes (113 lines), a typed text (4 lines) and a
  10 MiB text (137,623 lines, counted in the scenario from the text itself).

### A record's preview and a Text view on a record

A record keeps its input's bytes, so a Tree view's row can mark its range: that's internal. What
the strip and a Text view show is the record as its JSON, what a Tree view reads
(`features/nodes/record-json.ts`; `engine/graph-glue.ts`, `recordJsonId`: a hidden Format JSON,
minified, bytes items as Base64, on each op's record output and on each record a Text view shows;
the engine runs it only when one of them asks).

- **The strip's preview:** the JSON's size and its first line (Detect encoding's Candidates:
  "90 B `[{"encoding":"utf-8","score":100…`"), the record's format and items on the size's hover.
  Before, it was the record's own bytes, its input followed by its members' block ("353 B
  GroÃ«ten"encoding":"utf-8","sc…"). A count the strip says (Find all's and Find bytes' Matches,
  Query) keeps its room as a size does, the JSON after it.
- **A Text view on a record shows the same JSON text** (UTF-8, locked), with its line index and
  its tools, as any text. Before, a record's view drew no text (below), and on an
  output that isn't its node's first (Detect encoding's Candidates; Find bytes' Matches had the
  same) it stayed on _Reading…_ for ever: the record's facts were read from the node's first
  output (Encoding's 5 bytes), so no trailer came. `useRecordFacts` now reads the record's own
  port, in the Hex view and the input rows too. Find all's Matches is its node's first output, so
  its views weren't stuck.
- **XML and HTML** have no single JSON form: Format JSON refuses them, and the strip and the
  views say what the record is, as below. No view waits for ever: one that can't show a value says
  why.

### A record in a Hex or Text view

`features/nodes/record-in-view.tsx`, `record-facts.ts`. A Text view shows a record's JSON (above);
what follows is the Hex view's, and an XML or HTML record's in either view. A `record` (a parser's
output, a Query's, a record pin's) isn't text: its bytes are the text it was parsed from, then its
index, and a Query's or a record pin's record carries the whole source. Shown as bytes or text, the
source would pass for the value, and the index would follow it as noise.

- **The view draws no bytes.** In their place, one quiet line in the view's own style (the empty
  view's): "Parsed YAML: 214 items from 3.2 KiB of text" (the trailer's format, item count and
  items' offset), for a Query's result "12 matches" (its root's count). Its hover says why: a
  parsed tree isn't text.
- **Two actions** under it: **Tree view** and **Format JSON**, each added beside the view
  (`findFreeNear`, to its right, in the visible area when there's room) and wired from the output
  the view is wired from.
- **The bar:** the record's chip (below). The tools for bytes (the encoding picker, locate, the jumps
  to the start and the end, Copy) are hidden while the view shows a record (greyed, they
  looked like tools that did nothing), and come back with a bytes or text wire. No windows are asked
  and no line index is added.
- **An XML record** has one action, Tree view: XML has no single JSON form, so Format
  JSON isn't offered.
- **Read with one window:** the record's last 96 bytes, its trailer and, before it, its root (the
  last item a parser or a Query writes). A root that isn't the last item gives no match count.

**A record's size chip**, wherever its size would show (the parser's result strip, a Hex or Text
view's bar, an op's input row such as Query's or Format JSON's): its format and items, "YAML ·
214 items" (a Query's result: "12 matches"); the hover gives the sizes, "3.2 KiB of text, 6.6 KiB in
all". The strip's preview, the start of the text, stays. The Tree view's bar keeps its format chip
and the text's size, and counts **items** too (it said "values"), one word everywhere.


- **Proved in Chrome Beta** at 100 % and 200 %: Parse YAML (a compose-like file in a File node),
  Parse JSON and Parse TOML into a Hex view, Parse YAML into a Text view, a Query's result into
  both; the actions; the strip's chip and its hover open.

### The Tree monitor

`features/nodes/tree-monitor-node/`, `features/tree/`. A `record` (a parser's
output, a Query's, or a record pin's) folded, with its pins. Like the other monitors it never receives the
value: it reads the record's layout through ordinary windows (ENGINE.md, "Records").

- **The reads** (`use-record.ts`): the value's size, then the 64-byte trailer at its end; items a
  page at a time (256 items, 8 KiB), the pages the rows on screen fall in; the source bytes the
  rows show (a name, a scalar's first 120 bytes) in 4 KiB blocks, runs of missing blocks asked as
  one window. At most 1024 pages and 2048 blocks are kept. A container's children are side by side
  in the record, so the child _k_ of an item is item `first + k`, known without its siblings.
- **The rows** (`tree-rows.ts`): worked out from the open containers alone, never listed. An open
  container takes 1 + its children's rows, and only its open children add more, so the row _r_ is
  found by walking the open containers: a million-item array open is one entry. The root (`$`) is
  row 0 and starts open.
- **The view** (`tree-view.tsx`): DOM rows, only the ones on screen; a row is the fold, the name
  (an object's member) or the index (an array's item), and the value: a string's start (its escapes
  read, line breaks and tabs drawn as ⏎ and →), a number as written, true, false, null, or a
  container's count. A name a later member shadows is struck through, with the reason on hover; a
  string with a lone surrogate says it reads as U+FFFD. The name takes the width it needs; the
  value takes the rest. When the row is too narrow the value gives way first, down to a readable
  minimum (10 characters, or its own text when shorter: the value's `width` is its flex item's
  automatic minimum), then the name is cut. Both end with "…" when cut and show whole in a hover
  text (`CutHint`, `ui/controls/hint-tooltip`: after the hover delay, or at once on the row the keys
  selected; at most 300 characters, then "…"). The canvas and the sidebar draw the same rows. The scrollbar is the view's own (a row
  index, not a tall element: a million rows at 20 px would pass the browser's element height), so
  the middle of a million-item array is one drag or one click on the track.
- **Long arrays** are in the scroll range whole: their rows load by page as they come on screen
  (a row not read yet says _Loading…_). There's no "N more" row: scrolling, the scrollbar and the
  keys reach any item at once.
- **Keys** (the view is focused by a click): Up and Down move the selection, Right opens a
  container (or goes to its first child), Left closes it (or goes to the parent), Home and End,
  Page Up and Page Down. The selection stays on screen. A double-click opens or closes a row.
- **The footer:** the selected row's normalized path (RFC 9535 2.7: `$['users'][1]['name']`, its
  escapes as 2.7 says) with Copy, and its bytes: length and offset in the parsed value (a value an
  op wrote into a built record says it isn't in the input instead: "A built record", below). A copy's
  note ("Value copied", "Too large to copy") takes the bytes' place for a moment.
- **Row actions and full values.** Use the ellipsis on a hovered or selected row, right-click,
  or press Shift+F10. **View full value** opens a selectable reader for the full key and typed
  value. Long text is read on demand in pages, including text beyond the copy limit. The menu
  and reader hold the row's source version so a later edit cannot reuse its byte offsets.
  The selected row remains available to Shift+F10 and Ctrl+C when scrolled off screen. The reader
  stays at its opening position during Tree scrolling. Escape or a click outside returns focus
  to the Tree when no other control has taken it.
- **Copying.** Ctrl+C (Cmd+C) copies the selected value. **Copy key and value** joins a member's
  full key or markup name, a newline, and the same text as **Copy value**. Line breaks in the
  value are kept. **Copy as JSON** or **Copy as written**, the path, and the Query group are
  also on the row menu. The 16 MiB cap applies to the combined text. For a built record such
  as Parse P-list's, the reader and copy actions can generate bounded, indented JSON from the
  container's items. NaN and infinity are reported when JSON cannot represent them. A blocked
  text clipboard is reported in the menu and the selectable reader remains available. When the
  initial gesture loses activation or focus, the prepared text offers a fresh Copy action.
  All clipboard writers share the same refusal and retry rules, with separate text and image
  capabilities.
- **Icon hints.** An ellipsis for more actions, a close cross, and a fold chevron are clear
  from their place and use accessible names without hover tooltips. Use an anchored hint when
  an icon needs words, such as a sidebar pin that keeps a tab across sessions.
- **A new value** (an edit upstream): the old rows stay as a stale layer until the new trailer and
  the rows' items are read, or 1 s (as the hex monitor's: no blank frame). A value replaced before
  its own rows were read leaves the rows shown as they are, and its second starts anew, so values that come
  fast never blank the tree. The bar's "…" comes after 300 ms, with the dim. What was open
  is opened again by position (`use-open-tree.ts`): the same shape opens the same rows.
- **The polish of the other monitors:** the dark monitor header with the monitor's icon, the bar with
  the size and the values' count, the corner resize (at least 340 × 200; the rows follow the drag,
  the rows it uncovers are read once it settles), the input port anchored to the bar.
- **Proved in Chrome Beta** at 100 % and 200 %: a common case (Base64 of a
  JSON, Base64 decode, Parse JSON, the Tree view, beside a hex view); the keys; 16 edits upstream
  80 ms apart drew 108 frames, none blank, the last value shown; a 101 MiB file of 9,000,006
  values: parsed and shown in 2.0 s, `users` (1,000,000 items) open in 75 ms, its middle in 79 ms.

#### A built record

**A parser's record** (Parse JSON, YAML, TOML, XML, HTML) indexes the text it parsed: its source is
that text. **A built record** is one an op writes about its input: Parse media, List archive
(Entries, Archive), Strings, Find bytes and Find all (Matches), Detect encoding (Candidates). Its
source is the whole input, then a block of the values the op wrote as JSON text
(`record/tree_record.h`, `match_record.h`). Before, the bar called it JSON and gave the input's size:
a 2.5 MiB JPEG's record said "JSON 2.5 MiB" where Parse media's port said 6.1 KiB.

- **How the page knows** (`features/tree/record-origin.ts`): the trailer's `TRAILER_SCATTERED`
  flag. Both builders set it, no parser does, and a Query's or a pin's record of a built record
  keeps it (`writeSubRecord`). No op's output changed, so no op's version did.
- **The bar** (`BuiltBar` in `built-bar.tsx`, its facts from `use-record-origin.ts`):
  - **the chip is the op's name** ("Parse media", "List archive", "Strings"), its hover saying the
    tree is the op's words about its input, not text read from it. Why the op, not the source's
    format or "Record": the record's names and shape are the op's (`exif`, `entries`, `start`,
    `end`), so the op says where they're explained; the source's format belongs with its size; and
    "Record" says nothing a Tree view doesn't. Through a Query or a pin, the op is found by walking
    back to the builder (`recordOrigin`); when none is found the chip says "Record";
  - **the size is the record's own**, its JSON's: the number its port shows (the hidden Format
    JSON's, `useRecordJson`); none while it isn't known (a pin's record has no Format JSON);
  - **its source in words:** "from 2.5 MiB of JPEG": the input's size, and the format as the op
    names it (Parse media's _Format_ output, as its Format values name it: JPEG, PNG, WebP, HEIC;
    List archive's chosen format, or the one Detect found: ZIP, tar (ustar), 7z). An op that names
    none says "of input", or "of text" on a text.
- **"Its bytes" for a value the op wrote:** a value whose range is past the input's end (a warning,
  a name, a computed field: two bytes of the block, or its JSON text there) says **"Not in the
  input: Parse media wrote it"**, its hover saying why, and selecting it marks nothing in a Hex view
  of the input (it clears this view's mark). A value whose bytes are in the input (an EXIF entry, a
  chunk, a match) keeps its range and marks it as before. The input's size is its port's, read by
  one window (`usePortHead`); until it's known, nothing changes.
- **The record chip elsewhere** (a Hex or Text view on a record, the strip's hover): a built
  record is "Record · N items", and its hover gives its size in all, never "of text".
- **Parse JSON, XML, YAML, TOML and HTML** are as before: the format chip and the parsed text's
  size (Jest, and Chrome Beta's Parse JSON bar beside the build before).

#### YAML and TOML

The same view reads Parse YAML's and Parse TOML's records (ENGINE.md, "YAML and TOML in the
layout"); the record's trailer says its format.

- **The bar** names the format (a quiet `YAML`, `TOML` chip; none for JSON), and for a YAML file
  of several documents read with Document: First, "document 1 of 3": the rest are one parameter
  away. The parsers' hover in the picker and Tree view's empty texts name all three.
- **Values read by their format:** a YAML plain, quoted or block scalar, a TOML basic or literal
  string, each with its own escapes and folding (`record/scalar-text.ts`, the C++ reader's twin,
  both proved by `scalar-text-vectors.json`); `True`, `~`, `0x1F`, `.inf` show as written.
- **A date-time** (TOML) is drawn as one, not as a string: its text with no quotes, in a colour
  of its own; its hover says which of the four (offset date-time, local date-time, local date,
  local time).
- **An alias** shows as `*name → value`: its anchor's name, an arrow, then the anchor's value (a
  scalar's start, a container's count). It opens as its anchor does, its children the anchor's (a
  row's path goes through the alias: `$.prod.db.host`, which Query and the pins follow too).
- **Tags and anchors** are quiet chips after the value (`!custom`, `&base`), never in its colour.
- **A complex key** (a mapping or a sequence as a name) shows its source text as the name, its
  hover saying so; its row has no pin button and no Query entries (JSONPath can't name it), and
  its value can't be copied as JSON.
- **Copy** (the copy menu): Copy value reads the value by its format (a YAML block scalar its
  folded text); **Copy as written** (in place of Copy as JSON) gives the item's own source bytes;
  Copy key the name read by its format.
- **The pins, Query and completion** work on every format (JSONPath on the record); a pin by key
  reads its key's value by format, and a row's queries write its literal from its value (`True`
  as `true`, `0x1F` as `31`, a string quoted).
- **A parser's error** marks its byte: a hex or text monitor showing the bytes the parser read
  marks the error's offset (`parse-error-highlight.ts`), as a selected row's range is marked, for
  Parse JSON too.
- **Proved in Chrome Beta** at 100 % and 200 %: a compose-like YAML file
  (anchors, an alias, a block scalar, a tag) and a pyproject-like TOML file to the Tree view with a
  pin and a Query; YAML → Format JSON; a parse error with its line and column, its byte marked in
  the hex view; a wire from a `.yaml` Input dropped on a Tree view inserting Parse YAML.

#### XML

Parse XML's records (ENGINE.md, "XML in the layout"): XML's own nodes, not mapped onto JSON's.

- **The rows:** the root is `/` "the document"; an **element** row reads its start tag,
  `<book id="42">` (its white space as one space, cut at the row's end), and a leaf element its
  text after it, `<version> 1.4.2`; its **attributes** are its first children, `@id = "42"` (one the
  DTD supplied says so on hover; `xmlns` declarations show as `@xmlns` rows); a **text** row shows
  its text, quoted where it has white space at an end; a **CDATA** section is marked with a quiet
  chip; a **comment**, a **processing instruction** and the **doctype** are quiet rows (grey,
  italic, as written). The format chip says `XML`.
- **White space between elements** (a text of white space only) is hidden by default: it takes no
  row (`tree-rows.ts`'s `shown`: an open node lists the children it shows; a path keeps the
  children's own positions, so pins and the selection don't move). The row menu's **Show the white
  space between elements** shows it (and Hide hides it again); worked out per open element once its
  children's items are read (`arrange-rows.ts`), up to 65,536 children (a larger one shows its white
  space). An element just opened shows the children read so far, the rest as they come: no row is
  drawn that goes again. Not saved: it's the view's, as its folds are.
- **A row's path is an XPath** (`features/tree/xml-path.ts`), one node a step from the root:
  `/catalog/book[2]/title`, `/catalog/book[2]/@id`, `/p/text()[2]`, a place `[n]` among the
  siblings the step finds unless it's the only one. An unprefixed name is in the root element's
  default namespace (ENGINE.md, "XPath"), so a pom.xml's version is `/project/version`; an element
  an `xmlns` lower down puts elsewhere is `*[local-name()='x']`. The footer shows it, **Copy XPath**
  copies it (the row menu's Copy path, so named on XML; Copy key is **Copy name**). A step reads
  its siblings' names, up to 4,096 on each side: a row further along, and the doctype (not an XPath
  node), have no path.
- **Copy:** Copy value gives a node's text (an attribute's value, a text's characters, read as XML
  reads them), an element as written; Copy as written its bytes (UTF-16 decoded).
- **Parse XML's note:** when its bytes were read as UTF-8 though the XML declaration names another
  encoding (text from Decode text keeps its old declaration), its strip shows a quiet note after
  the record's chip, "Declared ISO-8859-1, read as UTF-8", the name as written (from the record's
  trailer, the same window as the chip); the hover repeats it and says why. A declaration of UTF-8,
  none, or UTF-16 with its BOM, shows none.
- **Pins:** the pin button pins the row's XPath; its type by the node (an element with elements in
  it a record, else text). In a repeated element (a step with a place) the ask offers **by key**:
  an id-like attribute or child element of that element, `/catalog/book[@id='42']/title`,
  preselected when no neighbour (16 on each side) has the same key. The path field takes XPath,
  checked by the engine's own parser as it's typed (`record.path.check`'s _language_: `xpath`), its
  mistake underlined where it is.
- **Proved in Chrome Beta** at 100 % and 200 %: a pom.xml-like file to the
  Tree view, the pin the tree writes on `/project/version` ("1.4.2"), the footer's XPath, the row
  menu (Copy XPath, the XPath queries with their counts, the white space toggle: 13 rows, 21 shown,
  13 again); Query `//dependency[scope='test']/artifactId` (2 matches); an SVG-like file's
  `count(//*[local-name()='path'])` (a tree of one item: 3); a parse error marked at its byte in a
  Hex view of the input; billion laughs refused with its reason; the record line in Text and Hex
  views with their byte tools hidden; Parse XML's note on an ISO-8859-1 declaration read as UTF-8.

#### HTML

Parse HTML's records (ENGINE.md, "HTML in the layout"): XML's kinds as a browser builds the tree,
so the Tree view shows them as XML's (above), with these differences.

- **The rows:** an element row reads its start tag as written (`<a href="/about">`; an HTML
  element's name is lowercase in the tree, its row shows what the source says), its text after it
  when its only child is a text where its bytes are (`<td> 3`); its attributes as `@href` rows;
  text, comment, processing instruction and doctype rows as XML's; a CDATA section (SVG's,
  MathML's) marked. White space between elements is hidden by default, the row menu's toggle shows
  it, as on XML. The format chip says `HTML`.
- **Marks** (`HtmlMarks` in `xml-row-content.tsx`): quiet dashed chips at the row's end, each with its
  hover: **implied** on an element the source doesn't write (`<html>`, `<head>`, `<body>`,
  `<tbody>`, ... its name in the tree, no bytes: selecting it marks nothing in a Hex view);
  **moved** on a node the parser put away from where its bytes are (a text foster-parented before
  a table, the nodes the adoption agency re-parents); **copy** on an element the parser made again
  from a formatting element's start tag (`<b><p>x</b>`: the `b` inside the `p`); **SVG** or
  **MathML** on a foreign element.
- **A row's path is an XPath,** written as on XML (`/html/body/nav/a[2]/@href`), an SVG or
  MathML element with its prefix (`/html/body/svg:svg/svg:path`): on an HTML tree the default
  namespace is HTML's, and the prefixes `html`, `svg`, `math` and `xlink` are bound (ENGINE.md,
  "Query and the pins on HTML"). Copy XPath copies it; **Copy as CSS selector** (HTML only) copies
  its element's selector, a child combinator a step and `:nth-of-type(n)` where siblings share the
  name (`html > body > nav > a:nth-of-type(2)`; an attribute's or a text's row gives its element's).
- **Pins** pin the row's XPath, as on XML; in a repeated element the ask offers by position
  (`/html/body/nav/a[1]/@href`) or by key (`/html/body/nav/a[@id='home']/@href`). The path field
  takes XPath, checked by the engine's parser.
- **A row's queries** (the row menu's Query group): CSS first, this element (its selector), all
  like it (the same path without places), for an attribute's row the elements whose attribute has
  its value (`a[href="/about"]`), every element of its name (`a`); then the XPath ones, as XML's
  (this node, all like it, where …, everything named …). Each with its count.
- **Parse HTML's parse errors** (`html-errors-note.tsx`): HTML is never refused for being
  malformed, so the node's strip says how many errors the parser repaired, a quiet note after the
  record's chip ("2 parse errors", dotted underline). Hovering it lists the first 64 (the record's
  table, read when shown): each error's name (the HTML Standard's for the tokenizer's, BitsMixer's
  for the tree construction's, said on hover) and its line, column and byte, "and N more" past
  them. Clicking one marks its byte in the hex and text monitors of the parser's input (the
  highlight store's range, as a parser's own error is marked). The note after the chip
  for a `<meta charset>` read as UTF-8 is Parse XML's ("Declared windows-1252, read as UTF-8").
- **Highlighting:** an HTML record's offsets are its input's, as JSON's are, so a selected row
  marks its bytes in a Hex view of Parse HTML's input (the parsers in "Highlighting" below).
- **A dropped wire** (insert-parse.ts): a name ending in `.html` or `.htm` inserts Parse HTML
  (`.xhtml` stays XML), else text that starts, after white space and a BOM, with `<!doctype html`
  or `<html`, ignoring case; checked before XML's look at the first bytes.
- **Proved in Chrome Beta** at 100 % and 200 % (15 checks each, no console
  warning or error): a page with a nav, a table without `<tbody>` and with stray text, an unclosed
  `<p>` and a stray `</span>` dropped on a Tree view (Parse HTML inserted, `HTML`, the implied
  tbody, the moved text, "2 parse errors"); the list on hover and the `</span>`'s byte marked in a
  Hex view; Query `table tr:nth-child(odd) td:last-child` (1 match) and `//a/@href` (2, in a Tree
  view); a pin on an href by its key; a windows-1252 page refused with the way round it, then
  through Decode text (the note, "Café" in the title); the Comments output (2) in a Tree view.

#### Fields: Read PQ key

The same view reads a Fields record (format 8, ENGINE.md, "Fields in the layout"), Read PQ key's
and Read format's: each row is a field a format description read, and its value is a range of the
input.

- **The value** is read by the field's type (`fields-text.ts`, the engine's twin): an integer as
  its decimal (a u64 whole, never cut at 2^53) with its hex after it from 10 up, `6592 (0x19c0)`,
  `9`; a float as its shortest text, text quoted, plain bytes in hex, unquoted (`a496f9c16d55…`). A
  container shows its count, as JSON's.
- **Enums and flags** (`fieldIntegerWords`): an enum's value in hex with its name, `0x8 (deflate)`,
  or `0x1234 (unknown)` for one the table doesn't name; flags in hex with the names of the bits
  set, `0x22 (executable_image | large_address_aware)`, a bit with no name in hex
  (`0x62 (… | 0x40)`). A signed field's value is read unsigned at its width there. The tables are
  read once a view shows a Fields record that has any (`use-record.ts`, `wantFieldTables`: the directory, the
  heads, the entries, then the names they point at, each up to 1 MiB); until they're here a row
  shows the hex alone. The words are the view's: _Copy_ of a row gives the JSON number (`8`), and a
  Query and a pin see the number, a pin's kind staying the field's.
- **Its bytes, quietly:** after the value, each row with bytes in the input shows its offset and
  length in a quiet, smaller type (`0x30 · 3,200 B`, `fieldRangeText`), its hover saying "Its bytes
  in the input: from byte 48, 3,200 bytes"; a row the parse stopped inside (partial) shows it
  amber. The value gives way first when the row is narrow, as before; the range is never cut.
- **A bit field** (an integer read as its bits, ENGINE.md's "Bit fields": PE's section
  characteristics, ELF's `st_info`) is a row of its own under its integer's row, whose range is the
  integer's: its value is its bits alone (`0x5 (align_16bytes)`, its enum's or flags' words as any
  integer's), and its range the bytes that hold them, with the bits after it, counted from the
  lowest of those bytes' integer: `0x1a4 · 2 B · bits 4–15`, `0x40 · 1 B · bit 3`; its hover "A bit
  field: 12 bits from bit 4 of the integer in its bytes (from byte 420, 2 bytes)". Its click marks
  those bytes in a Hex view, as any row's.
- **Computed rows** (a description's `let`: Read PQ key's `k`, `parameter_set`, and each kind's
  own) have no bytes: they show a quiet `computed` chip instead of the range, its hover "Worked out
  from other fields, not read from the input: selecting it marks nothing in a Hex view". Their
  footer says "Not in the input: Read PQ key wrote it", as a built record's own values do ("A
  built record" above). A description lists them first, before the fields read.
- **The bar** is a built record's: the chip is "Read PQ key", the source "from 3.2 KiB of ML-DSA
  signature" (the input's size and the Kind, as the op's texts name it).
- **Highlighting:** Read PQ key is a parser (it isn't `ownBytes`), so a selected row marks the
  part's bytes in a Hex view of the key, and the root marks the whole key. A click in that Hex view
  selects the field there ("Highlighting" below): a struct's members are looked through in order,
  past the computed rows, so the field found is the one whose range holds the byte
  (`locate.ts`); an array with nothing read `at` an offset inside is searched by halves. When no
  member's range holds the byte, the members marked as holding a field read at an offset
  (`kFieldHoldsAt`: a ZIP's central directory and its entries) are each looked inside, items read
  4,096 at a time (one engine request each; an item of a page already read is taken without
  waiting, and only its range and style are read from its bytes unless the walk takes it): a click on a local header's byte selects that field, though the local header is
  under its central directory entry. Such fields can overlap, so the smallest field found wins, the
  first of those as small, and the look stops at a field of 1 byte, as nothing smaller holds the
  byte: a PE section's data holds its import table, and a click on a DLL's name
  selects `imports[n].name`, not the section's data. An unstripped library's symbols each hold a
  name read at an offset, so a click outside them still looks inside every symbol: 50,893 symbols
  in a 118 MiB library (400,000 items) answer in 0.14 to 0.2 s in Chrome (0.5 s with items read
  512 at a time and each decoded). An integer's bit fields overlap too (each one's
  range is the whole bytes that hold its bits): the click selects the bit field with bits in the
  clicked byte, the one of fewest bits when several have some, and the integer when none has. In a
  PE section's `characteristics { 20 flags; 4 align; 8 memory; }`, its third byte selects `align`
  and its fourth `memory`. A computed row marks nothing. A Query's matches over the
  record (`$.*`) keep their root synthetic: it shows no range, a Hex click selects the match there,
  and Kinds gives each match's kind.
- **Pins** as JSON's, by the field's type (`pin-model.ts`, `typeOfItem`): an integer a `number`
  (its chip `int64`), text `text`, plain bytes `bytes` (its chip "raw bytes": the part's own
  bytes, zero copy), a struct a `record` (its chip "tree"), an array a `list` of its first item's
  type. A bytes or tree pin's preview is its start as text when it reads as text, else in hex
  (`a496f9c16d5525…`): a Fields record starts with its binary input. _Raw bytes_ works on every
  row, containers too: each has its range, the root's the whole key. A computed value has none, so
  a pin on one gives its number, and _raw bytes_ is refused in words: "Not in the input: the path
  finds a JSON number the op wrote about its input …".
- **Proved in Chrome Beta** at 100 %, by real input: ML-KEM-768 key generation into Read PQ key
  into a Tree view; ρ selected marks its 32 bytes in a Hex view of the key; a click inside t̂ in
  the Hex view selects t̂; ρ pinned and wired to a Hex view gives its 32 bytes. The same for an
  ML-DSA-65 signature: c̃, z and h marked and found, c̃ pinned (48 bytes), the root pinned as raw
  bytes (the 3,309-byte signature), the computed `l` pinned as `int64` 5 and refused as raw bytes.
  A wrong size is refused in the op's words: "An ML-KEM encapsulation key is 800, 1,184 or 1,568
  bytes (ML-KEM-512, -768 or -1024); this is 3,309".

### Pins

A pin gives a value of the tree out on a port (the plan's "Pin lifecycle", agreed 2026-11-20).

- **Making one:** the pin button on a row (shown on hover and on the selected row). It adds a row
  to the node's **Pins** section, under the tree: its state, its name (the path's last name, or
  `users[3]` for an array's item; a double-click renames it), its path, its value's start, its
  type's chip, × (removes it and its wires), and its port at the right edge. The ports sit on the
  Pins rows, so they don't move as the tree scrolls or folds. **One set of columns**:
  the section is a grid and each row a subgrid of it, so the state, the name (as wide as the
  longest, up to 96 px, then cut with an ellipsis), the path, the value, copy, the actions (_Use the
  first_, _Make a Query_: empty on most rows, taking no room), the chip and × line up in every
  row, for record and list pins; as a flex row of its own, a longer name ("item 10" against "item
  9") would move its row's path and value. The tree marks a pinned row (a thin amber bar): a row
  whose path is a pin's, or the row a pin by key was made on while the value is the same.
- **Inside an array** the pin asks (a small popover under the row): _by position_
  (`$.users[3].name`) or _by key_ (`$.users[?@.id==42].name`). The key is the item's member named
  `id`, `_id`, `uuid`, `key`, `code`, `slug`, then `name`, `title`, `username`, `login`, `email`, or
  ending in `Id`/`_id`, with a string or number value (`pin-key.ts`); _by key_ is preselected when
  that value is unique among the item's neighbours (16 on each side: a million-item array isn't
  read whole for it). Enter takes the preselected one, Escape closes. Only the last array on the
  path is asked about; the ones above it stay by position.
- **A pin is a path, not a byte position:** re-encoding, another Base64 layer, minified or pretty
  JSON and key order don't break it.
- **Its type is fixed when it's made,** from the item: a string `text` (its escapes read), a number
  `number`, true or false `bool`, an object or an array `record` (its sub-tree, for another Tree
  view or a pin of a pin), null `bytes`. The chip changes it; _raw bytes_ (the item's own bytes,
  zero copy) fits any item with bytes in the input. An object or an array a built record
  wrote (Parse media's `tags`) has none: the pin's ⚠ says so. A number pin's chip shows its kind
  (`uint8`, `int16`, `binary64`).
- **In the engine** each pin is a hidden op (`<tree>~pin~<id>`, `record.path.<type>`, graph-glue.ts)
  wired from the record; a wire from the pin's port is that op's. The port's id is the pin's id,
  never its path, so editing the path keeps every wire. The runtime asks each pin's op a strip, as
  an op node's, and its row shows it.
- **The states** (`pin-model.ts`), each shown on the pin's row as a discreet icon, its words on
  hover; the port looks idle with no value. No state ever removes a pin, and the wires stay:

  | State            | When                                                                     | The port                       |
  | ---------------- | ------------------------------------------------------------------------ | ------------------------------ |
  | value            | the path finds one item of the pin's type                                | the value                      |
  | not in this data | the path finds nothing                                                   | no value                       |
  | no data          | no input, or the parse failed                                            | no value                       |
  | wrong kind       | the item doesn't fit the type (an integer past 1024 bits, past binary64) | no value                       |
  | several matches  | the path finds more than one                                             | no value, with _use the first_ |

  **No value** is what an unwired input gives. Whether a wire brings a value is one question,
  `wireEmpty` (`projection/ports.ts`; the page's `wireIsEmpty`, stores/ports.ts), asked for every port:
  an op's inputs and parameters, a chain's ports, a view, a Check's letter, a Report's slot. A pin
  with no value brings none, nor does a wire with a newer BinEye's converter, so the nodes after it
  say _no input_, wait, and ask again by themselves when the pin's value comes back (the runtime refreshes what the
  monitor feeds when a pin's strip answers). The engine's graph never depends on it: it's made before
  a pin answers, so a Check's row after a pin is always in it, and says the pin's own error.

- **Fix, don't re-pin:** edit the path, or drag a pin that finds nothing onto a row: the pins that
  find nothing are listed over the tree, dashed, and a drop points the pin at the row's path by
  position, keeping its id, port and wires.
- **Hex and text monitors** wired to a pin read its hidden op's value.
- **Copying a pin**: a copy button beside its value on the row's hover copies the
  value; a right-click opens the rows' copy menu. Its key is the path's last name (`$.a.name`,
  `$['a b']`; off when the path ends otherwise), its path the pin's own. Its value and JSON come
  from the pin's item, which the engine finds: while it's asked, the glue adds `<tree>~copy`
  (`record.path.bytes` with the pin's path, so the item's own bytes, zero copy) and takes it away
  after. On a built record (Parse P-list's, Parse media's) `<tree>~copy` is a Query with the pin's
  path instead: its match keeps the item's items, so Copy as JSON, and Copy value of a container,
  write JSON from them with the rows' writer (`pinBuiltCopy`, `builtJson`), and Copy value of a
  scalar gives its value as a row's does. A pin with no value has nothing to copy.
- **The type menu**: the type chip opens a menu over the canvas (a Popper at the
  page's root, as the encoding control's panel), placed by the chip and flipped above it when
  there's no room below, so a node's edge never cuts it. The current type is marked; Up and Down,
  Home and End, Enter, Escape (the focus back on the chip); a press outside closes it. The node's
  other popovers (the encoding control, the status popovers, the edit popper) were already at the
  page's root.

### JSONC, JSON5 and comments

- **Parse JSON's _Dialect_** is a segmented control (JSON, JSONC, JSON5), as Parse YAML's
  _Document_. The Tree view's format chip, the record's size chip and a record's line in a Hex or
  Text view say JSONC or JSON5 (`formatName`).
- **The Comments output:** every parser's second port. Its row says how many ("4 comments",
  `comments-strip.tsx`: the count from the output's trailer, asked again on the node's value key),
  where another output shows its strip. Wired into a Tree view it's a tree of the comments as
  strings, each selectable, pinnable, copyable and highlighted in a Hex view of the input; on XML
  it's the comment nodes. A parser can't be bypassed (its two outputs: no pair, "no input and
  output named to pass on").
- **Comment rows:** the row menu's **Show the N comments** (and **Hide**) shows the file's comments
  as quiet rows (italic, the comment as written, its first line) at their place in the file: in an
  open container, each before the first child that ends after it (`arrange-rows.ts` `notesOf`,
  `tree-rows.ts` notes: rows of their own, with no item and no path). A comment inside a closed
  container shows when it opens; one between a name and its value goes before that member. Off by
  default, not saved, never counted in the bar's items, never selected (the keys pass over them);
  their range is on hover. The table is read whole once shown (at most 65,536 comments, 1 MiB);
  in a container of more than 65,536 children they aren't placed. XML has no toggle: its comments
  are nodes, shown as the others.
- **The dropped wire:** Parse JSON gets the dialect a file's name says: `.json5` JSON5; `.jsonc`,
  `tsconfig*.json`, `jsconfig.json`, `settings.json` and a `.json` in a `.vscode` folder JSONC;
  else JSON (`dialectForName`).
- **Proved in Chrome Beta** at 100 % and 200 %: a `tsconfig.json` dropped on a
  Tree view (Parse JSON in JSONC, the chip JSONC, no comment row until the toggle, then 2 at the
  top and 4 with `compilerOptions` open, 10 items either way; "4 comments" on the port); a `.json5`
  file through Format JSON; strict JSON on it ("Comments aren't JSON: choose the JSONC or JSON5
  dialect"); a YAML file's Comments output in a Tree view (5 comments, none from a quoted scalar),
  a row selected marking its bytes in a Hex view of the input.

### The path field

A pin's path is edited in place, in its row (`path-field.tsx`): a click turns the field to an
input in the same box; Enter or a press outside ends; Escape drops the draft. A small pencil at the
path's end, on hover only, says it's editable.

- **One parser:** the draft goes to the pin drafts store (`stores/pin-drafts.ts`); the glue adds
  `<tree>~check` (`record.path.check`, no input) with it, and `use-path-check.ts` reads its answer
  after each sync: nothing (valid) or the path's error with its 1-based character position. So the
  page and the engine can't disagree on what's valid.
- **A refused path** is red, the character at its position marked, the words on hover ("Expected
  a value, a query or a function at 16; found the end"); it isn't used. The pin keeps its last
  good path meanwhile, as the number control keeps its last good value. A valid draft goes in at
  once.

### Highlighting

`stores/highlight.ts` (part 5; bitsmixer-nodes.md 5.4).

- **A row to its bytes:** the Tree monitor's selected row sets a range: its offset and length, and
  the values it's in: the record, the records a Query read (its matches share their source), and the
  bytes its parser read (a record starts with them, so the offsets are the same in all;
  `recordSources`). The parsers are every op whose spec has a `record` out of inputs that aren't
  records (`parserOpIds` in `tools/bitsmixer/ops.ts`): Parse JSON, YAML, TOML, XML (its ranges are
  its input's UTF-16 bytes for a UTF-16 input) and HTML, and any parser to come. A record output
  marked `ownBytes` (JWT Decode's and Verify's: read from base64url, or the op's own words) isn't
  over its input, so its op isn't a parser.

  Deepest-row lookups start at a Query's list of matches by its first 256
  matches, which are in the query's order, not the source's; a Fields record's own list (Read
  format's errors, in the order the parse met them) is looked through to its end, a page of items
  at a time. In a Fields record, only an array the reader read in sequence is binary-searched; any
  other container is looked through in turn. Every hex monitor showing one of them marks the range (the hex
  view's selection band) and scrolls to it when it's off screen; every text monitor selects it and
  jumps there.
- **Bytes to their row:** a click on a byte in a hex monitor showing one of them picks it; the Tree
  monitor finds the deepest row that holds it (`locate.ts`: a binary search of each container's
  children, which are in document order, about 20 item reads for a million-item array), opens the
  containers on the way and selects it. In a record its reader builds (Parse media's), sections
  named in the record's block hold the same bytes several times (a structure node, the EXIF entry
  inside it, a picture): those sections are looked inside (their children searched when their
  ranges are in the input's order, as a structure list's, else looked through a page at a time),
  and the row taken is the smallest that holds the byte; of rows as small, the deeper; of those,
  the first. A click on Orientation's value selects its EXIF entry, not the IFD0 node around it.
- **A pixel and its bytes** ("The Image view"): the pixel selected in an Image view of an `image` marks its
  bytes, the value being the output that gives the image and, for Make image, also the bytes it lays pixels
  over. The offsets of that output's other values (Decode image's palette) are their own, so a node that
  gives an image is named with its port (`outputValue`).
- **Proved in Chrome Beta** at 100 % and 200 %: "Brian" marked at Node's offset in the hex view and
  selected in the text view; a click inside "Paris" in the hex view selects
  `$['users'][2]['profile']['city']`; on the 101 MiB file a byte in the middle selects
  `$['users'][500000]['name']` in 141 ms, and the hex view scrolls there and marks it.

### The Query node

An op node (`record.path.query`, ENGINE.md "Query") with its own expression row
(`features/query/query-field.tsx`): every value a JSONPath finds in the record wired in.
**Its default follows the format**: the expression's default is empty, which
means the root of the record wired in, `$` on JSON, YAML and TOML, `/` on XML. The field shows that
root, so a new Query works on any tree with no error, and an untouched one follows a rewire (JSON
to XML: `$` becomes `/`). An expression the user wrote is the parameter's value and never changes
(typing the root itself leaves the default). **A root of the other language** is said so: `$` on
XML, "`$` at 1 is JSONPath's root; XPath's is `/` (this tree is XML)", and `/` on JSON, YAML or TOML,
"`/` at 1 is XPath's root; JSONPath's is `$`" (the field's message and the node's error).
**The way back to the default**: an empty field (or white space only) is the default,
never refused: it becomes the parameter `''` a moment after the last key (Enter or leaving the field
at once), and the field shows the root again once it's left; its placeholder is the root. The node's
menu has **Reset expression** (greyed while it's the default), which does the same.
**Query… in the Tree view's bar**: a new Query node, wired from the same record the Tree
view shows, placed beside it (`findFreeNear`) with its field focused and its root selected
(`addQuery`'s `fresh`).
**The default with the focus**: the field is focused before the record's trailer
comes, so until the format is known the field shows no root, only its placeholder ("The record's
root"), never JSON's `$` for an XML or HTML record. When the format comes, the field shows its
root and keeps it selected, focused or not, as long as the user hasn't changed the text. Only a
text the user changed (typed, an example, a completion) is ever committed: Enter or leaving an
untouched field leaves the parameter `''`. **A stored `$` on XML or HTML** (written by hand, or
kept from a JSON record wired in before) isn't changed silently: under the field, the node's
error ("`$` at 1 is JSONPath's root…") says that _Reset expression_ goes back to the root, with
that button beside it.

The language is JSONPath for JSON, YAML and TOML (the record is one shape), and **XPath 1.0 on an
XML record** (ENGINE.md, "XPath"): the field's draft is checked as XPath
(`record.path.check`'s _language_), and its hover says that an unprefixed name is in the root
element's default namespace, so `/project/version` finds a pom.xml's version. An XPath that gives a
string, a number or a bool (`count(//book)`) gives a tree of that one value, and the count 1: the
Tree view shows it as one row, the value in its colour (a number's, a string's, a bool's).

**On an HTML record** (ENGINE.md, "Query and the pins on HTML") the expression is a
**CSS selector**, or **XPath** when it starts with `/`, `(` or a function call (`count(//a)`): no
CSS selector starts that way, so there's no setting; the field's draft is checked in the language
its text says (`record.path.check`'s _language_ `css` or `xpath`), its mistake underlined where it
is (a state pseudo-class says it depends on a browser's state, a pseudo-element that it selects no
node). An empty field is the root, `/`. The examples are CSS (`a[href^="https:"]`,
`table > tbody > tr:nth-child(2n)`, `article:has(img)`, `li.item:not(.first)`) and one XPath
(`count(//a)`); the hover says which is which.

- **The field:** one line of monospace in the edge's frame (the path field's look), typed live. The
  draft is checked by the engine's own parser (`<query>~check`, `record.path.check`, as a pin's
  path is); a valid text becomes the parameter 120 ms after the last key. That change takes the
  older run's key out of the graph, so the engine cancels it between steps (a newer expression
  stops the older run).
- **A syntax error** is underlined under its character (a mirror of the text under the input, with
  the mark at the 1-based position the parser gives), its message under the field and on hover.
  The parameter keeps the last valid expression meanwhile, which keeps running. Escape puts it
  back; Enter confirms and leaves.
- **The count** beside the label: "12 matches", "0 matches" plainly, "…" while it runs (with the
  last count while a new one runs), from the `count` port (`use-query-count.ts`, asked after every
  sync). While the text is refused it says it's the last valid query's.
- **The outputs:** the count's row (its port, the number) above the strip; the strip says how many
  matches there are, not the record's first bytes (they'd be the whole source's).
- **Matches marked while the field has the focus** (`use-query-matches.ts`): the Query's output
  is read through windows (its root and its first 4,096 match items, 128 KiB at most) into the
  highlight store's `matches`. Every Tree monitor on the same offsets (`recordSources`: the record
  the Query read, through Queries and the parser down to the parsed bytes) marks the matched rows
  (a quiet teal ground and an edge mark) and opens its folds to the first; the hex and text
  monitors outline the first through the selection's range. The marks go with the focus.
- **Examples** (`query-examples.tsx`): a quiet "?" opens a popover above the canvas, one example a
  line with a short description: `$.a.b`, `$.items[*].name`, `$..id`, `$.items[0:3]`,
  `$.items[-1]`, `$.items[?@.price < 10]`, `$.items[?@.tags[0] == 'x']`. A click puts it in the
  field (Up, Down and Enter too). No link to a website: the examples work with no network. The set
  follows the format of the record wired in: for YAML a compose file's shape
  (`$.services.*.image`, `$..image`, `$.services[?@.restart == 'always']`, `$[0]` with Document:
  All), for TOML a pyproject's (`$.project.dependencies[*]`, `$..version`, `$.tool.targets[-1]`),
  for XML a catalog's in XPath (`/catalog/book/title`, `//book[price>30]/title`,
  `//book[@id='42']`, `count(//book)`, `/*/@version`, `//book[last()]`,
  `//*[local-name()='path']`).
- **Wired:** the expression's port takes `text` (a pin, an Input); the field then shows the wired
  text, not editable.

#### Completion

`features/query/completion-model.ts` (what), `query-completion.tsx` (the menu). On XML
(`xpath-completion.ts`): after `/` or `//` the element names there, read from the
matches of that plain path with `*` (`/catalog/book/` reads `/catalog/book/*`; anywhere the path
isn't plain, `//*`); after `@` the attribute names the same way; a word typed elsewhere (the start,
after an operator, `(`, `[` or `,`) offers the names, the core functions (`count(`) and the axes
(`following-sibling::`). The names are the first 256 matches' own, the most common first.
On HTML written as CSS (`css-completion.ts`): after `.` the classes the document's
elements have (`//@class`'s values, split at white space), after `#` its ids (`//@id`), after `[`
its attributes' names (`//@*`), after `:` the pseudo-classes BitsMixer takes, and a word at the
start or after a combinator, `,` or `(` its elements' names (`//*`): the completion's Query runs
these XPaths (Query on HTML takes them), the most common first. Written as XPath, XPath's.

- **After `.` or `['`:** the member names at that point, read from the data at the prefix's first
  matches (up to 32 objects, 512 members each): the 256 most common, sorted, filtered by what's
  typed (the names that start with it first, then those that hold it). Inside a filter, `@.` is the
  filtered array's items (`$.users[?@.` completes from `$.users[*]`).
- **After `[`:** `*`, `0`, `-1`, `?@.`, and for an array of objects `?@.<member>` for its first
  item's members; for an object, `*` and its members quoted.
- **A name that needs quoting** goes in as `['…']` with its escapes; the rest of a name the caret
  is in, or a `']` already typed, is replaced with it.
- **Read through the engine:** the prefix is a hidden Query op (`<query>~complete`, from the same
  record, 80 ms after the last key); its first matches and their names are read with the Tree
  view's windows (`useRecord`: pages of items, 4 KiB blocks of names). The whole record never
  comes into the page.
- **Keys:** Up and Down move; Enter, Tab or a click put the highlighted option in at the caret,
  the focus staying in the field. **The list then closes**, and the text is a
  draft like any typed one (checked, then the parameter). It opens again only when the option
  ends where a new name starts (`[?@.` then a member, `child::` then a name), never on the name
  just put in: before, it opened again on it, so the next Enter or click put the same name in
  again and the field looked as if nothing happened (`//a` with `a` offered). Escape closes the
  list and leaves the text; with no list shown, Enter confirms and leaves the field and Escape puts
  the value back, as before. On HTML, the language of each key's text decides which completion
  runs (CSS, or XPath once the text starts with `/`). It's the app's crafted menu, above the
  canvas, under the field (flipped above it near the bottom).

### Queries from the tree

For people who don't write JSONPath: each writes a raw expression the field then shows.

- **A row's menu** (the copy menu, `copy-menu.tsx`) has a Query group (`row-queries.ts`): **This
  value** (the row's path, `$.users[3].name`); **All like this** (an index on the path as `[*]`,
  one entry per index, innermost first, and one with all of them); **Where …** (for a row inside an
  object that is an array's item, with a value of its own: the array filtered by that value,
  `$.users[?@.role == 'admin']`, and the same with the row's path below it); **Everything with
  this name** (`$..name`). A string goes in single quotes with its escapes, a number as written.
  The words name no key, value or path ("All like this, every item of its array", "... of the
  array one level up"), so a long key doesn't widen the menu: the expression beside each shows
  them.
- **Each entry shows its expression and its count** before the click: while the menu is open, a
  hidden Query op per entry (`<tree>~query~<k>`) counts it. The menu item's `detail` column
  (`ui/menu`) holds them, and the menu widens for it.
- **A click** adds a Query node wired from the record the Tree view shows, placed with
  `findFreeNear` to the Tree view's right, its expression set, its field focused with the text
  selected. **When the node used last before the Tree view** (the front node besides it: BitsMixer
  has no selection of its own) is a Query wired from the same record, it gets the expression
  instead; the group's title says which ("Query: a new Query node", "Query: into Query, the one you
  used last").
- **A pin that finds several values** offers "Make it a Query" beside "use the first": a Query node
  with the pin's path. The pin stays.

**On XML** (`features/query/xml-queries.ts`): **This value** (the row's XPath);
**All like this** (its path with every place dropped, `/catalog/book/title`); **Where …** (for a
leaf element or an attribute under a repeated element: that element filtered by the row's value,
`/catalog/book[title='Solaris']`, and the same with the row's path below it); **Everything with
this name** (`//title`, `//@id`). A literal goes in single quotes, double ones when it holds an apostrophe,
`concat()` when it holds both.

### Format JSON

An op node (`format.json.format`, ENGINE.md "Format JSON"): a record (Parse JSON's, Parse YAML's,
Parse TOML's, a Query's) into JSON text (YAML → JSON and TOML → JSON; `.inf` or a complex key is
refused with its path), its style (Pretty, Minified) and, for pretty, its indent (2 spaces, 4 spaces, Tab)
as segments; the indent row shows only for pretty. Its output is `text`, for a Text view.

- **Proved in Chrome Beta** at 100 % and 200 %, a real sheet first: a right-click on `subject` →
  This value: a Query node, wired, `$.subject`, 1 match; Format JSON pretty of it into a Text view,
  equal to json-oracle's layout. On a 104 MiB file of 1,000,000 users: All like this gives 1,000,000
  matches (the menu's count in about 1.0 s, the node's then a cache hit, about 0.1 s); Where role is
  'dev' 285,714 (Python's); a filter typed over while it ran gave the newer count 1.18 s after the
  keystroke, against 1.14 s for one alone, the page's frames never more than 17 ms apart.

### Conversions: Format YAML, Format TOML, XML to JSON

Three op nodes beside Format JSON (ENGINE.md, "Conversions"), each a record in and `text` out, for
a Text view or the parser of the target (Parse YAML, Parse TOML, Parse JSON). The page needs no code
of its own for them: their rows come from the specs, their hovers from the texts.

- **Format YAML** (`format.yaml.format`): one row, _Indent_ (2 spaces, 4 spaces) as segments. Its
  hover (the picker's description) says when a string is quoted (`true`, `null`, `1.0`, `0x1F`,
  `~`, YAML 1.1's `yes`, `no`, `on`, `off`, `012`, `1_000`, dates; `: `, ` #`, an indicator first,
  spaces at an end), that a string of several lines is a literal block, that documents are written
  between `---`, and that comments, tags and anchors aren't written.
- **Format TOML** (`format.toml.format`): no parameters. Its hover gives the order (a table's
  values, then its sub-tables, then its arrays of tables), the 80-column rule for arrays, inline
  tables inside arrays, and the refusals (null, an integer past 64 bits, a root that isn't a map).
- **XML to JSON** (`record.xml.to-json`): _Convention_ (xmltodict-style, BadgerFish, JsonML) as
  segments; _Always arrays for_ (a text row: names separated by commas); _Guess numbers and
  bools_ and _Trim text_ (toggles); _Style_ and _Indent_ as Format JSON's, the indent row only for
  pretty. _Convention_'s hover says what each loses (mixed content's order in xmltodict-style and
  BadgerFish; comments, processing instructions and the doctype in all three); _Always arrays
  for_'s that JsonML has no arrays to choose. The row is hidden for JsonML, where it would do
  nothing (`visibleWhen` with `in`, xmltodict-style and BadgerFish).
- **Refusals** are the strip's error line, with the path: "The value at `$['build']['steps'][1]`
  is null, and TOML has no null"; XML or HTML into Format YAML or TOML: "Use XML to JSON first";
  JSON, YAML or TOML into XML to JSON: "This tree is JSON, not XML or HTML. Use Format JSON". Format
  JSON's own refusal of XML and HTML now names XML to JSON.
- **A UTF-16 input's line**: a parser's strip shows its record's first line from
  the source alone (the bytes before its items), read as UTF-16 when the trailer says the input
  was (Parse XML's and Parse HTML's). `RecordFacts.utf16`, `firstLine(head, size, utf16)`.
- **Proved in Chrome Beta 159** at 100 % and 200 % (16 checks each): a pom.xml through XML to JSON
  in each convention with _Always arrays for_ `dependency`, into Parse JSON and a Tree view; an HTML
  table through JsonML (_Trim text_: the cells' end tags are left out, so each cell's text runs to
  the next row with its line break); a docker-compose.yml through Format TOML and a pyproject.toml
  through Format YAML, each equal to the text written by hand; a null through Format TOML refused
  with its path; the UTF-16 lines of Parse XML and Parse HTML. No console warning or error.

### Lists

A `list<T>` (ENGINE.md, "Lists") on the sheet: its types, its wires, a node that runs per item, and
the views on a list. The page reads a list through windows, never whole: its trailer (the last 64
bytes) for its facts, then index entries and items as they're shown (`features/lists/use-list.ts`,
`list-value.ts`).

**Types on the sheet** (`stores/ports.ts`, `flowOf`, `outputTypeOf`): a wire's type is what its
output gives in this sheet, from the inputs up, by the engine's rule (`list-types.ts`'s `typing`,
the same as `Graph::computeTyping`): a list where a node runs per item, an output that follows an
input (Split, Join, Item at) or a parameter (Query's Values' _Item type_), a bypassed pair's output
its input's type. Memoised per sheet.

**Wires:**

- a `list<T>` into a port of type T connects: the node runs per item;
- a list into a port that takes a list whole (Join, Count, Item at, Format JSON, a Tree view, a Hex
  or Text view) connects;
- a mismatch is refused as before, the hint saying what the port takes and what the wire carries
  ("a list of texts"); a wire that would make an op give nothing but lists or records per item, there or
  after it, is refused with the design's words ("Split gives a list for each item, so it can't take
  a list: lists of lists come later"; a parser: "a list of records doesn't exist yet"), and so is a wire
  from an output that is left out;
- **text or a list of texts dropped on a number port** says "This takes a number; this wire
  carries text. Drop here to put Text to number between them", and the drop does: _Text to
  number_ is added left of the target and wired in between, its mark and separator to be chosen
  (`insertTextToNumber`, as a Tree view's drop adds a parser). Item at's index is today's number
  port;
- a list of texts into a bytes port shows the `UTF-8` chip, as text does;
- a list wire whose type no longer holds (an item type changed upstream) isn't sent to the engine;
  what it feeds waits as for an unplugged input.

**An output that has no value on a list** (ENGINE.md, "the lifting rule") keeps its row and its port, so that
nothing moves when a list comes or goes. The row says "no value for a list" in quiet italics, never as an error.
What stands for its node, the strip's value and the status, is then the first output that has one (`shownOutputPort`).

**The port glyph**: a list's port is its item type's own glyph, unchanged at the
anchor's centre, with a thin outline of the same shape around it, centred on the same point: a ring
around a number's dot, a square frame around a bytes square, a diamond around a bool's diamond
(`stacked`, `connection-dot.tsx`, `listOutlineShadow`; node-canvas/README.md, "Connection points"). Its
colour is the glyph's, and it fades with it while free ("Ports"). A port that takes a list whole
shows it too; a list pin's port as well. 131 drew a second glyph offset up and to the right, which
read as a broken anchor.

**The _each_ badge:** a node that runs per item shows "each · 12" beside its title, before the
status icon, quiet as Repeat's ×N; its hover says the rule ("Runs once per item: Encoded gets a
list, so this runs on each item and gives a list on each output. Single values apply to every item;
two lists pair by position and must be the same length. An item's error stops it and names the
item"). While it runs, the status's line says "URL decode: 3,412 of 10,000 items".

On an Arithmetic that adds or multiplies, with a list in A and nothing in B, the badge can be pressed
(`status/each-badge.tsx`), with the pointer or with Enter: what was meant is often the list's total.
Its popover has one line and *Use Reduce* (`putReduce`, `insert-parse.ts`). Reduce, with *By* on Sum
or Product, is put in the free place nearest under the Arithmetic. The list's wire moves to it, and so
do the Arithmetic's outgoing wires whose port takes a number. One that only takes a list stays, and
then the Arithmetic keeps the list in A as well. The Arithmetic itself stays. It's one step to undo. Nothing opens by itself, and in a
chain that can't be changed the badge only has its hover.

**A list's summary**, the same words everywhere a list is summed up (its strip, an
input row it's wired into, a wired number parameter, the Tree view's bar, a list pin's row): its
count, never bytes. "list · 12 numbers", "list · 4 texts", "list · 3 bools", and for bytes, which
have no noun of their own, "list · 4 items (bytes)"; an empty list "list · 0 texts". A list of images says the first
one's size and format too, "list · 48 images · 240 × 180 · RGBA 8", and the format gives way whole where there's
no room (`image-facts.tsx`). The items'
total size isn't said: a list made by Split points into its source, so the value's bytes aren't
its items', and their sum would need every index entry read.

**The strip** of a list output: the summary, then the first item as its type reads (a text's first
line in quotes, a number, true or false, a bytes item's first bytes as hex), and "3 skipped" when
Skip left items out, its hover listing the first 16 with why (a run per item's facts) or the first
one's position (Values). Decode image's _All frames_ says "3 damaged" for the frames that _Keep damaged_ left out. Query's _Values_ has its own strip, between Count and the matches.

**An input row with a list wired in** reads the summary in place of the port's type words ("list ·
12 numbers"). A wire's value is read from its own output (`useWiredSource`'s `value`,
`wiredSource`'s `port` and `first`): another output than the node's first (Query's Values, its
Count) by its own window.

**Item errors:** "Item 7 of 12: not Base64 at byte 5", the op's message after the item's number
(`errorText`, for any error with `item` and `items`). When the item is a range of a source (Split's
input, Chunk's, a record's source through Values as bytes, through Slice list and Reverse list),
the Hex and Text views on that source mark the item and scroll to it, as a parser's error marks its
byte (`useItemErrorHighlight`, `listSources`).

**The views on a list:**

- **The Tree view** shows it as an array of its items, an item a row (its index, its value as the
  strip reads it), a screen at a time (`list-tree.tsx`); its bar says the summary ("list · 12
  numbers"), and the footer the selected row's path, its index (`[8]`). A row picked is marked in
  the Hex and Text views of the list's source when its items are ranges of one; its copy button
  copies the item's value (a text's text, a number's digits, bytes as hex). While a new list's rows are
  read, the last one's stay, for a second at most; what is done with a row (a copy, a mark) waits for the new one. A row has the pin
  button, as a record row has (below).
- **The Hex and Text views** show one item at a time, its bytes exactly, nothing joined (Join puts
  them together), with a stepper in the bar, "‹ 7 / 12 ›", as Repeat's passes are stepped through.
  The Hex view reads the item's range of the list (`useHexWindows`' slice); the Text view reads a
  hidden Item at on the list (`<monitor>~item`, its index the stepper's, `usePinDrafts.steps`, not
  saved), so its line index counts that item's lines. A list of numbers or bools shows its item as
  one line (below). The Image view does the same (below, "The Image view").
- **On a list of images** every view that steps has the hidden Item at (`viewItemId`), as what it reads is made from
  the item: the Hex view its rows, the Entropy view their bytes, the Image view what it draws, Save a PNG.
- **A view's node and its sidebar tab show the same item:** a step in either moves both. The Hex
  and Image views share it through `useListView`'s `shared` key (`sharedListKey`: the monitor,
  and a Report slot's input), kept while either is shown; the Text view's item is its node's step
  (`usePinDrafts.steps`), which its hidden Item at takes, so both of its places read it.
- **Save on a list writes the item shown,** from the view's bar or its node's menu
  (`saveMonitorDataFromMenu`'s `item`; the menu reads the shown item, `sharedListItem`): the Hex,
  Entropy and Image views. Greyed with "No item" while the list has none.
- **The Entropy view** steps through a list's items and measures the one shown, and draws a list of
  256 numbers whole (below, "The Entropy view"). **Save to file** writes lists of images or bytes to a folder (below, "Save to file").

**Pins on a list's rows**: a row's pin button (on hover and on the selected row,
after its value, as on a record row) adds a pin named "item 8" whose path is the index, `[8]`; a
negative index counts from the end (`[-1]`, the last), as Item at's does. Its port gives that item,
of the list's item type (`flowOf` types a Tree view's pins from its input when that's a list), and
its hidden op is Item at (`list.shape.item-at`, its index from the path) where a record pin's is a
path op. In the Pins section the path is edited as a record pin's is (the pencil, a click), checked
here: an index or nothing, a bad one red with why on hover, and no hidden op until it's fixed. The
type chip shows the items' type (a number's kind once it has one, `binary64`), with nothing to
choose. An index past the list's end is the record pin's "not in this data" (Item at's
`outOfRange`), the wires staying. A pinned row has the record tree's mark at its left edge. Saved
as a record pin is: its path and type (`[8]`, `number`), so the Tree view's `kindVersion` stays 1
(2 only for a list-typed pin). "Pin a row (its pin button) to give its value out on a
port" shows under any tree whose rows can be pinned, a record's or a list's, and not while the view
shows no rows.

**Query's _Values_ and list pins:** Query's Values output and its _Item type_, _Decimal mark_,
_Group separator_, _As_ (shown for Number) and _Items that don't fit_ are its spec's rows; nothing
here is special but the strip. A Tree view's pin chip offers _list of text_, _numbers_, _bools_
and _raw bytes_ beside the single types: on an array, its items as a list (the hidden op
`record.path.list`); its row says "list · 3 numbers 1".

**The Chrome Beta proofs** (at 100 % and 200 %): a YAML file's comments through
Query `$[*]` Values as text into a Tree view; a prices.xml's `//book/price` as numbers with a
decimal comma (Skip and Stop); a log split by lines, URL decode on each, Join, a Text view, with the
each badge; a list in the Hex and Text views with their steppers; an item's error marked in the
input's Hex view; Text to number put between a list of texts and Item at's index; Count's "12", its
row "list · 12 numbers"; a pin on row 8 of 12 prices (6.95 in a Text and a Hex view, its path edited
to `[2]`, then `[20]`), Item at and Text to number showing numbers, lists of bytes and texts with
their summaries, and the port sheet.

### Numbers and bools

A `number` or a `bool` is shown as its value everywhere, never as the bytes of its internal form
(ENGINE.md, "The number value"): `utils/value-text.ts`, one formatter.

- **A number:** an integer's digits (`12`, `-3`, the whole of a 1024-bit one), a binary64 as Words
  writes one (the shortest text that reads back: `19.99`, `0.30000000000000004`, `20.0` for a whole
  one, `NaN`, `Infinity`, `-0.0`; `@shared/utils/float/text`'s `shortestText`). An adapted integer
  shows its digits alone. A chosen width adds the reading in quiet text, such as `uint8` or
  `int16`. A float shows `binary64`.
  A kind this BinEye doesn't know (2, the reserved decimal) says so.
- **A bool:** `true` or `false`.
- **Where:** output strips and hovers, input rows, wired number parameters, Tree rows and pin
  chips. List summaries show the item count and a value preview. A list's Tree rows show each
  item's own reading when its width was chosen.
- **In a Hex or Text view** (and a list's item there; `ScalarInView`): like Words'
  numbers, the value large in monospace, centred, its kind small and quiet under it (`binary64`,
  `int16`, `bool`). Its size follows the view (`scalarLayout`): as large as fits the view's width
  and height on one line, from 14 to 48 px at 100 %; a longer value (a 1024-bit integer) stays at
  14 px and wraps by characters; past the view's lines it ends in an ellipsis, its full text on
  hover. It never overflows the view. The value is selectable text (a drag selects it, the node
  doesn't move). The bytes' tools stay hidden, but the view keeps a Copy (`ScalarCopy`, in both
  views), which copies the value as shown, without its kind. The Text view's line index isn't made
  for it: the index op takes bytes, and the engine would refuse a number (`graphTypeMismatch`).
- A result keeps 132 bytes (`HEAD_BYTES`), so a number up to 1024 bits is read whole.

### The text ops

Trim, Pad text, Change case, Replace, Find all, Matches regex, Replace by regex (the _Text_
category) and Find bytes (_Bytes_), from their specs as every op is; ENGINE.md, "The text ops",
says what each does. Their hovers say a character is a code point and that no locale applies.

- **Text in:** each takes a text, so bytes go through Decode text first: dragged over its port,
  bytes are refused with the hint that says so (`decode`), and the ports' hovers say it too. The
  regex ops (and Split's pattern) take bytes as well ("Encodings 2c" below), their outputs following
  the input. On a list of texts each runs per item, with the _each_ badge; Find all and Find bytes
  don't take a list (a list and a record for each value).
- **The pattern** (the `regex` control, `features/nodes/regex-field.tsx`): one line of monospace
  in the edge's frame, as the Query node's field, typed live (the parameter a moment after the last
  key, Enter at once, Escape puts it back). A pattern RE2 refuses is the node's error: its
  character is underlined in red in the field (the error's `at`), and the message is under it,
  "RE2 doesn't support backreferences (\1 at character 7): it keeps matching linear in time…".
- **The templates:** a quiet wand button at the field's end opens a popover above the canvas (the
  Query examples' look): a title, then _Comments_ and _Data_, each template its name, its pattern
  in amber monospace (cut with an ellipsis) and the flags it sets ("with Dot matches newline").
  Its hover says what it finds and where it's simpler than its format's spec. Arrows, Enter and
  Escape work; a click fills in the pattern and sets the op's flags (Ignore case, Multi-line, Dot
  matches newline) as the template has them, all of which stay editable. The menu is
  `src-shared/regex/templates.json`, the file the engine's tests and the oracle read.
- **Several outputs** (Find all, Find bytes): each output's strip shows its own value, read by its
  own window when it isn't the node's first (`usePortHead`): _Values_ "list · 4 texts “192.0.2.10”",
  _Count_ "4 uint8", Find bytes' _Matches_ from its own record. Before, every strip of an op showed
  its first output's value (Query had its own strips; a parser's Comments had theirs). A _Matches_
  record's strip says how many, "4 matches", from the node's Count, as Query's does: the record's
  bytes start with the whole input, which would say nothing.
- **Highlighting:** Find all and Find bytes count as parsers (a record out of an input that isn't
  one), so a _Matches_ row selected in a Tree view marks its bytes in the Hex and Text views of the
  op's input (`recordSources`), as a parser's rows do. A match is an object of its `text`, `start`
  and `end` and its groups; a pin on one works as on any JSON row.
- **The fill and the characters** (Pad text's _Fill_, Trim's _Characters_, Replace's _Find_ and
  _Replace with_) are text fields; _Characters_ shows only for _These characters_
  (`visibleWhen`).

## Numbers

- **The Number input** (`features/nodes/number-input-node.tsx`, kind `input.number`, in the
  picker's _Inputs_): one number typed the calculator's way, in the calculator's own field (Words'
  `CompactNumberInput`): _Kind_ Integer or Float (a segmented control). The width chip opens an
  anchored context menu. The pill stays visible while the width chip is focused or its menu is
  open, even when the pointer crosses the bit strip. Escape returns focus to the width chip.
  Select 8 to 1024 bits to choose a width and show the sign and bit
  controls. Select _Auto width_ to adapt to the value and hide those controls. A number default or
  test value in a Chain input uses the same integer field and saves its width choice. The base chip switches
  between 10 and 16. The field also reads typed `0x`, `0b`, and `0o` prefixes and stores floats
  as binary64. A stored text in any integer form a
  number constant takes (`0x1F`, `-0x1F`, `+5`, `0b101`, `-0o7`) is an integer, its sign read apart
  from its digits. A chosen width interprets the pattern at that width. Switching to Float
  rounds to binary64, giving infinity on overflow. Switching a finite float to Integer truncates
  toward zero and adapts the width in Auto, or clamps to the chosen width's range. NaN,
  infinities and Auto results beyond 1024 bits stay Float and show a refusal below the field.
  The document keeps the
  number's text, width, reading and whether the width was chosen. The strip shows the resulting
  number from `projection/number-input.ts`.
- **A Number linked to Words** (DOCUMENT.md, `link`): _Link to Words…_ in its menu, on the desktop and outside a
  chain, opens the list of values (`words-value-picker.tsx`): the sheets of the document open in Words first,
  then of the Words documents this one is linked to, each value with its number and width, then _Another
  file…_. With no such document the file dialog opens at once. One that was never saved can't be linked to:
  its row says to save it first. A value that isn't a whole number of 8 to 1024 bits is listed disabled, with the reason. The
  search goes by the names first, then by the sheet, the file and the number. In a narrow list the file's name
    gives way before the sheet's, and the digits before the value's name.
  - The node keeps its size and its ports. Its first row says _From Words_ and the value's name, and the
    number under it is read-only, with the width and the reading it has in Words.
  - **What a link gives now is one module's to say**, `stores/linked-values.ts` (`linkAnswer`): the node, the
    engine's graph and a save all ask it. The number the node stores isn't touched by one that arrives, so
    there is no undo step and no unsaved mark; the change offers Save, as looking around does.
    `features/document/words-links.ts` reads the documents: at the open, when the window gets the focus, and
    once for all the Numbers of one document.
  - **While Words has the document open in the same window, its values there count**, saved or not, and the
    file's again once it's closed. Words gives them through one small interface, `features/tools/open-words.ts`
    (`words/open-values.ts` fills it), and it's the same document when its file is: the host says where both
    paths lead. A link that isn't allowed yet takes nothing from there either. Words' document changes at every
    step of a drag, so BitsMixer follows 100 ms after the last change, and at least twice a second meanwhile.
  - _Open in Words_, in the popover and the node's menu, shows the value's sheet and node. It opens the document
    first when Words has another one, whose unsaved changes are asked about.
  - **Its mark** in the header, and the popover it opens, are a linked file's (`status/link-model.ts`):

    | The link's document | The Number | Mark and actions |
    | --- | --- | --- |
    | is read, or open in Words | the value of now | none; from its name: _Open in Words_, _Link to another value…_, _Break link_ |
    | gives no whole number there (a division by zero, a float, one bit) | _No value_, and what it feeds waits | a dot; _Open in Words_, _Link to another value…_, _Break link_ |
    | no longer has that sheet or node | the last value | a broken link; _Open in Words_ where the sheet is still there, _Link to another value…_, _Break link_ |
    | isn't where it was | the last value | a broken link; _Locate…_, _Break link_ |
    | isn't allowed for this document yet | the last value, and nothing is read | a shield; _Allow_, _Don't read_ |
    | can't be read, or isn't a Words document | the last value | a warning; _Retry_, _Break link_, _Locate…_ where it helps |

  - _Locate…_ leads every Number linked to that document to the chosen one, in one undo step. _Break link_
    leaves an ordinary Number with the last value.
  - A linked Number in a selection that becomes a chain stays outside, as a File does, and feeds the chain.
- **The List input** (`features/nodes/list-input-node.tsx`, kind `input.list`): _Items_ (a select:
  Text, Numbers, Bools, Bytes (hex)); for numbers the reader's _Decimal mark_, _Group separator_ and
  _As_; then a field of lines, one item a line. The lines are a `data` source's text, written as an
  Input's bytes are (`setTyped`), so a large paste becomes an embedded entry on save. Lines that are in
  an entry are read back from the engine (`use-list-lines.ts`), and the field takes no typing until they are there: a
  key in an empty field would replace them all. In the
  engine's graph the node is the internal op `list.make.lines`, its text a hidden input
  `<id>~text` (`engine/graph-glue.ts`), so its strip and its errors are an op's. A line the engine
  refuses is underlined in the field (a copy of the lines under the transparent field, only that
  line's mark visible), and the strip gives the reason ("Line 4, “three”, isn't a number: …"). The
  _Items_ hover says a text with a line break can't be typed here (Split one instead).
  The field sits edge to edge in the node: no side borders or corners, a line above it (as the
  Input's bar over its face) and the strip's line under it; hovered a faint frame, editing the
  amber one, inside the edge. It scrolls under the app's scrollbar (`FlexyScrollbar`, measured
  again as the text changes), and the mark layer scrolls with the text, so the mark stays under its
  line. The node resizes from its corner as the Input does (`useCornerResize`): its width, and the
  field's height (`height` in the document, the field's own, least 3 lines and 360 px wide). Until
  its height is dragged, and again after a double click on the corner, the field grows with its
  lines, 3 to 12; either way only as far as the room above a
  node below it (the Input's `useRoomBelow`), past which it scrolls. Held short that way, a corner
  drag (the List's and the Input's) starts from the height shown and never goes past the room
  (`useCornerResize`'s `maxHeight`), so a drag up moves at once and what's released is what showed.
  With the row saying why the value is missing under it, the field has a line under it too. A press
  on the app's scrollbar never takes the focus (the picker's search, the field), and Ctrl+wheel over
  it zooms the canvas. The Chain input's list value keeps the framed, self-sizing field with its own
  grip.
- **Wired integer parameters** (ENGINE.md, "Wired integer parameters"): every size, count, offset,
  length, amount and shift has a port, faded until wired ("Ports"), as Item at's index has; a wired
  one shows the wire's number in place of the field. Out of range or a float is the node's error
  naming the parameter and the value.
- **The Math ops' operation** is a select (five or more) or a segmented control (four or fewer), as
  every enum parameter. **The picker finds each operation by its own names** (`picks` in op.json:
  `add`, `plus`, `+`; `xor`; `shl`, `<<`): while searching, an operation is an entry of its own,
  titled "ADD · Arithmetic", ranked as any entry (a title that starts with the words first), and
  picking it adds the op set to that operation (`NewNode`'s `params`). Without a search the list
  shows the ops only. Reduce's and All / Any's _By_ have their picks too ("sum", "average", "all").
- **One value on a list port that takes one per item** (Filter's Keep) is refused at the drop with
  its own words: "Keep needs one true or false per item, and this wire carries one: wire a test run
  on the same list" (`perItem` in `stores/ports.ts`).
- **The counter's delay** (`utils/use-steady-text.ts`): the Text view's line count is for
  large values. While a new value's lines are counted, the bar keeps what it showed (the last
  count, or nothing for a new source) and says "Counting lines…" only once counting has gone on for
  500 ms; between two chunks of a large value's count it doesn't blank (`use-line-index.ts` keeps
  `counting` while more is asked). Each value has its own 500 ms, also when they come fast. Stepping a list of short items shows no "Counting" at all. The
  Hex view's bar and the strips don't flash either.
- **Change case's To** has five choices (Upper, Lower, Title, Upper first, Lower first): a select,
  as UI.md's segmented control takes two to four.

## The Secret node

`features/secrets/secret-node.tsx`, kind `secret`: a password, a key or a token that the document
names and holds only when asked to, encrypted (DOCUMENT.md, "The manifest"). What is made with it is
covered by the engine (ENGINE.md, "The cover"). Its field, where it's kept and the menu are `secret-value.tsx`, which a variable
that is a secret has too.

- **The value** is in `stores/secrets.ts`, by name, and nowhere else: not in the sheet, so no undo
  step, copy, working copy or log can have it. The graph for the engine takes it from there, and an
  engine that starts again does too. Another document, a revert or a reload empties the store. A
  rename takes a typed value along.
- **Typing it:** dots from the first letter (`-webkit-text-security`, not a password field: a
  browser would offer to keep it). `EdgeField`'s `isSecret` keeps it out of a browser's form history,
  which Edge also has for fields with `autocomplete="off"`, and out of the file that Chrome opens its
  tabs from again. The eye beside it shows the letters. Copy, cut and drag do nothing until it does.
  It's taken on Enter or on leaving the field. One that isn't in the chosen form is said under the
  field, without repeating it. Set, it's a row of dots of one length for every value.
  The line under it says where the value is from and how long it's there. Without a value and with
  nothing to offer it's empty, and keeps its place: the node is as high before the value is read as after.
- **The node's menu** has _Change…_, where Escape keeps the old value, and _Forget…_, which asks.
- **A generated one** (`features/secrets/generate-value.ts`): the empty field of a text has _Generate…_ on its edge, and so has
  _Change…_. It opens the app's dialog with a password already made ([A new password](#a-new-password)), and _Use it_ gives it to
  the store as a typed one.
- **From a `.env` file** (every host, `features/secrets/secrets-file.ts` and HOST.md): the menu has _Take it from a .env
  file…_, one file for the document. The hint line says where the value is from or why the file has none, with the file's
  path in its tooltip. What is typed comes before the file's, which follows the name: a renamed Secret has what the file
  has for the new one, and a view that showed it is covered again. The store keeps the names in use alone. A value that
  changed in the file is no undo step. In a browser that asks before it reads the file again, the line has a button _Grant_. In one without
  file handles it says _From .env, until you close the document_: what was read stays, and a name that wasn't read for has the
  file chosen again once it changed.
- **Kept on this device** (desktop and VS Code, `features/secrets/device.ts`; `bmDeviceSecrets` in HOST.md, which
  `vscode-device.ts` gives the page in VS Code): what is typed comes
  first, then the file's, then this device's, then the document's own. The document gets a
  value only after _Keep on this device_ or _Use it here_, which the host records for it. A document whose Secret has a kept name says so in the hint line and asks
  nothing, and so does a locked one: _Unlock…_ is the user's press. While the `.env` file is still being read, the kept
  value waits. Why the secrets can't be opened is one sentence on the node, whose button opens Settings on the desktop. In VS Code's Restricted Mode neither is offered, and the line says why. The store asks
  the host again when a Secret with a new name comes, and when the window gets the focus.
- **Kept in the document** (every host, `features/secrets/in-document.ts`; DOCUMENT.md, "Security"): used where nothing
  is typed, nor in the `.env` file, nor on this device. The button under a typed value is _Keep_, which opens the two
  places, or names the only one there is; the node's menu has both. The document asks for a new password twice, or for
  its own while it's locked, and for nothing while it's open. It stays open until it is closed or the page is loaded
  again.
  - Opening a document asks nothing: the node says that it's locked, with _Unlock…_, which opens all of them.
  - An engine that starts again has no key (HOST.md, "The secrets in a document"). The values stay, and the password is
    asked for at the next change. What the block doesn't have yet counts as typed until then.
  - The dialog that asks for the password can remove the whole block without it, for one that is forgotten. No value
    can be left out alone, as they are encrypted together.
  - A damaged block says so, and the next value kept takes its place under a new password. A newer one is left alone.
  - When a Save can't leave out what no Secret uses, as the document is locked, the toolbar says it once for those names.
- **An Input made a secret** (`features/secrets/make-secret.ts`): _Make this a secret…_ is in the menu of an
  Input that has a value of at most 1 MiB, not inside a chain. Its dialog has the name, taken from the node's, and
  _Keep it on this device_, which asks for the master password when it has to. Where that can't be, it has _Keep it in this document, with a password_. Without an answer, or when the value can't
  be kept, the Input stays as it is. There is no undo of the step, or of one before it. What it takes out of BinEye's
  files is in DOCUMENT.md, "Security".

**A view on a covered value** (`features/secrets/view-cover.tsx`): `coverable()` wraps each view, and
while it's covered the view isn't mounted, so nothing of it can ask, copy or be found. In its place is
what it was made with, and **Show**. What was shown is in memory only (`covers.ts`), with the secrets
it was pressed for and the view's wires, so another wire or another secret covers it again. A view on
the canvas and in the sidebar are one. _Cover again_ is in the view's bar.

- **A place that asks for a value has to pass `shown`**, and only a view that the user opened may:
  `permission.test.ts` lists the files that do. Everything else says _Covered_: strips, wired
  settings, tooltips, pins, a Check's and a Diff's rows. A Check says whether it passed.
- **A Report** writes `(covered)` for such a value, so its own page isn't covered.
- **Saving** a covered value asks first. For a file that the view itself makes (a Diff's patch, a
  list's lines, counts), it is off until the view shows it.

### A new password

Where a dialog asks for a password that isn't there yet, its field is `NewPasswordField`
(`src-app/features/passwords/`): the document's and the master password, a secret's value, and each later one that
gives a field of `askFields` `generates`. A dialog that asks for the password there is has none.

- **Generate** is in the label's line. A press fills the field and its repetition and shows the password, with its strength in
  bits in the same line and a button that copies it in the box. Another press makes another. The dialog stays as large as it was.
- **The options** open in a popover beside it, and lie over the dialog (`layers.modalPopover`). A change there makes the password
  that is shown again, but never takes the place of one that was typed. They have the node's names, and a test holds them
  to its texts. When the options give no password, _Generate_ opens them, with the reason.
- **What is kept** is the options chosen last (`options-store.ts`,
  [OTHER_PERSISTED_DATA.md](../formats/OTHER_PERSISTED_DATA.md)), never a password.
- **The password** is made in the page from `crypto.getRandomValues` (ENGINE.md, "Passwords") and goes to no engine. The list
  of words is fetched once somebody wants words.

## The HTTP request node

`features/request/`, kind `request.http`: a request as it's typed, *Send*, and the reply's parts as outputs. Only the desktop's host
sends ([HOST.md, Requests](HOST.md#requests)); elsewhere *Send* is off and says so, and a saved reply works all the same.

- **Nothing is sent but by *Send*.** No run, no opening and no wire does it. Which others one press sends is below. The reply is beside the sheet (`stores/replies.ts`), so
  it's no step of undo, and a wired node reads it as an Input's value. Until there is one, what is wired to it says that it has no input.
- **The node** has the method, the address, one line for what goes with it, *Send* with two lines in every state, and the outputs. An input has a
  row once a wire or a `{{name}}` needs it; the others are behind *More inputs*. *Redirects* has one only when they
  are followed, or when it's wired.
- **The editor** is the sidebar's (`request-editor.tsx`): the rest of the request, a tab at a time. The parameters are the address's own, so
  an edit of one is an edit of the other. Its rows are the Tree node's (`tree/row-parts.tsx`), and a header's name and value are
  completed with the Query node's menu; the chevron in a cell opens all of them.
- **`{{name}}`** in any text is an input, read and edited as a Template's slots are (`request-slots.ts`). A text that would take a wired name
  away waits until the field is left.
- **A secret** comes by a wire to such a name. *Use a secret* in a row makes the Secret, its wire and the name in one step of undo, and
  what was typed there becomes its value. A reply that came for the typed text is never saved.
- **What the user put in themselves** is marked as it's typed or wired (`stores/own-requests.ts`) and told to the host before a send and with a save
  (`tell-own.ts`). What a file or an agent brought has no mark, so the host asks. The popover of the document's name
  lists the servers, each with *Remove* (`allowed-servers.tsx`).
  A variable's text is the user's once they typed it, and a secret's name in the environment that they named it in. Such a secret goes without
  a question only to a server whose texts are theirs in that same environment, or in another one that they chose for it themselves.
- **The cookies** of a reply are covered as a secret is, and go to the next request by a wire. *Keep as a secret…* makes a Secret of them.
- **The reply and the document** (`features/document/kept-replies.ts`; [DOCUMENT.md, A reply](DOCUMENT.md#a-reply)): a Request gets the name of its
  source in what is written and loses it in what is read, so neither the sheet nor the undo knows of it. A row says what wasn't
  saved. *Kept until you close the document* stands in the second line when none of it is saved. *Keep a copy of the reply*
  makes an Input of the body, and *Remove the reply…* asks, as nothing brings it back.
- **Requests that follow another one.** With a request in front, over wires and through any other nodes, a row under *Send* has *When I
  press Send* or *After Login* (`when-row.tsx`). What a press sends, and after what, is `projection/request-press.ts`, by the wires and that
  choice alone. `press.ts` runs it: those side by side at once, each at its turn by the sheet as it is then. An error, a *Cancel*, a *no* to
  the question or a status of 400 or more stops those after it, which say so by name. The list is made at the press, and a request is in one
  press at a time. Another sheet or document ends what still waits; a chain opened on the same sheet doesn't.
- **What is sent is of the last reply** (`prepare.ts`): after the last edit has reached the engine, each output that goes into the request is
  read to its end, and all of it again when the graph changed meanwhile. The results that the page shows say nothing of that, as they can
  be of the values before.
- ***Send*'s menu** is the toolbar's split button with the node's button in it (`SplitButton`, `look`). Its arrow is there only when others follow or
  are in front, and not while it's *Cancel*, which has the width of both.
- **That the request changed after its reply** is the comparison of two keys (`requestKey` in `send.ts`): what would be sent, with the wires and the
  secrets by their names.

## The Variables node

`features/variables/`, kind `variables`: a group of the document's variables ([DOCUMENT.md, Variables](DOCUMENT.md#variables)), its
rows edited on the node, each with its output. The group is the document's, as a chain is: every node of it, on any sheet, and the
sidebar's tab show the same.

- **The rows** (`variable-rows.tsx`) are one component for the node and the tab, of the HTTP request's cells (`features/rows/`). The last
  one is empty: a name typed there makes a variable, and a value typed before its name waits for it in the row. A name that can't be
  taken keeps the field's draft, with the reason under the row. Of two variables with one name the second says that the other is used.
- **The environment** has a list once there are several, or when the node has one of its own (*Always show this environment*). A pin beside it
  then gives the node the document's again. A choice is the document's, or that node's. *New environment…* copies the one shown, and is the one shown after. No choice sends anything.
- **A value that is typed** shows in every other place at once (`draft.ts`), and the engine and the undo get it at a pause, as in the
  other fields: a step is a pause, not a letter.
- **Adding one.** The store makes the node with its new group in one step (`setGroupMaker` in `stores/sheet-store.ts`), and the
  first name has the caret (`add-picked.ts`). A name of the node's title, by F2, a double click or *Rename group…*, is the group's.
- **In the picker** a section has the groups of the document, after the monitors: a click or a drag adds a node of one, and its menu edits,
  renames and deletes it. The section's *+* makes a group and asks for its name in the sidebar's tab, and its *⋯* opens that tab. Without a group there is no section.
- **The sidebar's tab** (`VARIABLES_TAB` in `sidebar.ts`) has no node behind it. It comes along to another sheet of the document while it's the
  one shown, in the panel and in its own window.
- **A value that is a secret** (`secret-cell.tsx`) has the secret's name in its place, with a quiet word while it has no value. A press
  opens a popover with the Secret node's own parts and menu (`features/secrets/secret-value.tsx`). *Use a secret* in the row's menu has
  the document's secrets and *New secret…*, which offers a name made of the environment's and the variable's (`variable-secret.ts`). A text that becomes
  a secret's value is gone from BinEye as with *Make this a secret…*: the steps of undo, the replies it was sent for, a copy of its nodes. The same text in
  another environment stays, and the dialog says so. *Use a plain value* takes the name away, which is one step; the value goes with the last
  thing that names the secret.
- **What asks** (`variables-actions.ts`): deleting a group, and removing a variable that is used or has a value, with how often it's used and
  where; removing an environment.
- **By name.** An unwired `{{name}}` or slot shows the variable's value at its port, and its group and environment in the hover (`named-values.ts`).
  The address of a request is filled in with them in its hover, and under the field in the sidebar's editor. While a name is typed after its
  opening braces, `use-name-offers.tsx` in `features/completion/` offers the document's.
- **What can't be read**, a newer or damaged `variables`, a group or an environment that is gone, is one sentence in the node's place, with nothing to
  edit. A value from a newer BinEye can't be typed over.

Jest: `variables-node.test.tsx`, `variables-actions.test.tsx`, `named-values.test.tsx`, `stores/variables.model.test.ts`,
`features/secrets/environment-secrets.test.ts`.

## The Tree node

The picker's **Tree** in Records builds a record. Object rows have keys and array rows show their
indices. The first line holds the cells and the row actions. The actions appear at the right on
hover, selection or keyboard focus. A second line appears only for rules. Rows share the Tree
view's full-width hover and selection styling. Text takes line breaks with Shift+Enter or paste
and displays them as `↵`. Empty Text shows `empty`. Number keeps its JSON spelling.

- Drag an output wire to the **key** or **value** socket. A drop on the corresponding cell also
  connects it. A lit socket takes precedence over the cell under the pointer. Drop on the root or
  empty outline to append a wired value. For an Object, the new key uses the output label or source
  node title, numbered if needed.
- Sockets are visible before wiring. Members of an object have a key socket. Leaf rows, including
  empty Objects and Arrays, have a value socket. A populated container takes its value from its
  children. Key and value sockets stack along the left edge, with the key above the value. Wires
  from folded rows share one marker on the fold. Wires from scrolled-away rows share a marker at
  the corresponding viewport edge. Each marker shows its wire count and lists the cells on hover.
  The outline runs from the header to the result strip without vertical padding. The edge markers
  sit outside the scrolling outline. Free sockets are shown on visible rows. The record output
  is on the right at the result strip.
- A wired cell shows its source. Its × restores the literal. The kind chip shows the incoming
  type for a wired value. Removing the wire or its source also restores the literal and keeps the
  row’s bytes rule. Undo restores the wire and the wired cell together. Click before or after the source chip to include it in text, for
  example `user-${value}`. A value containing just its chip uses the input's type. The available
  words are `${key}` and `${value}`. Write `$${` for a literal `${`. A chip that runs out of room
  shortens the source's node title and keeps the port label.
- Add a child or sibling with the row actions. Move rows by dragging a grip or pressing Alt+Up or
  Alt+Down. Alt+Right moves a row into the preceding container. Up and Down select rows, and Enter
  focuses the selected row's field. A row using its
  key stays in an Object. The row menu duplicates, moves and removes rows. Duplicating a row
  also copies its incoming wires in one undoable edit. Its wired key keeps its source and shows
  the suffix beside the chip, for example `${key} 2`.
- When scalar bytes are wired to a key or value, the engine samples at most 64 KiB of the first
  available value. It chooses Text for valid UTF-8 without control characters other than tab,
  carriage return and line feed, and Base64 otherwise. While the rule is pending, the engine
  applies detection per value. On a sheet, the row saves the first result the editor observes.
  Later source values use that choice. A Chain definition keeps Detect per value across all
  instances until you pick a rule. Choose Base64, Hex or Text in the rule chip. A different
  source starts detection again. Undo restores the
  previous wire and rule together. A missing value can fail, yield null or leave the row out.
  A missing key, including a key that depends on a missing value, can fail or leave the member
  out. Keys accept text or UTF-8 bytes. Inside a per-item array template, a list of compatible
  keys pairs by position with the value lists. Turning off per-item mode disconnects lists in rows
  that leave pairing. Changing an Object to an Array disconnects its children's key wires, unless a
  child's text needs its key. Undo restores the removed wires.
- An information mark identifies complete JSON in the bytes, or plain text when the row uses
  Base64 or Hex. For a riddle's JSON payload, wire the key bytes and Base64-encoded subject into
  Tree value rows. Both can stay as Text so the subject is encoded once inside the payload.
  Wire **Tree → Format JSON** (Pretty) **→ Text view** to read the result. To embed a JSON document
  from an Input, wire that Input through Parse JSON before connecting it to the Tree. The result
  strip and a direct Text view show the record on one line.
  An engine error appears under the affected row. Its entry in the node status opens folded
  ancestors and scrolls the row into view.
- **Lay out from JSON…** in the header menu uses Parse JSON to build literal rows. It preserves
  number spellings, escapes literal `${`, reports duplicate keys and parse positions, and replaces
  the outline and incoming wires as one undoable edit.

The page projects the outline to `record.tree.build` using positional slots in outline order.
The sheet keeps stable row IDs and port roles. Folding, selection, and scrolling are view state.
A Tree can use Chain inputs. Its template stays internal. Saved Tree nodes store their editable
rows under `outline` with `treeVersion: 1`. An outline that breaks a row
rule opens as an opaque node. The document preserves that node and its wire
references on save.

What a row is made of is in `features/tree/row-parts.tsx`, which Fake data's fields are drawn with too:
the handle, the kind, what opens a popover, the switch, the buttons at the end with their menu, the sentence under a row that
is wrong and the line where a dragged row would go.

## Rows dragged by their grip

The rows of Fake data, Check and the Tree node are dragged the same way (`node-canvas/geometry/`). The hand
is closed from the press on, wherever the pointer is (`grip-press.ts`): a cover lies over the page
until the drag is over, as for a tab. The wheel scrolls the list, and so does the pointer near its top or
bottom edge, faster the nearer it is, by time and not by frame. Escape, a release outside the
window and a window that loses the focus change nothing, and a change of the rows meanwhile (an undo, an
agent) gives the drag up. Nothing of a drag makes the list longer.

- **Fake data and Check: the rows move** (`useRowMove`). The row held follows the pointer inside the
  list, over the others, on an opaque ground, and they slide out of its way in 150 ms. Its place changes
  when its edge passes the middle of a neighbour, measured where the rows lay at the press: a tall row
  doesn't go to and fro over a short one. Let go, it settles in the gap, and only then the list
  is put in its new order, in one change. Until then the rows' `transform`s are all that changes, written on
  the elements: React keeps its order and draws nothing. With `prefers-reduced-motion` nothing slides.
- **The Tree node: a line** (`useRowDrag`), as a drag there also decides the depth.

## Fake data's fields

Fake data is an op node whose `fields` parameter has a control of its own, `fakeFields`
(`features/fake-fields/`), as wide as the node with the label over it: a row a field, with its name,
its kind and its settings, those that don't fit on a second line. Twelve rows show, then the list
scrolls. The parameter is one JSON text ([ENGINE.md, Fake data](ENGINE.md#fake-data)), which
`projection/fake-fields.ts` reads and writes, so undo, copy, chains and agents have nothing of their own
to do for it.

- **The engine alone checks the fields.** What is typed is written as it is, also when it is no number
  or a name that another field has, and the engine's error names the field by its id: its sentence shows
  under that row. A number is written as a JSON number only when that keeps it as it was typed
  (`9.90` and a number of more than 15 digits are text).
- A setting at its default isn't written. A field that gets another kind keeps its id, its name and
  *Empty*, and loses the old kind's settings.
- **A password's options** are the dialogs' own (`features/passwords/password-options.tsx`), in a popover from the
  button in its row, which says how long it is. They have no strength there: whoever has the seed has the passwords.
- **Alt+Up** and **Alt+Down** move the selected field, as they do a Tree's row.
- Text that these rows can't show (another version, a kind they don't know) is a text field, to be put
  right by hand.

## The Template node

The picker's **Template** in Text (`text.template.fill`) fills a text's slots with the values
wired into them. A name is a letter or `_`, then letters, digits or `_`; the same name twice is
one slot.

**The node is laid out as the Input node is:** the slots' rows on top, and under them the text,
a full-width editor of several lines that fills the rest of the node and grows with it
(`features/nodes/template-editor.tsx`). It has no label and no LINES chip. The editor is the
Input node's Text area (`features/input-editor/text-area.tsx`, `EditorTextArea`: a real textarea,
so an IME, the clipboard and the browser's own undo of the text work), with a layer drawn under
its transparent text: the slots coloured, the escapes quieter, and a refused slot marked red with a
wavy line where it is, the op's own words on a line under the editor. A refused text isn't sent.
The node's corner resizes it (default 460 × 140 for the editor, minimum 340 × 56,
`edit/node-sizes.ts`); the document keeps the op node's `width` and `height`.

**The syntax** is a chip on the editor's bottom edge, showing the slot's form (`${…}`, `{…}` …),
its menu the five with what each is for:

| Syntax           | A slot                            | A literal                                                     |
| ---------------- | --------------------------------- | ------------------------------------------------------------- |
| Dollar (default) | `${name}`                         | `$${`                                                         |
| Shell            | `$name`, `${name}`                | `$$`                                                          |
| Braces           | `{name}`                          | `{{` and `}}`                                                 |
| Mustache         | `{{name}}`, spaces inside trimmed | none; sections, partials and `{{{…}}}` are refused with words |
| Percent signs    | `%name%`                          | `%%`                                                          |

The page reads the text as the engine does (`projection/text-slots.ts`, the same errors at the
same place). Changing the syntax reads the text again in one undo step: a wired slot whose name
is still there keeps its wire, the others go with the note below. A syntax that refuses the text
is greyed in the menu, the problem's words in place of its literals (_The slot opened at
character 17 needs a closing }…_): it can't be picked, by a click or by the keys, which pass over
it, and the pointer doesn't light it. A text kept as a draft (one not sent: refused, or waiting
on a wire it would drop) is read again in the new syntax: its words change with it, and a draft
the new syntax takes, dropping no wire, is sent.

- Each distinct name is a row and an input port, in the order the names first appear, labelled
  as the syntax writes it. A port takes any value and its glyph follows the wire's type; the row's
  right side shows the type, as an op's input does. A template without slots says how to write
  one in its syntax.
- A slot's port id is `slot:<name>` (the label stays the name), so a slot may be named `out`,
  `in` or as any other port of the op.
- A wire belongs to the slot's name, not its place. Editing the template elsewhere, moving a slot
  or renaming one slot in place (the same slots but one, the old name gone, the new one new) keeps
  every wire and the slot's rules. Typing commits by the editor's rules: one undo step a pause in
  typing, unless the text would take away a wired slot: that waits until the editor is left, so a
  half-typed name never drops a wire. An edit that does remove wired slots says so under the rows
  (_1 wire removed: Ctrl+Z brings it back_) until the next edit; Ctrl+Z brings back the text, the
  wires and the rules.
- **Rename slot…** in the slot name's chip menu (_Renames every ${name}, keeps the wire_) asks for
  the new name in the edit popper (a press elsewhere takes it too), refuses one that isn't a name or is
  already a slot, and renames
  every occurrence in the form it's written in (`$a` stays without braces, `{{ a }}` keeps its
  spaces): one undo step, the wire and the rules kept. Retyping a slot used twice one occurrence
  at a time still drops its wire when the last one goes, with the note.
- Each row has quiet chips: the escaping (None, JSON, XML text, XML attribute, URL; the menu says
  where each goes, its hover the characters), the bytes rule when bytes are wired (Base64, Hex,
  Text), and what a missing value does (_Required_ fails, naming the slot; _Optional_ writes
  nothing). A new bytes wire from another source starts at Detect: the first value decides (Text
  for readable UTF-8, else Base64), the page keeps the answer as the rule outside the history, as
  the Tree's cells do, and the user's pick wins from then on. A list of bytes stays on Detect, each
  item read by itself, until the user picks. A rule saved as `xml` reads as XML attribute.
- Numbers go in as their exact text, `true`/`false` as words, a record as its JSON (pick JSON
  escaping to put it inside a string), and a list fills the template once per item.

The page keeps the rules in the op's internal `slots` parameter, canonical JSON in the template's
order, written with the template in one edit (`projection/template.ts`). The engine's ports are
`slot1` to `slot256` in the names' order: `projection/graph.ts` maps each wire's slot to its port
when the graph is made, inside a chain's definition too. The template and the syntax aren't
promotable to a chain's parameter: an instance's own template would move the slots under the
definition's wires. Inside a chain's definition, a right-click on the editor or the syntax chip
opens the promote menu with _Show on the chain_ greyed and the reason: _The slots come from the
template, so it stays inside the chain_.

## The Check monitor

`features/check/` (the node, its pickers, its words), `stores/check.ts` (the rows, what each type
offers, the hidden graph), `stores/check-results.ts`. A monitor (kind `monitor.check`, the picker's
_Monitors_, `LuListChecks`) that checks the values wired into it, each row passed or failed, and
gives out _passed_ (`bool`) and _failures_ (`number`). It evaluates nothing itself: each row is
hidden ops (ENGINE.md, "The Check monitor's ops").

- **Inputs:** letters `a`, `b`, `c`, … in the order they're wired, and one empty port at the end
  ("Wire anything here: it becomes input c"). Any type. The Inputs section shows each letter, its
  source's title, its type and its value's start (a strip: a number, a text in quotes, bytes as
  hex); the ports sit on these rows. **A value from any output**: a letter wired
  from an op's second output (ML-KEM encapsulate's secret, AES encrypt's Tag, ML-DSA verify's
  Reason) reads that port's own window, as an op's input row does (`useWiredSource`, whose
  `usePortHead` asks 16 bytes of the port again when the node's value key changes); before, only a
  first output's value showed, from the strip's result, and such a row showed its type alone. An
  error on the source shows "no value"; a list or a record shows no value, as before. **The
  ports** are circles (any type), full while wired and faded when free (the `+` port) or kept
  ("Ports"; `letterPorts`). A square, filled while wired and hollow when free, would read as bytes
  and text. **A wire removed** (or its source deleted) keeps the letter while a row uses it: its
  port stays (faded), the row says "b isn't wired", its rows aren't checked, _passed_ is false and
  _failures_ counts them; wiring anything there brings them back. A letter no row uses goes with its
  wire.
- **The bar:** "5 of 6 passed", then quietly "· 1 not checked", "· 2 off", "· checking…".
- **A row is `[what] [quantifier] [is] [against]`,** one grid: every row is a subgrid of the
  rows' columns (as the Pins section's), so the chips line up at any zoom. Each part is a chip
  that opens a crafted popover (`ChoiceChip`: the pin type chip's popper, look and keys):
  - **what:** each input's parts, grouped by letter with its type: a value; a bytes value's
    _size_; a text's _length_ (code points) and _size_; a list's _each item_, _count_, _first_,
    _last_, _item n_ (an index field) and its value (for _is empty_); a record's _path_, _match
    count_ and its value (= and ≠ against another record, by value: Equal records). A path is typed in Query's own field (`QueryField` with a binding: the engine's checks,
    the examples, the completion read from the data) with the item type as a segmented control (as
    text, numbers, bools, raw bytes: Query's Values).
  - **is:** only the tests the type has (the design's 3.2 table), each with its meaning on hover.
  - **against:** _A value_ or _Another input_ (a segmented control, when the test takes an input:
    = ≠ < ≤ > ≥ ≈). A typed value by its type: a number in a text field read by Text to number,
    the decimal mark beside it; text as typed (with _Ignore case_ for contains, starts with, ends
    with); bytes in the bytes field with its hex/text toggle; a bool as two segments; a regex in the
    regex field with its templates and flags (`RegexField` with a binding); a kind from a menu (_is
    of type_). Another input offers only operands of the row's type, the row's own input's other
    properties too (`a length = a size`, `a first = a last`), never the row's own operand (an
    `a = a` can't be built; a list's first is its item 0 and its last its item -1, so `a item 0`
    isn't offered `a first`; an item or a path of the same input is offered, its index or path set
    after). _Another input_ starts on the first choice of another input, or else the row's own
    input's first that reads another value; a pick on the row's own input never takes the row's
    path or index (item 0 or the root path, item 1 when item 0 is the row's), another input does,
    to compare the same place of both. A row saved with the same operand on both sides (the same
    input, property, item or path, by either name) isn't checked and says why ("Both sides read
    the same value of a"). A record with no
    other tree wired opens a popover with one line in place of choices: wire another tree to the
    Check, then pick it. A path there gives its first match, typed in its own Query field. For
    = and ≠, text and bytes are offered against each other, the other type's entries marked "as
    UTF-8" and the row saying so: the text's UTF-8 bytes are compared (Equal), Ignore case folding
    ASCII's letters. A record has no typed value: only another record. _≈ within_ adds the tolerance field. Nothing typed, or bytes
    that aren't hex, makes the chip amber.
  - **The quantifier** (on a list's items or a path's matches): all (the default), any, none,
    exactly n (its count field).
  - **A narrow monitor** (the sidebar at 280 px) never scrolls sideways: the _what_ chip takes at
    most 45 % of the row and _against_ at least 3.5em, the chips' labels and the inputs' sources and
    values cut with "…". A cut chip's hover text starts with its whole label; a cut source or value
    shows whole on hover (`CutHint`).
- **Types are strict:** a number against text isn't offered; a row saved that way says why and isn't
  checked ("a is text and b is a number: use is number, or convert the text with Text to number
  first").
- **Results:** a row's icon from Lucide (`LuCircleCheck` passed, `LuCircleX` failed,
  `LuCircleMinus` not checked or off, `LuCircleDashed` while it runs) in the theme's colours
  (`tools.bitsmixer.check`), 16 px at 100 % (1rem), centred on the row's chips. A failing row gets
  one line under it in our words, read from its hidden ops (`use-row-facts.ts`, `check-words.ts`):
  "4.95 is not > 5"; "item 7 of 40: 4.95 is not
  > 5" (the first item that decided, found by reading the test's bools a window at a time); "none
  > of 40 items is > 100"; "starts with 89 50 4E 46, not 89 50 4E 47"; "differ at byte 0x1F4: 3A, not
  > 3B" (Equal's Same for, then each side's byte there; for text, each side from the start of the
  > character the difference falls in, read up to 3 bytes before it, and without a character the
  > read cut at its end, so no U+FFFD); "the path finds nothing". A row whose own
  > op fails (a pattern RE2 refuses, a typed value that isn't a number) shows that error; a row whose
  > input's value failed upstream is not checked, saying so. The line is its own item of the row's
  > block (inside the chips' subgrid Chrome sized the row by its first line).
- **A row is one block**: its name's line, its chips and its failure line, a
  subgrid of the rows' columns with the chips' line a subgrid of it. Hovered and selected as one:
  one background from the row's left edge to its right (drawn by `::before`, 6 px past the icon
  and 4 px past the menu, behind the content), the Tree view's and the list tree's tones
  (`rgba(96, 165, 250, 0.16)` selected, `rgba(148, 163, 184, 0.08)` hovered). No bar at its left
  edge. Any press in the block selects its row, on a chip too (the block takes the press in its
  capture phase; the chips keep the press to themselves, so before, a chip never selected its
  row), on the failure line too.
- **A click on a failing row** marks what decided it, as a Tree view's row does (`useHighlight`):
  where two values differ in the Hex and Text views of the left value; a list's item in the views of
  its source; a path's match in the Hex and Text views of the record's bytes, and its row selected
  in the Tree views.
- **The status icon's _checks failed_:** red, a ring with a cross (not the warning's triangle: the
  node ran fine); its popover lists the rows that didn't pass, each in its words (grey when not
  checked), and a click selects that row and brings it on screen. There, where space is short, a
  named row reads as its name, its words on hover.
- **Editing:** _+ Add a check_ (a row on the first wired input, its _is_ picker open); a row's ⋯
  menu (on hover, or a right-click): _Name…_, _Duplicate_, _Move up_, _Move down_, _Turn off_ (kept,
  greyed, not counted) or _Turn on_, _Remove_. **A name is a label, added to the row, never in
  place of it** (in the chips' place it would leave a named row's check to be seen only on hover,
  and not to be changed): the name on its own small line above the chips, quiet as a pin's name (11
  px, semibold, grey), and the chips shown and editable as on any row. A double-click on the name
  renames it (or on the _what_ chip, or the menu's _Name…_); the field takes the name's line, the
  chips stay under it; an empty name removes it. Keys (the node focused): Up and Down between rows,
  Enter opens the row's _is_. No Delete key. 64 rows at most: _Add a check_ is greyed past it,
  saying why. The node resizes by its corner (400 × 200 at least: one input, the bar, a row and the
  outputs); the rows scroll past its height.
- **The outputs** sit at the bottom, their ports on the right, their values beside them: a strip,
  10 px above _passed_ and below _failures_, so _failures_' port stands 22 px above the bottom
  edge, clear of the handle ("The bottom edge, every node"). They're the summary's
  (`<check>~sum`): a wire from _passed_ or _failures_ reads it. A Hex or Text view
  wired to _failures_ reads that output's own windows (`wiredPort`): before, the views read their
  node's first output whatever port was wired.
- **Speed:** one row's edit with 64 rows (201 hidden ops) takes 2.3 ms in the glue and 12 ms to
  the next frame (median of 20; no long animation frame). The node reads the engine store through
  one narrow selector (a letter per row), and each row gets the same props while its part of the
  hidden graph doesn't change.
- **Proved in Chrome Beta** at 100 % and 200 %: five examples (a PNG, a JSON config, prices, a CTF,
  two 100 MB values), each passing and then made to fail; the status popover; the highlights in a
  Hex and a Tree view; a wire removed and restored; a row turned off, moved and named; the outputs
  into Text views; the pickers; a Reduce and a Tree view's pin into a Check; the icons' size, a row
  selected by a chip and by its failure line, a named row edited through its chips and renamed, the
  ports wired, free and kept, every node's bottom edge.
- **Rows, moved and read:**
  - **A row dragged by its grip:** a grip (`LuGripVertical`) at the row's left edge, shown on
    hover; the rows move ([Rows dragged by their grip](#rows-dragged-by-their-grip)). It moves the row as
    _Move up_ and _Move down_ do. Revealing a row from status focuses the list.
  - **A _starts with_ or _ends with_ failure** highlights the compared range at the value's start
    or end (the typed value's length, or the other input's size: `edgeRange`), in the Hex and Text
    views of the left value, as a difference is.
  - **A typed number's editor** has Text to number's _Group separator_ and _As_ beside the
    decimal mark (selects, as the List input's reader); the defaults aren't stored, so a row saved
    before reads as it did.

## The converter on a wire

`bitsmixer-nodes.md` 1.2's design: a wire whose ends' types differ where the
conversion needs a choice carries a converter, drawn as a chip on the wire
(`edit/converters.ts`, `features/sheets/bitsmixer-sheet/wire-chip.tsx`).

- **`bytes` into a port that takes only `text`** (an op's input or a text parameter's port; a list
  of bytes too, decoded per item): the wire is accepted with a **Decode text** chip, UTF-8 and
  _Invalid bytes: Error_ (the user, 2026-11-24), never _Detect_. Binary data is the chip's error,
  naming the first byte that isn't UTF-8 ("Not valid UTF-8: the byte 89 at offset 0"), never
  U+FFFD flowing on.
- **`text` into a `bytes` port**: an **Encode text** chip, UTF-8 by default, its encoding,
  _Unencodable_ and BOM changeable. **At UTF-8 without a BOM it's a pass-through:** the glue wires
  the text straight into the port, as before, with no op and no copy (a text is UTF-8 inside).
  Another encoding, or a BOM, runs Encode text. A document saved before reads as this chip at UTF-8.
- **`record` into a bytes or text port:** a **JSON** chip runs Format JSON, minified by default.
  The popover has Style, Indent in Pretty mode, More options, and _Turn into a node_. Pretty with
  two spaces reads `JSON · 2`. XML and HTML show Format JSON's error and advice to use XML to
  JSON. To format a list of records per item, use a chain. A record-aware input takes the record
  directly.
- **`image` into a `bytes` port:** a **Pixels** chip runs Pixels to bytes, the picture's rows without
  its size and format, nothing copied. Its popover has the op's rows: with a _Format_ the chip names it, `Pixels · RGB565`.
  A text or a record port refuses an image, and so do the Text, Tree, Diff and Check views (`refuses`
  on a view's port): "This is a picture: wire it into an Image view, or put Pixels to bytes between
  them for its bytes".
- **`bytes` into an `image` port:** an **Image** chip runs Decode image. Its popover has _Keep damaged_ and,
  for a file with frames, _Frame_ and _Take_, with what the file says that isn't applied. For an SVG it says
  what was drawn, and has _Turn into Draw SVG_ over _Turn into a node_. An Image view
  takes a file's bytes itself, so its wire has no chip. Both chips take a list too, per item.
- **The chip** is the wire's label (the canvas's `edgeLabel`, at the wire's middle): the encoding's
  short name (`UTF-8`, `WIN-1252`, `UTF-16LE +BOM`), quiet, a button. Its hover says what it does
  ("Decode text: the bytes read as UTF-8. Click to choose the encoding"); red with its error, the
  error its hover. A click opens its popover (the app's menu surface, under the chip): "Decode text
  on this wire", the error when there's one, **the op's own parameter rows** (`ParamRow` with its
  `onSet`: the encoding picker, the segmented control, the select; hidden rows by `visibleWhen`,
  the advanced ones shown), and **_Turn into a node_**. It closes on Escape and on a press outside
  it (a press in the encoding picker's or a select's own panel is inside).
- **Inside it's the op itself:** a hidden node of the engine's graph, `<to>~conv~<port>` (Decode
  text, Encode text, or Format JSON with the wire's parameters), wired from the wire's start into the port
  (`graph-glue.ts`, `intoEnd`): cached and versioned as any op, with its own strip (`runtime.ts`),
  so the chip knows its state. **Its error shows on the chip and on the node it feeds:** that
  node's strip shows the error itself, its status icon counts it as its own input error
  (`status-model.ts`), and nodes further on say "Stopped at Decode text on the wire". What's wired
  into the port is the converter's value (`wiredSource`): the input row shows _text_ and the
  decoded size. Cancel and Run treat it as a node after the wire's start (`downstreamOf`).
- **It belongs to the wire.** Its parameters are on the edge (`BmEdge.converter`), only while one
  differs from the converter's defaults, or it has a newer op's version; it has no position, no node
  menu, no bypass, no delete: removing the wire removes it. **When the types stop differing it
  goes** (a pass after every change of the sheet's nodes or wires, `tidyConverters`, drops a
  converter whose wire no longer needs its op); when they differ again it comes back with its
  defaults. A reroute made in the wire leaves it on the part into the receiver, and a reroute that
  goes gives it back with that part. The page's typing (`flowOf`) gives the port the converted type,
  so the node after it types on.
- **Beside a newer BinEye's node** a converter is kept as the document has it (DOCUMENT.md, "The wire's
  converter"): a dashed chip with the same short name and nothing to set, its hover saying it needs a
  newer BinEye. A wire there without a converter gets no chip: which it needs isn't known here. A frame
  whose ports this build doesn't know draws no wires, so no chips either; they're kept all the same.
- **_Turn into a node_** (`insert-parse.ts`, `turnIntoNode`): an ordinary op node with the
  converter's parameters (and its op's version, when a newer BinEye wrote it), placed between the
  two ends where it overlaps nothing, wired to both; the wire and its chip go. Removing the node
  later leaves the ends unconnected.
- **The setting:** _Converters_ (Insert converters on wires), the last toggle of the view
  bar's group (`ViewControls`' `toggles`), on by default, kept in `bm-settings` with `dragLock`
  ([Other Persisted Data](../formats/OTHER_PERSISTED_DATA.md)). Off, a bytes wire on a text port is
  refused with its hint ("Put Decode text between them"), as is a new record-to-bytes or
  record-to-text wire. A wire that already has a
  converter keeps it, and text into bytes keeps its UTF-8 chip.
- **Saved with the wire** (DOCUMENT.md, "The wire's converter").
- **Tests:** `stores/converters.test.ts` (accepted, refused with the setting off, the hidden op and
  the pass-through, gone when the types match and back with its defaults, Turn into a node, saved
  and read back, a newer converter kept and not run, an older document), `bm-settings.test.ts`.

### Ignore case

The against chip's editor has the row's case toggle (`CaseToggle`, `against-chip.tsx`), a
Joy checkbox with its hover over it, wherever the row's test can fold (`caseFold` in
`stores/check.ts`):

- **Text:** _Ignore case_ on =, ≠, <, ≤, >, ≥, contains, starts with and ends with (matches regex
  keeps its own three flags). Its hover: Unicode's simple case folding, every script, one
  character to one (ß and SS differ), no locale. = and ≠ then go through Compare text with
  _Ignore case_, not Equal (a fold changes bytes, so there's no "differ at byte" word).
- **Bytes:** _Ignore ASCII case_ on =, ≠, contains, starts with and ends with. Its hover: A–Z
  match a–z and nothing else, and to compare bytes as Unicode text, decode them first.
- **The row's line** says it: "(ignoring case)", "(ignoring ASCII case)".
- Off, the hidden ops are those of before: no `ignoreCase` parameter is sent.

## Hashes, checksums, HMAC and the KDFs

The ops are ENGINE.md's ("Hashes, checksums, HMAC and the KDFs"); the page draws them from their
specs with the existing controls:

- **Choices:** SHA-2's and SHA-3's _Variant_, HMAC's, PBKDF2's and HKDF's _Hash_, CRC's _Preset_
  (the catalogue's names with their other names) are selects; SHAKE's variant, HKDF's _Mode_ and
  BLAKE3's _Mode_ are segmented.
- **Bytes parameters** (HMAC's, BLAKE2's and BLAKE3's _Key_, the KDFs' _Salt_ and _Info_, CRC's
  _Poly_, _Init_ and _XOR out_) are the bytes field, hex or text, its length chip red past the
  spec's `len`; the keys, salts and info take a wire, and show the wired value's first bytes and
  size.
- **Integers** (the lengths, PBKDF2's _Iterations_, scrypt's _N_, _r_ and _p_) are the number
  field, each wireable ("Wired integer parameters"); a value out of range is red and not sent.
- **CRC's and Adler-32's output is a number:** the strip shows it as a number, a Check row compares
  it with a typed value (`3421780262` or `0xCBF43926`), Write number writes it.
- **The KDFs show their progress** (PBKDF2's iterations, scrypt's BlockMix calls) on the ring and
  the header's bar, and Cancel stops them within a step.
- **The picker** finds each by its common names (the specs' `aliases`: "sha256", "sha-256", "md5",
  "keccak", "crc32c", "crc-16/modbus", "rfc 5869"). Its hover is the op's description: MD5's and
  SHA-1's say plainly they're broken for security (collisions) and fine as checksums; SHA-3's that
  it's FIPS 202's padding, not the original Keccak's; BLAKE2's and BLAKE3's that their keyed modes
  are MACs of their own (HMAC's says the same); CRC's that it's a number.

## AES, ChaCha20 and the post-quantum ops

The ops are ENGINE.md's ("AES, ChaCha20 and the AEADs", "ML-KEM and ML-DSA"); the page draws them
from their specs. What's new on the page:

- **The rows follow the mode.** AES encrypt's and AES decrypt's _Mode_ is a select (ECB, CBC, CTR,
  GCM, CFB, OFB); _IV_ is shown for CBC, CTR, CFB and OFB (CTR's first counter block), _Nonce_,
  _Associated data_ and the _Tag_ for GCM, _Padding_ for ECB and CBC (`visibleWhen`). A wired row is
  never hidden.
- **An output can follow a parameter too** (`visibleWhen` on an output): AES encrypt's
  _Tag_ port and strip are drawn for GCM only, and always while it's wired (a wired Tag in CBC mode
  stays, empty). The engine gives it in every mode (empty where there's none).
- **The AEADs' error:** a wrong tag (GCM, ChaCha20-Poly1305) is the decrypt node's error, "The tag
  doesn't match: the output isn't authentic (wrong key, nonce, associated data or tag, or changed
  ciphertext)", on its strip and status icon, and the nodes after it stop at it. No byte of the
  plaintext is shown first: the decryption's preview, its strip and the views on it wait for the
  run's end (ENGINE.md, "The AEAD rule"), so a large input's first bytes come only after all of it
  is read; the progress ring shows how far it is.
- **The seeds and the randomness are inputs, never chosen for the user.** ML-KEM's and ML-DSA's
  _Seed_, ML-KEM encapsulate's _Randomness_ and ML-DSA sign's _Rnd_ (for _Hedged_) are bytes rows
  with a port; empty, their field says **"Wire Random bytes here"** (a parameter's `empty` text,
  `texts.en.json`, shown by the bytes field as its placeholder), and the node's error names the
  length it needs. A Random bytes node wired in (seeded, or not) gives a new key or ciphertext.
- **The parameter sets** are segmented (ML-KEM-512, -768, -1024; ML-DSA-44, -65, -87), the
  defaults -768 and -65. A key, ciphertext or signature of another set's length is the node's
  error in words ("An ML-KEM-768 encapsulation key is 1,184 bytes; this is 1,183"); ML-DSA
  verify's wrong signature gives _Valid_ false and _Reason_ in words.
- **The category `pq`** ("Post-quantum", its colour `#a78bfa` in the category palette, between
  Key derivation and Compress in the picker) holds ML-KEM's and ML-DSA's ops.
- **The category `pki`** ("Keys and certificates", its colour `#e879f9` in the category palette,
  after Tokens in the picker) holds Parse X.509 and Public key; PEM and OID encode and
  decode are in Encode, Parse ASN.1 in Parse. Parse ASN.1's record is over its input, so a Tree
  row marks its element's bytes in a Hex view; Parse X.509's and Key details are `ownBytes`.
- **The category `web`** ("Web values", its colour `#4ade80` in the category palette, after
  Keys and certificates in the picker) holds Parse cookies, Compose cookie, Parse URI and
  Compose URI (ENGINE.md, "Web values"). Their records are `ownBytes`; Cookies and Pairs are
  lists of records, so a Tree view shows them and Path record (`$[1]`) takes one.
- **The picker** finds them by the specs' aliases: "aes", "rijndael", "gcm", "ctr", "cbc", "chacha",
  "poly1305", "kyber", "ml-kem", "kem", "dilithium", "ml-dsa", "signature". The hovers: ECB's (in
  the ops' description and the Mode's tooltip) that equal blocks give equal ciphertext; CTR's and
  GCM's that a counter block or nonce must never repeat under one key; ML-KEM decapsulate's that a
  wrong ciphertext gives a pseudo-random secret (implicit rejection), not an error; the keys' that a
  password goes through PBKDF2, scrypt or HKDF first.

## Archives: List archive and Extract file

The ops are ENGINE.md's ("Archives"); the page draws them from their specs. Both are in Compress,
found by zip, unzip, tar, untar, archive, `.zip`, `.tar`, `.tar.gz`, tgz, jar, apk, docx.

- **List archive:** _Format_ is segmented (ZIP, tar; Detect, 7z and RAR since, below); _Most entries_ is among the advanced rows (a
  number field, 1,000,000 by default). Its three outputs are Strings' shape: **Entries** (a tree),
  **Names** (a list of texts) and **Count**.
  - A Tree view of Entries shows an object per entry: its name, kind, sizes, method, time, CRC-32
    and whether it's encrypted (ZIP), and its `start` and `end`.
  - List archive counts among the parsers (`parserOpIds`, from its spec: a record out of bytes in).
    So a row's click marks the entry's data in a Hex view of the archive, Query reads Entries (and
    lists it among the parsers it takes), and pins work as on any tree.
  - **Entries' hover** says a ZIP's DOS time is the local time where it was made, with no zone, and
    an extended timestamp's is UTC (its `Z`).
- **Extract file:** _Format_ segmented; _Entry_ a text field with a port, so a pinned `name` wires in
  (wired, the field shows the name, disabled; a pinned whole entry, a record, is refused with words
  to pin its name); _Occurrence_ a stepper from 1; _Most entries_ and _Most output_ (4 GiB, the
  decompressors' one definition) among the advanced rows.
  - _Occurrence_'s hover says a name held twice isn't a guess: 1, the first in the archive's order,
    unless it says another.
  - _Most output_'s hover says an entry larger than it fails before it's read, so a bomb stops at
    once in its own words.
- **The scenario:** File → List archive → Tree view. Pin a row's `name` (its value, a text) and
  wire the pin into Extract file's _Entry_ (Extract file's _Archive_ from the same File). A Text view
  or a Hex view on Extract file shows the entry's bytes. For a `.tar.gz`, Deflate decompress (gzip)
  comes first, and both ops read its output, with _Format_ tar.
- **The errors in words,** each with its offset or the entry's name: what the bytes are when they
  aren't the format ("This isn't a ZIP: it starts with 1F 8B 08 00 …, gzip"); "notes/ is a folder";
  "secret.txt is encrypted: not read here"; "… is compressed with Deflate64 (method 9): not read
  here"; a link "… is a link to …"; a ZIP cut short ("no end record in its last 65,557 bytes …
  Its entries aren't searched for, which would be a guess"); bytes before a ZIP ("… a
  self-extracting program? …"); a damaged entry, its CRC-32 against the archive's.
- **A stored entry's window is at once:** a Hex or Text view scrolled anywhere in a stored entry
  reads it straight from the archive (0.2 ms in the web worker for a window in the middle of 1 GiB).
  A compressed entry is decompressed once, its views reading the value.
- **Proved in Chrome Beta** at 100 % and 200 %, 18 checks at each: a ZIP of our own files (text
  deflated and bzip2'd, a stored 600 KB binary, a folder, an encrypted entry) and the same files as
  a `.tar.gz`. Each was listed (Python's count), queried with `$[*].name`, a pinned name extracted
  into a Text view (the file's bytes), a row's data marked in the Hex view at Python's offset, a
  stored entry's window read alone, and the folder's and the encrypted entry's errors shown in
  words; no console errors.

### Detect, the Password input

- **_Format_** has **Detect** first, the default for a new node. On Detect the strip says what was
  found, after the count (List archive) or the size (Extract file): _found: tar (ustar)_, _found:
  tar (GNU)_, _found: ZIP_, in the strip's note style (Decode text's _detected_), its hover saying
  how it was found and to choose the format to keep it (`archive-note.tsx`, from the hidden
  Archive format op). Nothing shows while it runs or when Detect fails: the node's error says why
  (both, or neither, with the words for an old tar).
- **Extract file's Password** is an input port: wire an Input (a text is its UTF-8 bytes, the
  Encode text chip says so and can change it). The op never stores it; **an Input node saves its
  value in the sheet as it is** (DOCUMENT.md: inline up to 4 KiB, as its text or hex, else
  embedded in the container), so a password typed into an Input is in the sheet's file in plain.
- Its errors in words: no password (naming the scheme), a wrong one, a failed code, strong
  encryption.

### 7z and RAR

The ops are ENGINE.md's ("7z and RAR"); the page draws them from their specs, with these changes:

- **_Format_** gains **7z** and **RAR** (segmented: Detect, ZIP, tar, 7z, RAR; the stored values
  `sevenZip` and `rar`). RAR is RAR5 or RAR 1.5 to 4.x, by its signature. The ops are found by 7z,
  rar, `.7z`, `.rar`, rar5 and solid too.
- **Detect's note** names them: _found: 7z_, _found: RAR5_, _found: RAR (1.5 to 4.x)_, each hover
  saying the signature was at 0 (`archive-note.tsx`'s words are Archive format's, which its test
  holds them to). A self-extracting archive isn't found: its signature isn't at 0.
- **List archive** has a **Password** input (a 7z whose header is encrypted needs it to be listed:
  its bytes read as UTF-8 text) and a fourth output, **Archive**: a tree of one object, the
  archive's own facts (its format, version, solid, locked, recovery record, headers encrypted, its
  comment). Its strip is a record's (its size and JSON), not the matches' count: only the first
  record output of an op with a Count is its matches (`query-strips.tsx`).
- **Entries' hover** says what a 7z's and a RAR's entries add: `solid` (extracting it decodes its
  block from its start), a 7z's `anti`, the method in words, a RAR's `version`, a CRC-32 of `null`
  when there's none, and that `start` and `end` are there only where the entry's bytes are its own
  (a solid 7z entry's row marks its whole block). A 7z's and a RAR5's times are UTC; a RAR4's DOS
  time has no zone, as a ZIP's.
- **Extract file's _Entry_ hover** says a 7z's or a RAR's entry in a solid block is read by decoding
  its block from its start, the entries before it in the block decoded first and dropped.
- **Its errors in words:** an encrypted entry ("notes.txt is encrypted (7zAES): not read here, as
  libarchive doesn't decrypt it"), a method libarchive doesn't decode, an anti-item, a decoder past
  256 MiB, libarchive's own failure with the entry's bytes in the archive; a 7z's encrypted header
  without its password ("without the password even its names can't be listed"); a split 7z's first
  volume ("… or it's the first volume of a split 7z (.7z.001), whose other volumes aren't read
  here"), a RAR set's volumes, RAR's encrypted headers, RAR 1.4. The node's status popover shows
  them whole.
- **Proved in Chrome Beta** at 100 %, 16 checks: a 7z of our own (7-Zip,
  LZMA2, solid) and RAR5 (stored, a comment), each through Detect into List archive, a Tree view,
  a pinned name into Extract file and a Text view (the file's bytes); the solid entry's `solid` and
  Extract file's hover; the RAR5's Archive output and its comment; a 7z whose header is encrypted,
  refused without the password and listed with it from an Input, its entry refused in words; a
  split 7z's first volume in words; no console errors.

### Names that can't be read, _Index_, 7z's encrypted entries

The ops are ENGINE.md's ("Names that can't be read, and 7z's encrypted entries"); the page draws
them from their specs:

- **Entries' hover** says a name that can't be read is `null`, with `nameHex` (its bytes as
  stored, in hex) and `nameError`, each reason in words: _notUtf8_ (the format says it's UTF-8 and
  it isn't: a tar's, a RAR5's, a ZIP's with bit 11 or a Unicode path field), _notUtf16_ (a 7z's or
  RAR 3's UTF-16 with a lone surrogate), _codePage_ (a RAR4 name past ASCII with no Unicode form:
  the code page it was made in isn't stated). Nothing is guessed: it's extracted by its Index. A
  link's target the same (`targetHex`, `targetError`). A Tree view shows the row's `name` as null
  and its `nameHex` as a string, as any record's members.
- **Names' hover:** a name that can't be read is an empty item (Entries has its bytes).
- **Extract file's _Index_** (More options, a text field, empty by default): the entry's place from
  0, as List archive lists it and a Tree view shows it (`[3]`). Its hover says what it's for, and
  that _Occurrence_ counts names only. Its errors in words: "Entry or Index, not both", "Index is
  x: an entry's place is a whole number from 0", "Index is 9, and the archive has 3 entries". An
  entry whose name can't be read is named in any error by its place ("[1]").
- **Extract file's _Password_** hover says a 7z's encrypted entries are read when they're LZMA or
  LZMA2 (with a filter or none), and that a wrong password is said with damage in the same words:
  "Wrong password, or notes.txt is damaged: 7z keeps no check of a password, so its data doesn't
  decode or its CRC-32 fails, and no byte of it is given". 7zAES over PPMd, BZip2, Deflate or BCJ2
  is refused naming the method; RAR's encrypted entries as before.
- **Proved in Chrome Beta** at 100 %: libarchive's
  `test_read_format_rar_unicode.rar` through List archive into a Tree view, its entry with
  `nameHex` and the Entries hover; Extract file by _Index_ into a Hex view; an encrypted 7z into
  Extract file with its password and a Text view; the wrong password's words.

## Compression, Entropy and Strings

The ops are ENGINE.md's ("Compression, Entropy and Strings"); the page draws them from their specs.
What's new on the page:

- **The compression ops' rows:** Deflate's _Format_ (gzip, zlib, Raw deflate) and XZ's (xz, .lzma)
  are segmented; the compressors' _Level_, _Preset_ and _Block size_ are steppers in their ranges
  (Deflate 0 to 9, Zstandard 1 to 19, XZ 0 to 9 with _Extreme_, bzip2 1 to 9); XZ's _Check_ (CRC64,
  CRC32, SHA-256, None) is a select shown for xz only (`visibleWhen`); Zstandard's _Checksum_ a
  toggle. Every decompressor has **Most output** among its advanced rows (4 GiB by default, below
  the web's 8 GiB spill so a bomb stops in its words; 1 byte to 1 TiB, a number field in bytes;
  `shared-params.json`'s `mostOutput`, Extract file's too); its hover says why it's there:
  compressed data can expand thousands of times, and a few KB made on purpose can stand for
  terabytes. Past it the node's error says so in words ("…a few bytes that expand this far may be a
  decompression bomb").
- **The errors in words,** each with its offset: a stream that isn't the format says what its first
  bytes are when their header proves it ("This isn't gzip: it starts with 78 9C, which is zlib's
  header"); a truncated stream ("The gzip data ends early: the input stops at byte 77, inside a
  stream"); a damaged one; a wrong CRC-32, ADLER-32, ISIZE or XXH64; bytes after the last stream
  ("4 bytes after the last gzip stream, from byte 116, aren't gzip. Slice them off if they belong
  there"); a zstd frame's window past 128 MiB; an xz dictionary past 256 MiB; XZ compress's preset 9
  in the browser, naming the memory it needs (705,794,219 bytes) and saying to choose a lower one.
- **The descriptions** say what each format is for: gzip for `.gz` files and HTTP, zlib inside PNG
  and PDF, raw deflate inside ZIP; bzip2's `.bz2`; xz for packages and kernels, `.lzma` the old
  format; Zstandard's `.zst`. The picker finds them by their aliases: gzip, gunzip, `.gz`, inflate,
  `.bz2`, `.xz`, `.lzma`, `.zst`, forensics, malware, packed.
- **Entropy** (Analyse) gives a number (_Entropy_) and a list of numbers (_Per block_), Block size a
  number field (16 to 16 MiB); **Byte frequency** a list of 256 numbers. A List or Text view shows
  them as any list.
- **Strings** (Extract) gives Find all's three outputs, Matches (a tree), Values (a list of bytes)
  and Count, so a Tree view of its Matches highlights a run's bytes in a Hex view of the input, as
  Find all's do (`parserOpIds`: its Matches start with its input). _Encoding_ is segmented (ASCII,
  UTF-16LE, Both); _Shortest_ a stepper (1 to 1,024).
- **The Extract category** (`extract`, "Extract", its colour `#60a5fa` in the category palette)
  sits between Analyse and Parse in the picker. Its words are its heading's hover: "Things found by
  scanning bytes that have no known structure: printable strings".
- **The categories' words**: every op category's heading in the picker has a hover that
  says what its ops are (`picker.categoryHints`), on the heading's toggle with Fold or Unfold under
  it, and on the heading alone while searching.
- **A setting that would hide a wired output is locked** (as one that would hide a wired parameter's
  row is): AES encrypt's _Mode_ while its _Tag_ output is wired, so a wired Tag can't be left drawn
  and empty in another mode. Its control is disabled, and its hover names the output: "Tag is wired;
  remove the wire first" (`hidingLocks`, with the node's wired outputs). Removing the wire frees it.

### The Entropy view

`features/entropy/` (the node, its chart, its data, its model). A monitor (kind `monitor.entropy`,
the picker's _Monitors_, `LuChartColumn`) on bytes: a graph of the entropy of each block of the value
wired into it, or of its byte frequency.

- **Its numbers are the engine's.** Projected into the engine's graph (`graph-glue.ts`), as the
  Check monitor's rows are: in _Entropy_ mode a hidden Entropy op (`<id>~entropy`, the view's Block
  size), in _Frequency_ mode a hidden Byte frequency op (`<id>~freq`), each wired from the value
  the view shows. Nothing is counted in the page.
- **On a list** (Parse media's Pictures, Split's items) it measures one item at a time: the
  stepper in its bar (`useListView`, the node and its sidebar tab on the same item), and a hidden
  Item at (`<id>~item`, its index the stepper's, `usePinDrafts.steps`) between the list and the
  hidden op, so the chart, the numbers, a picked block's highlight (the item's offset in the list
  added) and Copy follow the item, and a step measures again. Save writes the item's bytes.
- **On a list of numbers** it draws a histogram's 256 counts (Byte frequency's _Counts_, Histogram's
  channels, or any op's list) as the _Frequency_ graph, one count a value of a byte, with no op of its own
  behind it: the port accepts `list<number>` whole (`COUNTS_TYPE`), so a wire that carries one is offered
  the view among the first.
  - **There is nothing to choose:** the bar has neither the mode nor _Block_. Both stay in the node as they
    were set, saved too, and count again when bytes come.
  - **Its title is _Histogram view_** while nobody named it (`viewTitle`), on the node and in the sidebar.
  - **What isn't 256 counts is said in words** and nothing is drawn (`entropy/counts.ts`): a list of another
    length, a negative number or one with a fraction (the first one, with its place), 256 zeros. A whole
    float is a count.
  - **Counts have any width.** They are read as BigInt, each bar's height is worked out from them against the largest,
    and the hover writes all their digits: `0x41: 1,234 (5.2 %)`, without the character that a
    byte has.
  - **Its bars are one shape** when they are only a pixel or two wide (`touching`): a gap is a value without a count,
    never rounding, and never the seam between two bars at a zoom or a screen scaling where a pixel isn't a whole one.
  - **Save** writes a CSV, `value,count,hex`, where `hex` is the view's name for the value (`0x07`: `use-counts-save.ts`). The command line and the agents give what they
    give of bytes in _Frequency_, and a Report the same graph with `view=entropy`, which then has no `mode` and no
    `block`.
- **Read as they stream** (`use-entropy-data.ts`): _Per block_ is a list of 12-byte float numbers
  side by side (a list of one length has no index), so the view asks for windows of it in order,
  8,192 blocks (96 KiB) a request, and draws what it has; the list's trailer comes at its end, and
  the value's size says where the items stop. Then the whole value's entropy (the op's first
  output, 12 bytes). A new value (the hidden op's value key changes) reads again from the first
  block. A 2 GiB file draws from the left as the op goes; the blocks across are the value's own
  count once its size is known.
- **The chart** (`entropy-chart.tsx`) is a canvas in the theme's colours (`tools.bitsmixer.entropy`:
  the bars in the Analyse colour, the grid, the axis' labels, the pointer's column, the selected
  block), not a chart library: Entropy's bars 0 to 8 bits per byte with grid lines at 2, 4, 6 and 8,
  the axis from 0x0 to the value's end; Frequency's 256 bars, 00 to FF, each against the largest.
  **More blocks than pixels:** each pixel column is drawn by its blocks' least entropy (solid, from
  the axis) and greatest (lighter, above it), so one block's spike among thousands still shows
  (`columnsOf`).
- **The bar:** the mode (the segmented control: Entropy, Frequency); in Entropy mode _Block_ and its
  size, a quiet chip that opens the edit popper (4096, 4k, 64 KiB, 1m, 0x1000; 16 to 16 MiB), as the
  Hex view keeps fields out of its bar; then the whole value's entropy ("6.26 bits per byte"), or
  "Measuring… 512 blocks" while it reads, or in Frequency mode the values seen ("256 values of
  256"); then what the pointer is over: "0x258000–0x258FFF: 7.96 bits per byte", a column of
  several blocks "0x063000–0x064FFF: 3.84 to 3.85 bits per byte (2 blocks)", a byte value
  "0x20: 284,201 (9.0 %)".
- **A click on a block** marks its bytes in the sheet's highlight (`useHighlight`, its `tree` the
  view's id), as a Check failure or a Tree view's row does: a Hex view of the same value scrolls
  there and marks it; the block is outlined in the chart. The mark goes with the view or its mode.
  In a column of several blocks, the click picks the column's first.
- **Saved** with the document (DOCUMENT.md, "The Entropy view"): its size, Block size and mode.
  The numbers are never saved.
- **Tests:** `entropy-monitor.test.ts`: the numbers read as they stream and cut at the trailer; a
  spike among 1,000 blocks kept by its column's greatest; the blocks under the pointer; a block's
  bytes (the last one short); Block size's forms and range; the hidden ops in the engine's graph
  for each mode, none with nothing wired; the port; the document's form and its defaults left out,
  a newer `kindVersion` opaque.
- **Proved in Chrome Beta** at 100 % and 200 %: a 3 MiB file of text, a
  gzip-compressed part, zero bytes and random bytes: the bars (about 3.8, 8, 0, 8), the whole
  entropy equal to the page's own Math.log2 count, a hover, a click marking the block in a Hex
  view, the Frequency mode and its hover's count.

### The Diff monitor

`features/diff/` (the node, its view, its model, its reads, its text). A monitor (kind
`monitor.diff`, the picker's _Monitors_ after Check, `LuDiff`) on two values, **A** and **B**,
compared by line or by byte. It opens wider than other monitors (840 × 380) and resizes from its
corner (at least 400 × 200).

- **Ports:** A and B on the left edge (each with its top-edge twin, as every monitor's input), and
  the outputs on the right with their bottom twins, as Check's: `same` (bool), `changes`
  (number) and `patch` (text). They sit on three rows under the bar, A's row holding `same`, B's
  `changes`, each with its source's title and its lines or size; `patch` has the third, and
  beside it why there is no patch ("only in Lines", "too many changes"), or "empty". `same`
  and `changes` are the hidden pick's (`<id>~pick`), `patch` the patch op's (`<id>~patch`)
  (`wiredSource`, `engineEndOf`), so a Diff feeds a Check or a chain. The runtime asks for the patch
  only while a wire leaves it, as asking makes the whole of it. **`changes` counts hunks**, in both modes:
  each run of removed and added lines counts one however many lines it has, each range of differing
  bytes one (and one more when the sizes differ); past the line diff's budget, the hunks found up to
  where it stopped.
- **Its diff is the engine's** (`projection/diff.ts`, ENGINE.md "The Diff monitor's ops"): the line
  diff (`<id>~diff`), the byte diff (`<id>~bytes`), or both in Auto, hidden. A side is a text as it
  is, a record as its JSON, bytes as they are; a list, a number or a bool isn't compared (the view
  says so).
- **The mode** (a choice chip, `check/choice-chip.tsx`: Lines, Bytes): chosen for it until it's
  picked. Auto: Lines when both values read as text, else Bytes. Two texts are text; a side of bytes
  gets a hidden Detect encoding (`<id>~a~detect`), and both diffs run gated by the detections, the
  one not chosen reading nothing (an empty verdict is not text: Bytes runs). The chip shows the
  one chosen (the view reads the detections' `found`). While the next answer is read (an edit, the
  detections read again) the last one stays on screen with its mode for a second at most, shown as old after 300 ms, so the rows
  never blink; a failure, a side unwired or with no value, or a cancel drops it at once. A detection that can't be read
  shows its failure, and the chip shows "…", never a mode guessed. With a side unwired the chip
  shows the node's own mode (Lines until one is picked). A mode picked shows at once; the diff Auto
  had gated off isn't read under its gated key (its key changes only once the engine has the new
  graph), so it says "Comparing…" until its own answer, never the gated one's. The graph's shape never depends on a value, so a Diff gives the same outputs whether
  it's shown or not: in a chain's definition, in an instance never opened. The line diff reads a
  side of bytes in its detected encoding, its own bytes (no decoded copy), and so does the view:
  each side's line index (`<id>~a~lines`) counts the lines in that encoding's unit, and its lines
  are decoded in it (a UTF's BOM skipped), for the rows and for the copy (always UTF-8).
- **The options** in a ⋯ menu (`ui/menu`, its button a toggle, no hover words): Ignore white space,
  Ignore case, Compare line endings, ticked; Lines only (greyed in Bytes). Line endings decide
  nothing unless Compare line endings is on: a CRLF file against its LF copy is "Same".
- **Line endings:** when A's and B's differ (each side's first line ending, `SideLines.firstEnding`),
  each side's row shows its own after its line count, "CRLF" or "LF" in the size chip's look, so the
  difference is never hidden, whether it's compared or not.
- **The bar:** the change count ("3 changes", "Same", "Over 10,000 changed lines"; the size chip's
  look), previous and next change (plain arrows, no hover words: the view's top goes to the change
  with 3 rows of context over it; next is greyed when the changes left are on screen already, the
  view at its end), the mode, ⋯, Copy and Save.
- **Running, cancelled, failed:** "Comparing…" while the diff runs, and the node's ring and bar are
  its hidden diffs' (the runtime gives the monitor the status of the one at work,
  `diffMonitorStatus`), so its ring cancels it. Each of its diffs that leaves the graph (an input
  unwired mid-run, its mode changed) has its status cleared (`clearGoneDiffs`), so a refused Lines
  never stays on the ring once Bytes answered; inside an instance, by the version shown's nodes. A
  status asked before its diff left and answered after is dropped (`withDiffStatuses`), so the
  ring doesn't come back. The view reads its answer again when its diff's status changes, so a
  read made before the engine had the graph never stays as a failure. Cancelled says "Cancelled" as
  the other monitors do, and its reads are cancelled: Run is beside it only when the Diff itself was
  cancelled; a source's cancel (which cancels what waits on it, the Diff too) is run again from
  the source's strip. A read that gets no answer yet is asked again without end while a status
  says the op runs or waits (a slow engine), else a few times (no status, idle and done are final);
  only a real error shows as a failure. A side with no value is an answer ("B has no value"), read
  once; a read the engine ended (it stopped) shows the engine's own problem, as the sheet's notice
  words it. A refusal for the memory: "Too large to compare as lines here: 25,000,000 lines need
  about 2.4 GB" (a few long lines say so too: "2 lines need about 327 MB"). Beside a failure
  the outputs' values show what a failed node's strip shows: its own error (a refusal) in the
  error's colour, "no value: … failed" for one upstream, "Cancelled". A line or a row that can't be
  read shows its failure in its place.
- **Lines** (`diff-model.ts`, `lineRows`): one column, A's and B's line numbers in the gutter, then
  `−` on red for a removed line and `+` on green for an added one (the theme's
  `tools.bitsmixer.diff`); a hunk's removed lines, then its added ones. Unchanged runs keep 3 lines
  of context on each side of a change; the rest is one row, "⋯ 214 unchanged lines", that a click
  unfolds (a single line is shown, not folded). The rows are kept as runs, so a fold of a million
  lines opens into one run. Past the budget the last row says where the diff stopped.
- **Pairs:** within a hunk, each removed line is paired with the added line most like it, in order,
  no pairs crossing (`alignPairs`: likeness by the lines' shared character pairs over their first
  128 characters, Dice's coefficient, at least one half; the pairing with the most likeness in all).
  A pair whose lengths alone keep it under one half isn't compared, and the characters and their
  pairs are numbered once for the hunk, each removed line's pairs counted through one array, so a
  hunk at the limits pairs in a few milliseconds (200 × 200 lines of 1,000 characters: 7.8 ms in
  Chrome). Every line of the hunk is asked for at once, once one of its rows is on screen, and
  the pairs are kept for the answer they were made for; a hunk of more than 400 lines, or more than
  40,000 removed × added, pairs by place instead.
- **The changed characters of a pair:** marked brighter, by the longest common subsequence of their
  characters after their common start and end, for the rows on screen only; the first 1,000
  characters of a line; a middle too large to compare (over 40,000 cells) is marked whole. Only a
  pair mostly alike is marked (at least half the longer line's characters in common); other lines
  get their row's colour only. With Compare line endings on, every row draws its line's ending
  (␍␊, ␊) after its characters (`lineDrawing`): removed, added and context rows alike, and a pair
  whose endings differ marks the difference (`endingMarks`), so CRLF against LF shows why. A line
  cut for the view has no ending read, so beside it no ending is marked.
- **A line** is laid out as the Text view's cells (tabs, controls as pictures, wide characters,
  invalid bytes as `\xNN`) on one row, no wrapping: a long one scrolls sideways (Shift and the
  wheel, a sideways wheel, Left and Right). Lines are read by number through the side's line index
  (`diff-read.ts`: the 64 KiB block holding the newline before it, the last 32 blocks kept), at most
  16 KiB of one for the view.
- **Bytes** (`byteRows`): the Hex view's columns (`hex-render.ts`'s layout, 16, 8 or 4 bytes a row
  by the width): a row holding a differing byte is shown twice, A's bytes over B's, the differing
  bytes marked once both sides' rows are read; identical rows folded ("⋯ 111 identical rows"), no
  context; the size difference after the last row ("B is 12 bytes longer"). Bytes and offsets in
  lowercase, as the Hex view and its copy write them (`hexPairs`, `hexOffset`). The first 65,536
  ranges are read and shown; past them a row says so (`changes` counts them all).
- **Copy and Save:** in Lines the engine's patch (`diff-patch.ts`; ENGINE.md, "The Diff monitor's
  ops"), with the titles of A's and B's nodes in its first two lines: an op of the view's own
  (`<id>~copy`, `usePinDrafts.patches`), in the graph while a copy or a save reads it. Nothing to copy
  when nothing differs or the budget stopped the diff. In Bytes (`diff-text.ts`) each range's offsets
  and its bytes, `-` A's over `+` B's, 16 a line, at most 256 of a range, then the size difference.
  Both are read in pieces, and a side that changes between two of them stops the copy or the save
  ("One value" in [Saving a monitor's data](#saving-a-monitors-data)). Copy shows only its ✓ and is
  capped at 16 MiB as every monitor's; Save writes the text into the file a chunk at a time (`saveMonitorText`,
  `useMonitorTexts`: each open view, the node's and the sidebar's, holds its text, and the node
  menu's and the button's save use the one held last of those still open, so closing the sidebar
  leaves the node's), suggesting `<A> - <B>.diff` (or `.txt`).
- **In the sidebar** as any monitor (`DiffMonitorView`, the shared body; pins and the temporary tab).
- **Saved** with the document (DOCUMENT.md, "The Diff monitor"): its size, its mode when picked,
  and the options that are on. The diff is never saved.
- **Tests:** `diff-monitor.test.ts` (the rows, folding and context, unfolding, the stop, the pairs,
  the byte rows and their notes, previous and next, the marks, a line's cells and endings, every
  row's ending drawn, endings in UTF-16 and UTF-32 units, the ranges' text,
  the graph for each mode and side, Auto's gates, the ports, the document); `diff-patch.test.ts` (the
  view's own patch op, there while a copy or a save reads it);
  `diff-monitor-node.test.tsx` (its size and options, the sides and outputs, the plain arrows, the ⋯
  menu, Cancelled and Run for its own cancel only, a refusal as its outputs' values, the save's
  text kept when the sidebar's view closes, reads asked again only while a status says running,
  a side with no value read once, the engine's problem, the last answer kept for a moment while the next is
  read, never a read under the gated key once a mode is picked, the chip's own mode with a side
  unwired); `engine/diff-status.test.ts` (its status from its diffs, each cleared when it leaves the
  graph, inside an instance too, a late status of one that left dropped); `chain-projection.test.ts` (a Diff in Auto in a
  definition, both diffs gated, its outputs the pick's).

### The Report monitor

Report follows Diff in the Monitors group. The node opens at the same width as Diff and resizes
from its corner. **Edit**, **Split** and **Preview** choose the editor, both panes side by side,
or the rendered report. **Show in sidebar** opens the same controls and document there.
Editing either view updates both, including the preview and outgoing HTML.

The editor uses the shared monospace text area. Its toolbar inserts Markdown around the
selection or at the caret. Ctrl+B, Ctrl+I and Ctrl+K apply bold, italic and link. A toolbar action
has its own undo step. The syntax chip offers Template's five syntaxes and escape rules.
Patterns inside code spans or fenced blocks stay literal. A named slot has one input and a
top-edge twin. **Insert slot** chooses a sheet output, writes the slot and connects it in one
step. Renaming a slot in place keeps its wire. Deleting its last occurrence removes the port
and its wire, and undo restores both. Select a name in the slot bar to jump to its first
occurrence.

Auto renders scalar values inline, long text as paragraphs, records using the format operations,
and lists as bullets. Images are drawn as pictures. Byte slots use the same encoding detection
as Diff. Recognized text formats are shown as code, readable bytes as text, and other bytes
as lowercase hex. A slot shows when it is waiting, why its source failed, or its name before
it is wired. Text and code are capped at 64 KB, and images at 10 MB.

Click an occurrence in the editor to change how it is drawn. For example, an image can use
`${chart | width=240, align=center}` and a byte slot can use `${data | as=hex}`. Options can
also be typed directly. They belong to the occurrence, so editing them keeps the slot's port
and wire. Invalid options have a hint and fall back to the default. Shell slots written without
braces need braces to take options. Options stay on one line. In percent syntax, a percentage
in a `width` or `height` assignment ends with `%` before a comma or the closing `%`.

**View** offers the monitors that accept the wired value. Choose Hex, Text, Tree, Entropy or
Image to use the monitor's bar and body in the slot. The default height is 240 px, and **Height**
accepts 80 to 1200 px. The Text view takes `encoding`, Entropy takes `block` and `mode`, and Image
takes `zoom`, up to 64, and draws a file's picture at 16 at most. Bar changes write options into that occurrence with one undo step. Choose **none**
to clear the view and its options. While a view is set, the slot ignores `as`. A slot's scroll,
stepper, folds and selection are local to its view. Tree slots have no pins. Live monitor reads
run while the slot is visible. A Text view scrolled out keeps what it detected and counted, and
asks for nothing until it's back.

Plain text and quotes flow with the document by default. Set **Height** on a plain text or quote
slot to give it a scroll box. Code and hex blocks grow to their content up to 360 px by default,
including fenced Markdown code. **Height** changes the limit on a code or hex slot. The HTML export
uses the same heights, and resolved Markdown keeps the block's full capped content.

Code blocks are coloured by their language: a fenced block's info string, a code slot's `lang`
option, or the format Auto detected. The languages are JSON, XML and HTML, YAML, TOML and INI,
Markdown, JavaScript, TypeScript, Python, C, C++, C#, Rust, Go, Java, Bash (`shell` too),
PowerShell, SQL, diff and CSS, with their usual short names (`report/highlight.ts` in src-shared). A block with
no language, another one (CSV and hex among them) or more than 64 KB of text stays plain: the
language is never guessed. The colours follow the app's theme, in the Tree view's family. The
highlighter (`lowlight`, drawing React elements) is its own chunk, loaded when a Report first has a
block to colour, which is plain until it arrives. The offline install keeps the chunk. The HTML
export and the `html` output wait for it and carry the same coloured spans, in the page's own light
colours. Resolved Markdown is the same with or without colours.

The preview supports GitHub-flavored Markdown. It accepts a limited set of inline HTML tags,
including `<details>` and `<summary>`, with only display and safe link or image attributes.
Other tags appear as text. Web links open in a new tab when clicked, and desktop and VS Code
links open in the system browser. Fragment links scroll within the preview.

An external image shows its address and an **Embed** action. Embed requests that address once
when clicked. **Choose a file…** and dropping a file on the placeholder save an image from the
device. Subsequent occurrences of the address in the report use the stored image. The
**Stored images** menu shows each address and size and lets you replace or remove it.
PNG, JPEG, GIF, WebP and SVG are supported. SVG is displayed as an image. The sheet manifest
keeps the Markdown (including occurrence options), syntax, mode and each image address with its source ID.
Sheet images use the document's embedded source entries. A chain definition keeps its own
Report image sources and passes them to its instances.

Copy gives the original Markdown. The Save button offers standalone HTML, with embedded images
and styles, and resolved Markdown. The `html` output and its bottom-edge twin give the same
HTML as Save, without the signature. The runtime reads slots for sheets and chain instances even with the editor closed.
Hex, Text and Tree views export their initial rows as searchable text. Entropy exports a chart
PNG at 720 px wide, and Image exports a PNG at its chosen zoom. Hex and Text export the initial
item of a list. Tree exports the list's outline. The chart is drawn in the exported page's own
colours on its background (`report/palette.ts`), so a page saved from the dark theme and one from
the light theme are the same.

**The signature** (`src-app/utils/export-signature.ts`) is in saved files only. The HTML has a
`generator` meta tag with the app, its version and the tool, and a small line at the page's end,
*Made with BinEye BitsMixer*, linked to the site. The Markdown has the same line after a rule, and
the app, version and tool in a comment at the end. The `html` output, the preview and Copy never
have it: other nodes read the output, so a release must not change it. The Save to file node and
saved text and bytes aren't signed either, as their file is the value itself.

The output waits while its slots are computing. Once edits settle, the runtime stages the rendered
text in the engine's chunk store and supplies its content reference to the graph.
The same preview runs when a version's Checks read Report HTML. Cancel stops the pending slot reads,
and Run starts them again. A Report with wired slots in a Repeat or run-per-item instance reports
“A Report can't make a page per item yet.” Reports without wired slots supply the same page for every
pass or item.

### Read QR's node

An op node like any other, its strips Data, Text, All, Count and Details. Two things come from the op's
internal output `facts`, a small JSON (`features/image/qr-facts.ts`):

- **Text's encoding** is a note on its strip (`qr-note.tsx`): "UTF-8", or several joined by "+". Its hover
  says why it is that one, and how many places aren't valid in it.
- **_Code_'s field** steps from 1 to the number of codes the picture has, by the same `pick` as Decode
  image's _Frame_. Before the first result it has no upper end. With no code in the picture both steps are
  off, and a number can still be typed for the next picture.

Once a search has lasted 0.3 seconds, as long as the ring waits, the first strip says how far it is, as the icon's
hover and popover do (`searchLine` in `status/state-line.ts`): "Searching: 42%", then "Trying possible code 37 of
210". The other strips say "working…", as the last run's values would stand beside another picture. Any op that calls
`Progress::setSearch` gets that line in the place of bytes done of a total.

### The Image view

`features/image/` (the node, its canvas, its data, its model). A monitor (kind `monitor.image`, the
picker's _Monitors_, `LuImage`) on an image file's bytes, or on an `image` (ENGINE.md, "Images"): the
value wired into it as a picture.

- **The formats:** PNG, JPEG, GIF, WebP, BMP, ICO and SVG, and the first frame of an animated one, told by their
  signatures (`detectImageType`), never by a name or a type: an SVG is text whose first markup is
  `<svg`, after an XML declaration, processing instructions (`<?xml-stylesheet …?>`), white space,
  a byte-order mark, comments or a DOCTYPE (with an internal subset, as Illustrator writes) when
  they're there. A BMP needs "BM", a known DIB header size at offset 14 (12, OS/2 2.x's 16 and 64,
  40, 52, 56, 108, 124) and a file size of 0 (allowed for an uncompressed bitmap) or no smaller
  than its headers, so text such as "BMW …" isn't one; an ICO
  needs 1 to 255 images and its first directory entry inside the value with a size. Other bytes
  show "Not an image this view shows. Its first bytes: 7b 22 61 …" (16), and "Raw pixels? Put Make image
  before it.".
- **A picture that changes** (another width, a file written again, an op's setting) takes the last one's
  place once it's ready (`useImageData`'s `place`, `image-hold.test.tsx`): until then the last one stays with
  its own words in the bar, dimmed after 300 ms as in a Hex view, and there's no "Reading…". A failure is said at once. The zoom and the place
  stay, through a failure too. The place is kept as it was asked for, and drawn inside the edges of the
  picture there is now. Another node's picture, or another item of a list, starts at its middle.
- **Decoded by the page, never the engine** (`use-image-data.ts`): the value is read in 1 MiB
  windows, in order, into a Blob, then `createImageBitmap` decodes a raster picture, and an SVG is
  loaded by an `<img>` from a `data:` URL, never put in the DOM (from a `blob:` URL an SVG with a
  `foreignObject` taints the canvas, which then can't be copied or exported). A decode failure says so in words,
  with the browser's own words when it gives any ("The browser couldn't decode this PNG: The
  source image could not be decoded."). Any other failure ends in words too ("The value couldn't
  be read: …"), never a "Loading…" that stays. An SVG is shown only as an image, sized by its
  `width` and `height`, else by its `viewBox` (the missing one scaled by the box's aspect, read
  from the text), and the bar shows that size. Absolute units convert at CSS's 96 px per inch
  (`mm`, `cm`, `in`, `pt`, `pc`, `Q`, `px`): Inkscape's A4, `width="210mm" height="297mm"`, is
  794 × 1123, as the browser draws it. A relative width or height (`em`, `ex`, `%`, …) gives no
  size of its own: with a `viewBox` the picture is the box's size, as one sized by its box alone
  (exports' `width="100%" height="100%"`); without one the browser's own size for the picture
  stands.
- **Limits:** 64 MiB of bytes (the value's size, when the engine knows it, or what's been read) and
  100 megapixels decoded, each refused in words naming the limit. A header's size (PNG, GIF, BMP,
  JPEG, WebP, ICO) is checked before decoding; an SVG's after. An SVG sized by its `viewBox`
  alone (a map's or a drawing's coordinates, `viewBox="0 0 20000 20000"`) isn't held to the pixel
  limit: it's drawn fitted to the view, and at 1:1 at no more than the limit (scaled down to it,
  its aspect kept), the bar saying both, "SVG · 20,000 × 20,000 · drawn at 10,000 × 10,000 ·
  140 B" (`drawnSize`). An SVG's own `width` and `height` keep the limit.
- **An `image` value** has nothing to decode and no limit of its own (Make image refuses more than 100
  megapixels). The page's graph has hidden nodes on each image output (`imageOpId` in
  `projection/hidden-ids.ts`), which run only when something asks for them: `fit`, the whole picture
  with no side over 2,048 pixels; `tiles`, its own pixels in tiles of 256 × 256; `png`, Encode image,
  for Copy, Save and a Report's slot; and `pixels`, Pixels to bytes, for a Hex and an Entropy view and
  their strips. The view draws `fit` whole. A picture that is larger is drawn from its tiles at 1:1
  and closer (`image-tiles.ts`): only those on the screen are read, six at a time, a tile scrolled
  away before it came is cancelled, and at most 128 MiB stay in memory, each tile's pixels, its bitmap and
  its drawings with other channels on. Until a tile is here its place shows the
  smaller picture. The tiles are put together on a canvas of their own, a pixel each, so no zoom
  leaves a seam between them. The next picture waits up to 300 ms for the tiles in sight, so that a width tried
  at 1:1 isn't blurred first. The bar says the size and the pixel format, "8,160 × 6,120 · RGBA 8"
  (`useImageFacts`, from the value's trailer), as a result strip and an input's row do. When no pixel of it
  shows, words over the checkerboard say "Every pixel is transparent", with "Turn Alpha off in Make image"
  straight after one (behind a Reroute too).
- **An image's channels:** the bar has the switches of the op Channels (`ChannelSwitches`), for an `image` value
  only, not in a Report's slot. They change what is drawn, one alone as grey; the value stays, and so do Copy, Save, the
  size and the format in the bar. While one is off, the hints of Copy and Save say "all channels". The view asks the engine for nothing: `image-channels.ts` makes the
  picture again from the RGBA bytes it was given, `fit`'s and each tile's, which stay in memory with their
  bitmaps, so it shows in the same frame; of a tile's drawings only those that a view shows are kept. With alpha off, a picture drawn smaller takes its colours from `fit`'s
  `plain`, read with it when some pixel isn't opaque. What is drawn is what the view of a Channels node with the same
  switches and _As grey_ draws. While one is off the switches have an amber outline, and "Every pixel is
  transparent" isn't said when alpha is off or alone. Two views of one value can have different ones; a view and
  its sidebar tab have the same, as with the zoom. In a built-in chain they work too, and the chain
  stays as it is (`VIEW_ACTIONS` in `open-chain.ts`). The op's node says under its rows when its picture became
  another kind: "Index 8, through its palette: RGBA 8", "Grey 8, with a colour off: RGBA 8" (`channels-note.tsx`).
- **Bit plane, Lowest bits and Split channels** say under their rows, quietly, what they took of the picture when
  its format doesn't say it (`op-node/pixels-note.tsx`): "Index 8, through its palette", "Grey 8: one value a pixel"
  (Lowest bits, and Bit plane on Red, Green or Blue), and on Lowest bits "5 bits left over". **Histogram** says
  the first two. **Raster operation and Compare images** say it of each of their pictures (`op-node/pictures-note.tsx`):
  "Source: Index 8, through its palette", "Source: Grey 8, one value a pixel" when it's grey beside one in
  colour, "B: Grey 8, as 16 bits (v × 257)"; and Compare images "1,099 of 64,000 pixels differ". Its _Where_ is a
  record in words, "67 × 84 at 244, 112" (`ResultStrip`'s `recordText`). An output that a
  picture just doesn't have (Histogram's _Alpha_, Compare images' _Where_ with nothing different) says so quietly,
  not as an error.
- **_Show pixels_** in the bar of a JPEG, a PNG, a GIF, a BMP or a WebP file (`showPixels` in `insert-parse.ts`)
  puts Decode image between the file and the view, to the view's left, in one step of undo. A Decode image that
  has the same file is used instead, the one with the fewest settings of its own first.
- **Make image's _Fixed_** (_Height_, _Bytes a row_) takes over the number that _Auto_ or _Fours_ worked out, in one
  step of undo, so the picture stays (`useWorkedOut`, `op-choice.ts`). Another choice puts that number back to
  its default in the same step, so a document never holds a hidden number that nobody typed. A typed one is kept.
- **Decode image** (`decode-facts.ts`, `decode-view.tsx`) shows what its internal output `facts` says. With a
  file that has frames, or one frame that is only a part of its canvas, its node has _Frame_ ("‹ 7 / 48 ›",
  typeable, and a port), _Take_, a small picture of the frame on the Image view's canvas, and two lines, which
  keep the node's height the same for every frame: the delay in milliseconds and as the file writes it, or "Not
  in the animation" for frame 0, with the palette's colours, and "own palette" where a GIF's frame has its own;
  then the frame's size and place. They stay, empty, for a frame that's refused. Its outputs _Frames_ and
  _Delay_ show too. A file with one picture has none of these rows (`param-rows.ts`), unless one is set or
  wired; a chain's definition shows them while it has no file. _Orientation_ is there with a file that states one, 1
  included, by the same rule; beside its number it says what sets the picture upright, "6 turn right by 90°". Under them, quietly, "Not applied: Display P3,
  turned right by 90°" (not sRGB, whose colours are shown as they are), which byte of a BMP's pixels isn't used,
  how many pixels a run-length encoded one leaves out, that a progressive JPEG stops before its finest details,
  that a JPEG's end mark is missing, that a WebP's end is empty, how many more pictures a JPEG has, and in amber
  the rows kept of a damaged
  file and why, or with _Keep damaged_ on and nothing to keep, "No rows are sure to be right". An error says where the damage is, so it takes two lines in its output's row
  when it needs them; the row keeps its height. So does a chain's error, which starts with where in the chain it
  is, and a converter's error, on every node. While the next frame is made, or when it's refused, the last picture's rows and the count stay. What a
  value gave is remembered by its key and its file's, never by the node, so a sheet shown again draws its nodes
  at their height from the start (the keys come from the graph on its way to the engine, `runtime.keysToCome`).
- **Decode image's _All frames_ and _Delays_** have their rows with the other rows of an animation. _All frames_ is made
  only when something is wired to it. Until then its row says how many there are, "48 images", from `facts`, as
  reading the list would decode every frame. While it's made the row says "Frame 37 of 300" (`framesLine`).
  Another _Frame_ doesn't make it again.
- **Decode image on a list of files** has the settings of an animation, as one may be among them, but no small picture and
  no facts, and the rows of outputs left out show only while they have a wire.
- **Read QR's _Pictures it can't read_** shows only with a list wired in, or in a chain's definition (`OF_MANY` in
  `param-rows.ts`).
- **Turn with a wire on _Orientation_** (`turn-orientation.ts`): _Mirror_ and _Turn_ show what the number comes to,
  disabled, with the hover "Orientation sets it; remove the wire first", or "no value" for a number that is refused.
  The document keeps the node's own settings, and they are back when the wire goes.
- **An SVG** (`svg-notes.tsx`): Decode image, on its node and in its chip's popover, says "An SVG, drawn 1,000 × 1,000 on
  white". It and Draw SVG say in amber what isn't drawn and how often, "Not drawn: text (3), masks (1)", and that
  the picture is all white, all black or empty when nothing shows on its ground, with the ground to choose. When something
  isn't drawn only that is said, as another ground may show no more. _Turn into Draw SVG_, in the menu of such a node, puts a
  Draw SVG in its place, with the wires of its picture (`turnIntoDrawSvg`), selected if the old node was. An Image view
  of an SVG's bytes shows it as the browser draws it, with its texts, and has no _Show pixels_.
- **An image's size and format** on a strip, an input's row and a Hex view (`use-image-facts.ts`) stay up to a second
  while the next value is made, as any result: a value that comes sooner shows no "working…".
- **The canvas** (`image-canvas.tsx`) draws the picture over a checkerboard of 8 px squares where
  it's transparent (`tools.bitsmixer.image`), centred, with a hairline round it when it's smaller
  than the view. Fit shrinks a picture larger than the view by the fraction that fits it, smoothed,
  and enlarges a smaller one by the largest whole scale that fits (at least 1), so each of its
  pixels (a QR code's modules) is the same number of screen pixels. Upscaled, its pixels stay
  square (no smoothing); downscaled, it's smoothed. A
  picture larger than the view pans by a drag or the wheel (the wheel then zooms the sheet only
  with Ctrl).
- **The bar:** what the picture is, "PNG · 296 × 296 · 1.2 KiB", then the zoom: its scale ("Fit",
  "3×"), Fit, 1:1, Zoom out and Zoom in. Zoom in steps from Fit to the next whole number above
  Fit's scale, then by one to 16×; Zoom out steps back by one, and from 1:1 to Fit. With an `image` it goes
  on to 64×: 20, 24, 28, 32, 40, 48, 56, 64 (`PIXEL_ZOOMS`). A file's picture with a larger zoom saved is drawn
  at 16×, and the saved one stays for the next `image`.
- **Pixels** (`image-pixel.ts`, `pixel-reader.ts`, `pixel-line.tsx`), of an `image` only: a file's picture is
  the browser's, whose values aren't known to be the file's.
  - **A grid** from 8× (`drawPixelGrid`): dashes one point of the screen wide, light and dark in turn, so that
    it shows on any picture. None on a sheet zoomed so far out that a pixel is less than 6 points wide.
  - **The pixel under the pointer**, from 1:1 on, is said over the bar: "12, 40 · R 200 G 100 B 50 A 255 ·
    0x13EC30", its place, its values and its offset in the image's rows. They're read from the value (4 KiB at
    a time, one read at a time, the last wanted next), never from what is drawn: 16 bits a channel are said
    whole, RGB565 and RGB555 as their 5 and 6 bits, a palette's with its index, and channels that are switched off
    too. A is said when the picture has one. While a read is out the line stays at the last pixel whose values
    are here, for 200 ms at most (`useSaidPixel`): then the place and the offset stand alone. The
    words stand after the bar's own, or in their place where there's no room, and over the tools
    only while the pointer is on the picture: nothing in the bar moves. Where they don't all fit, whole parts give
    way, the offset with the pointer on the picture, else the values, by the widest line the picture can have:
    "814, 449 · 0x2BE5B8"; the place always stays, and the hover text is the whole line.
  - **The offset** is the Hex view's, which shows the same rows (`pixels`), and for Make image also the one in the
    bytes wired into it. A pixel of 1 bit has the byte that holds it.
  - **A click** selects a pixel (`use-selected-pixel.ts`), with a frame round it, and marks its bytes ("Highlighting"); a click on a byte
    in a Hex view selects its pixel and pans to it. A press on a node that isn't selected selects the node alone,
    and a drag of 4 pixels or more pans. The arrow keys move the selected pixel. Escape, a click
    beside the picture or on the empty sheet, and a cleared selection end it. It stays with a picture that
    changes, as long as that has the place. The node and its sidebar tab have the same one. It isn't saved, and has no step of undo.
  - Copy, Save and the sheet's exports show no grid, no frame and no line. A Report's slot says the pixel under the
    pointer, and selects none.
- **A list** (Parse media's Pictures: an Exif thumbnail, a JPEG's MPF images) shows one item at a
  time, as the Hex view: the stepper in the bar after the picture's words, built from
  `useListView`, and the item's range read as the value (`useImageData`'s `range`), never the
  list's whole value. A list over its source (Pictures) has the whole file as its payload, so a
  read from 0 would be the file's main picture. After a step or a change of the list, nothing is read
  until that item's range in that value is there (`useListView`'s `current`): a step says "Reading…", and a
  changed list keeps the picture. The bar's words are the item's; an empty list says
  the list's "The list has no items"; an item that isn't a picture says "Not an image this view
  shows" with its own first bytes. The node and its sidebar tab show the same item
  (`useListView`'s `shared` key: the monitor, and a Report slot's input), kept while either is
  shown. Copy image copies the item's picture; Save, from the bar or the node's menu, writes the
  item's bytes alone (`saveMonitorDataFromMenu`'s `item`), greyed while the list has no item.
- **A list of images** (Decode image's _All frames_) steps alike, and the picture before stays until the next one can
  be drawn, so nothing blinks. The zoom, the part shown, the channels and the selected pixel stay from one to the next. The
  pixel's bytes are marked where the image lies in the list (`use-selected-pixel.ts`).
- **A narrow bar folds its zoom buttons** (`use-bar-fold.ts`): when the bar can't hold every tool
  with the picture's words at their full width, Zoom out and Zoom in leave the bar first, and their
  actions move to a menu the zoom label opens (folded, the label is a button, "Fit ⌄", the app's
  `ContextMenu` with both items and their disabled states; while they fit, it's a plain label). Measured, never guessed: a
  `ResizeObserver` on the bar, its items' widths and gaps, the words' full width (`scrollWidth`)
  and the folded buttons' width as last shown; the content changing (a step, the words) fits
  again. Widened, the buttons come back. With an image, or a file that has _Show pixels_, Fit and
  1:1 go into that menu too when that isn't enough: _Show pixels_ and the channels never fold away, and the
  channels say that the view isn't the whole picture. Below that, the words truncate as before. The same in the
  sidebar tab, where a bar too narrow to show the words at all (`bar-fit.ts`) folds too.
- **Saved** with the document (DOCUMENT.md, "The Image view"): its size, its zoom and its channels.
- **The hosts:** the web app and the desktop app set no Content Security Policy, so `data:`
  images load; the VS Code webview's policy allows `img-src data:`
  (`src-vscode/src/app-html.ts`). The PWA's service worker doesn't see `data:` URLs, so a picture
  shows offline as online.
- **Tests:** `image-monitor.test.tsx`: each format's signature, SVG's forms (an internal subset, a
  style sheet's instruction) and what only looks like one (text "BMW …", BMP and icon headers
  that don't hold); every BMP header size and a file size of 0; each format's header size and an
  SVG's from its viewBox; an SVG's absolute units, one length with a unit and the other from the
  viewBox, and relative units, with a viewBox (the box's size, under the box-alone rule) and
  without one; a viewBox-only SVG past the pixel limit, drawn at the limit; the
  limits at and past them; the header's words; the zoom's
  steps, Fit's scale (whole when enlarging), the smoothing and the pan's clamp; Generate QR into
  an Image view (the op in the engine's graph, the view out of it, the document's form, the windows
  read and decoded by a stub, not an image, a refusal before decoding, a decode failure, a read
  that fails in words, an SVG sized by its viewBox, one drawn smaller than its viewBox, a value
  over 64 MiB). `image-list.test.tsx`: the view on a list of pictures over a source (the item's
  range read, not the list's, its size in the bar; a step reads the next; an item that isn't a
  picture; an empty list, its Save greyed; Save given the item shown). `image-pixel.test.ts`: every pixel
  format's place, bytes and values against ones worked out by hand. `pixel-reader.test.ts`: the reads and their
  order. `pixel-view.test.tsx`: the line, the selection, both ways of the marking, the keys and what ends it.

### Copying the Image view

**Copy image** is immediately before Save and is also in the Image view's menu. An original PNG
supplies its bytes directly. Other images are drawn at decoded size and encoded as PNG, up to
16,777,216 pixels. An `image` value is the PNG that the engine writes, at any size.
GIF uses the frame shown in the view. SVG includes both the rendering and its markup in the same
clipboard item. The menu offers **Copy SVG text** when image writes are unavailable and the host
can write text, including for SVGs above the pixel limit. A clipboard refusal disables image
copying for the page, including when the clipboard responds after encoding starts. An encoding
error describes its failed copy, losing focus or
activation asks for another click, and a successful copy announces “Copied.”

### Saving a monitor's data

Every monitor bar keeps its information on the left and its actions on the right. **Save the data
as a file…** is the last action on the right of the Hex, Text, Tree, Entropy, Check and Image bars
and is also in each monitor's header menu (`features/save/`). Text and Image have Copy immediately
before Save. Tree offers **Copy the path** in the footer beside the path. The Image bar has the
format chip on the left and the zoom readout, Fit, 1:1, zoom buttons, Copy and Save on the right.
The Save actions show why they are unavailable when the input has no value, fails or is cancelled.

- **What it saves:** the value wired into the monitor, as bytes, as the engine gives them
  (a record's or a list's bytes as they are). An `image` is saved as a PNG from every view, and by
  Save to file. Check saves the value of its first wired input from
  top to bottom as displayed. If that first wire has no value, Save is unavailable.
- **Where:** through the sources' save path (`saveBytesAs` in `links.ts`), the user's choice always
  first: the desktop's save dialog; VS Code's save dialog, written by the extension at once from the
  editor's folder; the web's file picker, or a download where there's none (from a scratch file in
  the origin's private file system, its name each save's own). Only the picker's own cancel
  (`AbortError`) is a cancel; any other failure reaches the notice. The browser opens the picker
  only from a recent click; when the click was too long ago (the value's first window, which names
  the file's type, took long), the picker's `SecurityError` makes the notice offer the save, "Ready
  to save Generate QR.png" with **Save…**, whose click opens the picker and goes on with the same
  save, and a close control. The offer is for the value as it was: it goes when the value's key
  changes (an edit upstream; a source's offer when the source changes), when another sheet,
  definition or document is shown (node ids repeat between sheets), or by its close control. The file
  the engine writes is opened as a save target, and it writes no other (ENGINE.md, "Documents"). On
  the desktop the host refuses a save into a file the engine reads (a value's source, the document),
  by any name of it: "This file is being read by the sheet; choose another name" (HOST.md).
- **In stretches:** the page reads only the value's first 1 MiB, for the file's type. The engine
  writes the value into the file itself (`valueWrite`: ENGINE.md, "Documents"), a stretch at a time
  as the page asks (`writeInStretches` in `save-value.ts`), each before the next, so a value of
  hundreds of MiB is never held whole. A stretch is 1 MiB at first, twice the last one while they
  take less than 0.1 s, to 16 MiB, and half of it once one takes more than 0.4 s, so the progress
  moves on a slow value too. One asked when the engine restarted (`engine-gone`) is asked again at
  its place, as the monitors' reads, unless each engine stops at it: the save ends then. A text the page
  makes (a Diff's patch, a Report) goes to `fileWrite` 1 MiB at a time.
- **One value** (`steady-reads.ts`): the file holds the value as it was at its first window: the
  save keeps the value's key (`value-keys.ts`) from that read. An edit that changes it while the save runs (a
  parameter upstream), seen as a new key, fails the save: "The data
  wasn't saved: the value changed while it was being saved." Only
  the first window is read again after an edit, before anything is written. The keys change only
  when a sync ends, while a stretch asked after an edit reached the engine is already the new
  value's: a stretch counts only when no edit was in flight from its ask to its answer (the
  client's generation unchanged and synced). Otherwise, or when an edit ended it (`stale`), the save
  waits for the sync and compares the keys: a new key fails it, the same (an edit undone) writes the
  stretch again, over what it wrote.
- **Progress:** a save running longer than about a second shows "Saving the data… 12 MiB of
  300 MiB" in the notice, with **Cancel**, which cancels the engine's write: it stops within a piece
  of 1 MiB, or at once while the value is still computed, and the file is removed only when the
  engine has answered. On the web and in VS Code the copy into the chosen file is its own stage,
  "Writing the chosen file… 120 MiB of 300 MiB", its Cancel aborting the copy, which commits
  nothing. In VS Code a Cancel after the last piece was read is too late: the save completes. The
  notice shows only the current save's state: a save that starts puts an earlier one's words away.
- **The suggested name:** the view's own name when it has one ("Names"), else the title of the node
  the value comes from, through any Reroutes ("Generate QR", a File's file name). A Diff's text
  without a name is called by its two sides ("Key - Message.diff"), a Report's files by its title
  ("Report.html"). The value in a Report's slot is saved under its own node's title, never the
  Report's name. The extension is from the first 1 MiB: an
  image's own (`.png .svg .jpg .gif .webp .bmp .ico`), `.json` for UTF-8 that starts as JSON does
  (and parses, when the value is no larger), `.txt` for other valid UTF-8 without C0 controls
  besides tab, CR and LF, else `.bin`.
- **Greyed with the reason:** "No value" (nothing wired, or a missing input upstream), "The value
  failed", "Cancelled".
- **A save that doesn't finish** (a failure, or its Cancel) leaves no partial file: the desktop's
  host removes the staging file beside the chosen one, so a file that was there keeps its bytes and
  its time ("The chosen file still holds what it held before."), and a new name leaves nothing
  (HOST.md, "A save over a file"). VS Code's editor-folder file goes (the user's file is written
  only whole), and so do the web's scratch file and the picked file. Chromium empties a chosen file
  as the picker closes, and the copy writes a side file that replaces it only when it commits, so
  after a failure the chosen file is empty and is removed; one that still holds bytes (a browser
  that leaves it as it was) isn't touched, and the notice says "The chosen file still holds what
  it held before." A failure after the picker and before the fill (the engine's start, the
  scratch file) removes it too. A quiet notice along the
  canvas's bottom says so for a few seconds, "The data wasn't saved: … The partial file was
  removed.", with the engine's words for its error (`errorText`), else the host's or the browser's
  (`save-notice.tsx`, the bypass notice's place and look). Where the browser can't remove the file,
  or the desktop wrote into the chosen file itself (its folder allows no new file), it
  says "The file holds only part of the data." A cancelled dialog says nothing. On the desktop
  the host opens only a path its own save dialog returned, so a path from anywhere else is refused
  and the notice says so.
- **A source's save** (an embedded source's Save the data as a file…, and the one that *Link to a
  file instead* begins with) shows in the same notice, with the same progress, Cancel and words: its
  failure, or the "Ready to save" offer, is the save's, never the source's, so the source stays as
  it was (`source-actions.ts`, `followSave`, `settleSave`). A save of the document meanwhile doesn't
  stop it; showing another document does.
- **Tests:** `save-value.test.ts`: each extension, a window cut inside a character, the names made
  safe, the greyed states, and the chunked write against a stub writer (each window written before
  the next is read, one window held at a time, the end found by size or by a short window, the
  first window not read twice, an empty value, a cancel). `save-monitor.test.tsx`: the menu's save
  names the file by the upstream node, through a Reroute too; a failure in the host's words and an
  engine error in its words, with the file removed; a window read and written again after the
  engine restarted; a value that changes mid-save (a new key, a window ending stale) failing in
  words with none of the new value written; an edit landing between a write and the next read
  waited for and failing at its sync, and an edit undone before its sync reading the window
  again; the first window read again after an edit; the offer dropped by a new key, another
  sheet, document or definition, and closed by its control; a long
  save's progress and its Cancel; the copy's own stage and its Cancel; the "Ready to save" offer
  and its Save…; an earlier failure put away by a new save; a cancelled dialog shows nothing.
  `save-bytes.test.ts`: the web's picker before the fill and the copy, only `AbortError` a cancel,
  a `SecurityError` waiting for a new click, each save's own scratch file, the removal after a
  failure before the fill, a failed fill or copy (a chosen file that still holds data untouched),
  the copy's bytes and its stop, a browser that can't remove; the desktop's dialog, its save
  target, its removal. `source-save.test.tsx`: a source's failed save leaves it ready and shows
  the notice, its "Ready to save" offer (dropped when the source changes, closed by its control),
  and its start putting an earlier failure away.

### Save to file

The monitor group contains **Save to file**, with one byte input and no engine operation. A text
wire supplies UTF-8. Chain definitions cannot contain this node, and collapsing a selection that
contains one is refused. The node's title, or the upstream title, suggests the file name using
the monitor save's extension rule.

The bar shows the wired value's size chip first, followed by the selected filename or short state
in the same monospace font as the Hex bar's offset. The bar and quiet status line use parameter-row
padding inside the node body. The side input is anchored to the bar and its twin is on the top edge.
Actions sit on the right. Longer status messages sit under the bar. **Choose a file…** opens the
host's Save dialog, and the file's name opens the popover a source's file has (above, "Where the
file lives"), with **Copy path** and **Show in folder**; a folder's name opens it with **Open
folder**. The host knows both by the node's own choice, so neither asks, after a restart too. **Write** replaces the whole file each time it is pressed.
Text actions in node bodies and bars, such as **Load file…**, **Query…**, and **Write**, use the
shared outlined `NodeActionButton`, with its hover, keyboard focus, pressed state, and unavailable
reasons. Parameter helpers such as **Generate** and **Set to now** use `EdgeChip` in the field’s
edge pill, including when a chain exposes the parameter. It is the pill's first item: `edgeAction`
of `BytesField`, `TextField` and `CompactNumberInput`. A number field's pill shows at rest, hovered
and while editing, as the bytes field's does (`EdgeStrip`, fainter while editing). Pressing the
action starts no edit, and the draft being typed is replaced; the draft's length can decide how many
bytes Generate gives (ENGINE.md, "UUIDs and stored parameter actions"). A wired parameter has no action, and
where a chain's instance gives the parameter's value it is disabled.
The menu offers **Choose another file…** and **Forget the file**. An unavailable value and a write
in progress each give a disabled reason. A successful write says “Written <size> at <time>”.
Progress and cancellation use the monitor save notice. Failures use the same wording on the
node. A copied sheet can say “Another copy of this sheet writes to <name>. Use it here?”
It offers **Use it here** and **Choose a file…**. Neither choosing nor adopting writes the input.
Where writable handles are unavailable, each press of **Write** downloads the value under the
suggested name.

A list of images or bytes shows its file count and offers **Choose a folder…**. **Write** numbers
the items from 1, using the last item's digit width. Images are written as PNG and byte items use
the extension their own bytes suggest. The file choice for a single value and the folder choice
for a list are kept independently. An empty list disables **Write**. For other lists, the node
suggests **Item at** and **Join**.

Before writing, the app asks about a list of more than 1,000 files, and about files that are there
already under these names. A node doesn't ask again, while the document is open, about names it
wrote itself or was told to replace; another node that writes into the same folder asks for itself.
The save notice counts complete files and can cancel the current write. On a stop or a failure
the node reports how many files finished. At the end it shows the count, total size and time,
and how many files with the same base name and other numbers are left from earlier writes.

## Encodings 2c

- **The encoding picker's groups:** Japanese (Shift_JIS, EUC-JP, ISO-2022-JP), Chinese (GBK,
  gb18030, Big5), Korean (EUC-KR), Thai (windows-874), after KOI8 ("The encoding control").
- **The Text view and the Input** read a CJK encoding as any other, its codec loaded on first use;
  a Shift_JIS file decodes in the Text view, and a text typed in the Input's Text mode as EUC-KR
  gives its bytes.
- **Decode text's _Detect_:** the picker's first chip (the parameter's `values`). The strip then
  starts with a quiet italic note in the warning colour, "detected: SJIS" (the encoding's short
  name), from the hidden Detect encoding the page runs on the same input (`detected-note.tsx`;
  ENGINE.md, "Decode text's Detect"). Its hover lists the candidates, best first, under "Detected
  from the first 64 KiB, best first": each its name and score on one line and its reason in words
  under it ("no errors; 90 % letters, all Han; 99 % of the Han common"), the best in bold; 12 at
  most, the list scrolling itself. A click on one sets it as the encoding, so the node no longer
  detects (its title says so). The note's hover closes after a moment off it, as the other notes'.
- **Detect encoding** (`text.encoding.detect`, _Text_): bytes in, _Encoding_ (its id, a text) and
  _Candidates_ (a record: a Tree view shows each candidate's encoding, score, errors and why).
- **Fix mojibake** (`text.encoding.fix-mojibake`, _Text_): a text in; _Wrong encoding_ (Auto, the
  first chip, or any) and _Right encoding_ (UTF-8 by default); the text out and, on its own strip,
  what was fixed ("UTF-8 read as Windows-1252, twice"). Its hover says a text it can't make better
  comes out as it was.
- **Regex on bytes:** Find all, Matches regex, Replace by regex and Split's pattern take bytes;
  the pattern's characters are bytes (`\x89PNG`), a character past U+00FF is the field's error,
  and the templates are offered on bytes as on text. Find all's _Matches_ on bytes highlight the
  matched bytes in a Hex view.
- **Proved in Chrome Beta** at 100 % and 200 % (30 checks at each scale): a row dragged, a _starts
  with_ failure highlighted, a typed number with a group separator; a Shift*JIS file decoded; EUC-KR
  typed in the Input and read back in the Text view; Detect encoding on a Big5 and a windows-1251
  file with the Candidates in a Tree view; Decode text on \_Detect*, its strip, its hover and a
  click fixing the encoding; Fix mojibake once and twice; Find all `\x89PNG` on a file with PNGs
  inside, the matches in a Hex view.

## Auto encoding, sizes and Strings' cap

### The Text view's Auto

- **The picker's first chip is Auto** (`text-monitor-node.tsx`, `encodings/auto.ts`;
  the picker's `extras`, with the trigger's own words). It's a new view's encoding (`TEXT_AUTO`);
  a view in a document keeps the encoding it was saved with (DOCUMENT.md).
- **The detector is the engine's Detect encoding** (ENGINE.md), the same code as the op and Decode
  text's Detect, never one in TypeScript: the glue puts a hidden one on the bytes the view shows
  (`textDetectId`, `<view>~autoDetect`; a list's item when it's a list), and the view reads its
  _Encoding_ and its internal _Found_. It reads the value's first 64 KiB, and runs again only when
  the value changes (its key), never while the view scrolls.
- **The bar says what it found:** `Auto: windows-1253`, `Auto: shift_jis`; its hover says it's
  detected from the first 64 KiB. **Nothing detected** (_Found_ false: a binary, its readings full of
  control characters, or errors in every reading): UTF-8, and `Auto: UTF-8, nothing detected`.
  **An encoding this view can't decode** (a newer engine's): UTF-8, and `Auto: UTF-8, <id> isn't
read here`. Nothing is guessed past the detector's answer.
- **Until the answer**, nothing is laid out (no reading flashes before another); the bar says
  `Auto`.
- **The line index** counts in the encoding read (`usePinDrafts.detected`: a UTF-16 text's newlines
  are two bytes), so the glue adds it once Auto has its answer; it also keeps a 1 GiB count from
  holding up the detector on the web's one thread.
- **A text value** (and a record's JSON) is UTF-8 as before: the picker is locked and says why, and
  no detector is added.
- **Choosing an encoding** sets it, as before; **choosing Auto** goes back to detection.
- **Measured** (Chrome Beta 159, my WebAssembly engine, a 1 GiB file of Greek text in
  Windows-1253): from the wire to `Auto: windows-1253`, 129 ms (three runs); a 1 MiB file, 146 to
  957 ms. A bare Detect encoding node on the 1 GiB file: 129 ms. Reading the record instead (a
  first try) took 2.5 to 3.4 s, as it shares the whole input.
- **The Hex view's text column** is unchanged: it shows ASCII.

### Number fields that read sizes

- **Which fields:** a number parameter marked `"unit": "bytes"` in its op.json (ENGINE.md, "How to
  add an op"): sizes, offsets and lengths in bytes, _Most output_ among them. A count of items,
  characters or bits isn't one.
- **The shared control:** `CompactNumberInput`'s `sizeUnits` (`ui/controls/compact-number/`;
  `src-shared/typescript/utils/size-units.ts`), off unless asked for, so Words is unchanged and can use it later.
  `number-param-field.tsx` turns it on for a marked parameter.
- **What it reads:** an integer and `0x…` as before (read first, so `1B` in a hex field is 0x1B);
  then a number, maybe with a decimal part, and a unit, with or without a space, in either case:
  `KiB`, `MiB`, `GiB`, `TiB` (1,024 based), `kB`/`KB`, `MB`, `GB`, `TB` (1,000 based), `B`. A
  decimal counts only when it's a whole number of bytes (`1.5 MiB` is 1,572,864; `1.3 KiB` isn't).
  A negative only where the parameter takes negatives (Slice's `-20 MiB`); elsewhere it's out of
  the range, as before.
- **Refused in words:** while the text isn't a size, the pill says `not whole bytes` or
  `not a size` in red, and the field's hover says why, then the range ("1 G isn't a size: type a
  whole number, 0x…, or a number with KiB, MiB, GiB, TiB, kB, MB, GB, TB or B (1.5 MiB). From 0 to
  …"). Escape or leaving the field puts the value back, as before.
- **What it shows:** the number, stored as before (the unit isn't stored), and in the pill, first,
  the value in the largest IEC unit that divides it (`1 GiB`, `1,536 KiB`, `-2 KiB`), written as is
  (never upper-cased), a little brighter than the other chips; nothing when no unit divides it. It
  follows the text being typed. The pill stays on one line then, wider than the field if it must.
- **A wired parameter** shows the wire's value, with its unit after its kind
  (`4096 uint32 | 4 KiB`), never editable.

### Strings past Most matches

- Strings gives the first _Most matches_ runs (ENGINE.md, "Strings"), and the node's status icon
  shows the cut's scissors with a note: "The first 1,048,576 runs: the input has more. Raise Most
  matches or Shortest for the rest" (`truncated`, after `cut`, in its tone). The page reads the op's
  internal _Truncated_ output and its _Count_ when the value changes (`use-node-states.ts`,
  `useTruncated`), for any op with a `truncated` bool output.
- **Measured** on Pattern's 1 GiB of `runs\0` (214 M runs) at _Shortest_ 4: the first 1,048,576 runs
  and the note in about 4 s in Chrome Beta (WebAssembly) and 25 s on the desktop (native, a Debug
  build).

## The legacy hashes and ciphers

The ops are ENGINE.md's ("The legacy algorithms"); the page draws them from their specs, as AES's.

- **MD4, RIPEMD-160 and Whirlpool** are Hash ops with no parameter, beside MD5 and SHA-1. HMAC's and
  PBKDF2's _Hash_ select gains MD4, RIPEMD-160 and Whirlpool at its end.
- **DES encrypt and DES decrypt:** _Variant_ is segmented (DES, 3DES 2-key, 3DES 3-key; DES by
  default); _Mode_ a select (ECB, CBC, CFB, OFB; CBC by default); _Key_ and _IV_ bytes rows with a
  port; _Padding_ segmented (PKCS #7, None) for ECB and CBC, and _IV_ for CBC, CFB and OFB
  (`visibleWhen`). The key's hover says it's 8, 16 or 24 bytes as the variant says, that each 8
  bytes' low bits (parity) aren't used, and that a weak or semi-weak key is accepted with a note. A
  key of another variant's length is the node's error in words ("3DES with three keys takes a
  key of 24 bytes: this one is 16 bytes").
- **Blowfish encrypt and Blowfish decrypt:** _Mode_, _Key_, _IV_, _Padding_, as DES's. The key takes
  1 to 72 bytes: its hover says the standard's range is 4 to 56 bytes (32 to 448
  bits), that 1 to 3 and 57 to 72 are taken because other tools take them, and that past 56 bytes
  a key doesn't add strength in every bit. A key of 0 or 73 bytes is the node's error in words
  ("Key is 73 bytes; it must be 1 to 72"). No note in the status for a key outside 4 to 56.
- **The wrong key or IV:** decrypting ECB or CBC with PKCS #7 under another key mostly ends in a
  padding that isn't valid: the node's error says so, "The PKCS #7 padding of the last block (at
  offset N) isn't valid: the key or IV is wrong, or the bytes aren't this cipher's, or they have no
  padding", on its strip and status icon, and the nodes after it stop at it.
- **A weak DES key is a note, never an error** (`weakKey`, after `truncated`, in the status's quiet
  tone, its glyph a key with its bow in the warning colour). The popover says which: "A weak DES
  key: encrypting twice gives the plaintext back (FIPS 74). Accepted, as the standard does"; "A
  semi-weak DES key: its pair key decrypts what it encrypts (FIPS 74). Accepted, as the standard
  does"; "These 3DES keys cancel: with K1 = K2 or K2 = K3 it is single DES, a 56-bit key". The page
  reads the op's internal _Weak key_ number when the value changes (`use-node-states.ts`,
  `useWeakKey`), as Strings' Truncated is read; an ordinary key (0) shows nothing.
- **The picker** finds them by their aliases: "md4", "ntlm", "nt hash", "ripemd", "rmd160",
  "bitcoin", "hash160", "whirlpool", "nessie", "des", "3des", "tdes", "triple des", "des-ede3",
  "des-ede", "tdea", "blowfish", "bf", and "legacy" for all seven; HMAC's "hmac-ripemd160".
- **Bypass and repeat** work on all four cipher ops: DES's declare their pair (in → out), since
  their _Weak key_ output is internal.

## The fast hashes

The ops are ENGINE.md's ("The fast hashes"); the page draws them from their specs, beside the other
Hash ops.

- **xxHash:** _Variant_ a select (XXH32, XXH64, XXH3-64, XXH3-128; XXH64 by default, as xxhsum's);
  _Seed_ a number field with a port, an `int` from 0 to 2^64 − 1 (a number field,
  not a text parameter with `maxBits`; "Integers past 2^53" below): typed in decimal, in hex after its
  BASE chip is switched to 16, or with `0x` in any base (the chip turns to 16); stored exactly,
  `"0xffffffffffffffff"` past 2^53. Past 2^64 − 1 the field is red with the range in its hover and
  nothing is stored. XXH32's own 0 to 4294967295 is the op's: a bigger seed is the node's error in words
  ("Seed is 4294967296: XXH32 takes a seed from 0 to 4294967295 (0xFFFFFFFF)"), on the strip and in
  the status popover. The field is 168 px, as Random's seed: 20 decimal digits fit at its smallest
  font.
- **MurmurHash3:** _Variant_ (x86*32 by default, x86_128, x64_128) and \_Seed*, an ordinary number
  field (0 to 4294967295) with a port. The output's hover says how other tools show it: Python's
  `mmh3.hash` as a signed 32-bit number (Read number: int32, signed, little-endian), `mmh3.hash128`
  as an unsigned 128-bit one (int128, unsigned, little-endian).
- **FNV:** _Variant_ only (FNV-1a 32 by default; FNV-1 32, FNV-1 64, FNV-1a 64). FNV has no seed.
- **The hovers** say each is fast and not for security, in one line; there's no status note.
- **The picker** finds them by their aliases: "xxhash", "xxh", "xxh32", "xxh64", "xxh3", "xxh128",
  "xxhsum", "murmur", "murmurhash", "mmh3", "fnv", "fnv1a", "fowler noll vo", and "fast hash",
  "non-cryptographic" and "checksum" for all three.

## Prefixes and integers past 2^53

### Number fields read 0x, 0b and 0o

- **Where:** the shared control, `CompactNumberInput` (`ui/controls/compact-number/`;
  `src-shared/typescript/utils/integer/prefixes.ts`), so every integer field has it: Words' and BitsMixer's.
- **What it reads:** `0x1F`, `0b1010`, `0o17`, the prefix in either case, in a field of any base,
  with a leading `-` where the field's range takes negatives (`-0x10`); `_` between two digits
  (`0xFFFF_FFFF`, and `1_000` in the field's own base), as C++, Python and JavaScript write them.
  Exact at any width (BigInt).
- **After the field's own forms:** a text the field's base reads as it is stays the field's, so
  `0b12` in a hex field is 0xB12 (as `1B` is 0x1B) and `0x…` in a hex field is its own.
  A prefix is read when the field's base can't read the text. With `sizeUnits`, sizes come after
  the prefixes.
- **The base chip:** on commit the prefix's base becomes the field's (`onBaseChange` with 16, 2 or
  8), so the text stays as typed. A field whose owner keeps no base reads the number and shows it in
  its own base. The chip's toggle goes from 2 or 8 back to decimal, and between 10 and 16 as before.
  BitsMixer keeps 2 and 8 in the node's `forms` (`bin`, `oct`; DOCUMENT.md).
- **Refused in words,** in every integer field: the pill says `not hex` (`not binary`,
  `not octal`), `no digits` or `no units` in red while it's typed (as short as a size's word: the
  pill is the field's width and is cut past it), and the owner hears why
  (`onTextProblem`). A BitsMixer parameter's hover says it before the range: "0x1G isn't a base-16
  number: G isn't one of its digits", "0x has no digits after its prefix", "0x10 MiB: a size takes
  no prefix (type 16 MiB, or 0x1000000)". A value past the range is the field's, as for any number
  ("… is outside 0 to 18446744073709551615: the node keeps …").

### Integers past 2^53

- **Words' way, with the documents' common reader:** an `int` parameter's value is a BigInt on the page and, in the
  sheet, the document and the engine's bindings, a JSON number up to ±(2^53 − 1) and past it
  `intToHex`'s `"0x…"` of its 64 bits (`src-shared/typescript/format/common/int-value.ts`, as a
  Words document writes its integers; `tools/bitsmixer/number-param.ts`'s `toStored`). A negative one is its two's
  complement (`"0x8000000000000000"` is −2^63). Read back with `readInt` (a JSON number, decimal,
  0x, 0b, 0o) and, for a parameter that takes negatives, `maskInt` to 64 bits read signed
  (`storedToBigInt`).
- **The range** is the spec's, exact: op.json writes a bound past 2^53 as a string
  (`"max": "0xFFFFFFFFFFFFFFFF"`; ENGINE.md, "How to add an op"); int64's when the spec gives none.
- **Allowed to 2^64 − 1:** xxHash's and Random's _Seed_ (to 2^64 − 1), Counter's _Start_ (to
  2^64 − 1) and _Step_ (−2^63 to 2^63 − 1). The fields are 168 px: 20 decimal digits fit at the
  smallest font.
- **Old documents** load unchanged: their JSON numbers are read as before, and a decimal string
  (`"18446744073709551615"`) is one of `readInt`'s forms. No migration: an old value's stored form
  is still valid.

## Parse media

**Parse media** is in Parse. The picker finds it by metadata, exif, xmp, iptc, gps, photo, camera,
image info, tags, mediainfo, forensics, and each format's name and extensions.

- **Ports:**
  - _File_ in;
  - _Media_ (the tree), _Format_ (its word) and _Pictures_ (a list of the embedded thumbnails) out.
- **Parameters:** _Format_ (Detect, or a format; a choice) and _Most entries_ (More options).
- **Nothing new on the page:** the op counts among the parsers from its spec (a record out of
  bytes in), so Query, pins and the highlight work as for Parse JSON.
  - A row of an EXIF entry, an IPTC dataset, a comment, a picture, a frame, a HEIF item or a
    structure node marks its bytes in a Hex view of the file.
  - A named section (`exif.IFD0`, `gps`) has no bytes of its own; its entries' rows have.

**The scenario:** a photo's GPS and camera, and its thumbnail.

1. The photo into an Input, then Parse media.
2. A Tree view on _Media_: `format`, `width`, `height`, `tags.exif.make` and `model`, `gps` with
   `latitude` and `longitude` in decimal degrees.
3. Query `$.gps`.
4. Pin `tags.exif.model` to a Text view.
5. _Pictures_ → Item at 0 → a Hex view: the EXIF thumbnail's own bytes, FF D8 to FF D9.
6. A Hex view of the file: selecting an EXIF entry's row marks its value's bytes.

A damaged file still gives its tree, with `warnings` (a PNG's bad CRC names the chunk and its
offset).

**The proofs** (Chrome Beta at 100 % and 200 %, 16 checks each, no console error).
The expected values come from Node, reading the files themselves:

- **A JPEG made by WIC** (with GPS and an IFD1 thumbnail) in a File node → Parse media → a Tree
  view.
  - Query `$.gps` → a Tree view: `latitude` 48.858194… and `longitude` 2.294478…, Node's sums of
    the degrees, minutes and seconds WIC wrote.
  - `tags.exif.model` pinned → a Text view: "WIC Model 7".
  - _Pictures_ → First → a Hex view: IFD1's 635 bytes, FF D8 to FF D9.
  - A Hex view of the file: selecting `exif.IFD0[2]` (Model) marks its value's 12 bytes, "WIC
    Model 7" and its NUL.
- **A HEIC made by the M4's `sips`**, the same way: Format `heic`, `tags.exif.model` "Sips 26",
  the Model entry's 8 bytes marked inside the Exif item; Query `$.gps` has no match (sips writes
  none).
- **A damaged PNG** (WIC's, a `tEXt` CRC flipped, cut inside IDAT): its tree, with two warnings, the
  CRC at the chunk's offset (83) and the cut IDAT (135).
- A warning's row names bytes of the record's own block, past the file: a warning has no range in
  the input.

### Audio

The picker also finds Parse media by audio, music, song, id3, cover art, album art, duration, and
each audio format's name and extensions. Its _Format_ gains MP3, FLAC, Ogg, WAV, AIFF and M4A,
whose labels the Tree view's bar names a record's source by ("from 4.7 KiB of MP3"; an M4A with a
video track says MP4). Nothing else is new on the page.

**The scenario:** a song's tags and cover.

1. The song in a File node, then Parse media.
2. A Tree view on _Media_: `duration` and `durationFrom`, `streams` (codec, rate, channels),
   `tags.id3v2` (or `vorbis`, `itunes`...) with its common names and every frame.
3. Pin `tags.id3v2.title` to a Text view.
4. _Pictures_ → First → a Hex view: the cover's own bytes.
5. A Hex view of the file: selecting a frame's row marks its bytes; a warning's row says "Not in
   the input: Parse media wrote it" and marks nothing.

**The proofs** (Chrome Beta at 100 %, 26 checks, no console error; the expected values from Node,
reading the files themselves):

- **An MP3 of our writer's** (ID3v2.4 with a cover, Xing, LAME, ID3v1.1): Format `mp3`; the bar
  says "Parse media" and "from 4.7 KiB of MP3"; `tags.id3v2.title` pinned → a Text view: "A Song;
  Its Subtitle" (2.4's two values); _Pictures_ → First → a Hex view: the APIC's 168 bytes, as Node
  finds them in the frame.
- **An M4A the M4's AVFoundation wrote** (iTunes items, our cover): "from 22.8 KiB of M4A",
  `tags.itunes.title` "Swift Title", the covr's 4,494 bytes equal to the cover we gave it.
- **A FLAC** (a PICTURE block): "of FLAC", `tags.vorbis.title` "Flac Title", the picture's 168
  bytes; **an Ogg Opus** (beside a FLAC stream): "of Ogg", `tags.vorbis.title` "Opus Title".
- **An MP3 that loses sync:** its one warning's row says "Not in the input: Parse media wrote it",
  and the file's Hex view marks nothing.

### Video

The picker also finds Parse media by video, movie, codec, resolution, frame rate, location, and
each video format's name and extensions. Its _Format_ gains MP4, MOV, 3GP, Matroska, WebM, AVI and
FLV, whose labels the Tree view's bar names a record's source by ("from 29.5 KiB of MOV"). A 3GP2
file's word, `3g2`, has no value of its own (the 3GP value reads it): the bar names it "3G2"
(`mediaFormatName`'s own words). Nothing else is new on the page.

**The scenario:** a phone video's place and date, and a large AVI read at once.

1. The video in a File node, then Parse media.
2. A Tree view on _Media_: `duration` (and an MP4's `playedDuration`), `streams` (codec, width,
   height, rotation, frame rate where stated), `gps` with its `source`, `tags.quicktime` (make,
   model, `date`).
3. Pin `gps.latitude` and `tags.quicktime.date` to Text views; Query `$.streams` for the tracks.
4. A Matroska's attached cover: _Pictures_ → First → a Hex view.
5. A 1 GiB AVI: Parse media reads its headers and skips movi by its size, so its record comes at
   once, whatever the file's size.

**The proofs** (Chrome Beta at 100 %, 18 checks, no console error; the expected values from Node,
reading the files themselves):

- **A MOV the M4's AVFoundation wrote** (H.264 rotated 90, AAC, QuickTime's metadata with a
  location): Format `mov`; the bar says "Parse media" and "from 29.5 KiB of MOV"; Query `$.streams`
  matches once, `$.streams[*].codec` twice, the trak boxes Node counts; `gps.latitude` pinned →
  37.3349 and `gps.text` → "+37.3349-122.0090+010.000/", the ISO 6709 text Node finds;
  `tags.quicktime.date` → "2024-05-06T12:34:56+0200".
- **A Matroska of our writer's:** "from 1.4 KiB of Matroska"; _Pictures_ → First → a Hex view: the
  attachment's 168 bytes, its FileData as Node finds it.
- **A 1 GiB AVI made in the page** (the vectors' hdrl, then 1 MiB Blob parts by reference, an AVIX
  RIFF): "from 1 GiB of AVI"; `duration.decimal` pinned → 12, dmlh's 300 frames × avih's 40,000
  µs as Node reads them; the record in 141 ms from the wire (measured in the page).

### The Text encoding, Fix mojibake's chosen pair, the pins

Parse media's _More options_ gain **Text encoding**: "As the specs say" (the default), or an
encoding of the engine's table, with the control Fix mojibake's encodings use. It reads the text the
specifications call ISO-8859-1 or ASCII (ID3v1, ID3v2's encoding 0, RIFF INFO, bext, AIFF's text
chunks, QuickTime's text with a Mac language code) in a code page the user chooses (ENGINE.md, "The
Text encoding"). The record says `textEncoding` at its top.

**The scenario:** an old MP3 whose Greek tags show as "ÁÃÍÙÓÔÏÓ", read two ways.

1. The MP3 in a File node, then Parse media with _Text encoding_ Windows-1253: a Tree view's
   `tags.id3v2.title` and `tags.id3v1.title` read as Greek.
2. Or, as the user built it, at the default: a Query on _Media_ with
   `$.tags.id3v1['title','artist','album','comment']`, its _Values_ (a list of texts) → Fix
   mojibake, _Wrong_ ISO-8859-1, _Right_ Windows-1253. It runs once per item: each comes back
   Greek, and _What was fixed_ says "read as ISO-8859-1, now Windows-1253".
3. A pin of `$.tags` (an object Parse media wrote) as raw bytes no longer gives `{}`. Its ⚠ says
   it isn't in the input, and to pin it as a tree or pin a value that has bytes. As text, it says
   to pin it as a tree, and that Format JSON turns a tree into JSON text.

**The proofs** (Chrome Beta at 100 %, 17 checks, no console error). The expected texts come from
Node, which decodes the file's own bytes with `TextDecoder('windows-1253')`:

- **A:** the bar says "from 1.9 KiB of MP3"; `$.textEncoding` pinned → "windows-1253";
  `tags.id3v2.title` → "Το τραγούδι"; `tags.id3v1.title` → "ΑΓΝΩΣΤΟΣ".
- **B:**
  - at the default, `tags.id3v1.title` is "ÁÃÍÙÓÔÏÓ";
  - Fix mojibake's list gives ID3v1's four fields as Node reads them in Windows-1253: "ΑΓΝΩΣΤΟΣ",
    "Καλλιτέχνης", "Δίσκος", "Σχόλιο v1";
  - each item's _What was fixed_ is the new words;
  - a Text view on it shows item 1 of 4.
- **C:** the raw bytes pin's ⚠ and the text pin's ⚠ give the words above (`notInInput`,
  `treeAsText`).

### ASF, WMV and WMA

The picker also finds Parse media by asf, wmv, wma and Windows Media. Its _Format_ gains ASF, WMV
and WMA (one family: any of them reads the others), whose labels the Tree view's bar names a
record's source by ("from 22 KiB of WMV"). A record's `format` follows its streams: WMV with a
video stream, WMA with audio only. Nothing else is new on the page.

**The scenario:** an old WMA's tags and cover.

1. The WMA in a File node, then Parse media (Detect, or _Format_ WMA).
2. A Tree view on _Media_: `duration` (the play duration less the preroll), `streams` (Windows
   Media Audio's codec, rate, channels), `tags.asf` (title, artist, album, year, genre, track),
   `tags.asf.attributes` with every `WM/` attribute and its type.
3. Pin `tags.asf.title`, `artist` and `album` to Text views.
4. Its cover: _Pictures_ → First → a Hex view (WM/Picture's PNG or JPEG).

**The proofs** (Chrome Beta at 100 %, 14 checks, no console error; the expected values from Node,
reading the files themselves):

- **Windows' WMV** (MediaTranscoder's, VC-1 and WMA Pro, its tags written through the Shell's
  property system): Detect gives `wmv`; the bar says "from 22 KiB of WMV"; `duration.decimal`
  pinned → 2.112, the File Properties' play duration less its preroll as Node reads them;
  `streams[1].codec` → "WVC1", the BITMAPINFOHEADER's FourCC; `tags.asf.title` → "Win title
  win.wmv", the Content Description's.
- **Windows' WMA, edited by the Windows Media Format SDK's editor** (_Format_ WMA): "from 32.2 KiB
  of WMA"; `tags.asf.title`, `artist` and `album` → the Content Description's and WM/AlbumTitle's
  texts Node decodes; _Pictures_ → First → a Hex view: WM/Picture's 79 bytes, the PNG Node finds.

## Format badges

A bytes output shows a format badge beside its size when the engine recognizes a signature.
A question mark marks a tentative match. When an output streams, the badge can show tentative
head matches while the run has a prefix. Tail signatures become available when the run finishes.
Independent matches appear together, for example PE32 · ZIP.

Click the badge for the strengths and signature offsets. **Read with…** adds the format's reader
and wires it to the output.

**Open as format view** is first in the menu when a format the badge shows (a match, or a format in
its chain from the nearest: a DOCX's ZIP) has a description: Read format's `reads`
(`open-format-view.ts`). It adds Read format with its Format set to that format (not Detected), wired
from the badge's output, and a Tree view wired to its `fields`. Each goes where no node is
(`findFreeNear`, each node's measured rect or its estimate, the reader's counted when the Tree view
is placed), to the right of the output's node and in view when there's room, so a tall node
nearby is stepped around. One undo step ("Undo Open as format view") removes both. Read format
isn't offered as a _Read with…_ of its own.

**Detect format** exposes the same evidence as a record for the Tree view and Query, with a text
output for the first ID.

The reusable control lives in `src-app/ui/controls/format-badge/`. The sheet passes it the
matches and builds actions from each op's `reads` declarations.

## The status icon and progress

`features/nodes/status/`: the model (`status-model.ts`, pure and tested), the glyphs and the
component.

**The states** (`bitsmixer-nodes.md` 4.4). The icon shows the first that holds; its popover (the
app's menu surface on a popper) lists them all, one line each, with their actions. The icon and
the repeat badge are in the Tab order: Enter or Space opens the popover, Tab moves through its
actions, and its keyboard focus draws a ring (the icon at full strength).

| Priority | State                                                               | When                                                                                                                                                                                                                          | Glyph                                  |
| -------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 1        | Running                                                             | the engine's status is `running`, shown after 300 ms                                                                                                                                                                          | the ring with the progress; × on hover |
| 2        | Input error                                                         | the node's own error that isn't a limit (its input, a parameter, a constraint)                                                                                                                                                | a red warning                          |
| 2a       | Checks failed                                                       | a Check monitor ran fine and some of its rows didn't pass; its line lists them, a click selects one                                                                                                                           | a red ring with a cross                |
| 3        | Limit error                                                         | `engine.errors.limit*`, `outOfMemory`                                                                                                                                                                                         | an amber warning                       |
| 3a       | Draft                                                               | a parameter's field holds a text its check refuses (`drafts`): the line says what's wrong and what the output still uses                                                                                                      | an amber warning                       |
| 4        | Source error                                                        | a source not `ready`: its own glyph and popover, above                                                                                                                                                                        | the source's glyph                     |
| 5        | Output cut at the limit                                             | the status or the strip has a `cut`                                                                                                                                                                                           | scissors                               |
| 6        | Desktop only                                                        | the web, an op whose spec says `engines.wasm: false`                                                                                                                                                                          | a monitor                              |
| 7        | Limits awaiting approval                                            | later                                                                                                                                                                                                                         | a shield                               |
| 8        | Bypassed                                                            | the sheet bypasses the node and its op can be (its `bypass` flag; the engine's `bypassed` status says the same). It stands alone: a bypassed node doesn't run, so no speed, desktop-only or spill line. _Turn on_ in its line | a bypass arrow                         |
| 8a       | Repeat                                                              | a repeating node's passes, why they stopped, and the pass to give. No glyph: the header's `×3` badge opens the popover. The pass limit is a limit error (3) with _Run with 10×_                                               | none (the badge)                       |
| 8b       | Changed outside BinEye                                              | a chain definition whose recorded hash wasn't its content (DOCUMENT.md): its line says so                                                                                                                                     | a dot                                  |
| 8c       | Chain: both changed                                                 | the instance's version and its source's (the library's, or BinEye's) each changed since they parted. _Review…_                                                                                                                | a small up arrow and a dot             |
| 8d       | Chain: newer at the source                                          | the source's version came from this one. _Review update…_                                                                                                                                                                     | a small up arrow                       |
| 8e       | Chain: changed here                                                 | this version came from the source's. _Push to library_, _Keep it here_, _Revert to the library's_ (a built-in chain: _Use a copy here_, _Revert to BinEye's_)                                                                 | a small dot                            |
| 8f       | Chain: not in the library; made by a newer BinEye; not shipped here | Lines in the origin hover; _Add to library_ in the menu where applicable                                                                                                                                                      | none                                   |
| 8g       | Chain: the library's copy is unreadable                             | The file's reason appears in the popover                                                                                                                                                                                      | warning triangle                       |
| 9        | Spilling                                                            | running while the engine's store spills (its `spillLiveBytes`)                                                                                                                                                                | a disk                                 |
| 10       | Slower here                                                         | the web, a `notes` entry `{ engine: wasm, kind: slower }` (AES)                                                                                                                                                               | a gauge                                |
| 11       | Single-threaded                                                     | the web (one thread in WebAssembly, WEB.md)                                                                                                                                                                                   | a single bar                           |
| 12       | Stale                                                               | later: lazy evaluation                                                                                                                                                                                                        | a dot                                  |
| —        | No input                                                            | `engine.errors.inputMissing`: no glyph, the strip says "no input"                                                                                                                                                             | none                                   |

**A node's busy state ends with its run** (`stores/engine-store.ts`, `endRuns` and
`engineGone`; `engine-store.test.ts`). A node is busy (the ring, the header's 2 px bar) only while a
run of it is live. The page can't wait for the same engine's worker to post a later status, as two
orders of messages never bring one: the worker goes while the node runs (the transport terminates it
when a cancelled request passes its 1 s deadline, and on a crash) and the next engine's run is quick
(a run under a pump's 8 ms posts no status at all); and a Cancel that cancels only the strips'
requests. So, whatever order the messages come in:

- the engine goes (`engine-gone`): every run it had is over, a running node's status unknown
  until the next engine says;
- Cancel ends the node's run and those waiting on it at once: their status _cancelled_, the outputs
  _Cancelled_ with _Run_, nothing spins;
- a complete value from a strip (its size known, `done` or `cut`) ends that node's run, whatever
  status came last or never came;
- a strip's error (the op refused its input, or failed) ends that node's run too: its status gives
  way to the error, so the icon shows the refusal, never the spinner. The desktop engine also sends
  a last status after any request that finished, though it was never seen busy (a run between two of
  its looks). The WebAssembly worker sends its last status when a pump ends idle that started busy,
  or that followed a pump that ended busy.
  No timer clears a spinner: a run the engine still has goes on showing (a new running status starts
  it again).

An error that came from upstream is that node's to show: the nodes after it say "no value: …
failed" in their strips, quietly. The glyphs are 12 px SVG in the header's text colour at 60 %;
the errors' in their own colours. The speed notes (Slower here, Single-threaded) have _Why?_ and
_Don't show speed notes on this sheet_.

**Progress and cancel** (4.5): after 300 ms of `running`, the 2 px bar along the header's bottom
edge (drawn just under it, on the node's dark body, near-white with a soft glow, so it shows on
every category's colour; determinate when the engine reports bytes done of a total, sliding
otherwise) and the ring. A run lasts from a node's first `running` status to a final state (done,
error, cancelled, cut, idle, stale) or a second without `running`: the nodes of a fused run take
turns at `running` from one status event to the next, and without that the ring and the bar never
passed their 300 ms; the ring's hover text is
the run's line ("AES-CBC decrypt: 412 MiB of 1.5 GiB, about 3 s left", the time after 1 s; for an op
that searches, "Read QR: Searching: 42%"), and
its click cancels (the runtime's cancel). A node waiting on another dims its strip and says which
("waiting for AES-CBC decrypt").

A document that bypasses an op that can't be shows the engine's `bypassNoPair` as an
input error, in the page's words ("Bypassed, but it can't be (bytes in, record out): it gives no
value until it's turned on"), with _Turn on_ in its line. Repeat's `repeatNoPair` is the same, with
_Turn off_.

**Errors** are the engine's, translated from their keys: `<op id>.errors.<name>` under
`tools.bitsmixer.ops`, `engine.errors.<name>` under `tools.bitsmixer` (`errorText` in
`tools/bitsmixer/ops.ts`; a `{{name}}` that is one of the op's parameters or ports reads as its label). An
error never breaks the sheet: it is the node's, and the rest goes on.

## Bypass

`bitsmixer-nodes.md` 2.10: a bypassed op doesn't run, and its main input passes to its main output
unchanged, with no copy (ENGINE.md, "Bypass and limits"). The page's half:

- **Which ops** (`edit/bypass.ts`, over `bypassPair` in `op-spec.ts`, the engine's rule): one
  input and one output of the same type (inferred: XOR, Reverse, every codec, bytes to bytes), or
  the spec's `passThrough` (declared: Concat `a → out`, Query `in → out`). Any other op can't be
  bypassed, and its reason comes from its ports: "bytes in, record out" (Parse JSON), "nothing goes
  in to pass on" (a generator). `text` into a `bytes` port doesn't make a pair.
  `op-spec.test.ts` lists every op as inferred, declared or none with its reason, so a new op
  fails until its pair is known.
- **The node's menu** (`features/nodes/node-menu.tsx`): the header's More button (⋮, on hover) or
  a right-click on the header opens the app's `ContextMenu` with _Bypass_ or _Turn on_, the
  shortcut at the right. An op that can't be bypassed shows _Bypass_ greyed with its reason beside
  it. On a node of a selection of several, of any kind, the menu starts with the selection's own
  items (`features/nodes/selection-actions.ts`): _Collapse selection into a chain_, _Save selection as
  a chain in the library…_, _Bypass the 3 selected_ or _Turn on the 3 selected_, _Select connected
  nodes_ and _Delete the selected nodes_. The selection's bar has all but _Select connected nodes_
  ([Selection](../node-canvas/README.md#selection)). Whether a chain can be made of the nodes is told by
  a dry run of the collapse (`collapseRefused`), and the item greyed with its reason.
- **The selection** (the sheet store's `selected`, never saved, never an edit): a click on a node
  selects it, Shift or Ctrl (Cmd) adds it or takes it away, a click on the empty canvas or Escape
  clears. A press on a control in a node selects the node too. It's taken from every press on the
  sheet in the capture phase (`selectOnPress`), since a header's drag stops the mouse's event and
  a control can cancel the pointer's. In a field, Shift extends the
  text's selection, not the node's. A selected node has a quiet outline (`nodes.selected`), one of
  an unknown kind too. The rules, the keys and the outline are the node canvas's, shared with Words
  ([Selection](../node-canvas/README.md#selection)).
- **The shortcut: Alt+B** on the selected nodes (`bypass-toggle.ts`, matched by the key's place,
  `KeyB`, in the app's list, STRUCTURE.md "To add a shortcut"; so macOS's Option+B is the same key). Chosen as no one else's: the app and Words have no
  Alt+B; VS Code binds Ctrl+B (the side bar) and Ctrl+Shift+B (build) but not Alt+B, and its
  webview passes it to the page (checked in Insiders 1.147); a letter on its own stays
  free for typing into a selected node (keyboard insertion, 4.6). Never while typing in a field.
- **Several at once:** on when any of them that can be bypassed isn't, else off. The ones that
  can't are skipped, and a quiet notice along the canvas's bottom says how many ("1 node skipped:
  it can't be bypassed", `bypass-notice.tsx`, 3.5 s). A node a document bypasses without a pair is
  only ever turned on.
- **It's an edit** like a parameter's: `"bypass": true` on the node (DOCUMENT.md), marked `*`,
  written to the working copy and included in the sheet history. The glue sends `setBypass`.
- **The look:** the header muted (`nodes.bypassedHeader`, `nodes.bypassedText`), the rows dimmed to
  42 % and brought up to 80 % under the pointer or the focus: the parameters still read and change,
  and a change is kept for when it's turned on. A quiet curve in the wire's colour goes from the
  main input's row at the left edge to the output's row at the right, under the rows
  (`PassLine` in `pass-line.tsx`, measured from the rows and again when the node's size changes).
  The result strip shows the value going out (the input's), dimmed. The status icon says
  _Bypassed_ with _Turn on_ (above).
- **The other outputs** (Query's `count`) say "no value while bypassed". Their wires aren't the
  engine's (the glue leaves them out), and `wireEmpty` counts them as unplugged: what reads them
  waits as for an unplugged input ("no input"). A wired parameter is asked the same way, and the
  value typed on it isn't used: the strip names it, "no input: Key", as it does an input the node can
  go without. A chain's output waits only on the ports it's made from (`emptyOutputs`, which follows
  the engine's), and its strip names them; the others give their value. A bypassed node needs only the input it passes on
  (a bypassed Concat with `b` unwired still gives `a`).
- **A document bypassing an op that can't be** opens as it is: the engine loads it and fails the
  node with `bypassNoPair`, the nodes after it say it failed, the rest runs, and its status offers
  _Turn on_. The glue keeps its wires so its error reaches them.

## Repeat

`bitsmixer-nodes.md` 2.7: a node's op runs again on its own output, its repeat pair's output (bypass's
pair, on a pure op) feeding the pair's input, until a pass fails, nothing changes, or N times. A
node's mode, like bypass, not a node with an inner chain: its parameters and wires stay as they are
(ENGINE.md, "Repeat"). The page's half (`edit/repeat.ts`, pure and tested):

- **Which ops:** the ones with a bypass pair that are pure (`repeatPair` in `op-spec.ts`, the
  engine's rule). Every op with a pair is pure today; the specs' test says so.
- **The node's menu:** _Repeat…_ under _Bypass_, greyed with bypass's reason ("bytes in, record
  out") when the op can't repeat. It opens **the Repeat popover** right of the node
  (`repeat-popover.tsx`, the app's menu surface) and changes nothing. The popover's choices are **a
  draft**: _Repeat_ (a node not repeating) or _Apply_ (one repeating, offered only when the draft
  differs) puts it on the nodes, once, so stepping Max from 2 to 5 runs one run, not four. Escape or
  a press anywhere else discards it. The draft starts from the node's mode, or from the op's
  default: _until it fails_ where some inputs fail the op (`failsOnInput`, a decoder), else _N
  times_ with N = 2 (an encoder). Its rows:
  - _Until:_ It fails / Nothing changes / N times (the segmented control). On an op that never
    fails, _It fails_ is shown greyed (the control's `off` option) with its reason on hover: "Base64
    encode accepts any input, so it never fails". Where a parameter decides which inputs fail
    (`failsWith`), its hint says so: "Strict decides which inputs fail";
  - _Max:_ the pass limit, a whole number from 1 to 1,000,000, in a `NumberField`
    (`ui/controls/number-field/`: the `EdgeField` with a small pair of spin buttons inside its
    frame's right edge). A button steps by one; held, it repeats after 0.4 s, then faster. A button
    is disabled at its bound, doesn't take the focus from the text and isn't in the tab order. Keys,
    at rest or while typing: Up/Down step by one, Shift+Up/Down and PageUp/PageDown by ten, Home/End
    go to 1 and 1,000,000; Enter confirms a typed number, Escape puts the value back (and leaves the
    popover open; the next Escape closes it). **The wheel** steps only while the field has the
    focus, so scrolling over the popover never changes it. A typed number out of range is red with "A whole number from 1 to 1000000"
    on hover and isn't taken; a step is clamped to the range. Every change is the draft's, like the
    other rows;
  - _Size limit_: the mode's `maxSize`, in the same `NumberField` with the row's own
    reading, showing and steps (`features/nodes/repeat-size.ts`; the field knows no units).
    - **Empty is the default**, the larger of 64 MiB and 4 times the input, shown as "Default (64
      MiB)"; emptying the field takes the size limit off the mode.
    - **It reads** plain digits (`65536`, separators allowed), hex with `0x` (`0x4000000`), or a
      number with a binary unit: `B`, `KiB`, `MiB`, `GiB` (`TiB` and `PiB` too, for the top of the
      range), with `K`/`M`/`G` and `KB`/`MB`/`GB` read as the binary ones, in any case. A decimal
      in front of a unit gives whole bytes, rounded (`1.5 GiB`, `1.3 MiB` is 1,363,149); bytes
      take no decimal.
    - **It's shown as typed:** hex stays hex, digits stay digits, a unit stays that unit while the
      size fills one of it (below, the largest unit it fills). A unit's figure has up to three
      decimals; the hover has the exact bytes ("67,108,864 bytes"). The form is kept in the mode's
      `sizeForm` (DOCUMENT.md). A size with no form, as _Run with 10×_ writes it, is shown in its
      largest unit ("640 MiB"): reopening the popover after _Run with 10×_ shows the raised limit.
    - **The bounds:** from 1 byte (the engine's smallest `maxSize`) to 1 PiB (`kRepeatSizeLimit`).
      Out of them, or not a size, it's red with "A size from 1 B to 1 PiB: digits, 0x hex, or a
      number with B, KiB, MiB, GiB" and isn't taken.
    - **The steps double and halve** (the buttons, Up/Down, the wheel with the focus); Shift,
      PageUp and PageDown multiply or divide by 1024; Home/End go to the bounds. A step from the
      empty field starts at 64 MiB;
  - _Stop at readable text_ (a bytes or text pair only): also stop before a pass whose output isn't
    valid UTF-8 without control characters but tab, LF and CR. Plain words can be valid Base64, so a
    lenient decode goes one pass too far without it;
  - _Remove repeat._

  _Remove repeat_ (while it repeats) applies at once. No shortcut: the popover's choices need it
  open anyway. Choosing a pass in the status popover stays immediate: it's a cache hit.

- **Several selected:** _Repeat the 3 selected…_ gives repeat to those that can, and the bypass
  notice counts the others ("1 node skipped: it can't repeat"); the popover's changes go to all of
  them.
- **The badge:** a quiet `×3` in the header before the status icon (the output's side of the title),
  in the icon's 60 %: the last pass that counts, or the pass under way while it runs; `×` before a
  run. It opens the status popover. Its 16 px box is centred on the title's text, level with the
  icon (`vertical-align: text-top`: on the baseline the smaller figure would sit 2.5 px low).
- **The passes** (the status popover's _repeat_ line, `repeat-passes.tsx`): why it stopped ("Pass 4
  failed, so pass 3 is the last: Not Base64: …", "Pass 6 isn't readable text, so pass 5 is the
  last", "3 passes, as set"), then one row per pass: its number, size and first 16 bytes. A pass
  after the last (the one the text rule or `same` refused) is listed greyed, "not used". A click on
  a pass makes it the one the node gives (`pass`), so you step back without rewiring; the chosen row
  is marked, and _Last_ goes back to following the end. The engine lists the first 256 passes.
- **The strip** shows the chosen pass's value, with "pass 2 of 3" at its end when it isn't the last
  ("pass 5 of 5: no pass after it" when `pass` names one past the last).
- **The facts' source:** they come with the value (the strip's request carries `repeat`), because a
  fast run sends no status event at all; while it runs, the status's (the pass under way: "Base64
  decode: pass 3, 4 MiB of 10 MiB").
- **The pass limit:** stopping at `max` under _It fails_ or _Nothing changes_ is 2.7's limit error
  (the engine's cut `passes`): "Stopped at 64 passes, this node's limit: it gives the last of them",
  with _Run with 10×_ (Max × 10, up to 1,000,000). The last pass is kept.
- **The size limit**: a pass over the repeat's size limit isn't kept (the engine's cut
  `passSize`): "Pass 54 would be over 64 MiB, this node's size limit, so pass 53 is the last", with
  _Run with 10×_, which saves `maxSize` (ten times the limit) with the mode.
- **It's an edit** like bypass: `"repeat"` on the node (DOCUMENT.md), marked `*`; changing the pass
  is one too, since it's the recipe's output. The glue sends `setRepeat`, never a reload. Bypass
  wins: a bypassed node doesn't repeat, and shows no badge.
- **A document repeating an op that can't** opens as it is: the engine fails the node with
  `repeatNoPair` ("Repeats, but it can't (bytes in, record out): it gives no value until repeat is
  off"), and its status offers _Turn off_. So does one asking _until it fails_ of an op that never
  fails (`repeatNeverFails`).

## The picker

`features/picker/` (4.6, its first half): a sidebar of the op categories with a search box on top.
The panel itself is the node canvas's, shared with Words' calculator
([The operations sidebar](../node-canvas/README.md#the-operations-sidebar)): the list, the search, the
folding, the pins, the width, the keys and the drag. BitsMixer gives it its entries
(`use-entries.ts`, `chain-entries.ts`), its groups (`use-picker-groups.ts`) and, through the slots
(`picker.tsx`), the port glyphs, the monitors' icons, the chain rows with their hover and menu, and
_New chain_.

After Extract, three sections group the structured-data ops in this order:

- **Parse** reads JSON, YAML, TOML, XML, HTML and media into records. CSV and P-list parsers will
  appear here.
- **Records** holds Tree, Query, Set at path, Delete at path, Merge and XML to JSON.
- **Format** writes records as JSON, YAML or TOML text. Format XML and Format CSV will appear here.

Search matches every word in titles, ids and `aliases`, then in descriptions (the shared
`sidebar-search.ts`, tested): a title that starts with the query first, then a word of a title ("json" finds Parse
JSON), then an alias, then the rest; while searching the groups come in the order of their best
match. An op's hover shows the first sentence of its description, or its short summary when that
sentence takes more than 160 characters. A search-only choice uses its setting's tooltip. Each
entry shows its title, its category's colour and its signature, the
input and output ports' glyphs drawn by the canvas's port component ("Ports"). A click
adds the node in a free spot of the visible area (`findFreePosition`); a drag places it where it's
dropped on the sheet; Enter in the search adds the first match. The inputs (the File node) and the
monitors come first, each in a group of its own with its own colour: the inputs light
(`categories.input`), the monitors the dark slate of their headers with a light outline. Tree
view's entry says under its title "Wire it after a parser" (one line at 100 %), and its hover names
the parsers there are, from the ops (`parserTitles`: the ops with a `record` out of an input that
isn't one: Parse JSON, Parse YAML, Parse TOML and the others), so it grows as parsers come. Tree
view's own texts say "a parser's output, such as Parse JSON's": its input's hover, its empty node,
and a refused drop's hint.

**Each monitor has its own icon** (`features/nodes/monitor-icon.tsx`), so they can
be told apart at a glance: Hex view a grid of cells (`LuGrid3X3`), Text view lines of text
(`LuAlignLeft`), Tree view a branching tree (`LuListTree`), one set of Lucide's outline icons. In
the picker each is in place of the monitor's colour bar, in the monitors' outline colour, taking the
bar's room so the titles stay aligned with the ops'; in the monitor's title bar it is in place of
the eye, with the view-only words still on its hover. The inputs and the ops keep their bars.

**A header's mark or icon sits on the title's centre line**, for every kind: the shared frame
(`bm-node-frame.tsx`) wraps whatever comes before the title in one box (the library's `HeaderMark`), centred on
the title text's centre line by one rule, whatever glyph is inside (a monitor's icon, the chain mark
of an instance, a Chain input or a Chain output). No node sets an offset of its own.

**The list scrolls inside the window** at every height: the column's flex chain
has `min-height: 0` down to the list (otherwise the sheet area can grow to the
list's whole height, past the window), the app's `FlexyScrollbar` is shown while it overflows (the
native one hidden), and a fade at its bottom says there's more below.

**The panel resizes, closes and folds**, so a list that grows stays usable; search is
still the main way to an op:

- **The width:** the panel's right edge is the app's splitter (`ui/controls/splitter`,
  [Controls](../node-canvas/README.md#controls)): 200 px to 420 px, 232 px by default; a
  double-click on the edge goes back to 232. A few pixels to grab, the `col-resize` cursor, and a
  quiet line on hover (after a short delay) and in the search's focus colour while dragging; it is
  laid on the border and past it, so it moves nothing and leaves the scrollbar its whole width. While dragging, a cover over the page keeps the cursor,
  so the sheet's canvas doesn't pan or select and no text is selected. The limits are CSS pixels,
  so at 200 % the panel is twice as wide on screen, as everything else is. Dragged past a limit, it
  stops there: it never closes by a drag.
- **The keyboard on the edge:** it is focusable (`role="separator"`, with its value and limits for
  screen readers); Left and Right step by 16 px, Home and End go to 200 and 420.
- **Narrower room than the panel** (a narrow VS Code editor): the panel is shown at most at the
  surface's width less 64 px (`max-width`), so the sheet and its toolbar's toggles keep a strip;
  the stored width is kept for when there's room again, and a drag or a key on the edge starts
  from the width shown.
- **Closed:** the canvas toolbar's first button closes the panel (it takes no width, so the sheet
  gets the room) and opens it again; the toolbar's Search opens it with the search box focused
  ("The panels' toggles"). The search box's right padding leaves room for its clear
  button only while there's a query, so the placeholder fits at 200 px; a longer text ends in an
  ellipsis.
- **Folding:** each group's title is its toggle (a button with `aria-expanded`): a click, or Enter
  or Space on it, folds or opens that group only (not an accordion). A chevron at the title's right
  shows the state, pointing right when folded; folded, the title also shows the group's count
  before it, quietly. The title's words stay where they were.
- **While searching, folding is ignored:** the titles aren't toggles then (plain titles, no
  chevron), and every group with a match is open, in the search's order. Clearing the search shows
  the folding as it was (`sidebarGroups` in `sidebar-search.ts`: the search never changes
  what's folded).
- **The first time** (nothing stored), every group is open, so nothing changes until a user folds
  one. A group not in the stored list (a category added later) is open.
- **The keyboard in the list:** Down from the search box goes to the first title; Up and Down move
  through the titles and the entries shown (a folded group's entries are skipped), and Up from the
  first goes back to the search box. Enter or Space on an entry adds it, as a click does; on a title
  it folds or opens the group. The entries are reached by the arrows, not by Tab (`tabIndex=-1`);
  the titles are buttons in the tab order.
- **Remembered as preferences, not in the document:** the width, open or closed, and the folded
  groups by key (`inputs`, `monitors`, a category) are in `bm-settings`
  ([Other Persisted Data](../formats/OTHER_PERSISTED_DATA.md#bitsmixer-settings-tool-bitsmixer-settings)),
  kept as `dragLock` is: `localStorage` on the web, the PWA and in VS Code's webview (one value for
  all of a profile's BitsMixer editors, kept across closing an editor and reloading the window), and
  a key of the storage file on the desktop. Changing them never makes a document dirty.

**A wire dropped where it can't go**: while a wire is over a port it can't go into,
the port is drawn refused and a hint by it says why and what fits (`drop-hint.tsx`, from
`dropRefusal` in `stores/ports.ts`): "This takes bytes or text; this wire carries a record", Decode
text for bytes into text (with _Converters_ off: on, that wire gets a Decode text
chip), a loop. A `bytes` or `text` wire over a Tree view offers a parser
instead, and dropping it there puts that parser between them, wired, where it overlaps no node
(`insert-parse.ts`: to the Tree view's left at its top, else the nearest free spot,
`findFreeNear`, in view when there's room). **Which parser**: Parse JSON, unless the
data clearly is YAML or TOML: the name of the file the wire comes from (a File node's or an
Input's loaded file, through the ops before it), `.yaml` or `.yml` Parse YAML, `.toml` Parse
TOML; else its first bytes (an Input's own, or 4 KiB the engine gives for the wire), their first
line that isn't blank or a comment: `---`, `%YAML`, `- item` or `key: value` is YAML, `key = value`
or a `[table]` followed by one is TOML, anything else JSON. The hint says so ("a parser … Parse
JSON, or Parse YAML or Parse TOML when the data is one"); when neither the name nor an Input's own
bytes say, the drop asks the engine for the first bytes, then inserts. **Parse XML**
for a name ending in `.xml`, `.svg`, `.xsd`, `.xsl`, `.xslt`, `.pom`, `.csproj` and the like
(project files, `.plist`, `.rss`, `.atom`, `.xaml`, `.resx`, `.kml`, `.gpx`, ...), else for text
whose first thing is `<?xml`, a comment, the doctype or a tag, or UTF-16 with a BOM and a `<`.

**The empty sheet** says where to start, quietly (`features/sheets/bitsmixer-sheet/empty-hint.tsx`):
the picker on the left, and dropping a file. It goes with the first node.

### Files dropped and pasted

**A file dropped on the sheet** becomes a File node where it was dropped; one dropped on an Input loads into
it (above, "A file dropped on an Input"). What lies over the canvas (the view bar, the minimap, a notice, an
open menu) takes none, and the frame goes as soon as the drag is elsewhere or has ended
(`ui/use-drag-gone.ts`). A file's bytes are read first and its node made after (`add-files.ts`), so the two are
one step of the undo, and a file that can't be read leaves no empty node: the snackbar says why. One that
was moved or deleted since is such a file: Chrome gives it with 0 bytes, so one byte is read before it's
taken (`checkReadable`, `files.ts`), after the desktop's host was asked whether an empty one is a link to a
file (`behindEmpty`, `given-files.ts`). When another sheet was shown meanwhile, nothing is added, and it
says so.

**Before the first document is in place** the sheet shows already, empty, and that document takes its place.
What is dropped, pasted (copied nodes too), or added from the list, with *Quick add* or by the tabs' **+** then waits for it
(`toDocument`, `to-document.ts`; `Documents.untilPlaced`), and for one opened in that moment, and is added in
the order it came. It goes to the same place in the window, whatever the document's own view is. The empty
sheet's tab can't be renamed (`useDocumentPlaced`).

**When that document doesn't open,** none of it is added, and nothing is as long as its notice stands ("A
document that didn't reopen"): the sheet behind goes away at *Retry* and *Locate…*. The snackbar says so, and
what to choose first. A file can be dropped on the notice too, to be told the same.

**A dropped folder is left out**, on the sheet and on an Input alike
(`droppedFiles`, `file-drop.ts`): the browser gives it as a File too (empty on Windows,
unreadable elsewhere), which would load as a value "from ‹folder›". Its item says it's a directory
(`webkitGetAsEntry`), read in the drop event. The snackbar says how many were left out; a drop of
only folders does nothing else. While dragging, the items can't be told apart yet, so the frame's
words count a folder as a file.

**A large file.** On the web a file above *Embed added files up to* is linked, with its handle where the
browser gives one. On the desktop and in VS Code a page gets a dropped file's bytes and never its path, and
a link there is by the path. The desktop's host can tell the path (HOST.md, "Files without a path"), and the
file is linked as on the web, unless it's in a folder for temporary files: one dragged out of an archive or
a mail is deleted soon. Such a file, and in VS Code every file, is kept in the document up to what an Input
takes (16 MiB, or the setting when it's higher), and a larger one is refused in one sentence, which says to
choose it in a File node, as the dialog gives the path, or, for one in a temporary folder, to save it to a
folder first.

**In VS Code** a drag from the system reaches the page only while Shift is held: without it VS Code opens
the file in a tab. One from VS Code's own Explorer never does, with Shift either: the page gets no event.

**Dropped anywhere else** in the app, a file does nothing (`ui/no-stray-drops.ts`). A browser or a webview
would open it in the app's place.

**Ctrl+V on the sheet** makes nodes of what is on the clipboard, by the page's `paste` event, which asks
for no permission. WebKitGTK's says nothing of a picture and hides files: there the picture is read from
`navigator.clipboard` in the paste's own event, and the host tells the files (`pasteUnsaid`,
`paste-content.ts`). `pastedKind` (`pasted.ts`) says what it is, in this order:

| On the clipboard | Becomes |
| --- | --- |
| Nodes, copied in BinEye | The nodes ([Copied nodes](#copied-nodes)) |
| Files, copied in a file manager | A File node each, as a drop makes them. A folder is left out. The names or paths that some systems put beside them as text are passed over |
| Text, also with a picture of it or HTML beside it, as spreadsheets and word processors give | An Input with the text, its line ends LF. When the text can only be hex, in **Hex** with its bytes |
| A picture and no text, or only blanks (_Copy image_, a screenshot) | A File node with the picture in the document, *Pasted picture.png*. It's of no file, so it has no origin and is never linked: one too large is refused, with the size. A picture's own address beside it isn't text |
| Anything else | Nothing, and nothing is said |

- **Hex** (`hexOnly`, `hex-paste.ts`) is three or more pairs of digits apart by spaces, line breaks,
  colons or hyphens, one letter at least among them (`89 50 4E 47`), two or more bytes marked `\x` or
  `0x`, or `0x` and an even number of digits for at least 4 bytes. `20271`, `deadbeef` and `12:30:45`
  are text: they can be something else, and **Hex** on the node is one click. So are the cells of a
  table: pairs with a tab between them, or one pair a line (a column of `BE`, `DE`, `CA`).
- **It is read in one pass over the characters,** as the hex column's own paste is: an expression with a
  repeated group overflows the stack at some millions of bytes, and one for each pair takes seconds.
- **Where:** at the pointer, held by its header as a drop is; in the middle of what is shown when the
  pointer isn't over the sheet. A node that would lie exactly on another goes 24 px down and right of it.
- The new nodes are selected, and a paste is one step of the undo.
- **In an open chain** a text goes into the chain, up to the 64 KiB that a constant there holds. A longer
  one, a picture and a file are refused, before anything is read or added, and the line at the top says
  why: the clipboard still has it for a sheet.
- Text above 1 MiB is an entry of the document, as a loaded file of that size is.

***Paste*** is a button of the toolbar, and the first row of Quick add on the empty sheet. It's the same paste
(`pasteOnSheet`, `node-canvas/canvas/paste-command.ts`): from the button in the middle of what is shown, from
Quick add where that was opened.

- **Its words say what comes** (`useClipboardKind`, `ui/clipboard-kind.ts`): _Paste nodes_, _Paste
  picture_, _Paste files_, _Paste text_, and _Paste_ when that isn't known, or when there's a picture with a text. The host or the
  browser tells the kind ([Paste](../HOST.md#paste)).
- **Off** when the clipboard has nothing a sheet takes, and inside a built-in chain: grey in the toolbar, no row
  in Quick add. Not known is on. In the desktop app a press that found nothing (an empty text) turns it off until
  the next copy. In a browser nothing on the clipboard and copied files look the same, so
  it's on there.
- **On Linux and macOS a browser names copied files as text only** (their names), so a plain text alone counts as
  not known there. _Paste_ on copied files gives an Input with their names or paths; Ctrl+V gives the
  files.
- **In Quick add** the row is there or not as the clipboard was when the list opened; only its words follow.
  Ctrl+V in the list's search pastes as the row does, but a text goes into the search.
- **One press at a time:** another one does nothing while the first waits for the browser's question or for its
  `paste` event. A sheet that isn't shown any more by then gets nothing, and nothing is said.
- **A press that gives nothing says so** in the snackbar. In a browser it can't read copied files, and the user can
  refuse the clipboard: the sentence then says to press Ctrl+V, which needs no permission.

### Copied nodes

**Copy** and **Cut** (Ctrl+C, Ctrl+X, the toolbar, the menus of nodes and frames) put the selected nodes on the
clipboard, a paste adds them, and **Duplicate** (Ctrl+D, the menus) adds them over the selection, 24 px to the
right and down, or with a frame beside it, without the clipboard. The keys are the page's `copy` and `cut` events, which ask for no
permission; a button's copy is `execCommand('copy')`. What is on the clipboard:
[Copied nodes](../formats/CLIPBOARD.md).

`copy-nodes.ts` (shared, `edit/`) makes a document of the nodes and nodes of the document, without the stores.
`copied-nodes.ts` takes them from the sheet, `paste-nodes.ts` adds them.

**What comes along:**

- All of a node: its settings, name, size, folded parts, bypass and the order of its rows. Ids are new.
- A frame, when it is selected, copied from its own menu, or all nodes in it are among several selected, with its
  title and colour. One node alone never brings the frame it is in. A cut takes away a frame that comes along.
- The chains that the nodes use, as a document brings them: a version that is there is taken once, another version
  of the same chain comes beside it. Never more than the nodes need.
- The group of a Variables node. Where the document has a group of the same id, the node shows that one, as it is there. Else the
  group comes with its environments and values, and a variable whose name is taken gets a free one. A `{{name}}` without a wire brings nothing:
  it takes what the other document has.
- The values kept in the document. In the document they were copied in the copy's source names the same entry, so
  nothing is written twice, and a save keeps that entry for as long as it's the last copy. Where the document
  has lost it all the same, the clipboard's bytes are taken, or the paste is refused. Elsewhere the bytes come from the clipboard, up to _Embed added files up to_ for all
  together. Nodes with more are refused there in one sentence.
- A link stays a link. The document it comes into looks for the file and has its own approvals: the clipboard
  approves nothing. Its path from the other document's folder is left out, as it could be another file here. In a
  browser the file's handle comes along in the same window; elsewhere the node says what is missing.
- A Number linked to Words stays linked, and has the number that it shows as its last one. Its link goes by the same
  rules as a linked file's. Pasted in a chain it's an ordinary Number, without the link.

**Wires:**

| Pasted | The wires |
| --- | --- |
| Anywhere | Those between the copied nodes, with their conversions |
| In the sheet they were copied in | Also those into them from nodes that weren't copied, while the node and its output are still there, whatever value the node has since |
| After a cut, in the sheet they were cut in | Also those from them into nodes left behind, where that input is still empty, and never one that closes a circle. The wire that went straight past a cut Reroute goes through it again |

`wiresOutside` keeps them with the copy and `copiesInPlace` makes them, both in `copy-nodes.ts`. The same sheet
is the same sheet of the document as it's open now. In another one these inputs are empty.

A node takes such a wire as it had it: a Tree's cell with its text and _bytes_, a Check's input with its letter and
its place, as both forget a wire that is taken away. Where that place isn't free any more, the wire isn't made.

- **A value that can't be read** keeps the nodes to their own document, where they are pasted with the source as it
  is. The copy says so, and so does a paste elsewhere.
- **All or nothing:** a source, a chain or a place that refuses leaves the sheet as it was, and says why. One step of
  the undo.
- **In an open chain** the rules are those of adding a node; what can't go in refuses the paste as a whole. A chain's
  inputs and outputs can only be pasted in a chain. In a built-in chain nodes can be copied, not cut or pasted.
- **Where:** as any paste, the arrangement held together. Pasted again in the same place, it goes 24 px on.
- **With a frame among them** a duplicate goes where no node or frame is: right of what was copied, else below
  (`placeBeside`). A frame moves what lies in it, so nodes in two frames would go with both. A paste in the
  middle takes the free place nearest to it, and one at the pointer stays there. A free place out of view, or
  only partly in it, is brought into it by the shortest way (`revealPlace`): all that was added where it fits at
  this zoom, else a frame's title and the node nearest to it.
- **The menu's or the toolbar's copy shows a check** where it was pressed. A browser that refuses it is named the key.

### Pins

Any entry, an op or a source or a view, can be pinned: a pin (`LuPin`, the Tree view's pin, its
size and its amber) on the row's right at its hover or focus, or **P** on a focused row. The
pinned entries are a group at the top, **Pinned**, in the order they were pinned, while the search
is empty (it folds like the others); while searching they're in the search's order and keep their
pin, shown on a pinned row always, as its mark. Nothing is pinned by default. They're kept in
`bm-settings`'s `picker.pinned` (the settings storage: the desktop's storage file, localStorage
on the web and in VS Code's webview, as the rest of the picker's settings).

## The dialogs' folders

Every BinEye dialog, Words' and BitsMixer's (`utils/dialog-folders.ts`, installed at start in
`main.tsx`):

- **The desktop app:** the open dialog starts in the folder of the last file opened, the save
  dialog in the folder of the last file saved, each kept on its own in the settings
  (`bineye.dialogs.openFolder`, `bineye.dialogs.saveFolder` in the storage file, HOST.md), so they
  last across runs. The host's `showOpenDialog` and `showSaveDialog` take the folder as their last
  argument: Windows' `IFileDialog::SetFolder`, macOS's `directoryURL`, GTK's `gtk_file_chooser_set_current_folder`. A folder that's gone is passed over:
  the OS's default, silently. A sheet that has a file is saved again (Save As) starting in its own
  folder.
  - **Why Windows didn't remember:** its own memory (`ComDlg32\LastVisitedPidlMRU`) is one folder
    per executable _name_, shared by every dialog of the app (open, save, export, Words') and by
    every `BinEye.exe` (the installed one, a portable one, a build), so the open dialog came back
    wherever any of them last went.
- **The web:** `showOpenFilePicker` and `showSaveFilePicker` get an `id` (`bineye-open`,
  `bineye-save`), by which Chrome remembers each folder itself. The `<input type=file>` fallback
  stays the browser's own.
- **VS Code:** its dialogs start at the document's folder (`bm-editor-provider.ts`), unchanged.

## The document's toolbar

`features/document/doc-bar.tsx`, over the picker and the sheet: the app's file row
(`ui/file-toolbar/`), the one Words' main toolbar is too. A tool says what its actions do and when
they're off; the row has the look, the words and the icons. From the left:

- _New_, _Open_, _Save_, text on the bar with no boxes (`ui/controls/flat-button/`). Save's arrow
  opens a menu with _Save As_, and works when Save itself has nothing to do. Words' New has an arrow
  too, with the kinds of sheet a new document can start with; BitsMixer has one kind, so its New has
  none. The two halves of such a button (`SplitButton`) read as one until the pointer is on it or its
  menu is open.
- Undo and Redo (`historyButton`, [Undo and redo](../STATE_MANAGEMENT.md#undo-and-redo)), between two
  separators. In BitsMixer _Paste_ is beside them, after one more
  ([Files dropped and pasted](#files-dropped-and-pasted)).
- The document: a dot while it has unsaved changes (an image named "Unsaved changes"), the name with
  its path on hover, and × to close it. The dot's place is kept while there's none, so the name
  doesn't move. A long name is cut at its end and never pushes the × or the actions out.
- At the right edge, BitsMixer's marks: a save's progress in words, "Saved in the browser". When
  embedded entries total more than 256 MiB, a quiet document size is there too.

The row goes by its own width, not the window's (a container query). As it narrows the marks go
first, whole; then, at 520 px, New, Open and Save show icons in place of their words, and only then
have a hover; then the name is cut. It stays one line of 34 px.

**×** asks what New asks, then goes to the start screen
([Close](../START_SCREEN.md#close)). It's off while a file is written or read, and with a host that
doesn't match.

BitsMixer's lines are under the row (the progress bar, the message). The message is always in words (`docErrorText`):
a container's refusal by its code, a host's or the engine's by theirs (`engine-gone`,
`not-approved`, `not-found`, `open-failed`, ...), anything else as "That didn't work. The details
are in the log." The error's own text goes to the log ("this desktop host opens no
documents" reached the toolbar as it was).

**A desktop host that doesn't match the page** (HOST.md, "The page and the host"): New,
Open, Save, Save As and Close are off, nothing about documents runs, and one quiet line at the sheet's
top left (`features/sheets/bitsmixer-sheet/host-notice.tsx`) says "This BinEye app is older than
this page. Rebuild the app." (or newer: "Rebuild the page."), "Open and Save are off until they
match; the sheet itself works.", with a × that dismisses it for the session. The web shows "Saved in
the browser, not in the file" until a Save writes the file (DOCUMENT.md, "Saving per host").

The app's Open (Words' toolbar, the desktop's command line and Finder) reads a file's first bytes
and hands a BitsMixer file here (`open-request.ts`): the route changes to BitsMixer, which takes
the request once mounted.

**Looking around isn't an edit**. Pan, zoom, switching sheets and changing a chain's viewport
are kept after one second of inactivity on desktop and web, in the working copy for unsaved
documents and in the session for saved ones. Reopening the same saved file brings back that view
and offers Save. New, Open, a changed file revision, and Save clear the session view. Save writes
the chosen view into the file. The unsaved indicator tracks
edits such as adding, moving, resizing or removing a node, changing a wire, parameter, value or
pin, adding, renaming, reordering or closing a sheet, and changing the speed notes setting.

**In VS Code** ([VSCODE.md](VSCODE.md)) VS Code owns the file: its tab and dirty dot,
Save, Save As and Revert. Progress and document messages appear as needed. Open and New use VS
Code's dialogs.

### Undo and redo

A document keeps its 200 most recent edits across all of its tabs. A new edit clears the redo
branch. Saves keep the history, and opening another document starts a fresh history. In VS Code a
revert keeps the steps up to the saved state and drops the rest. Undoing to the saved state clears
the unsaved mark. The working copy follows every undo and redo.

Moving or resizing a node commits on release. Typing in a field of the document is a step from its first change,
grouped until a pause of half a second, or until the field commits on blur or Enter; a pointer
press elsewhere or a command shortcut ends it first, so the action that follows is a step of its
own. An arrow held in a stepper is one step, until the key is let go; the working copy's delayed write
waits for that too, as it ends the step under way.
Typing that changes nothing in the document (a search box) opens no step, so it never clears
the redo list. A step keeps the name it opened with. Typing that ends where it began leaves no
step. Operations that change several parts of
the document, such as Collapse, Expand and closing a sheet, are single steps. A step remembers the
document's nodes, wires, tab contents and order, chain versions, source references and speed notes
setting. Undo and redo return to the tab and definition where the change was made, select the
nodes the step brought back, moved or changed, and pan only if all it touched are out of view. A node
whose wires alone changed isn't selected, and nothing is when the step only takes nodes away,
changes wires, opens a new chain, or adds or closes a sheet: a Delete pressed next must take neither
a neighbour nor a whole sheet. A definition restored by undo loses the version created by the undone
edit.

Use **Undo** and **Redo** next to **Save**, or press **Ctrl+Z** to undo and **Ctrl+Shift+Z**
or **Ctrl+Y** to redo on Windows and Linux. On macOS press **Cmd+Z** or **Cmd+Shift+Z**.
The web and desktop buttons show the action and shortcut on hover. Text fields handle their own
typing history while focused. VS Code uses its **Edit** menu and keybindings for document history. The macOS desktop **Edit** menu follows the sheet when the canvas
has focus and the text field when it has focus. Rebuild the desktop app to update its bindings.
The Input's hex editor has no undo of its own: Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y there are the
sheet's, on every host.

Library writes are independent of document history. Undo restores the document's own copy of a
chain even if the library copy has changed. Linked files remain references to their external
files. Embedded bytes needed by retained steps stay available while the steps are kept.

**The bytes bound.** The entries a step refers to and the document's own inputs don't (an input
replaced, a file removed) are kept for undo, up to 1 GiB. The count is what is stored: an entry's
bytes (the base a patch is over, not the patched value) and the hex text of a patch held in memory,
each once however many steps share it. Past the limit the oldest steps go, found in one pass over
the steps, and the Undo button's hover says that no older step is kept. A patch
over a large Input shares its unchanged pieces with the steps before it: 200 edits of a 64 MiB Input
hold their 16-byte pieces once, not once per step. On the desktop the kept entries live in a work
container of their own, removed when the document is replaced and when the window ends, and swept
at the next start when no window holds it open. A container is recorded once the engine has it
open, so a starting window never sweeps one that is still being made. A window holds it open for
writing, which the host refuses to a second writer: Windows by its sharing mode, macOS and Linux by
an exclusive lock, each held across processes, so the check holds across two app windows or
instances. The record of containers is shared storage that is read, changed and written back: two
windows writing at once can lose an id, which leaves a container behind, and never deletes one.

## The canvas's rule

The sheet is the library's `NodeCanvas` (`features/sheets/bitsmixer-sheet/bitsmixer-sheet.tsx`):
dragging a node, panning and zooming write to the DOM through the engine, and the store hears of a
gesture once it ends (`onNodesMove`, the viewport's commit). The engine sheet subscription skips its
graph projection when the node positions are the only change. Measured: 0 React renders during each
of the three.

## Tests

Jest: `graph-glue.test.ts` (the projection and the edits' order, and that the edits applied give
the new graph), `sheet-store.test.ts` (nodes, validity, wired parameters, the engine store's
merge), `hex-windows.test.ts` (windows for a scroll, a jump, a resize, the end; offsets; the
scrollbar; the LRU), `status-model.test.ts` (the states and their priority),
`sidebar-search.test.ts` (the groups, open or folded, across a search and its clearing, a new
category open), `format.test.ts`, the controls' `bytes-value.test.ts`, `segmented.test.tsx` and
`splitter.test.tsx` (the clamp, the keys, a drag, the double-click, a pane shown smaller);
`bm-settings.test.ts` (the picker's fields read and merged over the defaults); the
`features/input-editor/` tests (`patched-bytes.test.ts`: overwrite, insert, delete, a windowed base;
the engine's `patch-vectors.json` word for word, random edits to a patch and back, the fold in
steps, a base offset's place in the value; `hex-edit-model.test.ts`: nibbles, insert, Backspace and
Delete, the selection, moves, paste; `paste.test.ts`: the hex forms and plain text;
`input-value.test.ts`: the manifest's forms; `encoding-chip.test.tsx`: the menu closes on a press
outside it, on Escape and on a pick) and the encodings' `encodings.test.ts`; `manifest-glue.test.ts`
(the sheet to the manifest and back, unknown parts kept) and `source-model.test.ts` (each state's
glyph, line and actions; the review line; where the file lives, a link, a loaded file with and
without a path, an old sheet), with the format's `schema.test.ts` (DOCUMENT.md).
`bm-settings.test.ts` has `dragLock` too (read, written, an unreadable value); then the client's
`desktop.test.ts` (`revealFile`: a path the host refuses is an error) and the extension's
`links-host.test.ts` (`known`: a picked file, an approved link, nothing else).

`stores/bypass.test.ts`: which nodes can be bypassed, the toggle of several, the
engine's graph (`bypass`, the other outputs' wires left out, `setBypass` edits both ways), the
selection, `missingInput` through a bypassed node, the manifest's field and the status icon's
state; `op-spec.test.ts` knows every op's pair.

`stores/repeat.test.ts`: which nodes can repeat, a selection, the mode as a document
has it (each field checked), the engine's graph (`repeat`, `setRepeat` on, for another pass and
off), the sheet's changes, the strip's pass note, the status icon's states (the passes, the pass
limit with _Run with 10×_, _Turn off_); `op-spec.test.ts` says every op with a pair is pure.
`ui/controls/number-field/number-field.test.tsx` (the keys, the bounds and the clamp, the buttons
disabled at their bound, a held button, the wheel ignored without the focus, Escape), and
`repeat-popover.test.tsx` has a case for Max (a step is the draft's; Escape while typing keeps the
popover open).

The ports: `ui/connection-dot.test.tsx` (a free port is its colour mixed with the node's
ground, opaque, never opacity; the outline fades with it; text's and a record's inside stay the
ground; the mix's values and its `color-mix` fallback), `stores/wired-ports.test.ts` (an edge in, an
edge out, a parameter's edge, a kept Check letter, a converter's wire, the stable key),
`features/nodes/port-shapes.test.tsx` (every node kind rendered in its real frame, free and wired:
each port's shape, list outline, strength and hover) and `features/picker/picker-glyphs.test.tsx`
(the picker's glyphs: the port component, the List input's outline, colours by side, full strength,
the hovers; the legend: every shape, free and wired, the sides, the chip, Escape and a press
outside; the list row's four outlined shapes and their hovers, each the ports' own words for that
list, and every type row in the hovers' words).

The browser and desktop checks (the chain against known bytes, 2 GiB, the errors, the render counts)
aren't in CI.

## Not here yet

Words links, the `url` and `clipboard` sources, _Freeze
output_, file watchers, format detection and its badge, keyboard insertion and auto layout, undo,
iteration (Map, Try range, and Repeat over a group: Repeat is a node's mode), recorders, side
effects, the other controls of 4.2, and the monitors other than hex and text.

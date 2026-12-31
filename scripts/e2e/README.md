# Browser e2e scripts

Scripts that drive the app in Chrome, or the VS Code extension in VS Code Insiders, over the
DevTools protocol (CDP). They aren't part of `npm run check` or CI: run them by hand. The
calculator export's checks are described in
[`EXPORT.md`, Testing](../../docs/en/architecture/sheets/calculator/EXPORT.md#testing).

| File | What it does |
| --- | --- |
| `cdp.mjs` | Shared helpers: launch or attach to Chrome, the CDP page client, the helpers installed in the app page (`window.__e2e`), the fixture list, the tile comparison |
| `export-scenes.mjs` | Captures the export scene of each fixture sheet and writes the scene fixtures of the golden SVG tests |
| `export-sheet.mjs` | In the page: the shown sheet's PNG by the app's own export, for the scripts that make pictures |
| `export-vs-screen.mjs` | Compares the exported PNG with the screen, node by node, and runs the other export checks |
| `measure-node-sizes.mjs` | Measures every op and each other kind of BitsMixer node as the canvas draws it new, and writes `edit/measured-node-sizes.json`, which `measured-node-sizes.test.ts` holds the sizes of nodes not drawn yet to |
| `measure-words-node-sizes.mjs` | Measures the nodes of Words' calculator and their ports as the canvas draws them, and writes `tools/words/edit/measured-node-sizes.json`, which `words-layout.test.ts` holds the estimates to |
| `vscode-smoke.mjs` | Installs a `.vsix` in VS Code Insiders with a temp profile and checks the extension end to end ([below](#vscode-smokemjs-the-extension-in-vs-code-insiders)) |

## Prerequisites

- **The Vite dev server** at `http://localhost:5173/` (`npm run dev`), or at the port in the
  `BINEYE_DEV_PORT` environment variable. The scripts import the app's modules from it (`/@fs/…`
  for `src-shared`), so it must serve this checkout.
- **Chrome Beta** at `C:\Program Files\Google\Chrome Beta\Application\chrome.exe`, or another
  Chrome with `--chrome <path>`. The scripts start it with a new scratch profile in the system temp
  folder and delete the profile when they finish. With `--port <n>` they use a Chrome already
  listening on that debugging port instead, in a new tab they close afterwards.
- **Node 22 or later** (global `WebSocket` and `fetch`). No packages are needed. If `node` isn't on
  PATH (fnm), use the dev server's node binary:

  ```powershell
  $n = (Get-CimInstance Win32_Process | ? { $_.CommandLine -match 'BinEye\\node_modules.*vite' } | select -First 1).ExecutablePath
  & $n scripts/e2e/export-vs-screen.mjs
  ```

- Optional: **Inkscape** on PATH (or `--inkscape <path>`) for the Inkscape render in
  `export-vs-screen.mjs`.

The page is set to a 1568 × 900 CSS px viewport at device scale 1, whatever the screen's scaling.
The window may be covered by others: Chrome is started with background throttling off.

## Fixtures

The fixture documents are in `src-shared/typescript/format/__fixtures__/export/` (rows in that
folder's README):

| Fixture | Document | Used by |
| --- | --- | --- |
| `all-kinds` | `calculator-all-kinds.words.bineye`, sheet `calcAll` | both scripts |
| `bits-1024` | `calculator-bits-1024.words.bineye`, sheet `calc1024` | both scripts |
| `empty` | `calculator-empty.words.bineye`, sheet `calcEmpty` | `export-vs-screen.mjs` (Export disabled) |

Each script opens the document through the app's store actions, shows the sheet and turns Drag
Lock on.

## Common options

| Option | Meaning |
| --- | --- |
| `--fixture a,b` | Only these fixtures (default: `all-kinds,bits-1024`; `export-vs-screen.mjs` then also checks `empty`) |
| `--port <n>` | Use the Chrome listening on this debugging port instead of launching one |
| `--chrome <path>` | The Chrome to launch |
| `--url <url>` | The dev server (default `http://localhost:<BINEYE_DEV_PORT or 5173>`) |
| `--headless` | Launch Chrome headless (the results were measured headed) |
| `--mode light` | `export-vs-screen.mjs` in the light mode (default dark) |
| `--out <dir>` | Where to write files (see each script) |

## `export-scenes.mjs`: scene fixtures and golden SVGs

```powershell
& $n scripts/e2e/export-scenes.mjs            # writes the scene fixtures
& $n scripts/e2e/export-scenes.mjs --check    # writes nothing, exits 1 if a scene differs
```

For each fixture it commits a viewport at 100 %, exports SVG once (the export's prepare step:
focus, hover and animations cleared), measures the scene and writes
`src-app/features/tools/words/features/calculator/export/__fixtures__/<name>.scene.json` (2-space
JSON). It prints `new`, `changed` or `unchanged` per fixture. `--out <dir>` writes there instead.

Run it when the screen changes (a kind's layout, a colour, a font), then review the scene diff like
a snapshot: it shows what moved. Two runs give byte-identical files.

Then regenerate the golden SVGs, which are the scenes rendered by `renderSvg` with the fonts
replaced by `/* fonts */`:

```powershell
$env:UPDATE_EXPORT_GOLDENS = '1'; & $n node_modules/jest/bin/jest.js export-goldens; Remove-Item Env:UPDATE_EXPORT_GOLDENS
```

(`UPDATE_EXPORT_GOLDENS=1 npx jest export-goldens` in a POSIX shell.) A normal jest run never
writes them. It fails when an SVG differs from its golden, listing the differing lines:

```
expect(received).toEqual(expected)
+   "line 933: - …912 V8 A8 8 0 0 1 1920 0 Z\" fill=\"#ffffff\"/> / + …912 V8 A8 8 0 0 1 1920 0 Z\" fill=\"#fffffe\"/>",
```

A renderer change shows up as a golden diff with unchanged scenes; a screen change as a scene diff.

## `export-vs-screen.mjs`: the export against the screen

```powershell
& $n scripts/e2e/export-vs-screen.mjs
& $n scripts/e2e/export-vs-screen.mjs --fixture bits-1024 --out $env:TEMP\export-check
```

For each fixture:

1. Commits zoom 100 % (canvases render at the settled zoom), exports SVG and PNG at 1×.
2. Checks: the PNG is at 1× and the scene's size plus the watermark's band (`exportBounds`); no
   `foreignObject` in the SVG.
3. Captures each node with a 10 px margin at 100 % and compares it with the same region of the PNG.
   A node taller or wider than the free part of the sheet (above the minimap) is captured in tiles.
   A pixel differs when a channel differs by more than 48.
   - **Pass:** every node ≤ 6 % differing pixels, and the fixture's mean ≤ 4 %.
4. Zoom invariance: the scenes at 46 %, 100 % and 250 % have the same structure and their numbers
   agree within 0.05 px (bitmap `href`s skipped).
5. With Inkscape: renders the SVG at 96 dpi and scores each node against the same screenshots. The
   scores are reported, not checked (Inkscape ignores `@font-face`, so text differs). Without
   Inkscape the script says it skipped.

Then it loads `empty` and checks that the Export button is disabled.

Output: a markdown table per fixture, the zoom result, then `<fixture>: PASS` or `FAIL` with the
reasons, and a final `PASS` or `FAIL: <fixtures>`. Exit code 0 on pass, 1 when a check fails, 2 on
an error (no dev server, Chrome not found, the sheet not shown). For example, with canvases dropped
from the walker:

```
| bits | 383x164 | 1 | 13.6 FAIL |
...
all-kinds: FAIL
  - node bits: 13.6 % > 6 %
  - node words: 8.4 % > 6 %
  - node mbits: 13.5 % > 6 %
...
FAIL: all-kinds, bits-1024
```

`--out <dir>` also writes the exported SVG and PNG, the Inkscape PNG, every node's screenshot
(`<fixture>-node-<id>[-<tile>]-screen.png`) and `export-vs-screen.json`.

A full run (both fixtures and `empty`) takes about 35 s.

## `vscode-smoke.mjs`: the extension in VS Code Insiders

Checks an installed `.vsix` end to end in a real VS Code Insiders window, in about 35 s (plus the
build with `--build`). Run it before a release and after any change to the extension, the app's
VS Code host code or VS Code itself.

```powershell
& $n scripts/e2e/vscode-smoke.mjs --vsix <path>\bineye-<version>.vsix
& $n scripts/e2e/vscode-smoke.mjs --build          # npm run vsix in src-vscode first
npm run smoke:vscode -- --build                     # the same, where npm is on PATH
```

It needs **VS Code Insiders** (the user install, `%LOCALAPPDATA%\Programs\Microsoft VS Code
Insiders`) and Node 22 or later. The dev server isn't needed: the webview loads the `.vsix`'s own
build. `--build` runs `npm run vsix` in `src-vscode` (`build:vscode`, then `vsce package`) into the
temp folder, so it rewrites `src-vscode/dist` and `src-vscode/out` like any build.

**It never touches the stable VS Code or your own Insiders profile.** It refuses to run with
anything that isn't Insiders (`product.json` must say `quality: insider`). Everything happens in a
new temp folder (`%TEMP%\bineye-vscode-smoke-*`): its own `--user-data-dir` and `--extensions-dir`,
where the `.vsix` is installed, and a workspace with copies of the fixtures. Your Insiders can stay
open: the test window is a separate instance (another user data folder). At the end the script
closes its own window (with its own keybinding; if it hasn't closed in 20 s, it ends that one
process tree) and deletes the temp folder.

### What it checks

Each check is a named step with `PASS` or `FAIL`. A failed step saves a screenshot of the test
window (a CDP capture of that page only), and the next step starts by closing every editor, so one
failure doesn't hide the rest. Every editor step opens its own copy of the 1.5.4 document.

| Step | Passes when |
| --- | --- |
| installed | `--list-extensions --show-versions` lists `lytrax.bineye@<version in src-vscode/package.json>` |
| explorer open | a double click in the explorer opens `legacy-open.words.bineye` (1.5.4) in BinEye, not as text, with its two sheets and its value |
| edit, Ctrl+Z, Ctrl+Y | a real click on bit 64 shows the new value and the tab is dirty; Ctrl+Z: the view is back and the tab clean; Ctrl+Y: the edit again, dirty |
| split | after Split Editor, bit 63 clicked in the right editor shows in both, then bit 62 clicked in the left one shows in both |
| Ctrl+S | after a bit click (shown, tab dirty) and Ctrl+S, the file on disk is `version: 2`, with the edited value and both sheets |
| text editor edit | in a split, Reopen Editor With… > Text Editor, then Replace All "Number B" → "Typed B": the BinEye editor shows the sheet "Typed B" |
| calculator fixture | `calculator.words.bineye` (the export fixture `calculator-all-kinds`) shows its calculator sheet with every node |
| export SVG, export PNG 1× | Export through the simple save dialog: the file exists, and its size and SHA-256 equal those of the Blob the app wrote (a hook on `Blob.prototype.arrayBuffer`, which the VS Code write path calls); the PNG is the SVG's width × height (1×). A failed export ends the step at once with the app's message |
| New ×2 | `bineye.words.newDocument` twice: two tabs with distinct `Untitled-N` names. The second is saved with Save As. The first with **Ctrl+S**: the save dialog opens and proposes `<workspace>\Untitled-N.words.bineye`; until it is confirmed the tab stays dirty and no `Untitled-N` or `Untitled-N.words.bineye` is written in the workspace, the home folder or a drive root; then the tab is named after the file. Both files are v2 documents with one "Number A" number sheet with a 64-bit row |
| hot exit | two new documents, bit 63 clicked in the first and bit 64 in the second, then Developer: Reload Window: both come back dirty, in BinEye (not as text), each with its edit (the first is a tab that hasn't been shown yet); a New after the reload gets a third name |
| documents view: lists | the BinEye view shows exactly the workspace's `*.bineye` files — the workspace also holds `node_modules\hidden.words.bineye`, `old-index.code-search` and `README.md`, none of which may be listed |
| documents view: a row | double-clicking `calculator.words.bineye` in the view opens it in BinEye (not text), with its sheets |
| documents view: New, watcher, Refresh | the view header's New button opens an untitled BinEye document; a file written into the workspace appears in the view and its deletion removes the row, without a refresh; the Refresh button leaves the full list |
| BinEye commands in the palette | the palette lists `BinEye: New Words Document` and `BinEye: Open Document…` and no Refresh command (that one is view-only) |
| BinEye: Open Document… | the open dialog (simple, so in the workbench DOM) lists the documents and neither `README.md`, `old-index.code-search` nor `hidden.words.bineye` |
| BinEye: Open Documentation | the command opens the documentation's panel at its first page, a press on *Words* shows that page, and the command again shows the same panel, still there |
| editor title button | the New Words Document editor-title button shows while a BinEye editor is active and is gone for a text file (`README.md`) |
| no CSP violations | no console message about the Content Security Policy in any webview during the whole run (the console of every webview frame is recorded from its start) |

Output: one line per step with its time and what it saw, then a summary ending in `PASS: 19
checks (45.0 s)` or `FAIL: n of 19 checks`. Exit code 0 when all pass, 1 when a check fails, 2 on a
setup error (Insiders not found, the build failed, Insiders didn't start). For example, with
`connect-src` left out of the webview's policy:

```
FAIL  export SVG through the simple dialog: Calculator sheet export failed: TypeError: Failed to fetch
      screenshot: C:\Users\…\Temp\bineye-vscode-smoke-YEvljw-failures\07-export-SVG-through-the-simple-dialog.png
...
FAIL  no CSP violations in the webviews: Connecting to 'https://file+.vscode-resource.vscode-cdn.net/…/inter-latin-400-normal-C38fXH4l.woff2' violates the following Content Security Policy directive: "default-src 'none'". …
```

### Options

| Option | Meaning |
| --- | --- |
| `--vsix <file>` | The `.vsix` to install |
| `--build` | Build one first (`npm run vsix` in `src-vscode`, with the node that runs the script) |
| `--code <path>` | Insiders: `bin\code-insiders.cmd`, its `bin` folder or the install folder (default: the user install) |
| `--out <dir>` | Where failure screenshots go (default: `<temp folder>-failures`, created only on a failure, and kept) |
| `--keep` | Keep the temp folder (profile, extensions, and the workspace with the saved files and exports) |
| `--timeout <s>` | Per-step timeout (default 45) |

### What it handles

- **`ELECTRON_RUN_AS_NODE`:** a shell inside VS Code has it set, and Insiders then runs as Node and
  rejects its options. The script starts Insiders without it and without any `VSCODE_*` variable.
  (The CLI calls that install and list the extension set it on purpose, as `code-insiders.cmd`
  does.)
- **A pending Insiders update:** while another Insiders' update holds the `vscodeinsiders-updating`
  mutex, Insiders waits 30 s and quits. The script checks the mutex first and stops with a message.
  If Insiders quits at start anyway, it looks for the mutex message in the profile's logs.
- **Focus:** the test window is usually not the foreground window, so the workbench gets CDP focus
  emulation; without it VS Code stops seeing keys. Workbench keybindings are sent after a click on
  the status bar, since a focused webview doesn't pass every key on.
- **Exact commands, no palette text:** the temp profile's `keybindings.json` binds the commands the
  script needs by id (`workbench.action.splitEditor`, `workbench.action.reopenWithEditor`,
  `bineye.words.newDocument`, `workbench.action.files.saveAs`, `workbench.view.extension.bineye`,
  …) to Ctrl+Alt+Shift+F-keys. Picker items and explorer rows are clicked by their exact label. A
  fuzzy palette match once ran a compare-with-clipboard command, so the script never runs a fuzzy
  palette entry and never reads the clipboard: it opens the palette only to check the BinEye command
  titles there, and gets every command through a keybinding or an exact-label row click.
- **Dialogs in the workbench:** `files.simpleDialog.enable` and `window.dialogStyle: custom` make
  the save dialogs and confirmations workbench DOM. The simple dialog's value is a full path, its
  starting folder may be anywhere (VS Code's default: the folder of the last active file), and it applies a typed path
  asynchronously. So the script types the folder, waits until the dialog lists it (it shows the
  empty `marker` folder of the workspace, whatever the file type filter), then types the name and
  checks the value before Enter. An Enter before that saves into the starting folder.
- **Hidden webviews report a visible rect:** a webview counts only when its iframe and every
  ancestor are shown and its app document shows a sheet. Positions are read again right before
  each click, and only after two equal reads (a split moves the editors).
- **Reload Window:** the workbench page keeps its CDP target and session; the script marks the old
  page (a global it sets) and waits until the page without it has a status bar, then turns focus
  emulation on again. The webview frames attach again on their own.
- **The app's CSP refuses `eval`:** expressions run in the app frame's own execution context
  (`Runtime.evaluate` with its `contextId`); the page's policy doesn't apply to CDP.
- **A fresh profile:** no welcome page, walkthroughs, release notes, tips, experiments, telemetry,
  AI features, workspace trust or update checks (`SETTINGS` in the script). First-run dialogs are
  closed with their own buttons if they show. `files.hotExit: onExitAndWindowClose`, so closing the
  window never asks about the dirty untitled documents.
- **The Extension Development Host's opens-as-text quirk**
  ([HOST.md, New documents](../../docs/en/architecture/HOST.md#new-documents)) doesn't apply: the
  script installs the `.vsix`, as users do.

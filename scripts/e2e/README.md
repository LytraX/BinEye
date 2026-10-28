# Browser e2e scripts

Scripts that drive the app in Chrome over the DevTools protocol (CDP). They aren't part of
`npm run check`: run them by hand. The calculator export's checks are described in
[`EXPORT.md`, Testing](../../docs/en/architecture/sheets/calculator/EXPORT.md#testing).

| File | What it does |
| --- | --- |
| `cdp.mjs` | Shared helpers: launch or attach to Chrome, the CDP page client, the helpers installed in the app page (`window.__e2e`), the fixture list, the tile comparison |
| `export-scenes.mjs` | Captures the export scene of each fixture sheet and writes the scene fixtures of the golden SVG tests |
| `export-vs-screen.mjs` | Compares the exported PNG with the screen, node by node, and runs the other export checks |

## Prerequisites

- **The Vite dev server** at `http://localhost:5173/` (`npm run dev`). The scripts import the app's
  modules from it (`/@fs/…` for `src-shared`), so it must serve this checkout.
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
| `--url <url>` | The dev server (default `http://localhost:5173`) |
| `--headless` | Launch Chrome headless (the results were measured headed) |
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
2. Checks: the PNG is at 1× and the scene's size; no `foreignObject` in the SVG.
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

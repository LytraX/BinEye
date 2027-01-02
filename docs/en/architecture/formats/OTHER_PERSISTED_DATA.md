# Other Persisted Data

## VS Code extension: `bineye.untitledBackups` (1.x, read once)

Stored by the 1.x extension (not the app) in `context.workspaceState` under
`bineye.untitledBackups`. 2.0 never writes it: VS Code's hot exit keeps untitled documents.

- Value: `Record<string, string>`: the untitled document's URI (`uri.toString()`, e.g.
  `untitled:Untitled-1.words.bineye`) → the document text, a [document](DOCUMENT_V1.md) as it was in
  the editor (the 1.x template, or what the webview wrote).
- 1.x wrote an entry for untitled `*.words.bineye` documents when the editor opened one with
  content and on every change, and removed it when the document was saved, so entries of documents
  closed without saving stayed.
- **2.0** (`src-vscode/src/editors/legacy-backups.ts`): at activation the key is read once into
  memory and cleared from the workspace state. A value that isn't an object of strings, and empty
  texts, hold nothing. When an editor opens an **empty** untitled document that has an entry, the
  text is written into the document (it shows as unsaved, and the codec upgrades it on the first
  edit or save); an entry is dropped when its document opens in any other state, and the rest are
  gone with the session ([Hosts](../HOST.md#state)).

## Settings

The tools' settings are keys of the settings layer ([SETTINGS.md](../SETTINGS.md)): read once
over their defaults **deeply** (a leaf missing or of the wrong type reads its default, so a
setting added later gets it inside an older value), each number clamped to its limits, written
100 ms after a change (only the leaves that changed, over the value stored then), a change made in
another tab or window applied without a write. The stored object starts with `version` (1); a
value without one (4.2.x) reads the same. An **unreadable** value (not JSON, not an object, or
something else than an object where the defaults have one) is copied unchanged to
`<key>.unreadable.<ISO timestamp>` in the same storage, the defaults are used and no snack shows;
the key is left as it is until the next change.

| Key | Web, PWA | Desktop | VS Code |
|---|---|---|---|
| `tool-words-settings` | `localStorage` | storage file | settings `bineye.words.*`; the sidebars' state in `globalState` |
| `tool-words-pins` | `localStorage` | storage file | `globalState` ([below](#pinned-monitors-tool-words-pins)) |
| `tool-bitsmixer-settings` | `localStorage` | storage file | settings `bineye.bitsmixer.*`; the panels' state in `globalState` |
| `tool-words-panes`, `tool-bitsmixer-panes` | `localStorage` | storage file | not written ([below](#panes-of-pinned-monitors-tool-words-panes-and-tool-bitsmixer-panes)) |
| `bineye.lastTool` | `localStorage` | storage file | not kept (see below) |
| `joy-mode` | `localStorage` | storage file | not kept: VS Code's theme ([below](#appearance-joy-mode)) |
| `tooltip-settings` | localStorage | storage file | application setting `bineye.showTooltips` |
| `password-options` | `localStorage` | storage file: how the last password was made ([below](#password-options)) | `globalState` |
| `app-settings` | not kept | storage file, in a copy that checks for updates | not kept |
| `bineye.updates` | not kept | storage file, in a copy that checks for updates | not kept |
| `bineye.recent` | not kept | storage file: the documents opened or saved last ([below](#recent-documents-bineyerecent)) | not kept |
| `bineye.agents.folders` | not kept | storage file: the folders agents may use (Settings, Agents), a JSON list of `{ path, access }`, `access` being `read` or `readWrite`. The agents' servers (`BinEye --mcp`, `bineye-cli mcp`) read it at each path and never write it; an entry they can't read is passed over | not kept |
| `bineye.agents.on` | not kept | storage file: *Let agents use BinEye*, `true` or `false`. The servers read it at each call, and each running window once a second | not kept |
| `bineye.agents.allowed` | not kept | storage file: the agents the user always allows, a JSON list of names | not kept |
| `bineye.agents.setup` | not kept | storage file: the program in the agent's setup that was copied last | not kept |
| `bineye.persistentStorageAsked` | `localStorage`, the installed app only: when it asked for persistent storage (an ISO time), so it asks once ever | not kept | not kept |

On the desktop the places of the app's window and of the sidebars' windows are in a file of their own,
`window.json` ([HOST.md, The window](../HOST.md#the-window)).

**In VS Code** ([SETTINGS.md, VS Code](../SETTINGS.md#vs-code)) the leaves that are settings live
in VS Code's configuration (scope `application`, the user's `settings.json`), the rest of a key in
the extension's `globalState`:

- `bineye.appState`: an object by storage key, holding the key's app state (for
  `tool-bitsmixer-settings`: `picker` and `sidebar`; for `tool-words-settings`:
  `sheets.calculator.picker` and `sheets.calculator.sidebar`; `tool-words-pins` and `password-options` whole), with the settings' leaves left out. `bineye.lastTool` would be a string there, but VS Code never writes it: an editor is one
  document of one tool.
- `bineye.settings.migrated`: the keys whose values were moved from a webview's `localStorage`
  (the 4.2.x place, one value per webview origin), so each moves once.

### The web's file handles: `bineye-bitsmixer`

An IndexedDB database with one store, `handles`, of what BitsMixer remembers of the user's files in a
Chromium browser (`src-app/features/tools/bitsmixer/features/document/web-storage.ts`). `<doc>` is a
document's id, `<slot>` one of its working copies ([DOCUMENT.md](../bitsmixer/DOCUMENT.md)):

| Key | Value |
|---|---|
| `<slot>\n$doc` | the document's file, a `FileSystemFileHandle` |
| `<slot>\n$dirty` | whether the working copy has changes its file doesn't |
| `<doc>\n<source>` | the last file a linked or copied-in source had |
| `<doc>\n<source>\n$files` | (4.4) the files it had, the newest first, at most 50: `[{ file, handle }]`, `file` being the JSON text of `[name, size, quick]`, what the reference says of the file (`quick` `null` when it has none) |
| `save-destinations\n<doc>` | the file and folder choices of *Save to file* nodes, and the sidebar's pins |

Without `$files` (written before 4.4) the last file is the one the reference means.

### Tooltips

`tooltip-settings` holds `{ "version": 1, "showTooltips": true }` by default. An absent key,
a missing leaf or a leaf of the wrong type gives true. The same preference applies to both tools
and the documentation.

### Password options

`password-options` holds `{ "version": 1, "options": { … } }` with the options chosen last in the dialogs that generate a
password (`src-app/features/passwords/options-store.ts`), never a password. The names, the defaults and the limits are those of
`src-shared/password/rules.json`; a number or a set of symbols that there isn't is the default.

### The update check: `app-settings` and `bineye.updates`

`src-app/features/updates/update-state.ts`, for the rules in [UPDATES.md](../UPDATES.md):

```json
{ "version": 1, "updates": { "check": "ask" } }
```

- `updates.check`: `ask` (the default, and anything unknown: the question isn't answered), `yes` or
  `no`.

```json
{
  "version": 1,
  "checkedAt": 1797282428910,
  "checkedBy": "lT78bkCifI36QTLi4rDH1",
  "failedAt": 0,
  "latest": "4.4.0",
  "latestAt": 1797282428910,
  "skipped": ""
}
```

- Times are milliseconds since 1970, `0` for never; versions are `x.y.z`, `""` for none (and for
  anything that isn't one).
- `checkedAt`: the last check that counts as its day's, written before its request; `checkedBy`: a
  random id of that check, never sent anywhere, by which two windows see whose it is.
- `failedAt`: the last check that reached no server, `0` after one that did.
- `latest`, `latestAt`: the newest version the server named, and when.
- `skipped`: *Skip this version*.

### Recent documents: `bineye.recent`

`src-app/features/recent/recent-list.ts`, for the lists of [the start
screen](../START_SCREEN.md#recent-documents) and the toolbars:

```json
{
  "version": 1,
  "keep": true,
  "cleared": 0,
  "documents": [
    {
      "id": "lT78bkCifI36QTLi4rDH1",
      "path": "c:\\work\\header.bitsmixer.bineye",
      "file": "C:\\Work\\Header.bitsmixer.bineye",
      "tool": "bitsmixer",
      "at": 1797282428910
    }
  ]
}
```

- `keep`: Settings' *Keep a list of recent documents*, `true` by default. At `false` there are no
  documents, and none is added.
- `cleared`: when the list was last emptied, or the switch turned, in milliseconds since 1970, `0`
  for never. A document another window opened before that doesn't come into the list after it.
- `documents`: at most 20, the newest first, each file once. `id` is random, and stays the file's as
  long as it's in the list; an agent names a document by it. `path` is the file as it was opened or
  saved last. `file` is where that path leads, in the file system's own spelling, and is left out
  when it's the same: two paths are one file when these are equal. `tool` is `words` or `bitsmixer`,
  `at` when it was last opened or saved. A date more than a minute ahead comes from a clock that was put
  right since: the next document opened goes over it, and emptying the list or taking it out removes it.
- Nothing of a document's content is in it.
- A value that can't be read, and one with a greater `version`, is an empty list; entries that can't
  be read are passed over. A newer version's value is left as it is until the user clears the list
  or turns the switch.

### Words settings: `tool-words-settings`

`src-app/features/tools/words/stores/words-settings.ts` (`WORDS_SETTINGS`):

```json
{
  "version": 1,
  "sheets": {
    "calculator": {
      "dragLock": true,
      "exportPngScale": 2,
      "picker": { "width": 232, "open": true, "folded": [], "pinned": [] },
      "sidebar": { "width": 480, "open": false, "windowPlace": [], "windowPanes": [], "windowStacked": false }
    }
  }
}
```

- `sheets.calculator.dragLock`: what a drag on the calculator's empty canvas does: `true`, the default,
  pans (*Move* on the toolbar); `false` draws a selection box (*Select*). VS Code:
  `bineye.words.calculator.dragLock`.
- `sheets.calculator.exportPngScale`: the Export menu's PNG scale, 1–4, `2` by default; anything
  else reads `2`. Before 2.x it was optional (written once a scale was chosen); a value without it
  reads `2`. VS Code: `bineye.words.calculator.exportPngScale`.
- `sheets.calculator.picker`: the calculator's operations sidebar
  ([Palette](../sheets/calculator/NODE_KINDS.md#palette)), app state, never in the document.
  The fields and their limits are BitsMixer's `picker`'s, below. `folded` has group keys (`number`,
  `mapper`, `operation-math`, ...; the Pinned group's is `pinned`), `pinned` entry keys (a kind, or
  `<kind>.<variant>`: `monitor.led`, `operation.add`). A key this version doesn't know is kept. A
  stored value without `picker` (4.2.x and older) reads the defaults; an older version ignores it.
- `sheets.calculator.sidebar`: the calculator's monitor sidebar, app state: `width` 280 to 1200
  (`480`, clamped, rounded), `open` (`false`), and of its own window `windowPlace`, `windowPanes` and
  `windowStacked`, as BitsMixer's below. A stored value without any of it (4.3.x and older) reads the defaults. Its pinned
  tabs are [below](#pinned-monitors-tool-words-pins).
- Before 2.0, an unreadable value made valtio-persist's `persist()` reject, so the module's
  top-level `await` threw and the app didn't start. Before the settings layer, the stored object
  was merged over the defaults with a **shallow** spread: a stored `sheets` without a setting lost
  that setting's default.

### Pinned monitors: `tool-words-pins`

`src-app/features/tools/words/stores/monitor-pins.ts` (`MONITOR_PINS`): the pinned tabs of the
calculator's monitor sidebar, the panel's and those of its own window, on this device.

```json
{
  "version": 1,
  "sheets": {
    "V1StGXR8_Z5jdHi6B-myT": {
      "at": 1797000000000,
      "pins": ["a1", "b2..lock"],
      "windowPins": ["c3", "d4"]
    }
  }
}
```

- `sheets`: an entry for each sheet with pins, by the sheet's id
  ([entries by id](../SETTINGS.md#entries-by-id)). A sheet that has none has no entry.
- `at`: when its pins last changed, in milliseconds since 1970. The 100 sheets last changed are kept.
- `pins` and `windowPins`: the pinned monitors' ids in their order, the panel's and the window's, as
  `pinEntry` writes them (`src-shared/typescript/domain/pin-entry.ts`): `..lock` after the one that the
  view is locked on. An entry has at least one of the two, and a list is left out when it has no pin.
- `windowPins` has the pins of every pane of the window, one pane after another, and may have a `..lock` for
  each. Which pane each is in is [below](#panes-of-pinned-monitors-tool-words-panes-and-tool-bitsmixer-panes).
- An entry is written whole. When two BinEyes change the pins of the same sheet at nearly the same
  moment, the last one's are kept.
- A Words document has no id of its own, but its sheets' ids stay the same from the first save on. So
  the pins of an unsaved document are kept too, and **two copies of a file share their pins**.
- An entry that isn't of this form is left out; other fields in one are kept. A pin whose monitor
  isn't on its sheet stays stored until that sheet's pins change, so opening an older copy of a file
  keeps the pins. A sheet that isn't in the open document keeps its entry.
- Nothing of it is in the document or its session: pinning is no edit.

### BitsMixer settings: `tool-bitsmixer-settings`

`src-app/features/tools/bitsmixer/stores/bm-settings.ts` (`BM_SETTINGS`):

```json
{
  "version": 1,
  "embedAddedMaxBytes": 16777216,
  "sheet": { "dragLock": true, "insertConverters": true, "exportPngScale": 2 },
  "picker": { "width": 232, "open": true, "folded": [], "pinned": [] },
  "sidebar": { "width": 480, "open": false, "windowPlace": [], "windowPanes": [], "windowStacked": false }
}
```

- `embedAddedMaxBytes`: **Embed added files up to**, in bytes, 16 MiB by default, rounded and
  clamped to 0 through 256 MiB. At 0, newly picked File nodes always link. An Input's *Load file…*
  and *Update from the file* use the greater of this setting and 16 MiB. Existing source modes stay
  as saved. The settings screen offers *Always link*, 1, 4, 16, 64 and 256 MiB; a stored value off
  those (set by hand, or by an older version) shows as an extra checked item. VS Code:
  `bineye.bitsmixer.embedAddedFilesUpTo`, in MiB (0–256, the same presets).
- `sheet.dragLock`: the same for a BitsMixer sheet, `true` by default. VS Code:
  `bineye.bitsmixer.sheet.dragLock`.
- `sheet.insertConverters`: *Converters*, on the sheet's toolbar: a wire from bytes into a port that
  takes text gets a Decode text chip; off, it's refused with its hint. `true` by default. VS Code:
  `bineye.bitsmixer.sheet.converters`.
- `sheet.exportPngScale`: the Export menu's PNG scale, 1–4, `2` by default; anything else, or none
  (a value from before it), reads `2`. VS Code: `bineye.bitsmixer.sheet.exportPngScale`.
- `picker`: the ops panel beside the sheet ([BitsMixer UI](../bitsmixer/UI.md#the-picker)), app
  state, never in the document:
  - `width`: its width in CSS pixels, 200 to 420, `232` by default (clamped, rounded);
  - `open`: `true` (the default) open, `false` closed to its rail;
  - `folded`: the keys of the groups folded (`inputs`, `monitors`, or a category such as `encode`),
    `[]` by default. The strings in it are kept, once each, and other items are dropped. A key not
    listed is open, so a category added later starts open;
  - `pinned`: the entries pinned, by key (an op's id, a node's kind), in pin order, `[]` by default.
- `sidebar`: the monitor sidebar after the sheet, app state: `width` 280 to 1200 (`480`), `open`
  (`false`), and `windowPlace`, where the sidebar's own window was last
  ([node canvas](../node-canvas/README.md#the-sidebars-window)): `[x, y, width, height]`, the window's
  corner and its whole size, frame included, in the screens' pixels (the page's zoom aside). `[]` (the default) until the window
  is moved or resized; anything else than four numbers with a size is read as that. The web's and the
  PWA's only. The tabs aren't here: their pins, a Report's mode and the lock on the view shown are in
  the per-device map ([BitsMixer documents](../bitsmixer/DOCUMENT.md)).
  - `windowPanes`: the window's [panes](../node-canvas/README.md#panes) in their order, `[]` (the default)
    until it's split: `[{ "id": 1, "share": 0.5, "had": [2] }, { "id": 3, "share": 0.5 }]`. Each has its
    number, from 1 up and never used again, and its part of the window. `had` are the numbers of the closed
    panes whose tabs it got, the last 50. Anything else than one to four of these, no two of one number, is
    read as `[]`.
  - `windowStacked`: the panes are one above the other (`true`) or side by side (`false`, the default).

### What a document may send: `bitsmixer/request-approvals.json`

In the desktop's data folder, beside the links' `approvals.json` (`src-bin/requests/Approvals.cpp`): where each document's HTTP
requests may go [without a question](../bitsmixer/HOST.md#requests). It's the user's own on this device and never in the document.

```json
{
  "version": 1,
  "documents": {
    "doc-7f2c… D:\\work\\items.bitsmixer.bineye": {"fromValues": false, "servers": [
      {"scheme": "https", "host": "api.example.com", "port": 443, "secrets": [{"secret": "TOKEN", "place": "header authorization"}], "files": [], "near": []}
    ]}
  }
}
```

- The key is the document's id and the real path of its file, as a link's approval has it.
- `fromValues`: a value may say which server it is, for a request without a secret and without a linked file.
- `secrets`: by the secret's name and the place it goes to, `header <name in small letters>` or `body <METHOD> <path>`, where the path has
  `{{}}` for a value. Never its value.
- `files`: the paths of the linked files that may be sent there. `near`: `computer` and `network`, when it may lead to this
  computer or into the user's network.
- A document without an entry may send nothing unasked. A file that can't be read, or of a newer version, counts as empty and is left as
  it is: each request asks then.
- It's written whole, by one window at a time (`request-approvals.json.lock`), and read again at each send.

### Panes of pinned monitors: `tool-words-panes` and `tool-bitsmixer-panes`

`src-app/features/node-canvas/monitor-sidebar/pane-places.ts`: which pane of the sidebar's own window each
pinned monitor is in, a key for each tool. The pins are elsewhere, so that a change of the panes never writes
them: Words' in `tool-words-pins`, and BitsMixer's in the per-device map
([BitsMixer documents](../bitsmixer/DOCUMENT.md)), whose form stays the one that older versions read.

```json
{
  "version": 1,
  "sheets": {
    "6f1c1f5e-2f5b-4a51-9d6e-0d3f7f0f2a11 sheet-1": { "at": 1797000000000, "panes": { "n3": 1, "n4": 2 } }
  }
}
```

- `sheets`: an entry for each sheet whose pins were in more than one pane, by the sheet's id in Words, and by
  the document's id and the sheet's in BitsMixer. Two copies of a file have the same ids, so they share it.
- `at`: when it last changed, in milliseconds since 1970. The 100 last changed are kept.
- `panes`: the number of the pane each pinned monitor was put in. It's read by the layout there is
  (`windowPanes` above): a pane that was closed is the one that got its tabs, and a pin without a number, or
  with one that no pane has had, is in the first.

## Appearance: `joy-mode`

`system`, `light` or `dark`, a plain string: *Appearance* in Settings
([SETTINGS.md](../SETTINGS.md#appearance)). Any other text is read as `system`.

- **Before 4.5** there was no such setting. MUI Joy wrote `dark` under this key on the web, at each first
  start. The desktop's storage file didn't have it: a file with other keys and without this one is read
  as `dark`, no file or an empty one as `system`. The choice is written at the first start with 4.5.
- The desktop's host reads the file's text for this key before the window appears (`StoredAppearance.h`),
  so it stays a key of the storage object itself, with its value beside it: `"joy-mode":"dark"`.
- MUI Joy (`src-app/ui/app-colours.tsx`) also keeps `joy-color-scheme-light` and `joy-color-scheme-dark`
  in `localStorage`, always `light` and `dark`, and on the desktop a copy of `joy-mode` there, written again
  on every launch. These aren't app data.
